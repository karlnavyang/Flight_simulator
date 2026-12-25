import * as THREE from 'three/webgpu';
import { clamp } from '../world/geo.js';

/**
 * Procedural 2K Aerospace PBR Wing Surface & Mesh UV Upgrade Builder.
 *
 * Replaces each airliner's low-res, stretched/compressed, or JPEG-artifacted 1K wing atlas patch
 * with a dedicated 2048x2048 PBR wing texture suite:
 *  - Upper Wing dedicated band: 2048 x 1024 (spanwise u: root->tip, chordwise v: LE->TE)
 *    -> ~60-130 px/m spanwise & ~95-300 px/m chordwise on ALL 5 airliners!
 *  - Lower Wing dedicated band: 2048 x 1024
 *  - Paired Sobel Normal Map (recessed hairline flap/aileron/spoiler/slat/panel grooves)
 *  - Paired Roughness Map (matte Coroguard 0.56, satin wing-box 0.36, metallic slat lip 0.17, dark seam 0.85)
 *  - Paired Metalness Map (bare aluminum D-nose 0.88, composite/painted skin 0.22, Coroguard 0.14, seam 0.04)
 *
 * All flap coves, yehudi kink splits, engine pylon gates, spoiler banks, and aileron hinge lines
 * are drawn at the exact 3D coordinates computed by `analyzeAirframeGeometry` / `carveControlSurfaces`.
 */

const WING_TEX_W = 2048;
const WING_TEX_H = 2048; // Upper wing: y in [0..1024], Lower wing: y in [1024..2048]
const HALF_H = WING_TEX_H / 2;

const WING_CONFIGS = {
  B787: {
    wingRootFrac: 0.105,
    wingTipFrac: 0.994,
    skinBase: '#cfd6de',
    skinAlt: '#c8d0d9',
    skinControl: '#d3dae2',
    coroguard: '#98a3b0',
    coroguardEnd: 0.72,
    coroguardLead: 0.21,
    coroguardTrail: 0.56,
    slatChord: 0.105,
    slatCount: 6,
    spoilerCount: 7,
    hasOverwingExit: false,
    hasDualAileron: false,
    ribSpacingM: 1.9,
    metalBase: 0.23,
    roughBase: 0.35,
    clearcoat: 0.26,
    clearcoatRoughness: 0.28,
    envMapIntensity: 0.48,
    slatMetallic: true,
    wingBoxTint: '#b8c1cc',
    rakedTip: true,
  },
  A350: {
    wingRootFrac: 0.095,
    wingTipFrac: 0.936,
    skinBase: '#d4dbe3',
    skinAlt: '#cdd5de',
    skinControl: '#d8dfe6',
    coroguard: '#949fab',
    coroguardEnd: 0.73,
    coroguardLead: 0.20,
    coroguardTrail: 0.56,
    slatChord: 0.108,
    slatCount: 6,
    spoilerCount: 7,
    hasOverwingExit: false,
    hasDualAileron: false,
    ribSpacingM: 1.95,
    metalBase: 0.22,
    roughBase: 0.36,
    clearcoat: 0.26,
    clearcoatRoughness: 0.28,
    envMapIntensity: 0.48,
    slatMetallic: true,
    wingBoxTint: '#bcc5d0',
    rakedTip: false,
  },
  A380: {
    wingRootFrac: 0.092,
    wingTipFrac: 0.980,
    skinBase: '#c9d1da',
    skinAlt: '#c1cad4',
    skinControl: '#cfd7df',
    coroguard: '#8e99a6',
    coroguardEnd: 0.76,
    coroguardLead: 0.19,
    coroguardTrail: 0.56,
    slatChord: 0.098,
    slatCount: 8,
    spoilerCount: 8,
    hasOverwingExit: false,
    hasDualAileron: true,
    ribSpacingM: 2.35,
    metalBase: 0.22,
    roughBase: 0.36,
    clearcoat: 0.24,
    clearcoatRoughness: 0.30,
    envMapIntensity: 0.46,
    slatMetallic: true,
    wingBoxTint: '#b4bec9',
    rakedTip: false,
  },
  A320: {
    wingRootFrac: 0.112,
    wingTipFrac: 0.942,
    skinBase: '#cfd6de',
    skinAlt: '#c7cfd8',
    skinControl: '#d4dbe3',
    coroguard: '#939eaa',
    coroguardEnd: 0.70,
    coroguardLead: 0.21,
    coroguardTrail: 0.56,
    slatChord: 0.115,
    slatCount: 5,
    spoilerCount: 5,
    hasOverwingExit: true,
    hasDualAileron: false,
    ribSpacingM: 1.45,
    metalBase: 0.23,
    roughBase: 0.35,
    clearcoat: 0.25,
    clearcoatRoughness: 0.29,
    envMapIntensity: 0.46,
    slatMetallic: true,
    wingBoxTint: '#b7c0cb',
    rakedTip: false,
  },
  B737: {
    wingRootFrac: 0.100,
    wingTipFrac: 0.940,
    skinBase: '#ccd3db',
    skinAlt: '#c4ccd5',
    skinControl: '#d1d8e0',
    coroguard: '#8f9aa6',
    coroguardEnd: 0.68,
    coroguardLead: 0.20,
    coroguardTrail: 0.56,
    slatChord: 0.112,
    slatCount: 4,
    spoilerCount: 5,
    hasOverwingExit: true,
    hasDualAileron: false,
    ribSpacingM: 1.40,
    metalBase: 0.24,
    roughBase: 0.34,
    clearcoat: 0.25,
    clearcoatRoughness: 0.28,
    envMapIntensity: 0.47,
    slatMetallic: true,
    wingBoxTint: '#b4bdc8',
    rakedTip: false,
  },
};

function seededRand(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function byteHex(v) {
  const n = clamp(Math.round(v * 255), 0, 255);
  return `rgb(${n},${n},${n})`;
}

/**
 * Fits a robust straight line y = m*x + b to 2D points (rejecting outlier engine nacelle protrusions
 * by keeping the lower-envelope-consistent inliers for leading edge or upper-consistent for trailing edge).
 */
function fitRobustLine(pts, mode = 'max') {
  if (pts.length < 2) {
    const y0 = pts[0]?.y ?? 0;
    return () => y0;
  }
  // Pick all pairwise slopes & take median for rock-solid outlier rejection
  const slopes = [];
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const dx = pts[j].x - pts[i].x;
      if (Math.abs(dx) < 0.8) continue;
      slopes.push((pts[j].y - pts[i].y) / dx);
    }
  }
  if (!slopes.length) return () => pts[0].y;
  slopes.sort((a, b) => a - b);
  const medM = slopes[Math.floor(slopes.length * 0.5)];
  const residuals = pts.map((p) => p.y - medM * p.x).sort((a, b) => a - b);
  // For leading edge (minimum Z), reject negative spikes (engines jutting forward) via median intercept
  const medB = residuals[Math.floor(residuals.length * 0.5)];

  // Refit OLS strictly on clean inliers (within 0.45m of the median line)
  let sx = 0, sy = 0, sxx = 0, sxy = 0, cnt = 0;
  for (const p of pts) {
    const err = Math.abs(p.y - (medM * p.x + medB));
    if (err < 0.45) {
      sx += p.x;
      sy += p.y;
      sxx += p.x * p.x;
      sxy += p.x * p.y;
      cnt++;
    }
  }
  if (cnt >= 2) {
    const denom = cnt * sxx - sx * sx;
    if (Math.abs(denom) > 1e-6) {
      const m = (cnt * sxy - sx * sy) / denom;
      const b = (sy - m * sx) / cnt;
      return (x) => m * x + b;
    }
  }
  return (x) => medM * x + medB;
}

/**
 * Computes exact, nacelle-free wing planform functions `zLE(absX)`, `zTE(absX)`, `yTop(absX)`, `yBot(absX)`
 * by slicing strictly upward-facing triangles across the starboard wing.
 */
function measureWingPlanform(wrapper, size, cfg) {
  wrapper.updateMatrixWorld(true);
  const halfSpan = size.x * 0.5;
  const halfLen = size.z * 0.5;
  const wingZLim = halfLen * 0.58;
  const rootX = halfSpan * cfg.wingRootFrac;
  const tipX = halfSpan * cfg.wingTipFrac;

  const upperTris = [];
  const lowerTris = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const fn = new THREE.Vector3();

  wrapper.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
    const pos = obj.geometry.attributes.position;
    const idx = obj.geometry.index;
    const matW = obj.matrixWorld;
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    const getIdx = idx ? (k) => idx.getX(k) : (k) => k;

    for (let t = 0; t < triCount; t++) {
      a.fromBufferAttribute(pos, getIdx(t * 3)).applyMatrix4(matW);
      b.fromBufferAttribute(pos, getIdx(t * 3 + 1)).applyMatrix4(matW);
      c.fromBufferAttribute(pos, getIdx(t * 3 + 2)).applyMatrix4(matW);
      const ax = (a.x + b.x + c.x) / 3;
      const az = (a.z + b.z + c.z) / 3;
      if (ax < rootX * 0.9 || ax > tipX * 1.03 || az > wingZLim) continue;

      e1.subVectors(b, a);
      e2.subVectors(c, a);
      fn.crossVectors(e1, e2);
      const len = fn.length();
      if (len < 1e-6) continue;
      const ny = fn.y / len;
      if (ny > 0.62) {
        upperTris.push([
          [a.x, a.y, a.z],
          [b.x, b.y, b.z],
          [c.x, c.y, c.z],
        ]);
      } else if (ny < -0.62) {
        lowerTris.push([
          [a.x, a.y, a.z],
          [b.x, b.y, b.z],
          [c.x, c.y, c.z],
        ]);
      }
    }
  });

  const sliceAtX = (triList, x0, filterYFn) => {
    const hits = [];
    for (let i = 0; i < triList.length; i++) {
      const tri = triList[i];
      for (let e = 0; e < 3; e++) {
        const p = tri[e];
        const q = tri[(e + 1) % 3];
        if ((p[0] <= x0 && q[0] >= x0) || (q[0] <= x0 && p[0] >= x0)) {
          const dx = q[0] - p[0];
          if (Math.abs(dx) < 1e-6) continue;
          const t = (x0 - p[0]) / dx;
          if (t < 0 || t > 1) continue;
          const y = p[1] + (q[1] - p[1]) * t;
          const z = p[2] + (q[2] - p[2]) * t;
          if (!filterYFn || filterYFn(y, z)) hits.push({ y, z });
        }
      }
    }
    return hits;
  };

  // Sample 22 clean spanwise stations across root -> tip
  const stations = [];
  for (let i = 0; i <= 21; i++) {
    const frac = clamp(cfg.wingRootFrac + 0.015 + (cfg.wingTipFrac - cfg.wingRootFrac - 0.03) * (i / 21), 0.08, 0.985);
    const x0 = halfSpan * frac;
    const rawUp = sliceAtX(upperTris, x0);
    if (rawUp.length < 2) continue;

    // Wing top surface is ALWAYS the highest horizontal surface at x0 (never a nacelle below!)
    // Use tight vertical band for zLE (rejects forward-protruding engine nacelles) and generous
    // band for zTE (captures thick cambered inboard trailing-edge flaps like A350's y~4.88 vs crest y~6.04!).
    let maxY = -1e9;
    for (const h of rawUp) if (h.y > maxY) maxY = h.y;
    const cleanLe = rawUp.filter((h) => h.y >= maxY - 0.72);
    const cleanTe = rawUp.filter((h) => h.y >= maxY - 1.65);
    if (cleanLe.length < 2) continue;

    let zLE = 1e9, zTE = -1e9;
    for (const h of cleanLe) if (h.z < zLE) zLE = h.z;
    for (const h of cleanTe) if (h.z > zTE) zTE = h.z;

    // Lower surface near the wing box (rejecting deep hanging engine nacelles)
    const rawBot = sliceAtX(lowerTris, x0, (y, z) => z >= zLE - 0.25 && z <= zTE + 0.25 && y <= maxY + 0.05 && y >= maxY - 2.35);
    let minY = maxY - clamp((zTE - zLE) * 0.12, 0.18, 1.35);
    if (rawBot.length >= 2) {
      // Cluster near upper underside (median excludes occasional low nacelle hit)
      const ys = rawBot.map((h) => h.y).sort((p, q) => p - q);
      minY = ys[Math.min(ys.length - 1, Math.floor(ys.length * 0.55))];
      // Make sure minY is reasonably thin (< 1.85m below maxY)
      if (maxY - minY > 1.85) minY = maxY - clamp((zTE - zLE) * 0.12, 0.2, 1.45);
    }

    stations.push({ frac, x: x0, zLE, zTE, yTop: maxY, yBot: minY });
  }

  // Fit robust straight line for Leading Edge (cleanly ignores engine nacelle bumps!)
  const leLinePts = stations
    .filter((s) => s.frac >= cfg.wingRootFrac + 0.01 && s.frac <= 0.90)
    .map((s) => ({ x: s.x, y: s.zLE }));
  const evalLeLine = fitRobustLine(leLinePts, 'min');

  // Filter out any station whose zTE jumped wildly aft (rare fairing/pod spike)
  const cleanStations = stations.filter((s) => s.zTE - evalLeLine(s.x) > 0.6);

  // Clean 2-segment piecewise linear Trailing Edge fit: max(inboardLine, outboardLine)
  // Guarantees laser-straight TE / spoiler / flap cove lines with ZERO pylon/fairing zigzags!
  const outTePts = cleanStations
    .filter((s) => s.frac >= 0.44 && s.frac <= 0.88)
    .map((s) => ({ x: s.x, y: s.zTE }));
  const inTePts = cleanStations
    .filter((s) => s.frac >= cfg.wingRootFrac + 0.01 && s.frac <= 0.28)
    .map((s) => ({ x: s.x, y: s.zTE }));
  const evalOutTe = fitRobustLine(outTePts, 'max');
  const evalInTe = inTePts.length >= 2 ? fitRobustLine(inTePts, 'max') : evalOutTe;
  const xRootRef = halfSpan * (cfg.wingRootFrac + 0.03);
  const hasKink = evalInTe(xRootRef) - evalOutTe(xRootRef) > 0.35;

  // Use clean linear interpolation of yTop/yBot across stations
  const interpField = (field) => (x) => {
    if (cleanStations.length === 0) return 5.0;
    if (x <= cleanStations[0].x) return cleanStations[0][field];
    const last = cleanStations[cleanStations.length - 1];
    if (x >= last.x) return last[field];
    for (let i = 0; i < cleanStations.length - 1; i++) {
      const s0 = cleanStations[i];
      const s1 = cleanStations[i + 1];
      if (x >= s0.x && x <= s1.x) {
        const t = (x - s0.x) / Math.max(1e-5, s1.x - s0.x);
        return s0[field] + (s1[field] - s0[field]) * t;
      }
    }
    return last[field];
  };

  // Smooth zLE: follows robust straight line everywhere, gently curving aft only on raked/tapered extreme tips (frac > 0.90)
  const zLEFn = (ax) => {
    const base = evalLeLine(ax);
    const frac = ax / halfSpan;
    if (frac <= 0.90 || cleanStations.length < 2) return base;
    // Blend toward measured clean tip zLE if tip genuinely rakes aft
    const measured = interpField('zLE')(ax);
    const diff = measured - base;
    if (diff > 0.08 && diff < 3.0) {
      const w = clamp((frac - 0.90) / 0.06, 0, 1);
      return base + diff * w;
    }
    return base;
  };

  const zTEFn = (ax) => {
    const zo = evalOutTe(ax);
    return hasKink ? Math.max(evalInTe(ax), zo) : zo;
  };
  const yTopFn = interpField('yTop');
  const yBotFn = interpField('yBot');

  // Detect authentic engine span positions (nacelles hanging beneath wing)
  const engXs = [];
  const engBins = new Map();
  wrapper.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
    const pos = obj.geometry.attributes.position;
    const matW = obj.matrixWorld;
    for (let i = 0; i < pos.count; i++) {
      a.fromBufferAttribute(pos, i).applyMatrix4(matW);
      if (a.x > rootX + 1.0 && a.x < tipX * 0.85 && a.z < wingZLim) {
        const yB = yBotFn(a.x);
        if (a.y < yB - 1.15) {
          const bin = Math.round(a.x / 1.5);
          const prev = engBins.get(bin);
          if (!prev) engBins.set(bin, { sumX: a.x, cnt: 1, minY: a.y });
          else {
            prev.sumX += a.x;
            prev.cnt++;
            if (a.y < prev.minY) prev.minY = a.y;
          }
        }
      }
    }
  });
  const sortedBins = [...engBins.values()].filter((g) => g.cnt >= 10).sort((p, q) => p.sumX / p.cnt - q.sumX / q.cnt);
  for (const g of sortedBins) {
    const cx = g.sumX / g.cnt;
    if (!engXs.some((ex) => Math.abs(ex - cx) < 3.5)) {
      engXs.push(cx);
    }
  }

  return { halfSpan, rootX, tipX, zLEFn, zTEFn, yTopFn, yBotFn, engXs };
}

/**
 * Generates tangent-space Sobel normal canvas from grayscale heightmap canvas.
 */
function bakeNormalCanvasFromHeight(heightCanvas, strength = 2.0) {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const src = heightCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const oCtx = outCanvas.getContext('2d');
  const outImg = oCtx.createImageData(w, h);
  const dst = outImg.data;

  const sample = (x, y) => {
    const cx = x < 0 ? 0 : x >= w ? w - 1 : x;
    const cy = y < 0 ? 0 : y >= h ? h - 1 : y;
    return src[(cy * w + cx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dX = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dY = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const nx = -dX;
      const ny = -dY;
      const nz = 1.0;
      const inv = 1.0 / Math.hypot(nx, ny, nz);
      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  oCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

/**
 * Helper to draw a razor-sharp aerospace recessed groove across Albedo, Height, Roughness, and Metalness maps.
 */
function drawSeamLine(aCtx, hCtx, rCtx, mCtx, x0, y0, x1, y1, {
  widthPx = 1.8,
  color = 'rgba(42, 52, 66, 0.72)',
  depth = 0.22,
  rough = 0.84,
  metal = 0.04,
  highlight = true,
} = {}) {
  if (highlight) {
    // Subtle 1px light edge glint adjacent to groove for tactile metallic panel depth
    aCtx.save();
    aCtx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    aCtx.lineWidth = Math.max(0.8, widthPx * 0.65);
    aCtx.beginPath();
    aCtx.moveTo(x0, y0 + widthPx * 0.65);
    aCtx.lineTo(x1, y1 + widthPx * 0.65);
    aCtx.stroke();
    aCtx.restore();
  }

  aCtx.save();
  aCtx.strokeStyle = color;
  aCtx.lineWidth = widthPx;
  aCtx.lineCap = 'butt';
  aCtx.beginPath();
  aCtx.moveTo(x0, y0);
  aCtx.lineTo(x1, y1);
  aCtx.stroke();
  aCtx.restore();

  hCtx.save();
  hCtx.strokeStyle = byteHex(clamp(0.5 - depth, 0, 1));
  hCtx.lineWidth = Math.max(1.2, widthPx * 1.15);
  hCtx.lineCap = 'butt';
  hCtx.beginPath();
  hCtx.moveTo(x0, y0);
  hCtx.lineTo(x1, y1);
  hCtx.stroke();
  hCtx.restore();

  rCtx.save();
  rCtx.strokeStyle = byteHex(rough);
  rCtx.lineWidth = Math.max(1.4, widthPx * 1.25);
  rCtx.beginPath();
  rCtx.moveTo(x0, y0);
  rCtx.lineTo(x1, y1);
  rCtx.stroke();
  rCtx.restore();

  mCtx.save();
  mCtx.strokeStyle = byteHex(metal);
  mCtx.lineWidth = Math.max(1.2, widthPx);
  mCtx.beginPath();
  mCtx.moveTo(x0, y0);
  mCtx.lineTo(x1, y1);
  mCtx.stroke();
  mCtx.restore();
}

function drawSeamRect(aCtx, hCtx, rCtx, mCtx, x, y, w, h, opts = {}) {
  drawSeamLine(aCtx, hCtx, rCtx, mCtx, x, y, x + w, y, opts);
  drawSeamLine(aCtx, hCtx, rCtx, mCtx, x, y + h, x + w, y + h, { ...opts, highlight: false });
  drawSeamLine(aCtx, hCtx, rCtx, mCtx, x, y, x, y + h, { ...opts, highlight: false });
  drawSeamLine(aCtx, hCtx, rCtx, mCtx, x + w, y, x + w, y + h, { ...opts, highlight: false });
}

/**
 * Generates high-craft 2048x2048 Albedo + Normal + Roughness + Metalness wing PBR textures
 * tailored to the exact 3D wing control-surface layout of `aircraftId`.
 */
function paintWingPBRPack(aircraftId, cfg, planform, surfaces, fairingData) {
  const mk = () => {
    const c = document.createElement('canvas');
    c.width = WING_TEX_W;
    c.height = WING_TEX_H;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    return { c, ctx };
  };

  const alb = mk();
  const hgt = mk();
  const rgh = mk();
  const met = mk();
  const aCtx = alb.ctx;
  const hCtx = hgt.ctx;
  const rCtx = rgh.ctx;
  const mCtx = met.ctx;

  const { halfSpan, rootX, tipX, engXs } = planform;
  const spanW = Math.max(1.0, tipX - rootX);
  const toU = (x) => clamp((x - rootX) / spanW, 0, 1);
  const ux = (u) => u * WING_TEX_W;
  const vyUp = (v) => v * HALF_H;
  const vyLo = (v) => HALF_H + v * HALF_H;

  // Resolve exact control-surface normalized span coordinates from analyzeAirframeGeometry
  const flapSegs = (surfaces?.flapSegments || [])
    .map((seg) => ({
      u0: toU(Math.min(seg.inSlice.x, seg.outSlice.x)),
      u1: toU(Math.max(seg.inSlice.x, seg.outSlice.x)),
      vHinge0: clamp(1.0 - clamp(seg.inSlice.chord * 0.24, 0.55, 2.65) / Math.max(0.5, seg.inSlice.chord), 0.68, 0.82),
      vHinge1: clamp(1.0 - clamp(seg.outSlice.chord * 0.24, 0.45, 1.95) / Math.max(0.5, seg.outSlice.chord), 0.68, 0.82),
    }))
    .filter((s) => s.u1 - s.u0 > 0.02);

  const ailU0 = surfaces?.ailIn ? toU(surfaces.ailIn.x) : 0.72;
  const ailU1 = surfaces?.ailOut ? toU(surfaces.ailOut.x) : 0.94;
  const flapSpanU0 = flapSegs.length ? flapSegs[0].u0 : 0.02;
  const flapSpanU1 = flapSegs.length ? flapSegs[flapSegs.length - 1].u1 : Math.max(0.56, ailU0 - 0.025);

  // Subtle deterministic RNG per aircraft so panel variations look authentic
  const seed = aircraftId.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7);
  const rand = seededRand(seed);

  // Initialize neutral PBR channels
  hCtx.fillStyle = byteHex(0.5);
  hCtx.fillRect(0, 0, WING_TEX_W, WING_TEX_H);
  rCtx.fillStyle = byteHex(cfg.roughBase);
  rCtx.fillRect(0, 0, WING_TEX_W, WING_TEX_H);
  mCtx.fillStyle = byteHex(cfg.metalBase);
  mCtx.fillRect(0, 0, WING_TEX_W, WING_TEX_H);

  // =========================================================================
  // 1. UPPER WING SURFACE (y in [0 .. HALF_H])
  // =========================================================================
  const upBaseGrad = aCtx.createLinearGradient(0, 0, 0, HALF_H);
  upBaseGrad.addColorStop(0.0, '#d7dde5');
  upBaseGrad.addColorStop(0.18, cfg.skinBase);
  upBaseGrad.addColorStop(0.58, cfg.skinAlt);
  upBaseGrad.addColorStop(0.84, cfg.skinControl);
  upBaseGrad.addColorStop(1.0, '#c8d0da');
  aCtx.fillStyle = upBaseGrad;
  aCtx.fillRect(0, 0, WING_TEX_W, HALF_H);

  // Subtle spanwise tonal panel bays (eliminates flat uniform plastic slab!)
  const numBays = Math.max(8, Math.round(spanW / cfg.ribSpacingM));
  for (let i = 0; i < numBays; i++) {
    const x0 = ux(i / numBays);
    const w = ux((i + 1) / numBays) - x0;
    const toneDelta = (rand() - 0.5) * 0.032;
    aCtx.fillStyle = toneDelta >= 0 ? `rgba(255,255,255,${toneDelta.toFixed(3)})` : `rgba(38,48,62,${(-toneDelta).toFixed(3)})`;
    aCtx.fillRect(x0, vyUp(cfg.slatChord), w, vyUp(0.75) - vyUp(cfg.slatChord));

    // Tiny micro-roughness shift between adjacent composite/aluminum skin bays
    const rShift = clamp(cfg.roughBase + (rand() - 0.5) * 0.045, 0.24, 0.58);
    rCtx.fillStyle = byteHex(rShift);
    rCtx.fillRect(x0, vyUp(cfg.slatChord), w, vyUp(0.75) - vyUp(cfg.slatChord));
  }

  // Subtle fine micro-grain so sunlight breaks softly like real aerospace paint/composite
  aCtx.save();
  for (let k = 0; k < 2200; k++) {
    const gx = rand() * WING_TEX_W;
    const gy = rand() * HALF_H;
    const gw = 1 + rand() * 3.5;
    const gh = 1 + rand() * 2.5;
    aCtx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.025)' : 'rgba(25,35,48,0.025)';
    aCtx.fillRect(gx, gy, gw, gh);
  }
  aCtx.restore();

  // Authentic matte-satin Coroguard center wing-box protective walkway area
  const cgX0 = ux(0.01);
  const cgX1 = ux(cfg.coroguardEnd);
  const cgY0 = vyUp(cfg.coroguardLead);
  const cgY1 = vyUp(cfg.coroguardTrail);
  const cgGrad = aCtx.createLinearGradient(0, cgY0, 0, cgY1);
  cgGrad.addColorStop(0.0, '#a3adb9');
  cgGrad.addColorStop(0.18, cfg.coroguard);
  cgGrad.addColorStop(0.84, cfg.coroguard);
  cgGrad.addColorStop(1.0, '#8d97a4');
  aCtx.fillStyle = cgGrad;
  aCtx.fillRect(cgX0, cgY0, cgX1 - cgX0, cgY1 - cgY0);

  // Subtle tapered extension of Coroguard out toward the aileron root
  aCtx.fillStyle = 'rgba(148, 159, 172, 0.42)';
  aCtx.fillRect(cgX1, cgY0 + 36, ux(Math.min(0.92, cfg.coroguardEnd + 0.14)) - cgX1, (cgY1 - cgY0) - 72);

  // Coroguard PBR: visibly MORE MATTE (higher roughness 0.56) and lower metalness (0.12)
  rCtx.fillStyle = byteHex(0.56);
  rCtx.fillRect(cgX0, cgY0, cgX1 - cgX0, cgY1 - cgY0);
  mCtx.fillStyle = byteHex(0.12);
  mCtx.fillRect(cgX0, cgY0, cgX1 - cgX0, cgY1 - cgY0);

  // Crisp subtle panel variation inside Coroguard box
  for (let i = 0; i < numBays; i++) {
    const x0 = ux(i / numBays);
    if (x0 >= cgX1) break;
    const w = Math.min(cgX1, ux((i + 1) / numBays)) - x0;
    const d = (rand() - 0.5) * 0.036;
    aCtx.fillStyle = d > 0 ? `rgba(255,255,255,${d.toFixed(3)})` : `rgba(20,28,38,${(-d).toFixed(3)})`;
    aCtx.fillRect(x0, cgY0, w, cgY1 - cgY0);
  }

  // Polished Bare-Aluminum / Titanium Anti-Ice Leading-Edge Slat D-Nose
  const slatY = vyUp(cfg.slatChord);
  const leGrad = aCtx.createLinearGradient(0, 0, 0, slatY);
  leGrad.addColorStop(0.0, '#eff4f9');
  leGrad.addColorStop(0.28, '#dce3ec');
  leGrad.addColorStop(0.72, '#c8d2dd');
  leGrad.addColorStop(1.0, '#aeb9c6');
  aCtx.fillStyle = leGrad;
  aCtx.fillRect(0, 0, WING_TEX_W, slatY);

  // Bare metal leading edge PBR (glossy reflective metallic chrome-aluminum!)
  const rLeGrad = rCtx.createLinearGradient(0, 0, 0, slatY);
  rLeGrad.addColorStop(0.0, byteHex(0.15));
  rLeGrad.addColorStop(0.6, byteHex(0.20));
  rLeGrad.addColorStop(1.0, byteHex(0.28));
  rCtx.fillStyle = rLeGrad;
  rCtx.fillRect(0, 0, WING_TEX_W, slatY);
  mCtx.fillStyle = byteHex(0.86);
  mCtx.fillRect(0, 0, WING_TEX_W, slatY * 0.90);

  // Slightly distinct sheen on trailing control surfaces (spoilers, flaps, ailerons)
  aCtx.fillStyle = cfg.skinControl;
  aCtx.fillRect(0, vyUp(0.75), WING_TEX_W, vyUp(1.0) - vyUp(0.75));
  rCtx.fillStyle = byteHex(clamp(cfg.roughBase + 0.05, 0.30, 0.50));
  rCtx.fillRect(0, vyUp(0.75), WING_TEX_W, vyUp(1.0) - vyUp(0.75));
  mCtx.fillStyle = byteHex(clamp(cfg.metalBase - 0.05, 0.10, 0.25));
  mCtx.fillRect(0, vyUp(0.75), WING_TEX_W, vyUp(1.0) - vyUp(0.75));

  // Crisp subtle chordwise airflow / hydraulic weathering streaks behind spoiler hinges & wing root
  aCtx.save();
  for (let i = 0; i < 42; i++) {
    const sx = ux(0.03 + rand() * 0.85);
    const sy = vyUp(0.55 + rand() * 0.04);
    const sh = vyUp(0.18 + rand() * 0.26);
    const sw = 3 + rand() * 14;
    const sg = aCtx.createLinearGradient(0, sy, 0, sy + sh);
    sg.addColorStop(0.0, `rgba(54, 62, 74, ${(0.035 + rand() * 0.045).toFixed(3)})`);
    sg.addColorStop(1.0, 'rgba(54, 62, 74, 0.0)');
    aCtx.fillStyle = sg;
    aCtx.fillRect(sx - sw * 0.5, sy, sw, sh);
  }
  aCtx.restore();

  // Leading-edge slat main rear seam + segment dividers (ultra-sharp 1.5-2px recessed groove!)
  drawSeamLine(aCtx, hCtx, rCtx, mCtx, 0, slatY, WING_TEX_W, slatY, {
    widthPx: 2.2,
    color: 'rgba(32, 42, 54, 0.72)',
    depth: 0.26,
    rough: 0.82,
    metal: 0.05,
  });
  for (let s = 1; s <= cfg.slatCount; s++) {
    const su = 0.04 + (0.90 * s) / (cfg.slatCount + 0.3);
    const sx = ux(su);
    drawSeamLine(aCtx, hCtx, rCtx, mCtx, sx, 0, sx, slatY, {
      widthPx: 1.5,
      color: 'rgba(36, 46, 58, 0.65)',
      depth: 0.20,
      highlight: false,
    });
  }

  // Spanwise front & mid spar skin panel seams (subtle hairline!)
  for (const vSpar of [cfg.coroguardLead, 0.38, cfg.coroguardTrail]) {
    const sy = vyUp(vSpar);
    drawSeamLine(aCtx, hCtx, rCtx, mCtx, 0, sy, WING_TEX_W, sy, {
      widthPx: vSpar === cfg.coroguardLead || vSpar === cfg.coroguardTrail ? 1.5 : 1.0,
      color: vSpar === cfg.coroguardLead || vSpar === cfg.coroguardTrail
        ? 'rgba(54, 64, 78, 0.44)'
        : 'rgba(60, 70, 84, 0.26)',
      depth: vSpar === cfg.coroguardLead || vSpar === cfg.coroguardTrail ? 0.14 : 0.08,
      rough: 0.70,
      metal: 0.08,
      highlight: false,
    });
  }

  // Subtle wing-rib panel lines + tiny flush fastener rivet dots along ribs
  for (let i = 1; i < numBays; i++) {
    const rx = ux(i / numBays);
    drawSeamLine(aCtx, hCtx, rCtx, mCtx, rx, slatY + 1, rx, vyUp(0.56), {
      widthPx: 0.9,
      color: 'rgba(58, 68, 82, 0.22)',
      depth: 0.07,
      rough: 0.62,
      metal: 0.12,
      highlight: false,
    });
    // Tiny subtle aerospace rivet ticks along every 2nd rib
    if (i % 2 === 0) {
      aCtx.fillStyle = 'rgba(48, 58, 72, 0.20)';
      hCtx.fillStyle = byteHex(0.45);
      for (let rv = cfg.slatChord + 0.03; rv < 0.55; rv += 0.042) {
        aCtx.fillRect(rx - 0.8, vyUp(rv), 1.6, 1.6);
        hCtx.fillRect(rx - 0.8, vyUp(rv), 1.6, 1.6);
      }
    }
  }

  // Fuel-tank inspection oval access hatches along the main wing-box
  const hatchCount = Math.max(5, Math.min(11, Math.round(spanW / 2.9)));
  for (let h = 0; h < hatchCount; h++) {
    const hu = 0.055 + (0.76 * h) / Math.max(1, hatchCount - 1);
    const hx = ux(hu);
    const hy = vyUp(0.32 + (h % 2) * 0.09);
    const rx = 14;
    const ry = 10;
    aCtx.save();
    aCtx.strokeStyle = 'rgba(48, 58, 72, 0.42)';
    aCtx.lineWidth = 1.2;
    aCtx.beginPath();
    aCtx.ellipse(hx, hy, rx, ry, 0, 0, Math.PI * 2);
    aCtx.stroke();
    aCtx.restore();

    hCtx.save();
    hCtx.strokeStyle = byteHex(0.36);
    hCtx.lineWidth = 1.5;
    hCtx.beginPath();
    hCtx.ellipse(hx, hy, rx, ry, 0, 0, Math.PI * 2);
    hCtx.stroke();
    hCtx.restore();
  }

  // Authentic thin safety walkway boundary line around Coroguard ("DO NOT WALK OUTSIDE")
  aCtx.save();
  aCtx.strokeStyle = 'rgba(44, 52, 64, 0.58)';
  aCtx.lineWidth = 2.0;
  aCtx.strokeRect(cgX0 + 8, cgY0 + 8, cgX1 - cgX0 - 16, cgY1 - cgY0 - 16);
  // Subtle crisp red/amber emergency wing-root line for A320/B737 overwing exits
  if (cfg.hasOverwingExit) {
    aCtx.strokeStyle = 'rgba(210, 38, 46, 0.68)';
    aCtx.lineWidth = 2.4;
    aCtx.beginPath();
    aCtx.moveTo(ux(0.015), vyUp(0.34));
    aCtx.lineTo(ux(0.18), vyUp(0.34));
    aCtx.lineTo(ux(0.18), vyUp(0.75));
    aCtx.stroke();
    // Discrete black escape-path guide arrows
    aCtx.fillStyle = 'rgba(30, 36, 44, 0.62)';
    for (let k = 0; k < 3; k++) {
      const ax = ux(0.05 + k * 0.045);
      const ay = vyUp(0.46 + k * 0.06);
      aCtx.beginPath();
      aCtx.moveTo(ax, ay);
      aCtx.lineTo(ax - 8, ay - 14);
      aCtx.lineTo(ax + 8, ay - 14);
      aCtx.closePath();
      aCtx.fill();
    }
  }
  aCtx.restore();

  // Subtle wing-root engine-pylon structural mount seam & thermal hint (aligned to exact detected engines)
  for (const ex of engXs) {
    const eu = toU(ex);
    if (eu < 0.05 || eu > 0.85) continue;
    const px = ux(eu);
    const pw = 34;
    const gPylon = aCtx.createRadialGradient(px, vyUp(0.18), 4, px, vyUp(0.28), 75);
    gPylon.addColorStop(0.0, 'rgba(46, 54, 66, 0.16)');
    gPylon.addColorStop(1.0, 'rgba(46, 54, 66, 0.0)');
    aCtx.fillStyle = gPylon;
    aCtx.fillRect(px - pw * 2.5, 0, pw * 5, vyUp(0.68));
    // Clean pylon-gate mounting outline near trailing shroud if pylon intersects flap zone
    const pylonHits = (fairingData?.rightPylons || []).some((py) => Math.abs(py.cx - ex) < 1.5 && py.maxZ > 0);
    if (pylonHits) {
      drawSeamRect(aCtx, hCtx, rCtx, mCtx, px - 14, vyUp(0.75), 28, vyUp(0.99) - vyUp(0.75), {
        widthPx: 1.8,
        color: 'rgba(32, 40, 52, 0.65)',
        depth: 0.24,
        highlight: false,
      });
    }
  }

  // =========================================================================
  // 2. PRECISION SPOILERS / SPEEDBRAKES (ultra-crisp 1.8px hairline gaps!)
  //    Aligned EXACTLY to ModelLoader.js's spoiler zone v in [0.56 .. 0.75]
  // =========================================================================
  const spU0 = Math.max(0.02, flapSpanU0 + 0.01);
  const spU1 = Math.min(ailU0 - 0.015, flapSpanU1 - 0.01);
  const spY0 = vyUp(0.56);
  const spY1 = vyUp(0.75);
  const spH = spY1 - spY0;
  const spTotalW = ux(spU1) - ux(spU0);

  if (spTotalW > 40) {
    const numSp = cfg.spoilerCount;
    const spGap = 2.0;
    const cellW = spTotalW / numSp;

    for (let i = 0; i < numSp; i++) {
      const x0 = ux(spU0) + i * cellW + spGap * 0.5;
      const w = Math.max(6, cellW - spGap);

      // Subtle individual spoiler panel tonal & roughness variation
      const d = (rand() - 0.5) * 0.030;
      aCtx.fillStyle = d >= 0 ? `rgba(255,255,255,${(0.015 + d).toFixed(3)})` : `rgba(30,40,54,${(-d).toFixed(3)})`;
      aCtx.fillRect(x0, spY0, w, spH);

      rCtx.fillStyle = byteHex(clamp(cfg.roughBase + 0.07 + (rand() - 0.5) * 0.04, 0.34, 0.54));
      rCtx.fillRect(x0, spY0, w, spH);

      // Subtle rear-edge chamfer tint + crisp recessed hairline seam around EVERY spoiler panel
      const chamfGrad = aCtx.createLinearGradient(0, spY0, 0, spY0 + 18);
      chamfGrad.addColorStop(0.0, 'rgba(30, 38, 50, 0.14)');
      chamfGrad.addColorStop(1.0, 'rgba(30, 38, 50, 0.0)');
      aCtx.fillStyle = chamfGrad;
      aCtx.fillRect(x0, spY0, w, 18);

      drawSeamRect(aCtx, hCtx, rCtx, mCtx, x0, spY0, w, spH, {
        widthPx: 1.9,
        color: 'rgba(28, 36, 48, 0.78)',
        depth: 0.28,
        rough: 0.88,
        metal: 0.03,
        highlight: true,
      });

      // Subtle hinge-actuator indicator pairs along spoiler leading edge
      aCtx.fillStyle = 'rgba(42, 52, 66, 0.38)';
      aCtx.fillRect(x0 + w * 0.22 - 4, spY0 + 3, 8, 3);
      aCtx.fillRect(x0 + w * 0.78 - 4, spY0 + 3, 8, 3);

      // Crisp micro diagonal "NO STEP" corner marker on each spoiler
      aCtx.save();
      aCtx.fillStyle = 'rgba(185, 36, 42, 0.42)';
      aCtx.fillRect(x0 + w * 0.5 - 12, spY1 - 14, 24, 3);
      aCtx.restore();
    }
  }

  // =========================================================================
  // 3. PRECISION FLAPS (aligned EXACTLY to `carveControlSurfaces` segments!)
  // =========================================================================
  const drawFlapBay = (u0, u1, vH0, vH1) => {
    const x0 = ux(u0);
    const x1 = ux(u1);
    const y0 = vyUp(vH0);
    const y1 = vyUp(vH1);
    const yTE = vyUp(0.996);

    // Subtle flap-shroud cove shadow right above hinge line
    const coveGrad = aCtx.createLinearGradient(0, y0 - 12, 0, y0 + 20);
    coveGrad.addColorStop(0.0, 'rgba(30, 38, 48, 0.0)');
    coveGrad.addColorStop(0.55, 'rgba(30, 38, 48, 0.14)');
    coveGrad.addColorStop(1.0, 'rgba(30, 38, 48, 0.0)');
    aCtx.fillStyle = coveGrad;
    aCtx.fillRect(x0, y0 - 12, x1 - x0, 32);

    // Razor-sharp recessed flap hinge cove line
    drawSeamLine(aCtx, hCtx, rCtx, mCtx, x0, y0, x1, y1, {
      widthPx: 2.6,
      color: 'rgba(22, 30, 42, 0.86)',
      depth: 0.34,
      rough: 0.90,
      metal: 0.02,
      highlight: true,
    });
    // Left & right flap end-gap cuts
    drawSeamLine(aCtx, hCtx, rCtx, mCtx, x0, y0, x0, yTE, {
      widthPx: 2.2,
      color: 'rgba(24, 32, 44, 0.82)',
      depth: 0.30,
      rough: 0.88,
      metal: 0.02,
      highlight: false,
    });
    drawSeamLine(aCtx, hCtx, rCtx, mCtx, x1, y1, x1, yTE, {
      widthPx: 2.2,
      color: 'rgba(24, 32, 44, 0.82)',
      depth: 0.30,
      rough: 0.88,
      metal: 0.02,
      highlight: false,
    });

    // Subtle internal flap rib panel lines
    const ribs = Math.max(2, Math.round(((u1 - u0) * spanW) / 2.8));
    for (let r = 1; r < ribs; r++) {
      const t = r / ribs;
      const rx = x0 + (x1 - x0) * t;
      const ry = y0 + (y1 - y0) * t;
      drawSeamLine(aCtx, hCtx, rCtx, mCtx, rx, ry + 2, rx, yTE, {
        widthPx: 0.9,
        color: 'rgba(54, 64, 78, 0.24)',
        depth: 0.08,
        rough: 0.62,
        metal: 0.12,
        highlight: false,
      });
    }

    // Subtle aluminum trailing-edge anti-erosion strip
    aCtx.fillStyle = 'rgba(228, 235, 242, 0.45)';
    aCtx.fillRect(x0 + 2, yTE - 9, x1 - x0 - 4, 9);
  };

  if (flapSegs.length > 0) {
    for (const seg of flapSegs) {
      drawFlapBay(seg.u0, seg.u1, seg.vHinge0, seg.vHinge1);
    }
  } else {
    drawFlapBay(0.02, 0.34, 0.76, 0.76);
    drawFlapBay(0.35, Math.max(0.55, ailU0 - 0.02), 0.76, 0.76);
  }

  // Subtle trailing-edge fairing track mount marks aligned to real detached flap-track fairings
  for (const fa of fairingData?.rawFairings || []) {
    if (fa.cx <= 0) continue;
    const fu = toU(fa.cx);
    if (fu <= 0.02 || fu >= 0.90) continue;
    const fx = ux(fu);
    drawSeamLine(aCtx, hCtx, rCtx, mCtx, fx, vyUp(0.75), fx, vyUp(0.99), {
      widthPx: 1.2,
      color: 'rgba(42, 52, 64, 0.44)',
      depth: 0.12,
      highlight: false,
    });
  }

  // =========================================================================
  // 4. PRECISION AILERONS (aligned EXACTLY to `carveControlSurfaces` @ v=0.73)
  // =========================================================================
  const ailX0 = ux(ailU0);
  const ailX1 = ux(ailU1);
  const ailY = vyUp(0.73);
  const yTEUp = vyUp(0.996);

  // Subtle tonal lift on aileron control surface
  aCtx.fillStyle = 'rgba(255, 255, 255, 0.035)';
  aCtx.fillRect(ailX0, ailY, ailX1 - ailX0, yTEUp - ailY);

  drawSeamLine(aCtx, hCtx, rCtx, mCtx, ailX0, ailY, ailX1, ailY, {
    widthPx: 2.6,
    color: 'rgba(22, 30, 42, 0.86)',
    depth: 0.34,
    rough: 0.90,
    metal: 0.02,
    highlight: true,
  });
  drawSeamLine(aCtx, hCtx, rCtx, mCtx, ailX0, ailY, ailX0, yTEUp, {
    widthPx: 2.2,
    color: 'rgba(24, 32, 44, 0.82)',
    depth: 0.30,
    rough: 0.88,
    metal: 0.02,
    highlight: false,
  });
  drawSeamLine(aCtx, hCtx, rCtx, mCtx, ailX1, ailY, ailX1, yTEUp, {
    widthPx: 2.2,
    color: 'rgba(24, 32, 44, 0.82)',
    depth: 0.30,
    rough: 0.88,
    metal: 0.02,
    highlight: false,
  });
  if (cfg.hasDualAileron) {
    const midX = (ailX0 + ailX1) * 0.5;
    drawSeamLine(aCtx, hCtx, rCtx, mCtx, midX, ailY, midX, yTEUp, {
      widthPx: 2.0,
      color: 'rgba(24, 32, 44, 0.80)',
      depth: 0.28,
      highlight: false,
    });
  }
  // Subtle aileron rib/actuator hints
  for (let r = 1; r <= 3; r++) {
    const rx = ailX0 + ((ailX1 - ailX0) * r) / 4;
    aCtx.fillStyle = 'rgba(42, 52, 66, 0.34)';
    aCtx.fillRect(rx - 4, ailY + 4, 8, 3.5);
  }

  // Static discharge wick base ticks along trailing edge
  aCtx.fillStyle = 'rgba(30, 38, 48, 0.55)';
  for (let w = 0; w < 6; w++) {
    const wx = ux(0.76 + w * 0.04);
    if (wx < WING_TEX_W - 12) aCtx.fillRect(wx - 1.5, yTEUp - 16, 3, 14);
  }

  // =========================================================================
  // 5. LOWER WING SURFACE (y in [HALF_H .. WING_TEX_H])
  //    Clean satin underside with matching metallic LE, panel bays, & crisp flap/aileron hinge cuts!
  // =========================================================================
  const loGrad = aCtx.createLinearGradient(0, HALF_H, 0, WING_TEX_H);
  loGrad.addColorStop(0.0, '#d2d9e1');
  loGrad.addColorStop(0.14, '#c4ccd6');
  loGrad.addColorStop(0.72, '#bbc4cf');
  loGrad.addColorStop(1.0, '#b5bec9');
  aCtx.fillStyle = loGrad;
  aCtx.fillRect(0, HALF_H, WING_TEX_W, HALF_H);

  // Bare aluminum leading edge underside
  const loSlatY = vyLo(cfg.slatChord);
  const loLeGrad = aCtx.createLinearGradient(0, HALF_H, 0, loSlatY);
  loLeGrad.addColorStop(0.0, '#e8eef5');
  loLeGrad.addColorStop(1.0, '#b6c0cc');
  aCtx.fillStyle = loLeGrad;
  aCtx.fillRect(0, HALF_H, WING_TEX_W, loSlatY - HALF_H);
  rCtx.fillStyle = byteHex(0.22);
  rCtx.fillRect(0, HALF_H, WING_TEX_W, loSlatY - HALF_H);
  mCtx.fillStyle = byteHex(0.82);
  mCtx.fillRect(0, HALF_H, WING_TEX_W, (loSlatY - HALF_H) * 0.88);

  // Subtle underside wing-box panel grid & fuel access ovals
  drawSeamLine(aCtx, hCtx, rCtx, mCtx, 0, loSlatY, WING_TEX_W, loSlatY, {
    widthPx: 2.0,
    color: 'rgba(32, 42, 54, 0.65)',
    depth: 0.22,
    highlight: false,
  });
  for (let i = 1; i < numBays; i++) {
    const rx = ux(i / numBays);
    drawSeamLine(aCtx, hCtx, rCtx, mCtx, rx, loSlatY, rx, vyLo(0.75), {
      widthPx: 0.9,
      color: 'rgba(54, 64, 78, 0.20)',
      depth: 0.06,
      highlight: false,
    });
  }
  for (const seg of flapSegs) {
    drawSeamLine(aCtx, hCtx, rCtx, mCtx, ux(seg.u0), vyLo(seg.vHinge0), ux(seg.u1), vyLo(seg.vHinge1), {
      widthPx: 2.4,
      color: 'rgba(24, 32, 44, 0.78)',
      depth: 0.28,
      highlight: false,
    });
  }
  drawSeamLine(aCtx, hCtx, rCtx, mCtx, ailX0, vyLo(0.73), ailX1, vyLo(0.73), {
    widthPx: 2.4,
    color: 'rgba(24, 32, 44, 0.78)',
    depth: 0.28,
    highlight: false,
  });

  // Bake crisp tangent-space normal map from heightmap
  const normalCanvas = bakeNormalCanvasFromHeight(hgt.c, 2.2);

  const makeTex = (canvas, linear = false) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = linear ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    tex.flipY = false;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 16;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: makeTex(alb.c, false),
    normalMap: makeTex(normalCanvas, true),
    roughnessMap: makeTex(rgh.c, true),
    metalnessMap: makeTex(met.c, true),
    sampleColor: new THREE.Color(cfg.skinBase),
  };
}

/**
 * Splits a triangle polygon against plane `x = xConst` keeping interpolated world/local pos & normal.
 */
function splitPolyByPlaneX(poly, xConst) {
  const EPS = 1e-5;
  const n = poly.length;
  const d = new Float64Array(n);
  let hasPos = false;
  let hasNeg = false;
  for (let i = 0; i < n; i++) {
    const v = poly[i].wp[0] - xConst;
    d[i] = v;
    if (v > EPS) hasPos = true;
    else if (v < -EPS) hasNeg = true;
  }
  if (!hasNeg) return { pos: poly, neg: null };
  if (!hasPos) return { pos: null, neg: poly };

  const pos = [];
  const neg = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const vi = poly[i];
    const vj = poly[j];
    const di = d[i];
    const dj = d[j];
    if (di >= -EPS) pos.push(vi);
    if (di <= EPS) neg.push(vi);
    if ((di > EPS && dj < -EPS) || (di < -EPS && dj > EPS)) {
      const t = di / (di - dj);
      const lnx = vi.ln[0] + (vj.ln[0] - vi.ln[0]) * t;
      const lny = vi.ln[1] + (vj.ln[1] - vi.ln[1]) * t;
      const lnz = vi.ln[2] + (vj.ln[2] - vi.ln[2]) * t;
      const ll = Math.hypot(lnx, lny, lnz) || 1;
      const wnx = vi.wn[0] + (vj.wn[0] - vi.wn[0]) * t;
      const wny = vi.wn[1] + (vj.wn[1] - vi.wn[1]) * t;
      const wnz = vi.wn[2] + (vj.wn[2] - vi.wn[2]) * t;
      const wl = Math.hypot(wnx, wny, wnz) || 1;
      const mid = {
        wp: [
          vi.wp[0] + (vj.wp[0] - vi.wp[0]) * t,
          vi.wp[1] + (vj.wp[1] - vi.wp[1]) * t,
          vi.wp[2] + (vj.wp[2] - vi.wp[2]) * t,
        ],
        lp: [
          vi.lp[0] + (vj.lp[0] - vi.lp[0]) * t,
          vi.lp[1] + (vj.lp[1] - vi.lp[1]) * t,
          vi.lp[2] + (vj.lp[2] - vi.lp[2]) * t,
        ],
        wn: [wnx / wl, wny / wl, wnz / wl],
        ln: [lnx / ll, lny / ll, lnz / ll],
        uv: [vi.uv[0] + (vj.uv[0] - vi.uv[0]) * t, vi.uv[1] + (vj.uv[1] - vi.uv[1]) * t],
      };
      pos.push(mid);
      neg.push(mid);
    }
  }
  return {
    pos: pos.length >= 3 ? pos : null,
    neg: neg.length >= 3 ? neg : null,
  };
}

function fanTriangulate(poly, out) {
  if (!poly || poly.length < 3) return;
  const p0 = poly[0];
  for (let k = 1; k + 1 < poly.length; k++) {
    const p1 = poly[k];
    const p2 = poly[k + 1];
    const ax = p1.wp[0] - p0.wp[0], ay = p1.wp[1] - p0.wp[1], az = p1.wp[2] - p0.wp[2];
    const bx = p2.wp[0] - p0.wp[0], by = p2.wp[1] - p0.wp[1], bz = p2.wp[2] - p0.wp[2];
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
    if (cx * cx + cy * cy + cz * cz > 1e-11) out.push([p0, p1, p2]);
  }
}

function buildGeomFromVertTris(tris, uvOverrideFn = null) {
  const n = tris.length * 3;
  const pos = new Float32Array(n * 3);
  const norm = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  let k = 0;
  for (let t = 0; t < tris.length; t++) {
    const tri = tris[t];
    // Compute face normal side once per triangle so upper/lower wings never cross the UV seam
    const p0 = tri[0].wp, p1 = tri[1].wp, p2 = tri[2].wp;
    const e1x = p1[0] - p0[0], e1y = p1[1] - p0[1], e1z = p1[2] - p0[2];
    const e2x = p2[0] - p0[0], e2y = p2[1] - p0[1], e2z = p2[2] - p0[2];
    const fny = e1z * e2x - e1x * e2z;
    // Use vertex normal Y when available (robust against winding quirks), else face normal
    const wnSumY = tri[0].wn[1] + tri[1].wn[1] + tri[2].wn[1];
    const isUpper = Math.abs(wnSumY) > 1e-4 ? wnSumY >= 0 : fny >= 0;
    for (let c = 0; c < 3; c++) {
      const v = tri[c];
      pos[k * 3] = v.lp[0];
      pos[k * 3 + 1] = v.lp[1];
      pos[k * 3 + 2] = v.lp[2];
      norm[k * 3] = v.ln[0];
      norm[k * 3 + 1] = v.ln[1];
      norm[k * 3 + 2] = v.ln[2];
      const uvp = uvOverrideFn ? uvOverrideFn(v, isUpper) : v.uv;
      uv[k * 2] = uvp[0];
      uv[k * 2 + 1] = uvp[1];
      k++;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

/**
 * Boosts anisotropy on every existing texture on `wrapper` (fixes A320's default anisotropy=1!).
 */
function boostExistingTextureAnisotropy(wrapper, targetAniso = 12) {
  wrapper.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      for (const tex of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap]) {
        if (tex && tex.anisotropy < targetAniso) {
          tex.anisotropy = targetAniso;
          tex.needsUpdate = true;
        }
      }
    }
  });
}

/**
 * Main entry point: upgrades BOTH upper and lower main wing surfaces of an airliner to a
 * dedicated razor-sharp 2048x2048 PBR wing texture suite aligned 100% with the exact 3D wing
 * planform and `analyzeAirframeGeometry` control surfaces.
 *
 * Call this AFTER `applyAirlineLivery`, `detachFlapTrackFairings`, and `analyzeAirframeGeometry`,
 * and BEFORE `carveControlSurfaces` so carved flaps & ailerons inherit the crisp PBR wing material!
 */
export function upgradeAircraftWings(wrapper, aircraftId, size, {
  surfaces = null,
  fairingData = null,
  envMap = null,
  createMaterial = null,
} = {}) {
  const cfg = WING_CONFIGS[aircraftId];
  if (!cfg) return;

  // Ensure even models skipped by LiveryPainter (like A320) have sharp anisotropic filtering
  boostExistingTextureAnisotropy(wrapper, 12);

  wrapper.updateMatrixWorld(true);
  const planform = measureWingPlanform(wrapper, size, cfg);
  const { halfSpan, rootX, tipX, zLEFn, zTEFn, yTopFn, yBotFn } = planform;
  const wingZLim = size.z * 0.5 * 0.58;
  const spanW = Math.max(1.0, tipX - rootX);

  const pbr = paintWingPBRPack(aircraftId, cfg, planform, surfaces, fairingData);

  const matParams = {
    name: `WingPBR_${aircraftId}`,
    color: 0xffffff,
    map: pbr.map,
    normalMap: pbr.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: pbr.roughnessMap,
    roughness: 1.0, // modulated strictly by roughnessMap (0.15 slat .. 0.36 skin .. 0.56 Coroguard .. 0.90 seam)
    metalnessMap: pbr.metalnessMap,
    metalness: 1.0, // modulated strictly by metalnessMap (0.02 seam .. 0.23 skin .. 0.86 aluminum LE)
    clearcoat: cfg.clearcoat,
    clearcoatRoughness: cfg.clearcoatRoughness,
    ior: 1.50,
    envMap: envMap || null,
    envMapIntensity: cfg.envMapIntensity,
    shadowSide: THREE.BackSide,
  };

  const wingMat = createMaterial
    ? createMaterial(matParams)
    : new THREE.MeshPhysicalNodeMaterial(matParams);

  // Split planes along exact wing-root & wing-tip boundaries (and yehudi kink if present)
  // so UV mapping never skews or spills past the fuselage wall or onto vertical winglets!
  const splitXs = [-tipX, -rootX, rootX, tipX];
  // Add yehudi kink split if present
  const kinkSlice = surfaces?.flapSegments?.[0]?.outSlice;
  if (kinkSlice && kinkSlice.x > rootX + 0.5 && kinkSlice.x < tipX - 0.5) {
    splitXs.push(-kinkSlice.x, kinkSlice.x);
  }

  const meshes = [];
  wrapper.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
    if (obj.name.startsWith('WingPBR_')) return;
    meshes.push(obj);
  });

  const tmpP = new THREE.Vector3();
  const tmpN = new THREE.Vector3();

  const isWingTri = (tri) => {
    const p0 = tri[0].wp, p1 = tri[1].wp, p2 = tri[2].wp;
    const cx = (p0[0] + p1[0] + p2[0]) / 3;
    const cy = (p0[1] + p1[1] + p2[1]) / 3;
    const cz = (p0[2] + p1[2] + p2[2]) / 3;
    const ax = Math.abs(cx);
    if (ax < rootX - 0.02 || ax > tipX + 0.02 || cz > wingZLim) return false;

    const e1x = p1[0] - p0[0], e1y = p1[1] - p0[1], e1z = p1[2] - p0[2];
    const e2x = p2[0] - p0[0], e2y = p2[1] - p0[1], e2z = p2[2] - p0[2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-6) return false;
    const nyn = ny / len;

    // Must be primarily upward/downward wing skin (rejects vertical winglets/fences/pylons/nacelle sides!)
    if (Math.abs(nyn) < 0.62) return false;

    const zLE = zLEFn(ax);
    const zTE = zTEFn(ax);
    if (zTE - zLE < 0.5) return false;
    if (cz < zLE - 0.25 || cz > zTE + 0.30) return false;

    const yTop = yTopFn(ax);
    const yBot = yBotFn(ax);
    const thick = Math.max(0.18, yTop - yBot);

    if (nyn > 0) {
      // Aft of 40% chord there are no under-wing nacelles, so allow generous camber drop (catches thick A350 inboard flaps!)
      const cPos = (cz - zLE) / Math.max(0.25, zTE - zLE);
      const dropAllow = cPos >= 0.40 ? Math.max(1.65, thick * 1.15) : Math.max(0.55, thick * 0.72);
      return cy >= yTop - dropAllow && cy <= yTop + 0.38;
    }
    // Strictly reject bottom of under-wing engine nacelle & flap-track fairings
    return cy >= yBot - 0.22 && cy <= yTop + 0.12;
  };

  const computeWingUV = (v, isUpper) => {
    const ax = Math.abs(v.wp[0]);
    const z = v.wp[2];
    const zLE = zLEFn(ax);
    const zTE = zTEFn(ax);
    const u = clamp((ax - rootX) / spanW, 0.002, 0.998);
    const cFrac = clamp((z - zLE) / Math.max(0.25, zTE - zLE), 0.002, 0.998);
    // flipY = false: y=0 in canvas is v=0 (Upper wing in v=[0..0.5], Lower wing in v=[0.5..1.0])
    const vCoord = isUpper ? cFrac * 0.498 : 0.502 + cFrac * 0.496;
    return [u, vCoord];
  };

  for (const mesh of meshes) {
    const geom = mesh.geometry;
    const posAttr = geom.attributes.position;
    const normAttr = geom.attributes.normal || null;
    const uvAttr = geom.attributes.uv || null;
    const idxAttr = geom.index;
    const matWorld = mesh.matrixWorld;
    const normalMat = new THREE.Matrix3().getNormalMatrix(matWorld);

    const vCount = posAttr.count;
    const verts = new Array(vCount);
    let hasPotentialWing = false;
    for (let i = 0; i < vCount; i++) {
      const lx = posAttr.getX(i), ly = posAttr.getY(i), lz = posAttr.getZ(i);
      tmpP.set(lx, ly, lz).applyMatrix4(matWorld);
      if (Math.abs(tmpP.x) >= rootX && tmpP.z <= wingZLim) hasPotentialWing = true;
      let lnx = 0, lny = 1, lnz = 0;
      let wnx = 0, wny = 1, wnz = 0;
      if (normAttr) {
        lnx = normAttr.getX(i); lny = normAttr.getY(i); lnz = normAttr.getZ(i);
        tmpN.set(lnx, lny, lnz).applyMatrix3(normalMat).normalize();
        wnx = tmpN.x; wny = tmpN.y; wnz = tmpN.z;
      }
      verts[i] = {
        wp: [tmpP.x, tmpP.y, tmpP.z],
        lp: [lx, ly, lz],
        wn: [wnx, wny, wnz],
        ln: [lnx, lny, lnz],
        uv: uvAttr ? [uvAttr.getX(i), uvAttr.getY(i)] : [0.5, 0.5],
      };
    }
    if (!hasPotentialWing) continue;

    const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(vCount / 3);
    const getIdx = idxAttr ? (k) => idxAttr.getX(k) : (k) => k;

    // Collect candidate triangles touching the wing span envelope
    let workTris = [];
    const keptTris = [];
    for (let t = 0; t < triCount; t++) {
      const tri = [verts[getIdx(t * 3)], verts[getIdx(t * 3 + 1)], verts[getIdx(t * 3 + 2)]];
      const maxAbsX = Math.max(Math.abs(tri[0].wp[0]), Math.abs(tri[1].wp[0]), Math.abs(tri[2].wp[0]));
      const minZ = Math.min(tri[0].wp[2], tri[1].wp[2], tri[2].wp[2]);
      if (maxAbsX >= rootX - 0.1 && minZ <= wingZLim) {
        // Check rough vertical/normal relevance before splitting so fuselage/nacelles stay untouched
        if (isWingTri(tri)) {
          workTris.push(tri);
        } else {
          // Could be a large wing triangle straddling rootX/tipX -> check if any vertex lies in wing box
          const p0 = tri[0].wp, p1 = tri[1].wp, p2 = tri[2].wp;
          const e1x = p1[0] - p0[0], e1y = p1[1] - p0[1], e1z = p1[2] - p0[2];
          const e2x = p2[0] - p0[0], e2y = p2[1] - p0[1], e2z = p2[2] - p0[2];
          const nx = e1y * e2z - e1z * e2y;
          const ny = e1z * e2x - e1x * e2z;
          const nz = e1x * e2y - e1y * e2x;
          const len = Math.hypot(nx, ny, nz);
          const nyn = len > 1e-6 ? ny / len : 0;
          const crossesRootOrTip = splitXs.some((sx) =>
            (Math.min(p0[0], p1[0], p2[0]) < sx - 0.01 && Math.max(p0[0], p1[0], p2[0]) > sx + 0.01),
          );
          if (crossesRootOrTip && Math.abs(nyn) >= 0.62) {
            workTris.push(tri);
          } else {
            keptTris.push(tri);
          }
        }
      } else {
        keptTris.push(tri);
      }
    }

    if (workTris.length === 0) continue;

    // Split candidate wing triangles cleanly at rootX / kinkX / tipX planes
    for (const sx of splitXs) {
      const next = [];
      for (let t = 0; t < workTris.length; t++) {
        const { pos, neg } = splitPolyByPlaneX(workTris[t], sx);
        if (pos) fanTriangulate(pos, next);
        if (neg) fanTriangulate(neg, next);
      }
      workTris = next;
    }

    // Final exact classification after splitting
    const wingTris = [];
    for (let t = 0; t < workTris.length; t++) {
      if (isWingTri(workTris[t])) wingTris.push(workTris[t]);
      else keptTris.push(workTris[t]);
    }

    if (wingTris.length === 0) continue;

    // Rebuild original mesh with wing triangles removed
    const origGeo = buildGeomFromVertTris(keptTris, null);
    geom.dispose();
    mesh.geometry = origGeo;

    // Spawn sibling WingPBR mesh preserving exact local transform & shadow flags
    const wingGeo = buildGeomFromVertTris(wingTris, computeWingUV);
    const wingMesh = new THREE.Mesh(wingGeo, wingMat);
    wingMesh.name = `WingPBR_${aircraftId}_${mesh.name || 'Wing'}`;
    wingMesh.position.copy(mesh.position);
    wingMesh.quaternion.copy(mesh.quaternion);
    wingMesh.scale.copy(mesh.scale);
    wingMesh.castShadow = mesh.castShadow;
    wingMesh.receiveShadow = mesh.receiveShadow;
    mesh.parent.add(wingMesh);
  }

  // Update sampled wingSkinMat (used for hidden spoiler wells/reversers) to match crisp new wing grey
  if (surfaces?.materials?.wingSkinMat) {
    const wm = surfaces.materials.wingSkinMat;
    wm.color.copy(pbr.sampleColor);
    wm.roughness = cfg.roughBase;
    wm.metalness = cfg.metalBase;
    wm.envMapIntensity = cfg.envMapIntensity;
    wm.needsUpdate = true;
  }

  wrapper.updateMatrixWorld(true);
}
