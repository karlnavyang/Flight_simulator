import * as THREE from 'three';

/**
 * Shared Directional Atmospheric Scattering & Aerial Perspective (Rayleigh + Mie Haze).
 *
 * Replaces Three.js's flat isotropic FogExp2 color with view-direction and altitude-aware
 * atmospheric scattering:
 *  - Looking toward the sun adds warm Mie forward-scattering glow (golden dawn/dusk haze).
 *  - Looking away from the sun preserves crisp cool Rayleigh blue-grey mountain depth.
 *  - Higher elevations experience naturally thinner haze while valleys stay atmospheric.
 */

export function createAerialPerspectiveUniforms() {
  return {
    uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.5).normalize() },
    uSunScatterColor: { value: new THREE.Color(0xfff1d0) },
    uAerialStrength: { value: 0.65 },
    uHeightFalloff: { value: 0.00011 },
  };
}

/**
 * Safely chains an onBeforeCompile hook onto any Three.js material without clobbering
 * existing shader customizations (e.g. CityBuildingsManager facade shader or tail-lighting).
 */
export function chainOnBeforeCompile(material, key, patchFn) {
  if (!material) return;
  material.userData = material.userData || {};
  if (material.userData[`_shaderPatched_${key}`]) return;
  material.userData[`_shaderPatched_${key}`] = true;

  const prevCompile = material.onBeforeCompile;
  const prevKeyFn = material.customProgramCacheKey;

  material.customProgramCacheKey = () => {
    const base = typeof prevKeyFn === 'function' ? prevKeyFn.call(material) : '';
    return base ? `${base}|${key}` : key;
  };

  material.onBeforeCompile = (shader, renderer) => {
    if (typeof prevCompile === 'function') {
      prevCompile.call(material, shader, renderer);
    }
    patchFn(shader, renderer);
  };

  material.needsUpdate = true;
}

/**
 * Patches a MeshStandardMaterial / MeshLambertMaterial / MeshPhysicalMaterial with
 * directional sun-facing Mie scattering and altitude-attenuated aerial perspective.
 */
export function applyAerialPerspective(material, sharedUniforms) {
  if (!material || !sharedUniforms) return;

  chainOnBeforeCompile(material, 'aerial_perspective_v1', (shader) => {
    shader.uniforms.uAPSunDir = sharedUniforms.uSunDir;
    shader.uniforms.uAPSunScatterColor = sharedUniforms.uSunScatterColor;
    shader.uniforms.uAPStrength = sharedUniforms.uAerialStrength;
    shader.uniforms.uAPHeightFalloff = sharedUniforms.uHeightFalloff;

    // 1. Vertex shader: pass world-space position (handling InstancedMesh automatically)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWorldPosAP;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vec4 apWp = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  apWp = instanceMatrix * apWp;
#endif
vWorldPosAP = ( modelMatrix * apWp ).xyz;`,
      );

    // 2. Fragment shader: upgrade fog_fragment with directional Mie scattering & altitude falloff
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uAPSunDir;
uniform vec3 uAPSunScatterColor;
uniform float uAPStrength;
uniform float uAPHeightFalloff;
varying vec3 vWorldPosAP;`,
      )
      .replace(
        '#include <fog_fragment>',
        `#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  vec3 apRay = vWorldPosAP - cameraPosition;
  float apDist = length(apRay);
  vec3 apViewDir = apRay / max(apDist, 0.001);
  float apSunDot = max(dot(apViewDir, normalize(uAPSunDir)), 0.0);
  float apMie = pow(apSunDot, 3.8) * 0.56 + pow(apSunDot, 16.0) * 0.44;
  float apElevAtten = exp(-max(vWorldPosAP.y, 0.0) * uAPHeightFalloff);
  // Crisp foreground clear-air window keeps runway, aircraft & nearby terminals razor-sharp with zero milky haze
  float apClearWindow = smoothstep(140.0, 1450.0, apDist);
  float apFinalFog = clamp(fogFactor * (0.56 + 0.44 * apElevAtten) * apClearWindow, 0.0, 1.0);
  // Luminous warm-gold Mie forward scattering toward the sun vs crisp cool Rayleigh blue away from sun
  float apHorizonMask = smoothstep(0.65, -0.05, apViewDir.y);
  vec3 apScatterCol = mix(fogColor, uAPSunScatterColor, clamp(apMie * uAPStrength * (0.52 + 0.48 * apHorizonMask), 0.0, 0.90));
  gl_FragColor.rgb = mix( gl_FragColor.rgb, apScatterCol, apFinalFog );
#endif`,
      );
  });
}
