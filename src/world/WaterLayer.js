import * as THREE from 'three';

/**
 * Animated Coastal & Ocean Water Shader (Bohai Bay / Yellow Sea / coastal waterways).
 * Reuses environment/textures/water_normal.png with:
 * - Dual-layer scrolling multi-scale wave normals
 * - Schlick Fresnel sky reflection + deep marine absorption color
 * - Crisp sun specular wave sparkle (glitter path)
 * - Directional Rayleigh/Mie aerial perspective & FogExp2 blending
 * - Full Three.js logarithmicDepthBuffer compatibility
 */

const WATER_VERT = /* glsl */ `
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

const WATER_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform sampler2D uNormalMap;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyColor;
uniform vec3 uDeepColor;
uniform vec3 uShallowColor;
uniform vec3 uFogColor;
uniform vec3 uSunScatterColor;
uniform float uFogDensity;
uniform float uAerialStrength;
uniform float uWaveScale;

varying vec3 vWorldPos;

vec3 sampleWaveNormal(vec2 xz, float t) {
  vec2 uv1 = xz * (0.0024 * uWaveScale) + vec2(t * 0.018, t * 0.011);
  vec2 uv2 = xz * (0.0068 * uWaveScale) + vec2(-t * 0.025, t * 0.019);
  vec2 uv3 = xz * (0.0190 * uWaveScale) + vec2(t * 0.032, -t * 0.027);

  vec3 n1 = texture2D(uNormalMap, uv1).rgb * 2.0 - 1.0;
  vec3 n2 = texture2D(uNormalMap, uv2).rgb * 2.0 - 1.0;
  vec3 n3 = texture2D(uNormalMap, uv3).rgb * 2.0 - 1.0;

  // Map tangent-space normal (XY horizontal, Z up) to world Y-up
  vec2 slope = n1.xy * 0.50 + n2.xy * 0.34 + n3.xy * 0.16;
  return normalize(vec3(slope.x * 0.55, 1.0, slope.y * 0.55));
}

void main() {
  #include <logdepthbuf_fragment>

  vec3 toCam = cameraPosition - vWorldPos;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 0.001);
  vec3 L = normalize(uSunDir);

  // Fade fine wave bumpiness smoothly at very long distances to prevent aliasing shimmer
  float distDamp = smoothstep(55000.0, 1200.0, dist);
  vec3 N = normalize(mix(vec3(0.0, 1.0, 0.0), sampleWaveNormal(vWorldPos.xz, uTime), 0.25 + 0.75 * distDamp));

  // Schlick Fresnel (water F0 ≈ 0.02)
  float NoV = max(dot(N, V), 0.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);

  // Base water scattering (richer teal-blue when viewed from above, bright sky reflection at grazing angle)
  float sunElev = clamp(L.y * 1.4 + 0.1, 0.0, 1.0);
  vec3 waterBody = mix(uDeepColor, uShallowColor, 0.22 * sunElev) * (0.35 + 0.65 * sunElev);
  vec3 reflSky = mix(uSkyColor, uFogColor, 0.28);
  vec3 color = mix(waterBody, reflSky, clamp(fresnel * 0.88 + 0.06, 0.0, 0.92));

  // Crisp sun specular sparkle path across wave crests
  if (L.y > -0.02) {
    vec3 H = normalize(L + V);
    float NoH = max(dot(N, H), 0.0);
    float specBroad = pow(NoH, 48.0) * 0.35;
    float specSharp = pow(NoH, 380.0) * 2.4 * distDamp;
    float sunVis = smoothstep(-0.02, 0.10, L.y);
    color += uSunColor * (specBroad + specSharp) * sunVis;
  }

  // Directional Rayleigh/Mie aerial perspective matching terrain & buildings
  float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
  vec3 viewDir = -V;
  float sunDot = max(dot(viewDir, L), 0.0);
  float mie = pow(sunDot, 4.5) * 0.58 + pow(sunDot, 20.0) * 0.42;
  vec3 scatterFog = mix(uFogColor, uSunScatterColor, clamp(mie * uAerialStrength, 0.0, 0.85));
  color = mix(color, scatterFog, clamp(fogFactor, 0.0, 1.0));

  gl_FragColor = vec4(color, 1.0);
}
`;

export class WaterLayer {
  constructor(scene) {
    this.scene = scene;
    this.enabled = true;

    const loader = new THREE.TextureLoader();
    this.normalMap = loader.load('./environment/textures/water_normal.png');
    this.normalMap.wrapS = THREE.RepeatWrapping;
    this.normalMap.wrapT = THREE.RepeatWrapping;
    this.normalMap.anisotropy = 8;

    this.uniforms = {
      uNormalMap: { value: this.normalMap },
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.5).normalize() },
      uSunColor: { value: new THREE.Color(0xfff5e0) },
      uSkyColor: { value: new THREE.Color(0x6ba6e0) },
      uDeepColor: { value: new THREE.Color(0x0c2842) },
      uShallowColor: { value: new THREE.Color(0x18526e) },
      uFogColor: { value: new THREE.Color(0xbfd9f2) },
      uSunScatterColor: { value: new THREE.Color(0xfff1d0) },
      uFogDensity: { value: 0.000014 },
      uAerialStrength: { value: 0.55 },
      uWaveScale: { value: 1.0 },
    };

    const geo = new THREE.PlaneGeometry(520000, 520000, 1, 1);
    geo.rotateX(-Math.PI / 2);
    this.material = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      uniforms: this.uniforms,
      fog: false,
    });

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.name = 'CoastalWaterLayer';
    // Placed just below 0m so open sea tiles (recessed to -2.8m) expose animated ocean
    // without ever flooding flat inland terrain or low coastal airports
    this.mesh.position.y = -0.25;
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    this.mesh.visible = this.enabled;
  }

  syncAtmosphere(environment) {
    if (!environment) return;
    this.uniforms.uSunDir.value.copy(environment.sunVec).normalize();
    this.uniforms.uSunColor.value.copy(environment.sunLight.color);
    this.uniforms.uSkyColor.value.copy(environment.hemiLight.color);
    this.uniforms.uFogColor.value.copy(environment.fog.color);
    this.uniforms.uFogDensity.value = environment.fog.density;
    this.uniforms.uSunScatterColor.value.copy(environment.aerialUniforms.uSunScatterColor.value);
    this.uniforms.uAerialStrength.value = environment.aerialUniforms.uAerialStrength.value;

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
