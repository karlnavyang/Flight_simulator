import * as THREE from 'three/webgpu';
import {
  Fn,
  uniform,
  float,
  vec2,
  vec3,
  vec4,
  uv,
  texture,
  positionLocal,
  normalLocal,
  positionWorld,
  normalWorld,
  normalView,
  positionViewDirection,
  cameraPosition,
  modelWorldMatrixInverse,
  clamp,
  mix,
  smoothstep,
  step,
  select,
  min,
  max,
  abs,
  dot,
  pow,
  exp,
  sin,
  fract,
  floor,
  length,
  reflect,
} from 'three/tsl';

/** NaN-proof normalize: never divides by 0 on degenerate normals or coincident view/position points. */
function safeNormalize(v) {
  return v.div(max(length(v), float(0.0001)));
}

/** NaN-proof square (avoids WGSL/GLSL undefined behavior in pow(negative, 2.0) -> NaN on D3D12/Vulkan!). */
function sq(x) {
  return x.mul(x);
}

/**
 * Computes the exact aircraft-wrapper-space bounding box of cockpit glass vertices
 * and returns a Matrix4 mapping `mesh local position -> Canonical Flight-Deck Space`:
 *   cx in [-1, +1] (port to starboard across cockpit windshield width)
 *   cy in [ 0,  1] (lower window sill / glare shield top -> upper window brow)
 *   cz in [ 0,  1] (front windshield nose tip -> rear side-window edge; bulkhead at cz = 1.58)
 */
export function computeCockpitFrameFromMeshes(glassMeshes, wrapper) {
  wrapper.updateMatrixWorld(true);
  const invWrapper = wrapper.matrixWorld.clone().invert();
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  const relMat = new THREE.Matrix4();

  for (const mesh of glassMeshes) {
    const pos = mesh.geometry?.attributes?.position;
    if (!pos) continue;
    relMat.copy(invWrapper).multiply(mesh.matrixWorld);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(relMat);
      box.expandByPoint(v);
    }
  }

  if (box.isEmpty()) {
    box.min.set(-1.5, 2.5, -26.0);
    box.max.set(1.5, 3.2, -24.0);
  }

  const centerX = 0.5 * (box.min.x + box.max.x);
  const halfW = Math.max(0.35, 0.5 * (box.max.x - box.min.x));
  const minY = box.min.y;
  const height = Math.max(0.28, box.max.y - box.min.y);
  const minZ = box.min.z;
  const depth = Math.max(0.45, box.max.z - box.min.z);

  const sx = 1.0 / halfW;
  const sy = 1.0 / height;
  const sz = 1.0 / depth;
  const wrapperToCockpit = new THREE.Matrix4().set(
    sx, 0,  0,  -centerX * sx,
    0,  sy, 0,  -minY * sy,
    0,  0,  sz, -minZ * sz,
    0,  0,  0,  1,
  );

  return { wrapperToCockpit, box, halfW, height, depth };
}

/**
 * Helper for branchless analytic ray-AABB intersection in TSL.
 * Returns { hit, tNear, normal } for a ray (ro, rd) hitting box [bMin, bMax] with t > 0.004.
 */
function intersectBoxTSL(ro, rd, invRd, bMin, bMax) {
  const t0 = bMin.sub(ro).mul(invRd);
  const t1 = bMax.sub(ro).mul(invRd);
  const tSmall = min(t0, t1);
  const tBig = max(t0, t1);

  const tNear = max(max(tSmall.x, tSmall.y), tSmall.z);
  const tFar = min(min(tBig.x, tBig.y), tBig.z);
  const hit = tFar.greaterThan(max(tNear, float(0.004))).and(tNear.greaterThan(float(0.004)));

  const isX = tSmall.x.greaterThanEqual(tSmall.y).and(tSmall.x.greaterThanEqual(tSmall.z));
  const isY = tSmall.y.greaterThanEqual(tSmall.x).and(tSmall.y.greaterThanEqual(tSmall.z));
  const nx = select(isX, select(rd.x.greaterThan(0.0), float(-1.0), float(1.0)), float(0.0));
  const ny = select(isX.not().and(isY), select(rd.y.greaterThan(0.0), float(-1.0), float(1.0)), float(0.0));
  const nz = select(isX.not().and(isY.not()), select(rd.z.greaterThan(0.0), float(-1.0), float(1.0)), float(0.0));
  const normal = vec3(nx, ny, nz);

  return { hit, tNear, normal };
}

/**
 * Shared TSL builder that computes the full dual-effect cockpit glass radiance:
 *  - True 3D refracted raycast into the virtual flight deck (glare shield, 4× PFD/ND screens,
 *    MCP amber digits, dual contoured sheepskin pilot seats & headrests, center pedestal,
 *    overhead panel with backlit annunciators & twin warm dome lamps, rear cockpit bulkhead)
 *  - Physical Schlick Fresnel coupling trading straight-on transparency ("内透") for crisp
 *    analytical world-space sky/horizon/sun reflection ("反光双重效果")!
 */
function buildCockpitGlassRadianceNode(uniforms, isEvtol) {
  const uMat = uniforms.uLocalToCockpit;
  const uDome = uniforms.uDomeLight;
  const uDay = uniforms.uDaylight;
  const uAvio = uniforms.uAvionics;
  const uSky = uniforms.uSkyColor;
  const uReflZenith = uniforms.uReflectZenith;
  const uReflHorizon = uniforms.uReflectHorizon;
  const uReflGround = uniforms.uReflectGround;
  const uReflStr = uniforms.uReflectStrength;
  const uDomeBoost = uniforms.uDomeBoost;

  const isCompactCabin = float(isEvtol ? 1.0 : 0.0);

  return Fn(() => {
    // 1. Transform fragment & camera into Canonical Flight-Deck Space (100% rigid with aircraft attitude!)
    const pC = uMat.mul(vec4(positionLocal, float(1.0))).xyz;
    const camLocal = modelWorldMatrixInverse.mul(vec4(cameraPosition, float(1.0))).xyz;
    const camC = uMat.mul(vec4(camLocal, float(1.0))).xyz;
    const rayC = safeNormalize(pC.sub(camC));

    // Gentle Snell glass refraction inward into the cockpit cavity (handles negative scale safely!)
    const nC0 = safeNormalize(uMat.mul(vec4(normalLocal, float(0.0))).xyz);
    const nIn = select(dot(nC0, rayC).greaterThan(0.0), nC0, nC0.negate());
    const rd = safeNormalize(mix(rayC, nIn, float(0.14)));

    // Safe reciprocal ray direction (zero div-by-zero in WGSL)
    const eps = float(0.0002);
    const safeX = select(abs(rd.x).lessThan(eps), select(rd.x.greaterThanEqual(0.0), eps, eps.negate()), rd.x);
    const safeY = select(abs(rd.y).lessThan(eps), select(rd.y.greaterThanEqual(0.0), eps, eps.negate()), rd.y);
    const safeZ = select(abs(rd.z).lessThan(eps), select(rd.z.greaterThanEqual(0.0), eps, eps.negate()), rd.z);
    const invRd = vec3(float(1.0).div(safeX), float(1.0).div(safeY), float(1.0).div(safeZ));

    // 2. Intersect Outer Cockpit Room Shell: cx in [-1.14, 1.14], cy in [-0.62, 1.24], cz in [-0.18, 1.62]
    const wallX = select(rd.x.greaterThan(0.0), float(1.14), float(-1.14));
    const wallY = select(rd.y.greaterThan(0.0), float(1.24), float(-0.62));
    const wallZ = select(rd.z.greaterThan(0.0), float(1.62), float(-0.18));

    const tWX = max(float(0.01), wallX.sub(pC.x).mul(invRd.x));
    const tWY = max(float(0.01), wallY.sub(pC.y).mul(invRd.y));
    const tWZ = max(float(0.01), wallZ.sub(pC.z).mul(invRd.z));

    const tRoom = min(min(tWX, tWY), tWZ);
    const hitRoom = pC.add(rd.mul(tRoom));

    const hitBackWall = tWZ.lessThanEqual(tWX).and(tWZ.lessThanEqual(tWY)).and(rd.z.greaterThan(0.0));
    const hitCeiling = tWY.lessThan(tWX).and(tWY.lessThan(tWZ)).and(rd.y.greaterThan(0.0));
    const hitFloor = tWY.lessThan(tWX).and(tWY.lessThan(tWZ)).and(rd.y.lessThanEqual(0.0));

    const roomN = select(
      hitBackWall,
      vec3(0.0, 0.0, -1.0),
      select(
        hitCeiling,
        vec3(0.0, -1.0, 0.0),
        select(
          hitFloor,
          vec3(0.0, 1.0, 0.0),
          vec3(select(rd.x.greaterThan(0.0), float(-1.0), float(1.0)), 0.0, 0.0),
        ),
      ),
    );

    // a) Rear Bulkhead Wall (rich warm padded composite liner + recessed dark cockpit security door)
    const inDoor = abs(hitRoom.x).lessThan(float(0.28)).and(hitRoom.y.lessThan(float(0.92)));
    const doorFrame = abs(abs(hitRoom.x).sub(float(0.28))).lessThan(float(0.032)).and(hitRoom.y.lessThan(float(0.94)));
    const ribPattern = sin(hitRoom.x.mul(float(28.0))).mul(0.022);
    const backWallCol = select(
      doorFrame,
      vec3(0.09, 0.10, 0.12),
      select(inDoor, vec3(0.22, 0.21, 0.20), vec3(0.42, 0.39, 0.35).add(vec3(ribPattern))),
    );

    // b) Ceiling + Overhead Switch Panel + Twin Warm Recessed Dome Light Fixtures
    const inOverhead = abs(hitRoom.x).lessThan(float(0.52)).and(hitRoom.z.greaterThan(float(0.16))).and(hitRoom.z.lessThan(float(1.26)));
    const ovGridX = fract(hitRoom.x.mul(float(16.0)));
    const ovGridZ = fract(hitRoom.z.mul(float(12.0)));
    const ovSwitchDot = step(float(0.32), ovGridX).mul(step(ovGridX, float(0.68)))
      .mul(step(float(0.34), ovGridZ)).mul(step(ovGridZ, float(0.66)));
    const ovCellHash = fract(sin(floor(hitRoom.x.mul(float(16.0))).mul(12.9898).add(floor(hitRoom.z.mul(float(12.0))).mul(78.233))).mul(43758.5453));
    const ovLitMask = step(float(0.62), ovCellHash).mul(ovSwitchDot).mul(select(inOverhead, float(1.0), float(0.0)));
    const overheadCol = select(inOverhead, vec3(0.11, 0.13, 0.16), vec3(0.34, 0.33, 0.31));

    const dLampL = sq(hitRoom.x.add(0.34)).mul(4.5).add(sq(hitRoom.z.sub(0.86)).mul(3.2));
    const dLampR = sq(hitRoom.x.sub(0.34)).mul(4.5).add(sq(hitRoom.z.sub(0.86)).mul(3.2));
    const domeFixture = smoothstep(float(0.14), float(0.02), min(dLampL, dLampR)).mul(select(hitCeiling, float(1.0), float(0.0)));

    // c) Sidewalls & Floor (plus subtle opposite-side window daylight aperture)
    const sideUpper = smoothstep(float(0.02), float(0.18), hitRoom.y);
    const sideCol = mix(vec3(0.14, 0.16, 0.19), vec3(0.33, 0.33, 0.32), sideUpper);
    const floorCol = vec3(0.08, 0.09, 0.11);

    const hitSideWall = hitBackWall.not().and(hitCeiling.not()).and(hitFloor.not());
    const inOppSideWin = hitSideWall
      .and(hitRoom.y.greaterThan(float(0.10))).and(hitRoom.y.lessThan(float(0.88)))
      .and(hitRoom.z.greaterThan(float(0.10))).and(hitRoom.z.lessThan(float(0.92)));
    const hitFrontExit = tWZ.lessThanEqual(tWX).and(tWZ.lessThanEqual(tWY)).and(rd.z.lessThanEqual(0.0))
      .and(hitRoom.y.greaterThan(float(0.08))).and(hitRoom.y.lessThan(float(0.92)));
    const seeThroughSkyMask = select(inOppSideWin.or(hitFrontExit), float(1.0), float(0.0));
    const seeThroughSky = uSky.mul(uDay.mul(float(0.24)).add(float(0.015))).mul(seeThroughSkyMask);

    const roomAlbedo = select(
      hitBackWall,
      backWallCol,
      select(hitCeiling, overheadCol, select(hitFloor, floorCol, sideCol)),
    );
    const roomEmissive = vec3(1.0, 0.76, 0.40)
      .mul(domeFixture.mul(uDome).mul(float(1.15)))
      .add(vec3(1.0, 0.68, 0.28).mul(ovLitMask.mul(uAvio.mul(0.55).add(uDome.mul(0.20)))))
      .add(seeThroughSky);

    let tBest = tRoom;
    let hitPos = hitRoom;
    let hitN = roomN;
    let hitAlbedo = roomAlbedo;
    let hitEmissive = roomEmissive;

    // 3. Intersect Contoured 3D Dual Pilot Seats (Captain Left & First Officer Right) + Headrests + Center Pedestal
    const seatXOff = mix(float(0.45), float(0.36), isCompactCabin);
    const seatHalfW = mix(float(0.22), float(0.19), isCompactCabin);
    const headHalfW = seatHalfW.mul(float(0.66));

    // Left Captain Backrest (contoured sheepskin center + dark slate ergonomic bolsters + soft shoulder shading)
    const bSeatL = intersectBoxTSL(
      pC, rd, invRd,
      vec3(seatXOff.negate().sub(seatHalfW), float(-0.52), float(0.84)),
      vec3(seatXOff.negate().add(seatHalfW), float(0.46), float(1.04)),
    );
    const useSeatL = bSeatL.hit.and(bSeatL.tNear.lessThan(tBest));
    const pSeatL = pC.add(rd.mul(bSeatL.tNear));
    const dxSeatL = abs(pSeatL.x.add(seatXOff)).div(seatHalfW);
    const seatCurveL = float(1.0).sub(dxSeatL.mul(dxSeatL).mul(0.35));
    const bolsterL = smoothstep(float(0.54), float(0.88), dxSeatL);
    const seatLCol = mix(vec3(0.46, 0.40, 0.34), vec3(0.17, 0.19, 0.24), bolsterL).mul(seatCurveL);
    tBest = select(useSeatL, bSeatL.tNear, tBest);
    hitPos = select(useSeatL, pSeatL, hitPos);
    hitN = select(useSeatL, bSeatL.normal, hitN);
    hitAlbedo = select(useSeatL, seatLCol, hitAlbedo);
    hitEmissive = select(useSeatL, vec3(0.0), hitEmissive);

    // Left Captain Headrest
    const bHeadL = intersectBoxTSL(
      pC, rd, invRd,
      vec3(seatXOff.negate().sub(headHalfW), float(0.45), float(0.88)),
      vec3(seatXOff.negate().add(headHalfW), float(0.71), float(1.03)),
    );
    const useHeadL = bHeadL.hit.and(bHeadL.tNear.lessThan(tBest));
    const pHeadL = pC.add(rd.mul(bHeadL.tNear));
    const dxHeadL = abs(pHeadL.x.add(seatXOff)).div(headHalfW);
    const headRoundL = float(1.0).sub(dxHeadL.mul(dxHeadL).mul(0.38));
    const headLCol = mix(vec3(0.42, 0.37, 0.31), vec3(0.18, 0.20, 0.25), smoothstep(float(0.62), float(0.98), dxHeadL)).mul(headRoundL);
    tBest = select(useHeadL, bHeadL.tNear, tBest);
    hitPos = select(useHeadL, pHeadL, hitPos);
    hitN = select(useHeadL, bHeadL.normal, hitN);
    hitAlbedo = select(useHeadL, headLCol, hitAlbedo);
    hitEmissive = select(useHeadL, vec3(0.0), hitEmissive);

    // Right First Officer Backrest
    const bSeatR = intersectBoxTSL(
      pC, rd, invRd,
      vec3(seatXOff.sub(seatHalfW), float(-0.52), float(0.84)),
      vec3(seatXOff.add(seatHalfW), float(0.46), float(1.04)),
    );
    const useSeatR = bSeatR.hit.and(bSeatR.tNear.lessThan(tBest));
    const pSeatR = pC.add(rd.mul(bSeatR.tNear));
    const dxSeatR = abs(pSeatR.x.sub(seatXOff)).div(seatHalfW);
    const seatCurveR = float(1.0).sub(dxSeatR.mul(dxSeatR).mul(0.35));
    const bolsterR = smoothstep(float(0.54), float(0.88), dxSeatR);
    const seatRCol = mix(vec3(0.46, 0.40, 0.34), vec3(0.17, 0.19, 0.24), bolsterR).mul(seatCurveR);
    tBest = select(useSeatR, bSeatR.tNear, tBest);
    hitPos = select(useSeatR, pSeatR, hitPos);
    hitN = select(useSeatR, bSeatR.normal, hitN);
    hitAlbedo = select(useSeatR, seatRCol, hitAlbedo);
    hitEmissive = select(useSeatR, vec3(0.0), hitEmissive);

    // Right First Officer Headrest
    const bHeadR = intersectBoxTSL(
      pC, rd, invRd,
      vec3(seatXOff.sub(headHalfW), float(0.45), float(0.88)),
      vec3(seatXOff.add(headHalfW), float(0.71), float(1.03)),
    );
    const useHeadR = bHeadR.hit.and(bHeadR.tNear.lessThan(tBest));
    const pHeadR = pC.add(rd.mul(bHeadR.tNear));
    const dxHeadR = abs(pHeadR.x.sub(seatXOff)).div(headHalfW);
    const headRoundR = float(1.0).sub(dxHeadR.mul(dxHeadR).mul(0.38));
    const headRCol = mix(vec3(0.42, 0.37, 0.31), vec3(0.18, 0.20, 0.25), smoothstep(float(0.62), float(0.98), dxHeadR)).mul(headRoundR);
    tBest = select(useHeadR, bHeadR.tNear, tBest);
    hitPos = select(useHeadR, pHeadR, hitPos);
    hitN = select(useHeadR, bHeadR.normal, hitN);
    hitAlbedo = select(useHeadR, headRCol, hitAlbedo);
    hitEmissive = select(useHeadR, vec3(0.0), hitEmissive);

    // Center Pedestal & Throttle Quadrant
    const bPed = intersectBoxTSL(
      pC, rd, invRd,
      vec3(float(-0.15), float(-0.60), float(0.46)),
      vec3(float(0.15), float(-0.04), float(1.12)),
    );
    const usePed = bPed.hit.and(bPed.tNear.lessThan(tBest));
    const pPed = pC.add(rd.mul(bPed.tNear));
    const pedBtns = step(float(0.38), fract(pPed.x.mul(18.0))).mul(step(float(0.42), fract(pPed.z.mul(14.0))))
      .mul(step(float(0.60), pPed.z)).mul(step(float(-0.10), pPed.y));
    tBest = select(usePed, bPed.tNear, tBest);
    hitPos = select(usePed, pPed, hitPos);
    hitN = select(usePed, bPed.normal, hitN);
    hitAlbedo = select(usePed, vec3(0.12, 0.14, 0.17), hitAlbedo);
    hitEmissive = select(usePed, vec3(1.0, 0.65, 0.25).mul(pedBtns.mul(uAvio.mul(0.50))), hitEmissive);

    // 4. Intersect Curved Anti-Glare Dashboard Coaming (Glare Shield + MIP Avionics Face)
    const bDash = intersectBoxTSL(
      pC, rd, invRd,
      vec3(float(-1.05), float(-0.60), float(-0.02)),
      vec3(float(1.05), float(0.05), float(0.52)),
    );
    const useDash = bDash.hit.and(bDash.tNear.lessThan(tBest));
    const pDash = pC.add(rd.mul(bDash.tNear));

    const isMipFace = bDash.normal.z.greaterThan(float(0.5));
    const isCoamingTop = bDash.normal.y.greaterThan(float(0.5));
    const mcpHood = abs(pDash.x).lessThan(float(0.38)).and(pDash.z.greaterThan(float(0.22)));
    const dashAlbedo = select(
      isCoamingTop,
      select(mcpHood, vec3(0.14, 0.16, 0.19), vec3(0.10, 0.11, 0.14)),
      vec3(0.13, 0.15, 0.18),
    );

    const inMcpStrip = isMipFace.and(pDash.y.greaterThan(float(-0.055))).and(pDash.y.lessThan(float(0.02)))
      .and(abs(pDash.x).lessThan(float(0.40)));
    const mcpDigits = step(float(0.22), fract(pDash.x.mul(14.0))).mul(step(fract(pDash.x.mul(14.0)), float(0.78)));

    const ax = abs(pDash.x);
    const inScreenY = isMipFace.and(pDash.y.greaterThan(float(-0.42))).and(pDash.y.lessThan(float(-0.09)));
    const inOuterPfd = inScreenY.and(ax.greaterThan(float(0.44))).and(ax.lessThan(float(0.84)));
    const inInnerNd = inScreenY.and(ax.greaterThan(float(0.06))).and(ax.lessThan(float(0.39)));

    const pfdHorizon = smoothstep(float(-0.27), float(-0.24), pDash.y);
    const pfdCol = mix(vec3(0.42, 0.25, 0.11), vec3(0.10, 0.50, 0.88), pfdHorizon);
    const pfdLine = smoothstep(float(0.018), float(0.004), abs(pDash.y.add(0.255)));
    const pfdGlow = pfdCol.add(vec3(0.35, 0.95, 0.65).mul(pfdLine.mul(0.85)));

    const ndDist = abs(ax.sub(0.225)).add(abs(pDash.y.add(0.26)).mul(0.8));
    const ndRing = smoothstep(float(0.025), float(0.005), abs(ndDist.sub(0.11)));
    const ndGlow = vec3(0.04, 0.14, 0.20).add(vec3(0.18, 0.85, 0.58).mul(ndRing));

    const glareSpill = isCoamingTop.and(pDash.z.greaterThan(float(0.36))).and(abs(pDash.x).lessThan(float(0.82)));
    const dashEmissive = select(
      inMcpStrip,
      vec3(1.0, 0.64, 0.20).mul(mcpDigits.mul(float(1.10))),
      select(
        inOuterPfd,
        pfdGlow.mul(float(0.95)),
        select(
          inInnerNd,
          ndGlow.mul(float(0.90)),
          select(glareSpill, vec3(0.16, 0.46, 0.66).mul(float(0.20)), vec3(0.0)),
        ),
      ),
    ).mul(uAvio);

    tBest = select(useDash, bDash.tNear, tBest);
    hitPos = select(useDash, pDash, hitPos);
    hitN = select(useDash, bDash.normal, hitN);
    hitAlbedo = select(useDash, dashAlbedo, hitAlbedo);
    hitEmissive = select(useDash, dashEmissive, hitEmissive);

    // 5. Physically-Calibrated Interior Lighting Evaluation at `hitPos`
    //    Source A: Natural shaded sky daylight streaming in through windows (rich shaded depth, NEVER milky!)
    const frontLightDir = safeNormalize(vec3(hitPos.x.mul(-0.35), float(0.55), float(-0.82)));
    const ndlDay = clamp(dot(hitN, frontLightDir).mul(0.68).add(0.32), float(0.14), float(1.0));
    const depthFade = exp(max(float(0.0), hitPos.z).mul(float(-0.78)));
    const skyLight = uSky.mul(uDay.mul(float(0.46))).mul(ndlDay.mul(depthFade).add(float(0.14)));

    //    Source B: Rich Warm Tungsten-Amber Overhead Cockpit Dome Light at (0.0, 1.12, 0.78)
    const domePos = vec3(0.0, 1.12, 0.78);
    const toDome = domePos.sub(hitPos);
    const domeDistSq = max(float(0.20), dot(toDome, toDome));
    const domeDir = safeNormalize(toDome);
    const ndlDome = clamp(dot(hitN, domeDir).mul(0.72).add(0.28), float(0.22), float(1.0));
    const domeAtten = float(1.15).div(float(0.48).add(domeDistSq.mul(0.92)));
    const warmDomeCol = vec3(1.0, 0.72, 0.38); // Rich cozy aviation tungsten-amber matching night cabin windows!
    const domeLight = warmDomeCol.mul(uDome.mul(uDomeBoost)).mul(ndlDome.mul(domeAtten).add(float(0.26)));

    //    Source C: Subtle cool-cyan & warm-amber avionics bounce inside dark flight deck
    const avioDist = max(float(0.18), sq(hitPos.z.sub(0.55)).add(sq(hitPos.y.add(0.15))));
    const avioBounce = vec3(0.20, 0.56, 0.78).mul(uAvio.mul(float(0.15)).div(float(0.25).add(avioDist)));

    // Corner & recess ambient occlusion for crisp 3D depth separation
    const cornerAo = clamp(
      float(1.0)
        .sub(smoothstep(float(0.84), float(1.14), abs(hitPos.x)).mul(0.28))
        .sub(smoothstep(float(1.22), float(1.62), hitPos.z).mul(0.18)),
      float(0.50),
      float(1.0),
    );

    const interiorRadiance = hitAlbedo.mul(skyLight.add(domeLight).add(avioBounce)).mul(cornerAo).add(hitEmissive);

    // 6. Dual-Effect Physical Glass Fresnel Coupling ("玻璃内透 + 反光双重效果")
    const ndotv = clamp(abs(dot(safeNormalize(normalView), safeNormalize(positionViewDirection))), float(0.0), float(1.0));
    const oneMinusNdotv = max(float(0.0001), float(1.0).sub(ndotv));
    const fresnel = float(0.055).add(float(0.92).mul(pow(oneMinusNdotv, float(3.8))));

    // Smoked laminated aviation glass transmittance (~0.52..0.72 depending on angle & dome light)
    // Deep enough in daytime that glossy sky reflections shine crisply on top of clearly visible 3D seats!
    const transmitWeight = clamp(float(1.0).sub(fresnel.mul(0.88)), float(0.10), float(0.94));
    const glassTint = mix(vec3(0.54, 0.66, 0.72), vec3(0.84, 0.80, 0.74), uDome.mul(0.55));
    const transmitted = interiorRadiance.mul(transmitWeight).mul(glassTint);

    // Crisp Analytical World-Space Curved Glass Reflection (sky zenith + sharp luminous horizon band + ground!)
    const viewDirW = safeNormalize(positionWorld.sub(cameraPosition));
    const nW0 = safeNormalize(normalWorld);
    const nW = select(dot(nW0, viewDirW).lessThan(0.0), nW0, nW0.negate());
    const reflDir = safeNormalize(reflect(viewDirW, nW));

    const skyGradT = pow(max(float(0.0001), clamp(reflDir.y, float(0.0), float(1.0))), float(0.52));
    const reflSky = mix(uReflHorizon, uReflZenith, skyGradT);
    const gndGradT = pow(max(float(0.0001), clamp(reflDir.y.negate(), float(0.0), float(1.0))), float(0.45));
    const reflGnd = mix(uReflHorizon.mul(0.42), uReflGround, gndGradT);
    const envReflCol = select(reflDir.y.greaterThanEqual(0.0), reflSky, reflGnd);
    // Crisp bright horizon reflection band gliding naturally across curved cockpit glass
    const horizonSheen = exp(abs(reflDir.y).mul(float(-7.5))).mul(0.32);
    const glassReflection = envReflCol.add(uReflHorizon.mul(horizonSheen)).mul(fresnel.mul(uReflStr));

    return clamp(transmitted.add(glassReflection), vec3(0.0), vec3(8.0));
  });
}

function createGlassUniforms(localToCockpit) {
  const mat4 =
    localToCockpit instanceof THREE.Matrix4
      ? localToCockpit.clone()
      : Array.isArray(localToCockpit)
        ? new THREE.Matrix4().fromArray(localToCockpit)
        : Array.isArray(localToCockpit?.elements)
          ? new THREE.Matrix4().fromArray(localToCockpit.elements)
          : new THREE.Matrix4();

  const uniforms = {
    uLocalToCockpit: uniform(mat4),
    uDomeLight: uniform(1.0),
    uDaylight: uniform(1.0),
    uAvionics: uniform(0.60),
    uSkyColor: uniform(new THREE.Color('#c8e2ff')),
    uReflectZenith: uniform(new THREE.Color('#2a68b8')),
    uReflectHorizon: uniform(new THREE.Color('#a6ccf0')),
    uReflectGround: uniform(new THREE.Color('#1c2430')),
    uReflectStrength: uniform(0.88),
    uDomeBoost: uniform(0.62),
  };
  return { uniforms, mat4 };
}

/**
 * Creates the physical WebGPU TSL Translucent + Reflective Cockpit Glass material for dedicated
 * `Glass` windshield meshes on all 6 Blender Parametric HQ Airliners (B787, B747, B737, A320, A350, A380).
 */
export function createCockpitGlassMaterial({
  localToCockpit = new THREE.Matrix4(),
  envMap = null,
  isEvtol = false,
  side = THREE.FrontSide,
} = {}) {
  const { uniforms, mat4 } = createGlassUniforms(localToCockpit);
  const glassRadianceNode = buildCockpitGlassRadianceNode(uniforms, isEvtol);

  const mat = new THREE.MeshPhysicalNodeMaterial({
    name: 'CockpitGlass_Translucent',
    color: new THREE.Color('#03080d'),
    roughness: 0.024,
    metalness: 0.0,
    ior: 1.54,
    clearcoat: 1.0,
    clearcoatRoughness: 0.018,
    envMap: envMap || null,
    envMapIntensity: 2.30,
    side,
  });

  mat.emissiveNode = glassRadianceNode();
  mat.shadowSide = THREE.BackSide;
  mat.userData.isCockpitGlass = true;
  mat.userData.cockpitGlassUniforms = uniforms;
  mat.userData.cockpitGlassState = {
    currentDome: 1.0,
    localToCockpitElements: Array.from(mat4.elements),
    isEvtol,
    side,
  };

  return mat;
}

/**
 * Creates a razor-sharp per-pixel canopy-masked translucent cockpit glass material for single-mesh
 * EVTOL.glb: painted white hull & royal-blue canopy frame lines stay 100% crisp with ZERO jagged
 * triangle edges, while every dark-slate canopy glass pixel switches seamlessly to full 3D-parallax
 * translucent reflective cockpit glass (with ON/OFF interior light & night glow)!
 */
export function createEvtolCanopyMaterial({
  baseMap,
  localToCockpit = new THREE.Matrix4(),
  envMap = null,
  side = THREE.DoubleSide,
} = {}) {
  const { uniforms, mat4 } = createGlassUniforms(localToCockpit);
  const glassRadianceNode = buildCockpitGlassRadianceNode(uniforms, true);

  const vUv = uv();
  const texCol = texture(baseMap, vUv);

  // Exact UV island + dark-slate pixel mask isolating EVTOL canopy glass (excludes royal-blue stripes & white body!)
  const inCanopyIsland = vUv.x.greaterThan(float(0.55)).and(vUv.x.lessThan(float(0.86)))
    .and(vUv.y.greaterThan(float(0.45))).and(vUv.y.lessThan(float(0.96)));
  // In linear color space: dark slate #233041 has r~0.018, g~0.032, b~0.056 (b-r ~ 0.038);
  // royal blue #0044a8 has r~0.0, g~0.058, b~0.39 (b-r ~ 0.39); white has r~1.0!
  const isDarkPixel = texCol.r.lessThan(float(0.085))
    .and(texCol.g.lessThan(float(0.115)))
    .and(texCol.b.lessThan(float(0.165)))
    .and(texCol.b.sub(texCol.r).lessThan(float(0.11)));
  const glassMask = select(inCanopyIsland.and(isDarkPixel), float(1.0), float(0.0));

  const mat = new THREE.MeshPhysicalNodeMaterial({
    name: 'EVTOL_CanopyMaskedGlass',
    envMap: envMap || null,
    envMapIntensity: 0.72,
    ior: 1.54,
    side,
  });

  // Non-glass body keeps original painted texture & satin paint PBR; canopy pixels become glossy translucent glass!
  mat.colorNode = mix(texCol.rgb, vec3(0.012, 0.024, 0.040), glassMask);
  mat.roughnessNode = mix(float(0.36), float(0.025), glassMask);
  mat.metalnessNode = mix(float(0.08), float(0.0), glassMask);
  mat.clearcoatNode = mix(float(0.36), float(1.0), glassMask);
  mat.clearcoatRoughnessNode = mix(float(0.24), float(0.02), glassMask);
  mat.emissiveNode = glassRadianceNode().mul(glassMask);

  mat.shadowSide = THREE.BackSide;
  mat.userData.isCockpitGlass = true;
  mat.userData.isEvtolMasked = true;
  mat.userData.cockpitGlassUniforms = uniforms;
  mat.userData.cockpitGlassState = {
    currentDome: 1.0,
    localToCockpitElements: Array.from(mat4.elements),
    isEvtol: true,
    side,
  };

  return mat;
}

/**
 * Updates per-frame lighting uniforms on an aircraft's cockpit glass material(s)
 * based on time of day, weather, and the user's Cockpit Light ON/OFF mode.
 */
export function updateCockpitGlassMaterials(
  mats,
  dt,
  {
    cockpitLightOn = true,
    timeOfDay = 'day',
    weather = 'clear',
    lightsBoost = false,
  } = {},
) {
  if (!mats || mats.length === 0) return;

  const isDimWeather = weather === 'overcast' || weather === 'rain' || weather === 'snow';
  const effTod = timeOfDay || (lightsBoost ? 'night' : 'day');

  // Calibrated radiometric targets (ACES Filmic tone mapping):
  //  - Day: shaded rich glass depth + crisp blue sky/horizon reflections + clear ON/OFF warm dome contrast
  //  - Dawn/Dusk: warm golden horizon reflections + cozy amber interior glow when ON
  //  - Night: rich warm tungsten-amber cockpit interior glow (harmonized with cabin windows!) when ON,
  //           dark flight deck with subtle cyan/amber PFD/ND/MCP glow + night-sky reflection when OFF
  let targetDaylight = isDimWeather ? 0.72 : 1.0;
  let targetAvionics = 0.55;
  let targetDomeBoost = isDimWeather ? 0.68 : 0.58;
  let targetReflStrength = isDimWeather ? 0.62 : 0.92;
  let targetEnvIntensity = isDimWeather ? 1.85 : 2.35;
  let skyHex = isDimWeather ? '#a8bacd' : '#c4dffb';
  let reflZenithHex = isDimWeather ? '#4a5a6e' : '#2664b8';
  let reflHorizonHex = isDimWeather ? '#8ca0b5' : '#a8d0f5';
  let reflGroundHex = isDimWeather ? '#222830' : '#1b2430';

  if (effTod === 'dawn') {
    targetDaylight = isDimWeather ? 0.40 : 0.56;
    targetAvionics = 0.80;
    targetDomeBoost = 0.78;
    targetReflStrength = 0.82;
    targetEnvIntensity = 2.15;
    skyHex = '#eccba8';
    reflZenithHex = '#2a4c84';
    reflHorizonHex = '#d8b498';
    reflGroundHex = '#1b2230';
  } else if (effTod === 'dusk') {
    targetDaylight = isDimWeather ? 0.36 : 0.48;
    targetAvionics = 0.88;
    targetDomeBoost = 0.86;
    targetReflStrength = 0.88;
    targetEnvIntensity = 2.20;
    skyHex = '#e6ad7c';
    reflZenithHex = '#20386a';
    reflHorizonHex = '#df8a54';
    reflGroundHex = '#191f2c';
  } else if (effTod === 'night') {
    targetDaylight = 0.03;
    targetAvionics = 1.05;
    targetDomeBoost = 0.94;
    targetReflStrength = 0.55;
    targetEnvIntensity = 1.95;
    skyHex = '#20345c';
    reflZenithHex = '#122244';
    reflHorizonHex = '#2d4878';
    reflGroundHex = '#0a101c';
  }

  const targetDome = cockpitLightOn ? 1.0 : 0.0;
  const lerpRate = 1.0 - Math.exp(-Math.min(Math.max(dt || 0.016, 0.001), 0.1) * 9.0);

  for (const m of mats) {
    const u = m?.userData?.cockpitGlassUniforms;
    const st = m?.userData?.cockpitGlassState;
    if (!u || !st) continue;

    st.currentDome += (targetDome - st.currentDome) * lerpRate;
    if (Math.abs(targetDome - st.currentDome) < 0.002) st.currentDome = targetDome;

    u.uDomeLight.value = st.currentDome;
    u.uDaylight.value = targetDaylight;
    u.uAvionics.value = targetAvionics;
    u.uDomeBoost.value = targetDomeBoost;
    u.uReflectStrength.value = targetReflStrength;
    u.uSkyColor.value.set(skyHex);
    u.uReflectZenith.value.set(reflZenithHex);
    u.uReflectHorizon.value.set(reflHorizonHex);
    u.uReflectGround.value.set(reflGroundHex);

    if (!m.userData.isEvtolMasked && Math.abs((m.envMapIntensity ?? 2.30) - targetEnvIntensity) > 0.02) {
      m.envMapIntensity = targetEnvIntensity;
    }
  }
}
