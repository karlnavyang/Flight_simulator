import * as THREE from 'three/webgpu';
import {
  Fn,
  uniform,
  texture,
  positionWorld,
  cameraPosition,
  vec2,
  vec3,
  float,
  clamp,
  max,
  mix,
  dot,
  length,
  normalize,
  exp,
  pow,
  smoothstep,
  If,
} from 'three/tsl';

/**
 * Animated Coastal & Ocean Water Shader (Bohai Bay / Yellow Sea / coastal waterways).
 * Reuses environment/textures/water_normal.png with WebGPU / TSL MeshBasicNodeMaterial:
 * - Multi-layer scrolling multi-scale wave normals
 * - Schlick Fresnel sky reflection + deep marine absorption color
 * - Crisp sun specular wave sparkle (glitter path)
 * - Directional Rayleigh/Mie aerial perspective & FogExp2 blending
 * - Full Three.js WebGPU / TSL logarithmicDepthBuffer compatibility
 */

function createWaterColorNode(normalMap, u) {
  const sampleWaveNormal = Fn(([xz, t]) => {
    const uv1 = xz.mul(u.uWaveScale.mul(0.0024)).add(vec2(t.mul(0.018), t.mul(0.011)));
    const uv2 = xz.mul(u.uWaveScale.mul(0.0068)).add(vec2(t.mul(-0.025), t.mul(0.019)));
    const uv3 = xz.mul(u.uWaveScale.mul(0.019)).add(vec2(t.mul(0.032), t.mul(-0.027)));

    const n1 = texture(normalMap, uv1).rgb.mul(2.0).sub(1.0);
    const n2 = texture(normalMap, uv2).rgb.mul(2.0).sub(1.0);
    const n3 = texture(normalMap, uv3).rgb.mul(2.0).sub(1.0);

    // Map tangent-space normal (XY horizontal, Z up) to world Y-up
    const slope = n1.xy.mul(0.5).add(n2.xy.mul(0.34)).add(n3.xy.mul(0.16));
    return normalize(vec3(slope.x.mul(0.55), 1.0, slope.y.mul(0.55)));
  });

  return Fn(() => {
    const toCam = cameraPosition.sub(positionWorld);
    const dist = length(toCam);
    const V = toCam.div(max(dist, 0.001));
    const L = normalize(u.uSunDir);

    // Fade fine wave bumpiness smoothly at very long distances to prevent aliasing shimmer
    // Uses WGSL-safe ascending smoothstep edges: 1.0 - smoothstep(1200, 55000, dist) === smoothstep(55000, 1200, dist)
    const distDamp = float(1.0).sub(smoothstep(1200.0, 55000.0, dist));
    const N = normalize(
      mix(
        vec3(0.0, 1.0, 0.0),
        sampleWaveNormal(positionWorld.xz, u.uTime),
        float(0.25).add(distDamp.mul(0.75)),
      ),
    );

    // Schlick Fresnel (water F0 ≈ 0.02)
    const NoV = max(dot(N, V), 0.0);
    const fresnel = float(0.02).add(float(0.98).mul(pow(float(1.0).sub(NoV), 5.0)));

    // Base water scattering (richer teal-blue when viewed from above, bright sky reflection at grazing angle)
    const sunElev = clamp(L.y.mul(1.4).add(0.1), 0.0, 1.0);
    const waterBody = mix(u.uDeepColor, u.uShallowColor, sunElev.mul(0.22)).mul(
      float(0.35).add(sunElev.mul(0.65)),
    );
    const reflSky = mix(u.uSkyColor, u.uFogColor, 0.28);
    const color = mix(waterBody, reflSky, clamp(fresnel.mul(0.88).add(0.06), 0.0, 0.92)).toVar();

    // Crisp sun specular sparkle path across wave crests
    If(L.y.greaterThan(-0.02), () => {
      const H = normalize(L.add(V));
      const NoH = max(dot(N, H), 0.0);
      const specBroad = pow(NoH, 48.0).mul(0.35);
      const specSharp = pow(NoH, 380.0).mul(2.4).mul(distDamp);
      const sunVis = smoothstep(-0.02, 0.1, L.y);
      color.addAssign(u.uSunColor.mul(specBroad.add(specSharp)).mul(sunVis));
    });

    // Directional Rayleigh/Mie aerial perspective matching terrain & buildings (without foreground clear-window)
    const fogFactor = float(1.0).sub(
      exp(u.uFogDensity.mul(u.uFogDensity).mul(dist).mul(dist).negate()),
    );
    const viewDir = V.negate();
    const sunDot = max(dot(viewDir, L), 0.0);
    const mie = pow(sunDot, 4.5).mul(0.58).add(pow(sunDot, 20.0).mul(0.42));
    const scatterFog = mix(
      u.uFogColor,
      u.uSunScatterColor,
      clamp(mie.mul(u.uAerialStrength), 0.0, 0.85),
    );
    return mix(color, scatterFog, clamp(fogFactor, 0.0, 1.0));
  })();
}

export class WaterLayer {
  constructor(scene) {
    this.scene = scene;
    this.enabled = true;

    const loader = new THREE.TextureLoader();
    this.normalMap = loader.load('./environment/textures/water_normal.png');
    this.normalMap.wrapS = THREE.RepeatWrapping;
    this.normalMap.wrapT = THREE.RepeatWrapping;
    this.normalMap.colorSpace = THREE.NoColorSpace;
    this.normalMap.anisotropy = 8;

    this.uniforms = {
      uNormalMap: { value: this.normalMap },
      uTime: uniform(0),
      uSunDir: uniform(new THREE.Vector3(0.4, 0.7, 0.5).normalize()),
      uSunColor: uniform(new THREE.Color(0xfff5e0)),
      uSkyColor: uniform(new THREE.Color(0x6ba6e0)),
      uDeepColor: uniform(new THREE.Color(0x0c2842)),
      uShallowColor: uniform(new THREE.Color(0x18526e)),
      uFogColor: uniform(new THREE.Color(0xbfd9f2)),
      uSunScatterColor: uniform(new THREE.Color(0xfff1d0)),
      uFogDensity: uniform(0.000014),
      uAerialStrength: uniform(0.55),
      uWaveScale: uniform(1.0),
    };

    const geo = new THREE.PlaneGeometry(520000, 520000, 1, 1);
    geo.rotateX(-Math.PI / 2);

    this.material = new THREE.MeshBasicNodeMaterial({
      fog: false,
    });
    this.material.colorNode = createWaterColorNode(this.normalMap, this.uniforms);

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.name = 'CoastalWaterLayer';
    // Ocean, coastal bays & inland waterways are now rendered directly per-pixel inside
    // TerrainManager's unified GPU Clipmap TSL shader (zero Z-fighting, zero shoreline vertex-popping,
    // and zero full-screen overdraw). Keep this plane hidden while preserving the public API.
    this.mesh.position.y = -20.0;
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    this.mesh.visible = false;
  }

  syncAtmosphere(environment) {
    if (!environment) return;
    this.uniforms.uSunDir.value.copy(environment.sunVec).normalize();
    this.uniforms.uSunColor.value.copy(environment.sunLight.color);
    this.uniforms.uSkyColor.value.copy(environment.hemiLight.color);

    const fogColor = environment.fog?.color || environment.aerialUniforms?.uFogColor?.value;
    if (fogColor) {
      this.uniforms.uFogColor.value.copy(fogColor);
    }
    const fogDensity = environment.fog?.density ?? environment.aerialUniforms?.uFogDensity?.value;
    if (typeof fogDensity === 'number') {
      this.uniforms.uFogDensity.value = fogDensity;
    }

    if (environment.aerialUniforms?.uSunScatterColor?.value) {
      this.uniforms.uSunScatterColor.value.copy(environment.aerialUniforms.uSunScatterColor.value);
    }
    if (environment.aerialUniforms?.uAerialStrength) {
      this.uniforms.uAerialStrength.value = environment.aerialUniforms.uAerialStrength.value;
    }

    const w = environment.weather;
    this.uniforms.uWaveScale.value = w === 'wind' ? 1.45 : w === 'rain' ? 1.25 : 1.0;

    if (environment.timeOfDay === 'night') {
      this.uniforms.uDeepColor.value.set('#050d1a');
      this.uniforms.uShallowColor.value.set('#0a1c30');
    } else if (environment.timeOfDay === 'dusk') {
      this.uniforms.uDeepColor.value.set('#142034');
      this.uniforms.uShallowColor.value.set('#28415a');
    } else {
      this.uniforms.uDeepColor.value.set('#0b2640');
      this.uniforms.uShallowColor.value.set('#174d68');
    }
  }

  update(dt, playerPos) {
    if (!this.enabled) return;
    this.uniforms.uTime.value += dt;
    if (playerPos) {
      // Keep ocean plane centered horizontally around player
      this.mesh.position.x = playerPos.x;
      this.mesh.position.z = playerPos.z;
    }
  }

  dispose() {
    this.normalMap.dispose();
    this.material.dispose();
    this.mesh.geometry.dispose();
  }
}
