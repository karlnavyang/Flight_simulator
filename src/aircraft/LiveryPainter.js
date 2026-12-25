import * as THREE from 'three/webgpu';
import airChinaPhoenixUrl from './liveries/air_china_phoenix.jpg';
import qatarOryxUrl from './liveries/qatar_oryx.jpg';
import aaFlightSymbolUrl from './liveries/aa_flight_symbol.jpg';
import chinaSouthernKapokUrl from './liveries/china_southern_kapok.png';
import chinaSouthernWordmarkUrl from './liveries/china_southern_wordmark.png';
import {
  AIRLINE_PRESETS,
  AIRLINE_PRESET_MAP,
  buildUnifiedLiveryPack,
  getPresetAirlines,
  getPresetAirlineById,
  isAirlinerWithLiveries,
} from './ParametricLiveryEngine.js';

export { AIRLINE_PRESETS, getPresetAirlines, getPresetAirlineById, isAirlinerWithLiveries };

const TEX_SIZE = 2048;
const LOGICAL = 1024;
const SCALE = TEX_SIZE / LOGICAL; // 2x retina vector rendering

// Cached pre-processed alpha-masked emblem canvases
const emblemCache = new Map();

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = url;
  });
}

/**
 * Extracts a crisp, zero-artifact anti-aliased RGBA emblem canvas from a solid-background asset.
 * mode:
 *  - 'air_china_red': red logo on pure white -> solid #e60012 RGB with smooth alpha (zero JPEG halos)
 *  - 'qatar_oryx_mask': light silver-grey logo on deep burgundy -> tintable RGBA mask
 *  - 'aa_symbol': multicolor red/white/blue Flight Symbol on flat #d0d6df silver-grey -> clean transparent cutout
 */
async function getProcessedEmblem(cacheKey, url, mode, tintRgb = null) {
  if (emblemCache.has(cacheKey)) return emblemCache.get(cacheKey);
  const img = await loadImage(url);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  if (mode === 'air_china_red') {
    const tr = tintRgb ? tintRgb[0] : 230;
    const tg = tintRgb ? tintRgb[1] : 0;
    const tb = tintRgb ? tintRgb[2] : 18;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      // White background has g~255, b~255; red emblem has low g,b and high r
      const nonWhite = 255 - (g + b) * 0.5;
      const alpha = Math.max(0, Math.min(1, (nonWhite - 24) / 185));
      d[i] = tr;
      d[i + 1] = tg;
      d[i + 2] = tb;
      d[i + 3] = Math.round(alpha * 255);
    }
  } else if (mode === 'qatar_oryx_mask') {
    const tr = tintRgb ? tintRgb[0] : 210;
    const tg = tintRgb ? tintRgb[1] : 214;
    const tb = tintRgb ? tintRgb[2] : 220;
    for (let i = 0; i < d.length; i += 4) {
      const g = d[i + 1];
      // Deep burgundy background has g <= 18; light silver-grey Oryx has g >= 180
      const alpha = Math.max(0, Math.min(1, (g - 22) / 160));
      d[i] = tr;
      d[i + 1] = tg;
      d[i + 2] = tb;
      d[i + 3] = Math.round(alpha * 255);
    }
  } else if (mode === 'csn_kapok_red') {
    const tr = tintRgb ? tintRgb[0] : 230;
    const tg = tintRgb ? tintRgb[1] : 0;
    const tb = tintRgb ? tintRgb[2] : 45;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], b = d[i + 2];
      // Sky-blue background has r~0, b~200 (r-b ~ -200); crimson kapok has r~230, b~45 (r-b ~ +185)
      const alpha = Math.max(0, Math.min(1, (r - b + 35) / 205));
      d[i] = tr;
      d[i + 1] = tg;
      d[i + 2] = tb;
      d[i + 3] = Math.round(alpha * 255);
    }
  } else if (mode === 'aa_symbol') {
    // Sample exact background RGB from top-left corner (8,8)
    const bgIdx = (8 * w + 8) * 4;
    const bgR = d[bgIdx], bgG = d[bgIdx + 1], bgB = d[bgIdx + 2];
    for (let i = 0; i < d.length; i += 4) {
      const dr = d[i] - bgR;
      const dg = d[i + 1] - bgG;
      const db = d[i + 2] - bgB;
      const dist = Math.hypot(dr, dg, db);
      const alpha = Math.max(0, Math.min(1, (dist - 16) / 24));
      d[i + 3] = Math.round(alpha * 255);
    }
  }

  ctx.putImageData(imgData, 0, 0);
  emblemCache.set(cacheKey, c);
  return c;
}

function createHiResCanvas(baseImage = null, size = TEX_SIZE) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (baseImage) {
    ctx.drawImage(baseImage, 0, 0, size, size);
  }
  const s = size / LOGICAL;
  ctx.scale(s, s); // All drawing coordinates use exact 0..1024 UV space
  return { canvas, ctx, scale: s };
}

function makeCanvasTexture(canvas, { linear = false, anisotropy = 12 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = linear ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  tex.flipY = false; // glTF UV convention
  tex.anisotropy = anisotropy;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Converts a grayscale heightmap canvas into a tangent-space PBR Normal Map canvas
 * using a 3x3 Sobel gradient operator for crisp riveted seams, door gaskets & recessed windows.
 */
function bakeNormalCanvasFromHeight(heightCanvas, strength = 1.65) {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const hCtx = heightCanvas.getContext('2d', { willReadFrequently: true });
  const src = hCtx.getImageData(0, 0, w, h).data;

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
 * Splits starboard (x > 0) fuselage triangles from a shared-UV mesh into a sibling mesh
 * using a dedicated right-side material so fuselage titles/logos read left-to-right on BOTH sides.
 */
function splitStarboardFuselageMesh(wrapper, size, rightMaterial, uvFilterFn) {
  wrapper.updateMatrixWorld(true);
  const targets = [];
  wrapper.traverse((obj) => {
    if (obj.isMesh && obj.geometry?.attributes?.position && obj.geometry?.attributes?.uv) {
      targets.push(obj);
    }
  });

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const maxFuseX = size.x * 0.14;
  const maxFuseY = size.y * 0.62;

  for (const mesh of targets) {
    const geom = mesh.geometry;
    const pos = geom.attributes.position;
    const uv = geom.attributes.uv;
    const idxAttr = geom.index;
    const triCount = idxAttr ? idxAttr.count / 3 : pos.count / 3;
    const getIdx = idxAttr ? (k) => idxAttr.getX(k) : (k) => k;
    const matWorld = mesh.matrixWorld;

    const mainIndices = [];
    const rightIndices = [];

    for (let t = 0; t < triCount; t++) {
      const i0 = getIdx(t * 3);
      const i1 = getIdx(t * 3 + 1);
      const i2 = getIdx(t * 3 + 2);
      a.fromBufferAttribute(pos, i0).applyMatrix4(matWorld);
      b.fromBufferAttribute(pos, i1).applyMatrix4(matWorld);
      c.fromBufferAttribute(pos, i2).applyMatrix4(matWorld);
      const cx = (a.x + b.x + c.x) / 3;
      const cy = (a.y + b.y + c.y) / 3;
      const cu = (uv.getX(i0) + uv.getX(i1) + uv.getX(i2)) / 3;
      const cv = (uv.getY(i0) + uv.getY(i1) + uv.getY(i2)) / 3;

      if (cx > 0.001 && cx < maxFuseX && cy < maxFuseY && uvFilterFn(cu, cv)) {
        rightIndices.push(i0, i1, i2);
      } else {
        mainIndices.push(i0, i1, i2);
      }
    }

    if (rightIndices.length === 0) continue;

    geom.setIndex(mainIndices);

    const rightGeom = new THREE.BufferGeometry();
    for (const [attrName, attr] of Object.entries(geom.attributes)) {
      rightGeom.setAttribute(attrName, attr);
    }
    rightGeom.setIndex(rightIndices);

    const rightMesh = new THREE.Mesh(rightGeom, rightMaterial);
    rightMesh.name = `${mesh.name}_StarboardLivery`;
    rightMesh.position.copy(mesh.position);
    rightMesh.quaternion.copy(mesh.quaternion);
    rightMesh.scale.copy(mesh.scale);
    rightMesh.castShadow = mesh.castShadow;
    rightMesh.receiveShadow = mesh.receiveShadow;
    mesh.parent.add(rightMesh);
  }
}

function drawOvalWindow(ctx, cx, cy, rx, ry, borderCol = 'rgba(128, 140, 155, 0.78)') {
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx + 0.6, ry + 0.6, 0, 0, Math.PI * 2);
  ctx.fillStyle = borderCol;
  ctx.fill();

  const g = ctx.createLinearGradient(cx, cy - ry, cx, cy + ry);
  g.addColorStop(0.0, '#0f1b29');
  g.addColorStop(0.55, '#1d3249');
  g.addColorStop(1.0, '#36587a');
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(cx - rx * 0.16, cy - ry * 0.28, rx * 0.52, ry * 0.25, -0.12, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(215, 236, 255, 0.30)';
  ctx.fill();
  ctx.restore();
}

function drawDoor(ctx, x, y, w, h, strokeCol = 'rgba(84, 96, 112, 0.80)', upsideDown = false) {
  ctx.save();
  const r = Math.min(w * 0.28, 3.4);
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - h / 2, w, h, r);
  ctx.strokeStyle = strokeCol;
  ctx.lineWidth = 1.05;
  ctx.stroke();

  ctx.beginPath();
  ctx.roundRect(x - w / 2 + 1.4, y - h / 2 + 1.4, w - 2.8, h - 2.8, Math.max(1, r - 0.8));
  ctx.strokeStyle = 'rgba(130, 142, 156, 0.25)';
  ctx.lineWidth = 0.5;
  ctx.stroke();

  const wy = upsideDown ? y + h * 0.22 : y - h * 0.22;
  drawOvalWindow(ctx, x, wy, Math.max(1.2, w * 0.13), Math.max(1.7, h * 0.085), strokeCol);

  ctx.fillStyle = 'rgba(110, 122, 136, 0.78)';
  ctx.fillRect(x - w * 0.22, y - 0.65, w * 0.44, 1.3);
  ctx.fillStyle = 'rgba(205, 32, 44, 0.78)';
  ctx.fillRect(x - w * 0.12, upsideDown ? y - h * 0.34 : y + h * 0.31, w * 0.24, 1.0);
  ctx.restore();
}

function drawFuselagePanelSeams(ctx, xStart, xEnd, yTop, yBot, stepX = 56, alpha = 0.12) {
  ctx.save();
  ctx.strokeStyle = `rgba(85, 96, 112, ${alpha})`;
  ctx.lineWidth = 0.55;
  for (let x = xStart; x <= xEnd; x += stepX) {
    ctx.beginPath();
    ctx.moveTo(x, yTop);
    ctx.lineTo(x, yBot);
    ctx.stroke();
  }
  ctx.restore();
}

function drawUSFlag(ctx, x, y, w, h) {
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#b22234';
  for (let i = 0; i < 7; i++) {
    ctx.fillRect(x, y + (i * 2 * h) / 13, w, h / 13);
  }
  ctx.fillStyle = '#1b3668';
  ctx.fillRect(x, y, w * 0.42, (h * 7) / 13);
  ctx.fillStyle = '#ffffff';
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) {
      ctx.fillRect(x + w * (0.045 + c * 0.092), y + h * (0.065 + r * 0.155), w * 0.032, h * 0.055);
    }
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.lineWidth = 0.35;
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}

function drawChinaFlag(ctx, x, y, w, h) {
  ctx.save();
  ctx.fillStyle = '#de2910';
  ctx.fillRect(x, y, w, h);

  const drawStar = (cx, cy, r, rot = 0) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const a1 = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
      const a2 = a1 + Math.PI / 5;
      if (i === 0) ctx.moveTo(Math.cos(a1) * r, Math.sin(a1) * r);
      else ctx.lineTo(Math.cos(a1) * r, Math.sin(a1) * r);
      ctx.lineTo(Math.cos(a2) * r * 0.382, Math.sin(a2) * r * 0.382);
    }
    ctx.closePath();
    ctx.fillStyle = '#ffde00';
    ctx.fill();
    ctx.restore();
  };

  drawStar(x + w * 0.167, y + h * 0.25, h * 0.155, 0);
  drawStar(x + w * 0.333, y + h * 0.10, h * 0.055, -0.4);
  drawStar(x + w * 0.400, y + h * 0.20, h * 0.055, -0.15);
  drawStar(x + w * 0.400, y + h * 0.35, h * 0.055, 0.2);
  drawStar(x + w * 0.333, y + h * 0.45, h * 0.055, 0.45);

  ctx.strokeStyle = 'rgba(0,0,0,0.18)';
  ctx.lineWidth = 0.35;
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}

function drawQatarFlag(ctx, x, y, w, h) {
  ctx.save();
  ctx.fillStyle = '#8a1538';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w * 0.28, y);
  const teeth = 9;
  for (let i = 0; i < teeth; i++) {
    const yMid = y + ((i + 0.5) * h) / teeth;
    const yEnd = y + ((i + 1) * h) / teeth;
    ctx.lineTo(x + w * 0.38, yMid);
    ctx.lineTo(x + w * 0.28, yEnd);
  }
  ctx.lineTo(x, y + h);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.20)';
  ctx.lineWidth = 0.35;
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}

function drawOneworldBadge(ctx, cx, cy, r) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = '#1b2b65';
  ctx.fill();
  ctx.strokeStyle = '#e8edf4';
  ctx.lineWidth = 0.65;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.52, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.65)';
  ctx.lineWidth = 0.55;
  ctx.stroke();
  ctx.restore();
}

function drawStarAllianceBadge(ctx, cx, cy, r) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = '#1f2937';
  for (let i = 0; i < 5; i++) {
    ctx.save();
    ctx.rotate((i * 2 * Math.PI) / 5);
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.22);
    ctx.lineTo(r * 0.28, -r * 0.96);
    ctx.lineTo(-r * 0.12, -r * 0.62);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

// ============================================================================
// 1. BOEING 787-9 DREAMLINER — AMERICAN AIRLINES (美国航空 · N820AL)
// ============================================================================

/**
 * Paints the EXACT real-world post-2013 FutureBrand American Airlines Boeing 787-9 tail fin!
 * Exact structure verified against real N820AL B787-9 tail:
 *  - Full height (Y = 561..696): 11 alternating horizontal bands of layered RED & pearl-WHITE/SILVER-GREY
 *    (starting RED at top trailing tip, ending RED at dorsal root; every white stripe has a crisp
 *     white upper half + silver-grey lower half, every red stripe has deep-red/crimson metallic gradient).
 *  - Upper-Left Diagonal Swept Wedge (parallel to fin leading edge, extending from top tip down 73% of fin):
 *    filled with 11 stacked horizontal multi-tone metallic BLUE gradient bars (deep navy -> royal -> sky blue)!
 *  - Satin aluminum leading edge strip + crisp rudder outline.
 */
function drawAATailFin(ctx, shiftX) {
  const x0 = 660 + shiftX;
  const y0 = 545;
  const w = 200;
  const h = 158;

  // Exact mapped fin quad for B787 (FIN R: shiftX=0, FIN L: shiftX=155)
  const finTop = 561;
  const finBot = 695;
  const finH = finBot - finTop; // 134 px

  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, y0, w, h);
  ctx.clip();

  // 1. Draw 11 alternating horizontal RED & WHITE/SILVER stripes across the full fin height (top -> bottom)
  //    Order: R, W, R, W, R, W, R, W, R, W, R (exact real-world AA 2013 tail stripe rhythm!)
  const numStripes = 11;
  const bandH = finH / numStripes;

  for (let i = 0; i < numStripes; i++) {
    const yA = finTop + i * bandH;
    const isRed = i % 2 === 0;
    if (isRed) {
      // Multi-tone 3D crimson-red metallic ribbon gradient (darker top/bottom edge, vibrant glowing center)
      const rg = ctx.createLinearGradient(0, yA, 0, yA + bandH);
      rg.addColorStop(0.0, '#a30c23');
      rg.addColorStop(0.45, '#dd1533');
      rg.addColorStop(0.72, '#e61c3a');
      rg.addColorStop(1.0, '#b00e26');
      ctx.fillStyle = rg;
      ctx.fillRect(x0 - 15, yA - 0.3, w + 30, bandH + 0.7);

      // Subtle horizontal glossy sweep across fin chord
      const hg = ctx.createLinearGradient(x0, 0, x0 + w, 0);
      hg.addColorStop(0.0, 'rgba(0,0,0,0.12)');
      hg.addColorStop(0.55, 'rgba(255,255,255,0.12)');
      hg.addColorStop(1.0, 'rgba(0,0,0,0.10)');
      ctx.fillStyle = hg;
      ctx.fillRect(x0 - 15, yA - 0.3, w + 30, bandH + 0.7);
    } else {
      // Signature AA two-tone pearl-white upper half + cool silver-grey lower half!
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(x0 - 15, yA - 0.3, w + 30, bandH * 0.50 + 0.5);
      const sg = ctx.createLinearGradient(x0, 0, x0 + w, 0);
      sg.addColorStop(0.0, '#cfd6df');
      sg.addColorStop(0.55, '#dce2ea');
      sg.addColorStop(1.0, '#c6ced8');
      ctx.fillStyle = sg;
      ctx.fillRect(x0 - 15, yA + bandH * 0.50, w + 30, bandH * 0.50 + 0.5);
    }
  }

  // Extend top red & bottom red into bleed margin cleanly
  ctx.fillStyle = '#c4112c';
  ctx.fillRect(x0 - 15, y0, w + 30, finTop - y0 + 1);
  ctx.fillRect(x0 - 15, finBot - 0.5, w + 30, y0 + h - finBot + 2);

  // 2. Upper-Left Swept Diagonal BLUE Field (top tip down to stripe #8 = ~73% height, matching exact real AA tail!)
  //    Exact fin corners: topLead=(824+s, 563), topTrail=(858+s, 563), botLead=(706+s, 688), botTrail=(811+s, 693)
  const blueBotY = finTop + bandH * 8; // Ends cleanly right on top of the lower white+red bands!
  const cutTopX = 838 + shiftX;        // ~42% across top tip (leaves red/white on trailing upper tip!)
  const cutBotX = 768 + shiftX;        // Swept diagonal boundary parallel to fin leading edge!

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x0 - 20, y0);
  ctx.lineTo(cutTopX + 10, y0);
  ctx.lineTo(cutTopX, finTop);
  ctx.lineTo(cutBotX, blueBotY);
  ctx.lineTo(x0 - 20, blueBotY);
  ctx.closePath();
  ctx.clip();

  // Stacked horizontal multi-tone metallic BLUE gradient bars (16 crisp half-height blue ribbons!)
  const numBlueBars = 14;
  const blueBarH = (blueBotY - (finTop - 8)) / numBlueBars;
  for (let b = 0; b < numBlueBars; b++) {
    const yA = finTop - 8 + b * blueBarH;
    const isBright = b % 2 === 1;
    const bg = ctx.createLinearGradient(x0 + 30, 0, cutTopX + 10, 0);
    if (isBright) {
      bg.addColorStop(0.0, '#0056a8');
      bg.addColorStop(0.45, '#0b86e0');
      bg.addColorStop(0.80, '#1fa0f5');
      bg.addColorStop(1.0, '#0062bd');
    } else {
      bg.addColorStop(0.0, '#002354');
      bg.addColorStop(0.48, '#003b7a');
      bg.addColorStop(0.85, '#00529e');
      bg.addColorStop(1.0, '#002b63');
    }
    ctx.fillStyle = bg;
    ctx.fillRect(x0 - 20, yA - 0.3, w + 40, blueBarH + 0.7);
  }
  ctx.restore();

  // Subtle metallic highlight along the diagonal blue/red split seam
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(cutTopX, finTop);
  ctx.lineTo(cutBotX, blueBotY);
  ctx.stroke();

  // 3. Crisp Rudder Hinge Seam Line (authentic B787 rudder geometry)
  ctx.strokeStyle = 'rgba(30, 40, 56, 0.32)';
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  ctx.moveTo(778 + shiftX, 688);
  ctx.lineTo(840 + shiftX, 564);
  ctx.stroke();

  ctx.restore();
}

function paintAmericanB787Canvas(baseImage, aaSymbolCanvas, isStarboard = false) {
  const { canvas, ctx } = createHiResCanvas(baseImage);

  // 1. GEnx-1B Engine Nacelles: Silver Mica with polished chrome intake lip & rear chevrons
  const engGrad = ctx.createLinearGradient(0, 198, 0, 326);
  engGrad.addColorStop(0.0, '#d8dee6');
  engGrad.addColorStop(0.45, '#c7cfd9');
  engGrad.addColorStop(0.85, '#b6bfc9');
  engGrad.addColorStop(1.0, '#a6b0bd');
  ctx.fillStyle = engGrad;
  ctx.fillRect(2, 198, 76, 128);
  const lipGrad = ctx.createLinearGradient(0, 198, 0, 212);
  lipGrad.addColorStop(0.0, '#eef2f7');
  lipGrad.addColorStop(0.5, '#b5bfcb');
  lipGrad.addColorStop(1.0, '#8894a2');
  ctx.fillStyle = lipGrad;
  ctx.fillRect(2, 198, 76, 12);
  ctx.fillStyle = '#929cab';
  ctx.beginPath();
  ctx.moveTo(2, 326);
  for (let x = 2; x <= 78; x += 9.5) {
    ctx.lineTo(x + 4.75, 317);
    ctx.lineTo(x + 9.5, 326);
  }
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#cbd2dc';
  ctx.fillRect(80, 234, 154, 165);
  ctx.fillStyle = '#bec6d1';
  ctx.fillRect(160, 392, 74, 82);

  // 2. Tail Fin Leading Edge Metal Strip (satin aluminum)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(555, 675);
  ctx.lineTo(685, 495);
  ctx.lineTo(725, 515);
  ctx.lineTo(605, 690);
  ctx.closePath();
  ctx.fillStyle = '#cbd2db';
  ctx.fill();
  ctx.restore();

  // 3. Vertical Stabilizer (FIN R & FIN L) — Exact Real-World 2013 American Airlines Tail!
  drawAATailFin(ctx, 0);   // FIN R (Starboard)
  drawAATailFin(ctx, 155); // FIN L (Port)

  // 4. Wings & Horizontal Stabilizers: clean Boeing 787 light grey composite preserving panel lines
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.fillStyle = 'rgba(34, 38, 44, 0.45)';
  ctx.fillRect(295, 0, 729, 496);
  ctx.fillRect(225, 445, 300, 260);
  ctx.restore();

  // 5. Fuselage — American Airlines Iconic "Silver Mica"
  const fuseGrad = ctx.createLinearGradient(0, 710, 0, 862);
  fuseGrad.addColorStop(0.0, '#d8dde5');
  fuseGrad.addColorStop(0.26, '#ced4dd');
  fuseGrad.addColorStop(0.56, '#c2c9d4');
  fuseGrad.addColorStop(0.84, '#aeb7c4');
  fuseGrad.addColorStop(1.0, '#a0aab8');
  ctx.fillStyle = fuseGrad;
  ctx.fillRect(0, 700, 1024, 324);

  ctx.fillStyle = '#aab3c0';
  ctx.fillRect(400, 855, 250, 169);

  drawFuselagePanelSeams(ctx, 50, 960, 718, 845, 62, 0.14);

  ctx.strokeStyle = 'rgba(88, 98, 112, 0.46)';
  ctx.lineWidth = 0.95;
  ctx.beginPath();
  ctx.moveTo(27, 760);
  ctx.quadraticCurveTo(22, 795, 29, 835);
  ctx.stroke();

  // 6. Crisp Boeing 787 Large Oval Passenger Windows & 3 Main Doors
  for (let i = 0; i < 13; i++) {
    drawOvalWindow(ctx, 158 + i * 11.4, 771, 3.1, 4.4);
  }
  for (let i = 0; i < 35; i++) {
    drawOvalWindow(ctx, 374 + i * 10.65, 771, 3.1, 4.4);
  }
  drawDoor(ctx, 117, 774, 18, 34);
  drawDoor(ctx, 334, 774, 18, 34);
  drawDoor(ctx, 764, 774, 18, 34);

  // 7. Prominent Real-World "American" Wordmark + Verified Official Flight Symbol (RED top, WHITE eagle, BLUE bottom!)
  const drawWordmarkAndSymbol = () => {
    ctx.font = '600 32px "Segoe UI", "Helvetica Neue", Arial, sans-serif';
    ctx.fillStyle = '#434b56';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText('American', 136, 749);
    if (aaSymbolCanvas) {
      ctx.drawImage(aaSymbolCanvas, 276, 718, 56, 56);
    }
  };

  if (!isStarboard) {
    drawWordmarkAndSymbol();
    drawUSFlag(ctx, 84, 764, 18, 10.5);
    drawOneworldBadge(ctx, 134, 772, 4.4);
    ctx.font = '700 8px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#424b56';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText('N820AL', 804, 764);
    ctx.font = '600 5.8px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#535d69';
    ctx.fillText('BOEING 787-8', 60, 785);
  } else {
    ctx.save();
    ctx.translate(232, 0);
    ctx.scale(-1, 1);
    ctx.translate(-232, 0);
    drawWordmarkAndSymbol();
    ctx.restore();

    ctx.save();
    ctx.translate(93, 0);
    ctx.scale(-1, 1);
    ctx.translate(-93, 0);
    drawUSFlag(ctx, 84, 764, 18, 10.5);
    ctx.restore();

    drawOneworldBadge(ctx, 134, 772, 4.4);

    ctx.save();
    ctx.translate(822, 0);
    ctx.scale(-1, 1);
    ctx.translate(-822, 0);
    ctx.font = '700 8px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#424b56';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText('N820AL', 822, 764);
    ctx.restore();
  }

  return canvas;
}

// ============================================================================
// 2. AIRBUS A380-800 — QATAR AIRWAYS (卡塔尔航空 · A7-APA)
// ============================================================================

function drawQatarOryxStamp(ctx, oryxCanvas, cx, cy, size, rotRad = -0.14, alpha = 1.0) {
  if (!oryxCanvas) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(cx, cy);
  ctx.rotate(rotRad);
  ctx.drawImage(oryxCanvas, -size * 0.5, -size * 0.5, size, size);
  ctx.restore();
}

function paintQatarA380Canvas(baseImage, oryxSilver, oryxBurgundy, oryxGhost, isStarboard = false) {
  const { canvas, ctx } = createHiResCanvas(baseImage);

  const BURGUNDY = '#5c0632';
  const BURGUNDY_DEEP = '#460425';
  const UPPER_GREY_TOP = '#d8dadd';
  const UPPER_GREY_MID = '#cfd2d6';
  const BELLY_WHITE = '#f6f8fa';

  // 1. All 4 GP7200 Engine Nacelles — Light Pearl Grey + metallic intake lip + verified miniature Burgundy Oryx
  const engGrad = ctx.createLinearGradient(138, 18, 138, 128);
  engGrad.addColorStop(0.0, '#e3e5e8');
  engGrad.addColorStop(0.50, '#d5d8dc');
  engGrad.addColorStop(1.0, '#c6cacf');
  ctx.fillStyle = engGrad;
  ctx.fillRect(138, 20, 146, 108);
  ctx.fillStyle = '#aeb5bf';
  ctx.fillRect(138, 20, 7, 108);
  drawQatarOryxStamp(ctx, oryxBurgundy, 208, 72, 40, -0.05, 0.96);

  // 2. Wingtip Fences -> Authentic QR Burgundy
  ctx.fillStyle = BURGUNDY;
  ctx.fillRect(245, 315, 108, 78);

  // 3. Vertical Stabilizer Side R (upper right: X:791..999, Y:15..186)
  ctx.save();
  ctx.fillStyle = UPPER_GREY_MID;
  ctx.fillRect(675, 175, 120, 145);
  const finGradR = ctx.createLinearGradient(760, 10, 995, 310);
  finGradR.addColorStop(0.0, '#6a0a3b');
  finGradR.addColorStop(0.50, BURGUNDY);
  finGradR.addColorStop(1.0, BURGUNDY_DEEP);
  ctx.fillStyle = finGradR;
  ctx.beginPath();
  ctx.moveTo(925, 0);
  ctx.lineTo(1024, 0);
  ctx.lineTo(1024, 322);
  ctx.lineTo(682, 322);
  ctx.quadraticCurveTo(738, 245, 795, 172);
  ctx.closePath();
  ctx.fill();
  // Exact real-world Qatar Airways Arabian Oryx centered cleanly inside FIN R (horns sweeping parallel to fin!)
  drawQatarOryxStamp(ctx, oryxSilver, 916, 118, 152, -0.15, 0.98);
  ctx.restore();

  // 4. Vertical Stabilizer Side L (middle right: X:794..1003, Y:279..450)
  ctx.save();
  const finGradL = ctx.createLinearGradient(760, 265, 995, 458);
  finGradL.addColorStop(0.0, '#6a0a3b');
  finGradL.addColorStop(0.50, BURGUNDY);
  finGradL.addColorStop(1.0, BURGUNDY_DEEP);
  ctx.fillStyle = finGradL;
  ctx.beginPath();
  ctx.moveTo(925, 255);
  ctx.lineTo(1024, 255);
  ctx.lineTo(1024, 465);
  ctx.lineTo(728, 465);
  ctx.lineTo(790, 445);
  ctx.closePath();
  ctx.fill();
  // Exact real-world Qatar Airways Arabian Oryx centered cleanly inside FIN L
  drawQatarOryxStamp(ctx, oryxSilver, 919, 382, 152, -0.15, 0.98);
  ctx.restore();

  // 5. Fuselage Two-Tone Real-World Qatar Scheme (Light Pearl Grey upper + Pure White lower belly!)
  const upperGrad = ctx.createLinearGradient(0, 442, 0, 534);
  upperGrad.addColorStop(0.0, '#dcdfe2');
  upperGrad.addColorStop(0.45, UPPER_GREY_TOP);
  upperGrad.addColorStop(1.0, UPPER_GREY_MID);
  ctx.fillStyle = upperGrad;
  ctx.fillRect(0, 442, 1024, 96);

  const bellyGrad = ctx.createLinearGradient(0, 534, 0, 594);
  bellyGrad.addColorStop(0.0, '#ffffff');
  bellyGrad.addColorStop(0.65, BELLY_WHITE);
  bellyGrad.addColorStop(1.0, '#e9edf2');
  ctx.fillStyle = bellyGrad;
  ctx.beginPath();
  ctx.moveTo(0, 536);
  ctx.quadraticCurveTo(360, 533, 735, 536);
  ctx.lineTo(1024, 536);
  ctx.lineTo(1024, 596);
  ctx.lineTo(0, 596);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(130, 136, 146, 0.30)';
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  ctx.moveTo(12, 536);
  ctx.lineTo(715, 536);
  ctx.stroke();

  drawFuselagePanelSeams(ctx, 45, 740, 455, 575, 58, 0.06);

  // Sweeping QR Burgundy Aft Fuselage Transition
  ctx.save();
  const aftGrad = ctx.createLinearGradient(680, 442, 965, 588);
  aftGrad.addColorStop(0.0, '#68093a');
  aftGrad.addColorStop(0.50, BURGUNDY);
  aftGrad.addColorStop(1.0, BURGUNDY_DEEP);
  ctx.fillStyle = aftGrad;
  ctx.beginPath();
  ctx.moveTo(790, 442);
  ctx.lineTo(1024, 442);
  ctx.lineTo(1024, 596);
  ctx.lineTo(668, 596);
  ctx.bezierCurveTo(708, 548, 746, 500, 790, 442);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#d8dde4';
  ctx.fillRect(944, 474, 80, 74);
  ctx.restore();

  // 6. Massive Forward Fuselage "QATAR" + Arabic "القطرية" + Verified Ghosted Aft Oryx + Side Flag + Crisp A7-APA
  const drawQatarWordmark = (startX) => {
    ctx.save();
    ctx.font = '700 46px Georgia, "Times New Roman", "Palatino Linotype", serif';
    ctx.fillStyle = BURGUNDY;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const letters = ['Q', 'A', 'T', 'A', 'R'];
    const widths = [43, 39, 35, 39, 37];
    let lx = startX;
    for (let i = 0; i < letters.length; i++) {
      ctx.fillText(letters[i], lx, 496);
      lx += widths[i];
    }
    ctx.font = '700 20px "Segoe UI", "Tahoma", "Arial", sans-serif';
    ctx.fillText('القطرية', lx + 12, 495);
    ctx.restore();
  };

  if (!isStarboard) {
    drawQatarOryxStamp(ctx, oryxGhost, 598, 500, 96, -0.10, 0.36);
    drawQatarWordmark(150);
    drawOneworldBadge(ctx, 128, 516, 4.2);
    drawQatarFlag(ctx, 645, 492, 21, 9.5);
    ctx.font = '700 8.5px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#2d333d';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText('A7-APA', 672, 497);
  } else {
    drawQatarOryxStamp(ctx, oryxGhost, 598, 500, 96, -0.10, 0.36);

    ctx.save();
    ctx.translate(292, 0);
    ctx.scale(-1, 1);
    ctx.translate(-292, 0);
    drawQatarWordmark(158);
    ctx.restore();

    drawOneworldBadge(ctx, 128, 516, 4.2);

    ctx.save();
    ctx.translate(680, 0);
    ctx.scale(-1, 1);
    ctx.translate(-680, 0);
    drawQatarFlag(ctx, 645, 492, 21, 9.5);
    ctx.font = '700 8.5px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#2d333d';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText('A7-APA', 672, 497);
    ctx.restore();
  }

  // 7. Crisp Double-Deck A380 Cabin Windows & Doors cleanly ON TOP of billboard titles
  const upperRanges = [
    [190, 282, 12],
    [331, 554, 28],
    [597, 702, 14],
    [728, 774, 6],
  ];
  for (const [xStart, xEnd, count] of upperRanges) {
    const step = (xEnd - xStart) / Math.max(1, count - 1);
    for (let i = 0; i < count; i++) {
      drawOvalWindow(ctx, xStart + i * step, 479, 2.2, 2.8, 'rgba(190, 196, 204, 0.85)');
    }
  }
  const lowerRanges = [
    [130, 184, 7],
    [267, 332, 9],
    [362, 418, 8],
    [435, 698, 33],
  ];
  for (const [xStart, xEnd, count] of lowerRanges) {
    const step = (xEnd - xStart) / Math.max(1, count - 1);
    for (let i = 0; i < count; i++) {
      drawOvalWindow(ctx, xStart + i * step, 511, 2.2, 2.8, 'rgba(190, 196, 204, 0.85)');
    }
  }
  drawDoor(ctx, 310, 486, 13, 25);
  drawDoor(ctx, 577, 486, 13, 25);
  drawDoor(ctx, 108, 518, 13, 25);
  drawDoor(ctx, 248, 518, 13, 25);
  drawDoor(ctx, 712, 518, 13, 25, 'rgba(220, 226, 235, 0.72)');

  return canvas;
}

// ============================================================================
// 3. BOEING 737-800 — AIR CHINA (中国国际航空 · B-5498)
// ============================================================================

function drawPhoenixStamp(ctx, phoenixCanvas, cx, cy, size, rotRad = 0) {
  if (!phoenixCanvas) return;
  ctx.save();
  ctx.translate(cx, cy);
  if (rotRad) ctx.rotate(rotRad);
  ctx.drawImage(phoenixCanvas, -size * 0.5, -size * 0.5, size, size);
  ctx.restore();
}

function paintAirChinaB737Canvas(baseImage, phoenixRed) {
  const { canvas, ctx } = createHiResCanvas(baseImage);

  const WHITE = '#f7f9fb';
  const BELLY_GREY = '#c7cfd9';
  const BLUE_UPPER = '#004f9f';
  const BLUE_LOWER = '#1976cf';
  const NAVY_TEXT = '#0f2447';

  // 1. Repaint Forward & Aft Fuselage in Glossy Aviation White
  ctx.fillStyle = WHITE;
  ctx.fillRect(0, 0, 678, 434);
  ctx.fillRect(0, 414, 636, 424);

  // Exact 3D-to-UV seam offsets extracted directly from model/B737.glb vertex pairs:
  //   Port (Z+): v_aft = v_fwd + 419.87
  //   Starboard (Z-, inverted Y): v_stbd_fwd = 326.95 - v_port_fwd, v_stbd_aft = v_stbd_fwd + 412.66
  const PORT_SEAM_DV = 419.87;
  const STBD_MIRROR_SUM = 326.95;
  const STBD_SEAM_DV = 412.66;
  const toStbdFwd = (vPort) => STBD_MIRROR_SUM - vPort;
  const toPortAft = (vPort) => vPort + PORT_SEAM_DV;
  const toStbdAft = (vPort) => toStbdFwd(vPort) + STBD_SEAM_DV;

  // 2. Classic Boeing 737 Light-Grey Belly Fairing (aligned seamlessly across mid-fuselage seam)
  const BELLY_PORT_V = 290;
  ctx.fillStyle = BELLY_GREY;
  ctx.fillRect(0, 0, 678, toStbdFwd(BELLY_PORT_V));
  ctx.fillRect(0, BELLY_PORT_V, 678, 434 - BELLY_PORT_V);
  ctx.fillRect(0, 414, 636, toStbdAft(BELLY_PORT_V) - 414);
  ctx.fillRect(0, toPortAft(BELLY_PORT_V), 636, 838 - toPortAft(BELLY_PORT_V));

  drawFuselagePanelSeams(ctx, 48, 665, 36, 286, 60, 0.10);
  drawFuselagePanelSeams(ctx, 20, 580, 450, 708, 60, 0.10);

  // 3. Iconic Air China Dual Blue Cheatlines (双蓝腰线) — 0.00px seam alignment on BOTH Port & Starboard!
  const drawDualBlueCheatline = (xStart, xEnd, yMain, ySub, taperNose = false, invertY = false) => {
    ctx.save();
    if (taperNose) {
      const mOuter = invertY ? yMain[1] : yMain[0];
      const mInner = invertY ? yMain[0] : yMain[1];
      const sInner = invertY ? ySub[1] : ySub[0];
      const sOuter = invertY ? ySub[0] : ySub[1];
      const midY = (mInner + sInner) * 0.5;
      ctx.fillStyle = BLUE_UPPER;
      ctx.beginPath();
      ctx.moveTo(xStart, midY);
      ctx.lineTo(xStart + 62, mOuter);
      ctx.lineTo(xEnd, mOuter);
      ctx.lineTo(xEnd, mInner);
      ctx.lineTo(xStart + 56, mInner);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = BLUE_LOWER;
      ctx.beginPath();
      ctx.moveTo(xStart + 14, midY);
      ctx.lineTo(xStart + 62, sInner);
      ctx.lineTo(xEnd, sInner);
      ctx.lineTo(xEnd, sOuter);
      ctx.lineTo(xStart + 56, sOuter);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.fillStyle = BLUE_UPPER;
      ctx.fillRect(xStart, yMain[0], xEnd - xStart, yMain[1] - yMain[0]);
      ctx.fillStyle = BLUE_LOWER;
      ctx.fillRect(xStart, ySub[0], xEnd - xStart, ySub[1] - ySub[0]);
    }
    ctx.restore();
  };

  const MAIN_P = [247.0, 256.5];
  const SUB_P = [260.5, 267.5];
  // Port Forward & Aft
  drawDualBlueCheatline(14, 678, MAIN_P, SUB_P, true, false);
  drawDualBlueCheatline(0, 620, [toPortAft(MAIN_P[0]), toPortAft(MAIN_P[1])], [toPortAft(SUB_P[0]), toPortAft(SUB_P[1])], false, false);
  // Starboard Forward & Aft (mirrored symmetrically in 3D Y, exact +412.66 seam offset!)
  const MAIN_S_FWD = [toStbdFwd(MAIN_P[1]), toStbdFwd(MAIN_P[0])];
  const SUB_S_FWD = [toStbdFwd(SUB_P[1]), toStbdFwd(SUB_P[0])];
  drawDualBlueCheatline(14, 678, MAIN_S_FWD, SUB_S_FWD, true, true);
  drawDualBlueCheatline(
    0,
    620,
    [MAIN_S_FWD[0] + STBD_SEAM_DV, MAIN_S_FWD[1] + STBD_SEAM_DV],
    [SUB_S_FWD[0] + STBD_SEAM_DV, SUB_S_FWD[1] + STBD_SEAM_DV],
    false,
    true,
  );

  ctx.strokeStyle = 'rgba(110, 122, 138, 0.35)';
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  ctx.moveTo(46, 200);
  ctx.lineTo(46, 285);
  ctx.moveTo(46, 36);
  ctx.lineTo(46, 125);
  ctx.stroke();

  // 4. Crisp B737-800 Cabin Windows, Main Doors & Overwing Exits (100% 3D seam-matched)
  const WIN_P = 235.0;
  const DOOR_P = 244.0;
  const OW_TOP_P = 223.0;
  const OW_H = 26.0;

  // Port Forward
  for (let i = 0; i < 36; i++) {
    drawOvalWindow(ctx, 218 + i * 12.4, WIN_P, 3.0, 4.1);
  }
  drawDoor(ctx, 184, DOOR_P, 22, 46, 'rgba(82, 94, 110, 0.80)', false);
  ctx.strokeStyle = 'rgba(95, 108, 124, 0.65)';
  ctx.lineWidth = 0.85;
  ctx.strokeRect(590, OW_TOP_P, 16, OW_H);
  ctx.strokeRect(615, OW_TOP_P, 16, OW_H);

  // Starboard Forward
  for (let i = 0; i < 36; i++) {
    drawOvalWindow(ctx, 218 + i * 12.4, toStbdFwd(WIN_P), 3.0, 4.1);
  }
  drawDoor(ctx, 184, toStbdFwd(DOOR_P), 22, 46, 'rgba(82, 94, 110, 0.80)', true);
  ctx.strokeStyle = 'rgba(95, 108, 124, 0.65)';
  ctx.lineWidth = 0.85;
  ctx.strokeRect(590, toStbdFwd(OW_TOP_P + OW_H), 16, OW_H);
  ctx.strokeRect(615, toStbdFwd(OW_TOP_P + OW_H), 16, OW_H);

  // Port Aft
  for (let i = 0; i < 29; i++) {
    drawOvalWindow(ctx, 22 + i * 13.0, toPortAft(WIN_P), 3.0, 4.1);
  }
  drawDoor(ctx, 430, toPortAft(DOOR_P) - 1.5, 20, 42, 'rgba(82, 94, 110, 0.78)', false);

  // Starboard Aft
  for (let i = 0; i < 29; i++) {
    drawOvalWindow(ctx, 22 + i * 13.0, toStbdAft(WIN_P), 3.0, 4.1);
  }
  drawDoor(ctx, 430, toStbdAft(DOOR_P) + 1.5, 20, 42, 'rgba(82, 94, 110, 0.78)', true);

  // 5. Authentic Air China B737-800 Forward Branding (exact verified Han Meilin Phoenix + Calligraphy + AIR CHINA + 五星红旗)
  const drawAirChinaForwardBranding = (ctxRef) => {
    drawPhoenixStamp(ctxRef, phoenixRed, 235, 211, 34);

    // Deng Xiaoping Black Calligraphy "中国国际航空公司"
    ctxRef.font = '700 21px "KaiTi", "STKaiti", "FangSong", "SimSun", "Microsoft YaHei", serif';
    ctxRef.fillStyle = '#0f172a';
    ctxRef.textBaseline = 'middle';
    ctxRef.textAlign = 'left';
    ctxRef.fillText('中国国际航空公司', 258, 205);

    // Bold Dark Navy "AIR CHINA" directly underneath
    ctxRef.font = '800 12.2px "Segoe UI", "Helvetica Neue", Arial, sans-serif';
    ctxRef.fillStyle = NAVY_TEXT;
    ctxRef.fillText('A I R   C H I N A', 260, 222);

    // Official Chinese Five-Star Red Flag (五星红旗)
    drawChinaFlag(ctxRef, 456, 202, 32, 19.5);
  };

  // Star Alliance emblem cleanly behind L1/R1 front door on BOTH Port & Starboard (zero window overlap)
  drawStarAllianceBadge(ctx, 205, WIN_P + 1, 5.5);
  drawStarAllianceBadge(ctx, 205, toStbdFwd(WIN_P + 1), 5.5);

  drawAirChinaForwardBranding(ctx);
  ctx.font = '700 13px "Segoe UI", Arial, sans-serif';
  ctx.fillStyle = '#111827';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('B-5498', 298, toPortAft(WIN_P) - 19);

  // Starboard Forward Branding (180° rotated around y = STBD_MIRROR_SUM/2 for exact Port-symmetric height)
  ctx.save();
  ctx.translate(350, STBD_MIRROR_SUM * 0.5);
  ctx.rotate(Math.PI);
  ctx.translate(-350, -STBD_MIRROR_SUM * 0.5);
  drawAirChinaForwardBranding(ctx);
  ctx.restore();

  ctx.save();
  ctx.translate(325, toStbdAft(WIN_P) + 19);
  ctx.rotate(Math.PI);
  ctx.font = '700 13px "Segoe UI", Arial, sans-serif';
  ctx.fillStyle = '#111827';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText('B-5498', 0, 0);
  ctx.restore();

  // 6. CFM56-7B Engine Cowlings -> Glossy White with Polished Aluminum Intake Lip
  const engGrad = ctx.createLinearGradient(695, 252, 778, 252);
  engGrad.addColorStop(0.0, '#c0c8d2');
  engGrad.addColorStop(0.11, '#dbe1e8');
  engGrad.addColorStop(0.16, WHITE);
  engGrad.addColorStop(0.84, '#eff2f6');
  engGrad.addColorStop(1.0, '#d6dde6');
  ctx.fillStyle = engGrad;
  ctx.fillRect(695, 252, 82, 145);

  // 7. Vertical Stabilizer (Tail Fin) — Pure Glossy White with EXACT Official Han Meilin Red Phoenix!
  ctx.fillStyle = WHITE;
  ctx.fillRect(530, 775, 494, 249);

  const drawFinDetails = (shiftX) => {
    // Centered cleanly inside the swept fin with authentic white margins on every side!
    drawPhoenixStamp(ctx, phoenixRed, 722 + shiftX, 900, 96, 0);

    // Subtle rudder hinge seam line
    ctx.strokeStyle = 'rgba(130, 140, 155, 0.45)';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(736 + shiftX, 956);
    ctx.lineTo(775 + shiftX, 804);
    ctx.stroke();
  };
  drawFinDetails(0);   // FIN R (Starboard)
  drawFinDetails(218); // FIN L (Port)

  // 8. Blended Winglets -> Glossy White with Clean Centered Official Red Air China Phoenix!
  ctx.fillStyle = WHITE;
  ctx.fillRect(850, 660, 98, 75);
  drawPhoenixStamp(ctx, phoenixRed, 896, 695, 24, 0);

  // 9. Preserve Original Realistic Cockpit Glass cleanly
  if (baseImage) {
    ctx.drawImage(baseImage, 565, 705, 195, 68, 565, 705, 195, 68);
  }

  return canvas;
}

// ============================================================================
// 4. AIRBUS A350-900 — CHINA SOUTHERN AIRLINES (中国南方航空 · B-309W)
// ============================================================================

function drawKapokStamp(ctx, kapokImg, cx, cy, w, h = w, rotRad = 0) {
  if (!kapokImg) return;
  ctx.save();
  ctx.translate(cx, cy);
  if (rotRad) ctx.rotate(rotRad);
  ctx.drawImage(kapokImg, -w * 0.5, -h * 0.5, w, h);
  ctx.restore();
}

/**
 * Composites ONLY dark cockpit glass / A350 black raccoon mask pixels from baseImage
 * onto the freshly painted nose so the red cheatline & blue belly are never chopped off by a white box!
 */
/**
 * Clean-processes the China Southern Kapok emblem into a crisp high-res canvas:
 * - Removes faint bitmap edge halo speckles
 * - Locks red petals to vivid official CSN Crimson (#ed1b2f)
 * - Adds a crisp pure-white separation border (authentic to China Southern's tail fin!)
 */
function getRefinedKapokCanvas(kapokImg) {
  if (!kapokImg) return null;
  const cacheKey = 'csn_kapok_refined_v2';
  if (emblemCache.has(cacheKey)) return emblemCache.get(cacheKey);

  const outSize = 512;
  const pad = 28;
  // Step 1: Extract clean red-only silhouette mask from source bitmap
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = outSize;
  maskCanvas.height = outSize;
  const mCtx = maskCanvas.getContext('2d', { willReadFrequently: true });
  mCtx.imageSmoothingEnabled = true;
  mCtx.imageSmoothingQuality = 'high';
  mCtx.drawImage(kapokImg, pad, pad, outSize - pad * 2, outSize - pad * 2);

  const imgData = mCtx.getImageData(0, 0, outSize, outSize);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
    // Official red petals have strong R dominance over G/B; discard white interior & faint blue fringe
    const redness = r - (g + b) * 0.5;
    if (a < 20 || redness < 42) {
      d[i + 3] = 0;
    } else {
      const alpha = Math.max(0, Math.min(1, (redness - 42) / 58)) * (a / 255);
      d[i] = 237;   // #ed
      d[i + 1] = 27; // #1b
      d[i + 2] = 47; // #2f (Official China Southern Crimson)
      d[i + 3] = Math.round(alpha * 255);
    }
  }
  mCtx.putImageData(imgData, 0, 0);

  // Step 2: Build pure-white outline stamp (16-angle radial dilation for razor-sharp smooth border)
  const whiteCanvas = document.createElement('canvas');
  whiteCanvas.width = outSize;
  whiteCanvas.height = outSize;
  const wCtx = whiteCanvas.getContext('2d');
  wCtx.drawImage(maskCanvas, 0, 0);
  wCtx.globalCompositeOperation = 'source-in';
  wCtx.fillStyle = '#ffffff';
  wCtx.fillRect(0, 0, outSize, outSize);

  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = outSize;
  finalCanvas.height = outSize;
  const fCtx = finalCanvas.getContext('2d');
  const outlineR = 7.5;
  const dirs = 20;
  for (let k = 0; k < dirs; k++) {
    const ang = (k / dirs) * Math.PI * 2;
    fCtx.drawImage(whiteCanvas, Math.cos(ang) * outlineR, Math.sin(ang) * outlineR);
  }
  fCtx.drawImage(maskCanvas, 0, 0);

  emblemCache.set(cacheKey, finalCanvas);
  return finalCanvas;
}

/**
 * Composites the exact A350 black cockpit "Raccoon Mask" frame pixels from baseImage
 * as crisp matte-satin jet black without touching glass panes.
 */
function compositeA350CockpitFrame(ctx, rCtx, baseImage, x0, y0, w, h, scale = SCALE) {
  if (!baseImage) return;
  const tmp = document.createElement('canvas');
  const pw = Math.round(w * scale);
  const ph = Math.round(h * scale);
  tmp.width = pw;
  tmp.height = ph;
  const tctx = tmp.getContext('2d', { willReadFrequently: true });
  tctx.imageSmoothingEnabled = true;
  tctx.imageSmoothingQuality = 'high';
  tctx.drawImage(baseImage, x0, y0, w, h, 0, 0, pw, ph);

  const imgData = tctx.getImageData(0, 0, pw, ph);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    const blueExcess = b - r;
    // Keep strictly the neutral dark black raccoon-mask frame (luma < 145)
    if (luma >= 145 || blueExcess > 28) {
      d[i + 3] = 0;
    } else {
      const alpha = Math.max(0, Math.min(1, (145 - luma) / 48));
      d[i] = 14;
      d[i + 1] = 18;
      d[i + 2] = 24;
      d[i + 3] = Math.round(alpha * 255);
    }
  }
  tctx.putImageData(imgData, 0, 0);
  ctx.drawImage(tmp, 0, 0, pw, ph, x0, y0, w, h);

  if (rCtx) {
    // Slightly satin-gloss black raccoon mask finish
    const rTmp = document.createElement('canvas');
    rTmp.width = pw;
    rTmp.height = ph;
    const rt = rTmp.getContext('2d');
    rt.drawImage(tmp, 0, 0);
    rt.globalCompositeOperation = 'source-in';
    rt.fillStyle = '#383838'; // roughness ~0.22
    rt.fillRect(0, 0, pw, ph);
    rCtx.drawImage(rTmp, 0, 0, pw, ph, x0, y0, w, h);
  }
}

/**
 * Composites BOTH A350 3-pane cockpit windshield glass UV islands cleanly from baseImage's exact UV mask,
 * replacing the low-res cyan texture with deep, unbroken, mirror-glossy tinted aviation cockpit glass
 * (zero holes, zero belly-blue bleed!).
 */
function compositeA350CockpitGlass(ctx, rCtx, mCtx, baseImage, x0, y0, w, h, scale = SCALE, invertY = false) {
  if (!baseImage) return;
  const tmp = document.createElement('canvas');
  const pw = Math.round(w * scale);
  const ph = Math.round(h * scale);
  tmp.width = pw;
  tmp.height = ph;
  const tctx = tmp.getContext('2d', { willReadFrequently: true });
  tctx.imageSmoothingEnabled = true;
  tctx.imageSmoothingQuality = 'high';
  tctx.drawImage(baseImage, x0, y0, w, h, 0, 0, pw, ph);

  const imgData = tctx.getImageData(0, 0, pw, ph);
  const d = imgData.data;

  // Build unbroken solid glass alpha mask (every non-white pixel in the cockpit glass UV island is glass!)
  for (let py = 0; py < ph; py++) {
    const vNorm = invertY ? 1.0 - py / Math.max(1, ph - 1) : py / Math.max(1, ph - 1);
    for (let px = 0; px < pw; px++) {
      const idx = (py * pw + px) * 4;
      const r = d[idx], g = d[idx + 1], b = d[idx + 2];
      const maxCh = Math.max(r, g, b);
      const minCh = Math.min(r, g, b);
      // White background has R,G,B all > 238; all cockpit glass & mullion pixels are darker or colored!
      const isBg = minCh > 232 && maxCh - minCh < 14;
      if (isBg) {
        d[idx + 3] = 0;
        continue;
      }
      const alpha = Math.max(0, Math.min(1, (242 - minCh) / 28));

      // Sleek multi-tone obsidian-sapphire tinted aviation windshield gradient (top darker -> subtle sky band -> deep bottom)
      const skySheen = Math.exp(-Math.pow((vNorm - 0.32) / 0.24, 2));
      const baseR = 9 + skySheen * 24;
      const baseG = 20 + skySheen * 46;
      const baseB = 36 + skySheen * 72;

      // Preserve subtle dark window mullion dividers where original image is very dark
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const mullionWeight = luma < 45 ? Math.max(0, Math.min(1, (45 - luma) / 25)) : 0;

      d[idx] = Math.round(baseR * (1 - mullionWeight) + 10 * mullionWeight);
      d[idx + 1] = Math.round(baseG * (1 - mullionWeight) + 13 * mullionWeight);
      d[idx + 2] = Math.round(baseB * (1 - mullionWeight) + 18 * mullionWeight);
      d[idx + 3] = Math.round(alpha * 255);
    }
  }
  tctx.putImageData(imgData, 0, 0);
  ctx.drawImage(tmp, 0, 0, pw, ph, x0, y0, w, h);

  // Ultra-glossy glass roughness & subtle specular metalness strictly over the glass silhouette
  if (rCtx) {
    const rTmp = document.createElement('canvas');
    rTmp.width = pw;
    rTmp.height = ph;
    const rt = rTmp.getContext('2d');
    rt.drawImage(tmp, 0, 0);
    rt.globalCompositeOperation = 'source-in';
    rt.fillStyle = '#101010'; // roughness ~0.06 mirror-gloss cockpit glass
    rt.fillRect(0, 0, pw, ph);
    rCtx.drawImage(rTmp, 0, 0, pw, ph, x0, y0, w, h);
  }
  if (mCtx) {
    const mTmp = document.createElement('canvas');
    mTmp.width = pw;
    mTmp.height = ph;
    const mt = mTmp.getContext('2d');
    mt.drawImage(tmp, 0, 0);
    mt.globalCompositeOperation = 'source-in';
    mt.fillStyle = '#383838'; // subtle dielectric glass reflection boost
    mt.fillRect(0, 0, pw, ph);
    mCtx.drawImage(mTmp, 0, 0, pw, ph, x0, y0, w, h);
  }
}

/**
 * Draws a high-craft 4K Airbus A350 oval cabin window with beveled aluminum frame,
 * recessed dark multi-tone glass, sky reflection glint & realistic randomized cabin shades.
 */
function drawA350HiResWindow(ctx, hCtx, rCtx, cx, cy, rx = 3.1, ry = 4.5, idxSeed = 0) {
  // Subtle recessed dark bezel shadow
  ctx.save();
  ctx.fillStyle = 'rgba(130, 145, 162, 0.85)';
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx + 0.75, ry + 0.75, 0, 0, Math.PI * 2);
  ctx.fill();

  // Deep reflective tinted cabin glass
  const g = ctx.createLinearGradient(cx, cy - ry, cx, cy + ry);
  g.addColorStop(0.0, '#0a1424');
  g.addColorStop(0.42, '#172d4a');
  g.addColorStop(0.75, '#0c192b');
  g.addColorStop(1.0, '#060c16');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();

  // Occasional partially drawn ivory cabin window shade for real-world airliner variety
  const hash = Math.sin(idxSeed * 127.1 + cx * 3.7) * 43758.5453;
  const frac = hash - Math.floor(hash);
  if (frac > 0.76) {
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx - 0.25, ry - 0.25, 0, 0, Math.PI * 2);
    ctx.clip();
    const shadeH = frac > 0.91 ? ry * 1.45 : ry * 0.85;
    ctx.fillStyle = 'rgba(218, 224, 232, 0.72)';
    ctx.fillRect(cx - rx, cy - ry, rx * 2, shadeH);
    ctx.restore();
  }

  // Crisp upper diagonal glass highlight
  ctx.fillStyle = 'rgba(198, 226, 255, 0.34)';
  ctx.beginPath();
  ctx.ellipse(cx - rx * 0.28, cy - ry * 0.34, rx * 0.42, ry * 0.24, -0.35, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Paired heightmap (raised bezel, recessed glass) & roughness map (glossy glass!)
  if (hCtx) {
    hCtx.fillStyle = '#9a9a9a';
    hCtx.beginPath();
    hCtx.ellipse(cx, cy, rx + 0.75, ry + 0.75, 0, 0, Math.PI * 2);
    hCtx.fill();
    hCtx.fillStyle = '#565656';
    hCtx.beginPath();
    hCtx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    hCtx.fill();
  }
  if (rCtx) {
    rCtx.fillStyle = '#141414'; // roughness ~0.08 ultra-glossy cabin glass
    rCtx.beginPath();
    rCtx.ellipse(cx, cy, rx + 0.2, ry + 0.2, 0, 0, Math.PI * 2);
    rCtx.fill();
  }
}

/**
 * Draws a high-craft Airbus A350 passenger entry door with rounded recessed rubber seal,
 * porthole window, metallic handle plate, warning strap & subtle airflow streak.
 */
function drawA350HiResDoor(ctx, hCtx, rCtx, cx, cy, w, h, inverted = false) {
  const x = cx - w * 0.5;
  const y = cy - h * 0.5;
  const rad = 4.6;
  const traceRoundRect = (c) => {
    c.beginPath();
    c.moveTo(x + rad, y);
    c.lineTo(x + w - rad, y);
    c.quadraticCurveTo(x + w, y, x + w, y + rad);
    c.lineTo(x + w, y + h - rad);
    c.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    c.lineTo(x + rad, y + h);
    c.quadraticCurveTo(x, y + h, x, y + h - rad);
    c.lineTo(x, y + rad);
    c.quadraticCurveTo(x, y, x + rad, y);
    c.closePath();
  };

  ctx.save();
  // Clean rubber door gasket (zero messy smudging streaks)
  traceRoundRect(ctx);
  ctx.strokeStyle = 'rgba(46, 56, 70, 0.72)';
  ctx.lineWidth = 1.25;
  ctx.stroke();

  // Subtle metallic handle recess & red slide-armed bar
  const handleY = inverted ? cy + h * 0.08 : cy - h * 0.08;
  ctx.fillStyle = 'rgba(136, 148, 164, 0.65)';
  ctx.fillRect(cx - 3.4, handleY - 1.1, 6.8, 2.2);

  // Door porthole window
  const portY = inverted ? cy + h * 0.24 : cy - h * 0.24;
  ctx.fillStyle = '#0c1b30';
  ctx.beginPath();
  ctx.ellipse(cx, portY, 2.4, 3.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(186, 200, 216, 0.8)';
  ctx.lineWidth = 0.55;
  ctx.stroke();

  // Small red Airbus safety arrow stencil
  const arrowY = inverted ? y + h - 3.8 : y + 3.8;
  ctx.fillStyle = 'rgba(220, 38, 38, 0.80)';
  ctx.fillRect(cx - 2.0, arrowY - 0.65, 4.0, 1.3);
  ctx.restore();

  if (hCtx) {
    hCtx.save();
    traceRoundRect(hCtx);
    hCtx.strokeStyle = '#565656';
    hCtx.lineWidth = 1.3;
    hCtx.stroke();
    hCtx.restore();
  }
  if (rCtx) {
    rCtx.save();
    traceRoundRect(rCtx);
    rCtx.strokeStyle = '#b4b4b4';
    rCtx.lineWidth = 1.6;
    rCtx.stroke();
    rCtx.restore();
  }
}

/**
 * Generates a full 4K Albedo + 2K Normal + 2K Roughness + 2K Metalness PBR texture suite
 * for the China Southern Airlines Airbus A350-900 (B-309W).
 */
function paintChinaSouthernA350PBRPack(baseImage, kapokImg, wordmarkImg) {
  const ALBEDO_SIZE = 4096;
  const PBR_SIZE = 2048;

  const { canvas: albedoCanvas, ctx, scale: albedoScale } = createHiResCanvas(baseImage, ALBEDO_SIZE);
  const { canvas: heightCanvas, ctx: hCtx } = createHiResCanvas(null, PBR_SIZE);
  const { canvas: roughCanvas, ctx: rCtx } = createHiResCanvas(null, PBR_SIZE);
  const { canvas: metalCanvas, ctx: mCtx } = createHiResCanvas(null, PBR_SIZE);

  // Initialize PBR base maps (neutral height 0.5, satin paint roughness ~0.40, subtle paint metalness ~0.09)
  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, LOGICAL, LOGICAL);
  rCtx.fillStyle = '#686868'; // ~0.41 balanced satin enamel
  rCtx.fillRect(0, 0, LOGICAL, LOGICAL);
  mCtx.fillStyle = '#181818'; // ~0.09 subtle pearl aviation paint
  mCtx.fillRect(0, 0, LOGICAL, LOGICAL);

  // Exact official China Southern Airlines corporate colors (calibrated for realistic sunlit PBR exposure)
  const WHITE = '#f3f6fa';
  const CSN_BLUE_TOP = '#009be0';
  const CSN_BLUE = '#0093d0';
  const CSN_BLUE_DEEP = '#0072ad';
  const CSN_RED = '#ed1b2f';
  const CSN_NAVY = '#002052';
  const AIRBUS_GREY = '#ced6df';
  const AIRBUS_COROGUARD = '#9aa4b0';

  // Exact 3D-to-UV seam offsets extracted directly from model/A350.glb vertex pairs:
  const PORT_SEAM_DV = 617.15;
  const STBD_MIRROR_SUM = 381.17;
  const STBD_SEAM_DV = 614.68;
  const toStbdFwd = (vPort) => STBD_MIRROR_SUM - vPort;
  const toPortAft = (vPort) => vPort + PORT_SEAM_DV;
  const toStbdAft = (vPort) => toStbdFwd(vPort) + STBD_SEAM_DV;

  const WIN_P = 287.2;
  const RED_TOP_P = 300.0;
  const RED_BOT_P = 306.5;
  const BLUE_START_P = 309.8; // crisp 3.3px white separation pinstripe [306.5..309.8]

  // 1. Repaint Forward & Aft Fuselage in Calibrated Satin Aviation White (through U=898 aft tailcone rim)
  ctx.fillStyle = WHITE;
  ctx.fillRect(0, 0, 742, 435);
  ctx.fillRect(0, 520, 898, 504);

  // 2. Signature China Southern Azure Sky-Blue Lower Fuselage / Belly (0.00px aligned across FWD/AFT seam!)
  const fillBlueBelly = (x, y, w, h, topToBot = true) => {
    const g = ctx.createLinearGradient(0, topToBot ? y : y + h, 0, topToBot ? y + h : y);
    g.addColorStop(0.0, CSN_BLUE_TOP);
    g.addColorStop(0.45, CSN_BLUE);
    g.addColorStop(1.0, CSN_BLUE_DEEP);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
  };

  // Port & Starboard Forward belly (curves gracefully forward to the white radome tip around x=42)
  fillBlueBelly(44, BLUE_START_P, 742 - 44, 435 - BLUE_START_P, true);
  fillBlueBelly(44, 0, 742 - 44, toStbdFwd(BLUE_START_P), false);
  ctx.fillStyle = CSN_BLUE;
  ctx.beginPath();
  ctx.moveTo(44, BLUE_START_P);
  ctx.quadraticCurveTo(22, BLUE_START_P + 28, 12, 435);
  ctx.lineTo(44, 435);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(44, toStbdFwd(BLUE_START_P));
  ctx.quadraticCurveTo(22, toStbdFwd(BLUE_START_P) - 28, 12, 0);
  ctx.lineTo(44, 0);
  ctx.closePath();
  ctx.fill();

  // Port & Starboard Aft belly
  fillBlueBelly(0, toPortAft(BLUE_START_P), 898, 1024 - toPortAft(BLUE_START_P), true);
  fillBlueBelly(0, 520, 898, toStbdAft(BLUE_START_P) - 520, false);

  // Graceful upward sky-blue sweep extending smoothly through the aft tailcone
  ctx.fillStyle = CSN_BLUE;
  ctx.beginPath();
  ctx.moveTo(620, toPortAft(BLUE_START_P));
  ctx.quadraticCurveTo(685, toPortAft(BLUE_START_P) - 4, 898, toPortAft(BLUE_START_P) - 10);
  ctx.lineTo(898, 1024);
  ctx.lineTo(620, 1024);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(620, toStbdAft(BLUE_START_P));
  ctx.quadraticCurveTo(685, toStbdAft(BLUE_START_P) + 4, 898, toStbdAft(BLUE_START_P) + 10);
  ctx.lineTo(898, 520);
  ctx.lineTo(620, 520);
  ctx.closePath();
  ctx.fill();

  // 2b. Authentic Smooth Carbon-Fiber Composite A350 Fuselage (NO ugly grid/plaid stripes!)
  //     Only subtle real-world radome ring seam + starboard lower cargo doors!
  ctx.save();
  ctx.strokeStyle = 'rgba(42, 55, 70, 0.16)';
  ctx.lineWidth = 0.75;
  ctx.beginPath();
  ctx.moveTo(54, 48);
  ctx.lineTo(54, 336);
  ctx.stroke();
  hCtx.strokeStyle = '#6a6a6a';
  hCtx.lineWidth = 0.9;
  hCtx.beginPath();
  hCtx.moveTo(54, 48);
  hCtx.lineTo(54, 336);
  hCtx.stroke();
  ctx.restore();

  // Starboard FWD & AFT Lower-Deck Cargo Bay Doors (subtle authentic A350-900 detail)
  const drawCargoDoor = (x, y, w, h) => {
    ctx.save();
    ctx.strokeStyle = 'rgba(12, 34, 62, 0.30)';
    ctx.lineWidth = 0.85;
    ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = 'rgba(250, 204, 21, 0.45)';
    for (let i = 1; i <= 4; i++) {
      ctx.fillRect(x + (w * i) / 5 - 1.0, y + h * 0.5 - 0.6, 2.0, 1.2);
    }
    ctx.restore();

    hCtx.strokeStyle = '#626262';
    hCtx.lineWidth = 0.9;
    hCtx.strokeRect(x, y, w, h);
  };
  drawCargoDoor(268, toStbdFwd(BLUE_START_P) - 34, 42, 24);
  drawCargoDoor(218, toStbdAft(BLUE_START_P) - 32, 38, 22);
  drawCargoDoor(332, toStbdAft(BLUE_START_P) - 28, 20, 18);

  // 3. Iconic China Southern Crimson Red Cheatline + Crisp White Separation Pinstripe
  const drawRedStripe = (x0, x1, yTop, yBot, taperNose = false, invertY = false) => {
    ctx.save();
    ctx.fillStyle = CSN_RED;
    if (taperNose) {
      const outerY = invertY ? yBot : yTop;
      const innerY = invertY ? yTop : yBot;
      const tipY = invertY ? yTop - 3 : yBot + 3;
      ctx.beginPath();
      ctx.moveTo(x0, tipY);
      ctx.quadraticCurveTo(x0 + 26, outerY, x0 + 52, outerY);
      ctx.lineTo(x1, outerY);
      ctx.lineTo(x1, innerY);
      ctx.lineTo(x0 + 44, innerY);
      ctx.quadraticCurveTo(x0 + 20, innerY, x0, tipY);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.fillRect(x0, yTop, x1 - x0, yBot - yTop);
    }
    ctx.restore();
  };

  drawRedStripe(44, 742, RED_TOP_P, RED_BOT_P, true, false);
  drawRedStripe(0, 745, toPortAft(RED_TOP_P), toPortAft(RED_BOT_P), false, false);
  drawRedStripe(44, 742, toStbdFwd(RED_BOT_P), toStbdFwd(RED_TOP_P), true, true);
  drawRedStripe(0, 745, toStbdAft(RED_BOT_P), toStbdAft(RED_TOP_P), false, true);

  // 4. Composite ALL FOUR A350 Cockpit UV Islands (unbroken glossy 6-pane glass + crisp black Zorro raccoon mask!)
  //    Exact verified A350.glb UV islands:
  //      Stbd frame: (45,124)-(108,156), Stbd glass: (0,202)-(84,249)
  //      Port frame: (35,230)-(114,290), Port glass: (0,367)-(86,400)
  if (baseImage) {
    compositeA350CockpitFrame(ctx, rCtx, baseImage, 40, 118, 76, 44, albedoScale);
    compositeA350CockpitFrame(ctx, rCtx, baseImage, 32, 226, 88, 68, albedoScale);
    compositeA350CockpitGlass(ctx, rCtx, mCtx, baseImage, 0, 198, 90, 56, albedoScale, true);
    compositeA350CockpitGlass(ctx, rCtx, mCtx, baseImage, 0, 362, 92, 44, albedoScale, false);
  }

  // 5. Crisp 4K Airbus A350-900 Large Oval Cabin Windows & Detailed Doors
  const fwdWinXs = [];
  for (let i = 0; i < 12; i++) fwdWinXs.push(226 + i * 13.4);
  for (let i = 0; i < 13; i++) fwdWinXs.push(450 + i * 12.6);
  for (let i = 0; i < 6; i++) fwdWinXs.push(622 + i * 13.0);

  const aftWinXs = [];
  for (let i = 0; i < 21; i++) aftWinXs.push(25 + i * 12.2);
  for (let i = 0; i < 6; i++) aftWinXs.push(290 + i * 12.6);
  for (let i = 0; i < 6; i++) aftWinXs.push(373 + i * 11.4);

  // Port Forward windows & L1/L2 doors
  fwdWinXs.forEach((wx, i) => drawA350HiResWindow(ctx, hCtx, rCtx, wx, WIN_P, 3.1, 4.5, i + 1));
  drawA350HiResDoor(ctx, hCtx, rCtx, 180, WIN_P + 4, 23, 49, false);
  drawA350HiResDoor(ctx, hCtx, rCtx, 417, WIN_P + 4, 23, 49, false);

  // Starboard Forward windows & R1/R2 doors
  fwdWinXs.forEach((wx, i) => drawA350HiResWindow(ctx, hCtx, rCtx, wx, toStbdFwd(WIN_P), 3.1, 4.5, i + 41));
  drawA350HiResDoor(ctx, hCtx, rCtx, 180, toStbdFwd(WIN_P + 4), 23, 49, true);
  drawA350HiResDoor(ctx, hCtx, rCtx, 417, toStbdFwd(WIN_P + 4), 23, 49, true);

  // Port Aft windows & L3 door
  aftWinXs.forEach((wx, i) => drawA350HiResWindow(ctx, hCtx, rCtx, wx, toPortAft(WIN_P), 3.1, 4.5, i + 81));
  drawA350HiResDoor(ctx, hCtx, rCtx, 444, toPortAft(WIN_P + 4), 22, 48, false);

  // Starboard Aft windows & R3 door
  aftWinXs.forEach((wx, i) => drawA350HiResWindow(ctx, hCtx, rCtx, wx, toStbdAft(WIN_P), 3.1, 4.5, i + 121));
  drawA350HiResDoor(ctx, hCtx, rCtx, 444, toStbdAft(WIN_P + 4), 22, 48, true);

  // 6. Authentic Official China Southern A350-900 Forward Titles ("中国南方航空" + "CHINA SOUTHERN" + 五星红旗)
  if (wordmarkImg) {
    ctx.drawImage(wordmarkImg, 212, 234, 186, 44);
  }
  drawChinaFlag(ctx, 448, 253, 33, 22);

  ctx.font = '700 7.2px "Segoe UI", Arial, sans-serif';
  ctx.fillStyle = CSN_NAVY;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('AIRBUS A350-900', 112, 294);

  if (wordmarkImg) {
    ctx.save();
    ctx.translate(305, STBD_MIRROR_SUM * 0.5);
    ctx.rotate(Math.PI);
    ctx.translate(-305, -STBD_MIRROR_SUM * 0.5);
    ctx.drawImage(wordmarkImg, 212, 234, 186, 44);
    ctx.restore();
  }
  ctx.save();
  ctx.translate(464.5, STBD_MIRROR_SUM * 0.5);
  ctx.rotate(Math.PI);
  ctx.translate(-464.5, -STBD_MIRROR_SUM * 0.5);
  drawChinaFlag(ctx, 448, 253, 33, 22);
  ctx.restore();

  ctx.save();
  ctx.translate(142, toStbdFwd(294));
  ctx.rotate(Math.PI);
  ctx.font = '700 7.2px "Segoe UI", Arial, sans-serif';
  ctx.fillStyle = CSN_NAVY;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText('AIRBUS A350-900', 0, 0);
  ctx.restore();

  // Aft registration "B-309W"
  ctx.font = '700 13.5px "Segoe UI", Arial, sans-serif';
  ctx.fillStyle = CSN_NAVY;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('B-309W', 472, toPortAft(WIN_P) - 18);

  ctx.save();
  ctx.translate(498, toStbdAft(WIN_P) + 18);
  ctx.rotate(Math.PI);
  ctx.font = '700 13.5px "Segoe UI", Arial, sans-serif';
  ctx.fillStyle = CSN_NAVY;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText('B-309W', 0, 0);
  ctx.restore();

  // 7. Vertical Stabilizer (FIN_L Port & FIN_R Starboard: U=682..1024, V=410..598)
  //    Silky-smooth vibrant China Southern Azure Blue (ZERO horizontal stripes!) +
  //    Refined high-res Kapok Blossom with crisp pure-white border + metallic leading-edge strip!
  ctx.save();
  const finGrad = ctx.createLinearGradient(760, 415, 1005, 590);
  finGrad.addColorStop(0.0, '#00a3e8');
  finGrad.addColorStop(0.50, '#0090d2');
  finGrad.addColorStop(1.0, '#006ca6');
  ctx.fillStyle = finGrad;
  ctx.fillRect(682, 410, 342, 188);

  // Glossy painted finish on tail fin
  rCtx.fillStyle = '#5c5c5c'; // ~0.36 sleek gloss azure lacquer
  rCtx.fillRect(682, 410, 342, 188);

  const refinedKapok = getRefinedKapokCanvas(kapokImg) || kapokImg;

  // Port Tail Fin Kapok Emblem (larger, bolder, crisp white contour on clean azure blue!)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(768, 576);
  ctx.lineTo(866, 576);
  ctx.lineTo(914, 428);
  ctx.lineTo(868, 433);
  ctx.closePath();
  ctx.clip();
  drawKapokStamp(ctx, refinedKapok, 843, 504, 82, 83, 0);
  ctx.restore();

  // Starboard Tail Fin Kapok Emblem
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(873, 592);
  ctx.lineTo(972, 592);
  ctx.lineTo(1018, 441);
  ctx.lineTo(971, 447);
  ctx.closePath();
  ctx.clip();
  drawKapokStamp(ctx, refinedKapok, 947, 519, 82, 83, 0);
  ctx.restore();

  // Sleek metallic silver-aluminum anti-erosion leading edge strip along both fin leading edges
  ctx.save();
  ctx.strokeStyle = 'rgba(226, 234, 242, 0.85)';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(771, 558);
  ctx.lineTo(872, 434);
  ctx.moveTo(876, 574);
  ctx.lineTo(975, 448);
  ctx.stroke();
  mCtx.strokeStyle = '#cccccc';
  mCtx.lineWidth = 2.6;
  mCtx.beginPath();
  mCtx.moveTo(771, 558);
  mCtx.lineTo(872, 434);
  mCtx.moveTo(876, 574);
  mCtx.lineTo(975, 448);
  mCtx.stroke();
  ctx.restore();

  // Single clean rudder hinge seam line (subtle Albedo + clean Normal groove)
  ctx.strokeStyle = 'rgba(0, 36, 70, 0.34)';
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  ctx.moveTo(840, 554);
  ctx.lineTo(899, 432);
  ctx.moveTo(944, 568);
  ctx.lineTo(1003, 445);
  ctx.stroke();

  hCtx.strokeStyle = '#505050';
  hCtx.lineWidth = 1.1;
  hCtx.beginPath();
  hCtx.moveTo(840, 554);
  hCtx.lineTo(899, 432);
  hCtx.moveTo(944, 568);
  hCtx.lineTo(1003, 445);
  hCtx.stroke();
  ctx.restore();

  // 8. A350 Curved Blended Winglets (Sharklets)
  ctx.fillStyle = AIRBUS_GREY;
  ctx.fillRect(737, 0, 90, 115);

  const wlInGrad = ctx.createLinearGradient(856, 718, 1016, 770);
  wlInGrad.addColorStop(0.0, CSN_BLUE_TOP);
  wlInGrad.addColorStop(1.0, CSN_BLUE_DEEP);
  ctx.fillStyle = wlInGrad;
  ctx.fillRect(856, 718, 160, 52);

  // 9. Rolls-Royce Trent XWB Engine Cowlings (U=712..810, V=138..318) -> Satin White + Cowling Latches & Warning Triangles
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const ex0 = Math.round(712 * albedoScale);
  const ey0 = Math.round(138 * albedoScale);
  const ew = Math.round(98 * albedoScale);
  const eh = Math.round(180 * albedoScale);
  const engData = ctx.getImageData(ex0, ey0, ew, eh);
  const ed = engData.data;
  for (let py = 0; py < eh; py++) {
    for (let px = 0; px < ew; px++) {
      const idx = (py * ew + px) * 4;
      const r = ed[idx], g = ed[idx + 1], b = ed[idx + 2];
      const isSlateBlue = b > r + 18 && b > 80 && b < 155 && r > 35 && r < 95 && g > 55 && g < 120;
      if (isSlateBlue) {
        const t = px / ew;
        const shade = Math.round(234 + Math.sin(t * Math.PI) * 12);
        ed[idx] = shade;
        ed[idx + 1] = Math.min(250, shade + 2);
        ed[idx + 2] = Math.min(252, shade + 4);
      }
    }
  }
  ctx.putImageData(engData, ex0, ey0);
  ctx.restore();

  // Add realistic Trent XWB cowl access seams + red intake warning chevron
  ctx.save();
  ctx.strokeStyle = 'rgba(42, 54, 68, 0.28)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(726, 154);
  ctx.lineTo(726, 304);
  ctx.moveTo(758, 154);
  ctx.lineTo(758, 304);
  ctx.stroke();
  hCtx.strokeStyle = '#505050';
  hCtx.lineWidth = 1.1;
  hCtx.beginPath();
  hCtx.moveTo(726, 154);
  hCtx.lineTo(726, 304);
  hCtx.moveTo(758, 154);
  hCtx.lineTo(758, 304);
  hCtx.stroke();

  // Red "JET INTAKE" warning triangles on both sides of Trent XWB nacelle
  ctx.fillStyle = '#dc2626';
  for (const wy of [195, 268]) {
    ctx.beginPath();
    ctx.moveTo(736, wy);
    ctx.lineTo(745, wy - 3.2);
    ctx.lineTo(745, wy + 3.2);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // 10. Horizontal Stabilizers (strictly V >= 785: U=905..1024, V=785..1024)
  //     Clean Airbus Light Metallic Grey + darker Coroguard box + panel seams & elevator hinge
  ctx.save();
  ctx.fillStyle = AIRBUS_GREY;
  ctx.fillRect(905, 785, 119, 239);
  ctx.fillStyle = AIRBUS_COROGUARD;
  ctx.globalAlpha = 0.42;
  ctx.fillRect(932, 810, 44, 190);
  ctx.globalAlpha = 1.0;

  // Metallic silver leading-edge strip on horizontal stabilizers
  ctx.fillStyle = '#dde5ee';
  ctx.fillRect(905, 785, 12, 239);
  mCtx.fillStyle = '#c8c8c8';
  mCtx.fillRect(905, 785, 12, 239);
  rCtx.fillStyle = '#383838';
  rCtx.fillRect(905, 785, 12, 239);

  // Panel lines & elevator hinge seam
  ctx.strokeStyle = 'rgba(42, 54, 68, 0.24)';
  ctx.lineWidth = 0.75;
  ctx.beginPath();
  ctx.moveTo(980, 785);
  ctx.lineTo(980, 1024);
  for (let hy = 820; hy < 1015; hy += 32) {
    ctx.moveTo(905, hy);
    ctx.lineTo(1024, hy);
  }
  ctx.stroke();

  hCtx.strokeStyle = '#505050';
  hCtx.lineWidth = 1.1;
  hCtx.beginPath();
  hCtx.moveTo(980, 785);
  hCtx.lineTo(980, 1024);
  hCtx.stroke();

  // Matte-satin composite roughness on horizontal stabilizers
  rCtx.fillStyle = '#8a8a8a';
  rCtx.fillRect(917, 785, 107, 239);
  ctx.restore();

  const normalCanvas = bakeNormalCanvasFromHeight(heightCanvas, 1.15);
  return { albedoCanvas, normalCanvas, roughCanvas, metalCanvas };
}

// ============================================================================
// PUBLIC API
// ============================================================================

export const AIRLINE_LIVERIES = {
  B787: {
    airlineCn: '美国航空',
    airlineEn: 'American Airlines',
    registration: 'N820AL',
  },
  A380: {
    airlineCn: '卡塔尔航空',
    airlineEn: 'Qatar Airways',
    registration: 'A7-APA',
  },
  B737: {
    airlineCn: '中国国际航空',
    airlineEn: 'Air China',
    registration: 'B-5498',
  },
  A380: {
    qatar: {
      id: 'qatar',
      airlineCn: '卡塔尔航空',
      airlineEn: 'Qatar Airways',
      registration: 'A7-APA',
      fuselagePbr: { roughness: 0.24, metalness: 0.24, clearcoat: 0.46, envMapIntensity: 0.56 },
      finPbr: { roughness: 0.24, metalness: 0.16, clearcoat: 0.44, envMapIntensity: 0.52 },
      nacellePbr: { roughness: 0.24, metalness: 0.24, clearcoat: 0.44, envMapIntensity: 0.56 },
      wingletPbr: { roughness: 0.24, metalness: 0.16, clearcoat: 0.42, envMapIntensity: 0.52 },
      async buildTextures() {
        const [oryxSilver, oryxBurgundy] = await Promise.all([
          getProcessedEmblem('qatar_oryx_silver', qatarOryxUrl, 'qatar_oryx_mask', [212, 216, 222]),
          getProcessedEmblem('qatar_oryx_burgundy', qatarOryxUrl, 'qatar_oryx_mask', [92, 6, 50]),
        ]);
        return paintParametricQatarA380Pack(oryxSilver, oryxBurgundy);
      },
    },
    japan: {
      id: 'japan',
      airlineCn: '日本政府专机',
      airlineEn: 'Japan Air Self-Defense Force',
      registration: '0001',
      fuselagePbr: { roughness: 0.24, metalness: 0.14, clearcoat: 0.46, envMapIntensity: 0.54 },
      finPbr: { roughness: 0.24, metalness: 0.14, clearcoat: 0.44, envMapIntensity: 0.52 },
      nacellePbr: { roughness: 0.24, metalness: 0.18, clearcoat: 0.42, envMapIntensity: 0.54 },
      wingletPbr: { roughness: 0.24, metalness: 0.16, clearcoat: 0.42, envMapIntensity: 0.52 },
      async buildTextures() {
        return paintParametricJapanA380Pack();
      },
    },
  },
  A350: {
    airlineCn: '中国南方航空',
    airlineEn: 'China Southern',
    registration: 'B-309W',
  },
};

export async function applyAirlineLivery(wrapper, aircraftId, size, { useNoLogo = false, envMap = null } = {}) {
  if (useNoLogo) return;
  if (aircraftId !== 'B787' && aircraftId !== 'A380' && aircraftId !== 'B737' && aircraftId !== 'A350') return;

  const meshes = [];
  let baseImage = null;
  wrapper.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    meshes.push(obj);
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!baseImage && m.map?.image) baseImage = m.map.image;
    }
  });
  if (!baseImage || meshes.length === 0) return;

  if (aircraftId === 'B787') {
    const aaSymbol = await getProcessedEmblem('aa_symbol', aaFlightSymbolUrl, 'aa_symbol');
    const portCanvas = paintAmericanB787Canvas(baseImage, aaSymbol, false);
    const stbdCanvas = paintAmericanB787Canvas(baseImage, aaSymbol, true);
    const portTex = makeCanvasTexture(portCanvas);
    const stbdTex = makeCanvasTexture(stbdCanvas);

    let stbdMat = null;
    for (const mesh of meshes) {
      const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      mat.map = portTex;
      mat.roughness = 0.34;
      mat.metalness = 0.26;
      mat.envMap = envMap;
      mat.envMapIntensity = 0.48;
      mat.needsUpdate = true;

      if (!stbdMat) {
        stbdMat = mat.clone();
        stbdMat.map = stbdTex;
        stbdMat.roughness = mat.roughness;
        stbdMat.metalness = mat.metalness;
        stbdMat.envMap = mat.envMap;
        stbdMat.envMapIntensity = mat.envMapIntensity;
        if (mat.isMeshPhysicalMaterial || mat.isMeshPhysicalNodeMaterial) {
          stbdMat.clearcoat = mat.clearcoat;
          stbdMat.clearcoatRoughness = mat.clearcoatRoughness;
          stbdMat.ior = mat.ior;
        }
        stbdMat.shadowSide = mat.shadowSide;
        stbdMat.needsUpdate = true;
      }
    }
    if (stbdMat) {
      splitStarboardFuselageMesh(wrapper, size, stbdMat, (_u, v) => v > 0.70);
    }
  } else if (aircraftId === 'A380') {
    const [oryxSilver, oryxBurgundy, oryxGhost] = await Promise.all([
      getProcessedEmblem('qatar_oryx_silver', qatarOryxUrl, 'qatar_oryx_mask', [212, 216, 222]),
      getProcessedEmblem('qatar_oryx_burgundy', qatarOryxUrl, 'qatar_oryx_mask', [92, 6, 50]),
      getProcessedEmblem('qatar_oryx_ghost', qatarOryxUrl, 'qatar_oryx_mask', [124, 130, 142]),
    ]);
    const portCanvas = paintQatarA380Canvas(baseImage, oryxSilver, oryxBurgundy, oryxGhost, false);
    const stbdCanvas = paintQatarA380Canvas(baseImage, oryxSilver, oryxBurgundy, oryxGhost, true);
    const portTex = makeCanvasTexture(portCanvas);
    const stbdTex = makeCanvasTexture(stbdCanvas);

    let stbdMat = null;
    for (const mesh of meshes) {
      const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      mat.map = portTex;
      mat.roughness = 0.38;
      mat.metalness = 0.14;
      mat.envMap = envMap;
      mat.envMapIntensity = 0.42;
      mat.needsUpdate = true;

      if (!stbdMat) {
        stbdMat = mat.clone();
        stbdMat.map = stbdTex;
        stbdMat.roughness = mat.roughness;
        stbdMat.metalness = mat.metalness;
        stbdMat.envMap = mat.envMap;
        stbdMat.envMapIntensity = mat.envMapIntensity;
        if (mat.isMeshPhysicalMaterial || mat.isMeshPhysicalNodeMaterial) {
          stbdMat.clearcoat = mat.clearcoat;
          stbdMat.clearcoatRoughness = mat.clearcoatRoughness;
          stbdMat.ior = mat.ior;
        }
        stbdMat.shadowSide = mat.shadowSide;
        stbdMat.needsUpdate = true;
      }
    }
    if (stbdMat) {
      splitStarboardFuselageMesh(wrapper, size, stbdMat, (_u, v) => v > 0.43 && v < 0.60);
    }
  } else if (aircraftId === 'B737') {
    const phoenixRed = await getProcessedEmblem('air_china_phoenix_red', airChinaPhoenixUrl, 'air_china_red', [230, 0, 18]);
    const liveryCanvas = paintAirChinaB737Canvas(baseImage, phoenixRed);
    const liveryTex = makeCanvasTexture(liveryCanvas);

    for (const mesh of meshes) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        m.map = liveryTex;
        m.roughness = 0.38;
        m.metalness = 0.10;
        m.envMap = envMap;
        m.envMapIntensity = 0.42;
        m.needsUpdate = true;
      }
    }
  } else if (aircraftId === 'A350') {
    const [kapokImg, wordmarkImg] = await Promise.all([
      loadImage(chinaSouthernKapokUrl),
      loadImage(chinaSouthernWordmarkUrl),
    ]);
    const { albedoCanvas, normalCanvas, roughCanvas, metalCanvas } = paintChinaSouthernA350PBRPack(
      baseImage,
      kapokImg,
      wordmarkImg,
    );
    const liveryTex = makeCanvasTexture(albedoCanvas, { linear: false, anisotropy: 16 });
    const normalTex = makeCanvasTexture(normalCanvas, { linear: true, anisotropy: 8 });
    const roughTex = makeCanvasTexture(roughCanvas, { linear: true, anisotropy: 8 });
    const metalTex = makeCanvasTexture(metalCanvas, { linear: true, anisotropy: 8 });

    for (const mesh of meshes) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        m.map = liveryTex;
        m.normalMap = normalTex;
        m.normalScale = new THREE.Vector2(0.28, 0.28);
        m.roughnessMap = roughTex;
        m.roughness = 1.0; // modulated cleanly by roughTex (0.08 glass .. 0.41 paint .. 0.54 wing)
        m.metalnessMap = metalTex;
        m.metalness = 1.0; // modulated cleanly by metalTex (0.09 paint .. 0.82 bare metal)
        m.envMap = envMap;
        m.envMapIntensity = 0.44;
        if (m.isMeshPhysicalMaterial || m.isMeshPhysicalNodeMaterial) {
          m.clearcoat = 0.34;
          m.clearcoatRoughness = 0.22;
        }
        m.needsUpdate = true;
      }
    }
  }
}

// ============================================================================
// HOT-SWAPPABLE PARAMETRIC HQ LIVERY SYSTEM (For Blender Parametric Airframes)
// Clean non-mirrored Port/Starboard UVs -> Zero reload runtime airline switching!
// ============================================================================

const parametricTextureCache = new Map();

/**
 * Draws the authentic post-2013 FutureBrand American Airlines B787-9 vertical fin & rudder
 * onto the clean 1024x1024 Fin canvas (top half y=0..512 = Port, bottom half y=512..1024 = Starboard).
 * Both sides share exact world (s, y) coordinates with the rudder so stripes flow seamlessly!
 */
function paintParametricAAFinCanvas() {
  const W = 1024;
  const H = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const drawSide = (yOffset, isStarboard) => {
    const halfH = H * 0.5; // 512 px
    // Map world fin height y in [1.9..12.5] -> canvas y in [yOffset + halfH .. yOffset]
    const finTop = yOffset + 6;
    const finBot = yOffset + halfH - 4;
    const finH = finBot - finTop;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yOffset, W, halfH);
    ctx.clip();

    // 1. 11 alternating horizontal crimson-red & two-tone pearl-white/silver stripes across full fin height
    const numStripes = 11;
    const bandH = finH / numStripes;
    for (let i = 0; i < numStripes; i++) {
      const yA = finTop + i * bandH;
      const isRed = i % 2 === 0;
      if (isRed) {
        const rg = ctx.createLinearGradient(0, yA, 0, yA + bandH);
        rg.addColorStop(0.0, '#9e0b22');
        rg.addColorStop(0.45, '#dc1432');
        rg.addColorStop(0.72, '#e81c3a');
        rg.addColorStop(1.0, '#ad0d25');
        ctx.fillStyle = rg;
        ctx.fillRect(0, yA - 0.5, W, bandH + 1.0);
      } else {
        // Two-tone pearl-white upper half + metallic silver-grey lower half
        ctx.fillStyle = '#f8fafd';
        ctx.fillRect(0, yA - 0.5, W, bandH * 0.5 + 0.8);
        const sg = ctx.createLinearGradient(0, 0, W, 0);
        sg.addColorStop(0.0, '#cbd3dd');
        sg.addColorStop(0.5, '#dee4ec');
        sg.addColorStop(1.0, '#c4ccd6');
        ctx.fillStyle = sg;
        ctx.fillRect(0, yA + bandH * 0.5, W, bandH * 0.5 + 0.8);
      }
    }
    ctx.fillStyle = '#bd102a';
    ctx.fillRect(0, yOffset, W, finTop - yOffset + 1);
    ctx.fillRect(0, finBot - 1, W, yOffset + halfH - finBot + 2);

    // 2. Swept Diagonal Multi-Tone Metallic BLUE Field hugging the vertical fin leading edge!
    //    Fin geometry: s_min=46.5, s_max=63.6 (ds=17.1).
    //    At top tip (y=12.4): LE s=60.15 (u_port=0.80), TE s=63.4 (u_port=0.99) -> blue extends to u_port=0.88
    //    At stripe #8 (y~4.7): LE s=51.1 (u_port=0.27), TE s=61.1 (u_port=0.85) -> blue extends to u_port=0.53
    const blueBotY = finTop + bandH * 8;
    const mapX = (uPort) => (isStarboard ? (1.0 - uPort) * W : uPort * W);

    ctx.save();
    ctx.beginPath();
    if (!isStarboard) {
      ctx.moveTo(0, yOffset);
      ctx.lineTo(mapX(0.88), yOffset);
      ctx.lineTo(mapX(0.87), finTop);
      ctx.lineTo(mapX(0.52), blueBotY);
      ctx.lineTo(0, blueBotY);
    } else {
      ctx.moveTo(W, yOffset);
      ctx.lineTo(mapX(0.88), yOffset);
      ctx.lineTo(mapX(0.87), finTop);
      ctx.lineTo(mapX(0.52), blueBotY);
      ctx.lineTo(W, blueBotY);
    }
    ctx.closePath();
    ctx.clip();

    const numBlueBars = 14;
    const blueBarH = (blueBotY - yOffset) / numBlueBars;
    for (let b = 0; b < numBlueBars; b++) {
      const yA = yOffset + b * blueBarH;
      const isBright = b % 2 === 1;
      const bg = ctx.createLinearGradient(0, 0, W, 0);
      if (isBright) {
        bg.addColorStop(0.0, '#00509e');
        bg.addColorStop(0.5, '#0c88e2');
        bg.addColorStop(1.0, '#005fb8');
      } else {
        bg.addColorStop(0.0, '#00214f');
        bg.addColorStop(0.5, '#003e80');
        bg.addColorStop(1.0, '#00285e');
      }
      ctx.fillStyle = bg;
      ctx.fillRect(0, yA - 0.5, W, blueBarH + 1.0);
    }
    ctx.restore();

    // Subtle crisp metallic highlight along the diagonal blue/red border
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(mapX(0.87), finTop);
    ctx.lineTo(mapX(0.52), blueBotY);
    ctx.stroke();

    // Fine aerospace rivet/panel lines across fin
    ctx.strokeStyle = 'rgba(20, 30, 44, 0.14)';
    ctx.lineWidth = 1.1;
    for (let k = 1; k <= 5; k++) {
      const yLine = finTop + (finH * k) / 6;
      ctx.beginPath();
      ctx.moveTo(0, yLine);
      ctx.lineTo(W, yLine);
      ctx.stroke();
    }

    ctx.restore();
  };

  drawSide(0, false);        // Port side (top half, v in [0.5, 1.0])
  drawSide(H * 0.5, true);   // Starboard side (bottom half, v in [0.0, 0.5])
  return canvas;
}

/**
 * Draws the 4096x2048 high-resolution American Airlines Boeing 787-9 fuselage canvas
 * onto the clean non-mirrored Port/Starboard cylindrical UV layout:
 *  - Port half:      y in [0..1024], u = s / 62.81 (nose left -> tail right)
 *  - Starboard half: y in [1024..2048], u = 1 - s / 62.81 (tail left -> nose right, 100% upright text!)
 */
function paintParametricAAFuselageCanvas(aaSymbolCanvas) {
  const W = 4096;
  const H = 2048;
  const HALF_H = H * 0.5; // 1024 px per side
  const LENGTH = 64.52; // Sleek elongated Boeing 787-8 fuselage matching Blender hull.py

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // Paired pixel-exact night cabin window emissive canvas (pure black everywhere except cabin/door windows!)
  // Cockpit windshield is a separate 3D Glass mesh -> NEVER glows at night!
  const emisCanvas = document.createElement('canvas');
  emisCanvas.width = W;
  emisCanvas.height = H;
  const eCtx = emisCanvas.getContext('2d');
  eCtx.imageSmoothingEnabled = true;
  eCtx.imageSmoothingQuality = 'high';
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, W, H);

  const drawSide = (yOff, isStarboard) => {
    const sToX = (s) => (isStarboard ? (1.0 - s / LENGTH) * W : (s / LENGTH) * W);
    // Vertical coordinate helper: frac=1.0 (dorsal crown -> yOff), frac=0.5 (equator -> yOff+512), frac=0.0 (belly -> yOff+1024)
    const fracToY = (frac) => yOff + HALF_H * (1.0 - frac);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yOff, W, HALF_H);
    ctx.clip();

    eCtx.save();
    eCtx.beginPath();
    eCtx.rect(0, yOff, W, HALF_H);
    eCtx.clip();

    // 1. Iconic American Airlines "Silver Mica" pearlescent fuselage gradient (crown -> belly)
    const fg = ctx.createLinearGradient(0, yOff, 0, yOff + HALF_H);
    fg.addColorStop(0.00, '#dfe4ec');
    fg.addColorStop(0.24, '#d6dce5');
    fg.addColorStop(0.50, '#cbd2dc');
    fg.addColorStop(0.74, '#bcc5d1');
    fg.addColorStop(1.00, '#adb7c4');
    ctx.fillStyle = fg;
    ctx.fillRect(0, yOff, W, HALF_H);

    // Subtle fuselage composite barrel section seams (3D arched radome seam is now native Blender geometry!)
    ctx.strokeStyle = 'rgba(72, 84, 98, 0.14)';
    ctx.lineWidth = 1.4;
    for (const sSeam of [6.4, 14.0, 23.8, 33.1, 41.8, 51.4, 56.8]) {
      const x = sToX(sSeam);
      ctx.beginPath();
      ctx.moveTo(x, yOff + 40);
      ctx.lineTo(x, yOff + HALF_H - 40);
      ctx.stroke();
    }

    // 2. Authentic Boeing 787-8 Electrochromic Oval Passenger Windows (~68 densely spaced realistic windows per side!)
    const winY = fracToY(0.556);
    let winIndex = 0;
    const draw787Window = (sPos) => {
      const idx = winIndex++;
      const x = sToX(sPos);
      const rx = 9.0;
      const ry = 19.5;
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(x, winY, rx + 2.0, ry + 2.0, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(116, 128, 144, 0.80)';
      ctx.fill();

      const wg = ctx.createLinearGradient(x, winY - ry, x, winY + ry);
      wg.addColorStop(0.0, '#0a1522');
      wg.addColorStop(0.55, '#182c42');
      wg.addColorStop(1.0, '#315273');
      ctx.beginPath();
      ctx.ellipse(x, winY, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = wg;
      ctx.fill();

      ctx.beginPath();
      ctx.ellipse(x - rx * 0.14, winY - ry * 0.28, rx * 0.50, ry * 0.24, -0.1, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(215, 236, 255, 0.34)';
      ctx.fill();
      ctx.restore();

      // Night cabin interior glow (deterministic per-window electrochromic dim variation!)
      const hVal = Math.abs(Math.sin((idx + 1) * 12.9898 + (isStarboard ? 78.233 : 41.157)) * 43758.5453) % 1;
      // ~14% dimmed dark shades, ~20% half-dimmed warm amber, ~66% softly lit warm cabin interior
      const glowAlpha = hVal < 0.14 ? 0.12 : hVal < 0.34 ? 0.48 : (0.76 + (hVal - 0.34) * 0.36);
      const erx = rx - 1.1; // Slight inset so warm glow never bleeds onto exterior fuselage paint
      const ery = ry - 1.4;
      eCtx.save();
      const eg = eCtx.createLinearGradient(x, winY - ery, x, winY + ery);
      eg.addColorStop(0.00, `rgba(255, 241, 208, ${(glowAlpha * 0.96).toFixed(3)})`);
      eg.addColorStop(0.48, `rgba(255, 212, 142, ${(glowAlpha * 0.92).toFixed(3)})`);
      eg.addColorStop(0.84, `rgba(232, 162, 78, ${(glowAlpha * 0.72).toFixed(3)})`);
      eg.addColorStop(1.00, `rgba(175, 108, 46, ${(glowAlpha * 0.45).toFixed(3)})`);
      eCtx.beginPath();
      eCtx.ellipse(x, winY, erx, ery, 0, 0, Math.PI * 2);
      eCtx.fillStyle = eg;
      eCtx.fill();
      eCtx.restore();
    };

    const windowRanges = [
      [8.4, 19.6, 0.54],   // Forward business cabin (between Door 1 @ 6.75m & Door 2 @ 21.1m!)
      [22.7, 35.4, 0.54],  // Mid cabin over wing (~24 windows!)
      [38.7, 51.8, 0.54],  // Aft economy cabin (~25 windows!)
    ];
    for (const [sA, sB, step] of windowRanges) {
      for (let s = sA; s <= sB + 0.01; s += step) {
        draw787Window(s);
      }
    }

    // 3. 4 Main Boeing 787-8 Passenger Doors per side (Door 1 @ 6.75m aligned with nose shoulder!)
    const doorY = fracToY(0.530);
    const draw787Door = (sPos) => {
      const x = sToX(sPos);
      const w = 58;
      const h = 158;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x - w / 2, doorY - h / 2, w, h, 12);
      ctx.strokeStyle = 'rgba(68, 78, 92, 0.85)';
      ctx.lineWidth = 3.0;
      ctx.stroke();

      ctx.beginPath();
      ctx.roundRect(x - w / 2 + 5, doorY - h / 2 + 5, w - 10, h - 10, 9);
      ctx.strokeStyle = 'rgba(240, 245, 252, 0.40)';
      ctx.lineWidth = 1.3;
      ctx.stroke();

      ctx.beginPath();
      ctx.ellipse(x, doorY - h * 0.22, 7.6, 13.5, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#142538';
      ctx.fill();
      ctx.strokeStyle = 'rgba(116, 128, 144, 0.85)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.fillStyle = 'rgba(92, 104, 118, 0.86)';
      ctx.fillRect(x - 14, doorY - 2, 28, 5.0);
      ctx.fillStyle = 'rgba(210, 28, 42, 0.84)';
      ctx.fillRect(x - 9, doorY + h * 0.30, 18, 3.8);
      ctx.restore();

      // Subtle warm galley glow inside the small oval passenger door porthole at night
      eCtx.save();
      const dwy = doorY - h * 0.22;
      const dg = eCtx.createRadialGradient(x, dwy - 2, 1, x, dwy, 12);
      dg.addColorStop(0.0, 'rgba(255, 244, 218, 0.92)');
      dg.addColorStop(0.65, 'rgba(255, 210, 145, 0.72)');
      dg.addColorStop(1.0, 'rgba(195, 130, 62, 0.35)');
      eCtx.beginPath();
      eCtx.ellipse(x, dwy, 6.6, 12.2, 0, 0, Math.PI * 2);
      eCtx.fillStyle = dg;
      eCtx.fill();
      eCtx.restore();
    };
    for (const sDoor of [6.75, 21.1, 37.1, 53.4]) {
      draw787Door(sDoor);
    }

    // 4. Prominent Real-World "American" Wordmark + Official Red/White/Blue Flight Symbol!
    const titleY = fracToY(0.638);
    ctx.save();
    ctx.font = '600 132px "Segoe UI", "Helvetica Neue", Arial, sans-serif';
    ctx.fillStyle = '#3d4550';
    ctx.textBaseline = 'middle';
    if (!isStarboard) {
      const xText = sToX(8.4);
      ctx.textAlign = 'left';
      ctx.fillText('American', xText, titleY);
      if (aaSymbolCanvas) {
        const textW = ctx.measureText('American').width;
        ctx.drawImage(aaSymbolCanvas, xText + textW + 20, titleY - 120, 228, 228);
      }
    } else {
      const xRight = sToX(8.4);
      const textW = ctx.measureText('American').width;
      const symSize = 228;
      const xStart = xRight - textW - symSize - 20;
      ctx.textAlign = 'left';
      ctx.fillText('American', xStart, titleY);
      if (aaSymbolCanvas) {
        ctx.drawImage(aaSymbolCanvas, xStart + textW + 20, titleY - 120, symSize, symSize);
      }
    }
    ctx.restore();

    // 5. US Flag, Oneworld Alliance Badge, BOEING 787-8 Stencil & Registration N800AN
    const badgeY = fracToY(0.552);
    const flagW = 58;
    const flagH = 34;
    const flagX = sToX(5.45) - flagW * 0.5;
    drawUSFlag(ctx, flagX, badgeY - flagH * 0.5, flagW, flagH);
    drawOneworldBadge(ctx, sToX(7.65), fracToY(0.556), 15);

    ctx.save();
    ctx.font = '700 30px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#3e4752';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText('N800AN', sToX(49.4), fracToY(0.606));
    ctx.font = '600 20px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#505a66';
    ctx.fillText('BOEING 787-8', sToX(5.35), fracToY(0.478));
    ctx.restore();

    // Subtle lower-belly cargo door outlines (starboard side)
    if (isStarboard) {
      ctx.strokeStyle = 'rgba(72, 84, 98, 0.55)';
      ctx.lineWidth = 2.4;
      const cargoY = fracToY(0.32);
      for (const sCargo of [14.65, 44.45]) {
        ctx.strokeRect(sToX(sCargo) - 52, cargoY - 46, 104, 92);
      }
    }

    eCtx.restore();
    ctx.restore();
  };

  drawSide(0, false);       // Port (top half, v in [0.5, 1.0])
  drawSide(HALF_H, true);   // Starboard (bottom half, v in [0.0, 0.5])
  return { albedoCanvas: canvas, emissiveCanvas: emisCanvas };
}

/**
 * Draws the 1024x512 American Airlines GEnx-1B engine nacelle outer cowling texture
 * (Silver Mica pearlescent finish + subtle access panel lines + red DANGER JET INTAKE markers).
 */
function paintParametricAANacelleCanvas() {
  const W = 1024;
  const H = 512;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // u = 0 (inlet) -> u = 1 (chevrons): smooth Silver Mica metallic gradient
  const ng = ctx.createLinearGradient(0, 0, W, 0);
  ng.addColorStop(0.0, '#dce2ea');
  ng.addColorStop(0.4, '#cdd5df');
  ng.addColorStop(0.85, '#bfc8d4');
  ng.addColorStop(1.0, '#b4becb');
  ctx.fillStyle = ng;
  ctx.fillRect(0, 0, W, H);

  // Subtle longitudinal cowl panel latch lines
  ctx.strokeStyle = 'rgba(56, 66, 78, 0.24)';
  ctx.lineWidth = 1.6;
  for (const yFrac of [0.25, 0.5, 0.75]) {
    ctx.beginPath();
    ctx.moveTo(75, H * yFrac);
    ctx.lineTo(W * 0.88, H * yFrac);
    ctx.stroke();
  }

  // Authentic red aviation "DANGER" intake warning triangles cleanly behind the wide matte-aluminum inlet band
  const drawWarning = (cy) => {
    ctx.save();
    ctx.fillStyle = '#c8192e';
    ctx.beginPath();
    ctx.moveTo(255, cy);
    ctx.lineTo(292, cy - 10);
    ctx.lineTo(292, cy + 10);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(298, cy - 3.2, 54, 6.4);
    ctx.restore();
  };
  drawWarning(H * 0.04);
  drawWarning(H * 0.50);
  drawWarning(H * 0.96);

  return canvas;
}

/**
 * Draws the 4096x2048 high-resolution Air China Boeing 737-8 (MAX 8) fuselage canvas + paired
 * pixel-exact night cabin-window emissive canvas onto the clean non-mirrored cylindrical UV layout.
 */
function paintParametricAirChinaB737FuselageCanvas(phoenixRed) {
  const W = 4096;
  const H = 2048;
  const HALF_H = H * 0.5;
  const LENGTH = 39.47;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const emisCanvas = document.createElement('canvas');
  emisCanvas.width = W;
  emisCanvas.height = H;
  const eCtx = emisCanvas.getContext('2d');
  eCtx.imageSmoothingEnabled = true;
  eCtx.imageSmoothingQuality = 'high';
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, W, H);

  const BLUE_UPPER = '#004f9f';
  const BLUE_LOWER = '#1976cf';
  const NAVY_TEXT = '#0f2447';

  const drawSide = (yOff, isStarboard) => {
    const sToX = (s) => (isStarboard ? (1.0 - s / LENGTH) * W : (s / LENGTH) * W);
    const fracToY = (frac) => yOff + HALF_H * (1.0 - frac);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yOff, W, HALF_H);
    ctx.clip();

    eCtx.save();
    eCtx.beginPath();
    eCtx.rect(0, yOff, W, HALF_H);
    eCtx.clip();

    // 1. Glossy Air China Aviation White Upper Hull + Soft Metallic-Grey Lower Belly
    const fg = ctx.createLinearGradient(0, yOff, 0, yOff + HALF_H);
    fg.addColorStop(0.00, '#fafcff');
    fg.addColorStop(0.46, '#f4f7fb');
    fg.addColorStop(0.56, '#edf1f6');
    fg.addColorStop(0.64, '#cfd6df');
    fg.addColorStop(1.00, '#bcc5d1');
    ctx.fillStyle = fg;
    ctx.fillRect(0, yOff, W, HALF_H);

    // Subtle narrowbody fuselage barrel station seams
    ctx.strokeStyle = 'rgba(72, 84, 98, 0.12)';
    ctx.lineWidth = 1.4;
    for (const sSeam of [5.65, 11.2, 16.5, 22.8, 28.4, 34.0]) {
      const x = sToX(sSeam);
      ctx.beginPath();
      ctx.moveTo(x, yOff + 40);
      ctx.lineTo(x, yOff + HALF_H - 40);
      ctx.stroke();
    }

    // 2. Iconic Air China Dual Blue Cheatlines (双蓝腰线) tapering cleanly toward nose tip
    const drawCheatBand = (yTopFrac, yBotFrac, color, sStart, sEnd) => {
      const yT = fracToY(yTopFrac);
      const yB = fracToY(yBotFrac);
      const x0 = sToX(sStart);
      const x1 = sToX(sStart + 2.4);
      const x2 = sToX(sEnd);
      const yNose = fracToY(0.35);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x0, yNose);
      ctx.lineTo(x1, yT);
      ctx.lineTo(x2, yT);
      ctx.lineTo(x2, yB);
      ctx.lineTo(x1, yB);
      ctx.closePath();
      ctx.fill();
    };
    drawCheatBand(0.495, 0.452, BLUE_UPPER, 0.85, 38.4);
    drawCheatBand(0.436, 0.402, BLUE_LOWER, 1.35, 38.4);

    // 3. Authentic Boeing 737-8 Passenger Cabin Windows (~39 windows/side) + Night Emissive Map
    const winY = fracToY(0.585);
    let winIdx = 0;
    const draw737Window = (sPos) => {
      const idx = winIdx++;
      const x = sToX(sPos);
      const rx = 12.5;
      const ry = 20.5;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x - rx - 2.2, winY - ry - 2.2, (rx + 2.2) * 2, (ry + 2.2) * 2, 11);
      ctx.fillStyle = 'rgba(116, 128, 144, 0.78)';
      ctx.fill();

      const wg = ctx.createLinearGradient(x, winY - ry, x, winY + ry);
      wg.addColorStop(0.0, '#0a1522');
      wg.addColorStop(0.55, '#172b40');
      wg.addColorStop(1.0, '#2f5070');
      ctx.beginPath();
      ctx.roundRect(x - rx, winY - ry, rx * 2, ry * 2, 9.5);
      ctx.fillStyle = wg;
      ctx.fill();

      ctx.beginPath();
      ctx.ellipse(x - rx * 0.16, winY - ry * 0.28, rx * 0.48, ry * 0.22, -0.1, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(218, 238, 255, 0.34)';
      ctx.fill();
      ctx.restore();

      // Night cabin glow (deterministic per-window shade variation!)
      const hVal = Math.abs(Math.sin((idx + 1) * 14.371 + (isStarboard ? 63.19 : 29.83)) * 43758.5453) % 1;
      const glowAlpha = hVal < 0.16 ? 0.10 : hVal < 0.36 ? 0.50 : (0.78 + (hVal - 0.36) * 0.34);
      eCtx.save();
      const eg = eCtx.createLinearGradient(x, winY - ry + 2, x, winY + ry - 2);
      eg.addColorStop(0.00, `rgba(255, 241, 208, ${(glowAlpha * 0.96).toFixed(3)})`);
      eg.addColorStop(0.48, `rgba(255, 212, 142, ${(glowAlpha * 0.92).toFixed(3)})`);
      eg.addColorStop(0.84, `rgba(232, 162, 78, ${(glowAlpha * 0.72).toFixed(3)})`);
      eg.addColorStop(1.00, `rgba(175, 108, 46, ${(glowAlpha * 0.45).toFixed(3)})`);
      eCtx.beginPath();
      eCtx.roundRect(x - rx + 1.4, winY - ry + 1.6, (rx - 1.4) * 2, (ry - 1.6) * 2, 8.5);
      eCtx.fillStyle = eg;
      eCtx.fill();
      eCtx.restore();
    };

    for (let s = 7.45; s <= 16.25 + 0.01; s += 0.55) draw737Window(s);
    // Two authentic Boeing 737-8 overwing emergency exit hatches with integrated windows
    for (const sOw of [17.08, 18.10]) {
      const xOw = sToX(sOw);
      ctx.save();
      ctx.strokeStyle = 'rgba(72, 84, 98, 0.78)';
      ctx.lineWidth = 3.0;
      ctx.beginPath();
      ctx.roundRect(xOw - 28, winY - 56, 56, 128, 10);
      ctx.stroke();
      ctx.restore();
      draw737Window(sOw);
    }
    for (let s = 19.00; s <= 29.45 + 0.01; s += 0.55) draw737Window(s);

    // 4. Main Passenger Doors L1/R1 (s=5.45 m) & L2/R2 (s=30.85 m) + Night Galley Porthole Glow
    const draw737Door = (sPos, yFrac) => {
      const x = sToX(sPos);
      const cy = fracToY(yFrac);
      const w = 78;
      const h = 196;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x - w / 2, cy - h / 2, w, h, 14);
      ctx.strokeStyle = 'rgba(64, 76, 90, 0.86)';
      ctx.lineWidth = 3.2;
      ctx.stroke();

      ctx.beginPath();
      ctx.roundRect(x - w / 2 + 6, cy - h / 2 + 6, w - 12, h - 12, 10);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.beginPath();
      ctx.roundRect(x - 10, cy - h * 0.27 - 15, 20, 30, 7);
      ctx.fillStyle = '#142538';
      ctx.fill();
      ctx.strokeStyle = 'rgba(116, 128, 144, 0.85)';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      ctx.fillStyle = 'rgba(92, 104, 118, 0.88)';
      ctx.fillRect(x - 18, cy - 2, 36, 5.5);
      ctx.fillStyle = 'rgba(210, 28, 42, 0.84)';
      ctx.fillRect(x - 11, cy + h * 0.30, 22, 4.2);
      ctx.restore();

      eCtx.save();
      const dwy = cy - h * 0.27;
      const dg = eCtx.createRadialGradient(x, dwy - 2, 1, x, dwy, 16);
      dg.addColorStop(0.0, 'rgba(255, 244, 218, 0.92)');
      dg.addColorStop(0.65, 'rgba(255, 210, 145, 0.72)');
      dg.addColorStop(1.0, 'rgba(195, 130, 62, 0.35)');
      eCtx.beginPath();
      eCtx.roundRect(x - 9, dwy - 13, 18, 26, 6);
      eCtx.fillStyle = dg;
      eCtx.fill();
      eCtx.restore();
    };
    draw737Door(5.45, 0.530);
    draw737Door(30.85, 0.555);

    // 5. Authentic Air China Forward Branding (Red Phoenix + 中国国际航空公司 + AIR CHINA + 五星红旗)
    const brandY = fracToY(0.688);
    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const xOrigin = isStarboard ? sToX(16.85) : sToX(7.35);
    if (phoenixRed) {
      drawPhoenixStamp(ctx, phoenixRed, xOrigin + 56, brandY + 4, 132);
    }
    ctx.font = '700 88px "KaiTi", "STKaiti", "FangSong", "SimSun", "Microsoft YaHei", serif';
    ctx.fillStyle = '#0f172a';
    ctx.fillText('中国国际航空公司', xOrigin + 140, brandY - 22);
    ctx.font = '800 44px "Segoe UI", "Helvetica Neue", Arial, sans-serif';
    ctx.fillStyle = NAVY_TEXT;
    ctx.fillText('A I R   C H I N A', xOrigin + 148, brandY + 38);
    drawChinaFlag(ctx, xOrigin + 860, brandY - 30, 118, 72);
    ctx.restore();

    // Star Alliance Badge behind Door 1 & Registration B-5498 (Air China Boeing 737-800!)
    drawStarAllianceBadge(ctx, sToX(6.55), fracToY(0.585), 22);
    ctx.save();
    ctx.font = '700 38px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#111827';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText('B-5498', sToX(27.5), fracToY(0.660));
    ctx.font = '600 22px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#4a5568';
    ctx.fillText('BOEING 737-800', sToX(6.55), fracToY(0.415));
    ctx.restore();

    // Starboard lower-belly cargo doors
    if (isStarboard) {
      ctx.strokeStyle = 'rgba(72, 84, 98, 0.55)';
      ctx.lineWidth = 2.6;
      const cargoY = fracToY(0.31);
      for (const sCargo of [10.4, 24.6]) {
        ctx.strokeRect(sToX(sCargo) - 58, cargoY - 46, 116, 92);
      }
    }

    eCtx.restore();
    ctx.restore();
  };

  drawSide(0, false);
  drawSide(HALF_H, true);
  return { albedoCanvas: canvas, emissiveCanvas: emisCanvas };
}

/** Air China B737-8 Vertical Stabilizer & Rudder (pure glossy white + official Han Meilin Red Phoenix). */
function paintParametricAirChinaB737FinCanvas(phoenixRed) {
  const W = 1024;
  const H = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const drawSide = (yOff, isStarboard) => {
    const halfH = H * 0.5;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yOff, W, halfH);
    ctx.clip();

    const fg = ctx.createLinearGradient(0, yOff, 0, yOff + halfH);
    fg.addColorStop(0.0, '#fafcff');
    fg.addColorStop(1.0, '#eef3f8');
    ctx.fillStyle = fg;
    ctx.fillRect(0, yOff, W, halfH);

    // Subtle aviation panel lines
    ctx.strokeStyle = 'rgba(20, 30, 44, 0.10)';
    ctx.lineWidth = 1.2;
    for (let k = 1; k <= 5; k++) {
      const yLine = yOff + (halfH * k) / 6;
      ctx.beginPath();
      ctx.moveTo(0, yLine);
      ctx.lineTo(W, yLine);
      ctx.stroke();
    }

    // Iconic Han Meilin Red Phoenix centered cleanly on broadened swept tail fin (u_port ~ 0.68, yf ~ 0.52)
    if (phoenixRed) {
      const cx = isStarboard ? W * (1.0 - 0.68) : W * 0.68;
      const cy = yOff + halfH * (1.0 - 0.52);
      ctx.save();
      ctx.translate(cx, cy);
      if (isStarboard) ctx.scale(-1, 1);
      drawPhoenixStamp(ctx, phoenixRed, 0, 0, 310);
      ctx.restore();
    }
    ctx.restore();
  };

  drawSide(0, false);
  drawSide(H * 0.5, true);
  return canvas;
}

/** Air China B737-8 CFM LEAP-1B Nacelle cowling (gloss white + subtle latch lines + red intake danger markers). */
function paintParametricAirChinaB737NacelleCanvas() {
  const W = 1024;
  const H = 512;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const ng = ctx.createLinearGradient(0, 0, W, 0);
  ng.addColorStop(0.0, '#f8fafd');
  ng.addColorStop(0.5, '#f0f4f8');
  ng.addColorStop(1.0, '#e3e9f0');
  ctx.fillStyle = ng;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = 'rgba(56, 66, 78, 0.22)';
  ctx.lineWidth = 1.6;
  for (const yFrac of [0.25, 0.5, 0.75]) {
    ctx.beginPath();
    ctx.moveTo(90, H * yFrac);
    ctx.lineTo(W * 0.88, H * yFrac);
    ctx.stroke();
  }

  const drawWarning = (cy) => {
    ctx.save();
    ctx.fillStyle = '#c8192e';
    ctx.beginPath();
    ctx.moveTo(260, cy);
    ctx.lineTo(295, cy - 10);
    ctx.lineTo(295, cy + 10);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(302, cy - 3.2, 52, 6.4);
    ctx.restore();
  };
  drawWarning(H * 0.04);
  drawWarning(H * 0.50);
  drawWarning(H * 0.96);
  return canvas;
}

/** Air China B737-800 Single Upward Blended Winglet (gloss white with crisp Air China upper-tip trim). */
function paintParametricAirChinaB737WingletCanvas() {
  const W = 512;
  const H = 512;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // v=0 (bottom wingtip knee) -> v=1 (top winglet tip): canvas y=H (bottom) -> y=0 (top)
  ctx.fillStyle = '#f5f8fc';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#004f9f';
  ctx.fillRect(0, 26, W, 30);
  ctx.fillStyle = '#e60012';
  ctx.fillRect(0, 60, W, 18);
  return canvas;
}

/** ANA JA83AN Boeing 737-800 Livery (matching User Reference Photo: Triton Blue + Mohican Sky-Blue + Blue Blended Winglet!). */
function paintParametricANAB737Pack() {
  const W = 4096;
  const H = 2048;
  const HALF_H = H * 0.5;
  const LENGTH = 39.47;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const emisCanvas = document.createElement('canvas');
  emisCanvas.width = W;
  emisCanvas.height = H;
  const eCtx = emisCanvas.getContext('2d');
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, W, H);

  const TRITON = '#0d47a1';
  const MOHICAN = '#1ea8e8';

  const drawSide = (yOff, isStarboard) => {
    const sToX = (s) => (isStarboard ? (1.0 - s / LENGTH) * W : (s / LENGTH) * W);
    const fracToY = (frac) => yOff + HALF_H * (1.0 - frac);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yOff, W, HALF_H);
    ctx.clip();

    const fg = ctx.createLinearGradient(0, yOff, 0, yOff + HALF_H);
    fg.addColorStop(0.00, '#fafcff');
    fg.addColorStop(0.55, '#f2f5f9');
    fg.addColorStop(0.60, '#ccd3dc');
    fg.addColorStop(1.00, '#b5bec9');
    ctx.fillStyle = fg;
    ctx.fillRect(0, yOff, W, HALF_H);

    ctx.fillStyle = TRITON;
    ctx.beginPath();
    ctx.moveTo(sToX(2.0), fracToY(0.42));
    ctx.lineTo(sToX(16.0), fracToY(0.56));
    ctx.lineTo(sToX(38.0), fracToY(0.66));
    ctx.lineTo(sToX(38.0), fracToY(0.54));
    ctx.lineTo(sToX(16.0), fracToY(0.46));
    ctx.lineTo(sToX(2.0), fracToY(0.39));
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = MOHICAN;
    ctx.beginPath();
    ctx.moveTo(sToX(4.5), fracToY(0.41));
    ctx.lineTo(sToX(16.0), fracToY(0.49));
    ctx.lineTo(sToX(38.0), fracToY(0.58));
    ctx.lineTo(sToX(38.0), fracToY(0.51));
    ctx.lineTo(sToX(16.0), fracToY(0.44));
    ctx.lineTo(sToX(4.5), fracToY(0.39));
    ctx.closePath();
    ctx.fill();

    ctx.save();
    ctx.font = 'italic 900 105px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = TRITON;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const xB = isStarboard ? sToX(16.0) : sToX(7.2);
    ctx.fillText('ANA', xB, fracToY(0.675));
    ctx.font = '600 54px "Segoe UI", Arial, sans-serif';
    ctx.fillText('Inspiration of JAPAN', xB + 280, fracToY(0.675));
    ctx.restore();

    const winY = fracToY(0.585);
    let idx = 0;
    for (let s = 7.45; s <= 29.45 + 0.01; s += 0.55) {
      const x = sToX(s);
      const rx = 12.5;
      const ry = 20.5;
      ctx.fillStyle = '#14263b';
      ctx.beginPath();
      ctx.roundRect(x - rx, winY - ry, rx * 2, ry * 2, 9.5);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.65)';
      ctx.lineWidth = 2.0;
      ctx.stroke();

      const hVal = Math.abs(Math.sin((++idx) * 14.371 + (isStarboard ? 63.19 : 29.83)) * 43758.5453) % 1;
      const a = hVal < 0.16 ? 0.12 : (0.75 + hVal * 0.25);
      eCtx.fillStyle = `rgba(255, 224, 160, ${a.toFixed(3)})`;
      eCtx.beginPath();
      eCtx.roundRect(x - rx + 1.5, winY - ry + 1.5, (rx - 1.5) * 2, (ry - 1.5) * 2, 8);
      eCtx.fill();
    }

    ctx.font = '700 38px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#111827';
    ctx.textAlign = 'center';
    ctx.fillText('JA83AN', sToX(31.8), fracToY(0.45));
    ctx.restore();
  };
  drawSide(0, false);
  drawSide(HALF_H, true);

  const finCanvas = document.createElement('canvas');
  finCanvas.width = 1024;
  finCanvas.height = 1024;
  const fCtx = finCanvas.getContext('2d');
  fCtx.fillStyle = TRITON;
  fCtx.fillRect(0, 0, 1024, 1024);
  for (const [yOff, isStbd] of [[0, false], [512, true]]) {
    fCtx.save();
    fCtx.fillStyle = MOHICAN;
    fCtx.fillRect(isStbd ? 0 : 880, yOff, 144, 512);
    const cx = isStbd ? 1024 * 0.36 : 1024 * 0.64;
    const cy = yOff + 512 * 0.50;
    fCtx.translate(cx, cy);
    fCtx.rotate(isStbd ? 0.58 : -0.58);
    fCtx.font = 'italic 900 175px "Segoe UI", Arial, sans-serif';
    fCtx.fillStyle = '#ffffff';
    fCtx.textAlign = 'center';
    fCtx.textBaseline = 'middle';
    fCtx.fillText('ANA', 0, 0);
    fCtx.restore();
  }

  const nacCanvas = document.createElement('canvas');
  nacCanvas.width = 1024;
  nacCanvas.height = 512;
  const nCtx = nacCanvas.getContext('2d');
  const ng = nCtx.createLinearGradient(0, 0, 1024, 0);
  ng.addColorStop(0.0, '#e3e8ee');
  ng.addColorStop(1.0, '#c8d0da');
  nCtx.fillStyle = ng;
  nCtx.fillRect(0, 0, 1024, 512);

  const wlCanvas = document.createElement('canvas');
  wlCanvas.width = 512;
  wlCanvas.height = 512;
  const wCtx = wlCanvas.getContext('2d');
  wCtx.fillStyle = TRITON;
  wCtx.fillRect(0, 0, 512, 512);
  wCtx.fillStyle = MOHICAN;
  wCtx.fillRect(0, 0, 512, 42);

  return {
    Fuselage: makeCanvasTexture(canvas, { linear: false, anisotropy: 16 }),
    FuselageEmissive: makeCanvasTexture(emisCanvas, { linear: false, anisotropy: 16 }),
    Fin: makeCanvasTexture(finCanvas, { linear: false, anisotropy: 12 }),
    Nacelle: makeCanvasTexture(nacCanvas, { linear: false, anisotropy: 8 }),
    Winglet: makeCanvasTexture(wlCanvas, { linear: false, anisotropy: 8 }),
  };
}

/** StarFlyer JA31MC Airbus A320neo 4K Livery (matching User Reference Photo: Jet-Black & White + SF Monogram!). */
function paintParametricStarFlyerA320Pack() {
  const W = 4096;
  const H = 2048;
  const HALF_H = H * 0.5;
  const LENGTH = 37.57;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const emisCanvas = document.createElement('canvas');
  emisCanvas.width = W;
  emisCanvas.height = H;
  const eCtx = emisCanvas.getContext('2d');
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, W, H);

  const JET_BLACK = '#10141a';
  const PURE_WHITE = '#f4f7fb';

  const drawSFMonogram = (tCtx, cx, cy, size, color) => {
    tCtx.save();
    tCtx.translate(cx, cy);
    tCtx.fillStyle = color;
    tCtx.strokeStyle = color;
    tCtx.textAlign = 'center';
    tCtx.textBaseline = 'middle';
    tCtx.font = `italic 400 ${Math.round(size)}px Georgia, "Times New Roman", serif`;
    tCtx.fillText('S', -size * 0.14, -size * 0.08);
    tCtx.fillText('F', size * 0.18, size * 0.14);
    tCtx.lineWidth = Math.max(2, size * 0.032);
    tCtx.beginPath();
    tCtx.moveTo(-size * 0.42, size * 0.02);
    tCtx.bezierCurveTo(-size * 0.10, -size * 0.22, size * 0.18, size * 0.26, size * 0.46, -size * 0.04);
    tCtx.stroke();
    tCtx.restore();
  };

  const drawSide = (yOff, isStarboard) => {
    const sToX = (s) => (isStarboard ? (1.0 - s / LENGTH) * W : (s / LENGTH) * W);
    const fracToY = (frac) => yOff + HALF_H * (1.0 - frac);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yOff, W, HALF_H);
    ctx.clip();

    // Upper jet-black fuselage with subtle satin metallic sheen
    const bg = ctx.createLinearGradient(0, yOff, 0, yOff + HALF_H);
    bg.addColorStop(0.00, '#181e27');
    bg.addColorStop(0.42, JET_BLACK);
    bg.addColorStop(0.65, '#0b0e13');
    bg.addColorStop(1.00, '#12161d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, yOff, W, HALF_H);

    // Signature StarFlyer sweeping crisp white lower belly curving gracefully up to the tailcone!
    ctx.fillStyle = PURE_WHITE;
    ctx.beginPath();
    ctx.moveTo(sToX(0.0), fracToY(0.32));
    ctx.lineTo(sToX(18.5), fracToY(0.32));
    ctx.bezierCurveTo(
      sToX(24.0), fracToY(0.33),
      sToX(28.0), fracToY(0.55),
      sToX(35.0), fracToY(0.66),
    );
    ctx.lineTo(sToX(37.57), fracToY(0.66));
    ctx.lineTo(sToX(37.57), yOff + HALF_H);
    ctx.lineTo(sToX(0.0), yOff + HALF_H);
    ctx.closePath();
    ctx.fill();

    // Subtle grey lower aft tailcone heat/fairing panel under horizontal stab
    ctx.fillStyle = '#c8d0da';
    ctx.beginPath();
    ctx.moveTo(sToX(31.5), fracToY(0.38));
    ctx.lineTo(sToX(37.57), fracToY(0.58));
    ctx.lineTo(sToX(37.57), fracToY(0.28));
    ctx.lineTo(sToX(31.5), fracToY(0.24));
    ctx.closePath();
    ctx.fill();

    // Crisp white Airbus doors (Door 1 at s=5.05 m, Twin Overwing Exits at s=14.45/15.40 m, Door 4 at s=29.25 m)
    const drawDoor = (sCenter, wM, yBotFrac, yTopFrac, strokeCol = '#f0f4fa') => {
      const x0 = Math.min(sToX(sCenter - wM * 0.5), sToX(sCenter + wM * 0.5));
      const x1 = Math.max(sToX(sCenter - wM * 0.5), sToX(sCenter + wM * 0.5));
      const yTop = fracToY(yTopFrac);
      const yBot = fracToY(yBotFrac);
      ctx.save();
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.roundRect(x0, yTop, x1 - x0, yBot - yTop, 16);
      ctx.stroke();
      // Small door porthole window
      const wx = 0.5 * (x0 + x1);
      const wy = yTop + (yBot - yTop) * 0.28;
      ctx.fillStyle = '#1b2b3e';
      ctx.beginPath();
      ctx.roundRect(wx - 9, wy - 14, 18, 28, 7);
      ctx.fill();
      eCtx.fillStyle = 'rgba(255, 224, 160, 0.85)';
      eCtx.beginPath();
      eCtx.roundRect(wx - 7.5, wy - 12.5, 15, 25, 6);
      eCtx.fill();
      ctx.restore();
    };
    drawDoor(5.05, 0.88, 0.44, 0.72, '#edf2f8');
    drawDoor(14.55, 0.54, 0.49, 0.65, '#dce4ee');
    drawDoor(15.45, 0.54, 0.49, 0.65, '#dce4ee');
    drawDoor(29.25, 0.84, 0.44, 0.70, '#3a4554');

    // Spaced crisp white "S T A R F L Y E R" titles above forward cabin windows
    ctx.save();
    ctx.fillStyle = '#f5f8fc';
    ctx.font = '600 54px "Segoe UI", Arial, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const letters = 'STARFLYER'.split('');
    const xStart = isStarboard ? sToX(11.4) : sToX(6.15);
    const stepPx = 56;
    letters.forEach((ch, idx) => {
      ctx.fillText(ch, xStart + idx * stepPx, fracToY(0.668));
    });

    // Aft "City of Kitakyushu" & "A320neo" + Registration "JA31MC"
    ctx.font = 'italic 500 26px Georgia, serif';
    ctx.fillStyle = '#e5ebf3';
    ctx.textAlign = 'center';
    ctx.fillText('City of Kitakyushu', sToX(27.0), fracToY(0.655));
    ctx.font = '600 22px "Segoe UI", Arial, sans-serif';
    ctx.fillText('A320neo', sToX(26.6), fracToY(0.515));

    ctx.font = '700 44px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#141921';
    ctx.fillText('JA31MC', sToX(31.25), fracToY(0.51));
    ctx.restore();

    // Authentic Airbus A320neo cabin window row (pixel-aligned day & warm golden night emissive!)
    const winY = fracToY(0.585);
    let idx = 0;
    const drawCabinWindow = (sPos) => {
      const x = sToX(sPos);
      const rx = 12.2;
      const ry = 19.5;
      ctx.fillStyle = '#152538';
      ctx.beginPath();
      ctx.roundRect(x - rx, winY - ry, rx * 2, ry * 2, 9.5);
      ctx.fill();
      ctx.strokeStyle = 'rgba(232, 239, 248, 0.85)';
      ctx.lineWidth = 2.6;
      ctx.stroke();

      const hVal = Math.abs(Math.sin((++idx) * 14.371 + (isStarboard ? 63.19 : 29.83)) * 43758.5453) % 1;
      const a = hVal < 0.14 ? 0.14 : (0.76 + hVal * 0.24);
      eCtx.fillStyle = `rgba(255, 224, 160, ${a.toFixed(3)})`;
      eCtx.beginPath();
      eCtx.roundRect(x - rx + 1.6, winY - ry + 1.6, (rx - 1.6) * 2, (ry - 1.6) * 2, 8);
      eCtx.fill();
    };
    // Forward cabin windows (between Door 1 and Overwing exits)
    for (let s = 6.30; s <= 13.85 + 0.01; s += 0.54) drawCabinWindow(s);
    // Aft cabin windows (between Overwing exits and Door 4)
    for (let s = 16.35; s <= 28.25 + 0.01; s += 0.54) drawCabinWindow(s);

    ctx.restore();
  };
  drawSide(0, false);
  drawSide(HALF_H, true);

  // StarFlyer Vertical Stabilizer: jet black with crisp white leading-edge/top trim + graceful white SF monogram
  const finCanvas = document.createElement('canvas');
  finCanvas.width = 1024;
  finCanvas.height = 1024;
  const fCtx = finCanvas.getContext('2d');
  fCtx.fillStyle = JET_BLACK;
  fCtx.fillRect(0, 0, 1024, 1024);
  for (const [yOff, isStbd] of [[0, false], [512, true]]) {
    fCtx.save();
    fCtx.beginPath();
    fCtx.rect(0, yOff, 1024, 512);
    fCtx.clip();

    // Subtle metallic-black vertical gradient
    const fg = fCtx.createLinearGradient(0, yOff, 0, yOff + 512);
    fg.addColorStop(0.0, '#1a202a');
    fg.addColorStop(1.0, '#0d1016');
    fCtx.fillStyle = fg;
    fCtx.fillRect(0, yOff, 1024, 512);

    // Crisp silver-white StarFlyer leading-edge + top cap accent stripe
    fCtx.strokeStyle = '#e8eef6';
    fCtx.lineWidth = 18;
    fCtx.beginPath();
    if (!isStbd) {
      fCtx.moveTo(1024 * 0.24, yOff + 512 * 0.85);
      fCtx.lineTo(1024 * 0.77, yOff + 14);
      fCtx.lineTo(1024 * 0.99, yOff + 14);
    } else {
      fCtx.moveTo(1024 * 0.76, yOff + 512 * 0.85);
      fCtx.lineTo(1024 * 0.23, yOff + 14);
      fCtx.lineTo(1024 * 0.01, yOff + 14);
    }
    fCtx.stroke();

    const cx = isStbd ? 1024 * 0.34 : 1024 * 0.66;
    const cy = yOff + 512 * 0.46;
    drawSFMonogram(fCtx, cx, cy, 210, '#f4f7fb');
    fCtx.restore();
  }

  // StarFlyer CFM LEAP-1A Nacelle: pure gloss white with black SF monogram on both flanks + red intake warning
  const nacCanvas = document.createElement('canvas');
  nacCanvas.width = 1024;
  nacCanvas.height = 512;
  const nCtx = nacCanvas.getContext('2d');
  const ng = nCtx.createLinearGradient(0, 0, 1024, 0);
  ng.addColorStop(0.0, '#f8fafd');
  ng.addColorStop(0.55, '#eef3f8');
  ng.addColorStop(1.0, '#dde4ec');
  nCtx.fillStyle = ng;
  nCtx.fillRect(0, 0, 1024, 512);
  drawSFMonogram(nCtx, 420, 512 * 0.25, 130, '#141922');
  drawSFMonogram(nCtx, 420, 512 * 0.75, 130, '#141922');

  // StarFlyer Airbus Sharklet: sleek jet-black with crisp silver-white leading-edge trim!
  const wlCanvas = document.createElement('canvas');
  wlCanvas.width = 512;
  wlCanvas.height = 512;
  const wCtx = wlCanvas.getContext('2d');
  wCtx.fillStyle = JET_BLACK;
  wCtx.fillRect(0, 0, 512, 512);
  wCtx.fillStyle = '#e8eef6';
  wCtx.fillRect(0, 0, 72, 512);

  return {
    Fuselage: makeCanvasTexture(canvas, { linear: false, anisotropy: 16 }),
    FuselageEmissive: makeCanvasTexture(emisCanvas, { linear: false, anisotropy: 16 }),
    Fin: makeCanvasTexture(finCanvas, { linear: false, anisotropy: 12 }),
    Nacelle: makeCanvasTexture(nacCanvas, { linear: false, anisotropy: 8 }),
    Winglet: makeCanvasTexture(wlCanvas, { linear: false, anisotropy: 8 }),
  };
}

/** Air China Boeing 747-8I (B-2487) 4K Double-Deck Livery matching User Reference Photo 2! */
function paintParametricAirChinaB747Pack(phoenixRed) {
  const W = 4096;
  const H = 2048;
  const HALF_H = H * 0.5;
  const LENGTH = 76.25;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const emisCanvas = document.createElement('canvas');
  emisCanvas.width = W;
  emisCanvas.height = H;
  const eCtx = emisCanvas.getContext('2d');
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, W, H);

  const BLUE_MAIN = '#0b4ca0';
  const BLUE_LIGHT = '#1b6dc8';

  const drawSide = (yOff, isStarboard) => {
    const sToX = (s) => (isStarboard ? (1.0 - s / LENGTH) * W : (s / LENGTH) * W);
    const fracToY = (frac) => yOff + HALF_H * (1.0 - frac);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yOff, W, HALF_H);
    ctx.clip();

    // Crisp gloss white upper & soft silver-white belly
    const fg = ctx.createLinearGradient(0, yOff, 0, yOff + HALF_H);
    fg.addColorStop(0.00, '#fbfdff');
    fg.addColorStop(0.55, '#f2f6fa');
    fg.addColorStop(0.68, '#d4dce6');
    fg.addColorStop(1.00, '#bcc6d2');
    ctx.fillStyle = fg;
    ctx.fillRect(0, yOff, W, HALF_H);

    // Classic Air China twin cobalt-blue cheatlines running along main-deck equator & curving around nose tip!
    ctx.fillStyle = BLUE_MAIN;
    ctx.fillRect(0, fracToY(0.495), W, HALF_H * 0.028);
    ctx.fillStyle = BLUE_LIGHT;
    ctx.fillRect(0, fracToY(0.456), W, HALF_H * 0.015);

    // Doors along main deck (L1..L5) + Upper deck exit
    const drawDoor = (sCenter, wM, yBotFrac, yTopFrac) => {
      const x0 = Math.min(sToX(sCenter - wM * 0.5), sToX(sCenter + wM * 0.5));
      const x1 = Math.max(sToX(sCenter - wM * 0.5), sToX(sCenter + wM * 0.5));
      const yTop = fracToY(yTopFrac);
      const yBot = fracToY(yBotFrac);
      ctx.save();
      ctx.strokeStyle = 'rgba(42, 54, 68, 0.58)';
      ctx.lineWidth = 3.0;
      ctx.beginPath();
      ctx.roundRect(x0, yTop, x1 - x0, yBot - yTop, 11);
      ctx.stroke();
      ctx.restore();
    };
    for (const ds of [10.4, 21.6, 33.8, 47.4, 61.5]) drawDoor(ds, 1.05, 0.44, 0.62);
    drawDoor(16.8, 0.90, 0.68, 0.80);

    // Chinese Flag + "AIR CHINA" + Chinese calligraphy title on stretched 747-8I upper/mid fuselage!
    ctx.save();
    const flagX = isStarboard ? sToX(18.5) : sToX(15.2);
    const flagY = fracToY(0.62);
    ctx.fillStyle = '#de2910';
    ctx.fillRect(flagX, flagY, 92, 60);
    ctx.fillStyle = '#ffde00';
    ctx.beginPath();
    ctx.arc(flagX + 20, flagY + 20, 7, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#111827';
    ctx.font = 'italic 900 84px "Segoe UI", Arial, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const xTitle = isStarboard ? sToX(29.0) : sToX(18.2);
    ctx.fillText('AIR CHINA', xTitle, fracToY(0.64));
    ctx.font = '700 58px "Microsoft YaHei", "SimHei", sans-serif';
    ctx.fillText('中国国际航空公司', xTitle + 465, fracToY(0.64));

    ctx.font = '700 32px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#1d2735';
    ctx.textAlign = 'center';
    ctx.fillText('B-2487', sToX(63.8), fracToY(0.55));
    ctx.restore();

    // Helper for crisp oval double-deck windows (albedo + warm golden night emissive!)
    let wIdx = 0;
    const drawWin = (sPos, yFrac, rx = 7.2, ry = 13.5) => {
      const x = sToX(sPos);
      const y = fracToY(yFrac);
      ctx.fillStyle = '#152538';
      ctx.beginPath();
      ctx.roundRect(x - rx, y - ry, rx * 2, ry * 2, 6);
      ctx.fill();
      ctx.strokeStyle = 'rgba(130, 146, 166, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      const hVal = Math.abs(Math.sin((++wIdx) * 17.131 + (isStarboard ? 51.3 : 19.7)) * 43758.5453) % 1;
      const a = hVal < 0.14 ? 0.12 : (0.76 + hVal * 0.24);
      eCtx.fillStyle = `rgba(255, 224, 160, ${a.toFixed(3)})`;
      eCtx.beginPath();
      eCtx.roundRect(x - rx + 1.2, y - ry + 1.2, (rx - 1.2) * 2, (ry - 1.2) * 2, 5);
      eCtx.fill();
    };

    // 1. Iconic Boeing 747-8I LOWER MAIN-DECK windows (from nose cone s=3.4 m all the way to s=59.8 m!)
    for (let s = 3.6; s <= 9.2; s += 0.56) drawWin(s, 0.495);
    for (let s = 11.6; s <= 20.4; s += 0.56) drawWin(s, 0.515);
    for (let s = 22.8; s <= 32.6; s += 0.56) drawWin(s, 0.515);
    for (let s = 35.2; s <= 46.2; s += 0.56) drawWin(s, 0.515);
    for (let s = 48.6; s <= 60.2; s += 0.56) drawWin(s, 0.515);

    // 2. Iconic Boeing 747-8I STRETCHED UPPER-DECK HUMP windows (s = 10.2 .. 28.0 m!)
    for (let s = 10.4; s <= 15.2; s += 0.58) drawWin(s, 0.742, 6.8, 12.5);
    for (let s = 17.4; s <= 22.8; s += 0.58) drawWin(s, 0.742, 6.8, 12.5);

    ctx.restore();
  };
  drawSide(0, false);
  drawSide(HALF_H, true);

  return {
    Fuselage: makeCanvasTexture(canvas, { linear: false, anisotropy: 16 }),
    FuselageEmissive: makeCanvasTexture(emisCanvas, { linear: false, anisotropy: 16 }),
    Fin: makeCanvasTexture(paintParametricAirChinaB737FinCanvas(phoenixRed), { linear: false, anisotropy: 12 }),
    Nacelle: makeCanvasTexture(paintParametricAirChinaB737NacelleCanvas(), { linear: false, anisotropy: 8 }),
  };
}

/** Lufthansa 100th Anniversary Boeing 747-8I (D-ABYN) 4K Double-Deck Livery matching User Reference Photo 1! */
function paintParametricLufthansaB747Pack() {
  const W = 4096;
  const H = 2048;
  const HALF_H = H * 0.5;
  const LENGTH = 76.25;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const emisCanvas = document.createElement('canvas');
  emisCanvas.width = W;
  emisCanvas.height = H;
  const eCtx = emisCanvas.getContext('2d');
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, W, H);

  const LH_NAVY = '#0b1c3c';
  const PURE_WHITE = '#f6f9fd';

  const drawCraneCircle = (tCtx, cx, cy, r, color) => {
    tCtx.save();
    tCtx.translate(cx, cy);
    tCtx.strokeStyle = color;
    tCtx.fillStyle = color;
    tCtx.lineWidth = r * 0.085;
    tCtx.beginPath();
    tCtx.arc(0, 0, r, 0, Math.PI * 2);
    tCtx.stroke();
    // Stylized flying Lufthansa crane silhouette
    tCtx.beginPath();
    tCtx.moveTo(-r * 0.72, -r * 0.14);
    tCtx.lineTo(r * 0.05, -r * 0.02);
    tCtx.lineTo(r * 0.68, -r * 0.34);
    tCtx.lineTo(r * 0.42, 0.06 * r);
    tCtx.lineTo(r * 0.64, r * 0.24);
    tCtx.lineTo(r * 0.10, r * 0.20);
    tCtx.lineTo(-r * 0.66, -r * 0.04);
    tCtx.closePath();
    tCtx.fill();
    tCtx.restore();
  };

  const drawSide = (yOff, isStarboard) => {
    const sToX = (s) => (isStarboard ? (1.0 - s / LENGTH) * W : (s / LENGTH) * W);
    const fracToY = (frac) => yOff + HALF_H * (1.0 - frac);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yOff, W, HALF_H);
    ctx.clip();

    // Deep glossy Lufthansa midnight-blue fuselage
    const bg = ctx.createLinearGradient(0, yOff, 0, yOff + HALF_H);
    bg.addColorStop(0.00, '#10264e');
    bg.addColorStop(0.55, LH_NAVY);
    bg.addColorStop(1.00, '#071228');
    ctx.fillStyle = bg;
    ctx.fillRect(0, yOff, W, HALF_H);

    // Bold sweeping white 100th-anniversary crane wing across upper deck & forward belly (matching Photo 1!)
    ctx.fillStyle = PURE_WHITE;
    ctx.beginPath();
    ctx.moveTo(sToX(9.2), fracToY(0.76));
    ctx.lineTo(sToX(30.5), fracToY(0.52));
    ctx.lineTo(sToX(44.0), fracToY(0.28));
    ctx.lineTo(sToX(22.0), fracToY(0.48));
    ctx.closePath();
    ctx.fill();

    // Crisp "100" bold white commemorative typography behind the wing (matching D-ABYN!)
    ctx.save();
    ctx.fillStyle = 'rgba(235, 243, 252, 0.88)';
    ctx.font = '900 220px "Segoe UI", Arial, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText('100', sToX(44.5), fracToY(0.54));

    ctx.fillStyle = '#f5f8fc';
    ctx.font = '700 54px "Segoe UI", Arial, sans-serif';
    ctx.fillText('Lufthansa', sToX(14.5), fracToY(0.44));
    ctx.font = '700 32px "Segoe UI", Arial, sans-serif';
    ctx.fillText('D-ABYN', sToX(57.2), fracToY(0.45));
    ctx.restore();

    let wIdx = 0;
    const drawWin = (sPos, yFrac, rx = 7.2, ry = 13.5) => {
      const x = sToX(sPos);
      const y = fracToY(yFrac);
      ctx.fillStyle = '#142438';
      ctx.beginPath();
      ctx.roundRect(x - rx, y - ry, rx * 2, ry * 2, 6);
      ctx.fill();
      ctx.strokeStyle = 'rgba(225, 236, 250, 0.78)';
      ctx.lineWidth = 2.0;
      ctx.stroke();

      const hVal = Math.abs(Math.sin((++wIdx) * 17.131 + (isStarboard ? 51.3 : 19.7)) * 43758.5453) % 1;
      const a = hVal < 0.14 ? 0.12 : (0.76 + hVal * 0.24);
      eCtx.fillStyle = `rgba(255, 224, 160, ${a.toFixed(3)})`;
      eCtx.beginPath();
      eCtx.roundRect(x - rx + 1.2, y - ry + 1.2, (rx - 1.2) * 2, (ry - 1.2) * 2, 5);
      eCtx.fill();
    };
    for (let s = 3.6; s <= 9.2; s += 0.56) drawWin(s, 0.495);
    for (let s = 11.6; s <= 20.4; s += 0.56) drawWin(s, 0.515);
    for (let s = 22.8; s <= 32.6; s += 0.56) drawWin(s, 0.515);
    for (let s = 35.2; s <= 46.2; s += 0.56) drawWin(s, 0.515);
    for (let s = 48.6; s <= 60.2; s += 0.56) drawWin(s, 0.515);
    for (let s = 10.4; s <= 15.2; s += 0.58) drawWin(s, 0.742, 6.8, 12.5);
    for (let s = 17.4; s <= 22.8; s += 0.58) drawWin(s, 0.742, 6.8, 12.5);

    ctx.restore();
  };
  drawSide(0, false);
  drawSide(HALF_H, true);

  const finCanvas = document.createElement('canvas');
  finCanvas.width = 1024;
  finCanvas.height = 1024;
  const fCtx = finCanvas.getContext('2d');
  fCtx.fillStyle = LH_NAVY;
  fCtx.fillRect(0, 0, 1024, 1024);
  for (const [yOff, isStbd] of [[0, false], [512, true]]) {
    const cx = isStbd ? 1024 * 0.34 : 1024 * 0.66;
    const cy = yOff + 512 * 0.52;
    drawCraneCircle(fCtx, cx, cy, 138, PURE_WHITE);
  }

  return {
    Fuselage: makeCanvasTexture(canvas, { linear: false, anisotropy: 16 }),
    FuselageEmissive: makeCanvasTexture(emisCanvas, { linear: false, anisotropy: 16 }),
    Fin: makeCanvasTexture(finCanvas, { linear: false, anisotropy: 12 }),
    Nacelle: makeCanvasTexture(paintParametricAirChinaB737NacelleCanvas(), { linear: false, anisotropy: 8 }),
  };
}

/** Korean Air New 2025 Livery Airbus A350-900 (HL8598) 4K Day/Night Livery matching User Reference Photos! */
function paintParametricKoreanAirA350Pack() {
  const W = 4096;
  const H = 2048;
  const HALF_H = H * 0.5;
  const LENGTH = 66.80;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const emisCanvas = document.createElement('canvas');
  emisCanvas.width = W;
  emisCanvas.height = H;
  const eCtx = emisCanvas.getContext('2d');
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, W, H);

  const KA_SKY = '#3ab4e6';
  const KA_SKY_TOP = '#4cc4f2';
  const KA_SKY_DEEP = '#2499cf';
  const KA_NAVY = '#0c2356';
  const KA_WHITE = '#f1f5fa';

  // Modern minimalist 2025 Korean Air single-tone dark-navy Taegeuk swirl emblem
  const drawKoreanTaegeuk = (tCtx, cx, cy, r, color) => {
    tCtx.save();
    tCtx.translate(cx, cy);
    tCtx.strokeStyle = color;
    tCtx.fillStyle = color;
    tCtx.lineWidth = r * 0.145;
    tCtx.lineCap = 'round';
    // Outer open crescent arcs
    tCtx.beginPath();
    tCtx.arc(0, 0, r * 0.88, -Math.PI * 0.78, Math.PI * 0.16);
    tCtx.stroke();
    tCtx.beginPath();
    tCtx.arc(0, 0, r * 0.88, Math.PI * 0.22, Math.PI * 1.16);
    tCtx.stroke();
    // Signature central S-wave flowing seamlessly across diameter
    tCtx.lineWidth = r * 0.165;
    tCtx.beginPath();
    tCtx.moveTo(-r * 0.84, r * 0.16);
    tCtx.bezierCurveTo(-r * 0.42, r * 0.62, -r * 0.04, r * 0.28, 0, 0);
    tCtx.bezierCurveTo(r * 0.04, -r * 0.28, r * 0.42, -r * 0.62, r * 0.84, -r * 0.16);
    tCtx.stroke();
    tCtx.restore();
  };

  const drawSide = (yOff, isStarboard) => {
    const sToX = (s) => (isStarboard ? (1.0 - s / LENGTH) * W : (s / LENGTH) * W);
    const fracToY = (frac) => yOff + HALF_H * (1.0 - frac);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yOff, W, HALF_H);
    ctx.clip();

    // 1. Vibrant Korean Air Metallic Sky-Blue Upper Fuselage
    const skyGrad = ctx.createLinearGradient(0, yOff, 0, yOff + HALF_H);
    skyGrad.addColorStop(0.00, KA_SKY_TOP);
    skyGrad.addColorStop(0.55, KA_SKY);
    skyGrad.addColorStop(1.00, KA_SKY_DEEP);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, yOff, W, HALF_H);

    // 2. Signature Flowing White Lower Belly Cheatline (matching HL8598 & HL8746!)
    //    Curves gently up from beneath the blue nose tip, runs crisp along lower belly, sweeps cleanly up tailcone!
    ctx.fillStyle = KA_WHITE;
    ctx.beginPath();
    ctx.moveTo(sToX(2.0), fracToY(0.24));
    ctx.quadraticCurveTo(sToX(6.5), fracToY(0.31), sToX(16.0), fracToY(0.32));
    ctx.lineTo(sToX(44.5), fracToY(0.32));
    ctx.quadraticCurveTo(sToX(54.0), fracToY(0.34), sToX(66.8), fracToY(0.46));
    ctx.lineTo(sToX(66.8), yOff + HALF_H);
    ctx.lineTo(sToX(0.0), yOff + HALF_H);
    ctx.closePath();
    ctx.fill();

    // 3. Bold Modern Dark-Navy "KOREAN" Billboard Wordmark (exact HL8598 position s = 8.2..22.5 m!)
    ctx.save();
    ctx.fillStyle = KA_NAVY;
    ctx.font = '700 132px "Segoe UI", "Montserrat", Arial, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    const xK = sToX(15.2);
    const yK = fracToY(0.56);
    ctx.fillText('K O R E A N', xK, yK);
    ctx.restore();

    // 4. Crisp 4K A350-900 Large Oval Cabin Windows + 4 Pairs of Airbus Doors + Pixel-Aligned Night Emissive
    let wIdx = 0;
    const drawWin = (sPos) => {
      const x = sToX(sPos);
      const y = fracToY(0.535);
      const rx = 7.2;
      const ry = 13.0;
      ctx.fillStyle = '#0e1d30';
      ctx.beginPath();
      ctx.roundRect(x - rx, y - ry, rx * 2, ry * 2, 6);
      ctx.fill();
      ctx.strokeStyle = 'rgba(218, 236, 250, 0.85)';
      ctx.lineWidth = 2.0;
      ctx.stroke();

      const hVal = Math.abs(Math.sin((++wIdx) * 19.31 + (isStarboard ? 47.1 : 13.7)) * 43758.5453) % 1;
      const a = hVal < 0.14 ? 0.12 : (0.76 + hVal * 0.24);
      eCtx.fillStyle = `rgba(255, 224, 162, ${a.toFixed(3)})`;
      eCtx.beginPath();
      eCtx.roundRect(x - rx + 1.2, y - ry + 1.2, (rx - 1.2) * 2, (ry - 1.2) * 2, 5);
      eCtx.fill();
    };
    for (let s = 7.6; s <= 17.6; s += 0.62) drawWin(s);
    for (let s = 20.6; s <= 35.8; s += 0.62) drawWin(s);
    for (let s = 38.8; s <= 49.6; s += 0.62) drawWin(s);

    // 4 Authentic Airbus A350-900 Cabin Doors (white outline matching HL8598!)
    for (const sDoor of [5.95, 19.1, 37.3, 51.2]) {
      const dx = sToX(sDoor);
      const dy = fracToY(0.545);
      ctx.strokeStyle = 'rgba(235, 246, 255, 0.86)';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.roundRect(dx - 28, dy - 60, 56, 120, 12);
      ctx.stroke();
      // Door porthole
      ctx.fillStyle = '#0e1d30';
      ctx.beginPath();
      ctx.roundRect(dx - 5.5, dy - 28, 11, 18, 4);
      ctx.fill();
      eCtx.fillStyle = 'rgba(255, 224, 162, 0.72)';
      eCtx.beginPath();
      eCtx.roundRect(dx - 4.5, dy - 27, 9, 16, 3);
      eCtx.fill();
    }

    // Registration "HL8598" + "AIRBUS A350-900" near aft Door 4 (exact HL8598 placement!)
    ctx.save();
    ctx.fillStyle = KA_NAVY;
    ctx.font = '700 28px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('HL8598', sToX(49.2), fracToY(0.615));
    ctx.font = '600 17px "Segoe UI", Arial, sans-serif';
    ctx.fillText('AIRBUS A350-900', sToX(48.8), fracToY(0.455));
    ctx.restore();

    ctx.restore();
  };
  drawSide(0, false);
  drawSide(HALF_H, true);

  // Slender A350 Vertical Stabilizer in Korean Air Sky Blue + Modern Dark-Navy Taegeuk Emblem!
  const finCanvas = document.createElement('canvas');
  finCanvas.width = 1024;
  finCanvas.height = 1024;
  const fCtx = finCanvas.getContext('2d');
  const finGrad = fCtx.createLinearGradient(0, 0, 0, 1024);
  finGrad.addColorStop(0.0, KA_SKY_TOP);
  finGrad.addColorStop(1.0, KA_SKY_DEEP);
  fCtx.fillStyle = finGrad;
  fCtx.fillRect(0, 0, 1024, 1024);
  for (const [yOff, isStbd] of [[0, false], [512, true]]) {
    const cx = isStbd ? 1024 * 0.42 : 1024 * 0.58;
    const cy = yOff + 512 * 0.50;
    drawKoreanTaegeuk(fCtx, cx, cy, 128, KA_NAVY);
  }

  // Crisp White Rolls-Royce Trent XWB-84 Nacelles with Korean Air Taegeuk Emblem on both sides!
  const nacCanvas = document.createElement('canvas');
  nacCanvas.width = 1024;
  nacCanvas.height = 512;
  const nCtx = nacCanvas.getContext('2d');
  nCtx.fillStyle = KA_WHITE;
  nCtx.fillRect(0, 0, 1024, 512);
  drawKoreanTaegeuk(nCtx, 420, 128, 48, KA_NAVY);
  drawKoreanTaegeuk(nCtx, 420, 384, 48, KA_NAVY);

  // Curved A350 Scimitar Winglet in Korean Air Sky Blue + Crisp White Outer Blend + Taegeuk!
  const wlCanvas = document.createElement('canvas');
  wlCanvas.width = 512;
  wlCanvas.height = 512;
  const wCtx = wlCanvas.getContext('2d');
  const wlGrad = wCtx.createLinearGradient(0, 512, 0, 0);
  wlGrad.addColorStop(0.00, KA_WHITE);
  wlGrad.addColorStop(0.28, KA_WHITE);
  wlGrad.addColorStop(0.32, KA_SKY);
  wlGrad.addColorStop(1.00, KA_SKY_TOP);
  wCtx.fillStyle = wlGrad;
  wCtx.fillRect(0, 0, 512, 512);
  drawKoreanTaegeuk(wCtx, 275, 220, 62, KA_NAVY);

  return {
    Fuselage: makeCanvasTexture(canvas, { linear: false, anisotropy: 16 }),
    FuselageEmissive: makeCanvasTexture(emisCanvas, { linear: false, anisotropy: 16 }),
    Fin: makeCanvasTexture(finCanvas, { linear: false, anisotropy: 12 }),
    Nacelle: makeCanvasTexture(nacCanvas, { linear: false, anisotropy: 8 }),
    Winglet: makeCanvasTexture(wlCanvas, { linear: false, anisotropy: 8 }),
  };
}

/** China Southern Airlines Airbus A350-900 (B-308T) 4K Day/Night Parametric Livery */
function paintParametricChinaSouthernA350Pack(kapokImg) {
  const W = 4096;
  const H = 2048;
  const HALF_H = H * 0.5;
  const LENGTH = 66.80;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const emisCanvas = document.createElement('canvas');
  emisCanvas.width = W;
  emisCanvas.height = H;
  const eCtx = emisCanvas.getContext('2d');
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, W, H);

  const WHITE = '#f4f7fb';
  const CSN_BLUE = '#008fd5';
  const CSN_BLUE_DEEP = '#006ca8';
  const CSN_RED = '#e51937';
  const CSN_NAVY = '#00245d';

  const drawSide = (yOff, isStarboard) => {
    const sToX = (s) => (isStarboard ? (1.0 - s / LENGTH) * W : (s / LENGTH) * W);
    const fracToY = (frac) => yOff + HALF_H * (1.0 - frac);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yOff, W, HALF_H);
    ctx.clip();

    ctx.fillStyle = WHITE;
    ctx.fillRect(0, yOff, W, HALF_H);

    // Classic China Southern Azure Blue Lower Fuselage + Crimson Red Cheatline
    const bg = ctx.createLinearGradient(0, fracToY(0.42), 0, yOff + HALF_H);
    bg.addColorStop(0.0, CSN_BLUE);
    bg.addColorStop(1.0, CSN_BLUE_DEEP);
    ctx.fillStyle = bg;
    ctx.fillRect(0, fracToY(0.415), W, yOff + HALF_H - fracToY(0.415));

    ctx.fillStyle = CSN_RED;
    ctx.fillRect(0, fracToY(0.455), W, fracToY(0.428) - fracToY(0.455));

    ctx.save();
    ctx.fillStyle = CSN_NAVY;
    ctx.font = '700 66px "Segoe UI", "Microsoft YaHei", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('CHINA SOUTHERN', sToX(16.8), fracToY(0.64));
    ctx.font = '700 28px "Segoe UI", Arial, sans-serif';
    ctx.fillText('B-308T', sToX(49.2), fracToY(0.61));
    ctx.restore();

    let wIdx = 0;
    const drawWin = (sPos) => {
      const x = sToX(sPos);
      const y = fracToY(0.535);
      const rx = 7.2;
      const ry = 13.0;
      ctx.fillStyle = '#0e1d30';
      ctx.beginPath();
      ctx.roundRect(x - rx, y - ry, rx * 2, ry * 2, 6);
      ctx.fill();
      ctx.strokeStyle = 'rgba(180, 194, 212, 0.85)';
      ctx.lineWidth = 2.0;
      ctx.stroke();

      const hVal = Math.abs(Math.sin((++wIdx) * 19.31 + (isStarboard ? 47.1 : 13.7)) * 43758.5453) % 1;
      const a = hVal < 0.14 ? 0.12 : (0.76 + hVal * 0.24);
      eCtx.fillStyle = `rgba(255, 224, 162, ${a.toFixed(3)})`;
      eCtx.beginPath();
      eCtx.roundRect(x - rx + 1.2, y - ry + 1.2, (rx - 1.2) * 2, (ry - 1.2) * 2, 5);
      eCtx.fill();
    };
    for (let s = 7.6; s <= 17.6; s += 0.62) drawWin(s);
    for (let s = 20.6; s <= 35.8; s += 0.62) drawWin(s);
    for (let s = 38.8; s <= 49.6; s += 0.62) drawWin(s);

    for (const sDoor of [5.95, 19.1, 37.3, 51.2]) {
      const dx = sToX(sDoor);
      const dy = fracToY(0.545);
      ctx.strokeStyle = 'rgba(46, 58, 76, 0.72)';
      ctx.lineWidth = 3.0;
      ctx.beginPath();
      ctx.roundRect(dx - 28, dy - 60, 56, 120, 12);
      ctx.stroke();
    }

    ctx.restore();
  };
  drawSide(0, false);
  drawSide(HALF_H, true);

  const finCanvas = document.createElement('canvas');
  finCanvas.width = 1024;
  finCanvas.height = 1024;
  const fCtx = finCanvas.getContext('2d');
  fCtx.fillStyle = CSN_BLUE;
  fCtx.fillRect(0, 0, 1024, 1024);
  if (kapokImg) {
    for (const [yOff, isStbd] of [[0, false], [512, true]]) {
      fCtx.save();
      const cx = isStbd ? 1024 * 0.42 : 1024 * 0.58;
      const cy = yOff + 512 * 0.52;
      fCtx.translate(cx, cy);
      if (isStbd) fCtx.scale(-1, 1);
      fCtx.drawImage(kapokImg, -145, -145, 290, 290);
      fCtx.restore();
    }
  }

  const nacCanvas = document.createElement('canvas');
  nacCanvas.width = 1024;
  nacCanvas.height = 512;
  const nCtx = nacCanvas.getContext('2d');
  nCtx.fillStyle = CSN_BLUE;
  nCtx.fillRect(0, 0, 1024, 512);

  const wlCanvas = document.createElement('canvas');
  wlCanvas.width = 512;
  wlCanvas.height = 512;
  const wCtx = wlCanvas.getContext('2d');
  wCtx.fillStyle = CSN_BLUE;
  wCtx.fillRect(0, 0, 512, 512);
  if (kapokImg) {
    wCtx.drawImage(kapokImg, 176, 130, 160, 160);
  }

  return {
    Fuselage: makeCanvasTexture(canvas, { linear: false, anisotropy: 16 }),
    FuselageEmissive: makeCanvasTexture(emisCanvas, { linear: false, anisotropy: 16 }),
    Fin: makeCanvasTexture(finCanvas, { linear: false, anisotropy: 12 }),
    Nacelle: makeCanvasTexture(nacCanvas, { linear: false, anisotropy: 8 }),
    Winglet: makeCanvasTexture(wlCanvas, { linear: false, anisotropy: 8 }),
  };
}

/** Qatar Airways Airbus A380-800 (A7-APA) 4K Full-Length Double-Deck Day/Night Livery */
function paintParametricQatarA380Pack(oryxSilver, oryxBurgundy) {
  const W = 4096;
  const H = 2048;
  const HALF_H = H * 0.5;
  const LENGTH = 72.72;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const emisCanvas = document.createElement('canvas');
  emisCanvas.width = W;
  emisCanvas.height = H;
  const eCtx = emisCanvas.getContext('2d');
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, W, H);

  const QR_SILVER_TOP = '#dde3ea';
  const QR_SILVER_MID = '#cfd6df';
  const QR_SILVER_BOT = '#b9c2ce';
  const QR_BURGUNDY = '#5c0632';
  const QR_BURGUNDY_DARK = '#440324';

  const drawSide = (yOff, isStarboard) => {
    const sToX = (s) => (isStarboard ? (1.0 - s / LENGTH) * W : (s / LENGTH) * W);
    const fracToY = (frac) => yOff + HALF_H * (1.0 - frac);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yOff, W, HALF_H);
    ctx.clip();

    // Signature Qatar Airways metallic pearl-silver full double-deck fuselage
    const bg = ctx.createLinearGradient(0, yOff, 0, yOff + HALF_H);
    bg.addColorStop(0.00, QR_SILVER_TOP);
    bg.addColorStop(0.55, QR_SILVER_MID);
    bg.addColorStop(1.00, QR_SILVER_BOT);
    ctx.fillStyle = bg;
    ctx.fillRect(0, yOff, W, HALF_H);

    // Sweeping Qatar Burgundy aft fuselage swoosh rising into the towering vertical fin!
    ctx.fillStyle = QR_BURGUNDY;
    ctx.beginPath();
    ctx.moveTo(sToX(52.0), yOff);
    ctx.lineTo(sToX(72.72), yOff);
    ctx.lineTo(sToX(72.72), fracToY(0.46));
    ctx.quadraticCurveTo(sToX(61.0), fracToY(0.48), sToX(52.0), yOff);
    ctx.closePath();
    ctx.fill();

    // Bold Burgundy "QATAR" billboard between the two decks (exact A380-800 placement!)
    ctx.save();
    ctx.fillStyle = QR_BURGUNDY;
    ctx.font = '700 132px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('QATAR', sToX(18.5), fracToY(0.565));
    ctx.font = '700 28px "Segoe UI", Arial, sans-serif';
    ctx.fillText('A7-APA', sToX(55.0), fracToY(0.425));
    ctx.restore();

    // Full-Length Double-Deck 4K Cabin Windows (Main Deck @ frac 0.445 + Upper Deck @ frac 0.675!)
    let wIdx = 0;
    const drawWin = (sPos, yFrac, rx = 6.8, ry = 12.2) => {
      const x = sToX(sPos);
      const y = fracToY(yFrac);
      ctx.fillStyle = '#0e1d30';
      ctx.beginPath();
      ctx.roundRect(x - rx, y - ry, rx * 2, ry * 2, 5.5);
      ctx.fill();
      ctx.strokeStyle = 'rgba(220, 232, 245, 0.85)';
      ctx.lineWidth = 1.9;
      ctx.stroke();

      const hVal = Math.abs(Math.sin((++wIdx) * 18.73 + (isStarboard ? 53.7 : 17.3)) * 43758.5453) % 1;
      const a = hVal < 0.14 ? 0.12 : (0.76 + hVal * 0.24);
      eCtx.fillStyle = `rgba(255, 224, 162, ${a.toFixed(3)})`;
      eCtx.beginPath();
      eCtx.roundRect(x - rx + 1.1, y - ry + 1.1, (rx - 1.1) * 2, (ry - 1.1) * 2, 4.5);
      eCtx.fill();
    };
    // Main Deck windows (5 door sections across 72.72 m fuselage)
    for (let s = 8.4; s <= 16.4; s += 0.60) drawWin(s, 0.445);
    for (let s = 19.6; s <= 31.6; s += 0.60) drawWin(s, 0.445);
    for (let s = 34.8; s <= 45.2; s += 0.60) drawWin(s, 0.445);
    for (let s = 48.2; s <= 57.6; s += 0.60) drawWin(s, 0.445);
    // Full-Length Upper Deck windows (extending all the way from s=11.5 to s=54.5 m!)
    for (let s = 11.6; s <= 21.8; s += 0.62) drawWin(s, 0.675, 6.4, 11.4);
    for (let s = 25.0; s <= 39.2; s += 0.62) drawWin(s, 0.675, 6.4, 11.4);
    for (let s = 42.4; s <= 54.4; s += 0.62) drawWin(s, 0.675, 6.4, 11.4);

    // Double-deck Airbus doors (5 main deck + 3 upper deck)
    ctx.strokeStyle = 'rgba(42, 54, 72, 0.72)';
    ctx.lineWidth = 2.8;
    for (const sD of [6.8, 18.0, 33.2, 46.7, 59.2]) {
      const dx = sToX(sD);
      const dy = fracToY(0.450);
      ctx.beginPath();
      ctx.roundRect(dx - 24, dy - 52, 48, 104, 10);
      ctx.stroke();
    }
    for (const sU of [23.4, 40.8, 56.0]) {
      const dx = sToX(sU);
      const dy = fracToY(0.678);
      ctx.beginPath();
      ctx.roundRect(dx - 22, dy - 48, 44, 96, 10);
      ctx.stroke();
    }

    ctx.restore();
  };
  drawSide(0, false);
  drawSide(HALF_H, true);

  // Towering 24.09 m Burgundy Vertical Tail with Official Silver Qatar Oryx!
  const finCanvas = document.createElement('canvas');
  finCanvas.width = 1024;
  finCanvas.height = 1024;
  const fCtx = finCanvas.getContext('2d');
  const fg = fCtx.createLinearGradient(0, 0, 0, 1024);
  fg.addColorStop(0.0, QR_BURGUNDY);
  fg.addColorStop(1.0, QR_BURGUNDY_DARK);
  fCtx.fillStyle = fg;
  fCtx.fillRect(0, 0, 1024, 1024);
  if (oryxSilver) {
    for (const [yOff, isStbd] of [[0, false], [512, true]]) {
      fCtx.save();
      const cx = isStbd ? 1024 * 0.42 : 1024 * 0.58;
      const cy = yOff + 512 * 0.52;
      fCtx.translate(cx, cy);
      if (isStbd) fCtx.scale(-1, 1);
      fCtx.drawImage(oryxSilver, -190, -190, 380, 380);
      fCtx.restore();
    }
  }

  // Pearl-Silver Rolls-Royce Trent 900 Nacelles with Burgundy Oryx Emblem!
  const nacCanvas = document.createElement('canvas');
  nacCanvas.width = 1024;
  nacCanvas.height = 512;
  const nCtx = nacCanvas.getContext('2d');
  nCtx.fillStyle = QR_SILVER_TOP;
  nCtx.fillRect(0, 0, 1024, 512);
  if (oryxBurgundy) {
    nCtx.drawImage(oryxBurgundy, 360, 72, 120, 120);
    nCtx.drawImage(oryxBurgundy, 360, 328, 120, 120);
  }

  // Burgundy Arrowhead Wingtip Fences
  const wlCanvas = document.createElement('canvas');
  wlCanvas.width = 512;
  wlCanvas.height = 512;
  const wCtx = wlCanvas.getContext('2d');
  wCtx.fillStyle = QR_BURGUNDY;
  wCtx.fillRect(0, 0, 512, 512);

  return {
    Fuselage: makeCanvasTexture(canvas, { linear: false, anisotropy: 16 }),
    FuselageEmissive: makeCanvasTexture(emisCanvas, { linear: false, anisotropy: 16 }),
    Fin: makeCanvasTexture(finCanvas, { linear: false, anisotropy: 12 }),
    Nacelle: makeCanvasTexture(nacCanvas, { linear: false, anisotropy: 8 }),
    Winglet: makeCanvasTexture(wlCanvas, { linear: false, anisotropy: 8 }),
  };
}

/** Japan Air Self-Defense Force Government Airbus A380-800 (0001) 4K Livery matching User Mt. Fuji Photo! */
function paintParametricJapanA380Pack() {
  const W = 4096;
  const H = 2048;
  const HALF_H = H * 0.5;
  const LENGTH = 72.72;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const emisCanvas = document.createElement('canvas');
  emisCanvas.width = W;
  emisCanvas.height = H;
  const eCtx = emisCanvas.getContext('2d');
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, W, H);

  const WHITE = '#f6f9fd';
  const JP_RED = '#c8102e';
  const JP_NAVY = '#0b1e48';

  const drawSide = (yOff, isStarboard) => {
    const sToX = (s) => (isStarboard ? (1.0 - s / LENGTH) * W : (s / LENGTH) * W);
    const fracToY = (frac) => yOff + HALF_H * (1.0 - frac);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yOff, W, HALF_H);
    ctx.clip();

    ctx.fillStyle = WHITE;
    ctx.fillRect(0, yOff, W, HALF_H);

    // Sweeping Japanese Government Crimson-Red Ribbon Wave (matching Mt. Fuji A380 photo!)
    ctx.fillStyle = JP_RED;
    ctx.beginPath();
    ctx.moveTo(sToX(7.5), fracToY(0.32));
    ctx.bezierCurveTo(sToX(22.0), fracToY(0.42), sToX(34.0), fracToY(0.56), sToX(44.5), fracToY(0.54));
    ctx.bezierCurveTo(sToX(52.0), fracToY(0.51), sToX(58.0), fracToY(0.34), sToX(64.5), fracToY(0.24));
    ctx.lineTo(sToX(61.5), fracToY(0.24));
    ctx.bezierCurveTo(sToX(55.0), fracToY(0.36), sToX(49.0), fracToY(0.46), sToX(42.0), fracToY(0.49));
    ctx.bezierCurveTo(sToX(31.0), fracToY(0.50), sToX(20.0), fracToY(0.36), sToX(7.5), fracToY(0.32));
    ctx.closePath();
    ctx.fill();

    // Bold Serif "JAPAN" + Japanese Flag + "JAPAN AIR SELF-DEFENSE FORCE 0001"
    ctx.save();
    ctx.fillStyle = JP_NAVY;
    ctx.font = '700 138px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('JAPAN', sToX(18.5), fracToY(0.565));

    // Small Japanese Flag beside JAPAN wordmark
    const fx = sToX(26.0);
    const fy = fracToY(0.565);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(fx - 26, fy - 17, 52, 34);
    ctx.strokeStyle = 'rgba(0,0,0,0.18)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(fx - 26, fy - 17, 52, 34);
    ctx.fillStyle = JP_RED;
    ctx.beginPath();
    ctx.arc(fx, fy, 10.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = JP_NAVY;
    ctx.font = '700 22px "Segoe UI", Arial, sans-serif';
    ctx.fillText('JAPAN AIR SELF-DEFENSE FORCE', sToX(55.0), fracToY(0.48));
    ctx.font = '700 32px "Segoe UI", Arial, sans-serif';
    ctx.fillText('0001', sToX(55.5), fracToY(0.42));
    ctx.restore();

    let wIdx = 0;
    const drawWin = (sPos, yFrac, rx = 6.8, ry = 12.2) => {
      const x = sToX(sPos);
      const y = fracToY(yFrac);
      ctx.fillStyle = '#122238';
      ctx.beginPath();
      ctx.roundRect(x - rx, y - ry, rx * 2, ry * 2, 5.5);
      ctx.fill();
      ctx.strokeStyle = 'rgba(180, 194, 212, 0.85)';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      const hVal = Math.abs(Math.sin((++wIdx) * 18.73 + (isStarboard ? 53.7 : 17.3)) * 43758.5453) % 1;
      const a = hVal < 0.14 ? 0.12 : (0.76 + hVal * 0.24);
      eCtx.fillStyle = `rgba(255, 224, 162, ${a.toFixed(3)})`;
      eCtx.beginPath();
      eCtx.roundRect(x - rx + 1.1, y - ry + 1.1, (rx - 1.1) * 2, (ry - 1.1) * 2, 4.5);
      eCtx.fill();
    };
    for (let s = 8.4; s <= 16.4; s += 0.60) drawWin(s, 0.445);
    for (let s = 19.6; s <= 31.6; s += 0.60) drawWin(s, 0.445);
    for (let s = 34.8; s <= 45.2; s += 0.60) drawWin(s, 0.445);
    for (let s = 48.2; s <= 57.6; s += 0.60) drawWin(s, 0.445);
    for (let s = 11.6; s <= 21.8; s += 0.62) drawWin(s, 0.675, 6.4, 11.4);
    for (let s = 25.0; s <= 39.2; s += 0.62) drawWin(s, 0.675, 6.4, 11.4);
    for (let s = 42.4; s <= 54.4; s += 0.62) drawWin(s, 0.675, 6.4, 11.4);

    ctx.restore();
  };
  drawSide(0, false);
  drawSide(HALF_H, true);

  // Towering Porcelain-White Vertical Tail with Crisp Crimson Rising Sun Roundel!
  const finCanvas = document.createElement('canvas');
  finCanvas.width = 1024;
  finCanvas.height = 1024;
  const fCtx = finCanvas.getContext('2d');
  fCtx.fillStyle = WHITE;
  fCtx.fillRect(0, 0, 1024, 1024);
  for (const [yOff, isStbd] of [[0, false], [512, true]]) {
    const cx = isStbd ? 1024 * 0.42 : 1024 * 0.58;
    const cy = yOff + 512 * 0.52;
    fCtx.fillStyle = JP_RED;
    fCtx.beginPath();
    fCtx.arc(cx, cy, 132, 0, Math.PI * 2);
    fCtx.fill();
  }

  const nacCanvas = document.createElement('canvas');
  nacCanvas.width = 1024;
  nacCanvas.height = 512;
  const nCtx = nacCanvas.getContext('2d');
  nCtx.fillStyle = WHITE;
  nCtx.fillRect(0, 0, 1024, 512);

  const wlCanvas = document.createElement('canvas');
  wlCanvas.width = 512;
  wlCanvas.height = 512;
  const wCtx = wlCanvas.getContext('2d');
  wCtx.fillStyle = WHITE;
  wCtx.fillRect(0, 0, 512, 512);

  return {
    Fuselage: makeCanvasTexture(canvas, { linear: false, anisotropy: 16 }),
    FuselageEmissive: makeCanvasTexture(emisCanvas, { linear: false, anisotropy: 16 }),
    Fin: makeCanvasTexture(finCanvas, { linear: false, anisotropy: 12 }),
    Nacelle: makeCanvasTexture(nacCanvas, { linear: false, anisotropy: 8 }),
    Winglet: makeCanvasTexture(wlCanvas, { linear: false, anisotropy: 8 }),
  };
}

/**
 * Extensible Hot-Swappable Airline Livery Registry for Blender Parametric HQ Airframes.
 * Adding any new airline to the Settings Menu only requires adding an entry here and calling
 * `applyParametricLivery(root, aircraftId, liveryId, { envMap })` — zero GLB reload!
 */
export const PARAMETRIC_LIVERIES = {
  B787: {
    american: {
      id: 'american',
      airlineCn: '美国航空',
      airlineEn: 'American Airlines',
      registration: 'N800AN',
      fuselagePbr: { roughness: 0.27, metalness: 0.26, clearcoat: 0.42, envMapIntensity: 0.56 },
      finPbr: { roughness: 0.25, metalness: 0.20, clearcoat: 0.40, envMapIntensity: 0.52 },
      nacellePbr: { roughness: 0.25, metalness: 0.28, clearcoat: 0.42, envMapIntensity: 0.58 },
      async buildTextures() {
        const aaSymbol = await getProcessedEmblem('aa_symbol', aaFlightSymbolUrl, 'aa_symbol');
        const { albedoCanvas, emissiveCanvas } = paintParametricAAFuselageCanvas(aaSymbol);
        return {
          Fuselage: makeCanvasTexture(albedoCanvas, { linear: false, anisotropy: 16 }),
          FuselageEmissive: makeCanvasTexture(emissiveCanvas, { linear: false, anisotropy: 16 }),
          Fin: makeCanvasTexture(paintParametricAAFinCanvas(), { linear: false, anisotropy: 12 }),
          Nacelle: makeCanvasTexture(paintParametricAANacelleCanvas(), { linear: false, anisotropy: 8 }),
        };
      },
    },
  },
  B747: {
    airchina: {
      id: 'airchina',
      airlineCn: '中国国际航空',
      airlineEn: 'Air China',
      registration: 'B-2487',
      fuselagePbr: { roughness: 0.25, metalness: 0.14, clearcoat: 0.44, envMapIntensity: 0.54 },
      finPbr: { roughness: 0.25, metalness: 0.14, clearcoat: 0.40, envMapIntensity: 0.52 },
      nacellePbr: { roughness: 0.24, metalness: 0.18, clearcoat: 0.42, envMapIntensity: 0.55 },
      async buildTextures() {
        const phoenixRed = await getProcessedEmblem('air_china_phoenix_red', airChinaPhoenixUrl, 'air_china_red', [230, 0, 18]);
        return paintParametricAirChinaB747Pack(phoenixRed);
      },
    },
    lufthansa: {
      id: 'lufthansa',
      airlineCn: '汉莎航空 100周年',
      airlineEn: 'Lufthansa 100 Years',
      registration: 'D-ABYN',
      fuselagePbr: { roughness: 0.22, metalness: 0.20, clearcoat: 0.52, envMapIntensity: 0.58 },
      finPbr: { roughness: 0.22, metalness: 0.20, clearcoat: 0.50, envMapIntensity: 0.56 },
      nacellePbr: { roughness: 0.24, metalness: 0.18, clearcoat: 0.42, envMapIntensity: 0.55 },
      async buildTextures() {
        return paintParametricLufthansaB747Pack();
      },
    },
  },
  B737: {
    airchina: {
      id: 'airchina',
      airlineCn: '中国国际航空',
      airlineEn: 'Air China',
      registration: 'B-5498',
      fuselagePbr: { roughness: 0.26, metalness: 0.14, clearcoat: 0.42, envMapIntensity: 0.54 },
      finPbr: { roughness: 0.25, metalness: 0.14, clearcoat: 0.40, envMapIntensity: 0.52 },
      nacellePbr: { roughness: 0.25, metalness: 0.18, clearcoat: 0.42, envMapIntensity: 0.55 },
      wingletPbr: { roughness: 0.25, metalness: 0.16, clearcoat: 0.40, envMapIntensity: 0.52 },
      async buildTextures() {
        const phoenixRed = await getProcessedEmblem('air_china_phoenix_red', airChinaPhoenixUrl, 'air_china_red', [230, 0, 18]);
        const { albedoCanvas, emissiveCanvas } = paintParametricAirChinaB737FuselageCanvas(phoenixRed);
        return {
          Fuselage: makeCanvasTexture(albedoCanvas, { linear: false, anisotropy: 16 }),
          FuselageEmissive: makeCanvasTexture(emissiveCanvas, { linear: false, anisotropy: 16 }),
          Fin: makeCanvasTexture(paintParametricAirChinaB737FinCanvas(phoenixRed), { linear: false, anisotropy: 12 }),
          Nacelle: makeCanvasTexture(paintParametricAirChinaB737NacelleCanvas(), { linear: false, anisotropy: 8 }),
          Winglet: makeCanvasTexture(paintParametricAirChinaB737WingletCanvas(), { linear: false, anisotropy: 8 }),
        };
      },
    },
    ana: {
      id: 'ana',
      airlineCn: '全日空',
      airlineEn: 'All Nippon Airways',
      registration: 'JA83AN',
      fuselagePbr: { roughness: 0.26, metalness: 0.16, clearcoat: 0.42, envMapIntensity: 0.54 },
      finPbr: { roughness: 0.25, metalness: 0.18, clearcoat: 0.42, envMapIntensity: 0.54 },
      nacellePbr: { roughness: 0.26, metalness: 0.22, clearcoat: 0.38, envMapIntensity: 0.56 },
      wingletPbr: { roughness: 0.25, metalness: 0.18, clearcoat: 0.40, envMapIntensity: 0.54 },
      async buildTextures() {
        return paintParametricANAB737Pack();
      },
    },
  },
  A380: {
    qatar: {
      id: 'qatar',
      airlineCn: '卡塔尔航空',
      airlineEn: 'Qatar Airways',
      registration: 'A7-APA',
      fuselagePbr: { roughness: 0.24, metalness: 0.24, clearcoat: 0.46, envMapIntensity: 0.56 },
      finPbr: { roughness: 0.24, metalness: 0.16, clearcoat: 0.44, envMapIntensity: 0.52 },
      nacellePbr: { roughness: 0.24, metalness: 0.24, clearcoat: 0.44, envMapIntensity: 0.56 },
      wingletPbr: { roughness: 0.24, metalness: 0.16, clearcoat: 0.42, envMapIntensity: 0.52 },
      async buildTextures() {
        const [oryxSilver, oryxBurgundy] = await Promise.all([
          getProcessedEmblem('qatar_oryx_silver', qatarOryxUrl, 'qatar_oryx_mask', [212, 216, 222]),
          getProcessedEmblem('qatar_oryx_burgundy', qatarOryxUrl, 'qatar_oryx_mask', [92, 6, 50]),
        ]);
        return paintParametricQatarA380Pack(oryxSilver, oryxBurgundy);
      },
    },
    japan: {
      id: 'japan',
      airlineCn: '日本政府专机',
      airlineEn: 'Japan Air Self-Defense Force',
      registration: '0001',
      fuselagePbr: { roughness: 0.24, metalness: 0.14, clearcoat: 0.46, envMapIntensity: 0.54 },
      finPbr: { roughness: 0.24, metalness: 0.14, clearcoat: 0.44, envMapIntensity: 0.52 },
      nacellePbr: { roughness: 0.24, metalness: 0.18, clearcoat: 0.42, envMapIntensity: 0.54 },
      wingletPbr: { roughness: 0.24, metalness: 0.16, clearcoat: 0.42, envMapIntensity: 0.52 },
      async buildTextures() {
        return paintParametricJapanA380Pack();
      },
    },
  },
  A350: {
    korean: {
      id: 'korean',
      airlineCn: '大韩航空',
      airlineEn: 'Korean Air',
      registration: 'HL8598',
      fuselagePbr: { roughness: 0.23, metalness: 0.22, clearcoat: 0.48, envMapIntensity: 0.56 },
      finPbr: { roughness: 0.23, metalness: 0.20, clearcoat: 0.46, envMapIntensity: 0.54 },
      nacellePbr: { roughness: 0.24, metalness: 0.16, clearcoat: 0.42, envMapIntensity: 0.54 },
      wingletPbr: { roughness: 0.23, metalness: 0.20, clearcoat: 0.46, envMapIntensity: 0.54 },
      async buildTextures() {
        return paintParametricKoreanAirA350Pack();
      },
    },
    csn: {
      id: 'csn',
      airlineCn: '中国南方航空',
      airlineEn: 'China Southern',
      registration: 'B-308T',
      fuselagePbr: { roughness: 0.25, metalness: 0.14, clearcoat: 0.44, envMapIntensity: 0.54 },
      finPbr: { roughness: 0.24, metalness: 0.16, clearcoat: 0.42, envMapIntensity: 0.52 },
      nacellePbr: { roughness: 0.24, metalness: 0.18, clearcoat: 0.42, envMapIntensity: 0.54 },
      wingletPbr: { roughness: 0.24, metalness: 0.16, clearcoat: 0.42, envMapIntensity: 0.52 },
      async buildTextures() {
        const kapokImg = await getProcessedEmblem('csn_kapok', kapokLogoUrl, 'csn_kapok');
        return paintParametricChinaSouthernA350Pack(kapokImg);
      },
    },
  },
  A320: {
    starflyer: {
      id: 'starflyer',
      airlineCn: '星悦航空',
      airlineEn: 'StarFlyer',
      registration: 'JA31MC',
      fuselagePbr: { roughness: 0.22, metalness: 0.18, clearcoat: 0.52, envMapIntensity: 0.58 },
      finPbr: { roughness: 0.22, metalness: 0.18, clearcoat: 0.50, envMapIntensity: 0.56 },
      nacellePbr: { roughness: 0.24, metalness: 0.18, clearcoat: 0.42, envMapIntensity: 0.55 },
      wingletPbr: { roughness: 0.22, metalness: 0.18, clearcoat: 0.48, envMapIntensity: 0.54 },
      async buildTextures() {
        return paintParametricStarFlyerA320Pack();
      },
    },
    airchina: {
      id: 'airchina',
      airlineCn: '中国国际航空',
      airlineEn: 'Air China',
      registration: 'B-328L',
      fuselagePbr: { roughness: 0.26, metalness: 0.14, clearcoat: 0.42, envMapIntensity: 0.54 },
      finPbr: { roughness: 0.25, metalness: 0.14, clearcoat: 0.40, envMapIntensity: 0.52 },
      nacellePbr: { roughness: 0.25, metalness: 0.18, clearcoat: 0.42, envMapIntensity: 0.55 },
      wingletPbr: { roughness: 0.25, metalness: 0.16, clearcoat: 0.40, envMapIntensity: 0.52 },
      async buildTextures() {
        const phoenixRed = await getProcessedEmblem('air_china_phoenix_red', airChinaPhoenixUrl, 'air_china_red', [230, 0, 18]);
        const { albedoCanvas, emissiveCanvas } = paintParametricAirChinaB737FuselageCanvas(phoenixRed);
        return {
          Fuselage: makeCanvasTexture(albedoCanvas, { linear: false, anisotropy: 16 }),
          FuselageEmissive: makeCanvasTexture(emissiveCanvas, { linear: false, anisotropy: 16 }),
          Fin: makeCanvasTexture(paintParametricAirChinaB737FinCanvas(phoenixRed), { linear: false, anisotropy: 12 }),
          Nacelle: makeCanvasTexture(paintParametricAirChinaB737NacelleCanvas(), { linear: false, anisotropy: 8 }),
          Winglet: makeCanvasTexture(paintParametricAirChinaB737WingletCanvas(), { linear: false, anisotropy: 8 }),
        };
      },
    },
  },
};

export function getAvailableLiveries(aircraftId) {
  if (isAirlinerWithLiveries(aircraftId)) {
    return AIRLINE_PRESETS;
  }
  const map = PARAMETRIC_LIVERIES[aircraftId];
  return map ? Object.values(map) : [];
}

/**
 * Applies (or hot-swaps at runtime!) an airline livery onto a Blender parametric HQ aircraft
 * by updating ONLY the dedicated `Fuselage`, `Fin`, `Nacelle`, and `Winglet` PBR material slots
 * while preserving untouched Titanium leading edges, rolled intake lips, chevrons, glass & rotors.
 */
export async function applyParametricLivery(root, aircraftId, liveryId, { envMap = null } = {}) {
  let textures = null;
  let entry = null;

  // Primary path: Unified 4K PBR Level-Y Livery Engine (all 6 airliners x all 6 preset airlines!)
  if (isAirlinerWithLiveries(aircraftId) && (!liveryId || AIRLINE_PRESET_MAP[liveryId])) {
    const resolvedId = liveryId && AIRLINE_PRESET_MAP[liveryId] ? liveryId : AIRLINE_PRESETS[0].id;
    const pack = await buildUnifiedLiveryPack(aircraftId, resolvedId);
    if (pack) {
      textures = pack;
      entry = pack.preset;
    }
  }

  // Fallback path: legacy aircraft-specific registry if a specialty livery ID is passed
  if (!textures) {
    const aircraftMap = PARAMETRIC_LIVERIES[aircraftId];
    if (!aircraftMap) return false;
    entry = aircraftMap[liveryId] || Object.values(aircraftMap)[0];
    if (!entry) return false;
    const cacheKey = `${aircraftId}::${entry.id}`;
    textures = parametricTextureCache.get(cacheKey);
    if (!textures) {
      textures = await entry.buildTextures();
      parametricTextureCache.set(cacheKey, textures);
    }
  }

  const cabinEmissiveMats = [];
  root.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m?.name) continue;
      // Match exact Blender material name (or Blender .001 suffix if any)
      const baseName = m.name.replace(/\.\d+$/, '');
      if (baseName === 'Fuselage' && textures.Fuselage) {
        m.map = textures.Fuselage;
        m.color.setHex(0xffffff);
        if (textures.FuselageNormal) {
          m.normalMap = textures.FuselageNormal;
          if (m.normalScale) m.normalScale.set(0.38, 0.38);
          else m.normalScale = new THREE.Vector2(0.38, 0.38);
        }
        if (textures.FuselageRoughness) {
          m.roughnessMap = textures.FuselageRoughness;
        }
        if (textures.FuselageEmissive) {
          m.emissiveMap = textures.FuselageEmissive;
          if (m.emissive) m.emissive.setHex(0xffffff);
          else m.emissive = new THREE.Color(0xffffff);
          m.emissiveIntensity = 0.0; // Driven smoothly by day/dusk/night in ModelLoader.updateVisuals
          cabinEmissiveMats.push(m);
        }
        Object.assign(m, entry.fuselagePbr);
        if (envMap) m.envMap = envMap;
        m.needsUpdate = true;
      } else if (baseName === 'Fin' && textures.Fin) {
        m.map = textures.Fin;
        m.color.setHex(0xffffff);
        Object.assign(m, entry.finPbr);
        if (envMap) m.envMap = envMap;
        m.needsUpdate = true;
      } else if (baseName === 'Nacelle' && textures.Nacelle) {
        m.map = textures.Nacelle;
        m.color.setHex(0xffffff);
        Object.assign(m, entry.nacellePbr);
        if (envMap) m.envMap = envMap;
        m.needsUpdate = true;
      } else if (baseName === 'Winglet' && textures.Winglet) {
        m.map = textures.Winglet;
        m.color.setHex(0xffffff);
        Object.assign(m, entry.wingletPbr || entry.finPbr);
        if (envMap) m.envMap = envMap;
        m.needsUpdate = true;
      }
    }
  });

  root.userData.cabinEmissiveMats = cabinEmissiveMats.length ? cabinEmissiveMats : null;
  root.userData.activeLiveryId = entry.id;
  return true;
}
