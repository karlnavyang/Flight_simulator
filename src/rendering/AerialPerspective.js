import * as THREE from 'three/webgpu';
import {
  Fn,
  uniform,
  positionWorld,
  cameraPosition,
  fog,
  float,
  length,
  max,
  dot,
  normalize,
  pow,
  exp,
  smoothstep,
  clamp,
  mix,
} from 'three/tsl';

/**
 * Shared Directional Atmospheric Scattering & Aerial Perspective (Rayleigh + Mie Haze) for WebGPU / TSL.
 *
 * Replaces flat isotropic FogExp2 color globally via `scene.fogNode` with view-direction and
 * altitude-aware atmospheric scattering:
 *  - Looking toward the sun adds warm Mie forward-scattering glow (golden dawn/dusk haze).
 *  - Looking away from the sun preserves crisp cool Rayleigh blue-grey mountain depth.
 *  - Higher elevations experience naturally thinner haze while valleys stay atmospheric.
 *  - A 140m..1450m foreground clear-air window keeps aircraft, runways & terminals haze-free.
 */

export function createAerialPerspectiveUniforms() {
  return {
    uFogColor: uniform(new THREE.Color(0xbfd9f2)),
    uFogDensity: uniform(0.000014),
    uSunDir: uniform(new THREE.Vector3(0.4, 0.7, 0.5).normalize()),
    uSunScatterColor: uniform(new THREE.Color(0xfff1d0)),
    uAerialStrength: uniform(0.65),
    uHeightFalloff: uniform(0.00011),
  };
}

/**
 * Builds the global TSL `scene.fogNode` along with its live TSL uniform bindings.
 * Automatically applied by WebGPURenderer to every material with `material.fog === true`,
 * while skipping sky dome, stars, clouds, water, and 3D HUD guides (`fog: false`).
 */
export function createAerialPerspectiveFogNode(sharedUniforms = null) {
  const uniforms = sharedUniforms || createAerialPerspectiveUniforms();
  const {
    uFogColor,
    uFogDensity,
    uSunDir,
    uSunScatterColor,
    uAerialStrength,
    uHeightFalloff,
  } = uniforms;

  const fogNode = Fn(() => {
    const apRay = positionWorld.sub(cameraPosition);
    const apDist = length(apRay);
    const apViewDir = apRay.div(max(apDist, float(0.001)));

    // Exponential-squared optical depth matching FogExp2
    const fogFactor = float(1.0).sub(
      exp(uFogDensity.mul(uFogDensity).mul(apDist).mul(apDist).negate()),
    );

    // Directional Mie forward scattering toward the sun vs cool Rayleigh blue away from sun
    const apSunDot = max(dot(apViewDir, normalize(uSunDir)), float(0.0));
    const apMie = pow(apSunDot, float(3.8)).mul(0.56).add(pow(apSunDot, float(16.0)).mul(0.44));

    // Higher elevations experience thinner haze while valleys remain atmospheric
    const apElevAtten = exp(max(positionWorld.y, float(0.0)).mul(uHeightFalloff).negate());

    // Crisp foreground clear-air window keeps runway, aircraft & nearby terminals razor-sharp
    const apClearWindow = smoothstep(float(140.0), float(1450.0), apDist);
    const apFinalFog = clamp(
      fogFactor.mul(float(0.56).add(apElevAtten.mul(0.44))).mul(apClearWindow),
      float(0.0),
      float(1.0),
    );

    // Horizon mask (strictly low < high for WGSL compliance: 1.0 near/below horizon -> 0.0 high sky)
    const apHorizonMask = float(1.0).sub(smoothstep(float(-0.05), float(0.65), apViewDir.y));
    const scatterWeight = clamp(
      apMie.mul(uAerialStrength).mul(float(0.52).add(apHorizonMask.mul(0.48))),
      float(0.0),
      float(0.9),
    );
    const apScatterCol = mix(uFogColor, uSunScatterColor, scatterWeight);

    return fog(apScatterCol, apFinalFog);
  })();

  return { fogNode, uniforms };
}

/**
 * Legacy no-op compatibility shims (WebGPU uses global `scene.fogNode` instead of per-material GLSL patches).
 */
export function chainOnBeforeCompile() {}

export function applyAerialPerspective() {}
