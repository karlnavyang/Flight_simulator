import * as THREE from 'three/webgpu';

/**
 * High-precision 3D exterior detail & Rolls-Royce Trent XWB turbofan assembly for Airbus A350-900.
 *
 * Adds physical 3D mechanical depth on top of the base A350.glb airframe:
 * - Angle-weighted crease-aware normal smoothing across UV seams (eliminates low-poly rib banding)
 * - Twin Rolls-Royce Trent XWB turbofan intakes: machined aluminum intake lip rings,
 *   deep carbon acoustic barrels, 22-blade spinning titanium fan disks (driven by live N1 RPM),
 *   painted helical white-spiral nose spinners, nacelle vortex strakes, and burnt-titanium core exhausts
 * - Authentic A350 dorsal Ku/Ka-band Satcom Wi-Fi radome, VHF/UHF blade antennas,
 *   GPS antenna blisters, and brushed-titanium APU exhaust tailpipe
 */

/**
 * Rebuilds smooth, area-weighted vertex normals across coincident UV-seam vertices
 * when adjacent face normals fall within `creaseAngleDeg`, removing faceted rib lines
 * on curved fuselages, noses, nacelles, and vertical fins while keeping sharp trailing edges.
 */
export function smoothAircraftNormals(root, creaseAngleDeg = 44) {
  const cosCrease = Math.cos((creaseAngleDeg * Math.PI) / 180);

  root.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
    const geom = obj.geometry;
    const pos = geom.attributes.position;
    const count = pos.count;
    if (count < 3) return;

    const index = geom.index;
    const triCount = index ? Math.floor(index.count / 3) : Math.floor(count / 3);
    if (triCount < 1) return;

    // 1. Compute area-weighted face normal per triangle and map vertices -> incident triangles
    const faceNormals = new Float32Array(triCount * 3);
    const vertFaces = new Array(count);
    for (let i = 0; i < count; i++) vertFaces[i] = [];

    const posBuckets = new Map();
    const keyOf = (i) =>
      `${Math.round(pos.getX(i) * 200)},${Math.round(pos.getY(i) * 200)},${Math.round(pos.getZ(i) * 200)}`;
    for (let i = 0; i < count; i++) {
      const k = keyOf(i);
      let arr = posBuckets.get(k);
      if (!arr) {
        arr = [];
        posBuckets.set(k, arr);
      }
      arr.push(i);
    }

    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const vC = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const fn = new THREE.Vector3();

    for (let t = 0; t < triCount; t++) {
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

      vA.fromBufferAttribute(pos, i0);
      vB.fromBufferAttribute(pos, i1);
      vC.fromBufferAttribute(pos, i2);
      e1.subVectors(vB, vA);
      e2.subVectors(vC, vA);
      fn.crossVectors(e1, e2); // magnitude = 2 * area

      faceNormals[t * 3] = fn.x;
      faceNormals[t * 3 + 1] = fn.y;
      faceNormals[t * 3 + 2] = fn.z;

      vertFaces[i0].push(t);
      vertFaces[i1].push(t);
      vertFaces[i2].push(t);
    }

    // 2. For each vertex, accumulate normals of all triangles sharing the same 3D position
    //    whose face direction is within the crease threshold of this vertex's primary face normal
    const newNorm = new Float32Array(count * 3);
    const unitFace = new Float32Array(triCount * 3);
    for (let t = 0; t < triCount; t++) {
      const x = faceNormals[t * 3];
      const y = faceNormals[t * 3 + 1];
      const z = faceNormals[t * 3 + 2];
      const len = Math.hypot(x, y, z) || 1;
      unitFace[t * 3] = x / len;
      unitFace[t * 3 + 1] = y / len;
      unitFace[t * 3 + 2] = z / len;
    }

    for (let i = 0; i < count; i++) {
      const ownFaces = vertFaces[i];
      if (!ownFaces.length) {
        newNorm[i * 3 + 1] = 1;
        continue;
      }

      // Compute vertex's own un-welded reference normal direction
      let rx = 0, ry = 0, rz = 0;
      for (const t of ownFaces) {
        rx += faceNormals[t * 3];
        ry += faceNormals[t * 3 + 1];
        rz += faceNormals[t * 3 + 2];
      }
      const rLen = Math.hypot(rx, ry, rz) || 1;
      rx /= rLen;
      ry /= rLen;
      rz /= rLen;

      // Gather all faces from coincident seam vertices within creaseAngleDeg
      const siblings = posBuckets.get(keyOf(i)) || [i];
      let sx = 0, sy = 0, sz = 0;
      for (const sib of siblings) {
        const sibFaces = vertFaces[sib];
        for (const t of sibFaces) {
          const dot =
            rx * unitFace[t * 3] +
            ry * unitFace[t * 3 + 1] +
            rz * unitFace[t * 3 + 2];
          if (dot >= cosCrease) {
            sx += faceNormals[t * 3];
            sy += faceNormals[t * 3 + 1];
            sz += faceNormals[t * 3 + 2];
          }
        }
      }

      const sLen = Math.hypot(sx, sy, sz);
      if (sLen > 1e-6) {
        newNorm[i * 3] = sx / sLen;
        newNorm[i * 3 + 1] = sy / sLen;
        newNorm[i * 3 + 2] = sz / sLen;
      } else {
        newNorm[i * 3] = rx;
        newNorm[i * 3 + 1] = ry;
        newNorm[i * 3 + 2] = rz;
      }
    }

    geom.setAttribute('normal', new THREE.BufferAttribute(newNorm, 3));
    geom.attributes.normal.needsUpdate = true;
  });
}

function createSpinnerSpiralTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#181c22';
  ctx.fillRect(0, 0, size, size);

  // Authentic Rolls-Royce Trent XWB white helical spiral swirl
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 14;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    const x = t * size * 1.15;
    const y = size * (0.18 + t * 0.72);
    if (i === 0) ctx.moveTo(x % size, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

let cachedSpinnerTex = null;

/**
 * Builds and attaches authentic 3D Airbus A350-900 precision exterior hardware onto `root`:
 * - Twin Rolls-Royce Trent XWB turbofan assemblies (spinning 22-blade fans, chrome lips, burnt-Ti exhausts)
 * - Dorsal Satcom Wi-Fi Radome, VHF blade antennas, GPS blisters, and APU titanium tailpipe
 *
 * Returns `{ fanGroups: THREE.Group[] }` for real-time N1 RPM animation in `updateVisuals`.
 */
export function attachA350PrecisionDetails(root, size, envMap = null) {
  const detailGroup = new THREE.Group();
  detailGroup.name = 'A350PrecisionDetails';

  // Scale factors relative to nominal A350-900 world dimensions (64.75 x 16.50 x 64.69 m)
  const sx = (size?.x || 64.75) / 64.75;
  const sy = (size?.y || 16.50) / 16.50;
  const sz = (size?.z || 64.69) / 64.69;

  // Shared high-craft PBR materials
  const chromeLipMat = new THREE.MeshPhysicalMaterial({
    color: 0xdce4ee,
    metalness: 0.92,
    roughness: 0.16,
    clearcoat: 0.5,
    clearcoatRoughness: 0.12,
    envMap,
    envMapIntensity: 0.95,
  });

  const acousticBarrelMat = new THREE.MeshStandardMaterial({
    color: 0x161a20,
    metalness: 0.25,
    roughness: 0.85,
    side: THREE.BackSide,
  });

  const fanBladeMat = new THREE.MeshStandardMaterial({
    color: 0x2a313c,
    metalness: 0.78,
    roughness: 0.30,
    envMap,
    envMapIntensity: 0.70,
    side: THREE.DoubleSide,
  });

  const bladeLeadingEdgeMat = new THREE.MeshStandardMaterial({
    color: 0xb8c4d0,
    metalness: 0.90,
    roughness: 0.22,
    envMap,
    envMapIntensity: 0.85,
  });

  if (!cachedSpinnerTex) {
    cachedSpinnerTex = createSpinnerSpiralTexture();
  }
  const spinnerMat = new THREE.MeshStandardMaterial({
    map: cachedSpinnerTex,
    roughness: 0.34,
    metalness: 0.18,
    envMap,
    envMapIntensity: 0.45,
  });

  const exhaustNozzleMat = new THREE.MeshStandardMaterial({
    color: 0x5c5754,
    metalness: 0.86,
    roughness: 0.32,
    envMap,
    envMapIntensity: 0.80,
    side: THREE.DoubleSide,
  });

  const exhaustPlugMat = new THREE.MeshStandardMaterial({
    color: 0x7a6c62,
    metalness: 0.88,
    roughness: 0.28,
    envMap,
    envMapIntensity: 0.85,
  });

  const whiteFairingMat = new THREE.MeshPhysicalMaterial({
    color: 0xf4f7fa,
    roughness: 0.36,
    metalness: 0.08,
    clearcoat: 0.38,
    clearcoatRoughness: 0.22,
    envMap,
    envMapIntensity: 0.40,
  });

  const antennaMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.42,
    metalness: 0.22,
    envMap,
    envMapIntensity: 0.45,
  });

  const darkCoreMat = new THREE.MeshBasicMaterial({ color: 0x07090d });

  // =========================================================================
  // 1. Twin Rolls-Royce Trent XWB-84 3D Turbofan Assemblies
  //    Exact measured A350.glb nacelle centers: X = ±10.14m, Y = 3.22m, Z_lip = -10.82m
  // =========================================================================
  const fanGroups = [];
  const intakeR = 1.56 * sx;
  const fanR = 1.44 * sx;

  // Shared fan blade geometry (wide-chord swept Trent XWB titanium fan blade)
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(0, 0.24 * sx);
  bladeShape.quadraticCurveTo(0.24 * sx, 0.72 * sx, 0.19 * sx, fanR);
  bladeShape.lineTo(-0.14 * sx, fanR * 0.98);
  bladeShape.quadraticCurveTo(-0.18 * sx, 0.65 * sx, -0.09 * sx, 0.24 * sx);
  bladeShape.closePath();
  const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
    depth: 0.045 * sx,
    bevelEnabled: false,
    curveSegments: 6,
  });
  bladeGeo.translate(0, 0, -0.022 * sx);

  // Machined aluminum intake leading-edge lip profile (LatheGeometry around Y, rotated to Z)
  const lipPts = [
    new THREE.Vector2(intakeR * 0.88, -0.35 * sz),
    new THREE.Vector2(intakeR * 0.90, 0.06 * sz),
    new THREE.Vector2(intakeR * 0.96, 0.22 * sz),
    new THREE.Vector2(intakeR * 1.05, 0.20 * sz),
    new THREE.Vector2(intakeR * 1.12, 0.02 * sz),
    new THREE.Vector2(intakeR * 1.14, -0.32 * sz),
  ];
  const lipGeo = new THREE.LatheGeometry(lipPts, 36);
  lipGeo.rotateX(-Math.PI / 2);

  // Conical Trent XWB spinner
  const spinPts = [
    new THREE.Vector2(0.005, 0.74 * sz),
    new THREE.Vector2(0.16 * sx, 0.52 * sz),
    new THREE.Vector2(0.32 * sx, 0.22 * sz),
    new THREE.Vector2(0.41 * sx, -0.05 * sz),
  ];
  const spinnerGeo = new THREE.LatheGeometry(spinPts, 24);
  spinnerGeo.rotateX(-Math.PI / 2);

  const barrelGeo = new THREE.CylinderGeometry(intakeR * 0.92, intakeR * 0.90, 1.35 * sz, 32, 1, true);
  barrelGeo.rotateX(Math.PI / 2);

  const backPlateGeo = new THREE.CircleGeometry(intakeR * 0.91, 28);

  const coreNozzleGeo = new THREE.CylinderGeometry(0.68 * sx, 0.94 * sx, 1.45 * sz, 28, 1, true);
  coreNozzleGeo.rotateX(Math.PI / 2);

  const plugGeo = new THREE.ConeGeometry(0.42 * sx, 1.55 * sz, 24);
  plugGeo.rotateX(Math.PI / 2);

  for (const side of [-1, 1]) {
    const engGroup = new THREE.Group();
    engGroup.name = side < 0 ? 'TrentXWB_Left' : 'TrentXWB_Right';
    engGroup.position.set(side * 10.14 * sx, 3.22 * sy, -10.80 * sz);

    // Chrome intake lip collar (faces -Z forward)
    const lipMesh = new THREE.Mesh(lipGeo, chromeLipMat);
    lipMesh.position.z = -0.04 * sz;
    lipMesh.castShadow = true;
    engGroup.add(lipMesh);

    // Dark recessed acoustic barrel
    const barrel = new THREE.Mesh(barrelGeo, acousticBarrelMat);
    barrel.position.z = 0.62 * sz;
    engGroup.add(barrel);

    // Dark compressor backing disk behind blades so light never leaks through
    const backPlate = new THREE.Mesh(backPlateGeo, darkCoreMat);
    backPlate.position.z = 1.05 * sz;
    backPlate.rotation.y = Math.PI;
    engGroup.add(backPlate);

    // 22-blade spinning titanium fan rotor + central white-spiral spinner
    const fanRotor = new THREE.Group();
    fanRotor.position.z = 0.72 * sz;
    const bladeCount = 22;
    for (let b = 0; b < bladeCount; b++) {
      const bHolder = new THREE.Group();
      bHolder.rotation.z = (b / bladeCount) * Math.PI * 2;
      const bMesh = new THREE.Mesh(bladeGeo, fanBladeMat);
      bMesh.rotation.y = 0.44; // realistic fan blade aerodynamic pitch angle
      bHolder.add(bMesh);

      // Subtle titanium leading-edge glint strip on outer blade tip
      const leTip = new THREE.Mesh(
        new THREE.BoxGeometry(0.03 * sx, fanR * 0.42, 0.03 * sx),
        bladeLeadingEdgeMat,
      );
      leTip.position.set(0.14 * sx, fanR * 0.72, -0.02 * sx);
      leTip.rotation.y = 0.44;
      bHolder.add(leTip);

      fanRotor.add(bHolder);
    }

    const spinner = new THREE.Mesh(spinnerGeo, spinnerMat);
    spinner.position.z = -0.02 * sz;
    fanRotor.add(spinner);
    engGroup.add(fanRotor);
    fanGroups.push(fanRotor);

    // Nacelle inboard aerodynamic vortex-generator strake (iconic on Trent XWB!)
    const strake = new THREE.Mesh(
      new THREE.BoxGeometry(0.32 * sx, 0.055 * sy, 1.35 * sz),
      whiteFairingMat,
    );
    strake.position.set(-side * 1.88 * sx, 0.35 * sy, 2.15 * sz);
    strake.rotation.z = side * 0.18;
    strake.castShadow = true;
    engGroup.add(strake);

    // Rear burnt-titanium core exhaust nozzle + central plug cone (Z_world ≈ -3.2m => local Z ≈ +7.5m)
    const exhaustGroup = new THREE.Group();
    exhaustGroup.position.set(side * 0.05 * sx, 0.32 * sy, 7.25 * sz);
    const nozzle = new THREE.Mesh(coreNozzleGeo, exhaustNozzleMat);
    const nozzleDark = new THREE.Mesh(new THREE.CircleGeometry(0.66 * sx, 22), darkCoreMat);
    nozzleDark.position.z = -0.25 * sz;
    const plug = new THREE.Mesh(plugGeo, exhaustPlugMat);
    plug.position.z = 0.62 * sz;
    exhaustGroup.add(nozzle, nozzleDark, plug);
    engGroup.add(exhaustGroup);

    detailGroup.add(engGroup);
  }

  // =========================================================================
  // 2. A350-900 Dorsal Satcom Wi-Fi Radome (streamlined upper-aft fairing)
  // =========================================================================
  const satcomGeo = new THREE.SphereGeometry(1, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.52);
  satcomGeo.scale(0.68 * sx, 0.46 * sy, 1.95 * sz);
  const satcom = new THREE.Mesh(satcomGeo, whiteFairingMat);
  satcom.position.set(0, 9.52 * sy, 12.2 * sz);
  satcom.castShadow = true;
  satcom.receiveShadow = true;
  detailGroup.add(satcom);

  // Subtle grey base gasket ring under Satcom radome
  const gasketGeo = new THREE.TorusGeometry(1, 0.04, 8, 24);
  gasketGeo.rotateX(Math.PI / 2);
  gasketGeo.scale(0.68 * sx, 1, 1.95 * sz);
  const gasket = new THREE.Mesh(
    gasketGeo,
    new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.7, metalness: 0.2 }),
  );
  gasket.position.set(0, 9.55 * sy, 12.2 * sz);
  detailGroup.add(gasket);

  // =========================================================================
  // 3. VHF / UHF Communications Blade Antennas & GPS Antenna Blisters
  // =========================================================================
  const makeBladeAntenna = (h, chord, sweepDeg = 28) => {
    const shape = new THREE.Shape();
    const dx = Math.tan((sweepDeg * Math.PI) / 180) * h;
    shape.moveTo(0, 0);
    shape.lineTo(chord, 0);
    shape.lineTo(chord * 0.58 + dx, h);
    shape.lineTo(dx, h);
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, { depth: 0.05 * sx, bevelEnabled: false });
    g.rotateY(-Math.PI / 2); // align chord along +Z
    g.translate(0.025 * sx, 0, -chord * 0.5);
    return new THREE.Mesh(g, antennaMat);
  };

  // Forward & mid dorsal VHF blades
  const vhfFwd = makeBladeAntenna(0.54 * sy, 0.42 * sz, 32);
  vhfFwd.position.set(0, 9.62 * sy, -13.2 * sz);
  vhfFwd.castShadow = true;
  detailGroup.add(vhfFwd);

  const vhfMid = makeBladeAntenna(0.48 * sy, 0.38 * sz, 30);
  vhfMid.position.set(0, 9.60 * sy, 3.8 * sz);
  vhfMid.castShadow = true;
  detailGroup.add(vhfMid);

  // Ventral belly VHF blade (inverted downward)
  const vhfBelly = makeBladeAntenna(0.46 * sy, 0.36 * sz, 28);
  vhfBelly.scale.y = -1;
  vhfBelly.position.set(0, 3.85 * sy, 6.5 * sz);
  detailGroup.add(vhfBelly);

  // Dual forward GPS teardrop blisters
  const gpsGeo = new THREE.SphereGeometry(0.14 * sx, 12, 8);
  gpsGeo.scale(1, 0.45, 1.8);
  for (const zGps of [-18.5, -16.8]) {
    const gps = new THREE.Mesh(gpsGeo, whiteFairingMat);
    gps.position.set(0, 9.58 * sy, zGps * sz);
    detailGroup.add(gps);
  }

  // =========================================================================
  // 4. Tailcone Brushed-Titanium APU Exhaust Pipe
  // =========================================================================
  const apuPipe = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24 * sx, 0.31 * sx, 0.72 * sz, 20, 1, true),
    exhaustNozzleMat,
  );
  apuPipe.rotation.x = Math.PI / 2;
  apuPipe.position.set(0, 7.92 * sy, 31.32 * sz);
  detailGroup.add(apuPipe);

  const apuCore = new THREE.Mesh(new THREE.CircleGeometry(0.23 * sx, 16), darkCoreMat);
  apuCore.position.set(0, 7.92 * sy, 31.52 * sz);
  detailGroup.add(apuCore);

  root.add(detailGroup);
  return { detailGroup, fanGroups };
}

/** Animates the spinning Rolls-Royce Trent XWB fan rotors proportional to live engine N1 RPM. */
export function updateA350PrecisionDetails(detailRig, dt, n1Pct = 22) {
  if (!detailRig?.fanGroups?.length) return;
  // Idle 22% N1 -> ~10 rad/s visible blades; Takeoff 98% N1 -> ~52 rad/s
  const omega = 4.5 + Math.max(0, (n1Pct - 15) / 85) * 48.0;
  const dAngle = omega * dt;
  for (let i = 0; i < detailRig.fanGroups.length; i++) {
    detailRig.fanGroups[i].rotation.z += i === 0 ? dAngle : -dAngle;
  }
}
