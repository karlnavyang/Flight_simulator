/**
 * Lightweight Canvas 2D HUD renderer for flight simulation.
 * Renders artificial horizon, airspeed/altitude tapes, heading compass,
 * flight path marker, aircraft state indicators, and stall/terrain alerts.
 */
export class FlightHUD {
  constructor(canvas, config = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.config = {
      primary: config.primary || '#4dff9e',
      secondary: config.secondary || '#8cf5ff',
      warning: config.warning || '#ffd166',
      danger: config.danger || '#ff4d6d',
      backing: config.backing || 'rgba(8, 16, 24, 0.32)',
      fontFamily: config.fontFamily || "Consolas, 'JetBrains Mono', monospace",
    };
  }

  resize(width = window.innerWidth, height = window.innerHeight, dpr = window.devicePixelRatio || 1) {
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.width = width;
    this.height = height;
  }

  render(state) {
    const ctx = this.ctx;
    const w = this.width || this.canvas.clientWidth || 1280;
    const h = this.height || this.canvas.clientHeight || 720;
    ctx.clearRect(0, 0, w, h);

    const {
      airspeedMs = 0,
      iasMs = null,
      mach = null,
      altitudeM = 0,
      aglM = 0,
      verticalSpeedMs = 0,
      headingDeg = 0,
      pitchDeg = 0,
      rollDeg = 0,
      aoaDeg = 0,
      sideslipDeg = 0,
      throttle = 0,
      gearDown = true,
      flaps = 0,
      brakes = false,
      autopilot = false,
      stall = false,
      overspeed = false,
      overspeedReason = '',
      overspeedLimitKt = 0,
      terrainWarning = false,
      aircraftName = 'B787',
      targetAirport = null,
      landingGuidance = null,
      fuelEnabled = true,
      fuelKg = 0,
      fuelCapacityKg = 1,
      fuelDumpActive = false,
      fuelLow = false,
      fuelExhausted = false,
    } = state;

    const cx = w / 2;
    const cy = h / 2;
    const displaySpdMs = iasMs != null ? iasMs : airspeedMs;
    const knots = displaySpdMs * 1.94384;
    const tasKt = airspeedMs * 1.94384;
    const altFt = altitudeM * 3.28084;
    const aglFt = aglM * 3.28084;
    const vsFpm = verticalSpeedMs * 196.85;

    ctx.save();
    ctx.strokeStyle = this.config.primary;
    ctx.fillStyle = this.config.primary;
    ctx.lineWidth = 1.6;
    ctx.font = `13px ${this.config.fontFamily}`;

    this._drawPitchLadder(ctx, cx, cy, pitchDeg, rollDeg, landingGuidance);
    this._drawBoresightAndFPM(ctx, cx, cy, aoaDeg, sideslipDeg, pitchDeg, rollDeg, landingGuidance);
    this._drawHeadingTape(ctx, cx, 44, headingDeg, landingGuidance);
    this._drawSpeedTape(ctx, Math.max(96, cx - 260), cy, knots, tasKt, mach, landingGuidance);
    this._drawAltitudeTape(ctx, Math.min(w - 96, cx + 260), cy, altFt, aglFt, vsFpm, landingGuidance);
    if (landingGuidance && landingGuidance.enabled) {
      this._drawIlsOverlay(ctx, cx, cy, landingGuidance);
    }
    this._drawStatusStrip(ctx, w, h, {
      aircraftName,
      throttle,
      gearDown,
      flaps,
      brakes,
      autopilot,
      targetAirport,
      fuelEnabled,
      fuelKg,
      fuelCapacityKg,
      fuelDumpActive,
    });
    this._drawWarnings(ctx, cx, cy, {
      stall,
      overspeed,
      overspeedReason,
      overspeedLimitKt,
      terrainWarning,
      fuelEnabled,
      fuelLow,
      fuelExhausted,
      fuelDumpActive,
    });

    ctx.restore();
  }

  _drawPitchLadder(ctx, cx, cy, pitchDeg, rollDeg, landingGuidance) {
    const pxPerDeg = 6.5;
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx - 170, cy - 165, 340, 330);
    ctx.clip();

    ctx.translate(cx, cy);
    ctx.rotate((-rollDeg * Math.PI) / 180);

    // Real Boeing 787 HUD -3.0° Glideslope Reference Dashed Line when ILS landing aid is active
    if (landingGuidance && landingGuidance.enabled && (landingGuidance.phaseId === 'final' || landingGuidance.phaseId === 'turn_final' || landingGuidance.phaseId === 'flare')) {
      const gsDeg = -(landingGuidance.profile?.glideAngleDeg || 3.0);
      const gsY = (pitchDeg - gsDeg) * pxPerDeg;
      if (Math.abs(gsY) < 185) {
        ctx.save();
        ctx.strokeStyle = 'rgba(140, 245, 255, 0.85)';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.moveTo(-115, gsY);
        ctx.lineTo(-22, gsY);
        ctx.moveTo(22, gsY);
        ctx.lineTo(115, gsY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(140, 245, 255, 0.9)';
        ctx.font = `10px ${this.config.fontFamily}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${gsDeg.toFixed(1)}°`, 120, gsY);
        ctx.restore();
      }
    }

    for (let deg = -45; deg <= 45; deg += 5) {
      if (deg === 0) {
        ctx.beginPath();
        ctx.moveTo(-140, pitchDeg * pxPerDeg);
        ctx.lineTo(-32, pitchDeg * pxPerDeg);
        ctx.moveTo(32, pitchDeg * pxPerDeg);
        ctx.lineTo(140, pitchDeg * pxPerDeg);
        ctx.stroke();
        continue;
      }
      const y = (pitchDeg - deg) * pxPerDeg;
      if (Math.abs(y) > 190) continue;
      const halfW = deg % 10 === 0 ? 58 : 34;

      ctx.save();
      if (deg < 0) ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(-halfW, y);
      ctx.lineTo(-18, y);
      ctx.lineTo(-18, y + (deg > 0 ? 6 : -6));
      ctx.moveTo(halfW, y);
      ctx.lineTo(18, y);
      ctx.lineTo(18, y + (deg > 0 ? 6 : -6));
      ctx.stroke();
      ctx.restore();

      if (deg % 10 === 0) {
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(deg), -halfW - 6, y);
        ctx.textAlign = 'left';
        ctx.fillText(String(deg), halfW + 6, y);
      }
    }
    ctx.restore();

    // Roll arc
    ctx.save();
    ctx.translate(cx, cy);
    const r = 148;
    ctx.beginPath();
    ctx.arc(0, 0, r, (-135 * Math.PI) / 180, (-45 * Math.PI) / 180);
    ctx.stroke();
    for (const a of [-45, -30, -15, 0, 15, 30, 45]) {
      const rad = ((a - 90) * Math.PI) / 180;
      const r2 = a === 0 ? r + 10 : r + 6;
      ctx.beginPath();
      ctx.moveTo(Math.cos(rad) * r, Math.sin(rad) * r);
      ctx.lineTo(Math.cos(rad) * r2, Math.sin(rad) * r2);
      ctx.stroke();
    }
    const pr = ((-rollDeg - 90) * Math.PI) / 180;
    ctx.beginPath();
    ctx.moveTo(Math.cos(pr) * (r - 2), Math.sin(pr) * (r - 2));
    ctx.lineTo(Math.cos(pr - 0.04) * (r - 11), Math.sin(pr - 0.04) * (r - 11));
    ctx.lineTo(Math.cos(pr + 0.04) * (r - 11), Math.sin(pr + 0.04) * (r - 11));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  _drawBoresightAndFPM(ctx, cx, cy, aoaDeg, sideslipDeg, pitchDeg, rollDeg, landingGuidance) {
    // Nose waterline cross
    ctx.beginPath();
    ctx.moveTo(cx - 14, cy);
    ctx.lineTo(cx - 4, cy);
    ctx.moveTo(cx + 4, cy);
    ctx.lineTo(cx + 14, cy);
    ctx.moveTo(cx, cy - 8);
    ctx.lineTo(cx, cy + 8);
    ctx.stroke();

    // Flight Director (FD) command crossbars on HUD
    if (landingGuidance && landingGuidance.enabled && landingGuidance.fdActive) {
      const pxPerDeg = 6.5;
      const fdPitchOffY = Math.max(-90, Math.min(90, (pitchDeg - landingGuidance.fdTargetPitchDeg) * pxPerDeg));
      const fdRollOffX = Math.max(-90, Math.min(90, (landingGuidance.fdTargetRollDeg - rollDeg) * 2.8));
      ctx.save();
      ctx.strokeStyle = '#f0abfc';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      // Horizontal pitch command bar
      ctx.moveTo(cx - 44, cy + fdPitchOffY);
      ctx.lineTo(cx + 44, cy + fdPitchOffY);
      // Vertical roll/bank command bar
      ctx.moveTo(cx + fdRollOffX, cy - 44);
      ctx.lineTo(cx + fdRollOffX, cy + 44);
      ctx.stroke();
      ctx.restore();
    }

    // Flight path vector shifted vertically by AoA and laterally by aerodynamic sideslip β
    const fpmX = cx + Math.max(-18, Math.min(18, sideslipDeg)) * 6.5;
    const fpmY = cy + aoaDeg * 6.5;
    ctx.beginPath();
    ctx.arc(fpmX, fpmY, 7, 0, Math.PI * 2);
    ctx.moveTo(fpmX - 17, fpmY);
    ctx.lineTo(fpmX - 7, fpmY);
    ctx.moveTo(fpmX + 7, fpmY);
    ctx.lineTo(fpmX + 17, fpmY);
    ctx.moveTo(fpmX, fpmY - 7);
    ctx.lineTo(fpmX, fpmY - 14);
    ctx.stroke();
  }

  _drawIlsOverlay(ctx, cx, cy, g) {
    ctx.save();

    // 1. ILS Localizer (LOC) horizontal scale below pitch ladder
    const locY = cy + 174;
    const halfSpan = 88;
    ctx.fillStyle = this.config.backing;
    ctx.fillRect(cx - halfSpan - 16, locY - 11, (halfSpan + 16) * 2, 22);

    ctx.strokeStyle = 'rgba(140, 245, 255, 0.7)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(cx, locY - 8);
    ctx.lineTo(cx, locY + 8);
    ctx.stroke();

    for (const frac of [-0.8, -0.4, 0.4, 0.8]) {
      ctx.beginPath();
      ctx.arc(cx + frac * halfSpan, locY, 2.5, 0, Math.PI * 2);
      ctx.stroke();
    }

    const locX = cx + g.locDeflection * halfSpan;
    ctx.fillStyle = g.locCaptured ? '#4ade80' : '#f0abfc';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(locX, locY - 6);
    ctx.lineTo(locX + 6, locY);
    ctx.lineTo(locX, locY + 6);
    ctx.lineTo(locX - 6, locY);
    ctx.closePath();
    if (Math.abs(g.locDeflection) < 0.98) ctx.fill();
    ctx.stroke();

    ctx.font = `10px ${this.config.fontFamily}`;
    ctx.fillStyle = this.config.secondary;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(
      `ILS ${g.runway.icao} RWY${g.runway.ident} · ${g.locMode} / ${g.gsMode} · ${g.phase.label}`,
      cx,
      locY + 13,
    );

    // 2. ILS Glideslope (G/S) vertical scale right of pitch ladder
    const gsX = cx + 186;
    const gsHalf = 88;
    ctx.fillStyle = this.config.backing;
    ctx.fillRect(gsX - 11, cy - gsHalf - 12, 22, (gsHalf + 12) * 2);

    ctx.strokeStyle = 'rgba(140, 245, 255, 0.7)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(gsX - 8, cy);
    ctx.lineTo(gsX + 8, cy);
    ctx.stroke();

    for (const frac of [-0.8, -0.4, 0.4, 0.8]) {
      ctx.beginPath();
      ctx.arc(gsX, cy + frac * gsHalf, 2.5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // gsDeflection: +1 = beam above (fly up -> diamond UP), -1 = beam below (fly down -> diamond DOWN)
    const gsY = cy - g.gsDeflection * gsHalf;
    ctx.fillStyle = g.gsCaptured ? '#4ade80' : '#f0abfc';
    ctx.strokeStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(gsX, gsY - 6);
    ctx.lineTo(gsX + 6, gsY);
    ctx.lineTo(gsX, gsY + 6);
    ctx.lineTo(gsX - 6, gsY);
    ctx.closePath();
    if (Math.abs(g.gsDeflection) < 0.98) ctx.fill();
    ctx.stroke();

    ctx.fillStyle = this.config.secondary;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('G/S', gsX, cy - gsHalf - 15);

    ctx.restore();
  }

  _drawHeadingTape(ctx, cx, y, headingDeg, landingGuidance) {
    const hdg = ((headingDeg % 360) + 360) % 360;
    const width = 300;
    const pxPerDeg = 3.2;

    ctx.save();
    ctx.fillStyle = this.config.backing;
    ctx.fillRect(cx - width / 2, y - 22, width, 34);

    ctx.beginPath();
    ctx.rect(cx - width / 2, y - 24, width, 38);
    ctx.clip();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const start = Math.floor(hdg / 5) * 5 - 50;
    const end = start + 100;
    for (let d = start; d <= end; d += 5) {
      const x = cx + (d - hdg) * pxPerDeg;
      const norm = ((d % 360) + 360) % 360;
      const major = norm % 10 === 0;
      ctx.beginPath();
      ctx.moveTo(x, y + 10);
      ctx.lineTo(x, y + (major ? 2 : 6));
      ctx.stroke();
      if (major) {
        const label =
          norm === 0 ? 'N' : norm === 90 ? 'E' : norm === 180 ? 'S' : norm === 270 ? 'W' : String(norm).padStart(3, '0');
        ctx.fillStyle = this.config.primary;
        ctx.fillText(label, x, y);
      }
    }

    // Target approach heading bug on compass tape (magenta notch)
    if (landingGuidance && landingGuidance.enabled) {
      let diff = ((landingGuidance.targetHeadingDeg - hdg + 540) % 360) - 180;
      const bx = cx + diff * pxPerDeg;
      if (Math.abs(bx - cx) <= width / 2) {
        ctx.fillStyle = '#f0abfc';
        ctx.beginPath();
        ctx.moveTo(bx, y + 12);
        ctx.lineTo(bx - 5, y + 4);
        ctx.lineTo(bx + 5, y + 4);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();

    // Readout box
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.fillRect(cx - 28, y + 14, 56, 22);
    ctx.strokeRect(cx - 28, y + 14, 56, 22);
    ctx.fillStyle = this.config.primary;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${String(Math.round(hdg) % 360).padStart(3, '0')}°`, cx, y + 25);
  }

  _drawSpeedTape(ctx, x, cy, knots, tasKt, mach, landingGuidance) {
    const h = 230;
    const pxPerKt = 2.2;
    ctx.save();
    ctx.fillStyle = this.config.backing;
    ctx.fillRect(x - 64, cy - h / 2, 64, h);
    ctx.beginPath();
    ctx.rect(x - 64, cy - h / 2, 64, h);
    ctx.clip();

    const base = Math.floor(knots / 10) * 10;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let v = base - 60; v <= base + 60; v += 10) {
      if (v < 0) continue;
      const y = cy - (v - knots) * pxPerKt;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - (v % 20 === 0 ? 10 : 6), y);
      ctx.stroke();
      if (v % 20 === 0) {
        ctx.fillStyle = this.config.primary;
        ctx.fillText(String(v), x - 14, y);
      }
    }

    // Target approach IAS bug on speed tape (magenta pointer)
    if (landingGuidance && landingGuidance.enabled && landingGuidance.targetIasKt > 0) {
      const by = cy - (landingGuidance.targetIasKt - knots) * pxPerKt;
      if (Math.abs(by - cy) <= h / 2) {
        ctx.fillStyle = '#f0abfc';
        ctx.beginPath();
        ctx.moveTo(x, by);
        ctx.lineTo(x - 9, by - 5);
        ctx.lineTo(x - 9, by + 5);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();

    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.fillRect(x - 74, cy - 14, 70, 28);
    ctx.strokeRect(x - 74, cy - 14, 70, 28);
    ctx.fillStyle = this.config.primary;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${Math.round(knots)} KT`, x - 10, cy);
    ctx.font = `11px ${this.config.fontFamily}`;
    ctx.fillStyle = this.config.secondary;
    const machTxt = mach != null ? ` · M${mach.toFixed(2)}` : '';
    ctx.fillText(`TAS ${Math.round(tasKt)}kt${machTxt}`, x - 6, cy + h / 2 + 14);
  }

  _drawAltitudeTape(ctx, x, cy, altFt, aglFt, vsFpm, landingGuidance) {
    const h = 230;
    const pxPerFt = 0.22;
    ctx.save();
    ctx.fillStyle = this.config.backing;
    ctx.fillRect(x, cy - h / 2, 74, h);
    ctx.beginPath();
    ctx.rect(x, cy - h / 2, 74, h);
    ctx.clip();

    const base = Math.floor(altFt / 100) * 100;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let a = base - 600; a <= base + 600; a += 100) {
      const y = cy - (a - altFt) * pxPerFt;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (a % 200 === 0 ? 10 : 6), y);
      ctx.stroke();
      if (a % 200 === 0) {
        ctx.fillStyle = this.config.primary;
        ctx.fillText(String(a), x + 14, y);
      }
    }

    // Target altitude bug on altitude tape
    if (landingGuidance && landingGuidance.enabled) {
      const tgtFt = landingGuidance.targetAltM * 3.28084;
      const by = cy - (tgtFt - altFt) * pxPerFt;
      if (Math.abs(by - cy) <= h / 2) {
        ctx.fillStyle = '#f0abfc';
        ctx.beginPath();
        ctx.moveTo(x, by);
        ctx.lineTo(x + 9, by - 5);
        ctx.lineTo(x + 9, by + 5);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();

    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.fillRect(x + 4, cy - 14, 78, 28);
    ctx.strokeRect(x + 4, cy - 14, 78, 28);
    ctx.fillStyle = this.config.primary;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${Math.round(altFt)} FT`, x + 10, cy);

    ctx.font = `11px ${this.config.fontFamily}`;
    ctx.fillStyle = this.config.secondary;
    ctx.fillText(`AGL ${Math.max(0, Math.round(aglFt))} ft`, x + 4, cy + h / 2 + 14);
    ctx.fillText(`V/S ${vsFpm >= 0 ? '+' : ''}${Math.round(vsFpm)} fpm`, x + 4, cy + h / 2 + 30);
  }

  _drawStatusStrip(ctx, w, h, { aircraftName, throttle, gearDown, flaps, brakes, autopilot, targetAirport, fuelEnabled, fuelKg, fuelCapacityKg, fuelDumpActive }) {
    const y = h - 36;
    ctx.fillStyle = this.config.backing;
    ctx.fillRect(16, y - 16, 560, 32);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `13px ${this.config.fontFamily}`;
    ctx.fillStyle = this.config.primary;
    const thrPct = Math.round(throttle * 100);
    const fuelPct = fuelCapacityKg > 0 ? Math.max(0, Math.min(100, Math.round((fuelKg / fuelCapacityKg) * 100))) : 0;
    const items = [
      `ACFT:${aircraftName}`,
      `THR:${thrPct}%`,
      `FUEL:${fuelEnabled ? `${fuelPct}%` : 'INF'}`,
      `GEAR:${gearDown ? 'DN' : 'UP'}`,
      `FLAPS:${Math.round(flaps * 100)}%`,
      brakes ? 'BRK' : '',
      autopilot ? 'AP' : '',
      fuelEnabled && fuelDumpActive ? 'DUMP' : '',
    ].filter(Boolean);
    ctx.fillText(items.join('  |  '), 26, y);

    if (targetAirport) {
      ctx.textAlign = 'right';
      ctx.fillStyle = this.config.secondary;
      ctx.fillText(
        `DEST ${targetAirport.icao}  DIST ${targetAirport.distKm.toFixed(1)} km  BRG ${String(Math.round(targetAirport.bearingDeg)).padStart(3, '0')}°`,
        w - 22,
        y,
      );
    }
  }

  _drawWarnings(ctx, cx, cy, { stall, overspeed, overspeedReason, overspeedLimitKt, terrainWarning, fuelEnabled, fuelLow, fuelExhausted, fuelDumpActive }) {
    const msgs = [];
    if (stall) msgs.push({ text: 'STALL', color: this.config.danger });
    if (terrainWarning) msgs.push({ text: 'TERRAIN — PULL UP', color: this.config.danger });
    if (fuelEnabled && fuelExhausted) msgs.push({ text: 'FUEL EXHAUSTED', color: this.config.danger });
    else if (fuelEnabled && fuelLow) msgs.push({ text: 'LOW FUEL', color: this.config.warning });
    if (fuelEnabled && fuelDumpActive) msgs.push({ text: 'FUEL JETTISON', color: this.config.warning });
    if (overspeed) {
      const limStr = overspeedLimitKt ? ` ${overspeedLimitKt} KT` : '';
      const label =
        overspeedReason === 'VFE'
          ? `FLAP OVERSPEED (${limStr.trim()})`
          : overspeedReason === 'VLE'
            ? `GEAR OVERSPEED (${limStr.trim()})`
            : overspeedReason === 'MMO'
              ? `MMO OVERSPEED (${limStr.trim()})`
              : `OVERSPEED${limStr ? ` (${limStr.trim()})` : ''}`;
      msgs.push({ text: label, color: this.config.warning });
    }

    msgs.forEach((m, idx) => {
      const y = cy - 110 - idx * 32;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
      ctx.fillRect(cx - 132, y - 13, 264, 26);
      ctx.strokeStyle = m.color;
      ctx.strokeRect(cx - 132, y - 13, 264, 26);
      ctx.fillStyle = m.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `bold 14px ${this.config.fontFamily}`;
      ctx.fillText(m.text, cx, y);
    });
  }
}
