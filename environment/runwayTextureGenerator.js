/**
 * Generates an ICAO / CAAC Annex 14 compliant runway texture on an HTML5 Canvas.
 * Supports both light-gray grooved Portland Cement Concrete ('CON', used on most major
 * Chinese civil runways such as ZBAA 01/19, ZBAD, ZBSJ, etc.) and dark bituminous
 * Asphalt ('ASP', composited over environment/textures/runway_asphalt.png).
 *
 * UV Orientation Contract (Three.js PlaneGeometry rotated -PI/2 around X, flipY=true):
 * - Bottom of canvas (y = height, UV v = 0) -> local +Z -> LE threshold (takeoff start).
 *   Drawn upright (no rotation) so pilots sitting at +Z looking toward -Z read leIdent upright!
 * - Top of canvas (y = 0, UV v = 1) -> local -Z -> HE threshold (opposite landing end).
 *   Rotated 180 deg so pilots approaching from -Z looking toward +Z read heIdent upright!
 */
export function createRunwayCanvasTexture({
  leIdent = '18L',
  heIdent = '36R',
  lengthMeters = 3800,
  widthMeters = 60,
  surface = 'CON',
  asphaltImage = null,
  highRes = false,
} = {}) {
  const scale = highRes ? 2 : 1;
  const width = 512;
  const height = 2048;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (scale !== 1) ctx.scale(scale, scale);

  const isConcrete = String(surface || 'CON').toUpperCase() === 'CON';

  // 1. Base Runway Pavement Surface (Concrete slabs vs Bituminous Asphalt)
  if (isConcrete) {
    // Realistic light-warm grooved airport concrete
    ctx.fillStyle = '#9aa0a6';
    ctx.fillRect(0, 0, width, height);

    // Concrete slab grid with subtle slab-to-slab tonal variation & expansion joints
    const cols = widthMeters >= 55 ? 10 : 8;
    const rows = 96;
    const slabW = width / cols;
    const slabH = height / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        // Deterministic pseudo-random slab shade
        const hash = Math.sin(r * 127.1 + c * 311.7) * 43758.5453;
        const frac = hash - Math.floor(hash);
        const delta = Math.round((frac - 0.5) * 14);
        const v = 152 + delta;
        ctx.fillStyle = `rgb(${v + 2}, ${v + 3}, ${v + 4})`;
        ctx.fillRect(c * slabW, r * slabH, slabW, slabH);
      }
    }

    // Subtle overlay of asphalt grain texture at low alpha for concrete micro-roughness
    if (asphaltImage) {
      ctx.save();
      ctx.globalAlpha = 0.14;
      const pattern = ctx.createPattern(asphaltImage, 'repeat');
      if (pattern) {
        ctx.fillStyle = pattern;
        ctx.fillRect(0, 0, width, height);
      }
      ctx.restore();
    }

    // Expansion joint seams
    ctx.strokeStyle = 'rgba(55, 60, 68, 0.28)';
    ctx.lineWidth = 1;
    for (let c = 1; c < cols; c++) {
      const x = Math.round(c * slabW) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let r = 1; r < rows; r++) {
      const y = Math.round(r * slabH) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
  } else {
    // Weathered bituminous asphalt runway
    if (asphaltImage) {
      const pattern = ctx.createPattern(asphaltImage, 'repeat');
      ctx.fillStyle = pattern || '#31363c';
      ctx.fillRect(0, 0, width, height);
    } else {
      ctx.fillStyle = '#31363c';
      ctx.fillRect(0, 0, width, height);
    }
    // Subtle paving lanes
    ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
    for (let c = 0; c < 6; c += 2) {
      ctx.fillRect((width / 6) * c, 0, width / 6, height);
    }
  }

  // Subtle edge darkening + realistic aircraft touchdown tire rubber streaks near both touchdown zones
  const edgeGrad = ctx.createLinearGradient(0, 0, width, 0);
  edgeGrad.addColorStop(0.0, 'rgba(0,0,0,0.22)');
  edgeGrad.addColorStop(0.07, 'rgba(0,0,0,0)');
  edgeGrad.addColorStop(0.93, 'rgba(0,0,0,0)');
  edgeGrad.addColorStop(1.0, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = edgeGrad;
  ctx.fillRect(0, 0, width, height);

  const drawRubberZone = (centerY, spanY) => {
    const rGrad = ctx.createRadialGradient(width * 0.5, centerY, 10, width * 0.5, centerY, spanY);
    rGrad.addColorStop(0.0, isConcrete ? 'rgba(28, 30, 34, 0.44)' : 'rgba(8, 9, 11, 0.42)');
    rGrad.addColorStop(0.45, isConcrete ? 'rgba(34, 36, 40, 0.24)' : 'rgba(10, 11, 13, 0.22)');
    rGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
    ctx.save();
    ctx.translate(width * 0.5, centerY);
    ctx.scale(0.32, 1.0);
    ctx.translate(-width * 0.5, -centerY);
    ctx.fillStyle = rGrad;
    ctx.fillRect(0, centerY - spanY, width, spanY * 2);
    ctx.restore();
  };
  const tdzCenterPx = Math.round(height * Math.min(0.24, Math.max(0.14, 420 / Math.max(lengthMeters, 800))));
  drawRubberZone(tdzCenterPx, Math.round(height * 0.13));
  drawRubberZone(height - tdzCenterPx, Math.round(height * 0.13));

  // Faint centerline rubber track along middle
  const midRubber = ctx.createLinearGradient(0, 0, width, 0);
  midRubber.addColorStop(0.42, 'rgba(0,0,0,0)');
  midRubber.addColorStop(0.50, isConcrete ? 'rgba(40,42,46,0.16)' : 'rgba(8,9,11,0.15)');
  midRubber.addColorStop(0.58, 'rgba(0,0,0,0)');
  ctx.fillStyle = midRubber;
  ctx.fillRect(0, 220, width, height - 440);

  // 2. ICAO / CAAC White Paint Markings
  const paintColor = isConcrete ? '#f8fafc' : '#edf2f7';
  ctx.fillStyle = paintColor;
  const margin = Math.max(16, Math.round(width * 0.042));

  // Continuous side edge stripes
  ctx.fillRect(margin, 0, 8, height);
  ctx.fillRect(width - margin - 8, 0, 8, height);

  // Dashed centerline (starts cleanly AFTER the runway designation numbers at both ends)
  const centerStart = 265;
  const dashLen = 62;
  const gapLen = 46;
  for (let y = centerStart; y < height - centerStart - dashLen; y += dashLen + gapLen) {
    ctx.fillRect(width / 2 - 4, y, 8, dashLen);
  }

  // Split runway ident into numeric part + optional L/C/R suffix (ICAO stacked style)
  const splitIdent = (raw) => {
    const s = String(raw || '18').trim().toUpperCase();
    const m = s.match(/^(\d{1,2})([LCR])?$/);
    if (!m) return { num: s, side: '' };
    return { num: m[1].padStart(2, '0'), side: m[2] || '' };
  };

  // Draws threshold piano keys, upright stacked runway numbers, aiming point & TDZ bars
  // at the BOTTOM of the canvas (LE end, facing UP toward -Z).
  // Calling with flip=true rotates 180° to draw the HE end at the TOP of the canvas facing DOWN (+Z).
  const drawEnd = (ident, flip) => {
    ctx.save();
    if (flip) {
      ctx.translate(width, height);
      ctx.rotate(Math.PI);
    }

    // a) Threshold Piano Keys (ICAO Annex 14: 16 bars for 60m, 12 for 45m, 8 for <=36m, with center gap)
    const halfKeys = widthMeters >= 55 ? 8 : widthMeters >= 42 ? 6 : 4;
    const centerGap = 32;
    const sideAvail = (width - margin * 2 - 28 - centerGap) / 2;
    const barStep = sideAvail / halfKeys;
    const barW = Math.max(4, barStep * 0.56);
    const keyTopY = height - 96;
    const keyH = 74;

    ctx.fillStyle = paintColor;
    for (let i = 0; i < halfKeys; i++) {
      // Left half
      const lx = margin + 14 + i * barStep + (barStep - barW) * 0.5;
      ctx.fillRect(lx, keyTopY, barW, keyH);
      // Right half (symmetric)
      const rx = width / 2 + centerGap / 2 + i * barStep + (barStep - barW) * 0.5;
      ctx.fillRect(rx, keyTopY, barW, keyH);
    }

    // b) Runway Designation Number (upright stacked ICAO typography)
    const { num, side } = splitIdent(ident);
    ctx.save();
    ctx.fillStyle = paintColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (side) {
      // Number slightly further down-runway (smaller y), L/C/R letter underneath closer to threshold
      ctx.font = 'bold 62px "Arial Narrow", "DIN Condensed", Arial, sans-serif';
      ctx.fillText(num, width / 2, height - 196);
      ctx.font = 'bold 44px "Arial Narrow", Arial, sans-serif';
      ctx.fillText(side, width / 2, height - 134);
    } else {
      ctx.font = 'bold 68px "Arial Narrow", "DIN Condensed", Arial, sans-serif';
      ctx.fillText(num, width / 2, height - 168);
    }
    ctx.restore();

    // c) Precision Touchdown Zone (TDZ) & Aiming Point markings
    const pxPerM = height / Math.max(lengthMeters, 800);
    const isLongPrecision = lengthMeters >= 1800;

    // Aiming point solid wide blocks (300m from threshold for >=2400m, or 12% of length)
    const aimDistM = lengthMeters >= 2400 ? 320 : Math.max(180, lengthMeters * 0.14);
    const aimY = Math.min(height - 320, Math.round(height - aimDistM * pxPerM));
    const aimH = Math.max(60, Math.min(100, Math.round(48 * pxPerM)));
    ctx.fillRect(width * 0.19, aimY - aimH * 0.5, 40, aimH);
    ctx.fillRect(width * 0.81 - 40, aimY - aimH * 0.5, 40, aimH);

    if (isLongPrecision) {
      // Standardized ICAO TDZ pairs at 150m (3 bars), 450m (2 bars), 600m (2 bars), 750m (1 bar)
      const tdzSpecs = [
        { distM: 180, bars: 3 },
        { distM: 470, bars: 2 },
        { distM: 620, bars: 2 },
        { distM: 770, bars: 1 },
      ];
      for (const spec of tdzSpecs) {
        const ty = Math.round(height - spec.distM * pxPerM);
        if (Math.abs(ty - aimY) < aimH * 0.72 || ty < height * 0.54 || ty > height - 270) continue;
        const barH = Math.max(24, Math.min(42, Math.round(22.5 * pxPerM)));
        for (let k = 0; k < spec.bars; k++) {
          const offset = k * 16;
          ctx.fillRect(width * 0.21 + offset, ty - barH * 0.5, 9, barH);
          ctx.fillRect(width * 0.79 - 9 - offset, ty - barH * 0.5, 9, barH);
        }
      }
    }

    ctx.restore();
  };

  // LE end at bottom of canvas (local +Z, upright when taking off toward -Z)
  drawEnd(leIdent, false);
  // HE end at top of canvas (local -Z, upright when approaching from -Z toward +Z)
  drawEnd(heIdent, true);

  return canvas;
}

/**
 * Generates paired procedural PBR normal & puddle-roughness canvases for runway surfaces.
 * - Normal map encodes micro-aggregate grit + ICAO transverse drainage grooves + slab joints.
 * - Roughness map encodes organic variation so wet-weather rain produces patchy mirror puddles
 *   rather than uniform plastic shine.
 */
export function createRunwayPbrCanvases(surface = 'CON', size = 256) {
  const isConcrete = String(surface || 'CON').toUpperCase() === 'CON';

  const hash = (x, y, p, s) => {
    const ix = ((x % p) + p) % p;
    const iy = ((y % p) + p) % p;
    const h = Math.sin(ix * 127.1 + iy * 311.7 + s * 74.7) * 43758.5453;
    return h - Math.floor(h);
  };
  const vnoise = (u, v, freq, seed) => {
    const x = u * freq;
    const y = v * freq;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy, freq, seed);
    const b = hash(ix + 1, iy, freq, seed);
    const c = hash(ix, iy + 1, freq, seed);
    const d = hash(ix + 1, iy + 1, freq, seed);
    return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
  };

  // 1. Height buffer -> tangent-space Normal canvas
  const heights = new Float32Array(size * size);
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    // Transverse anti-hydroplaning grooves every 4px
    const groove = (y % 4 === 0) ? -0.22 : 0.0;
    const slabSeamY = isConcrete && (y % 64 === 0) ? -0.45 : 0.0;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const slabSeamX = isConcrete && (x % 64 === 0) ? -0.45 : 0.0;
      const grain = (hash(x, y, size, 13.7) - 0.5) * (isConcrete ? 0.24 : 0.42);
      const med = (vnoise(u, v, 16, 3.1) - 0.5) * 0.25;
      heights[y * size + x] = grain + med + groove + slabSeamX + slabSeamY;

      // Patchy puddle roughness mask (darker = smoother puddle in rain; lighter = rougher aggregate)
      const p1 = vnoise(u, v, 4, 21.0);
      const p2 = vnoise(u, v, 8, 47.0);
      const p3 = vnoise(u, v, 24, 89.0);
      const puddleNoise = p1 * 0.52 + p2 * 0.30 + p3 * 0.18;
      // Keep values in [0.45..1.0] so dry roughness (~0.9) stays matte while wet roughness (~0.32) shows distinct puddles
      const rVal = Math.round(Math.max(0.32, Math.min(1.0, 0.34 + puddleNoise * 0.66)) * 255);
      const o = (y * size + x) * 4;
      rImg.data[o] = rVal;
      rImg.data[o + 1] = rVal;
      rImg.data[o + 2] = rVal;
      rImg.data[o + 3] = 255;
    }
  }
  rCtx.putImageData(rImg, 0, 0);

  const normCanvas = document.createElement('canvas');
  normCanvas.width = size;
  normCanvas.height = size;
  const nCtx = normCanvas.getContext('2d');
  const nImg = nCtx.createImageData(size, size);
  const bumpStrength = isConcrete ? 1.15 : 1.55;

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (heights[y * size + xp] - heights[y * size + xm]) * bumpStrength;
      const dy = (heights[yp * size + x] - heights[ym * size + x]) * bumpStrength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const inv = 1.0 / Math.hypot(nx, ny, nz);
      const o = (y * size + x) * 4;
      nImg.data[o] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      nImg.data[o + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      nImg.data[o + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      nImg.data[o + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  return { normalCanvas: normCanvas, roughnessCanvas: roughCanvas };
}
