import * as THREE from 'three';
import airChinaPhoenixUrl from './liveries/air_china_phoenix.jpg';
import qatarOryxUrl from './liveries/qatar_oryx.jpg';
import aaFlightSymbolUrl from './liveries/aa_flight_symbol.jpg';
import chinaSouthernKapokUrl from './liveries/china_southern_kapok.png';
import chinaSouthernWordmarkUrl from './liveries/china_southern_wordmark.png';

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

function createHiResCanvas(baseImage = null) {
  const canvas = document.createElement('canvas');
  canvas.width = TEX_SIZE;
  canvas.height = TEX_SIZE;
  const ctx = canvas.getContext('2d');
  if (baseImage) {
    ctx.drawImage(baseImage, 0, 0, TEX_SIZE, TEX_SIZE);
  }
  ctx.scale(SCALE, SCALE); // All drawing coordinates use exact 0..1024 UV space
  return { canvas, ctx };
}

function makeCanvasTexture(canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false; // glTF UV convention
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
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

  if (baseImage) {
    ctx.drawImage(baseImage, 986, 750, 38, 42, 986, 750, 38, 42);
  }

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
    ctx.fillText('BOEING 787-9', 60, 785);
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
function compositeDarkMaskRegion(ctx, baseImage, x0, y0, w, h, lumaThresh = 165) {
  if (!baseImage) return;
  const tmp = document.createElement('canvas');
  const pw = Math.round(w * SCALE);
  const ph = Math.round(h * SCALE);
  tmp.width = pw;
  tmp.height = ph;
  const tctx = tmp.getContext('2d', { willReadFrequently: true });
  tctx.drawImage(baseImage, x0, y0, w, h, 0, 0, pw, ph);
  const imgData = tctx.getImageData(0, 0, pw, ph);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    // Also exclude flat medium-blue belly paint from original livery (keep neutral dark grey/black cockpit mask)
    const blueExcess = b - r;
    if (luma >= lumaThresh || (blueExcess > 24 && luma > 85)) {
      d[i + 3] = 0;
    } else {
      const alpha = Math.max(0, Math.min(1, (lumaThresh - luma) / 38));
      d[i + 3] = Math.round(alpha * 255);
    }
  }
  tctx.putImageData(imgData, 0, 0);
  ctx.drawImage(tmp, 0, 0, pw, ph, x0, y0, w, h);
}

function paintChinaSouthernA350Canvas(baseImage, kapokImg, wordmarkImg) {
  const { canvas, ctx } = createHiResCanvas(baseImage);

  // Exact official China Southern Airlines corporate colors (from official CSN emblem/wordmark)
  const WHITE = '#f9fbfd';
  const CSN_BLUE_TOP = '#009be0';
  const CSN_BLUE = '#0093d0';
  const CSN_BLUE_DEEP = '#0075b0';
  const CSN_RED = '#ed1b2f';
  const CSN_NAVY = '#002052';
  const AIRBUS_GREY = '#d5dce4';

  // Exact 3D-to-UV seam offsets extracted directly from model/A350.glb vertex pairs:
  //   Port (X-): v_aft = v_fwd + 617.15
  //   Starboard (X+, inverted Y): v_stbd_fwd = 381.17 - v_port_fwd, v_stbd_aft = v_stbd_fwd + 614.68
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

  // 1. Repaint Forward & Aft Fuselage in Glossy Pure Aviation White
  ctx.fillStyle = WHITE;
  ctx.fillRect(0, 0, 742, 435);
  ctx.fillRect(0, 520, 868, 504);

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
  // Smooth curved transition at nose radome lower chin (no harsh vertical chop!)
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
  fillBlueBelly(0, toPortAft(BLUE_START_P), 868, 1024 - toPortAft(BLUE_START_P), true);
  fillBlueBelly(0, 520, 868, toStbdAft(BLUE_START_P) - 520, false);

  // Graceful upward sky-blue sweep toward rear tailcone (stopping strictly ahead of metallic APU exhaust!)
  ctx.fillStyle = CSN_BLUE;
  ctx.beginPath();
  ctx.moveTo(620, toPortAft(BLUE_START_P));
  ctx.quadraticCurveTo(685, toPortAft(BLUE_START_P) - 4, 738, toPortAft(BLUE_START_P) - 9);
  ctx.lineTo(738, 1024);
  ctx.lineTo(620, 1024);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(620, toStbdAft(BLUE_START_P));
  ctx.quadraticCurveTo(685, toStbdAft(BLUE_START_P) + 4, 738, toStbdAft(BLUE_START_P) + 9);
  ctx.lineTo(738, 520);
  ctx.lineTo(620, 520);
  ctx.closePath();
  ctx.fill();

  // Subtle fuselage skin panel seams
  drawFuselagePanelSeams(ctx, 130, 725, 18, 410, 58, 0.06);
  drawFuselagePanelSeams(ctx, 24, 720, 550, 995, 58, 0.06);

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

  // Port FWD & AFT red cheatline (sweeps cleanly all the way forward under the cockpit to nose radome!)
  drawRedStripe(44, 742, RED_TOP_P, RED_BOT_P, true, false);
  drawRedStripe(0, 745, toPortAft(RED_TOP_P), toPortAft(RED_BOT_P), false, false);
  // Starboard FWD & AFT red cheatline
  drawRedStripe(44, 742, toStbdFwd(RED_BOT_P), toStbdFwd(RED_TOP_P), true, true);
  drawRedStripe(0, 745, toStbdAft(RED_BOT_P), toStbdAft(RED_TOP_P), false, true);

  // 4. Composite ONLY the iconic A350 Black Cockpit "Raccoon Mask" & APU Exhaust Cones (never chopping belly/red stripe!)
  if (baseImage) {
    compositeDarkMaskRegion(ctx, baseImage, 0, 95, 125, 225, 165);
    ctx.drawImage(baseImage, 725, 690, 72, 42, 725, 690, 72, 42);
    ctx.drawImage(baseImage, 725, 858, 72, 42, 725, 858, 72, 42);
  }

  // 5. Crisp Airbus A350-900 Large Oval Cabin Windows & Doors (100% 3D seam-matched!)
  const fwdWinXs = [];
  for (let i = 0; i < 12; i++) fwdWinXs.push(226 + i * 13.4);
  for (let i = 0; i < 13; i++) fwdWinXs.push(450 + i * 12.6);
  for (let i = 0; i < 6; i++) fwdWinXs.push(622 + i * 13.0);

  const aftWinXs = [];
  for (let i = 0; i < 21; i++) aftWinXs.push(25 + i * 12.2);
  for (let i = 0; i < 6; i++) aftWinXs.push(290 + i * 12.6);
  for (let i = 0; i < 6; i++) aftWinXs.push(373 + i * 11.4);

  // Port Forward windows & L1/L2 doors
  for (const wx of fwdWinXs) drawOvalWindow(ctx, wx, WIN_P, 3.0, 4.4);
  drawDoor(ctx, 180, WIN_P + 4, 23, 49, 'rgba(84, 96, 112, 0.78)', false);
  drawDoor(ctx, 417, WIN_P + 4, 23, 49, 'rgba(84, 96, 112, 0.78)', false);

  // Starboard Forward windows & R1/R2 doors
  for (const wx of fwdWinXs) drawOvalWindow(ctx, wx, toStbdFwd(WIN_P), 3.0, 4.4);
  drawDoor(ctx, 180, toStbdFwd(WIN_P + 4), 23, 49, 'rgba(84, 96, 112, 0.78)', true);
  drawDoor(ctx, 417, toStbdFwd(WIN_P + 4), 23, 49, 'rgba(84, 96, 112, 0.78)', true);

  // Port Aft windows & L3 door
  for (const wx of aftWinXs) drawOvalWindow(ctx, wx, toPortAft(WIN_P), 3.0, 4.4);
  drawDoor(ctx, 444, toPortAft(WIN_P + 4), 22, 48, 'rgba(84, 96, 112, 0.78)', false);

  // Starboard Aft windows & R3 door
  for (const wx of aftWinXs) drawOvalWindow(ctx, wx, toStbdAft(WIN_P), 3.0, 4.4);
  drawDoor(ctx, 444, toStbdAft(WIN_P + 4), 22, 48, 'rgba(84, 96, 112, 0.78)', true);

  // 6. Authentic Official China Southern A350-900 Forward Titles ("中国南方航空" + "CHINA SOUTHERN" + 五星红旗)
  // Port Forward branding (between L1=180 & L2=417; flag behind L2=417) + crisp nose type stencil
  if (wordmarkImg) {
    ctx.drawImage(wordmarkImg, 212, 234, 186, 44);
  }
  drawChinaFlag(ctx, 448, 253, 33, 22);

  ctx.font = '700 7.2px "Segoe UI", Arial, sans-serif';
  ctx.fillStyle = CSN_NAVY;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('AIRBUS A350-900', 112, 294);

  // Starboard Forward branding: rotate wordmark & flag around their OWN X centers so both sit in exact R1..R2 & post-R2 bays!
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

  // Starboard nose type stencil
  ctx.save();
  ctx.translate(142, toStbdFwd(294));
  ctx.rotate(Math.PI);
  ctx.font = '700 7.2px "Segoe UI", Arial, sans-serif';
  ctx.fillStyle = CSN_NAVY;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText('AIRBUS A350-900', 0, 0);
  ctx.restore();

  // Aft registration "B-309W" (authentic China Southern standard-livery A350-900!)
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

  // 7. Vertical Stabilizer (FIN_L Port & FIN_R Starboard: U=682..1024, V=410..598 — full root coverage, zero black gap!)
  //    Vibrant Official China Southern Sky Blue (#0093d0) with centered Official Red Kapok Flower (with crisp white outline)!
  ctx.save();
  const finGrad = ctx.createLinearGradient(740, 415, 1020, 595);
  finGrad.addColorStop(0.0, CSN_BLUE_TOP);
  finGrad.addColorStop(0.55, CSN_BLUE);
  finGrad.addColorStop(1.0, CSN_BLUE_DEEP);
  ctx.fillStyle = finGrad;
  ctx.fillRect(682, 410, 342, 188);

  // Port Tail Fin (FIN_L exact trapezoid: (771,555)-(865,553)-(911,431)-(872,436), optical center -> (844, 508))
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(768, 576);
  ctx.lineTo(866, 576);
  ctx.lineTo(914, 428);
  ctx.lineTo(868, 433);
  ctx.closePath();
  ctx.clip();
  drawKapokStamp(ctx, kapokImg, 844, 508, 68, 69, 0);
  ctx.restore();

  // Starboard Tail Fin (FIN_R exact trapezoid: (876,571)-(970,567)-(1015,444)-(975,450), optical center -> (948, 523))
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(873, 592);
  ctx.lineTo(972, 592);
  ctx.lineTo(1018, 441);
  ctx.lineTo(971, 447);
  ctx.closePath();
  ctx.clip();
  drawKapokStamp(ctx, kapokImg, 948, 523, 68, 69, 0);
  ctx.restore();

  // Subtle rudder hinge seam lines strictly along real rudder hinge (~72% chord on each fin)
  ctx.strokeStyle = 'rgba(0, 48, 86, 0.30)';
  ctx.lineWidth = 0.75;
  ctx.beginPath();
  ctx.moveTo(840, 554);
  ctx.lineTo(899, 432);
  ctx.moveTo(944, 568);
  ctx.lineTo(1003, 445);
  ctx.stroke();
  ctx.restore();

  // 8. A350 Curved Blended Winglets (Sharklets):
  //    Inner sharklet blade UV island (U=856..1016, V=718..770) painted authentic vibrant China Southern Sky Blue!
  //    Outer tip edge (U=737..826, V=0..115) kept crisp Airbus Light Grey/White so zero bleed hits the wing!
  ctx.fillStyle = AIRBUS_GREY;
  ctx.fillRect(737, 0, 90, 115);

  const wlInGrad = ctx.createLinearGradient(856, 718, 1016, 770);
  wlInGrad.addColorStop(0.0, CSN_BLUE_TOP);
  wlInGrad.addColorStop(1.0, CSN_BLUE_DEEP);
  ctx.fillStyle = wlInGrad;
  ctx.fillRect(856, 718, 160, 52);

  // 9. Rolls-Royce Trent XWB Engine Cowlings (U=712..810, V=138..318) -> Glossy Pure White preserving burnt exhaust!
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0); // work in raw 2048px canvas space
  const ex0 = Math.round(712 * SCALE);
  const ey0 = Math.round(138 * SCALE);
  const ew = Math.round(98 * SCALE);
  const eh = Math.round(180 * SCALE);
  const engData = ctx.getImageData(ex0, ey0, ew, eh);
  const ed = engData.data;
  for (let py = 0; py < eh; py++) {
    for (let px = 0; px < ew; px++) {
      const idx = (py * ew + px) * 4;
      const r = ed[idx], g = ed[idx + 1], b = ed[idx + 2];
      const isSlateBlue = b > r + 18 && b > 80 && b < 155 && r > 35 && r < 95 && g > 55 && g < 120;
      if (isSlateBlue) {
        const t = px / ew;
        const shade = Math.round(240 + Math.sin(t * Math.PI) * 13);
        ed[idx] = shade;
        ed[idx + 1] = Math.min(255, shade + 2);
        ed[idx + 2] = Math.min(255, shade + 4);
      }
    }
  }
  ctx.putImageData(engData, ex0, ey0);
  ctx.restore();

  // 10. Horizontal Stabilizers (strictly V >= 785: U=905..1024, V=785..1024) -> Clean Airbus Light Metallic Grey
  ctx.fillStyle = AIRBUS_GREY;
  ctx.fillRect(905, 785, 119, 239);

  return canvas;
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
      mat.roughness = 0.30;
      mat.metalness = 0.30;
      mat.envMap = envMap;
      mat.envMapIntensity = 0.78;
      mat.needsUpdate = true;

      if (!stbdMat) {
        stbdMat = mat.clone();
        stbdMat.map = stbdTex;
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
      mat.roughness = 0.34;
      mat.metalness = 0.14;
      mat.envMap = envMap;
      mat.envMapIntensity = 0.62;
      mat.needsUpdate = true;

      if (!stbdMat) {
        stbdMat = mat.clone();
        stbdMat.map = stbdTex;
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
        m.roughness = 0.34;
        m.metalness = 0.10;
        m.envMap = envMap;
        m.envMapIntensity = 0.58;
        m.needsUpdate = true;
      }
    }
  } else if (aircraftId === 'A350') {
    const [kapokImg, wordmarkImg] = await Promise.all([
      loadImage(chinaSouthernKapokUrl),
      loadImage(chinaSouthernWordmarkUrl),
    ]);
    const liveryCanvas = paintChinaSouthernA350Canvas(baseImage, kapokImg, wordmarkImg);
    const liveryTex = makeCanvasTexture(liveryCanvas);

    for (const mesh of meshes) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        m.map = liveryTex;
        m.roughness = 0.32;
        m.metalness = 0.12;
        m.envMap = envMap;
        m.envMapIntensity = 0.62;
        m.needsUpdate = true;
      }
    }
  }
}
