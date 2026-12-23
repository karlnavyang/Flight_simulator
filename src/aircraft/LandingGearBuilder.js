import * as THREE from 'three/webgpu';
import { clamp } from '../world/geo.js';

/**
 * Builds a realistic rounded-sidewall rubber tire with recessed brushed-aluminum
 * wheel rim, central hub cap, and inner brake disc using LatheGeometry.
 */
function createTireAndWheel(radius, width, mats) {
  const wheelGroup = new THREE.Group();

  // Rounded-profile tire via LatheGeometry around Y axis, then rotated so axle is X
  const halfW = width * 0.5;
  const rimR = radius * 0.52;
  const shoulderR = radius * 0.94;
  const pts = [
    new THREE.Vector2(rimR, -halfW * 0.85),
    new THREE.Vector2(radius * 0.78, -halfW),
    new THREE.Vector2(shoulderR, -halfW * 0.96),
    new THREE.Vector2(radius, -halfW * 0.72),
    new THREE.Vector2(radius, halfW * 0.72),
    new THREE.Vector2(shoulderR, halfW * 0.96),
    new THREE.Vector2(radius * 0.78, halfW),
    new THREE.Vector2(rimR, halfW * 0.85),
  ];
  const tireGeo = new THREE.LatheGeometry(pts, 22);
  tireGeo.rotateZ(Math.PI / 2);
  const tire = new THREE.Mesh(tireGeo, mats.tire);
  tire.castShadow = true;
  tire.receiveShadow = true;
  wheelGroup.add(tire);

  // Recessed metallic alloy rim cylinder
  const rimGeo = new THREE.CylinderGeometry(rimR * 1.02, rimR * 1.02, width * 0.78, 18);
  rimGeo.rotateZ(Math.PI / 2);
  const rim = new THREE.Mesh(rimGeo, mats.rim);
  wheelGroup.add(rim);

  // Outer hub ring & central axle nut cap on both sides
  const capGeo = new THREE.CylinderGeometry(rimR * 0.36, rimR * 0.44, width * 0.92, 12);
  capGeo.rotateZ(Math.PI / 2);
  const cap = new THREE.Mesh(capGeo, mats.darkMetal);
  wheelGroup.add(cap);

  // Subtle lug-bolt ring accent
  const boltRingGeo = new THREE.TorusGeometry(rimR * 0.68, rimR * 0.06, 6, 12);
  boltRingGeo.rotateY(Math.PI / 2);
  const boltL = new THREE.Mesh(boltRingGeo, mats.darkMetal);
  boltL.position.x = -width * 0.4;
  const boltR = new THREE.Mesh(boltRingGeo, mats.darkMetal);
  boltR.position.x = width * 0.4;
  wheelGroup.add(boltL, boltR);

  return wheelGroup;
}

/**
 * Adds a V-shaped mechanical torque/scissor link assembly behind an oleo strut.
 */
function createTorqueLinks(strutR, pistonH, mats) {
  const g = new THREE.Group();
  const armLen = pistonH * 0.62;
  const armW = strutR * 0.62;
  const armT = strutR * 0.28;
  const armGeo = new THREE.BoxGeometry(armW, armLen, armT);

  const upperArm = new THREE.Mesh(armGeo, mats.strutPaint);
  upperArm.position.set(0, pistonH * 0.24, strutR * 1.45);
  upperArm.rotation.x = -0.58;

  const lowerArm = new THREE.Mesh(armGeo, mats.strutPaint);
  lowerArm.position.set(0, -pistonH * 0.24, strutR * 1.45);
  lowerArm.rotation.x = 0.58;

  const hingePin = new THREE.Mesh(
    new THREE.CylinderGeometry(strutR * 0.22, strutR * 0.22, armW * 1.35, 8).rotateZ(Math.PI / 2),
    mats.darkMetal,
  );
  hingePin.position.set(0, 0, strutR * 2.15);

  g.add(upperArm, lowerArm, hingePin);
  return g;
}

/**
 * Builds a complete, highly detailed multi-part retractable landing gear system
 * (Nose Gear with twin steerable wheels + taxi lamp + doors, and Left/Right Main
 * Gear with 2/4/6-wheel articulated bogie trucks, chrome oleo shock pistons,
 * torque scissor links, diagonal side-stay braces, hydraulic collars, and doors).
 */
export function buildDetailedLandingGear({
  aircraftId,
  size,
  noseAttachY,
  mainAttachY,
  mainAttachZ,
  skinMaterial,
  warmFlareTex,
}) {
  const root = new THREE.Group();
  root.name = 'DetailedLandingGear';

  // Determine bogie configuration by real airliner class
  const isSuperHeavy = aircraftId === 'A380';
  const isWidebody = aircraftId === 'B787' || aircraftId === 'A350';
  const mainAxleRows = isSuperHeavy ? 3 : isWidebody ? 2 : 1; // 6-wheel / 4-wheel / 2-wheel per side

  // Shared high-craft PBR materials
  const mats = {
    tire: new THREE.MeshStandardMaterial({
      color: 0x171a20,
      roughness: 0.88,
      metalness: 0.04,
    }),
    rim: new THREE.MeshStandardMaterial({
      color: 0xdbe2ea,
      roughness: 0.32,
      metalness: 0.72,
    }),
    strutPaint: new THREE.MeshStandardMaterial({
      color: 0xe6ebf0,
      roughness: 0.32,
      metalness: 0.3,
      envMapIntensity: 1.45,
    }),
    chrome: new THREE.MeshStandardMaterial({
      color: 0xf4f7fb,
      roughness: 0.08,
      metalness: 0.96,
      envMapIntensity: 1.8,
    }),
    darkMetal: new THREE.MeshStandardMaterial({
      color: 0x2c3440,
      roughness: 0.5,
      metalness: 0.65,
    }),
    doorMat: new THREE.MeshStandardMaterial({
      color: skinMaterial?.color ? skinMaterial.color.clone() : new THREE.Color(0xd8dfe8),
      roughness: skinMaterial?.roughness ?? 0.36,
      metalness: skinMaterial?.metalness ?? 0.08,
      side: THREE.DoubleSide,
    }),
    doorInnerMat: new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.65,
      metalness: 0.35,
    }),
  };

  const spinningWheels = [];
  const doors = []; // { pivot, axis, openAngle }

  // =========================================================================
  // 1. NOSE LANDING GEAR (Twin steerable tires, chrome oleo, scissor links, taxi light, bay doors)
  // =========================================================================
  const noseZ = -size.z * 0.355;
  const noseH = Math.max(1.5, noseAttachY);
  const noseWheelR = clamp(size.y * 0.038, 0.34, 0.72);
  const noseWheelW = noseWheelR * 0.50;
  const noseStrutR = noseWheelR * 0.34;

  const nosePivot = new THREE.Group();
  nosePivot.position.set(0, noseH, noseZ);

  const upperLenN = (noseH - noseWheelR) * 0.60;
  const lowerLenN = (noseH - noseWheelR) * 0.44;

  // Upper painted hydraulic cylinder
  const noseUpper = new THREE.Mesh(
    new THREE.CylinderGeometry(noseStrutR * 1.15, noseStrutR * 1.05, upperLenN, 14),
    mats.strutPaint,
  );
  noseUpper.position.y = -upperLenN * 0.5;
  noseUpper.castShadow = true;
  nosePivot.add(noseUpper);

  // Hydraulic collar & steering actuator cylinders
  const collarN = new THREE.Mesh(
    new THREE.CylinderGeometry(noseStrutR * 1.48, noseStrutR * 1.48, noseStrutR * 1.4, 14),
    mats.darkMetal,
  );
  collarN.position.y = -upperLenN * 0.88;
  nosePivot.add(collarN);

  // Diagonal forward drag brace strut
  const dragBraceLen = Math.hypot(upperLenN * 0.72, upperLenN * 0.62);
  const noseDragBrace = new THREE.Mesh(
    new THREE.CylinderGeometry(noseStrutR * 0.50, noseStrutR * 0.50, dragBraceLen, 10),
    mats.strutPaint,
  );
  noseDragBrace.position.set(0, -upperLenN * 0.38, -upperLenN * 0.32);
  noseDragBrace.rotation.x = -0.68;
  nosePivot.add(noseDragBrace);

  // Steerable lower chrome oleo + fork + twin wheels
  const noseSteerGroup = new THREE.Group();
  noseSteerGroup.position.y = -upperLenN;

  const nosePiston = new THREE.Mesh(
    new THREE.CylinderGeometry(noseStrutR * 0.74, noseStrutR * 0.74, lowerLenN, 14),
    mats.chrome,
  );
  nosePiston.position.y = -lowerLenN * 0.5;
  noseSteerGroup.add(nosePiston);

  // Scissor torque links behind nose oleo
  const noseLinks = createTorqueLinks(noseStrutR, lowerLenN * 0.8, mats);
  noseLinks.position.y = -lowerLenN * 0.35;
  noseSteerGroup.add(noseLinks);

  // Dual LED Taxi Light bar mounted on front of nose strut
  const taxiBar = new THREE.Group();
  taxiBar.position.set(0, -lowerLenN * 0.22, -noseStrutR * 1.35);
  const lampHousing = new THREE.Mesh(
    new THREE.BoxGeometry(noseStrutR * 3.1, noseStrutR * 1.1, noseStrutR * 0.8),
    mats.darkMetal,
  );
  const lampLensL = new THREE.Mesh(
    new THREE.CylinderGeometry(noseStrutR * 0.4, noseStrutR * 0.4, 0.08, 10).rotateX(Math.PI / 2),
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
    const fs = clamp(size.x * 0.036, 0.8, 2.2);
    taxiFlare.scale.set(fs, fs, 1);
    taxiFlare.position.set(0, 0, -noseStrutR * 0.65);
    taxiBar.add(taxiFlare);
  }
  noseSteerGroup.add(taxiBar);

  // Nose horizontal axle & twin wheels
  const noseAxleY = -(noseH - noseWheelR - upperLenN);
  const noseTrack = noseWheelW * 1.55;
  const noseAxle = new THREE.Mesh(
    new THREE.CylinderGeometry(noseStrutR * 0.55, noseStrutR * 0.55, noseTrack * 1.4, 10).rotateZ(Math.PI / 2),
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

  // Nose gear bay doors (left & right hinged clamshell doors)
  const noseDoorLen = upperLenN * 1.45;
  const noseDoorW = noseTrack * 0.9;
  for (const side of [-1, 1]) {
    const dPivot = new THREE.Group();
    dPivot.position.set(side * noseDoorW * 0.85, noseH + 0.04, noseZ - noseDoorLen * 0.18);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(noseDoorW, 0.07, noseDoorLen), mats.doorMat);
    panel.position.set(-side * noseDoorW * 0.5, 0, 0);
    dPivot.add(panel);
    root.add(dPivot);
    doors.push({ pivot: dPivot, axis: 'z', openAngle: side * 1.48 });
  }

  // =========================================================================
  // 2. LEFT & RIGHT MAIN LANDING GEAR (Multi-wheel bogie trucks + chrome oleo + braces + doors)
  // =========================================================================
  const mainX = size.x * 0.088;
  const mainZ = typeof mainAttachZ === 'number' ? mainAttachZ : size.z * 0.035;
  const mainH = Math.max(1.6, mainAttachY);
  const mainWheelR = clamp(size.y * 0.047, 0.46, 0.86);
  const mainWheelW = mainWheelR * 0.52;
  const mainStrutR = mainWheelR * 0.35;

  const mainPivots = [];

  for (const side of [-1, 1]) {
    const mPivot = new THREE.Group();
    mPivot.position.set(side * mainX, mainH, mainZ);

    const upperLenM = (mainH - mainWheelR) * 0.58;
    const lowerLenM = (mainH - mainWheelR) * 0.45;

    // Heavy upper painted main gear leg
    const mainUpper = new THREE.Mesh(
      new THREE.CylinderGeometry(mainStrutR * 1.25, mainStrutR * 1.08, upperLenM, 16),
      mats.strutPaint,
    );
    mainUpper.position.y = -upperLenM * 0.5;
    mainUpper.castShadow = true;
    mPivot.add(mainUpper);

    // Upper trunnion collar & hydraulic brake line collar
    const trunnion = new THREE.Mesh(
      new THREE.CylinderGeometry(mainStrutR * 1.55, mainStrutR * 1.55, mainStrutR * 1.5, 14),
      mats.darkMetal,
    );
    trunnion.position.y = -upperLenM * 0.86;
    mPivot.add(trunnion);

    // Diagonal inboard side-stay folding brace connecting leg to fuselage root
    const sideStayTargetX = -side * mainX * 0.45;
    const sideStayVec = new THREE.Vector3(sideStayTargetX, upperLenM * 0.65, 0);
    const stayLen = sideStayVec.length();
    const sideStay = new THREE.Mesh(
      new THREE.CylinderGeometry(mainStrutR * 0.56, mainStrutR * 0.56, stayLen, 12),
      mats.strutPaint,
    );
    sideStay.position.set(sideStayTargetX * 0.5, -upperLenM * 0.36, 0);
    sideStay.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), sideStayVec.clone().normalize());
    mPivot.add(sideStay);

    // Secondary diagonal drag strut forward
    const dragVec = new THREE.Vector3(0, upperLenM * 0.62, -upperLenM * 0.48);
    const mainDrag = new THREE.Mesh(
      new THREE.CylinderGeometry(mainStrutR * 0.50, mainStrutR * 0.50, dragVec.length(), 10),
      mats.darkMetal,
    );
    mainDrag.position.set(0, -upperLenM * 0.42, -upperLenM * 0.24);
    mainDrag.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dragVec.clone().normalize());
    mPivot.add(mainDrag);

    // Lower chrome shock absorber oleo piston
    const lowerGroup = new THREE.Group();
    lowerGroup.position.y = -upperLenM;

    const mainPiston = new THREE.Mesh(
      new THREE.CylinderGeometry(mainStrutR * 0.8, mainStrutR * 0.8, lowerLenM, 16),
      mats.chrome,
    );
    mainPiston.position.y = -lowerLenM * 0.5;
    lowerGroup.add(mainPiston);

    // Articulated scissor torque links
    const mainLinks = createTorqueLinks(mainStrutR, lowerLenM * 0.78, mats);
    mainLinks.position.y = -lowerLenM * 0.34;
    lowerGroup.add(mainLinks);

    // Bogie Truck Beam & Wheels
    const bogieY = -(mainH - mainWheelR - upperLenM);
    const bogieGroup = new THREE.Group();
    bogieGroup.position.y = bogieY;

    const wheelPairGap = mainWheelW * 2.15;
    const rowSpacing = mainWheelR * 2.25;
    const bogieLen = mainAxleRows > 1 ? (mainAxleRows - 1) * rowSpacing + mainWheelR * 0.65 : mainWheelR * 0.8;

    // Central steel bogie truck beam
    if (mainAxleRows > 1) {
      const beam = new THREE.Mesh(
        new THREE.BoxGeometry(mainStrutR * 1.45, mainStrutR * 1.15, bogieLen),
        mats.strutPaint,
      );
      beam.castShadow = true;
      bogieGroup.add(beam);

      // Hydraulic bogie pitch-trimmer cylinder
      const trimmer = new THREE.Mesh(
        new THREE.CylinderGeometry(mainStrutR * 0.36, mainStrutR * 0.36, lowerLenM * 0.75, 8),
        mats.chrome,
      );
      trimmer.position.set(0, lowerLenM * 0.35, -rowSpacing * 0.36);
      trimmer.rotation.x = 0.42;
      bogieGroup.add(trimmer);
    }

    // Axles & Tires (2, 4, or 6 wheels per main gear!)
    for (let r = 0; r < mainAxleRows; r++) {
      const zOff = mainAxleRows === 1 ? 0 : (r - (mainAxleRows - 1) * 0.5) * rowSpacing;

      const axle = new THREE.Mesh(
        new THREE.CylinderGeometry(mainStrutR * 0.6, mainStrutR * 0.6, wheelPairGap * 1.15, 10).rotateZ(Math.PI / 2),
        mats.darkMetal,
      );
      axle.position.z = zOff;
      bogieGroup.add(axle);

      for (const wSide of [-1, 1]) {
        const w = createTireAndWheel(mainWheelR, mainWheelW, mats);
        w.position.set(wSide * wheelPairGap * 0.52, 0, zOff);
        bogieGroup.add(w);
        spinningWheels.push({ mesh: w, radius: mainWheelR });

        // Carbon brake disc housing on inner wheel face
        const brake = new THREE.Mesh(
          new THREE.CylinderGeometry(mainWheelR * 0.48, mainWheelR * 0.48, mainWheelW * 0.32, 12).rotateZ(Math.PI / 2),
          mats.darkMetal,
        );
        brake.position.set(wSide * (wheelPairGap * 0.52 - wSide * mainWheelW * 0.42), 0, zOff);
        bogieGroup.add(brake);
      }
    }

    lowerGroup.add(bogieGroup);
    mPivot.add(lowerGroup);
    root.add(mPivot);

    mainPivots.push({ pivot: mPivot, side, bogieGroup, lowerGroup, baseLowerY: -upperLenM });

    // Wing-root outer main gear strut door (attached to outer leg)
    const legDoorH = upperLenM * 0.86;
    const legDoorW = mainWheelR * 1.2;
    const legDoor = new THREE.Mesh(new THREE.BoxGeometry(0.08, legDoorH, legDoorW), mats.doorMat);
    legDoor.position.set(side * (mainStrutR * 1.65), -upperLenM * 0.46, 0);
    mPivot.add(legDoor);

    // Fuselage main wheel-bay belly door (swings closed when gear retracts!)
    const bayDoorPivot = new THREE.Group();
    bayDoorPivot.position.set(side * (mainX * 0.25), mainH + 0.04, mainZ);
    const bayDoorW = mainX * 0.72;
    const bayDoorL = Math.max(bogieLen * 1.05, mainWheelR * 2.6);
    const bayDoor = new THREE.Mesh(new THREE.BoxGeometry(bayDoorW, 0.08, bayDoorL), mats.doorMat);
    bayDoor.position.set(side * bayDoorW * 0.5, 0, 0);
    bayDoorPivot.add(bayDoor);
    root.add(bayDoorPivot);
    doors.push({ pivot: bayDoorPivot, axis: 'z', openAngle: -side * 1.42 });
  }

  return {
    root,
    nosePivot,
    noseSteerGroup,
    mainPivots,
    doors,
    spinningWheels,
    taxiFlare,
    wheelAngle: 0,
  };
}

/**
 * Animates landing gear retraction/extension, bay doors, nosewheel steering,
 * bogie airborne tilt, and wheel spin rotation!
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

  // Phase curves: doors open quickly (0 -> 0.35), legs swing out (0.20 -> 1.0)
  const legExt = clamp((g - 0.18) / 0.82, 0, 1);
  const legSmooth = legExt * legExt * (3 - 2 * legExt);
  const doorExt = clamp(g / 0.38, 0, 1);
  const doorSmooth = doorExt * doorExt * (3 - 2 * doorExt);

  // Nose gear swings forward into nose bay when retracting
  gearRig.nosePivot.rotation.x = -(1 - legSmooth) * 1.62;
  // Nosewheel steers realistically with Q/E rudder on ground!
  const targetSteer = onGround ? -clamp(ctrlYaw, -1, 1) * 0.52 : 0;
  gearRig.noseSteerGroup.rotation.y += (targetSteer - gearRig.noseSteerGroup.rotation.y) * clamp(dt * 8, 0, 1);

  // Main gears swing inward toward belly wheel well when retracting
  for (const m of gearRig.mainPivots) {
    m.pivot.rotation.z = -m.side * (1 - legSmooth) * 1.54;
    // Real airliner bogies tilt slightly nose-up/tail-down while hanging in the air, then flatten on touchdown!
    const targetBogieTilt = onGround ? 0 : -0.14 * legSmooth;
    m.bogieGroup.rotation.x += (targetBogieTilt - m.bogieGroup.rotation.x) * clamp(dt * 5, 0, 1);
    // Unloaded oleo piston extends downward slightly in flight, compresses cleanly to rest on runway
    const oleoOffset = onGround ? 0 : -0.18 * legSmooth;
    m.lowerGroup.position.y += (m.baseLowerY + oleoOffset - m.lowerGroup.position.y) * clamp(dt * 8, 0, 1);
  }

  // Gear bay doors hinge open/closed
  for (const d of gearRig.doors) {
    if (d.axis === 'z') d.pivot.rotation.z = d.openAngle * doorSmooth;
    else d.pivot.rotation.x = d.openAngle * doorSmooth;
  }

  // Taxi light flare on nose strut
  if (gearRig.taxiFlare) {
    gearRig.taxiFlare.visible = legSmooth > 0.85;
    gearRig.taxiFlare.material.opacity = lightsBoost ? 0.92 : 0.45;
  }

  // Spin wheels proportional to ground speed on runway
  if (onGround && Math.abs(groundSpeedMs) > 0.05) {
    for (const sw of gearRig.spinningWheels) {
      sw.mesh.rotation.x -= (groundSpeedMs * dt) / sw.radius;
    }
  }
}
