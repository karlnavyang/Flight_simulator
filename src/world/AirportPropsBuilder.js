import * as THREE from 'three';
import { DEG2RAD } from './geo.js';
import { chainOnBeforeCompile, applyAerialPerspective } from '../rendering/AerialPerspective.js';

/**
 * Builds a true 3D organic curved grass-blade clump BufferGeometry (9 arched tapered blades
 * radiating naturally at varied angles/heights — zero cross-card "*" star artifacts from above!).
 * Encodes tip factor [0..1] in uv.y for vertex wind sway & backlit golden rim translucency.
 */
function createOrganicGrassClumpGeometry() {
  const positions = [];
  const normals = [];
  const uvs = [];
  const colors = [];
  const indices = [];

  let seed = 4217;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const bladeCount = 9;
  const rootCol = new THREE.Color('#6a6c43');
  const midCol = new THREE.Color('#959256');
  const tipCol = new THREE.Color('#cdc37e');

  for (let b = 0; b < bladeCount; b++) {
    const az = (b / bladeCount) * Math.PI * 2 + (rand() - 0.5) * 0.55;
    const radOff = 0.06 + rand() * 0.34;
    const bx = Math.cos(az) * radOff;
    const bz = Math.sin(az) * radOff;
    const dirX = Math.cos(az);
    const dirZ = Math.sin(az);
    const perpX = -dirZ;
    const perpZ = dirX;

    const h = 0.34 + rand() * 0.34;
    const lean = 0.14 + rand() * 0.32;
    const halfW0 = 0.055 + rand() * 0.03;
    const halfW1 = halfW0 * 0.52;

    const baseIdx = positions.length / 3;

    // Bottom left & right (y = 0)
    positions.push(bx - perpX * halfW0, 0.0, bz - perpZ * halfW0);
    positions.push(bx + perpX * halfW0, 0.0, bz + perpZ * halfW0);
    // Mid left & right (y = 0.55*h, curving outward)
    const mx = bx + dirX * (lean * 0.38);
    const mz = bz + dirZ * (lean * 0.38);
    positions.push(mx - perpX * halfW1, h * 0.56, mz - perpZ * halfW1);
    positions.push(mx + perpX * halfW1, h * 0.56, mz + perpZ * halfW1);
    // Tapered arched tip
    const tx = bx + dirX * lean;
    const tz = bz + dirZ * lean;
    positions.push(tx, h, tz);

    // Soft upward-biased normals so turf blends smoothly with satellite ground lighting
    for (let k = 0; k < 5; k++) {
      normals.push(dirX * 0.18, 0.98, dirZ * 0.18);
    }
    uvs.push(0, 0, 1, 0, 0, 0.58, 1, 0.58, 0.5, 1.0);

    colors.push(
      rootCol.r, rootCol.g, rootCol.b,
      rootCol.r, rootCol.g, rootCol.b,
      midCol.r, midCol.g, midCol.b,
      midCol.r, midCol.g, midCol.b,
      tipCol.r, tipCol.g, tipCol.b,
    );

    indices.push(
      baseIdx, baseIdx + 1, baseIdx + 3,
      baseIdx, baseIdx + 3, baseIdx + 2,
      baseIdx + 2, baseIdx + 3, baseIdx + 4,
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

/**
 * Generates crisp ICAO airport signage CanvasTexture (either distance-remaining black/white
 * or mandatory red/white runway holding-position sign).
 */
function createSignTexture(text, variant = 'distance') {
  const c = document.createElement('canvas');
  c.width = variant === 'distance' ? 128 : 256;
  c.height = 128;
  const ctx = c.getContext('2d');

  if (variant === 'distance') {
    ctx.fillStyle = '#14171c';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, c.width - 6, c.height - 6);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 84px "Arial Narrow", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, c.width / 2, c.height / 2 + 4);
  } else {
    // ICAO mandatory instruction sign (red background + white border + crisp white label)
    ctx.fillStyle = '#b91c1c';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 8;
    ctx.strokeRect(6, 6, c.width - 12, c.height - 12);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 58px "Arial Narrow", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, c.width / 2, c.height / 2 + 3);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Generates red-and-white striped fabric texture for the 3D animated windsock.
 */
function createWindsockTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d');
  const stripes = 5;
  const sw = c.width / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#f97316' : '#f8fafc';
    ctx.fillRect(i * sw, 0, sw + 1, c.height);
  }
  // Subtle fabric seam lines
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  for (let i = 1; i < stripes; i++) {
    ctx.fillRect(i * sw - 1, 0, 2, c.height);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds GPU-instanced near-runway 3D airport props:
 *  - ICAO yellow frangible runway edge light housings & base plates
 *  - Illuminated ICAO runway distance-remaining markers & red/white holding-position signs
 *  - Animated wind-responsive 3D windsock on striped mast with obstruction light
 *  - Sparse backlit 3D runway-shoulder grass clumps with gentle wind sway & sun translucency
 */
export function buildNearRunwayProps({
  parentGroup,
  rwy,
  rwyY,
  isPrimary,
  terminalSide = 1,
  qualityId = 'high',
  aerialUniforms = null,
}) {
  const propsGroup = new THREE.Group();
  propsGroup.name = `NearRunwayProps_${rwy.leIdent}`;
  propsGroup.position.set(rwy.centerX, rwyY, rwy.centerZ);
  propsGroup.rotation.y = -rwy.headingDeg * DEG2RAD;

  const halfL = rwy.lengthM / 2;
  const halfW = rwy.widthM / 2 + 2.5;
  const dummy = new THREE.Object3D();

  const nightSignMats = [];
  let windsockRig = null;
  let grassUniforms = null;

  // -------------------------------------------------------------------------
  // 1. 3D ICAO Runway Edge Light Housings & Base Plates (2 InstancedMeshes)
  // -------------------------------------------------------------------------
  const edgeStep = rwy.lengthM < 1200 ? 50 : 75;
  const countPerSide = Math.floor(rwy.lengthM / edgeStep) + 1;
  const totalFixtures = countPerSide * 2;

  const baseGeo = new THREE.CylinderGeometry(0.42, 0.50, 0.08, 8);
  const stalkGeo = new THREE.CylinderGeometry(0.18, 0.28, 0.56, 8);
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.78, metalness: 0.35 });
  const stalkMat = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.45, metalness: 0.25 });

  const baseInst = new THREE.InstancedMesh(baseGeo, baseMat, totalFixtures);
  const stalkInst = new THREE.InstancedMesh(stalkGeo, stalkMat, totalFixtures);
  baseInst.receiveShadow = true;
  stalkInst.castShadow = isPrimary && qualityId !== 'low';

  let idx = 0;
  for (let i = 0; i < countPerSide; i++) {
    const z = -halfL + i * edgeStep;
    for (const sx of [-halfW, halfW]) {
      dummy.position.set(sx, 0.04, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      baseInst.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(sx, 0.34, z);
      dummy.updateMatrix();
      stalkInst.setMatrixAt(idx, dummy.matrix);
      idx++;
    }
  }
  baseInst.instanceMatrix.needsUpdate = true;
  stalkInst.instanceMatrix.needsUpdate = true;
  propsGroup.add(baseInst, stalkInst);

  // Only add heavy close-up signage, windsock, and grass clumps on primary runway (and light signage on secondary)
  const signSide = -terminalSide; // Place distance markers cleanly on the side opposite taxiways/terminals

  // -------------------------------------------------------------------------
  // 2. ICAO Runway Distance-Remaining Signs & Mandatory Holding Signs
  // -------------------------------------------------------------------------
  if (isPrimary) {
    const postMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.5, metalness: 0.55 });
    const housingMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.65, metalness: 0.3 });
    const postGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.72, 6);

    const addSignBox = (x, z, rotY, w, h, d, label, variant) => {
      const tex = createSignTexture(label, variant);
      const faceMat = new THREE.MeshStandardMaterial({
        map: tex,
        emissive: new THREE.Color(variant === 'distance' ? 0xeef6ff : 0xff6b5c),
        emissiveMap: tex,
        emissiveIntensity: 0.14,
        roughness: 0.52,
        metalness: 0.08,
      });
      nightSignMats.push(faceMat);

      const signGrp = new THREE.Group();
      signGrp.position.set(x, 0, z);
      signGrp.rotation.y = rotY;

      const boxGeo = new THREE.BoxGeometry(w, h, d);
      const mats = [housingMat, housingMat, housingMat, housingMat, faceMat, faceMat];
      const panel = new THREE.Mesh(boxGeo, mats);
      panel.position.y = 0.62 + h * 0.5;
      panel.castShadow = true;
      panel.receiveShadow = true;
      signGrp.add(panel);

      for (const px of [-w * 0.34, w * 0.34]) {
        const leg = new THREE.Mesh(postGeo, postMat);
        leg.position.set(px, 0.36, 0);
        signGrp.add(leg);
      }
      propsGroup.add(signGrp);
    };

    // Distance-remaining markers every 305m (~1,000 ft) along runway
    const segStep = 305;
    const numMarkers = Math.min(11, Math.max(2, Math.floor(rwy.lengthM / segStep) - 1));
    for (let m = 1; m <= numMarkers; m++) {
      const distFromLE = m * segStep;
      const remainKft = Math.max(1, Math.round((rwy.lengthM - distFromLE) / segStep));
      const z = halfL - distFromLE;
      if (Math.abs(z) > halfL - 120) continue;
      const x = signSide * (halfW + 11.5);
      // Angled slightly toward runway centerline so pilot reads numerals cleanly during rollout
      const faceAngle = signSide > 0 ? -Math.PI * 0.42 : Math.PI * 0.42;
      addSignBox(x, z, faceAngle, 1.55, 1.35, 0.28, String(remainKft), 'distance');
    }

    // Mandatory Red/White Runway Holding-Position Signs near LE takeoff threshold & mid-exit
    const holdLabel = `${rwy.leIdent}-${rwy.heIdent}`;
    const holdX = terminalSide * (halfW + 14.0);
    const holdAngle = terminalSide > 0 ? -Math.PI * 0.25 : Math.PI * 0.25;
    addSignBox(holdX, halfL - 95, holdAngle, 3.2, 1.15, 0.30, holdLabel, 'holding');
    if (rwy.lengthM >= 1800) {
      addSignBox(holdX, halfL - 520, holdAngle, 3.2, 1.15, 0.30, `A2  ${rwy.leIdent}`, 'holding');
      addSignBox(holdX, -halfL + 160, -holdAngle, 3.2, 1.15, 0.30, `${rwy.heIdent}-${rwy.leIdent}`, 'holding');
    }

    // -----------------------------------------------------------------------
    // 3. Animated 3D ICAO Windsock near Takeoff Threshold
    // -----------------------------------------------------------------------
    const wsGroup = new THREE.Group();
    const wsX = signSide * (halfW + 32);
    const wsZ = halfL - 185;
    wsGroup.position.set(wsX, -0.05, wsZ);

    // Concrete footing pad
    const pad = new THREE.Mesh(
      new THREE.CylinderGeometry(1.15, 1.35, 0.26, 12),
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.9 }),
    );
    pad.position.y = 0.13;
    pad.receiveShadow = true;
    wsGroup.add(pad);

    // Striped red/white tubular mast (7.6m tall)
    const mastH = 7.6;
    const mastTex = createWindsockTexture();
    mastTex.repeat.set(1, 1);
    const mast = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.14, mastH, 10),
      new THREE.MeshStandardMaterial({ map: mastTex, roughness: 0.45, metalness: 0.35 }),
    );
    mast.position.y = mastH * 0.5;
    mast.castShadow = true;
    wsGroup.add(mast);

    // Red HDR obstruction light atop mast
    const obsLamp = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 8, 8),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.25, 0.28), toneMapped: false }),
    );
    obsLamp.position.y = mastH + 0.22;
    wsGroup.add(obsLamp);

    // Rotating swivel collar + 5-segment tapered fabric windsock cone
    const swivel = new THREE.Group();
    swivel.position.set(0, mastH - 0.35, 0);
    wsGroup.add(swivel);

    // Wire stand-off arm
    const arm = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.03, 0.75, 6),
      postMat,
    );
    arm.rotation.x = Math.PI / 2;
    arm.position.z = 0.38;
    swivel.add(arm);

    const sockMat = new THREE.MeshStandardMaterial({
      roughness: 0.78,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const segColors = [0xf97316, 0xf8fafc, 0xf97316, 0xf8fafc, 0xf97316];
    const segments = [];
    let parentPivot = swivel;
    const segLen = 0.72;
    for (let s = 0; s < 5; s++) {
      const r0 = THREE.MathUtils.lerp(0.46, 0.16, s / 5);
      const r1 = THREE.MathUtils.lerp(0.46, 0.16, (s + 1) / 5);
      const pivot = new THREE.Group();
      pivot.position.set(0, 0, s === 0 ? 0.75 : segLen);
      const segGeo = new THREE.CylinderGeometry(r1, r0, segLen * 1.04, 12, 1, true);
      segGeo.rotateX(Math.PI / 2);
      segGeo.translate(0, 0, segLen * 0.5);
      const segMat = sockMat.clone();
      segMat.color.setHex(segColors[s]);
      const segMesh = new THREE.Mesh(segGeo, segMat);
      segMesh.castShadow = true;
      pivot.add(segMesh);
      parentPivot.add(pivot);
      segments.push(pivot);
      parentPivot = pivot;
    }

    propsGroup.add(wsGroup);
    windsockRig = {
      swivel,
      segments,
      runwayHeadingDeg: rwy.headingDeg,
      phase: Math.random() * 6.28,
    };

    // -----------------------------------------------------------------------
    // 4. Sparse Backlit 3D Runway-Shoulder Grass Clumps (True 3D Blades, Single InstancedMesh)
    // -----------------------------------------------------------------------
    const grassCount = qualityId === 'low' ? 0 : qualityId === 'medium' ? 520 : 1050;
    if (grassCount > 0) {
      const tuftGeo = createOrganicGrassClumpGeometry();
      grassUniforms = {
        uTime: { value: 0 },
        uWindStrength: { value: 0.25 },
        uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.5).normalize() },
        uSunColor: { value: new THREE.Color('#ffdfb0') },
        uBacklitStrength: { value: 0.75 },
      };

      const grassMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
        roughness: 0.84,
        metalness: 0.0,
      });

      // Inject gentle vertex wind sway + Low-Sun backlit subsurface translucency
      chainOnBeforeCompile(grassMat, 'runway_grass_backlit_v1', (shader) => {
        shader.uniforms.uGrassTime = grassUniforms.uTime;
        shader.uniforms.uGrassWind = grassUniforms.uWindStrength;
        shader.uniforms.uGrassSunDir = grassUniforms.uSunDir;
        shader.uniforms.uGrassSunColor = grassUniforms.uSunColor;
        shader.uniforms.uGrassBacklit = grassUniforms.uBacklitStrength;

        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
uniform float uGrassTime;
uniform float uGrassWind;
varying vec3 vGrassWorldPos;
varying float vGrassTip;`,
          )
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
vGrassTip = clamp(transformed.y / 0.68, 0.0, 1.0);
vec4 gInstWp = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  gInstWp = instanceMatrix * gInstWp;
#endif
vec4 gWp = modelMatrix * gInstWp;
float swayPhase = gWp.x * 0.23 + gWp.z * 0.19 + uGrassTime * (1.8 + uGrassWind * 1.6);
float swayAmp = (0.04 + 0.14 * uGrassWind) * vGrassTip * vGrassTip;
transformed.x += sin(swayPhase) * swayAmp;
transformed.z += cos(swayPhase * 0.83) * swayAmp * 0.75;
vGrassWorldPos = gWp.xyz;`,
          );

        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
uniform vec3 uGrassSunDir;
uniform vec3 uGrassSunColor;
uniform float uGrassBacklit;
varying vec3 vGrassWorldPos;
varying float vGrassTip;`,
          )
          .replace(
            '#include <fog_fragment>',
            `{
  vec3 gView = normalize(cameraPosition - vGrassWorldPos);
  vec3 gSun = normalize(uGrassSunDir);
  float gSunUp = smoothstep(-0.02, 0.06, gSun.y);
  // Signature backlit rim translucency when looking across runway shoulder toward low sun
  float gBacklit = pow(max(dot(gView, -gSun), 0.0), 2.6) * 0.65 + pow(max(dot(gView, -gSun), 0.0), 9.0) * 0.55;
  float gTipMask = smoothstep(0.14, 0.95, vGrassTip);
  vec3 gTransColor = mix(vec3(0.68, 0.70, 0.34), uGrassSunColor, 0.65);
  // Subtle organic wrap-ambient prevents grass blades from reading as dark spots on sunlit turf
  gl_FragColor.rgb += diffuseColor.rgb * 0.14 * (0.4 + 0.6 * gTipMask);
  gl_FragColor.rgb += gTransColor * gBacklit * gTipMask * gSunUp * uGrassBacklit;
}
#include <fog_fragment>`,
          );
      });

      if (aerialUniforms) {
        applyAerialPerspective(grassMat, aerialUniforms);
      }

      const grassInst = new THREE.InstancedMesh(tuftGeo, grassMat, grassCount);
      grassInst.receiveShadow = true;
      grassInst.castShadow = false; // Crisp, zero shadow-acne & blazing fast!

      // Deterministic scatter in natural shoulder clusters (concentrated near LE takeoff & HE touchdown ends)
      let seed = 9187;
      const rand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };

      const color = new THREE.Color();
      const shoulderEdge = rwy.widthM * 0.5 + 9.2;
      // Avoid blocking connector taxiways on terminalSide
      const connZFracs = rwy.lengthM < 1200 ? [-0.36, 0.36] : [-0.45, -0.15, 0.15, 0.45];

      let placed = 0;
      let attempts = 0;
      while (placed < grassCount && attempts < grassCount * 4) {
        attempts++;
        const side = rand() < 0.56 ? signSide : terminalSide;
        // 55% concentrated near takeoff/landing ends where pilot & camera linger; 45% along full runway length
        let z;
        const zoneRoll = rand();
        if (zoneRoll < 0.44) {
          z = halfL - 25 - rand() * Math.min(720, rwy.lengthM * 0.38);
        } else if (zoneRoll < 0.62) {
          z = -halfL + 25 + rand() * Math.min(620, rwy.lengthM * 0.32);
        } else {
          z = (rand() - 0.5) * (rwy.lengthM - 50);
        }

        // Skip taxiway connector corridors on terminal side
        if (side === terminalSide) {
          let blocked = false;
          for (const f of connZFracs) {
            if (Math.abs(z - rwy.lengthM * f) < 30) {
              blocked = true;
              break;
            }
          }
          if (blocked) continue;
        }

        // Hug the immediate gravel/turf shoulder verge in natural soft clusters
        const edgeBias = Math.pow(rand(), 1.8);
        const x = side * (shoulderEdge + 0.6 + edgeBias * 20.0);
        const sXZ = 0.78 + rand() * 1.15;
        const sY = 0.62 + rand() * 0.92;

        dummy.position.set(x, -0.14, z);
        dummy.rotation.set(0, rand() * Math.PI * 2, 0);
        dummy.scale.set(sXZ, sY, sXZ);
        dummy.updateMatrix();
        grassInst.setMatrixAt(placed, dummy.matrix);

        // Warm sunlit sage/straw variation blended cleanly with North China airfield grass
        const tone = 0.92 + rand() * 0.24;
        const dry = rand();
        color.setRGB(
          tone * (0.95 + dry * 0.14),
          tone * (0.98 + dry * 0.04),
          tone * (0.80 - dry * 0.08),
        );
        grassInst.setColorAt(placed, color);
        placed++;
      }

      grassInst.count = placed;
      grassInst.instanceMatrix.needsUpdate = true;
      if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;
      propsGroup.add(grassInst);
    }
  }

  parentGroup.add(propsGroup);
  return {
    group: propsGroup,
    nightSignMats,
    windsockRig,
    grassUniforms,
  };
}

/**
 * Animates the 3D windsock (turning smoothly into live wind & flexing/rippling with wind speed),
 * updates backlit grass wind & sun uniforms, and toggles internal sign glow at dusk/night.
 */
export function updateNearRunwayProps(propEntries, dt, wind, elapsed, isNightOrDusk, atmosphere = null) {
  if (!propEntries || propEntries.length === 0) return;

  const windSpeed = wind?.speedMs ?? 3.5;
  const windFromDeg = wind?.fromDeg ?? 285;
  const normWind = THREE.MathUtils.clamp((windSpeed - 1.0) / 14.0, 0.0, 1.0);
  const signEmissive = isNightOrDusk ? 0.92 : 0.12;

  for (const entry of propEntries) {
    for (const mat of entry.nightSignMats) {
      mat.emissiveIntensity = signEmissive;
    }

    if (entry.windsockRig) {
      const ws = entry.windsockRig;
      // Windsock points DOWNWIND (windFromDeg + 180) relative to runway local rotation (-runwayHeadingDeg)
      const downwindWorldRad = -((windFromDeg + 180) % 360) * DEG2RAD;
      const rwyRotRad = -ws.runwayHeadingDeg * DEG2RAD;
      const targetLocalY = downwindWorldRad - rwyRotRad + Math.sin(elapsed * 1.4 + ws.phase) * 0.06;
      ws.swivel.rotation.y = targetLocalY;

      // Droop downward in calm air (~58° droop), extend horizontally in strong wind (~4° droop) + flutter
      const baseDroop = THREE.MathUtils.lerp(0.24, 0.02, normWind);
      const flutterAmp = 0.03 + 0.09 * normWind;
      const flutterFreq = 3.5 + normWind * 7.5;
      for (let i = 0; i < ws.segments.length; i++) {
        const seg = ws.segments[i];
        const wave = Math.sin(elapsed * flutterFreq - i * 0.85 + ws.phase) * flutterAmp;
        seg.rotation.x = baseDroop * (1.0 + i * 0.18) + wave * 0.45;
        seg.rotation.y = Math.cos(elapsed * (flutterFreq * 0.72) - i * 0.7 + ws.phase) * flutterAmp;
      }
    }

    if (entry.grassUniforms) {
      entry.grassUniforms.uTime.value = elapsed;
      entry.grassUniforms.uWindStrength.value = THREE.MathUtils.clamp(windSpeed / 12.0, 0.12, 1.5);
      if (atmosphere) {
        if (atmosphere.sunVec) {
          entry.grassUniforms.uSunDir.value.copy(atmosphere.sunVec).normalize();
        }
        if (atmosphere.sunColor) {
          entry.grassUniforms.uSunColor.value.copy(atmosphere.sunColor);
        }
        const tod = atmosphere.timeOfDay || 'day';
        const isDim = atmosphere.weather === 'rain' || atmosphere.weather === 'overcast' || atmosphere.weather === 'snow';
        entry.grassUniforms.uBacklitStrength.value =
          tod === 'night'
            ? 0.0
            : tod === 'dusk'
              ? (isDim ? 0.28 : 1.15)
              : tod === 'dawn'
                ? (isDim ? 0.26 : 0.95)
                : (isDim ? 0.18 : 0.58);
      }
    }
  }
}
