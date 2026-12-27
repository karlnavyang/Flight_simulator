import * as THREE from 'three/webgpu';

let _sharedTextures = null;
const _evtolMaskCache = new WeakMap();

/**
 * Lazily creates 3 lightweight shared 256x256 procedural cockpit interior CanvasTextures ONCE.
 * Zero custom TSL shaders, zero WGSL recompiles, works identically on WebGPU and WebGL2.
 */
function getSharedCockpitTextures() {
  if (_sharedTextures) return _sharedTextures;

  const makeTex = (drawFn) => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    drawFn(ctx, 256, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  };

  // Helper to paint ergonomic pilot seat + headrest silhouettes (left Captain & right First Officer)
  const drawSeatsAndCockpit = (ctx, w, h, { seatBody, seatHi, headrest, dashCol, ceilCol }) => {
    // Upper overhead console brow shadow
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0.0, ceilCol[0]);
    bg.addColorStop(0.28, ceilCol[1]);
    bg.addColorStop(0.76, ceilCol[2]);
    bg.addColorStop(1.0, dashCol);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle center cockpit door & bulkhead depth shading
    const doorGrad = ctx.createLinearGradient(w * 0.38, 0, w * 0.62, 0);
    doorGrad.addColorStop(0, 'rgba(0,0,0,0)');
    doorGrad.addColorStop(0.5, 'rgba(10,14,22,0.34)');
    doorGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = doorGrad;
    ctx.fillRect(w * 0.36, h * 0.16, w * 0.28, h * 0.66);

    // Overhead panel strip at top center
    ctx.fillStyle = 'rgba(18, 24, 34, 0.55)';
    ctx.beginPath();
    ctx.roundRect(w * 0.26, 0, w * 0.48, h * 0.18, [0, 0, 14, 14]);
    ctx.fill();

    // Dual contoured pilot seats (left Captain at 0.28w, right FO at 0.72w)
    for (const cx of [w * 0.28, w * 0.72]) {
      // Backrest silhouette
      const sg = ctx.createLinearGradient(cx - 26, 0, cx + 26, 0);
      sg.addColorStop(0.0, seatBody);
      sg.addColorStop(0.5, seatHi);
      sg.addColorStop(1.0, seatBody);
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.roundRect(cx - 27, h * 0.46, 54, h * 0.44, [16, 16, 4, 4]);
      ctx.fill();

      // Ergonomic headrest
      ctx.fillStyle = headrest;
      ctx.beginPath();
      ctx.roundRect(cx - 17, h * 0.28, 34, h * 0.21, [11, 11, 8, 8]);
      ctx.fill();

      // Soft top rim catchlight on headrest
      ctx.strokeStyle = 'rgba(255, 245, 225, 0.26)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(cx - 15, h * 0.29, 30, h * 0.18, [9, 9, 6, 6]);
      ctx.stroke();
    }

    // Curved anti-glare dashboard coaming along lower window sill
    const dg = ctx.createLinearGradient(0, h * 0.74, 0, h);
    dg.addColorStop(0, 'rgba(18, 22, 30, 0.0)');
    dg.addColorStop(0.28, dashCol);
    dg.addColorStop(1, '#090d14');
    ctx.fillStyle = dg;
    ctx.fillRect(0, h * 0.74, w, h * 0.26);
  };

  // 1. Base Albedo Map (Daytime shaded smoked-glass translucent depth — seats & interior readable, never black!)
  const baseMap = makeTex((ctx, w, h) => {
    drawSeatsAndCockpit(ctx, w, h, {
      ceilCol: ['#324456', '#566c80', '#3d4f61'],
      seatBody: '#1e2733',
      seatHi: '#4f4a45',
      headrest: '#2c333f',
      dashCol: '#121821',
    });
  });

  // 2. Lit Emissive Map (Cockpit Light ON: warm tungsten overhead dome glow + backlit instruments)
  const litEmissiveMap = makeTex((ctx, w, h) => {
    // Rich warm dome light falloff from top-center ceiling
    const dome = ctx.createRadialGradient(w * 0.5, h * 0.16, 8, w * 0.5, h * 0.34, w * 0.62);
    dome.addColorStop(0.0, '#ffe3b3');
    dome.addColorStop(0.32, '#e6ae65');
    dome.addColorStop(0.72, '#80572c');
    dome.addColorStop(1.0, '#2a1b0e');
    ctx.fillStyle = dome;
    ctx.fillRect(0, 0, w, h);

    // Paint seats & glare shield as warm-lit foreground silhouettes
    drawSeatsAndCockpit(ctx, w, h, {
      ceilCol: ['rgba(255, 222, 168, 0.52)', 'rgba(235, 178, 108, 0.42)', 'rgba(118, 78, 40, 0.38)'],
      seatBody: 'rgba(34, 26, 20, 0.86)',
      seatHi: 'rgba(126, 98, 70, 0.86)',
      headrest: 'rgba(54, 42, 32, 0.88)',
      dashCol: 'rgba(20, 18, 18, 0.92)',
    });

    // Twin subtle warm dome lamp highlights in overhead brow
    for (const lx of [w * 0.36, w * 0.64]) {
      const lg = ctx.createRadialGradient(lx, h * 0.09, 1, lx, h * 0.09, 18);
      lg.addColorStop(0, 'rgba(255, 246, 220, 0.95)');
      lg.addColorStop(0.45, 'rgba(255, 205, 130, 0.48)');
      lg.addColorStop(1, 'rgba(255, 180, 90, 0)');
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.arc(lx, h * 0.09, 18, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle avionics PFD/ND + MCP amber accent glow along lower dashboard edge
    ctx.fillStyle = 'rgba(255, 176, 72, 0.55)';
    ctx.fillRect(w * 0.36, h * 0.80, w * 0.28, 5);
    ctx.fillStyle = 'rgba(72, 196, 235, 0.45)';
    ctx.fillRect(w * 0.14, h * 0.86, w * 0.16, 12);
    ctx.fillRect(w * 0.70, h * 0.86, w * 0.16, 12);
  });

  // 3. Dim Emissive Map (Cockpit Light OFF: dark cabin + realistic cool-cyan PFD/ND & amber MCP pinpoint glow)
  const dimEmissiveMap = makeTex((ctx, w, h) => {
    ctx.fillStyle = '#070c14';
    ctx.fillRect(0, 0, w, h);

    // Soft cool ambient bounce rising from glass-cockpit PFD/ND screens onto seat edges
    const bounce = ctx.createRadialGradient(w * 0.5, h * 0.92, 10, w * 0.5, h * 0.82, w * 0.52);
    bounce.addColorStop(0.0, 'rgba(54, 152, 208, 0.48)');
    bounce.addColorStop(0.55, 'rgba(22, 68, 105, 0.20)');
    bounce.addColorStop(1.0, 'rgba(6, 12, 22, 0.0)');
    ctx.fillStyle = bounce;
    ctx.fillRect(0, 0, w, h);

    // Subtle seat headrest edge rim so interior silhouette stays discernible
    for (const cx of [w * 0.28, w * 0.72]) {
      ctx.fillStyle = 'rgba(10, 14, 22, 0.78)';
      ctx.beginPath();
      ctx.roundRect(cx - 17, h * 0.28, 34, h * 0.21, [11, 11, 8, 8]);
      ctx.fill();
    }

    // Glowing cyan PFD / ND displays + amber MCP digits + tiny overhead annunciator dots
    ctx.fillStyle = '#52d4ff';
    ctx.fillRect(w * 0.13, h * 0.83, w * 0.17, 13);
    ctx.fillRect(w * 0.34, h * 0.84, w * 0.12, 11);
    ctx.fillRect(w * 0.54, h * 0.84, w * 0.12, 11);
    ctx.fillRect(w * 0.70, h * 0.83, w * 0.17, 13);

    ctx.fillStyle = '#ffae42';
    ctx.fillRect(w * 0.37, h * 0.76, w * 0.26, 4);
    for (let i = 0; i < 6; i++) {
      ctx.fillRect(w * (0.33 + i * 0.065), h * 0.06, 4, 3);
    }
  });

  _sharedTextures = { baseMap, litEmissiveMap, dimEmissiveMap };
  return _sharedTextures;
}

/**
 * Generates clean [0..1, 0..1] planar cockpit UVs on dedicated `Glass` meshes in aircraft wrapper space
 * so every Blender HQ airliner (B787, B747, B737, A320, A350, A380) maps the cockpit interior cleanly.
 */
export function assignCockpitGlassUVs(glassMeshes, wrapper) {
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
  if (box.isEmpty()) return;

  const minX = box.min.x;
  const spanX = Math.max(0.4, box.max.x - box.min.x);
  const minY = box.min.y;
  const spanY = Math.max(0.25, box.max.y - box.min.y);

  for (const mesh of glassMeshes) {
    const pos = mesh.geometry?.attributes?.position;
    if (!pos) continue;
    relMat.copy(invWrapper).multiply(mesh.matrixWorld);
    const uvs = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(relMat);
      const u = Math.max(0.01, Math.min(0.99, (v.x - minX) / spanX));
      const w = Math.max(0.01, Math.min(0.99, (v.y - minY) / spanY));
      uvs[i * 2] = u;
      uvs[i * 2 + 1] = w;
    }
    mesh.geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  }
}

/**
 * Creates a lightweight standard THREE.MeshPhysicalMaterial (ZERO custom TSL shaders!)
 * providing dual-effect translucent cockpit interior + glossy Fresnel sky reflection + ON/OFF lighting.
 */
export function createCockpitGlassMaterial({
  envMap = null,
  side = THREE.FrontSide,
} = {}) {
  const { baseMap, litEmissiveMap } = getSharedCockpitTextures();

  const mat = new THREE.MeshPhysicalMaterial({
    name: 'CockpitGlass_Translucent',
    color: new THREE.Color('#4e687e'),
    map: baseMap,
    emissive: new THREE.Color('#ffd296'),
    emissiveMap: litEmissiveMap,
    emissiveIntensity: 0.45,
    roughness: 0.045,
    metalness: 0.06,
    ior: 1.54,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    envMap: envMap || null,
    envMapIntensity: 2.1,
    side,
  });

  mat.shadowSide = THREE.BackSide;
  mat.userData.isCockpitGlass = true;
  mat.userData.cockpitGlassState = {
    currentDome: 1.0,
    usingLitMap: true,
    isEvtol: false,
  };
  return mat;
}

/**
 * Builds a tiny cached emissive mask CanvasTexture for single-mesh EVTOL.glb isolating only
 * the dark-slate canopy pixels so painted hull & blue frame stripes remain crisp.
 */
function buildEvtolCanopyMasks(baseMap) {
  if (!baseMap?.image) return null;
  if (_evtolMaskCache.has(baseMap)) return _evtolMaskCache.get(baseMap);

  const img = baseMap.image;
  const w = Math.min(img.width || img.naturalWidth || 256, 512);
  const h = Math.min(img.height || img.naturalHeight || 256, 512);
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = w;
  srcCanvas.height = h;
  const sCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  sCtx.drawImage(img, 0, 0, w, h);

  let srcData;
  try {
    srcData = sCtx.getImageData(0, 0, w, h).data;
  } catch (_) {
    return null;
  }

  const flipY = baseMap.flipY !== false;
  const makeMaskTex = (rVal, gVal, bVal) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    const out = ctx.createImageData(w, h);
    const dst = out.data;

    for (let py = 0; py < h; py++) {
      const v = flipY ? 1.0 - py / h : py / h;
      if (v <= 0.45 || v >= 0.96) continue;
      for (let px = 0; px < w; px++) {
        const u = px / w;
        if (u <= 0.55 || u >= 0.86) continue;
        const idx = (py * w + px) * 4;
        const r = srcData[idx] / 255;
        const g = srcData[idx + 1] / 255;
        const b = srcData[idx + 2] / 255;
        // Dark slate canopy pixels only (excludes white body & bright royal-blue frame stripes)
        if (r < 0.32 && g < 0.38 && b < 0.46 && (b - r) < 0.22) {
          // Soft vertical gradient inside canopy (warmer top dome -> subtle bottom glare shield)
          const grad = 0.55 + 0.45 * Math.min(1, Math.max(0, (v - 0.48) / 0.42));
          dst[idx] = Math.round(rVal * grad);
          dst[idx + 1] = Math.round(gVal * grad);
          dst[idx + 2] = Math.round(bVal * grad);
          dst[idx + 3] = 255;
        }
      }
    }
    ctx.putImageData(out, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.flipY = baseMap.flipY;
    tex.needsUpdate = true;
    return tex;
  };

  const entry = {
    litMap: makeMaskTex(255, 206, 134),
    dimMap: makeMaskTex(72, 178, 224),
  };
  _evtolMaskCache.set(baseMap, entry);
  return entry;
}

/**
 * Lightweight standard MeshPhysicalMaterial for EVTOL.glb (ZERO custom TSL shaders!).
 */
export function createEvtolCanopyMaterial({
  baseMap,
  envMap = null,
  side = THREE.DoubleSide,
} = {}) {
  const masks = buildEvtolCanopyMasks(baseMap);
  const { litEmissiveMap } = getSharedCockpitTextures();

  const mat = new THREE.MeshPhysicalMaterial({
    name: 'EVTOL_CanopyGlass',
    color: new THREE.Color('#ffffff'),
    map: baseMap || null,
    emissive: new THREE.Color('#ffd08a'),
    emissiveMap: masks ? masks.litMap : litEmissiveMap,
    emissiveIntensity: 0.42,
    roughness: 0.26,
    metalness: 0.08,
    ior: 1.52,
    clearcoat: 0.72,
    clearcoatRoughness: 0.12,
    envMap: envMap || null,
    envMapIntensity: 0.92,
    side,
  });

  mat.shadowSide = THREE.BackSide;
  mat.userData.isCockpitGlass = true;
  mat.userData.isEvtolMasked = true;
  mat.userData.evtolMasks = masks;
  mat.userData.cockpitGlassState = {
    currentDome: 1.0,
    usingLitMap: true,
    isEvtol: true,
  };
  return mat;
}

const _colBase = new THREE.Color();
const _colEmissive = new THREE.Color();
const _cTmp = new THREE.Color();

/**
 * Lightweight per-frame scalar update for cockpit glass materials.
 * Syncs smoothly with continuous solar elevation (1x..10x fast-forward), weather, and ON/OFF mode.
 */
export function updateCockpitGlassMaterials(
  mats,
  dt,
  {
    cockpitLightOn = true,
    timeOfDay = 'day',
    weather = 'clear',
    lightsBoost = false,
    solarElevationDeg = null,
  } = {},
) {
  if (!mats || mats.length === 0) return;

  const { litEmissiveMap, dimEmissiveMap } = getSharedCockpitTextures();
  const isDimWeather = weather === 'overcast' || weather === 'rain' || weather === 'snow';
  const effTod = timeOfDay || (lightsBoost ? 'night' : 'day');

  // Compute continuous nightWeight [0..1] (0 = bright day, 1 = deep night)
  let nightW = 0.0;
  let goldenW = 0.0;
  if (typeof solarElevationDeg === 'number' && Number.isFinite(solarElevationDeg)) {
    nightW = Math.max(0, Math.min(1, (-solarElevationDeg + 1.5) / 9.5));
    goldenW = Math.max(0, 1 - Math.abs(solarElevationDeg - 3.5) / 11.5) * (1 - nightW * 0.85);
  } else if (effTod === 'night') {
    nightW = 1.0;
  } else if (effTod === 'dusk' || effTod === 'dawn') {
    nightW = 0.28;
    goldenW = 0.85;
  }

  const targetDome = cockpitLightOn ? 1.0 : 0.0;
  const lerpRate = 1.0 - Math.exp(-Math.min(Math.max(dt || 0.016, 0.001), 0.1) * 10.0);

  for (const m of mats) {
    const st = m?.userData?.cockpitGlassState;
    if (!st) continue;

    st.currentDome += (targetDome - st.currentDome) * lerpRate;
    if (Math.abs(targetDome - st.currentDome) < 0.005) st.currentDome = targetDome;

    const wantLit = st.currentDome >= 0.35;
    if (wantLit !== st.usingLitMap) {
      st.usingLitMap = wantLit;
      if (st.isEvtol && m.userData.evtolMasks) {
        m.emissiveMap = wantLit ? m.userData.evtolMasks.litMap : m.userData.evtolMasks.dimMap;
      } else {
        m.emissiveMap = wantLit ? litEmissiveMap : dimEmissiveMap;
      }
    }

    if (st.isEvtol) {
      // EVTOL body keeps pure white albedo tint so fuselage paint stays unchanged; canopy glows via emissiveMap
      if (wantLit) {
        _colEmissive.set('#ffd294').lerp(_cTmp.set('#ffb85c'), nightW);
        const targetInt = (0.36 + goldenW * 0.25 + nightW * 1.05) * (0.25 + 0.75 * st.currentDome);
        m.emissive.copy(_colEmissive);
        m.emissiveIntensity = targetInt;
      } else {
        m.emissive.set('#68ccf5');
        m.emissiveIntensity = 0.10 + nightW * 0.38;
      }
      continue;
    }

    // Airliner cockpit windshield glass:
    //  - Daytime: translucent blue-slate tint showing interior silhouettes + crisp sky reflection
    //  - Nighttime: deep dark glass + warm tungsten interior glow (ON) or cool-cyan avionics glow (OFF)
    const dayTintHex = wantLit ? '#526f86' : '#385168';
    _colBase.set(dayTintHex).lerp(_cTmp.set('#0e1926'), nightW * 0.85);
    m.color.copy(_colBase);

    if (wantLit) {
      _colEmissive.set('#ffd69c').lerp(_cTmp.set('#ffba5e'), nightW);
      m.emissive.copy(_colEmissive);
      const dayLit = isDimWeather ? 0.54 : 0.46;
      const nightLit = 1.48;
      m.emissiveIntensity = (dayLit + goldenW * 0.28 + (nightLit - dayLit) * nightW) * (0.30 + 0.70 * st.currentDome);
    } else {
      m.emissive.set('#6cd0f5');
      m.emissiveIntensity = 0.12 + goldenW * 0.08 + nightW * 0.44;
    }

    const baseEnv = isDimWeather ? 1.75 : 2.25;
    m.envMapIntensity = baseEnv - nightW * 0.65 + (wantLit ? 0.0 : 0.20);
  }
}
