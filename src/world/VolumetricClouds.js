import * as THREE from 'three';

/**
 * GPU Raymarched Volumetric Cloud Layer for Three.js Flight Simulator.
 *
 * Features:
 * - Pre-baked tileable 256x256 RGBA FBM + cellular Worley cloud noise DataTexture (fast single-tap sampling)
 * - Full altitude awareness:
 *     * Below cloud base  -> raymarches upward through puffy illuminated undersides & silver linings
 *     * Inside cloud slab -> immersive 360° volumetric cloud shroud
 *     * Above cloud tops  -> dramatic sea of clouds (云海) over terrain while keeping aircraft in front
 * - Dual-lobe Henyey-Greenstein phase function + Beer-Lambert optical depth & dark-base vertical gradient
 * - Full Three.js logarithmicDepthBuffer compatibility
 */

function fract(x) {
  return x - Math.floor(x);
}

function hash2(ix, iy, period, seed) {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  const h = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return fract(h);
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
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

varying vec3 vWorldPos;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
  #include <logdepthbuf_vertex>
}
`;

const FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform sampler2D uNoiseTex;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbientTop;
uniform vec3 uAmbientBot;
uniform vec3 uFogColor;
uniform vec2 uWindOffset;
uniform float uTime;
uniform float uCloudBottom;
uniform float uCloudTop;
uniform float uCoverage;
uniform float uDensityScale;
uniform float uSilverIntensity;
uniform float uCirrusOpacity;
uniform float uSteps;

varying vec3 vWorldPos;

// Interleaved Gradient Noise to remove raymarch slicing bands
float ign(vec2 p) {
  vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(magic.z * fract(dot(p, magic.xy)));
}

float hgPhase(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 0.05);
  return (1.0 - g2) / (4.0 * 3.14159265 * pow(denom, 1.5));
}

float sampleCloudDensity(vec3 p) {
  float h = clamp((p.y - uCloudBottom) / max(uCloudTop - uCloudBottom, 1.0), 0.0, 1.0);
  if (h <= 0.0 || h >= 1.0) return 0.0;

  // Rounded cumulus vertical profile (flat-ish base, dome top)
  float heightProfile = smoothstep(0.0, 0.16, h) * smoothstep(1.0, 0.42, h);

  vec2 uvMacro = p.xz * 0.000018 + uWindOffset * 0.000018;
  vec2 uvMid   = p.xz * 0.000062 + uWindOffset * 0.000032 + vec2(h * 0.14, -h * 0.09);
  vec2 uvDet   = p.xz * 0.000185 - uWindOffset * 0.000050 + vec2(-h * 0.22, h * 0.18);

  vec4 nMacro = texture2D(uNoiseTex, uvMacro);
  vec4 nMid   = texture2D(uNoiseTex, uvMid);
  vec4 nDet   = texture2D(uNoiseTex, uvDet);

  // Macro weather coverage + billowing mid structure
  float baseShape = nMacro.r * 0.62 + nMid.g * 0.38;
  // Remap by coverage threshold
  float cov = clamp(uCoverage, 0.05, 0.96);
  float d = smoothstep(1.0 - cov, 1.0 - cov * 0.18, baseShape);
  if (d <= 0.001) return 0.0;

  // Fine edge erosion (stronger near top & edges for crispy cumulus cauliflower look)
  float erosion = mix(nDet.b, nMid.b, 0.35) * (0.28 + 0.25 * h);
  d = clamp((d - erosion * (1.0 - d * 0.55)) * 1.45, 0.0, 1.0);

  return d * heightProfile * uDensityScale;
}

void main() {
  #include <logdepthbuf_fragment>

  vec3 ro = cameraPosition;
  vec3 rd = normalize(vWorldPos - ro);

  // Subtle high-altitude cirrus veil above 7.2 km
  vec3 cirrusCol = vec3(0.0);
  float cirrusAlpha = 0.0;
  float cirrusAlt = 7600.0;
  if (uCirrusOpacity > 0.01 && abs(rd.y) > 0.025) {
    float tCir = (cirrusAlt - ro.y) / rd.y;
    if (tCir > 0.0 && tCir < 170000.0) {
      vec3 cp = ro + rd * tCir;
      vec2 cuv1 = cp.xz * 0.000011 + uWindOffset * 0.000012;
      vec2 cuv2 = cp.xz * 0.000027 + uWindOffset * 0.000020;
      float c1 = texture2D(uNoiseTex, cuv1).a;
      float c2 = texture2D(uNoiseTex, cuv2).g;
      float cMask = smoothstep(0.56, 0.88, c1 * 0.68 + c2 * 0.32);
      float distFade = exp(-tCir * 0.000014);
      cirrusAlpha = cMask * uCirrusOpacity * distFade * smoothstep(0.025, 0.14, abs(rd.y));
      cirrusCol = mix(uAmbientTop, uSunColor, 0.55) * 1.08;
    }
  }

  // Earth-curvature drop approximation keeps distant clouds curving smoothly toward the horizon
  // Slab intersection with [uCloudBottom, uCloudTop]
  float tEnter = 0.0;
  float tExit = 0.0;
  bool hitSlab = false;

  if (ro.y < uCloudBottom) {
    if (rd.y > 0.012) {
      tEnter = (uCloudBottom - ro.y) / rd.y;
      tExit  = (uCloudTop - ro.y) / rd.y;
      hitSlab = true;
    }
  } else if (ro.y > uCloudTop) {
    if (rd.y < -0.012) {
      tEnter = (uCloudTop - ro.y) / rd.y;
      tExit  = (uCloudBottom - ro.y) / rd.y;
      hitSlab = true;
    }
  } else {
    // Camera is inside the volumetric cloud layer!
    tEnter = 25.0;
    if (rd.y > 0.01) {
      tExit = (uCloudTop - ro.y) / rd.y;
    } else if (rd.y < -0.01) {
      tExit = (uCloudBottom - ro.y) / rd.y;
    } else {
      tExit = 26000.0;
    }
    hitSlab = true;
  }

  vec3 accumLight = vec3(0.0);
  float transmittance = 1.0;

  if (hitSlab) {
    float maxTraceDist = 72000.0;
    if (tEnter < maxTraceDist) {
      tExit = min(tExit, min(tEnter + 28000.0, maxTraceDist));
      float marchLen = max(0.0, tExit - tEnter);

      if (marchLen > 20.0) {
        int steps = int(clamp(uSteps, 12.0, 48.0));
        float stepLen = marchLen / float(steps);
        float jitter = ign(gl_FragCoord.xy + fract(uTime) * 37.0);
        float t = tEnter + stepLen * jitter;

        vec3 sunDir = normalize(uSunDir);
        float cosTheta = dot(rd, sunDir);
        // Dual-lobe Henyey-Greenstein: bright forward silver-lining + soft back-scatter
        float phase = mix(hgPhase(cosTheta, -0.25), hgPhase(cosTheta, 0.72), 0.75);
        float phaseEnergy = 0.52 + phase * 1.45 * uSilverIntensity;

        for (int i = 0; i < 48; i++) {
          if (i >= steps || transmittance < 0.03) break;
          vec3 p = ro + rd * t;
          // Gentle Earth curvature drop at long distance so clouds kiss the horizon naturally
          float horizDist = length(p.xz - ro.xz);
          p.y += (horizDist * horizDist) * 0.000000045;

          float dens = sampleCloudDensity(p);
          if (dens > 0.004) {
            // 2-tap sun-direction optical depth march (fast self-shadowing & sunlit top ridges)
            float dSun1 = sampleCloudDensity(p + sunDir * 240.0);
            float dSun2 = sampleCloudDensity(p + sunDir * 680.0);
            float sunOptDepth = (dSun1 * 240.0 + dSun2 * 440.0) * 0.0028;

            // Powder effect + Beer-Lambert multi-scattering approximation
            float beer = exp(-sunOptDepth * 1.85);
            float multiScatter = exp(-sunOptDepth * 0.42) * 0.55;
            float lightTrans = mix(beer, multiScatter, 0.38);

            float hNorm = clamp((p.y - uCloudBottom) / max(uCloudTop - uCloudBottom, 1.0), 0.0, 1.0);
            vec3 ambient = mix(uAmbientBot, uAmbientTop, smoothstep(0.0, 0.85, hNorm));
            vec3 direct  = uSunColor * lightTrans * phaseEnergy;

            // Slight warm-dark extinction inside thick rain clouds
            vec3 sampleColor = ambient + direct;

            float stepTrans = exp(-dens * stepLen * 0.00225);
            // Distance aerial haze blend into horizon fog
            float fogFade = 1.0 - exp(-t * 0.000018);
            sampleColor = mix(sampleColor, uFogColor, fogFade * 0.68);

            accumLight += transmittance * sampleColor * (1.0 - stepTrans);
            transmittance *= stepTrans;
          }
          t += stepLen;
        }
      }
    }
  }

  float cloudAlpha = 1.0 - transmittance;

  // Horizon distance smoothing so slab edge never shows a hard geometric line
  float elevMask = smoothstep(0.012, 0.095, abs(rd.y));
  if (ro.y >= uCloudBottom && ro.y <= uCloudTop) {
    elevMask = 1.0;
  }
  cloudAlpha *= elevMask;
  accumLight *= elevMask;

  // Composite high cirrus behind low cumulus (or in front if flying above cirrus)
  vec3 finalRgb = accumLight + (1.0 - cloudAlpha) * cirrusCol * cirrusAlpha;
  float finalAlpha = clamp(cloudAlpha + (1.0 - cloudAlpha) * cirrusAlpha, 0.0, 0.98);

  if (finalAlpha < 0.004) discard;
  gl_FragColor = vec4(finalRgb / max(finalAlpha, 0.001), finalAlpha);
}
`;

export class VolumetricClouds {
  constructor(scene) {
    this.scene = scene;
    this.enabled = true;
    this.group = new THREE.Group();
    this.group.name = 'VolumetricCloudsGroup';
    this.scene.add(this.group);

    this.noiseTex = createCloudNoiseTexture(256);

    this.uniforms = {
      uNoiseTex: { value: this.noiseTex },
      uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.5).normalize() },
      uSunColor: { value: new THREE.Color(0xfff5e4) },
      uAmbientTop: { value: new THREE.Color(0xdbeafe) },
      uAmbientBot: { value: new THREE.Color(0x6c7c93) },
      uFogColor: { value: new THREE.Color(0xbfd9f2) },
      uWindOffset: { value: new THREE.Vector2(0, 0) },
      uTime: { value: 0 },
      uCloudBottom: { value: 1650 },
      uCloudTop: { value: 3250 },
      uCoverage: { value: 0.46 },
      uDensityScale: { value: 0.95 },
      uSilverIntensity: { value: 1.0 },
      uCirrusOpacity: { value: 0.34 },
      uSteps: { value: 32 },
    };

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      fog: false,
    });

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
    this.domeMat = this.material.clone();
    this.domeMat.uniforms = this.uniforms;
    this.domeMat.side = THREE.BackSide;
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
        sunCol.multiplyScalar(0.90);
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
