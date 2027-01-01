import * as THREE from 'three/webgpu';
import { M_TO_FT, MS_TO_KT, clamp, normalizeHeadingDeg } from '../world/geo.js';
import { formatFuelWeight } from '../aircraft/FuelSystem.js';

/**
 * Real-time Canvas2D -> THREE.CanvasTexture avionics generator for 3D WebGPU cockpits.
 * Renders all Boeing 787 displays (Capt/FO PFD+AUX, ND+EICAS, ND+Map, ISFD, Lower Dual CDU,
 * MCP 7-segment LED strip, and transparent green vector HUD symbology) synchronized with
 * FlightPhysics & LandingGuidance telemetry at throttled 30Hz.
 */
export class CockpitAvionicsRenderer {
  constructor() {
    this._accum = 0;
    this._refreshInterval = 1 / 30; // 30Hz dynamic avionics refresh (zero WebGPU stall)

    this.surfaces = {
      pfdCapt: this._createSurface(768, 576, false),
      ndEicas: this._createSurface(768, 576, false),
      ndMap:   this._createSurface(768, 576, false),
      pfdFO:   this._createSurface(768, 576, false),
      isfd:    this._createSurface(384, 384, false),
      cdu:     this._createSurface(768, 576, false),
      mcp:     this._createSurface(1024, 160, false),
      hud:     this._createSurface(768, 576, true),
    };
  }

  _createSurface(w, h, transparent = false) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.flipY = false; // glTF standard UVs have V=0 at top / flipY=false!
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    return { canvas, ctx, texture, w, h, transparent };
  }

  /**
   * Updates all dynamic cockpit display textures from live simulator state.
   */
  update(dt, state, force = false) {
    this._accum += dt;
    if (!force && this._accum < this._refreshInterval) return;
    this._accum = 0;

    const p = state.physics;
    if (!p) return;

    const iasKt = Math.max(0, (p.iasMs ?? p.airspeedMs ?? 0) * MS_TO_KT);
    const tasKt = Math.max(0, (p.airspeedMs ?? 0) * MS_TO_KT);
    const gsKt = Math.max(0, (p.groundSpeedMs ?? p.airspeedMs ?? 0) * MS_TO_KT);
    const altFt = (p.altitudeM ?? 0) * M_TO_FT;
    const aglFt = Math.max(0, (p.aglM ?? 0) * M_TO_FT);
    const vsFpm = (p.verticalSpeedMs ?? 0) * M_TO_FT * 60;
    const hdg = normalizeHeadingDeg(p.headingDeg ?? 0);
    const pitch = p.pitchDeg ?? 0;
    const roll = p.rollDeg ?? 0;
    const mach = p.mach ?? 0;
    const n1 = p.n1Pct ?? 22;

    const telemetry = {
      p, iasKt, tasKt, gsKt, altFt, aglFt, vsFpm, hdg, pitch, roll, mach, n1,
      guidance: state.guidance || null,
      activeAirport: state.activeAirport || null,
      destAirport: state.destAirport || null,
      flightPlanLocal: state.flightPlanLocal || null,
      allAirportsLocal: state.allAirportsLocal || [],
      wind: state.wind || { speedMs: 0, dirDeg: 0 },
      spec: state.spec || null,
    };

    // 1. Captain Outer MFD (AUX left 28% + PFD right 72%)
    this._renderCaptOuter(this.surfaces.pfdCapt, telemetry);
    // 2. Captain Inner MFD (ND left 54% + EICAS right 46%)
    this._renderNdEicas(this.surfaces.ndEicas, telemetry);
    // 3. FO Inner MFD (ND left 50% + Terrain/Airport Map right 50%)
    this._renderNdMap(this.surfaces.ndMap, telemetry);
    // 4. FO Outer MFD (PFD left 72% + AUX right 28%)
    this._renderFOOuter(this.surfaces.pfdFO, telemetry);
    // 5. Center ISFD Standby Attitude Indicator
    this._renderIsfd(this.surfaces.isfd, telemetry);
    // 6. Lower Center 5th MFD (Dual Virtual CDU / FMC)
    this._renderLowerCdu(this.surfaces.cdu, telemetry);
    // 7. MCP Digital LED Readout Fascia
    this._renderMcp(this.surfaces.mcp, telemetry);
    // 8. Dual Transparent Green Vector HUD Combiner
    this._renderHud(this.surfaces.hud, telemetry);

    for (const s of Object.values(this.surfaces)) {
      s.texture.needsUpdate = true;
    }
  }

  // =========================================================
  // SHARED PFD / AUX / ND / EICAS VECTOR DRAWING PRIMITIVES
  // =========================================================
  _drawPfdRegion(ctx, x0, y0, w, h, t) {
    const { p, iasKt, altFt, aglFt, vsFpm, hdg, pitch, roll, mach } = t;

    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, w, h);
    ctx.clip();

    ctx.fillStyle = '#070a10';
    ctx.fillRect(x0, y0, w, h);

    // Attitude Director Indicator (ADI) box
    const ax = x0 + w * 0.21;
    const ay = y0 + h * 0.14;
    const aw = w * 0.55;
    const ah = h * 0.56;
    const acx = ax + aw * 0.5;
    const acy = ay + ah * 0.5;
    const pxPerDeg = ah / 46;

    ctx.save();
    ctx.beginPath();
    ctx.rect(ax, ay, aw, ah);
    ctx.clip();

    // Rotate & translate artificial horizon
    ctx.translate(acx, acy);
    ctx.rotate((-roll * Math.PI) / 180);
    const pitchPx = clamp(pitch, -65, 65) * pxPerDeg;
    ctx.translate(0, pitchPx);

    const skyGrad = ctx.createLinearGradient(0, -ah * 1.4, 0, 0);
    skyGrad.addColorStop(0, '#0c438a');
    skyGrad.addColorStop(1, '#2282df');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(-aw * 1.4, -ah * 2.0, aw * 2.8, ah * 2.0);

    const gndGrad = ctx.createLinearGradient(0, 0, 0, ah * 1.4);
    gndGrad.addColorStop(0, '#995f27');
    gndGrad.addColorStop(1, '#4b2a0d');
    ctx.fillStyle = gndGrad;
    ctx.fillRect(-aw * 1.4, 0, aw * 2.8, ah * 2.0);

    // Horizon line
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-aw * 1.2, 0);
    ctx.lineTo(aw * 1.2, 0);
    ctx.stroke();

    // Pitch ladder (-30..+30 deg)
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 13px monospace';
    ctx.textBaseline = 'middle';
    for (let deg = -30; deg <= 30; deg += 5) {
      if (deg === 0) continue;
      const py = -deg * pxPerDeg;
      const major = deg % 10 === 0;
      const halfW = major ? aw * 0.20 : aw * 0.10;
      ctx.lineWidth = major ? 2 : 1.4;
      ctx.beginPath();
      ctx.moveTo(-halfW, py);
      ctx.lineTo(halfW, py);
      ctx.stroke();
      if (major) {
        const lbl = String(Math.abs(deg));
        ctx.textAlign = 'right';
        ctx.fillText(lbl, -halfW - 6, py);
        ctx.textAlign = 'left';
        ctx.fillText(lbl, halfW + 6, py);
      }
    }
    ctx.restore();

    // ADI border & bank angle arc
    ctx.strokeStyle = '#607085';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(ax, ay, aw, ah);

    const bankR = ah * 0.44;
    ctx.strokeStyle = '#e8f1ff';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(acx, acy, bankR, -Math.PI * 0.75, -Math.PI * 0.25);
    ctx.stroke();
    // Bank pointer triangle
    ctx.save();
    ctx.translate(acx, acy);
    ctx.rotate((-clamp(roll, -45, 45) * Math.PI) / 180);
    ctx.fillStyle = '#ffd83a';
    ctx.beginPath();
    ctx.moveTo(0, -bankR + 2);
    ctx.lineTo(-6, -bankR + 12);
    ctx.lineTo(6, -bankR + 12);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Magenta Flight Director crosshair (when AP or guidance active)
    if (p.ap?.enabled || t.guidance?.active) {
      const fdPitchOff = clamp(((p.ap?.targetAltitudeFt ?? altFt) - altFt) * 0.008 - pitch, -15, 15) * pxPerDeg * 0.6;
      const fdRollOff = clamp(t.guidance?.locDots ? -t.guidance.locDots * 16 : 0, -40, 40);
      ctx.strokeStyle = '#ff36f2';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(acx - aw * 0.24, acy - fdPitchOff);
      ctx.lineTo(acx + aw * 0.24, acy - fdPitchOff);
      ctx.moveTo(acx + fdRollOff, acy - ah * 0.22);
      ctx.lineTo(acx + fdRollOff, acy + ah * 0.22);
      ctx.stroke();
    }

    // Center Boeing aircraft symbol (black with bright yellow/white outline)
    const drawWingSym = (rx, rw) => {
      ctx.fillStyle = '#05070a';
      ctx.strokeStyle = '#ffe135';
      ctx.lineWidth = 2.2;
      ctx.fillRect(rx, acy - 4, rw, 8);
      ctx.strokeRect(rx, acy - 4, rw, 8);
    };
    drawWingSym(acx - 46, 32);
    drawWingSym(acx + 14, 32);
    ctx.fillStyle = '#ffe135';
    ctx.fillRect(acx - 5, acy - 5, 10, 10);

    // Radio altimeter callout below aircraft symbol when < 2500 ft AGL
    if (aglFt < 2500) {
      ctx.fillStyle = aglFt < 200 ? '#ffaa22' : '#ffffff';
      ctx.font = 'bold 16px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(String(Math.round(aglFt / 10) * 10), acx, ay + ah - 18);
    }

    // ---- LEFT AIRSPEED TAPE ----
    const sx = x0 + w * 0.02;
    const sy = y0 + h * 0.13;
    const sw = w * 0.16;
    const sh = h * 0.62;
    const smid = sy + sh * 0.5;
    ctx.fillStyle = 'rgba(28, 34, 46, 0.92)';
    ctx.fillRect(sx, sy, sw, sh);
    ctx.strokeStyle = '#6c7a90';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(sx, sy, sw, sh);

    ctx.save();
    ctx.beginPath();
    ctx.rect(sx, sy, sw, sh);
    ctx.clip();
    const pxPerKt = sh / 110;
    const minKt = Math.floor((iasKt - 60) / 10) * 10;
    const maxKt = Math.ceil((iasKt + 60) / 10) * 10;
    ctx.strokeStyle = '#eef6ff';
    ctx.fillStyle = '#dde9f8';
    ctx.font = 'bold 13px monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let spd = Math.max(0, minKt); spd <= maxKt; spd += 10) {
      const ty = smid - (spd - iasKt) * pxPerKt;
      ctx.beginPath();
      ctx.moveTo(sx + sw - 10, ty);
      ctx.lineTo(sx + sw, ty);
      ctx.stroke();
      if (spd % 20 === 0) ctx.fillText(String(spd), sx + sw - 14, ty);
    }
    // Red overspeed barber pole
    const vLimit = p.overspeedLimitKt || 350;
    const yLim = smid - (vLimit - iasKt) * pxPerKt;
    if (yLim > sy) {
      ctx.fillStyle = '#f02820';
      ctx.fillRect(sx + sw - 5, sy, 5, Math.min(sh, yLim - sy));
    }
    // Magenta target speed bug
    const tgtSpd = p.ap?.targetSpeedKt ?? 250;
    const yTgtS = clamp(smid - (tgtSpd - iasKt) * pxPerKt, sy + 6, sy + sh - 6);
    ctx.fillStyle = '#ff36f2';
    ctx.fillRect(sx + sw - 11, yTgtS - 4, 11, 8);
    ctx.restore();

    // Current IAS box
    ctx.fillStyle = '#040608';
    ctx.strokeStyle = p.overspeed || p.stall ? '#ff3322' : '#ffffff';
    ctx.lineWidth = 2;
    ctx.fillRect(sx - 2, smid - 16, sw + 6, 32);
    ctx.strokeRect(sx - 2, smid - 16, sw + 6, 32);
    ctx.fillStyle = p.overspeed || p.stall ? '#ff4433' : '#ffffff';
    ctx.font = 'bold 20px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(Math.round(iasKt)).padStart(3, '0'), sx + sw * 0.5, smid + 1);

    // Target speed above tape & Mach below tape
    ctx.fillStyle = '#ff44f2';
    ctx.font = 'bold 15px monospace';
    ctx.fillText(String(Math.round(tgtSpd)), sx + sw * 0.5, sy - 14);
    ctx.fillStyle = '#e0eeff';
    ctx.font = 'bold 14px monospace';
    ctx.fillText(`M.${Math.round(mach * 1000).toString().padStart(3, '0')}`, sx + sw * 0.5, sy + sh + 16);

    // ---- RIGHT ALTITUDE TAPE ----
    const lx = x0 + w * 0.79;
    const lw = w * 0.19;
    ctx.fillStyle = 'rgba(28, 34, 46, 0.92)';
    ctx.fillRect(lx, sy, lw, sh);
    ctx.strokeStyle = '#6c7a90';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(lx, sy, lw, sh);

    ctx.save();
    ctx.beginPath();
    ctx.rect(lx, sy, lw, sh);
    ctx.clip();
    const pxPerFt = sh / 1200;
    const minAlt = Math.floor((altFt - 700) / 100) * 100;
    const maxAlt = Math.ceil((altFt + 700) / 100) * 100;
    ctx.strokeStyle = '#eef6ff';
    ctx.fillStyle = '#dde9f8';
    ctx.font = 'bold 12px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let a = minAlt; a <= maxAlt; a += 100) {
      const ty = smid - (a - altFt) * pxPerFt;
      ctx.beginPath();
      ctx.moveTo(lx, ty);
      ctx.lineTo(lx + 9, ty);
      ctx.stroke();
      if (a % 200 === 0) ctx.fillText(String(a), lx + 12, ty);
    }
    const tgtAlt = p.ap?.targetAltitudeFt ?? 10000;
    const yTgtA = clamp(smid - (tgtAlt - altFt) * pxPerFt, sy + 6, sy + sh - 6);
    ctx.fillStyle = '#ff36f2';
    ctx.fillRect(lx, yTgtA - 4, 11, 8);
    ctx.restore();

    // Current Altitude readout box
    ctx.fillStyle = '#040608';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.fillRect(lx - 4, smid - 16, lw + 6, 32);
    ctx.strokeRect(lx - 4, smid - 16, lw + 6, 32);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 18px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(Math.round(altFt / 10) * 10), lx + lw * 0.5, smid + 1);

    ctx.fillStyle = '#ff44f2';
    ctx.font = 'bold 14px monospace';
    ctx.fillText(String(Math.round(tgtAlt)), lx + lw * 0.5, sy - 14);
    ctx.fillStyle = '#2cf272';
    ctx.fillText('STD', lx + lw * 0.5, sy + sh + 16);

    // Vertical Speed numeric tag
    if (Math.abs(vsFpm) > 80) {
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 12px monospace';
      ctx.fillText(`${vsFpm > 0 ? '+' : ''}${Math.round(vsFpm / 50) * 50}`, lx + lw * 0.5, sy + sh + 34);
    }

    // ---- TOP FMA 3-BOX ANNUNCIATOR ----
    const fy = y0 + h * 0.025;
    const fh = h * 0.082;
    const fmaCols = [
      p.ap?.autoThrottle ? 'SPD' : (p.throttle > 0.85 ? 'THR' : 'MAN'),
      p.ap?.enabled ? (t.guidance?.active ? 'LOC' : 'HDG') : 'ROLL',
      p.ap?.enabled ? (t.guidance?.active ? 'G/S' : 'ALT') : 'PITCH',
    ];
    for (let m = 0; m < 3; m++) {
      const bx = ax + (m * aw) / 3;
      const bw = aw / 3;
      ctx.fillStyle = '#0e131b';
      ctx.fillRect(bx, fy, bw, fh);
      ctx.strokeStyle = '#55657a';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(bx, fy, bw, fh);
      ctx.fillStyle = (m === 0 ? p.ap?.autoThrottle : p.ap?.enabled) ? '#2cf26e' : '#b8c8dc';
      ctx.font = 'bold 16px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(fmaCols[m], bx + bw * 0.5, fy + fh * 0.5 + 1);
    }

    // ---- BOTTOM COMPASS ROSE ARC ----
    const cr = h * 0.22;
    const ccx = acx;
    const ccy = y0 + h * 0.99;
    ctx.save();
    ctx.beginPath();
    ctx.rect(ax - 10, y0 + h * 0.72, aw + 20, h * 0.28);
    ctx.clip();

    ctx.strokeStyle = '#e5f0ff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(ccx, ccy, cr, -Math.PI * 0.82, -Math.PI * 0.18);
    ctx.stroke();

    ctx.font = 'bold 12px monospace';
    ctx.textAlign = 'center';
    for (let deg = 0; deg < 360; deg += 10) {
      let diff = ((deg - hdg + 540) % 360) - 180;
      if (Math.abs(diff) > 55) continue;
      const ang = ((-90 + diff) * Math.PI) / 180;
      const x1 = ccx + cr * Math.cos(ang);
      const y1 = ccy + cr * Math.sin(ang);
      const tlen = deg % 30 === 0 ? 12 : 6;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(ccx + (cr - tlen) * Math.cos(ang), ccy + (cr - tlen) * Math.sin(ang));
      ctx.stroke();
      if (deg % 30 === 0) {
        ctx.fillStyle = '#e5f0ff';
        ctx.fillText(String(deg / 10).padStart(2, '0'), ccx + (cr - 24) * Math.cos(ang), ccy + (cr - 24) * Math.sin(ang));
      }
    }
    // Current Heading Box
    ctx.fillStyle = '#06090d';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6;
    ctx.fillRect(ccx - 24, ccy - cr - 22, 48, 22);
    ctx.strokeRect(ccx - 24, ccy - cr - 22, 48, 22);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 15px monospace';
    ctx.fillText(String(Math.round(hdg) % 360).padStart(3, '0'), ccx, ccy - cr - 10);
    ctx.restore();

    ctx.restore();
  }

  _drawAuxStrip(ctx, x0, y0, w, h, t) {
    const { p, aglFt, tasKt, wind, activeAirport } = t;
    ctx.fillStyle = '#090d14';
    ctx.fillRect(x0, y0, w, h);
    ctx.strokeStyle = '#2d394b';
    ctx.lineWidth = 2;
    ctx.strokeRect(x0 + 3, y0 + 3, w - 6, h - 6);

    // Live UTC analog clock in top third
    const cx = x0 + w * 0.5;
    const cy = y0 + h * 0.24;
    const r = Math.min(w, h) * 0.34;
    const now = new Date();
    ctx.strokeStyle = '#8fa4bf';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    const secAng = (now.getUTCSeconds() / 60) * Math.PI * 2 - Math.PI / 2;
    const minAng = (now.getUTCMinutes() / 60) * Math.PI * 2 - Math.PI / 2;
    ctx.strokeStyle = '#38e8ff';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + r * 0.72 * Math.cos(minAng), cy + r * 0.72 * Math.sin(minAng));
    ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + r * 0.85 * Math.cos(secAng), cy + r * 0.85 * Math.sin(secAng));
    ctx.stroke();

    ctx.fillStyle = '#e5f2ff';
    ctx.font = 'bold 15px monospace';
    ctx.textAlign = 'center';
    const utcStr = `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}Z`;
    ctx.fillText(utcStr, cx, y0 + h * 0.06);

    // Live flight telemetry rows
    const rows = [
      ['APT', activeAirport?.icao || 'ZBAA', '#38e8ff'],
      ['TAS', `${Math.round(tasKt)}KT`, '#ffffff'],
      ['AGL', `${Math.round(aglFt)}FT`, '#ffffff'],
      ['WIND', `${Math.round(wind.dirDeg || 0)}/${Math.round((wind.speedMs || 0) * MS_TO_KT)}`, '#2cf272'],
      ['GEAR', p.gearDown ? 'DOWN' : 'UP', p.gearDown ? '#2cf272' : '#b0c2d8'],
      ['FLAP', `${Math.round(p.flapAngleDeg || 0)}°`, p.flapAngleDeg > 0 ? '#2cf272' : '#b0c2d8'],
      ['SPDB', p.speedbrake ? 'EXT' : 'RET', p.speedbrake ? '#ffaa22' : '#7b8fa6'],
      ['REV',  p.reverseThrust ? 'ON' : 'OFF', p.reverseThrust ? '#ffaa22' : '#7b8fa6'],
      [
        'FUEL',
        p.fuelEnabled
          ? `${Math.round(clamp((p.fuelKg / Math.max(0.01, p.fuelCapacityKg || 1)) * 100, 0, 100))}%`
          : 'INF',
        !p.fuelEnabled ? '#38e8ff' : (p.fuelExhausted || p.fuelCritical ? '#ff2e24' : p.fuelLow || p.fuelDumpActive ? '#ffaa22' : '#2cf272'),
      ],
    ];
    ctx.font = 'bold 13px monospace';
    for (let i = 0; i < rows.length; i++) {
      const ry = y0 + h * (0.45 + i * 0.056);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#5ec4e8';
      ctx.fillText(rows[i][0], x0 + 14, ry);
      ctx.textAlign = 'right';
      ctx.fillStyle = rows[i][2];
      ctx.fillText(rows[i][1], x0 + w - 14, ry);
    }
  }

  _drawNdRegion(ctx, x0, y0, w, h, t) {
    const { hdg, gsKt, tasKt, wind, guidance, flightPlanLocal, p } = t;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, w, h);
    ctx.clip();

    ctx.fillStyle = '#06080d';
    ctx.fillRect(x0, y0, w, h);

    const cx = x0 + w * 0.5;
    const cy = y0 + h * 0.84;
    const R = Math.min(w * 0.45, h * 0.67);

    // Concentric range arcs
    for (const frac of [0.33, 0.66, 1.0]) {
      ctx.strokeStyle = frac === 1.0 ? '#e8f1ff' : '#3a5068';
      ctx.lineWidth = frac === 1.0 ? 2.2 : 1.4;
      ctx.setLineDash(frac < 1.0 ? [6, 6] : []);
      ctx.beginPath();
      ctx.arc(cx, cy, R * frac, -Math.PI * 0.92, -Math.PI * 0.08);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Rotating compass ticks & numerals
    ctx.font = 'bold 13px monospace';
    ctx.textAlign = 'center';
    for (let deg = 0; deg < 360; deg += 10) {
      let diff = ((deg - hdg + 540) % 360) - 180;
      if (Math.abs(diff) > 74) continue;
      const ang = ((-90 + diff) * Math.PI) / 180;
      const tlen = deg % 30 === 0 ? 12 : 6;
      ctx.strokeStyle = '#e8f1ff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx + R * Math.cos(ang), cy + R * Math.sin(ang));
      ctx.lineTo(cx + (R - tlen) * Math.cos(ang), cy + (R - tlen) * Math.sin(ang));
      ctx.stroke();
      if (deg % 30 === 0) {
        ctx.fillStyle = '#dceaff';
        ctx.fillText(String(deg / 10).padStart(2, '0'), cx + (R - 24) * Math.cos(ang), cy + (R - 24) * Math.sin(ang));
      }
    }

    // Active flight plan waypoints or runway target projected into heading-up ND radar!
    const rangeM = 35000;
    const pxPerM = R / rangeM;
    const hdgRad = (hdg * Math.PI) / 180;
    const cosH = Math.cos(hdgRad);
    const sinH = Math.sin(hdgRad);
    const project = (wx, wz) => {
      const dx = wx - p.position.x;
      const dz = wz - p.position.z;
      // Local forward is -Z when heading=0, right is +X
      const fwd = dx * sinH - dz * cosH;
      const right = dx * cosH + dz * sinH;
      return [cx + right * pxPerM, cy - fwd * pxPerM];
    };

    if (flightPlanLocal?.legs?.length) {
      ctx.strokeStyle = '#ff36f2';
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      for (let i = flightPlanLocal.activeLegIndex || 0; i < flightPlanLocal.legs.length; i++) {
        const leg = flightPlanLocal.legs[i];
        const [px, py] = project(leg.x, leg.z);
        ctx.lineTo(px, py);
      }
      ctx.stroke();
      for (let i = flightPlanLocal.activeLegIndex || 0; i < flightPlanLocal.legs.length; i++) {
        const leg = flightPlanLocal.legs[i];
        const [px, py] = project(leg.x, leg.z);
        ctx.fillStyle = i === flightPlanLocal.activeLegIndex ? '#ff36f2' : '#38e8ff';
        ctx.fillRect(px - 4, py - 4, 8, 8);
        ctx.font = 'bold 12px monospace';
        ctx.textAlign = 'left';
        ctx.fillText(leg.shortName || leg.name || 'WPT', px + 8, py + 4);
      }
    } else if (guidance?.runway) {
      const [rx, ry] = project(guidance.runway.tdX, guidance.runway.tdZ);
      ctx.strokeStyle = '#ff36f2';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(rx, ry);
      ctx.stroke();
      ctx.fillStyle = '#38e8ff';
      ctx.fillRect(rx - 5, ry - 5, 10, 10);
      ctx.font = 'bold 13px monospace';
      ctx.textAlign = 'left';
      ctx.fillText(guidance.runway.icao || 'RWY', rx + 8, ry + 4);
    }

    // Center white aircraft triangle symbol
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 16);
    ctx.lineTo(cx - 11, cy + 8);
    ctx.lineTo(cx + 11, cy + 8);
    ctx.closePath();
    ctx.stroke();

    // Header telemetry
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 14px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`GS ${Math.round(gsKt)}  TAS ${Math.round(tasKt)}`, x0 + 14, y0 + 24);
    ctx.fillStyle = '#2cf272';
    ctx.fillText(`WND ${Math.round(wind.dirDeg || 0)}°/${Math.round((wind.speedMs || 0) * MS_TO_KT)}KT`, x0 + 14, y0 + 44);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = 'bold 17px monospace';
    ctx.fillText(`HDG ${String(Math.round(hdg) % 360).padStart(3, '0')}`, cx, y0 + 24);

    ctx.restore();
  }

  _drawEicasRegion(ctx, x0, y0, w, h, t) {
    const { p, n1 } = t;
    ctx.fillStyle = '#080b11';
    ctx.fillRect(x0, y0, w, h);
    ctx.strokeStyle = '#324052';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0, y0 + h);
    ctx.stroke();

    const eng1Fail = !!p.emergency?.engine1Failed;
    const n1L = eng1Fail ? 0 : n1;
    const n1R = n1;
    const egtL = eng1Fail ? 180 : 340 + (n1L / 100) * 490;
    const egtR = 340 + (n1R / 100) * 490;

    // Thrust mode header
    const modeTxt = p.reverseThrust ? 'REV' : (p.throttle > 0.9 ? 'TO/GA' : (p.throttle > 0.55 ? 'CLB' : (p.throttle > 0.25 ? 'CRZ' : 'IDLE')));
    ctx.fillStyle = p.reverseThrust ? '#ffaa22' : '#2cf272';
    ctx.font = 'bold 18px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(modeTxt, x0 + w * 0.5, y0 + 30);

    // Helper: circular Boeing EICAS dial
    const drawDial = (cx, cy, r, frac, valStr, isFail = false) => {
      const startA = Math.PI * 0.78;
      const sweepA = Math.PI * 1.44;
      ctx.strokeStyle = '#5c6c80';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, r, startA, startA + sweepA);
      ctx.stroke();

      // Active green/amber arc
      const f = clamp(frac, 0, 1);
      ctx.strokeStyle = isFail ? '#ff2a20' : (f > 0.92 ? '#ffaa22' : '#2cf272');
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(cx, cy, r - 4, startA, startA + sweepA * f);
      ctx.stroke();

      // Needle
      const nang = startA + sweepA * f;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + (r - 4) * Math.cos(nang), cy + (r - 4) * Math.sin(nang));
      ctx.stroke();

      // Digital readout box
      ctx.fillStyle = '#05070b';
      ctx.strokeStyle = isFail ? '#ff2a20' : '#8094ac';
      ctx.lineWidth = 1.5;
      ctx.fillRect(cx - 32, cy + 8, 64, 22);
      ctx.strokeRect(cx - 32, cy + 8, 64, 22);
      ctx.fillStyle = isFail ? '#ff3a30' : '#ffffff';
      ctx.font = 'bold 14px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(isFail ? 'FAIL' : valStr, cx, cy + 20);
    };

    const r = Math.min(w * 0.19, h * 0.095);
    drawDial(x0 + w * 0.27, y0 + h * 0.22, r, n1L / 108, n1L.toFixed(1), eng1Fail);
    drawDial(x0 + w * 0.73, y0 + h * 0.22, r, n1R / 108, n1R.toFixed(1), false);
    drawDial(x0 + w * 0.27, y0 + h * 0.46, r, egtL / 950, String(Math.round(egtL)), eng1Fail);
    drawDial(x0 + w * 0.73, y0 + h * 0.46, r, egtR / 950, String(Math.round(egtR)), false);

    ctx.fillStyle = '#38e8ff';
    ctx.font = 'bold 13px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('N1', x0 + w * 0.5, y0 + h * 0.22);
    ctx.fillText('EGT', x0 + w * 0.5, y0 + h * 0.46);

    // Systems & live Crew Alerting messages
    const fuelCap = Math.max(0.01, p.fuelCapacityKg || 1);
    const fobStr = p.fuelEnabled ? formatFuelWeight(p.fuelKg, fuelCap) : 'INF';
    const ffStr = p.fuelEnabled ? `${Math.round(p.fuelFlowKgPerHr || 0)}kg/h` : '--';
    const rows = [
      ['GEAR', p.gearDown ? 'DOWN' : 'UP', p.gearDown ? '#2cf272' : '#d5e4f5'],
      ['FLAPS', `${Math.round(p.flapAngleDeg || 0)}°`, p.flapAngleDeg > 0 ? '#2cf272' : '#d5e4f5'],
      ['FOB', fobStr, !p.fuelEnabled ? '#38e8ff' : (p.fuelExhausted || p.fuelCritical ? '#ff2e24' : p.fuelLow ? '#ffaa22' : '#2cf272')],
      ['FF', ffStr, p.fuelDumpActive ? '#ffaa22' : '#d5e4f5'],
      ['BRAKES', p.brakes ? 'SET' : 'REL', p.brakes ? '#ffaa22' : '#8da2bc'],
    ];
    ctx.font = 'bold 13px monospace';
    for (let i = 0; i < rows.length; i++) {
      const ry = y0 + h * (0.60 + i * 0.052);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#38e8ff';
      ctx.fillText(rows[i][0], x0 + 18, ry);
      ctx.textAlign = 'right';
      ctx.fillStyle = rows[i][2];
      ctx.fillText(rows[i][1], x0 + w - 18, ry);
    }

    // Active EICAS Alerts
    const alerts = [];
    if (p.stall) alerts.push(['> STALL WARNING', '#ff2e24']);
    if (p.overspeed) alerts.push(['> OVERSPEED', '#ff2e24']);
    if (p.terrainWarning) alerts.push(['> TERRAIN PULL UP', '#ff2e24']);
    if (p.fuelEnabled && p.fuelExhausted) alerts.push(['> FUEL EXHAUSTED', '#ff2e24']);
    else if (p.fuelEnabled && p.fuelLow) alerts.push(['> LOW FUEL', '#ffaa22']);
    if (p.fuelEnabled && p.fuelDumpActive) alerts.push(['> FUEL JETTISON', '#ffaa22']);
    if (eng1Fail) alerts.push(['> ENG 1 FAIL', '#ffaa22']);
    for (let i = 0; i < Math.min(2, alerts.length); i++) {
      ctx.fillStyle = alerts[i][1];
      ctx.font = 'bold 14px monospace';
      ctx.textAlign = 'left';
      ctx.fillText(alerts[i][0], x0 + 18, y0 + h * (0.89 + i * 0.05));
    }
  }

  _drawAirportMap(ctx, x0, y0, w, h, t) {
    const { p, hdg, allAirportsLocal } = t;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, w, h);
    ctx.clip();

    // Rich dark terrain-radar backdrop
    const grad = ctx.createRadialGradient(x0 + w * 0.5, y0 + h * 0.55, 20, x0 + w * 0.5, y0 + h * 0.55, w * 0.7);
    grad.addColorStop(0, '#0f2f24');
    grad.addColorStop(0.55, '#193b22');
    grad.addColorStop(1, '#0b1824');
    ctx.fillStyle = grad;
    ctx.fillRect(x0, y0, w, h);

    // Topo grid
    ctx.strokeStyle = 'rgba(80, 165, 130, 0.22)';
    ctx.lineWidth = 1;
    for (let gx = x0 + 36; gx < x0 + w; gx += 48) {
      ctx.beginPath(); ctx.moveTo(gx, y0); ctx.lineTo(gx, y0 + h); ctx.stroke();
    }
    for (let gy = y0 + 36; gy < y0 + h; gy += 48) {
      ctx.beginPath(); ctx.moveTo(x0, gy); ctx.lineTo(x0 + w, gy); ctx.stroke();
    }

    // Plot nearby real airports from terrain database!
    const cx = x0 + w * 0.5;
    const cy = y0 + h * 0.55;
    const scale = (w * 0.42) / 90000;
    const hdgRad = (hdg * Math.PI) / 180;
    const cosH = Math.cos(hdgRad);
    const sinH = Math.sin(hdgRad);

    for (const a of allAirportsLocal) {
      const dx = a.x - p.position.x;
      const dz = a.z - p.position.z;
      const fwd = dx * sinH - dz * cosH;
      const right = dx * cosH + dz * sinH;
      const px = cx + right * scale;
      const py = cy - fwd * scale;
      if (px < x0 + 8 || px > x0 + w - 8 || py < y0 + 8 || py > y0 + h - 8) continue;
      ctx.strokeStyle = '#38e8ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, py, 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#b4f0ff';
      ctx.font = 'bold 11px monospace';
      ctx.textAlign = 'left';
      ctx.fillText(a.icao, px + 7, py + 4);
    }

    // Ownship & range ring
    ctx.strokeStyle = 'rgba(220,240,255,0.55)';
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.arc(cx, cy, w * 0.34, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#ff36f2';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 10);
    ctx.lineTo(cx - 7, cy + 7);
    ctx.lineTo(cx + 7, cy + 7);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#2cf272';
    ctx.font = 'bold 13px monospace';
    ctx.textAlign = 'left';
    ctx.fillText('TERR / MAP', x0 + 14, y0 + 22);
    ctx.restore();
  }

  _renderCaptOuter(s, t) {
    this._drawAuxStrip(s.ctx, 0, 0, s.w * 0.28, s.h, t);
    this._drawPfdRegion(s.ctx, s.w * 0.28, 0, s.w * 0.72, s.h, t);
  }

  _renderNdEicas(s, t) {
    this._drawNdRegion(s.ctx, 0, 0, s.w * 0.54, s.h, t);
    this._drawEicasRegion(s.ctx, s.w * 0.54, 0, s.w * 0.46, s.h, t);
  }

  _renderNdMap(s, t) {
    this._drawNdRegion(s.ctx, 0, 0, s.w * 0.50, s.h, t);
    this._drawAirportMap(s.ctx, s.w * 0.50, 0, s.w * 0.50, s.h, t);
  }

  _renderFOOuter(s, t) {
    this._drawPfdRegion(s.ctx, 0, 0, s.w * 0.72, s.h, t);
    this._drawAuxStrip(s.ctx, s.w * 0.72, 0, s.w * 0.28, s.h, t);
  }

  _renderIsfd(s, t) {
    this._drawPfdRegion(s.ctx, 0, 0, s.w, s.h, t);
  }

  _renderLowerCdu(s, t) {
    const { ctx, w, h } = s;
    const { p, iasKt, altFt, vsFpm, mach, activeAirport, destAirport, flightPlanLocal } = t;
    ctx.fillStyle = '#091426';
    ctx.fillRect(0, 0, w, h);

    const drawPane = (px, py, pw, ph, title, lines) => {
      ctx.fillStyle = '#0e1d36';
      ctx.fillRect(px, py, pw, ph);
      ctx.strokeStyle = '#5a8fd0';
      ctx.lineWidth = 2;
      ctx.strokeRect(px, py, pw, ph);
      ctx.fillStyle = '#1f4478';
      ctx.fillRect(px + 4, py + 4, pw - 8, 36);
      ctx.fillStyle = '#f2f8ff';
      ctx.font = 'bold 17px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(title, px + pw * 0.5, py + 28);

      ctx.font = 'bold 15px monospace';
      for (let i = 0; i < lines.length; i++) {
        const ly = py + 76 + i * 54;
        ctx.textAlign = 'left';
        ctx.fillStyle = lines[i][2] || '#84c5ff';
        ctx.fillText(lines[i][0], px + 18, ly);
        ctx.textAlign = 'right';
        ctx.fillStyle = lines[i][3] || '#ffffff';
        ctx.fillText(lines[i][1], px + pw - 18, ly);
      }
    };

    const legLines = [];
    if (flightPlanLocal?.legs?.length) {
      const startIdx = flightPlanLocal.activeLegIndex || 0;
      for (let i = startIdx; i < Math.min(startIdx + 6, flightPlanLocal.legs.length); i++) {
        const lg = flightPlanLocal.legs[i];
        const distKm = Math.hypot(lg.x - p.position.x, lg.z - p.position.z) / 1000;
        legLines.push([
          lg.shortName || lg.name || `WPT${i}`,
          `${distKm.toFixed(1)} KM`,
          i === startIdx ? '#ff44f2' : '#d8eeff',
          '#7ee8ff',
        ]);
      }
    } else {
      legLines.push(
        ['DEP APT', activeAirport?.icao || 'ZBAA', '#7ee8ff', '#ffffff'],
        ['DEST APT', destAirport?.icao || activeAirport?.icao || 'ZBAA', '#ff44f2', '#ffffff'],
        ['AP MODE', p.ap?.enabled ? 'ENGAGED' : 'MANUAL', '#7ee8ff', p.ap?.enabled ? '#2cf272' : '#d8eeff'],
        ['A/THR', p.ap?.autoThrottle ? 'ARMED' : 'OFF', '#7ee8ff', p.ap?.autoThrottle ? '#2cf272' : '#d8eeff'],
        ['GEAR', p.gearDown ? 'DOWN & LOCK' : 'UP', '#7ee8ff', '#2cf272'],
        ['FLAPS', `${Math.round(p.flapAngleDeg || 0)} DEG`, '#7ee8ff', '#ffffff'],
      );
    }

    const perfLines = [
      ['IAS / MACH', `${Math.round(iasKt)}KT / .${Math.round(mach * 100)}`, '#7ee8ff', '#ffffff'],
      ['ALTITUDE', `${Math.round(altFt)} FT`, '#7ee8ff', '#ffffff'],
      ['VERT SPD', `${vsFpm >= 0 ? '+' : ''}${Math.round(vsFpm)} FPM`, '#7ee8ff', '#ffffff'],
      ['THRUST', `${Math.round((p.throttle || 0) * 100)}% / N1 ${Math.round(p.n1Pct || 0)}%`, '#7ee8ff', '#2cf272'],
      ['G-LOAD', `${(p.gForce ?? 1).toFixed(2)} G`, '#7ee8ff', '#ffffff'],
      ['INTEGRITY', `${Math.round(p.damage?.integrity ?? 100)}%`, '#7ee8ff', (p.damage?.integrity ?? 100) > 60 ? '#2cf272' : '#ff4433'],
    ];

    drawPane(12, 12, w * 0.5 - 18, h - 24, 'ACT RTE 1 LEGS', legLines);
    drawPane(w * 0.5 + 6, 12, w * 0.5 - 18, h - 24, 'B787 PERF / STATUS', perfLines);
  }

  _renderMcp(s, t) {
    const { ctx, w, h } = s;
    const { p, vsFpm } = t;
    ctx.fillStyle = '#0c1016';
    ctx.fillRect(0, 0, w, h);

    // Panel divider lines
    ctx.fillStyle = '#05070a';
    ctx.fillRect(w * 0.25 - 2, 4, 4, h - 8);
    ctx.fillRect(w * 0.75 - 2, 4, 4, h - 8);

    const ap = p.ap || {};
    const spdStr = ap.speedMode === 'mach'
      ? `.${Math.round((ap.targetMach ?? 0.84) * 1000).toString().padStart(3, '0')}`
      : String(Math.round(ap.targetSpeedKt ?? 250)).padStart(3, '0');
    const hdgStr = String(Math.round(ap.targetHeadingDeg ?? t.hdg) % 360).padStart(3, '0');
    const vsStr = `${vsFpm >= 0 ? '+' : '-'}${String(Math.min(9900, Math.abs(Math.round(vsFpm / 100) * 100))).padStart(4, '0')}`;
    const altStr = String(Math.round(ap.targetAltitudeFt ?? 10000)).padStart(5, '0');

    const windows = [
      [w * 0.30, 'IAS/MACH', spdStr],
      [w * 0.42, 'HDG/TRK',  hdgStr],
      [w * 0.54, 'VERT SPD', vsStr],
      [w * 0.66, 'ALTITUDE', altStr],
    ];
    for (const [wx, lbl, val] of windows) {
      ctx.fillStyle = '#cbb992';
      ctx.font = 'bold 14px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(lbl, wx + 44, 24);

      ctx.fillStyle = '#030508';
      ctx.strokeStyle = '#334052';
      ctx.lineWidth = 2;
      ctx.fillRect(wx - 2, 34, 92, 40);
      ctx.strokeRect(wx - 2, 34, 92, 40);

      ctx.fillStyle = '#e5f8ff';
      ctx.font = 'bold 26px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(val, wx + 44, 63);
    }

    // EFIS labels left & right
    ctx.fillStyle = '#cbb992';
    ctx.font = 'bold 13px monospace';
    ctx.textAlign = 'center';
    for (const bx of [w * 0.125, w * 0.875]) {
      ctx.fillText('MINS   BARO   MODE   RANGE', bx, 26);
      ctx.fillText('WXR  STA  WPT  ARPT  DATA', bx, h - 18);
    }
  }

  _renderHud(s, t) {
    const { ctx, w, h } = s;
    const { p, iasKt, altFt, hdg, pitch, roll } = t;
    ctx.clearRect(0, 0, w, h);

    const cx = w * 0.5;
    const cy = h * 0.5;
    const pxPerDeg = h / 32;
    const hudCol = '#3cff6c';

    ctx.save();
    ctx.strokeStyle = hudCol;
    ctx.fillStyle = hudCol;
    ctx.shadowColor = 'rgba(40, 255, 100, 0.65)';
    ctx.shadowBlur = 4;

    // Rotating horizon & pitch ladder inside central combiner region
    ctx.save();
    ctx.beginPath();
    ctx.rect(w * 0.22, h * 0.14, w * 0.56, h * 0.72);
    ctx.clip();

    ctx.translate(cx, cy);
    ctx.rotate((-roll * Math.PI) / 180);
    ctx.translate(0, clamp(pitch, -45, 45) * pxPerDeg);

    // Artificial Horizon Line with center gap
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(-w * 0.34, 0); ctx.lineTo(-42, 0);
    ctx.moveTo(42, 0); ctx.lineTo(w * 0.34, 0);
    ctx.stroke();

    // Pitch ladder bars
    ctx.font = 'bold 16px monospace';
    ctx.textBaseline = 'middle';
    for (let deg = -20; deg <= 20; deg += 5) {
      if (deg === 0) continue;
      const py = -deg * pxPerDeg;
      ctx.lineWidth = 2.0;
      ctx.setLineDash(deg < 0 ? [8, 6] : []);
      ctx.beginPath();
      ctx.moveTo(-92, py); ctx.lineTo(-42, py);
      ctx.moveTo(42, py); ctx.lineTo(92, py);
      ctx.stroke();
      ctx.setLineDash([]);
      const tick = deg > 0 ? 10 : -10;
      ctx.beginPath();
      ctx.moveTo(-92, py); ctx.lineTo(-92, py + tick);
      ctx.moveTo(92, py); ctx.lineTo(92, py + tick);
      ctx.stroke();
      if (deg % 10 === 0) {
        ctx.textAlign = 'right';
        ctx.fillText(String(Math.abs(deg)), -100, py);
        ctx.textAlign = 'left';
        ctx.fillText(String(Math.abs(deg)), 100, py);
      }
    }
    ctx.restore();

    // Flight Path Vector (FPV) circle + wings shifting with AoA & sideslip!
    const fpvX = cx + clamp((p.sideslipDeg || 0) * pxPerDeg * 0.7, -95, 95);
    const fpvY = cy + clamp((p.aoaDeg || 0) * pxPerDeg * 0.65, -80, 80);
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(fpvX, fpvY, 14, 0, Math.PI * 2);
    ctx.moveTo(fpvX - 38, fpvY); ctx.lineTo(fpvX - 14, fpvY);
    ctx.moveTo(fpvX + 14, fpvY); ctx.lineTo(fpvX + 38, fpvY);
    ctx.moveTo(fpvX, fpvY - 14); ctx.lineTo(fpvX, fpvY - 28);
    ctx.stroke();

    // Left Airspeed & Right Altitude digital HUD boxes
    ctx.font = 'bold 24px monospace';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 2;
    ctx.strokeRect(w * 0.08, cy - 22, 84, 44);
    ctx.textAlign = 'center';
    ctx.fillText(String(Math.round(iasKt)).padStart(3, '0'), w * 0.08 + 42, cy + 1);

    ctx.strokeRect(w * 0.92 - 96, cy - 22, 96, 44);
    ctx.fillText(String(Math.round(altFt / 10) * 10), w * 0.92 - 48, cy + 1);

    // Top Heading readout
    ctx.font = 'bold 20px monospace';
    ctx.fillText(`HDG ${String(Math.round(hdg) % 360).padStart(3, '0')}`, cx, h * 0.10);

    // HUD warning callout
    if (p.stall || p.terrainWarning) {
      ctx.fillStyle = '#ff4433';
      ctx.font = 'bold 28px monospace';
      ctx.fillText(p.terrainWarning ? 'PULL UP' : 'STALL', cx, h * 0.84);
    }

    ctx.restore();
  }

  dispose() {
    for (const s of Object.values(this.surfaces)) {
      s.texture.dispose();
    }
  }
}
