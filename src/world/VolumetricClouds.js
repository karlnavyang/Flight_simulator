import * as THREE from 'three/webgpu';
import {
  Fn,
  uniform,
  texture,
  positionWorld,
  cameraPosition,
  screenCoordinate,
  vec2,
  vec3,
  vec4,
  float,
  int,
  bool,
  clamp,
  max,
  min,
  mix,
  dot,
  length,
  normalize,
  exp,
  pow,
  abs,
  fract,
  smoothstep,
  If,
  Loop,
  Break,
} from 'three/tsl';

/**
 * GPU Raymarched Volumetric Cloud Layer for Three.js WebGPU / TSL Flight Simulator.
 *
 * Features:
 * - Pre-baked tileable 256x256 RGBA FBM + cellular Worley cloud noise DataTexture (fast explicit-LOD sampling)
 * - Full altitude awareness:
 *     * Below cloud base  -> raymarches upward through puffy illuminated undersides & silver linings
 *     * Inside cloud slab -> immersive 360° volumetric cloud shroud
 *     * Above cloud tops  -> dramatic sea of clouds (云海) over terrain while keeping aircraft in front
 * - Dual-lobe Henyey-Greenstein phase function + Beer-Lambert optical depth & dark-base vertical gradient
 * - Full Three.js WebGPU / TSL logarithmicDepthBuffer & HDR PostProcessing compatibility
 */

function fractJS(x) {
  return x - Math.floor(x);
}

function hash2(ix, iy, period, seed) {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  const h = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return fractJS(h);
}

function valueNoise2D(u, v, freq, seed) {
  const x = u * freq;
  const y = v * freq;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, freq, seed);
  const b = hash2(ix + 1, iy, freq, seed);
  const c = hash2(ix, iy + 1, freq, seed);
  const d = hash2(ix + 1, iy + 1, freq, seed);
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
}

function tileableFbm(u, v, baseFreq, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let f = baseFreq;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise2D(u, v, f, seed + o * 17.3) * amp;
    norm += amp;
    f *= 2;
    amp *= 0.5;
  }
  return sum / norm;
}

function tileableWorley(u, v, cells, seed) {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let minD2 = 10.0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const cy = iy + dy;
      const px = cx + hash2(cx, cy, cells, seed);
      const py = cy + hash2(cx, cy, cells, seed + 53.1);
      const ddx = px - x;
      const ddy = py - y;
      const d2 = ddx * ddx + ddy * ddy;
      if (d2 < minD2) minD2 = d2;
    }
  }
  return 1.0 - Math.min(1.0, Math.sqrt(minD2));
}

function createCloudNoiseTexture(size = 256) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // R: broad synoptic weather coverage FBM
      const r = tileableFbm(u, v, 4, 4, 11.0);
      // G: billowing cumulus billow (Perlin + Worley blend)
      const gFbm = tileableFbm(u, v, 8, 3, 29.0);
      const gWorley = tileableWorley(u, v, 8, 41.0);
      const g = gFbm * 0.55 + gWorley * 0.45;
      // B: fine cellular detail erosion
      const b = tileableWorley(u, v, 16, 73.0) * 0.65 + tileableFbm(u, v, 16, 2, 91.0) * 0.35;
      // A: wispy high-altitude cirrus streaks
      const a = tileableFbm(u * 1.0 + 0.15 * Math.sin(v * Math.PI * 2), v, 6, 3, 131.0);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round(Math.max(0, Math.min(1, r)) * 255);
      data[idx + 1] = Math.round(Math.max(0, Math.min(1, g)) * 255);
      data[idx + 2] = Math.round(Math.max(0, Math.min(1, b)) * 255);
      data[idx + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// Interleaved Gradient Noise to remove raymarch slicing bands
const ign = Fn(([p]) => {
  const magic = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(magic.z.mul(fract(dot(p, magic.xy))));
});

// Henyey-Greenstein phase function
const hgPhase = Fn(([cosTheta, g]) => {
  const g2 = g.mul(g);
  const denom = max(float(1.0).add(g2).sub(float(2.0).mul(g).mul(cosTheta)), 0.05);
  return float(1.0).sub(g2).div(float(4.0 * 3.14159265).mul(pow(denom, 1.5)));
});

function createCloudColorNode(noiseTex, u) {
  const sampleCloudDensity = Fn(([p]) => {
    const out = float(0.0).toVar();
    const slabThickness = max(u.uCloudTop.sub(u.uCloudBottom), 1.0);
    const h = clamp(p.y.sub(u.uCloudBottom).div(slabThickness), 0.0, 1.0).toVar();

    If(h.greaterThan(0.0).and(h.lessThan(1.0)), () => {
      // Rounded cumulus vertical profile (flat-ish base, dome top)
      // Uses WGSL-safe ascending smoothstep edges: 1.0 - smoothstep(0.42, 1.0, h) === smoothstep(1.0, 0.42, h)
      const heightProfile = smoothstep(0.0, 0.16, h).mul(float(1.0).sub(smoothstep(0.42, 1.0, h)));

      const uvMacro = p.xz.mul(0.000018).add(u.uOriginUvMacro).add(u.uWindOffset.mul(0.000018));
      const uvMid = p.xz
        .mul(0.000062)
        .add(u.uOriginUvMid)
        .add(u.uWindOffset.mul(0.000032))
        .add(vec2(h.mul(0.14), h.mul(-0.09)));
      const uvDet = p.xz
        .mul(0.000185)
        .add(u.uOriginUvDet)
        .sub(u.uWindOffset.mul(0.00005))
        .add(vec2(h.mul(-0.22), h.mul(0.18)));

      // Explicit LOD (.level(0)) required by WGSL inside non-uniform branches/loops
      const nMacro = texture(noiseTex, uvMacro).level(0);
      const nMid = texture(noiseTex, uvMid).level(0);

      // Macro weather coverage + billowing mid structure
      const baseShape = nMacro.r.mul(0.62).add(nMid.g.mul(0.38));
      // Remap by coverage threshold
      const cov = clamp(u.uCoverage, 0.05, 0.96).toVar();
      const d = smoothstep(float(1.0).sub(cov), float(1.0).sub(cov.mul(0.18)), baseShape).toVar();

      If(d.greaterThan(0.001), () => {
        const nDet = texture(noiseTex, uvDet).level(0);
        // Fine edge erosion (stronger near top & edges for crispy cumulus cauliflower look)
        const erosion = mix(nDet.b, nMid.b, 0.35).mul(float(0.28).add(h.mul(0.25)));
        const eroded = clamp(
          d.sub(erosion.mul(float(1.0).sub(d.mul(0.55)))).mul(1.45),
          0.0,
          1.0,
        );
        out.assign(eroded.mul(heightProfile).mul(u.uDensityScale));
      });
    });

    return out;
  });

  return Fn(() => {
    const ro = cameraPosition;
    const rd = normalize(positionWorld.sub(ro)).toVar();

    // Subtle high-altitude cirrus veil above 7.2 km
    const cirrusCol = vec3(0.0).toVar();
    const cirrusAlpha = float(0.0).toVar();
    const cirrusAlt = float(7600.0);

    If(u.uCirrusOpacity.greaterThan(0.01).and(abs(rd.y).greaterThan(0.025)), () => {
      const tCir = cirrusAlt.sub(ro.y).div(rd.y).toVar();
      If(tCir.greaterThan(0.0).and(tCir.lessThan(170000.0)), () => {
        const cp = ro.add(rd.mul(tCir));
        const cuv1 = cp.xz.mul(0.000011).add(u.uOriginUvCir1).add(u.uWindOffset.mul(0.000012));
        const cuv2 = cp.xz.mul(0.000027).add(u.uOriginUvCir2).add(u.uWindOffset.mul(0.00002));
        const c1 = texture(noiseTex, cuv1).level(0).a;
        const c2 = texture(noiseTex, cuv2).level(0).g;
        const cMask = smoothstep(0.56, 0.88, c1.mul(0.68).add(c2.mul(0.32)));
        const distFade = exp(tCir.mul(-0.000014));
        cirrusAlpha.assign(
          cMask.mul(u.uCirrusOpacity).mul(distFade).mul(smoothstep(0.025, 0.14, abs(rd.y))),
        );
        cirrusCol.assign(mix(u.uAmbientTop, u.uSunColor, 0.55).mul(1.08));
      });
    });

    // Slab intersection with [uCloudBottom, uCloudTop]
    const tEnter = float(0.0).toVar();
    const tExit = float(0.0).toVar();
    const hitSlab = bool(false).toVar();

    If(ro.y.lessThan(u.uCloudBottom), () => {
      If(rd.y.greaterThan(0.012), () => {
        tEnter.assign(u.uCloudBottom.sub(ro.y).div(rd.y));
        tExit.assign(u.uCloudTop.sub(ro.y).div(rd.y));
        hitSlab.assign(true);
      });
    })
      .ElseIf(ro.y.greaterThan(u.uCloudTop), () => {
        If(rd.y.lessThan(-0.012), () => {
          tEnter.assign(u.uCloudTop.sub(ro.y).div(rd.y));
          tExit.assign(u.uCloudBottom.sub(ro.y).div(rd.y));
          hitSlab.assign(true);
        });
      })
      .Else(() => {
        // Camera is inside the volumetric cloud layer!
        tEnter.assign(25.0);
        If(rd.y.greaterThan(0.01), () => {
          tExit.assign(u.uCloudTop.sub(ro.y).div(rd.y));
        })
          .ElseIf(rd.y.lessThan(-0.01), () => {
            tExit.assign(u.uCloudBottom.sub(ro.y).div(rd.y));
          })
          .Else(() => {
            tExit.assign(26000.0);
          });
        hitSlab.assign(true);
      });

    const accumLight = vec3(0.0).toVar();
    const transmittance = float(1.0).toVar();

    If(hitSlab, () => {
      const maxTraceDist = float(72000.0);
      If(tEnter.lessThan(maxTraceDist), () => {
        const tExitClamped = min(tExit, min(tEnter.add(28000.0), maxTraceDist));
        const marchLen = max(0.0, tExitClamped.sub(tEnter)).toVar();

        If(marchLen.greaterThan(20.0), () => {
          const steps = int(clamp(u.uSteps, 12.0, 48.0)).toVar();
          const stepLen = marchLen.div(float(steps)).toVar();
          const jitter = ign(screenCoordinate.xy.add(fract(u.uTime).mul(37.0)));
          const t = tEnter.add(stepLen.mul(jitter)).toVar();

          const sunDir = normalize(u.uSunDir).toVar();
          const cosTheta = dot(rd, sunDir).toVar();
          // Dual-lobe Henyey-Greenstein: bright forward silver-lining + soft back-scatter
          const phase = mix(hgPhase(cosTheta, float(-0.25)), hgPhase(cosTheta, float(0.72)), 0.75);
          const phaseEnergy = float(0.52).add(phase.mul(1.45).mul(u.uSilverIntensity)).toVar();
          const slabThickness = max(u.uCloudTop.sub(u.uCloudBottom), 1.0).toVar();

          Loop(48, ({ i }) => {
            If(i.greaterThanEqual(steps).or(transmittance.lessThan(0.03)), () => {
              Break();
            });

            const pBase = ro.add(rd.mul(t));
            // Gentle Earth curvature drop at long distance so clouds kiss the horizon naturally
            const horizVec = pBase.xz.sub(ro.xz);
            const horizDistSq = dot(horizVec, horizVec);
            const p = vec3(pBase.x, pBase.y.add(horizDistSq.mul(0.000000045)), pBase.z).toVar();

            const dens = sampleCloudDensity(p).toVar();
            If(dens.greaterThan(0.004), () => {
              // 2-tap sun-direction optical depth march (fast self-shadowing & sunlit top ridges)
              const dSun1 = sampleCloudDensity(p.add(sunDir.mul(240.0)));
              const dSun2 = sampleCloudDensity(p.add(sunDir.mul(680.0)));
              const sunOptDepth = dSun1.mul(240.0).add(dSun2.mul(440.0)).mul(0.0028).toVar();

              // Powder effect + Beer-Lambert multi-scattering approximation
              const beer = exp(sunOptDepth.mul(-1.85));
              const multiScatter = exp(sunOptDepth.mul(-0.42)).mul(0.55);
              const lightTrans = mix(beer, multiScatter, 0.38);

              const hNorm = clamp(p.y.sub(u.uCloudBottom).div(slabThickness), 0.0, 1.0);
              const ambient = mix(u.uAmbientBot, u.uAmbientTop, smoothstep(0.0, 0.85, hNorm));
              const direct = u.uSunColor.mul(lightTrans).mul(phaseEnergy);

              const rawSampleColor = ambient.add(direct);
              const stepTrans = exp(dens.mul(stepLen).mul(-0.00225)).toVar();
              // Distance aerial haze blend into horizon fog
              const fogFade = float(1.0).sub(exp(t.mul(-0.000018)));
              const sampleColor = mix(rawSampleColor, u.uFogColor, fogFade.mul(0.68));

              accumLight.addAssign(transmittance.mul(sampleColor).mul(float(1.0).sub(stepTrans)));
              transmittance.mulAssign(stepTrans);
            });

            t.addAssign(stepLen);
          });
        });
      });
    });

    const cloudAlpha = float(1.0).sub(transmittance).toVar();

    // Horizon distance smoothing so slab edge never shows a hard geometric line
    const elevMask = smoothstep(0.012, 0.095, abs(rd.y)).toVar();
    If(ro.y.greaterThanEqual(u.uCloudBottom).and(ro.y.lessThanEqual(u.uCloudTop)), () => {
      elevMask.assign(1.0);
    });
    cloudAlpha.mulAssign(elevMask);
    accumLight.mulAssign(elevMask);

    // Composite high cirrus behind low cumulus (or in front if flying above cirrus)
    const invCloudAlpha = float(1.0).sub(cloudAlpha);
    const finalRgb = accumLight.add(invCloudAlpha.mul(cirrusCol).mul(cirrusAlpha));
    const finalAlpha = clamp(cloudAlpha.add(invCloudAlpha.mul(cirrusAlpha)), 0.0, 0.98).toVar();

    // Straight-alpha output (alphaTest: 0.004 on MeshBasicNodeMaterial discards transparent pixels)
    return vec4(finalRgb.div(max(finalAlpha, 0.001)), finalAlpha);
  })();
}

export class VolumetricClouds {
  constructor(scene) {
    this.scene = scene;
    this.enabled = true;
    this.group = new THREE.Group();
    this.group.name = 'VolumetricCloudsGroup';
    this.scene.add(this.group);

    this.noiseTex = createCloudNoiseTexture(256);

    // 15 shared uniforms (14 TSL uniform nodes + noiseTex reference) shared by canopyMesh & domeMesh
    this.uniforms = {
      uNoiseTex: { value: this.noiseTex },
      uSunDir: uniform(new THREE.Vector3(0.4, 0.7, 0.5).normalize()),
      uSunColor: uniform(new THREE.Color(0xfff5e4)),
      uAmbientTop: uniform(new THREE.Color(0xdbeafe)),
      uAmbientBot: uniform(new THREE.Color(0x6c7c93)),
      uFogColor: uniform(new THREE.Color(0xbfd9f2)),
      uWindOffset: uniform(new THREE.Vector2(0, 0)),
      uOriginUvMacro: uniform(new THREE.Vector2(0, 0)),
      uOriginUvMid: uniform(new THREE.Vector2(0, 0)),
      uOriginUvDet: uniform(new THREE.Vector2(0, 0)),
      uOriginUvCir1: uniform(new THREE.Vector2(0, 0)),
      uOriginUvCir2: uniform(new THREE.Vector2(0, 0)),
      uTime: uniform(0),
      uCloudBottom: uniform(1650),
      uCloudTop: uniform(3250),
      uCoverage: uniform(0.46),
      uDensityScale: uniform(0.95),
      uSilverIntensity: uniform(1.0),
      uCirrusOpacity: uniform(0.34),
      uSteps: uniform(32),
    };

    const sharedCloudColorNode = createCloudColorNode(this.noiseTex, this.uniforms);

    this.material = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      fog: false,
      alphaTest: 0.004,
    });
    this.material.colorNode = sharedCloudColorNode;

    // 1. Horizontal slab canopy (used when camera is cleanly below or above the cloud layer,
    //    so aircraft & tall peaks sort with physically accurate depth against the cloud deck!)
    const discGeo = new THREE.PlaneGeometry(360000, 360000, 1, 1);
    discGeo.rotateX(-Math.PI / 2);
    this.canopyMesh = new THREE.Mesh(discGeo, this.material);
    this.canopyMesh.frustumCulled = false;
    this.canopyMesh.renderOrder = -1;
    this.group.add(this.canopyMesh);

    // 2. Full 360° sky dome (activated smoothly when camera flies INSIDE the cloud layer)
    const domeGeo = new THREE.SphereGeometry(160000, 24, 16);
    this.domeMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.BackSide,
      fog: false,
      alphaTest: 0.004,
    });
    this.domeMat.colorNode = sharedCloudColorNode;

    this.domeMesh = new THREE.Mesh(domeGeo, this.domeMat);
    this.domeMesh.frustumCulled = false;
    this.domeMesh.renderOrder = -1;
    this.domeMesh.visible = false;
    this.group.add(this.domeMesh);
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    this.group.visible = this.enabled;
  }

  /**
   * Compensates render-time floating-origin shifts in CPU float64 modulo UV space
   * so volumetric clouds and ground cloud shadows remain 100% continuous with zero pop.
   */
  setOriginOffset(ox = 0, oz = 0) {
    const mod1 = (v) => ((v % 1) + 1) % 1;
    this.uniforms.uOriginUvMacro.value.set(mod1(ox * 0.000018), mod1(oz * 0.000018));
    this.uniforms.uOriginUvMid.value.set(mod1(ox * 0.000062), mod1(oz * 0.000062));
    this.uniforms.uOriginUvDet.value.set(mod1(ox * 0.000185), mod1(oz * 0.000185));
    this.uniforms.uOriginUvCir1.value.set(mod1(ox * 0.000011), mod1(oz * 0.000011));
    this.uniforms.uOriginUvCir2.value.set(mod1(ox * 0.000027), mod1(oz * 0.000027));
  }

  setSteps(steps) {
    this.uniforms.uSteps.value = Math.max(12, Math.min(48, steps || 32));
  }

  applyAtmosphere({ timeOfDay, weather, sunVec, fogColor }) {
    this.uniforms.uSunDir.value.copy(sunVec).normalize();
    if (fogColor) {
      this.uniforms.uFogColor.value.copy(fogColor);
    }

    // Time-of-day cloud lighting palette
    const sunCol = this.uniforms.uSunColor.value;
    const ambTop = this.uniforms.uAmbientTop.value;
    const ambBot = this.uniforms.uAmbientBot.value;
    let silver = 1.0;

    if (timeOfDay === 'dawn') {
      sunCol.set('#ffcf96');
      ambTop.set('#f5d0c5');
      ambBot.set('#6b647a');
      silver = 1.25;
    } else if (timeOfDay === 'dusk') {
      sunCol.set('#ff9952');
      ambTop.set('#f0a884');
      ambBot.set('#4c3d4f');
      silver = 1.35;
    } else if (timeOfDay === 'night') {
      sunCol.set('#3f5885');
      ambTop.set('#1e2c48');
      ambBot.set('#0e1628');
      silver = 0.55;
    } else {
      sunCol.set('#fffbf0');
      ambTop.set('#dceaf7');
      ambBot.set('#7a8ca3');
      silver = 1.0;
    }

    // Weather cloud deck geometry, coverage & density
    let bottom = 1700;
    let top = 3300;
    let coverage = 0.45;
    let density = 0.95;
    let cirrus = 0.36;

    switch (weather) {
      case 'clear':
        bottom = 1850;
        top = 3550;
        coverage = 0.43;
        density = 1.12;
        cirrus = 0.26;
        break;
      case 'overcast':
        bottom = 1150;
        top = 2950;
        coverage = 0.82;
        density = 1.42;
        cirrus = 0.16;
        sunCol.multiplyScalar(0.72);
        ambBot.multiplyScalar(0.78);
        break;
      case 'rain':
        bottom = 880;
        top = 2800;
        coverage = 0.88;
        density = 1.55;
        cirrus = 0.08;
        sunCol.multiplyScalar(0.48);
        ambTop.multiplyScalar(0.65);
        ambBot.multiplyScalar(0.56);
        silver *= 0.72;
        break;
      case 'snow':
        bottom = 950;
        top = 2700;
        coverage = 0.84;
        density = 1.38;
        cirrus = 0.14;
        sunCol.lerp(new THREE.Color('#dbe8f5'), 0.45);
        ambTop.lerp(new THREE.Color('#cfdbe8'), 0.4);
        ambBot.lerp(new THREE.Color('#7f8fa4'), 0.35);
        break;
      case 'wind':
        bottom = 1400;
        top = 3150;
        coverage = 0.68;
        density = 1.28;
        cirrus = 0.52;
        sunCol.multiplyScalar(0.9);
        break;
    }

    this.uniforms.uCloudBottom.value = bottom;
    this.uniforms.uCloudTop.value = top;
    this.uniforms.uCoverage.value = coverage;
    this.uniforms.uDensityScale.value = density;
    this.uniforms.uSilverIntensity.value = silver;
    this.uniforms.uCirrusOpacity.value = timeOfDay === 'night' ? cirrus * 0.45 : cirrus;
  }

  update(dt, cameraPos, wind) {
    if (!this.enabled || !cameraPos) return;

    this.uniforms.uTime.value += dt;
    if (wind) {
      this.uniforms.uWindOffset.value.x -= wind.vx * dt * 2.2;
      this.uniforms.uWindOffset.value.y -= wind.vz * dt * 2.2;
    }

    const bottom = this.uniforms.uCloudBottom.value;
    const top = this.uniforms.uCloudTop.value;
    const camY = cameraPos.y;
    const insideMargin = 85;

    if (camY < bottom - insideMargin) {
      // Looking up from below cloud base
      this.canopyMesh.visible = true;
      this.domeMesh.visible = false;
      this.canopyMesh.position.set(cameraPos.x, bottom, cameraPos.z);
    } else if (camY > top + insideMargin) {
      // Cruising above cloud tops -> dramatic sea of clouds!
      this.canopyMesh.visible = true;
      this.domeMesh.visible = false;
      this.canopyMesh.position.set(cameraPos.x, top, cameraPos.z);
    } else {
      // Flying directly through the cloud layer
      this.canopyMesh.visible = false;
      this.domeMesh.visible = true;
      this.domeMesh.position.copy(cameraPos);
    }
  }

  dispose() {
    this.noiseTex.dispose();
    this.material.dispose();
    this.domeMat.dispose();
    this.canopyMesh.geometry.dispose();
    this.domeMesh.geometry.dispose();
  }
}
