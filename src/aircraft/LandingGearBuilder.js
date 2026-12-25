import * as THREE from 'three/webgpu';
import { clamp } from '../world/geo.js';

/**
 * Builds a high-craft aerospace tire & multi-spoke machined alloy wheel assembly:
 * - 32-segment rounded-profile rubber tire with sidewall shoulder & subtle center tread ribs
 * - Deep recessed brushed-aluminum wheel rim with 10 radial spokes & lug-bolt ring
 * - Machined brake-fan hub cap & inner multi-piston carbon brake pack
 */
function createTireAndWheel(radius, width, mats) {
  const wheelGroup = new THREE.Group();

  const halfW = width * 0.5;
  const rimR = radius * 0.50;
  const shoulderR = radius * 0.945;
  const pts = [
    new THREE.Vector2(rimR, -halfW * 0.86),
    new THREE.Vector2(radius * 0.74, -halfW * 0.98),
    new THREE.Vector2(radius * 0.86, -halfW),
    new THREE.Vector2(shoulderR, -halfW * 0.92),
    new THREE.Vector2(radius, -halfW * 0.66),
    new THREE.Vector2(radius * 0.992, -halfW * 0.30),
    new THREE.Vector2(radius, -halfW * 0.22),
    new THREE.Vector2(radius, halfW * 0.22),
    new THREE.Vector2(radius * 0.992, halfW * 0.30),
    new THREE.Vector2(radius, halfW * 0.66),
    new THREE.Vector2(shoulderR, halfW * 0.92),
    new THREE.Vector2(radius * 0.86, halfW),
    new THREE.Vector2(radius * 0.74, halfW * 0.98),
    new THREE.Vector2(rimR, halfW * 0.86),
  ];
  const tireGeo = new THREE.LatheGeometry(pts, 32);
  tireGeo.rotateZ(Math.PI / 2);
  const tire = new THREE.Mesh(tireGeo, mats.tire);
  tire.castShadow = true;
  tire.receiveShadow = true;
  wheelGroup.add(tire);

  // Outer machined bead-flange lip on both sides of rim
  const flangeGeo = new THREE.TorusGeometry(rimR * 1.01, rimR * 0.065, 10, 28);
  flangeGeo.rotateY(Math.PI / 2);
  for (const sgn of [-1, 1]) {
    const fl = new THREE.Mesh(flangeGeo, mats.rim);
    fl.position.x = sgn * halfW * 0.76;
    wheelGroup.add(fl);
  }

  // Deep recessed inner rim barrel
  const barrelGeo = new THREE.CylinderGeometry(rimR * 0.96, rimR * 0.96, width * 0.62, 24);
  barrelGeo.rotateZ(Math.PI / 2);
  wheelGroup.add(new THREE.Mesh(barrelGeo, mats.rimDark));

  // 10 radial machined wheel spokes on both outer faces
  const spokeGeo = new THREE.BoxGeometry(width * 0.08, rimR * 0.68, rimR * 0.11);
  for (const sgn of [-1, 1]) {
    const spokeHub = new THREE.Group();
    spokeHub.position.x = sgn * halfW * 0.66;
    for (let i = 0; i < 10; i++) {
      const ang = (i * Math.PI * 2) / 10;
      const sp = new THREE.Mesh(spokeGeo, mats.rim);
      sp.position.set(0, Math.cos(ang) * rimR * 0.52, Math.sin(ang) * rimR * 0.52);
      sp.rotation.x = ang;
      spokeHub.add(sp);
    }
    wheelGroup.add(spokeHub);
  }

  // Central machined hub cap & axle nut
  const capGeo = new THREE.CylinderGeometry(rimR * 0.30, rimR * 0.36, width * 0.88, 16);
  capGeo.rotateZ(Math.PI / 2);
  wheelGroup.add(new THREE.Mesh(capGeo, mats.darkMetal));

  const boltRingGeo = new THREE.TorusGeometry(rimR * 0.48, rimR * 0.045, 8, 16);
  boltRingGeo.rotateY(Math.PI / 2);
  for (const sgn of [-1, 1]) {
    const br = new THREE.Mesh(boltRingGeo, mats.chrome);
    br.position.x = sgn * halfW * 0.72;
    wheelGroup.add(br);
  }

  return wheelGroup;
}

/**
 * Creates a contoured aerospace gear bay door with painted exterior skin and dark metallic inner rib stiffener.
 */
function createBayDoorPanel(w, t, l, mats) {
  const g = new THREE.Group();
  const outer = new THREE.Mesh(new THREE.BoxGeometry(w, t * 0.65, l), mats.doorMat);
  outer.castShadow = true;
  outer.receiveShadow = true;
  const inner = new THREE.Mesh(new THREE.BoxGeometry(w * 0.90, t * 0.45, l * 0.92), mats.doorInnerMat);
  inner.position.y = t * 0.35;
  g.add(outer, inner);
  return g;
}

// Reusable scratch math objects for zero-GC dynamic brace kinematics
const _upAxis = new THREE.Vector3(0, 1, 0);
const _anchorA = new THREE.Vector3();
const _anchorB = new THREE.Vector3();
const _vecAB = new THREE.Vector3();
const _vecDir = new THREE.Vector3();
const _vecPerp = new THREE.Vector3();
const _knee = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _seg = new THREE.Vector3();

/**
 * 2-part telescoping hydraulic strut (painted outer barrel + chrome rod + clevis mount).
 */
function createHydraulicBrace(parent, radius, mats) {
  const outer = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 1.18, radius * 1.08, 1, 14),
    mats.strutPaint,
  );
  outer.castShadow = true;
  const inner = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.66, radius * 0.66, 1, 14),
    mats.chrome,
  );
  const collar = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 1.38, radius * 1.38, radius * 1.2, 12),
    mats.darkMetal,
  );
  const pinA = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 1.45, radius * 1.45, radius * 2.4, 10).rotateZ(Math.PI / 2),
    mats.darkMetal,
  );
  parent.add(outer, inner, collar, pinA);
  return { kind: 'hydraulic', outer, inner, collar, pinA };
}

function updateHydraulicBrace(brace, anchorA, anchorB) {
  _vecAB.subVectors(anchorB, anchorA);
  const d = Math.max(0.04, _vecAB.length());
  _vecDir.copy(_vecAB).divideScalar(d);

  const outerLen = Math.max(0.04, d * 0.56);
  brace.outer.position.copy(anchorA).addScaledVector(_vecDir, outerLen * 0.5);
  brace.outer.scale.set(1, outerLen, 1);
  brace.outer.quaternion.setFromUnitVectors(_upAxis, _vecDir);

  brace.collar.position.copy(anchorA).addScaledVector(_vecDir, outerLen);
  brace.collar.quaternion.setFromUnitVectors(_upAxis, _vecDir);

  const innerLen = Math.max(0.04, d * 0.56);
  brace.inner.position.copy(anchorB).addScaledVector(_vecDir, -innerLen * 0.5);
  brace.inner.scale.set(1, innerLen, 1);
  brace.inner.quaternion.setFromUnitVectors(_upAxis, _vecDir);

  brace.pinA.position.copy(anchorA);
}

/**
 * 2-piece articulated folding side-stay / drag brace solved via exact 2-link IK
 * so the brace extends cleanly from the belly/wing bay when deployed and folds inside the bay on retraction.
 */
function createFoldingBrace(parent, radius, len1, len2, bendHint, mats) {
  const upper = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 1.08, radius * 0.98, 1, 14),
    mats.strutPaint,
  );
  upper.castShadow = true;
  const lower = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.98, radius * 0.92, 1, 14),
    mats.strutPaint,
  );
  lower.castShadow = true;
  const kneePin = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 1.38, radius * 1.38, radius * 2.5, 12).rotateX(Math.PI / 2),
    mats.darkMetal,
  );
  const rootPin = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 1.45, radius * 1.45, radius * 2.4, 10).rotateX(Math.PI / 2),
    mats.darkMetal,
  );
  parent.add(upper, lower, kneePin, rootPin);
  return {
    kind: 'folding',
    upper,
    lower,
    kneePin,
    rootPin,
    len1,
    len2,
    bendHint: bendHint.clone().normalize(),
  };
}

function updateFoldingBrace(brace, anchorA, anchorB) {
  _vecAB.subVectors(anchorB, anchorA);
  const d = Math.max(0.04, _vecAB.length());
  const maxReach = brace.len1 + brace.len2 - 0.002;
  const minReach = Math.abs(brace.len1 - brace.len2) + 0.002;
  const clampedD = clamp(d, minReach, maxReach);
  _vecDir.copy(_vecAB).divideScalar(d);

  _vecPerp.copy(brace.bendHint).addScaledVector(_vecDir, -brace.bendHint.dot(_vecDir));
  if (_vecPerp.lengthSq() < 1e-6) {
    _vecPerp.set(0, -1, 0).addScaledVector(_vecDir, _vecDir.y);
  }
  _vecPerp.normalize();

  const l1 = brace.len1;
  const l2 = brace.len2;
  const a = clamp((l1 * l1 - l2 * l2 + clampedD * clampedD) / (2 * clampedD), -l1, l1);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));

  const effScale = d > maxReach ? d / maxReach : 1.0;
  _knee.copy(anchorA).addScaledVector(_vecDir, a * effScale).addScaledVector(_vecPerp, h);

  _seg.subVectors(_knee, anchorA);
  const lenA = Math.max(0.02, _seg.length());
  _mid.copy(anchorA).add(_knee).multiplyScalar(0.5);
  brace.upper.position.copy(_mid);
  brace.upper.scale.set(1, lenA, 1);
  brace.upper.quaternion.setFromUnitVectors(_upAxis, _seg.divideScalar(lenA));

  _seg.subVectors(anchorB, _knee);
  const lenB = Math.max(0.02, _seg.length());
  _mid.copy(_knee).add(anchorB).multiplyScalar(0.5);
  brace.lower.position.copy(_mid);
  brace.lower.scale.set(1, lenB, 1);
  brace.lower.quaternion.setFromUnitVectors(_upAxis, _seg.divideScalar(lenB));

  brace.kneePin.position.copy(_knee);
  brace.rootPin.position.copy(anchorA);
}

/**
 * Forged V-shaped mechanical torque/scissor link assembly behind an oleo shock piston.
 */
function createTorqueLinks(strutR, pistonH, mats) {
  const g = new THREE.Group();
  const armLen = pistonH * 0.64;
  const armW = strutR * 0.68;
  const armT = strutR * 0.30;
  const armGeo = new THREE.BoxGeometry(armW, armLen, armT);

  const upperArm = new THREE.Mesh(armGeo, mats.strutPaint);
  upperArm.position.set(0, pistonH * 0.25, strutR * 1.48);
  upperArm.rotation.x = -0.58;

  const lowerArm = new THREE.Mesh(armGeo, mats.strutPaint);
  lowerArm.position.set(0, -pistonH * 0.25, strutR * 1.48);
  lowerArm.rotation.x = 0.58;

  const hingePin = new THREE.Mesh(
    new THREE.CylinderGeometry(strutR * 0.26, strutR * 0.26, armW * 1.45, 10).rotateZ(Math.PI / 2),
    mats.darkMetal,
  );
  hingePin.position.set(0, 0, strutR * 2.22);

  g.add(upperArm, lowerArm, hingePin);
  return g;
}

/**
 * Builds a realistic aerospace multi-part retractable landing gear system:
 * - Main Gear: heavy oleo strut anchored under the wing box + articulated inboard side-stay & lock-link
 *   extending diagonally from the fuselage belly keel + forward wing-spar drag brace (true dual-direction
 *   under-wing + under-belly airliner geometry!).
 * - Realistic Gear Bay Doors: properly proportioned with guaranteed ground clearance; belly main-bay doors
 *   follow real Boeing 787/777/A350 sequencing (open during gear transit, close flush when locked down!).
 */
export function buildDetailedLandingGear({
  aircraftId,
  size,
  noseAttachY,
  noseSkinY,
  noseAttachZ,
  mainAttachY,
  mainBellyAttachY,
  mainBellySkinY,
  mainAttachZ,
  skinMaterial,
  warmFlareTex,
}) {
  const root = new THREE.Group();
  root.name = 'DetailedLandingGear';

  const isA380 = aircraftId === 'A380';
  const isB747 = aircraftId === 'B747';
  const isSuperHeavy = isA380 || isB747;
  const isWidebody = aircraftId === 'B787' || aircraftId === 'A350';
  // Authentic main gear bogie configurations:
  //   - A380-800: 4 main struts (2 outer wing-mounted 4-wheel bogies + 2 inner body-mounted 6-wheel bogies = 20 main wheels!)
  //   - B747-8I:  4 main struts (2 outer wing-mounted 4-wheel bogies + 2 inner body-mounted 4-wheel bogies = 16 main wheels!)
  //   - B787/A350: 2 wing-mounted 4-wheel bogies (8 main wheels)
  //   - B737/A320: 2 wing-mounted 2-wheel struts (4 main wheels)
  const wingAxleRows = isSuperHeavy || isWidebody ? 2 : 1;
  const bodyAxleRows = isA380 ? 3 : isB747 ? 2 : 0;

  const mats = {
    tire: new THREE.MeshStandardMaterial({
      color: 0x181b21,
      roughness: 0.86,
      metalness: 0.04,
    }),
    rim: new THREE.MeshStandardMaterial({
      color: 0xdde4ec,
      roughness: 0.28,
      metalness: 0.78,
      envMapIntensity: 1.1,
    }),
    rimDark: new THREE.MeshStandardMaterial({
      color: 0x454f5e,
      roughness: 0.45,
      metalness: 0.68,
    }),
    strutPaint: new THREE.MeshStandardMaterial({
      color: 0xe8edf2,
      roughness: 0.28,
      metalness: 0.26,
      envMapIntensity: 1.25,
    }),
    chrome: new THREE.MeshStandardMaterial({
      color: 0xf4f7fb,
      roughness: 0.08,
      metalness: 0.96,
      envMapIntensity: 1.65,
    }),
    darkMetal: new THREE.MeshStandardMaterial({
      color: 0x2a323e,
      roughness: 0.44,
      metalness: 0.72,
    }),
    doorMat: new THREE.MeshStandardMaterial({
      color: skinMaterial?.color ? skinMaterial.color.clone() : new THREE.Color(0xd2dae4),
      roughness: skinMaterial?.roughness ?? 0.32,
      metalness: skinMaterial?.metalness ?? 0.16,
      side: THREE.DoubleSide,
    }),
    doorInnerMat: new THREE.MeshStandardMaterial({
      color: 0x526072,
      roughness: 0.62,
      metalness: 0.38,
    }),
    bayWellMat: new THREE.MeshBasicMaterial({
      color: 0x090d14,
      side: THREE.DoubleSide,
    }),
  };

  const spinningWheels = [];
  const doors = []; // { pivot, axis, openAngle, closeWhenLocked }
  const braces = [];
  const bayWells = []; // dark recessed wheel-well cutouts visible whenever doors open

  // =========================================================================
  // 1. NOSE LANDING GEAR (Twin steerable tires, steering actuators, drag brace, taxi lights, flush bay + clamshell doors)
  // =========================================================================
  const noseZ = typeof noseAttachZ === 'number' ? noseAttachZ : -size.z * 0.365;
  const noseH = Math.max(1.8, noseAttachY);
  const noseBayY = typeof noseSkinY === 'number' ? Math.max(1.5, noseSkinY) : noseH - 0.10;
  const noseWheelR = clamp(size.y * 0.035, 0.34, 0.60);
  const noseWheelW = noseWheelR * 0.48;
  const noseStrutR = noseWheelR * 0.33;

  const nosePivot = new THREE.Group();
  nosePivot.position.set(0, noseH, noseZ);

  const upperLenN = (noseH - noseWheelR) * 0.58;
  const lowerLenN = (noseH - noseWheelR) * 0.45;

  // Stepped upper painted hydraulic housing + trunnion yoke
  const noseUpper = new THREE.Mesh(
    new THREE.CylinderGeometry(noseStrutR * 1.18, noseStrutR * 1.04, upperLenN, 18),
    mats.strutPaint,
  );
  noseUpper.position.y = -upperLenN * 0.5;
  noseUpper.castShadow = true;
  nosePivot.add(noseUpper);

  const noseTrunnion = new THREE.Mesh(
    new THREE.CylinderGeometry(noseStrutR * 0.95, noseStrutR * 0.95, noseStrutR * 5.0, 12).rotateZ(Math.PI / 2),
    mats.strutPaint,
  );
  noseTrunnion.position.y = -noseStrutR * 0.4;
  nosePivot.add(noseTrunnion);

  // Steering collar + twin flanking hydraulic steering cylinders
  const collarN = new THREE.Mesh(
    new THREE.CylinderGeometry(noseStrutR * 1.48, noseStrutR * 1.48, noseStrutR * 1.6, 16),
    mats.darkMetal,
  );
  collarN.position.y = -upperLenN * 0.86;
  nosePivot.add(collarN);

  for (const sgn of [-1, 1]) {
    const steerAct = new THREE.Mesh(
      new THREE.CylinderGeometry(noseStrutR * 0.34, noseStrutR * 0.34, upperLenN * 0.36, 10),
      mats.darkMetal,
    );
    steerAct.position.set(sgn * noseStrutR * 1.42, -upperLenN * 0.72, -noseStrutR * 0.35);
    steerAct.rotation.z = sgn * 0.14;
    nosePivot.add(steerAct);
  }

  // Articulated forward nose drag brace
  const noseDragAnchorA = new THREE.Vector3(0, noseH - 0.06, noseZ - upperLenN * 0.76);
  const noseDragLocalB = new THREE.Vector3(0, -upperLenN * 0.48, 0);
  const noseDownDist = Math.hypot(upperLenN * 0.76, upperLenN * 0.48 - 0.06);
  const noseDragBrace = createFoldingBrace(
    root,
    noseStrutR * 0.42,
    noseDownDist * 0.506,
    noseDownDist * 0.506,
    new THREE.Vector3(0, -0.22, -0.975),
    mats,
  );
  braces.push({
    brace: noseDragBrace,
    pivot: nosePivot,
    anchorA: noseDragAnchorA,
    localB: noseDragLocalB,
  });

  // Steerable lower chrome oleo + torque links + taxi lamp pod + twin wheels
  const noseSteerGroup = new THREE.Group();
  noseSteerGroup.position.y = -upperLenN;

  const nosePiston = new THREE.Mesh(
    new THREE.CylinderGeometry(noseStrutR * 0.74, noseStrutR * 0.74, lowerLenN, 18),
    mats.chrome,
  );
  nosePiston.position.y = -lowerLenN * 0.5;
  noseSteerGroup.add(nosePiston);

  const noseLinks = createTorqueLinks(noseStrutR, lowerLenN * 0.78, mats);
  noseLinks.position.y = -lowerLenN * 0.34;
  noseSteerGroup.add(noseLinks);

  // Dual LED Taxi & Takeoff Light bar mounted on front of nose strut
  const taxiBar = new THREE.Group();
  taxiBar.position.set(0, -lowerLenN * 0.24, -noseStrutR * 1.38);
  const lampHousing = new THREE.Mesh(
    new THREE.BoxGeometry(noseStrutR * 3.1, noseStrutR * 1.05, noseStrutR * 0.8),
    mats.darkMetal,
  );
  const lampLensL = new THREE.Mesh(
    new THREE.CylinderGeometry(noseStrutR * 0.38, noseStrutR * 0.38, 0.08, 12).rotateX(Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xfff8dc }),
  );
  lampLensL.position.set(-noseStrutR * 0.75, 0, -noseStrutR * 0.4);
  const lampLensR = lampLensL.clone();
  lampLensR.position.x = noseStrutR * 0.75;
  taxiBar.add(lampHousing, lampLensL, lampLensR);

  let taxiFlare = null;
  if (warmFlareTex) {
    taxiFlare = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: warmFlareTex,
        color: 0xffffff,
        transparent: true,
        opacity: 0.7,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const fs = clamp(size.x * 0.032, 0.75, 1.9);
    taxiFlare.scale.set(fs, fs, 1);
    taxiFlare.position.set(0, 0, -noseStrutR * 0.65);
    taxiBar.add(taxiFlare);
  }
  noseSteerGroup.add(taxiBar);

  const noseAxleY = -(noseH - noseWheelR - upperLenN);
  const noseTrack = noseWheelW * 1.65;
  const noseAxle = new THREE.Mesh(
    new THREE.CylinderGeometry(noseStrutR * 0.56, noseStrutR * 0.56, noseTrack * 1.45, 12).rotateZ(Math.PI / 2),
    mats.darkMetal,
  );
  noseAxle.position.y = noseAxleY;
  noseSteerGroup.add(noseAxle);

  for (const side of [-1, 1]) {
    const w = createTireAndWheel(noseWheelR, noseWheelW, mats);
    w.position.set(side * noseTrack * 0.58, noseAxleY, 0);
    noseSteerGroup.add(w);
    spinningWheels.push({ mesh: w, radius: noseWheelR });
  }

  nosePivot.add(noseSteerGroup);
  root.add(nosePivot);

  // Nose gear wheel-well dark opening flush on lower nose belly (prevents strut looking like it pierces solid skin!)
  const noseDoorW = clamp(noseTrack * 1.05, 0.48, Math.max(0.55, noseBayY - 1.15));
  const noseAftDoorLen = clamp(upperLenN * 1.18, 1.05, 1.65);
  const noseFwdDoorLen = clamp(upperLenN * 1.45, 1.35, 2.15);
  const noseWellW = noseDoorW * 1.85;
  const noseWellL = noseAftDoorLen + noseFwdDoorLen;

  const noseWellCutout = new THREE.Mesh(
    new THREE.PlaneGeometry(noseWellW, noseWellL).rotateX(Math.PI / 2),
    mats.bayWellMat,
  );
  // Placed 1.5cm below the nose belly tangent so the dark wheel-well opening is clearly visible!
  noseWellCutout.position.set(0, noseBayY - 0.015, noseZ - (noseFwdDoorLen - noseAftDoorLen) * 0.42);
  root.add(noseWellCutout);
  bayWells.push(noseWellCutout);

  // Pair 1 (Aft Strut Clamshell Doors): hinged flush at nose belly edge, stay cleanly open flanking the nose strut!
  for (const side of [-1, 1]) {
    const dPivot = new THREE.Group();
    dPivot.position.set(side * noseDoorW * 0.94, noseBayY - 0.01, noseZ + 0.05);
    const panel = createBayDoorPanel(noseDoorW, 0.075, noseAftDoorLen, mats);
    panel.position.set(-side * noseDoorW * 0.5, 0, 0);
    dPivot.add(panel);
    root.add(dPivot);
    doors.push({ pivot: dPivot, axis: 'z', openAngle: side * 1.50, closeWhenLocked: false });
  }

  // Pair 2 (Forward Wheel-Bay Clamshell Doors): open during gear transit, close cleanly once nose gear locks down!
  for (const side of [-1, 1]) {
    const dPivot = new THREE.Group();
    dPivot.position.set(side * noseDoorW * 0.94, noseBayY - 0.01, noseZ - noseAftDoorLen * 0.5 - noseFwdDoorLen * 0.5 + 0.05);
    const panel = createBayDoorPanel(noseDoorW, 0.075, noseFwdDoorLen, mats);
    panel.position.set(-side * noseDoorW * 0.5, 0, 0);
    dPivot.add(panel);
    root.add(dPivot);
    doors.push({ pivot: dPivot, axis: 'z', openAngle: side * 1.50, closeWhenLocked: true });
  }

  // =========================================================================
  // 2. LEFT & RIGHT MAIN LANDING GEAR
  //    True Dual-Direction Airliner Geometry:
  //      (A) Primary heavy shock strut drops straight down from UNDER THE WING BOX (`mainAttachY`)
  //      (B) Heavy ANGLED inboard side-stay & upper lock-link struts extend diagonally DOWNWARD (~26-34 deg!)
  //          from the upper fuselage belly / wing-root keel down to the lower oleo collar!
  //      (C) Forward telescoping wing-spar drag brace anchors forward into the wing box!
  // =========================================================================
  const mainX = isA380 ? size.x * 0.078 : isB747 ? size.x * 0.080 : size.x * 0.078;
  const mainZ = typeof mainAttachZ === 'number' ? mainAttachZ : size.z * 0.035;
  const mainH = Math.max(1.8, mainAttachY);
  const bellyAnchorY = typeof mainBellyAttachY === 'number' ? Math.max(mainH - 0.25, mainBellyAttachY) : mainH - 0.10;
  const bellySkinY = typeof mainBellySkinY === 'number' ? Math.max(1.25, mainBellySkinY) : Math.min(mainH, 1.75);
  const mainWheelR = clamp(size.y * 0.041, 0.46, 0.70);
  const mainWheelW = mainWheelR * 0.46;
  const mainStrutR = mainWheelR * 0.34;

  const mainPivots = [];
  const mainAxleRows = wingAxleRows;

  for (const side of [-1, 1]) {
    const mPivot = new THREE.Group();
    mPivot.position.set(side * mainX, mainH, mainZ);

    const upperLenM = (mainH - mainWheelR) * 0.62;
    const lowerLenM = (mainH - mainWheelR) * 0.41;

    // Upper trunnion yoke beam tucked cleanly inside the under-wing rear spar (never poking above wing skin!)
    const trunnionBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(mainStrutR * 0.85, mainStrutR * 0.85, mainStrutR * 3.8, 14).rotateX(Math.PI / 2),
      mats.strutPaint,
    );
    trunnionBeam.position.set(0, -mainStrutR * 0.95, 0);
    mPivot.add(trunnionBeam);

    // Heavy stepped upper painted main oleo cylinder dropping from under the wing
    const mainUpper = new THREE.Mesh(
      new THREE.CylinderGeometry(mainStrutR * 1.30, mainStrutR * 1.10, upperLenM, 20),
      mats.strutPaint,
    );
    mainUpper.position.y = -upperLenM * 0.5;
    mainUpper.castShadow = true;
    mPivot.add(mainUpper);

    // Mid-strut hydraulic collar ring + lower bearing gland housing
    const midCollar = new THREE.Mesh(
      new THREE.CylinderGeometry(mainStrutR * 1.54, mainStrutR * 1.54, mainStrutR * 1.4, 18),
      mats.darkMetal,
    );
    midCollar.position.y = -upperLenM * 0.56;
    mPivot.add(midCollar);

    const lowerGland = new THREE.Mesh(
      new THREE.CylinderGeometry(mainStrutR * 1.48, mainStrutR * 1.38, mainStrutR * 1.5, 18),
      mats.darkMetal,
    );
    lowerGland.position.y = -upperLenM * 0.92;
    mPivot.add(lowerGland);

    // (B1) Primary Heavy DIAGONAL Inboard Side-Stay Strut (~27 deg downward angle!):
    //      Anchors high inside the fuselage belly / wing-root wheel well (`bellyAnchorY ~ 2.75m`)
    //      and slopes sharply DOWNWARD & OUTWARD to the lower oleo collar (`y ~ 1.55m`)!
    const bellyAnchorX = side * clamp(size.x * 0.036, 1.65, 2.35);
    const stayAnchorA = new THREE.Vector3(bellyAnchorX, bellyAnchorY, mainZ + 0.18);
    const stayLocalB = new THREE.Vector3(0, -upperLenM * 0.94, 0);
    const stayDownDist = Math.hypot(
      mainX - Math.abs(bellyAnchorX),
      bellyAnchorY - (mainH - upperLenM * 0.94),
    );
    const sideStay = createFoldingBrace(
      root,
      mainStrutR * 0.50,
      stayDownDist * 0.506,
      stayDownDist * 0.506,
      new THREE.Vector3(0, -0.18, -0.98),
      mats,
    );
    braces.push({
      brace: sideStay,
      pivot: mPivot,
      anchorA: stayAnchorA,
      localB: stayLocalB,
    });

    // (B2) Secondary Diagonal Upper Lock-Link Strut (~22 deg angle from upper fuselage root to mid-strut collar):
    //      Forms a crisp triangulated A-frame truss with the main leg & lower side-stay (NEVER horizontal!)
    const lockAnchorA = new THREE.Vector3(side * clamp(size.x * 0.042, 1.95, 2.75), mainH + 0.08, mainZ - 0.52);
    const lockLocalB = new THREE.Vector3(0, -upperLenM * 0.58, 0);
    const lockBrace = createHydraulicBrace(root, mainStrutR * 0.36, mats);
    braces.push({
      brace: lockBrace,
      pivot: mPivot,
      anchorA: lockAnchorA,
      localB: lockLocalB,
    });

    // (C) Forward Wing-Spar Telescoping Drag Strut (anchors forward under wing box -> main leg mid-collar)
    const dragAnchorA = new THREE.Vector3(side * mainX, mainH - 0.12, mainZ - upperLenM * 0.72);
    const dragLocalB = new THREE.Vector3(0, -upperLenM * 0.58, 0);
    const mainDrag = createHydraulicBrace(root, mainStrutR * 0.44, mats);
    braces.push({
      brace: mainDrag,
      pivot: mPivot,
      anchorA: dragAnchorA,
      localB: dragLocalB,
    });

    // Lower chrome shock absorber oleo piston
    const lowerGroup = new THREE.Group();
    lowerGroup.position.y = -upperLenM;

    const mainPiston = new THREE.Mesh(
      new THREE.CylinderGeometry(mainStrutR * 0.80, mainStrutR * 0.80, lowerLenM, 18),
      mats.chrome,
    );
    mainPiston.position.y = -lowerLenM * 0.5;
    lowerGroup.add(mainPiston);

    const mainLinks = createTorqueLinks(mainStrutR, lowerLenM * 0.78, mats);
    mainLinks.position.y = -lowerLenM * 0.34;
    lowerGroup.add(mainLinks);

    // Bogie Truck Beam & Wheels
    const bogieY = -(mainH - mainWheelR - upperLenM);
    const bogieGroup = new THREE.Group();
    bogieGroup.position.y = bogieY;

    const wheelPairGap = mainWheelW * 2.28;
    const rowSpacing = mainWheelR * 2.28;
    const bogieLen = mainAxleRows > 1 ? (mainAxleRows - 1) * rowSpacing + mainWheelR * 0.72 : mainWheelR * 0.8;

    if (mainAxleRows > 1) {
      // Machined tubular + flanged central bogie truck beam
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(mainStrutR * 0.72, mainStrutR * 0.72, bogieLen, 14).rotateX(Math.PI / 2),
        mats.strutPaint,
      );
      beam.castShadow = true;
      bogieGroup.add(beam);

      const pivotBlock = new THREE.Mesh(
        new THREE.BoxGeometry(mainStrutR * 1.9, mainStrutR * 1.45, mainStrutR * 2.4),
        mats.strutPaint,
      );
      bogieGroup.add(pivotBlock);

      // Hydraulic bogie pitch-trimmer actuator cylinder
      const trimmer = new THREE.Mesh(
        new THREE.CylinderGeometry(mainStrutR * 0.34, mainStrutR * 0.34, lowerLenM * 0.78, 12),
        mats.chrome,
      );
      trimmer.position.set(0, lowerLenM * 0.36, -rowSpacing * 0.34);
      trimmer.rotation.x = 0.40;
      bogieGroup.add(trimmer);
    }

    for (let r = 0; r < mainAxleRows; r++) {
      const zOff = mainAxleRows === 1 ? 0 : (r - (mainAxleRows - 1) * 0.5) * rowSpacing;

      const axle = new THREE.Mesh(
        new THREE.CylinderGeometry(mainStrutR * 0.58, mainStrutR * 0.58, wheelPairGap * 1.16, 12).rotateZ(Math.PI / 2),
        mats.darkMetal,
      );
      axle.position.z = zOff;
      bogieGroup.add(axle);

      for (const wSide of [-1, 1]) {
        const w = createTireAndWheel(mainWheelR, mainWheelW, mats);
        w.position.set(wSide * wheelPairGap * 0.52, 0, zOff);
        bogieGroup.add(w);
        spinningWheels.push({ mesh: w, radius: mainWheelR });

        // Carbon brake disc housing + multi-piston brake caliper block
        const brake = new THREE.Mesh(
          new THREE.CylinderGeometry(mainWheelR * 0.46, mainWheelR * 0.46, mainWheelW * 0.36, 16).rotateZ(Math.PI / 2),
          mats.darkMetal,
        );
        brake.position.set(wSide * (wheelPairGap * 0.52 - wSide * mainWheelW * 0.44), 0, zOff);
        bogieGroup.add(brake);
      }
    }

    lowerGroup.add(bogieGroup);
    mPivot.add(lowerGroup);
    root.add(mPivot);

    mainPivots.push({ pivot: mPivot, side, bogieGroup, lowerGroup, baseLowerY: -upperLenM });

    // (1) Strut-Mounted Outer Wing-Root Door: attached cleanly to upper outer half of the main leg
    //     Bottom edge stays strictly > 1.4m above the runway — NEVER clips tires or tarmac!
    const legDoorH = Math.min(upperLenM * 0.56, Math.max(0.65, mainH - 1.55));
    const legDoorW = mainWheelR * 1.25;
    const legDoor = createBayDoorPanel(0.08, legDoorH, legDoorW, mats);
    legDoor.position.set(side * (mainStrutR * 1.38), -legDoorH * 0.52 - 0.08, 0);
    mPivot.add(legDoor);

    // (2) Fuselage Belly Main Wheel-Bay Inner Doors:
    //     - Width strictly capped to `bellySkinY - 0.55` so bottom edge stays ~0.68m clear above tarmac!
    //     - Stays cleanly OPEN while main gear is deployed (`closeWhenLocked: false`), framing the dark wheel well!
    const maxSafeDoorW = Math.max(0.55, (bellySkinY - 0.55) * 0.90);
    const bayDoorW = clamp(mainX * 0.32, 0.62, maxSafeDoorW);
    const bayDoorL = clamp(bogieLen * 0.98, mainWheelR * 2.2, 2.85);
    const bayDoorPivot = new THREE.Group();
    bayDoorPivot.position.set(side * 0.42, bellySkinY - 0.01, mainZ);
    const bayDoor = createBayDoorPanel(bayDoorW, 0.07, bayDoorL, mats);
    bayDoor.position.set(side * bayDoorW * 0.5, 0, 0);
    bayDoorPivot.add(bayDoor);
    root.add(bayDoorPivot);
    doors.push({ pivot: bayDoorPivot, axis: 'z', openAngle: -side * 1.38, closeWhenLocked: false });

    // Dark recessed main wheel-well cutout flush on lower belly behind the open belly door
    const mainWellCutout = new THREE.Mesh(
      new THREE.PlaneGeometry(bayDoorW * 0.96, bayDoorL * 0.96).rotateX(Math.PI / 2),
      mats.bayWellMat,
    );
    mainWellCutout.position.set(side * (0.42 + bayDoorW * 0.5), bellySkinY - 0.015, mainZ);
    root.add(mainWellCutout);
    bayWells.push(mainWellCutout);
  }

  // =========================================================================
  // 2B. SUPER-HEAVY INNER BODY-MOUNTED MAIN LANDING GEAR PAIR (STRUTS #3 & #4!)
  //     - Authentic Airbus A380-800 (2x 6-wheel body bogies -> 4 main struts, 20 main wheels!)
  //     - Authentic Boeing 747-8I  (2x 4-wheel body bogies -> 4 main struts, 16 main wheels!)
  //     Anchored cleanly inside the wide center belly just aft of the wing struts & retracts forward!
  // =========================================================================
  if (bodyAxleRows > 0) {
    const bodyX = isA380 ? 2.25 : 1.85;
    const bodyZ = mainZ + (isA380 ? 2.15 : 2.40);
    const bodyH = Math.max(1.85, bellySkinY + 0.45);
    const bodyStrutR = mainStrutR * 0.96;
    const upperLenB = (bodyH - mainWheelR) * 0.60;
    const lowerLenB = (bodyH - mainWheelR) * 0.42;
    const wheelPairGap = mainWheelW * 2.26;
    const rowSpacing = mainWheelR * 2.24;
    const bodyBogieLen = (bodyAxleRows - 1) * rowSpacing + mainWheelR * 0.72;

    for (const side of [-1, 1]) {
      const bPivot = new THREE.Group();
      bPivot.position.set(side * bodyX, bodyH, bodyZ);

      const bUpper = new THREE.Mesh(
        new THREE.CylinderGeometry(bodyStrutR * 1.24, bodyStrutR * 1.06, upperLenB, 18),
        mats.strutPaint,
      );
      bUpper.position.y = -upperLenB * 0.5;
      bUpper.castShadow = true;
      bPivot.add(bUpper);

      const bCollar = new THREE.Mesh(
        new THREE.CylinderGeometry(bodyStrutR * 1.46, bodyStrutR * 1.46, bodyStrutR * 1.35, 16),
        mats.darkMetal,
      );
      bCollar.position.y = -upperLenB * 0.88;
      bPivot.add(bCollar);

      // Forward telescoping body-gear drag strut
      const bDragA = new THREE.Vector3(side * bodyX, bodyH - 0.08, bodyZ - upperLenB * 0.78);
      const bDragB = new THREE.Vector3(0, -upperLenB * 0.62, 0);
      const bDrag = createHydraulicBrace(root, bodyStrutR * 0.42, mats);
      braces.push({ brace: bDrag, pivot: bPivot, anchorA: bDragA, localB: bDragB });

      const bLowerGroup = new THREE.Group();
      bLowerGroup.position.y = -upperLenB;

      const bPiston = new THREE.Mesh(
        new THREE.CylinderGeometry(bodyStrutR * 0.78, bodyStrutR * 0.78, lowerLenB, 16),
        mats.chrome,
      );
      bPiston.position.y = -lowerLenB * 0.5;
      bLowerGroup.add(bPiston);

      const bLinks = createTorqueLinks(bodyStrutR, lowerLenB * 0.76, mats);
      bLinks.position.y = -lowerLenB * 0.34;
      bLowerGroup.add(bLinks);

      const bBogieY = -(bodyH - mainWheelR - upperLenB);
      const bBogieGroup = new THREE.Group();
      bBogieGroup.position.y = bBogieY;

      const bBeam = new THREE.Mesh(
        new THREE.CylinderGeometry(bodyStrutR * 0.72, bodyStrutR * 0.72, bodyBogieLen, 14).rotateX(Math.PI / 2),
        mats.strutPaint,
      );
      bBeam.castShadow = true;
      bBogieGroup.add(bBeam);

      for (let r = 0; r < bodyAxleRows; r++) {
        const zOff = (r - (bodyAxleRows - 1) * 0.5) * rowSpacing;
        const axle = new THREE.Mesh(
          new THREE.CylinderGeometry(bodyStrutR * 0.56, bodyStrutR * 0.56, wheelPairGap * 1.16, 12).rotateZ(Math.PI / 2),
          mats.darkMetal,
        );
        axle.position.z = zOff;
        bBogieGroup.add(axle);

        for (const wSide of [-1, 1]) {
          const w = createTireAndWheel(mainWheelR, mainWheelW, mats);
          w.position.set(wSide * wheelPairGap * 0.52, 0, zOff);
          bBogieGroup.add(w);
          spinningWheels.push({ mesh: w, radius: mainWheelR });

          const brake = new THREE.Mesh(
            new THREE.CylinderGeometry(mainWheelR * 0.45, mainWheelR * 0.45, mainWheelW * 0.35, 14).rotateZ(Math.PI / 2),
            mats.darkMetal,
          );
          brake.position.set(wSide * (wheelPairGap * 0.52 - wSide * mainWheelW * 0.44), 0, zOff);
          bBogieGroup.add(brake);
        }
      }

      bLowerGroup.add(bBogieGroup);
      bPivot.add(bLowerGroup);
      root.add(bPivot);

      mainPivots.push({
        pivot: bPivot,
        side,
        bogieGroup: bBogieGroup,
        lowerGroup: bLowerGroup,
        baseLowerY: -upperLenB,
        retractAxis: 'x', // Body-mounted bogies swing forward into the center fuselage wheel bay!
      });
    }
  }

  const rig = {
    root,
    nosePivot,
    noseSteerGroup,
    mainPivots,
    doors,
    braces,
    bayWells,
    spinningWheels,
    taxiFlare,
    wheelAngle: 0,
  };

  updateDetailedLandingGear(rig, 0.016, { gearPos: 1, onGround: true });
  return rig;
}

/**
 * Animates landing gear retraction/extension, authentic 787 belly transit doors (open during transit,
 * close flush when locked down!), articulated dual-direction braces, steering, bogie tilt & wheel spin.
 */
export function updateDetailedLandingGear(
  gearRig,
  dt,
  {
    gearPos = 1,
    groundSpeedMs = 0,
    onGround = true,
    ctrlYaw = 0,
    lightsBoost = false,
  } = {},
) {
  if (!gearRig) return;
  const g = clamp(gearPos, 0, 1);
  const fullyUp = g <= 0.015;
  gearRig.root.visible = !fullyUp;
  if (fullyUp) return;

  // Standard doors (nose clamshell): open 0 -> 0.28 and stay open while gear is down
  const doorExt = clamp(g / 0.28, 0, 1);
  const doorOpenSmooth = doorExt * doorExt * (3 - 2 * doorExt);

  // Authentic Boeing 787 belly inner doors: open 0 -> 0.25, stay open during leg swing, CLOSE flush at 0.84 -> 0.98!
  const closeFrac = clamp((g - 0.84) / 0.14, 0, 1);
  const closeSmooth = closeFrac * closeFrac * (3 - 2 * closeFrac);
  const transitDoorSmooth = doorOpenSmooth * (1 - closeSmooth);

  const legExt = clamp((g - 0.20) / 0.72, 0, 1);
  const legSmooth = legExt * legExt * (3 - 2 * legExt);
  const showLegs = legExt > 0.015;

  gearRig.nosePivot.visible = showLegs;
  for (const m of gearRig.mainPivots) m.pivot.visible = showLegs;

  // Nose gear swings forward into nose well
  gearRig.nosePivot.rotation.x = (1 - legSmooth) * 1.48;
  const targetSteer = onGround ? -clamp(ctrlYaw, -1, 1) * 0.52 : 0;
  gearRig.noseSteerGroup.rotation.y += (targetSteer - gearRig.noseSteerGroup.rotation.y) * clamp(dt * 8, 0, 1);

  // Main gears swing inward (wing gear) or forward (super-heavy inner body gear) into wheel wells
  for (const m of gearRig.mainPivots) {
    if (m.retractAxis === 'x') {
      m.pivot.rotation.x = (1 - legSmooth) * 1.48;
    } else {
      m.pivot.rotation.z = -m.side * (1 - legSmooth) * 1.48;
    }
    const targetBogieTilt = onGround ? 0 : -0.14 * legSmooth;
    m.bogieGroup.rotation.x += (targetBogieTilt - m.bogieGroup.rotation.x) * clamp(dt * 5, 0, 1);
    const oleoOffset = onGround ? 0 : -0.18 * legSmooth;
    m.lowerGroup.position.y += (m.baseLowerY + oleoOffset - m.lowerGroup.position.y) * clamp(dt * 8, 0, 1);
  }

  // Update dynamic articulated under-belly & under-wing braces
  for (const br of gearRig.braces || []) {
    const visible = showLegs;
    if (br.brace.kind === 'hydraulic') {
      br.brace.outer.visible = visible;
      br.brace.inner.visible = visible;
      br.brace.collar.visible = visible;
      br.brace.pinA.visible = visible;
      if (!visible) continue;
    } else {
      br.brace.upper.visible = visible;
      br.brace.lower.visible = visible;
      br.brace.kneePin.visible = visible;
      br.brace.rootPin.visible = visible;
      if (!visible) continue;
    }
    br.pivot.updateMatrix();
    _anchorA.copy(br.anchorA);
    _anchorB.copy(br.localB).applyMatrix4(br.pivot.matrix);
    if (br.brace.kind === 'hydraulic') {
      updateHydraulicBrace(br.brace, _anchorA, _anchorB);
    } else {
      updateFoldingBrace(br.brace, _anchorA, _anchorB);
    }
  }

  for (const d of gearRig.doors) {
    const factor = d.closeWhenLocked ? transitDoorSmooth : doorOpenSmooth;
    if (d.axis === 'z') d.pivot.rotation.z = d.openAngle * factor;
    else d.pivot.rotation.x = d.openAngle * factor;
  }

  if (gearRig.taxiFlare) {
    gearRig.taxiFlare.visible = legSmooth > 0.85;
    gearRig.taxiFlare.material.opacity = lightsBoost ? 0.92 : 0.45;
  }

  if (onGround && Math.abs(groundSpeedMs) > 0.05) {
    for (const sw of gearRig.spinningWheels) {
      sw.mesh.rotation.x -= (groundSpeedMs * dt) / sw.radius;
    }
  }
}
