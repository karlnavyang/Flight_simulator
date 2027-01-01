import { computeISA, FLAP_DETENTS_DEG } from '../aircraft/FlightPhysics.js';
import {
  DEG2RAD,
  RAD2DEG,
  FT_TO_M,
  M_TO_FT,
  MS_TO_KT,
  KT_TO_MS,
  clamp,
  normalizeHeadingDeg,
  shortestAngleDiffDeg,
  dirXZToHeading,
} from '../world/geo.js';

const PAPI_THRESHOLDS_DEG = [2.5, 2.83, 3.17, 3.5];

export const PHASE_META = {
  entry: { id: 'entry', index: 0, label: '切入五边', short: '入场' },
  downwind: { id: 'downwind', index: 1, label: '三边平行', short: '三边' },
  turn_base: { id: 'turn_base', index: 2, label: '三转四', short: '转四' },
  base: { id: 'base', index: 3, label: '四边切入', short: '四边' },
  turn_final: { id: 'turn_final', index: 4, label: '四转五', short: '转五' },
  final: { id: 'final', index: 5, label: '五边下滑', short: '五边' },
  flare: { id: 'flare', index: 6, label: '拉平接地', short: '拉平' },
  rollout: { id: 'rollout', index: 7, label: '跑道滑跑', short: '滑跑' },
};

/**
 * Computes real-time Instrument Landing System (ILS LOC/GS), Flight Director (FD) crossbars,
 * PAPI indication, 5-leg Traffic Pattern geometry (Downwind -> Base -> Final),
 * exact turn-rate / bank / turn-radius lead points, and aircraft-specific configuration
 * recommendations (IAS, V/S, Flaps, Gear, Trim Pitch, Reference Throttle).
 */
export class LandingGuidanceEngine {
  constructor() {
    this.enabled = false;     // ILS instruments (PFD/ND/HUD) & guidance default OFF
    this.show3DPath = false;  // 3D HITS sky corridor & gates default OFF
    this.panelOpen = false;   // Top-right panel starts collapsed to keep main UI clean!
    this.patternSide = 1;     // +1 = Right Pattern (右五边), -1 = Left Pattern (左五边)
    this.runwayEnd = 'le';    // 'le' or 'he'
    this.manualEndOverride = false;
    this.manualSideOverride = false;
    this.approachType = 'final_ils';
    this._lastRunwayKey = '';
  }

  togglePanel() {
    this.panelOpen = !this.panelOpen;
    return this.panelOpen;
  }

  toggleEnabled() {
    this.enabled = !this.enabled;
    return this.enabled;
  }

  toggle3DPath() {
    this.show3DPath = !this.show3DPath;
    return this.show3DPath;
  }

  togglePatternSide() {
    this.patternSide = this.patternSide === 1 ? -1 : 1;
    this.manualSideOverride = true;
    return this.patternSide;
  }

  toggleRunwayEnd() {
    this.runwayEnd = this.runwayEnd === 'le' ? 'he' : 'le';
    this.manualEndOverride = true;
    return this.runwayEnd;
  }

  resetForScenario(scenario, approachType = 'final_ils', preferredEnd = 'le') {
    const baseEnd = preferredEnd === 'he' ? 'he' : 'le';
    this.manualEndOverride = false;
    this.manualSideOverride = false;
    this.runwayEnd = baseEnd;
    this.patternSide = 1; // Right Pattern by default
    this.approachType = approachType || 'final_ils';
    this._lastRunwayKey = '';

    // Circling to opposite runway end (强侧风/盘旋换端进近): lock guidance onto opposite end + Left Pattern!
    if ((scenario === 'approach' || scenario === 'mission') && this.approachType === 'crosswind_circling') {
      this.runwayEnd = baseEnd === 'he' ? 'le' : 'he';
      this.manualEndOverride = true;
      this.patternSide = -1;
      this.manualSideOverride = true;
    }
  }

  /** Applies the 5-mode professional approach selection from a Flight Mission Plan. */
  applyMissionApproachType(approachType = 'final_ils', preferredEnd = 'le') {
    const baseEnd = preferredEnd === 'he' ? 'he' : 'le';
    this.approachType = approachType || 'final_ils';
    this._lastRunwayKey = '';
    if (this.approachType === 'crosswind_circling') {
      this.runwayEnd = baseEnd === 'he' ? 'le' : 'he';
      this.manualEndOverride = true;
      this.patternSide = -1;
      this.manualSideOverride = true;
    } else {
      this.manualEndOverride = false;
      this.manualSideOverride = false;
      this.runwayEnd = baseEnd;
      this.patternSide = 1;
    }
  }

  /**
   * Builds normalized landing runway geometry for either the LE or HE end.
   * Matches AirportBuilder's PAPI touchdown offset: papiDist = min(300, lengthM * 0.2).
   */
  resolveTargetRunway({
    activeAirport,
    activeRunwaysLocal,
    activeBaseElevM,
    runwayIndex = 0,
    runwayEnd = 'le',
    flightPlanLocal = null,
    destRunwaysLocal = [],
    destAirport = null,
    destBaseElevM = null,
    destRunwayIndex = 0,
    destRunwayEnd = 'le',
    stopoverAirportsLocal = [],
    playerPos = null,
  }) {
    let airport = activeAirport;
    let rwyList = activeRunwaysLocal;
    let elevM = activeBaseElevM ?? 35;
    let idx = clamp(runwayIndex || 0, 0, Math.max(0, (rwyList?.length || 1) - 1));
    let defaultEnd = runwayEnd === 'he' ? 'he' : 'le';

    // If active leg is an uncompleted intermediate refueling stop, steer guidance onto that stopover airport first
    const activeLeg = flightPlanLocal?.legs?.[flightPlanLocal.activeLegIndex || 0];
    let switchedToStopover = false;
    if (activeLeg?.isRefuelStop && !activeLeg.refuelCompleted && stopoverAirportsLocal?.length > 0 && playerPos) {
      const match = stopoverAirportsLocal.find(
        (s) => s.icao === activeLeg.icao || s.airport?.icao === activeLeg.icao,
      );
      if (match?.runwaysLocal?.length > 0) {
        const stopRwy = match.runwaysLocal[0];
        const depRwy = activeRunwaysLocal?.[idx];
        const distStop = Math.hypot(stopRwy.centerX - playerPos.x, stopRwy.centerZ - playerPos.z);
        const distDep = depRwy
          ? Math.hypot(depRwy.centerX - playerPos.x, depRwy.centerZ - playerPos.z)
          : Infinity;
        if (distStop < 65000 || distStop < distDep) {
          airport = match.airport;
          rwyList = match.runwaysLocal;
          elevM = match.elevM ?? activeBaseElevM ?? 35;
          idx = 0;
          defaultEnd = 'le';
          switchedToStopover = true;
        }
      }
    }

    // If transfer mission is active and destination runway is built, switch automatically once closer to destination
    if (
      !switchedToStopover &&
      flightPlanLocal?.mode === 'transfer' &&
      destAirport &&
      destRunwaysLocal &&
      destRunwaysLocal.length > 0 &&
      playerPos
    ) {
      const plannedDestIdx = clamp(
        flightPlanLocal.destRunwayIndex ?? destRunwayIndex ?? 0,
        0,
        destRunwaysLocal.length - 1,
      );
      const destRwy = destRunwaysLocal[plannedDestIdx] || destRunwaysLocal[0];
      const depRwy = activeRunwaysLocal?.[idx];
      const distDest = Math.hypot(destRwy.centerX - playerPos.x, destRwy.centerZ - playerPos.z);
      const distDep = depRwy
        ? Math.hypot(depRwy.centerX - playerPos.x, depRwy.centerZ - playerPos.z)
        : Infinity;
      if (distDest < 65000 || distDest < distDep) {
        airport = destAirport;
        rwyList = destRunwaysLocal;
        elevM = destBaseElevM ?? activeBaseElevM ?? 35;
        idx = plannedDestIdx;
        defaultEnd = (flightPlanLocal.destRunwayEnd ?? destRunwayEnd) === 'he' ? 'he' : 'le';
      }
    }

    if (!rwyList || rwyList.length === 0) return null;
    const raw = rwyList[idx] || rwyList[0];
    const effectiveDefaultEnd =
      this.approachType === 'crosswind_circling'
        ? (defaultEnd === 'he' ? 'le' : 'he')
        : defaultEnd;
    const rwyKey = `${airport?.icao || 'APT'}_${raw.id}_${idx}_${effectiveDefaultEnd}`;
    if (rwyKey !== this._lastRunwayKey) {
      this._lastRunwayKey = rwyKey;
      if (!this.manualEndOverride) this.runwayEnd = effectiveDefaultEnd;
    }

    const useHe = this.runwayEnd === 'he';
    const headingDeg = useHe ? raw.reverseHeadingDeg : raw.headingDeg;
    const reverseHeadingDeg = useHe ? raw.headingDeg : raw.reverseHeadingDeg;
    const dir = useHe ? { x: -raw.dir.x, z: -raw.dir.z } : { x: raw.dir.x, z: raw.dir.z };
    const right = { x: -dir.z, z: dir.x };

    const threshX = useHe ? raw.heX : raw.leX;
    const threshZ = useHe ? raw.heZ : raw.leZ;
    const endX = useHe ? raw.leX : raw.heX;
    const endZ = useHe ? raw.leZ : raw.heZ;
    const ident = useHe ? raw.heIdent : raw.leIdent;
    const oppositeIdent = useHe ? raw.leIdent : raw.heIdent;

    const tdOffsetM = Math.min(300, raw.lengthM * 0.2);
    const tdX = threshX + dir.x * tdOffsetM;
    const tdZ = threshZ + dir.z * tdOffsetM;

    return {
      key: `${rwyKey}_${this.runwayEnd}`,
      icao: airport?.icao || 'ZBAA',
      airportName: airport?.cnName || airport?.name || '',
      ident,
      oppositeIdent,
      headingDeg,
      reverseHeadingDeg,
      dir,
      right,
      threshX,
      threshZ,
      tdX,
      tdZ,
      tdOffsetM,
      endX,
      endZ,
      centerX: raw.centerX,
      centerZ: raw.centerZ,
      lengthM: raw.lengthM,
      widthM: raw.widthM,
      elevM: elevM + 0.35,
    };
  }

  /**
   * Computes aircraft-specific speeds, pattern dimensions, glide slope angle, and flap/gear schedule.
   */
  getAircraftProfile(spec) {
    const p = spec?.physics || {};
    const isVtol = Boolean(p.vtol);
    const isDrone = spec?.id === 'drone';

    if (isDrone) {
      return {
        isVtol: true,
        isDrone: true,
        glideAngleDeg: 7.0,
        downwindOffsetM: 480,
        finalDistM: 850,
        downwindAltAglM: 120,
        baseAltAglM: 105,
        recommendedBankDeg: 20,
        stages: {
          downwind: { iasKt: 30, flapDeg: 0, flapIndex: 0, gearDown: true, note: '三边平飞减速' },
          base: { iasKt: 22, flapDeg: 0, flapIndex: 0, gearDown: true, note: '四边对中降高' },
          finalFar: { iasKt: 16, flapDeg: 0, flapIndex: 0, gearDown: true, note: '五边稳定下滑' },
          finalShort: { iasKt: 10, flapDeg: 0, flapIndex: 0, gearDown: true, note: '减速准备悬停' },
          flare: { iasKt: 4, flapDeg: 0, flapIndex: 0, gearDown: true, note: '垂直缓降接地' },
        },
      };
    }

    if (isVtol) {
      return {
        isVtol: true,
        isDrone: false,
        glideAngleDeg: 5.0,
        downwindOffsetM: 1400,
        finalDistM: 2500,
        downwindAltAglM: 320,
        baseAltAglM: 250,
        recommendedBankDeg: 22,
        stages: {
          downwind: { iasKt: 75, flapDeg: 0, flapIndex: 0, gearDown: true, note: '三边保持平行' },
          base: { iasKt: 55, flapDeg: 0, flapIndex: 0, gearDown: true, note: '四边减速降高' },
          finalFar: { iasKt: 42, flapDeg: 0, flapIndex: 0, gearDown: true, note: '五边 5° 下滑' },
          finalShort: { iasKt: 28, flapDeg: 0, flapIndex: 0, gearDown: true, note: '末段缓速进近' },
          flare: { iasKt: 10, flapDeg: 0, flapIndex: 0, gearDown: true, note: '过渡悬停接地' },
        },
      };
    }

    // Commercial jet airliner (B787 / B737 / A320 / A350 / A380)
    const vRefKt = Math.round((p.landingSpeedMs || 70) * MS_TO_KT);
    const vfe = p.vfeKt || [340, 240, 210, 185, 170];
    const downwindKt = Math.min(vRefKt + 36, (vfe[1] || 235) - 18);
    const baseKt = Math.min(vRefKt + 22, (vfe[2] || 210) - 18);
    const finalFarKt = Math.min(vRefKt + 10, (vfe[3] || 185) - 12);
    const finalShortKt = Math.min(vRefKt + 4, (vfe[4] || 170) - 8);
    const flareKt = Math.max(vRefKt - 6, Math.round((p.stallSpeedMs || 62) * 0.78 * MS_TO_KT) + 8);

    // Dimensions chosen so 25° bank turns at downwind/base speeds leave a crisp ~1.5km straight Base leg
    // and roll out cleanly onto an 8.0 km 3.0° ILS final approach!
    const isHeavy = (p.massKg || 70000) > 150000;
    const downwindOffsetM = isHeavy ? 4600 : 4200;
    const finalDistM = isHeavy ? 8200 : 7500; // Base centerline distance behind threshold
    const downwindAltAglM = 520; // ~1,700 ft AGL (level downwind platform altitude; descend on Base to 3° G/S!)

    return {
      isVtol: false,
      isDrone: false,
      glideAngleDeg: 3.0,
      vRefKt,
      downwindOffsetM,
      finalDistM,
      downwindAltAglM,
      baseAltAglM: 430,
      recommendedBankDeg: 25,
      stages: {
        downwind: { iasKt: downwindKt, flapDeg: 10, flapIndex: 1, gearDown: false, note: '襟翼10° · 平行跑道' },
        base: { iasKt: baseKt, flapDeg: 20, flapIndex: 2, gearDown: true, note: '襟翼20° · 放起落架' },
        finalFar: { iasKt: finalFarKt, flapDeg: 30, flapIndex: 3, gearDown: true, note: '襟翼30° · 截获下滑道' },
        finalShort: { iasKt: finalShortKt, flapDeg: 40, flapIndex: 4, gearDown: true, note: '满襟翼40° · 稳定进近' },
        flare: { iasKt: flareKt, flapDeg: 40, flapIndex: 4, gearDown: true, note: '收光油门 · 轻拉平接地' },
      },
    };
  }

  /**
   * Computes turn radius (m) and turn rate (deg/s) for a coordinated level turn matching FlightPhysics.
   * omega = g * tan(bank) / V, R = V^2 / (g * tan(bank))
   */
  computeTurnKinematics(speedMs, bankDeg) {
    const v = Math.max(speedMs, 15);
    const tanBank = Math.max(Math.tan(clamp(Math.abs(bankDeg), 5, 45) * DEG2RAD), 0.08);
    const omegaRad = (9.81 * tanBank) / v;
    const turnRateDegS = omegaRad * RAD2DEG;
    const turnRadiusM = (v * v) / (9.81 * tanBank);
    // Account for ~2.5s roll-in transient lead distance (half roll-in time * V)
    const leadExtraM = v * 1.35;
    return {
      turnRateDegS,
      turnRadiusM,
      leadDistM: turnRadiusM + leadExtraM,
      time90Sec: 90 / Math.max(turnRateDegS, 0.5),
    };
  }

  /**
   * Uses FlightPhysics's exact aerodynamic equations to predict trim pitch angle and equilibrium
   * throttle % for a given target IAS, flight path angle (FPA), flap angle, and gear state.
   */
  computeAeroTrimRecommendation(spec, physics, { targetIasKt, targetFpaDeg, targetFlapDeg, targetGearDown, altM }) {
    const p = spec?.physics;
    if (!p || p.vtol) {
      return {
        pitchDeg: targetFpaDeg < -1 ? -3.0 : -1.5,
        throttlePct: 54,
      };
    }

    const isa = computeISA(altM);
    const tasMs = Math.max((targetIasKt * KT_TO_MS) / Math.max(isa.sqrtSigma, 0.35), 35);
    const q = 0.5 * isa.rho * tasMs * tasMs;
    const flapFrac = clamp(targetFlapDeg / 40, 0, 1);
    const clBoost = flapFrac > 0 ? 0.85 * Math.pow(flapFrac, 0.62) : 0;
    const cdBoost = flapFrac > 0 ? 0.055 * Math.pow(flapFrac, 1.35) : 0;

    const clReq = clamp((p.massKg * 9.81) / Math.max(q * p.wingAreaM2, 1), 0.05, 2.1);
    const aoaDeg = clamp(((clReq - p.cl0 - clBoost) / p.clAlpha) * RAD2DEG, -4, 13.5);
    const pitchDeg = clamp(targetFpaDeg + aoaDeg, -8, 12);

    const cd =
      p.cd0 +
      cdBoost +
      (targetGearDown ? 0.022 : 0) +
      p.inducedDragK * clReq * clReq;
    const dragN = q * p.wingAreaM2 * cd;
    const gravityAlongPathN = p.massKg * 9.81 * Math.sin(targetFpaDeg * DEG2RAD);
    const cosAoa = Math.max(Math.cos(aoaDeg * DEG2RAD), 0.78);
    const reqThrustN = Math.max(0, (dragN + gravityAlongPathN) / cosAoa);

    const { altThrustFactor, machThrustFactor } = physics.getThrustFactors(altM, tasMs);
    const deadEngines =
      (physics.emergency?.engine1Failed || physics.damage?.engineFireL ? 1 : 0) +
      (physics.damage?.engineFireR ? 1 : 0);
    const engineMult = deadEngines >= 2 ? 0.01 : deadEngines === 1 ? 0.52 : 1.0;
    const maxAvailN = p.maxThrustN * altThrustFactor * machThrustFactor * engineMult;
    const throttlePct = Math.round(clamp((reqThrustN / Math.max(maxAvailN, 1)) * 100, 0, 100));

    return {
      pitchDeg: Number(pitchDeg.toFixed(1)),
      throttlePct,
    };
  }

  /**
   * Builds the geometric 5-leg pattern skeleton in local XZ+Y coordinates for both 3D rendering and ND radar.
   */
  buildPatternGeometry(rwy, profile, side) {
    const offset = profile.downwindOffsetM;
    const baseDistBehindThresh = profile.finalDistM;
    const glideTan = Math.tan(profile.glideAngleDeg * DEG2RAD);

    // Nominal turn radii at recommended downwind & base speeds
    const dwKin = this.computeTurnKinematics(profile.stages.downwind.iasKt * KT_TO_MS, profile.recommendedBankDeg);
    const baseKin = this.computeTurnKinematics(profile.stages.base.iasKt * KT_TO_MS, profile.recommendedBankDeg);
    const rTurnBase = Math.min(dwKin.turnRadiusM, offset * 0.44);
    const rTurnFinal = Math.min(baseKin.turnRadiusM, offset * 0.42);

    // Helper: local runway coordinates (s = distance behind threshold along -dir; lat = signed along +right * side)
    const toWorld = (sBehindThresh, latOnPatternSide, aglM) => ({
      x: rwy.threshX - rwy.dir.x * sBehindThresh + rwy.right.x * (latOnPatternSide * side),
      y: rwy.elevM + aglM,
      z: rwy.threshZ - rwy.dir.z * sBehindThresh + rwy.right.z * (latOnPatternSide * side),
    });

    // Final intercept point (end of Turn-4->5 arc on extended runway centerline)
    const finalRolloutBehindThresh = Math.max(1200, baseDistBehindThresh - rTurnFinal);
    const finalRolloutAltAgl = (finalRolloutBehindThresh + rwy.tdOffsetM) * glideTan;

    // Downwind start (abeam departure end + margin), abeam threshold, turn-to-base entry
    // Airline SOP: hold constant LEVEL platform altitude on Downwind, begin gentle descent upon turning Base!
    const dwStartS = -Math.max(rwy.lengthM, 2400);
    const turnBaseStartS = Math.max(1200, baseDistBehindThresh - rTurnBase);
    const dwAltAgl = Math.max(profile.downwindAltAglM, finalRolloutAltAgl + 140);
    const turnBaseEntryAltAgl = dwAltAgl;
    const baseMidAltAgl = (turnBaseEntryAltAgl + finalRolloutAltAgl) * 0.52;

    // Key points
    const pDwStart = toWorld(dwStartS, offset, dwAltAgl);
    const pAbeamThresh = toWorld(0, offset, dwAltAgl);
    const pTurnBaseStart = toWorld(turnBaseStartS, offset, turnBaseEntryAltAgl);
    const pBaseStart = toWorld(baseDistBehindThresh, offset - rTurnBase, baseMidAltAgl + 35);
    const pTurnFinalStart = toWorld(baseDistBehindThresh, rTurnFinal, finalRolloutAltAgl + 55);
    const pFinalIntercept = toWorld(finalRolloutBehindThresh, 0, finalRolloutAltAgl);
    const pThreshold = toWorld(0, 0, rwy.tdOffsetM * glideTan);
    const pTouchdown = { x: rwy.tdX, y: rwy.elevM + 1.5, z: rwy.tdZ };

    // Generate smooth 90° arc points for Turn 3->4 (Downwind to Base)
    const arcBasePts = [];
    const arcSteps = 14;
    for (let i = 0; i <= arcSteps; i++) {
      const t = i / arcSteps;
      const theta = t * (Math.PI / 2);
      const s = turnBaseStartS + Math.sin(theta) * rTurnBase;
      const lat = (offset - rTurnBase) + Math.cos(theta) * rTurnBase;
      const agl = turnBaseEntryAltAgl + (baseMidAltAgl + 35 - turnBaseEntryAltAgl) * t;
      arcBasePts.push(toWorld(s, lat, agl));
    }

    // Generate smooth 90° arc points for Turn 4->5 (Base to Final)
    const arcFinalPts = [];
    for (let i = 0; i <= arcSteps; i++) {
      const t = i / arcSteps;
      const theta = t * (Math.PI / 2);
      const s = finalRolloutBehindThresh + Math.cos(theta) * rTurnFinal;
      const lat = rTurnFinal - Math.sin(theta) * rTurnFinal;
      const agl = finalRolloutAltAgl + 55 * (1 - t);
      arcFinalPts.push(toWorld(s, lat, agl));
    }

    // Final straight-in glideslope points
    const finalPts = [];
    const finalSteps = 16;
    for (let i = 0; i <= finalSteps; i++) {
      const t = i / finalSteps;
      const s = finalRolloutBehindThresh * (1 - t);
      const agl = Math.max(15, (s + rwy.tdOffsetM) * glideTan);
      finalPts.push(toWorld(s, 0, agl));
    }
    finalPts.push(pTouchdown);

    // 3D Sky Gates along the pattern
    const gates = [];
    const dwHeading = rwy.reverseHeadingDeg;
    const baseHeading = normalizeHeadingDeg(rwy.headingDeg - 90 * side);
    const finalHeading = rwy.headingDeg;

    // Downwind gates
    const dwGatePositions = [0, turnBaseStartS * 0.45, turnBaseStartS];
    for (let i = 0; i < dwGatePositions.length; i++) {
      const s = dwGatePositions[i];
      const frac = clamp(s / Math.max(turnBaseStartS, 1), 0, 1);
      const agl = dwAltAgl + (turnBaseEntryAltAgl - dwAltAgl) * frac;
      gates.push({
        id: `dw_${i}`,
        leg: 'downwind',
        isTurnTrigger: i === dwGatePositions.length - 1,
        label: i === 0 ? '正切跑道头' : i === dwGatePositions.length - 1 ? '三转四点' : '三边',
        pos: toWorld(s, offset, agl),
        headingDeg: dwHeading,
        pitchDeg: 0,
        widthM: profile.isDrone ? 55 : profile.isVtol ? 140 : 320,
        heightM: profile.isDrone ? 32 : profile.isVtol ? 75 : 150,
      });
    }

    // Mid-Base gate & Turn-to-Final gate
    const baseMidLat = (offset - rTurnBase + rTurnFinal) * 0.5;
    if (offset - rTurnBase - rTurnFinal > 300) {
      gates.push({
        id: 'base_mid',
        leg: 'base',
        isTurnTrigger: false,
        label: '四边',
        pos: toWorld(baseDistBehindThresh, baseMidLat, baseMidAltAgl),
        headingDeg: baseHeading,
        pitchDeg: -2,
        widthM: profile.isDrone ? 50 : profile.isVtol ? 130 : 300,
        heightM: profile.isDrone ? 30 : profile.isVtol ? 70 : 140,
      });
    }
    gates.push({
      id: 'turn_final',
      leg: 'base',
      isTurnTrigger: true,
      label: '四转五点',
      pos: pTurnFinalStart,
      headingDeg: baseHeading,
      pitchDeg: -2.2,
      widthM: profile.isDrone ? 48 : profile.isVtol ? 120 : 280,
      heightM: profile.isDrone ? 28 : profile.isVtol ? 68 : 135,
    });

    // Final 3° glideslope gates (tightening progressively as you approach the threshold!)
    const finalGateFracs = profile.isDrone
      ? [1.0, 0.65, 0.35, 0.14]
      : profile.isVtol
        ? [1.0, 0.72, 0.45, 0.22, 0.08]
        : [1.0, 0.80, 0.60, 0.42, 0.27, 0.16, 0.075];

    finalGateFracs.forEach((f, idx) => {
      const s = finalRolloutBehindThresh * f;
      const agl = (s + rwy.tdOffsetM) * glideTan;
      const scale = 0.38 + 0.62 * f;
      gates.push({
        id: `fin_${idx}`,
        leg: 'final',
        isTurnTrigger: false,
        label: idx === 0 ? '五边截获' : `${(s / 1000).toFixed(1)}km`,
        pos: toWorld(s, 0, agl),
        headingDeg: finalHeading,
        pitchDeg: -profile.glideAngleDeg,
        widthM: (profile.isDrone ? 42 : profile.isVtol ? 105 : 260) * scale,
        heightM: (profile.isDrone ? 24 : profile.isVtol ? 60 : 120) * scale,
      });
    });

    return {
      side,
      offset,
      baseDistBehindThresh,
      turnBaseStartS,
      finalRolloutBehindThresh,
      rTurnBase,
      rTurnFinal,
      dwAltAgl,
      turnBaseEntryAltAgl,
      finalRolloutAltAgl,
      dwHeading,
      baseHeading,
      finalHeading,
      points: {
        pDwStart,
        pAbeamThresh,
        pTurnBaseStart,
        pBaseStart,
        pTurnFinalStart,
        pFinalIntercept,
        pThreshold,
        pTouchdown,
      },
      downwindPts: [pDwStart, pAbeamThresh, pTurnBaseStart],
      arcBasePts,
      basePts: [pBaseStart, pTurnFinalStart],
      arcFinalPts,
      finalPts,
      gates,
    };
  }

  /**
   * Main per-frame calculation. Returns a comprehensive landing guidance snapshot
   * consumed by InstrumentsUI, FlightHUD, and ApproachPathVisual.
   */
  update({
    physics,
    spec,
    wind = null,
    activeAirport,
    activeRunwaysLocal,
    activeBaseElevM,
    runwayIndex,
    runwayEnd = 'le',
    flightPlanLocal,
    destRunwaysLocal,
    destAirport,
    destBaseElevM,
    destRunwayIndex = 0,
    destRunwayEnd = 'le',
    stopoverAirportsLocal = [],
  }) {
    const rwy = this.resolveTargetRunway({
      activeAirport,
      activeRunwaysLocal,
      activeBaseElevM,
      runwayIndex,
      runwayEnd,
      flightPlanLocal,
      destRunwaysLocal,
      destAirport,
      destBaseElevM,
      destRunwayIndex,
      destRunwayEnd,
      stopoverAirportsLocal,
      playerPos: physics?.position,
    });
    if (!rwy || !physics || !spec) return null;

    const profile = this.getAircraftProfile(spec);
    const pos = physics.position;

    // 1. Project aircraft into landing runway coordinate frame
    const dxTd = pos.x - rwy.tdX;
    const dzTd = pos.z - rwy.tdZ;
    // alongFromTdM: positive when approaching before touchdown point, negative after passing touchdown
    const alongFromTdM = -(dxTd * rwy.dir.x + dzTd * rwy.dir.z);
    const dxThresh = pos.x - rwy.threshX;
    const dzThresh = pos.z - rwy.threshZ;
    const distBehindThreshM = -(dxThresh * rwy.dir.x + dzThresh * rwy.dir.z);
    // crossTrackM: + right of runway centerline, - left of runway centerline
    const crossTrackM = dxTd * rwy.right.x + dzTd * rwy.right.z;

    // Auto-select Left/Right pattern side based on which side of the runway the aircraft is on (unless manually overridden)
    if (!this.manualSideOverride && Math.abs(crossTrackM) > 900) {
      this.patternSide = crossTrackM >= 0 ? 1 : -1;
    }

    const side = this.patternSide; // +1 Right pattern, -1 Left pattern
    const latOnPatternSide = crossTrackM * side; // + when on the active pattern side
    const pattern = this.buildPatternGeometry(rwy, profile, side);

    const altAboveRwyM = Math.max(0, pos.y - rwy.elevM);
    const horizDistToTdM = Math.hypot(dxTd, dzTd);
    const glideTan = Math.tan(profile.glideAngleDeg * DEG2RAD);

    // 2. ILS Localizer & Glideslope Deviations
    // LOC antenna sits at the far end of the runway (standard ICAO geometry)
    const dxFar = pos.x - rwy.endX;
    const dzFar = pos.z - rwy.endZ;
    const distFromLocM = Math.max(300, -(dxFar * rwy.dir.x + dzFar * rwy.dir.z));
    const locAngleDeg = Math.atan2(crossTrackM, distFromLocM) * RAD2DEG;
    // Standard ILS LOC full-scale = +/- 2.5°; +1 = runway is to the right (fly right)
    const locDeflection = clamp(-locAngleDeg / 2.5, -1, 1);

    const gsIdealAltM = rwy.elevM + Math.max(0, alongFromTdM) * glideTan;
    const gsAltErrM = pos.y - gsIdealAltM; // + above glideslope, - below glideslope
    const gsActualAngleDeg =
      alongFromTdM > 20 ? Math.atan2(altAboveRwyM, alongFromTdM) * RAD2DEG : profile.glideAngleDeg;
    // Standard ILS G/S full-scale = +/- 0.7°; +1 = beam is above you (you are low), -1 = beam is below you (you are high)
    const gsDeflection = clamp((profile.glideAngleDeg - gsActualAngleDeg) / 0.7, -1, 1);

    const ilsInRange = horizDistToTdM < 28000 && alongFromTdM > -rwy.lengthM;
    const locCaptured = ilsInRange && Math.abs(locAngleDeg) < 1.25 && alongFromTdM > 0;
    const locCapturing = ilsInRange && !locCaptured && Math.abs(locAngleDeg) < 2.5 && alongFromTdM > 0;
    const gsCaptured = ilsInRange && Math.abs(gsActualAngleDeg - profile.glideAngleDeg) < 0.35 && alongFromTdM > 0;
    const gsCapturing = ilsInRange && !gsCaptured && Math.abs(gsActualAngleDeg - profile.glideAngleDeg) < 0.7 && alongFromTdM > 0;

    // FMA (Flight Mode Annunciator) style ILS capture modes
    const locMode = !ilsInRange ? '---' : locCaptured ? 'LOC' : locCapturing ? 'LOC*' : 'ARM';
    const gsMode = !ilsInRange ? '---' : gsCaptured ? 'G/S' : gsCapturing ? 'G/S*' : 'ARM';

    // Wind decomposition into runway Headwind (+) / Tailwind (-) and Crosswind (+ from right, - from left)
    // wind.vx, wind.vz are the wind velocity vector (direction wind blows TOWARD); physics applies 0.6 factor airborne.
    const effWindVx = (wind?.vx || 0) * 0.6;
    const effWindVz = (wind?.vz || 0) * 0.6;
    // Headwind blows opposite rwy.dir; wind blowing toward +rwy.right means wind comes FROM the left (-crosswindFromRight)
    const headwindMs = -(effWindVx * rwy.dir.x + effWindVz * rwy.dir.z);
    const crosswindFromRightMs = -(effWindVx * rwy.right.x + effWindVz * rwy.right.z);
    const headwindKt = Math.round(headwindMs * MS_TO_KT);
    const crosswindKt = Math.round(crosswindFromRightMs * MS_TO_KT);
    const tasForWca = Math.max(physics.airspeedMs, 40);
    // Positive WCA means crab RIGHT (into wind coming from the right)
    const wcaDeg = clamp(Math.asin(clamp(crosswindFromRightMs / tasForWca, -0.4, 0.4)) * RAD2DEG, -18, 18);

    // PAPI 4-light indication (left-to-right thresholds [2.5, 2.83, 3.17, 3.5], matching AirportBuilder)
    const papiAngleDeg =
      horizDistToTdM > 15 ? Math.atan2(altAboveRwyM, horizDistToTdM) * RAD2DEG : profile.glideAngleDeg;
    const papiLights = PAPI_THRESHOLDS_DEG.map((thr) => (papiAngleDeg >= thr ? 'W' : 'R'));
    const papiWhiteCount = papiLights.filter((c) => c === 'W').length;
    const papiText =
      papiWhiteCount === 2
        ? '两白两红 · 标准 3.0°'
        : papiWhiteCount === 4
          ? '四白 · 明显偏高'
          : papiWhiteCount === 3
            ? '三白一红 · 略偏高'
            : papiWhiteCount === 1
              ? '一白三红 · 略偏低'
              : '四红 · 明显偏低！';

    // 3. Real-time Turn Kinematics at current speed (dynamic lead distance!)
    const curSpeedMs = Math.max(physics.groundSpeedMs || physics.airspeedMs, 25);
    const curIasKt = (physics.iasMs ?? physics.airspeedMs) * MS_TO_KT;
    const curGsKt = physics.groundSpeedMs * MS_TO_KT;
    const curVsFpm = physics.verticalSpeedMs * 196.85;
    const curYawRateDegS = physics.yawRate || 0;

    const dynTurn = this.computeTurnKinematics(curSpeedMs, profile.recommendedBankDeg);
    const turnDirSign = side; // +1 Right pattern => right turns (+bank/+yaw); -1 Left pattern => left turns (-bank/-yaw)
    const turnWord = side === 1 ? '右转' : '左转';
    const bankWord = side === 1 ? '右压' : '左压';

    // 4. Automatic 5-Leg Phase Detection
    const hdgDiffFinal = shortestAngleDiffDeg(rwy.headingDeg, physics.headingDeg);
    const hdgDiffDw = shortestAngleDiffDeg(pattern.dwHeading, physics.headingDeg);
    const hdgDiffBase = shortestAngleDiffDeg(pattern.baseHeading, physics.headingDeg);

    // Dynamic turn trigger positions using actual current turn radius (capped sensibly so they stay usable)
    const dynTurnBaseTriggerS = clamp(
      pattern.baseDistBehindThresh - Math.min(dynTurn.leadDistM, pattern.offset * 0.58),
      800,
      pattern.baseDistBehindThresh - 400,
    );
    const dynTurnFinalLeadLat = clamp(dynTurn.leadDistM, 350, pattern.offset * 0.72);

    let phaseId = 'entry';

    if (physics.onGround && Math.abs(crossTrackM) < Math.max(rwy.widthM * 2, 160) && alongFromTdM < 250 && alongFromTdM > -rwy.lengthM - 200) {
      phaseId = 'rollout';
    } else if (
      !physics.onGround &&
      Math.abs(crossTrackM) < 420 &&
      Math.abs(hdgDiffFinal) < 35 &&
      alongFromTdM > -350 &&
      alongFromTdM < 1100 &&
      altAboveRwyM < (profile.isDrone ? 18 : profile.isVtol ? 35 : 52)
    ) {
      phaseId = 'flare';
    } else if (
      alongFromTdM > 0 &&
      alongFromTdM < pattern.baseDistBehindThresh + 14000 &&
      Math.abs(crossTrackM) < Math.max(750, alongFromTdM * 0.065) &&
      Math.abs(locAngleDeg) < 3.5 &&
      Math.abs(hdgDiffFinal) < 38
    ) {
      phaseId = 'final';
    } else if (
      // Turn 4->5 zone: approaching centerline from Base leg
      distBehindThreshM > 1000 &&
      distBehindThreshM < pattern.baseDistBehindThresh + 4200 &&
      latOnPatternSide > -400 &&
      latOnPatternSide <= dynTurnFinalLeadLat + 220 &&
      Math.abs(shortestAngleDiffDeg(pattern.baseHeading, physics.headingDeg)) < 75 &&
      Math.abs(hdgDiffFinal) >= 18
    ) {
      phaseId = 'turn_final';
    } else if (
      // Base leg: past Turn-3->4 point, heading roughly perpendicular toward centerline
      distBehindThreshM > dynTurnBaseTriggerS + 250 &&
      distBehindThreshM < pattern.baseDistBehindThresh + 4800 &&
      latOnPatternSide > dynTurnFinalLeadLat &&
      latOnPatternSide < pattern.offset + 2800 &&
      Math.abs(hdgDiffBase) < 55
    ) {
      phaseId = 'base';
    } else if (
      // Turn 3->4 trigger zone: on Downwind and reaching or passing Turn-to-Base point
      latOnPatternSide > pattern.offset * 0.42 &&
      latOnPatternSide < pattern.offset + 3200 &&
      distBehindThreshM >= dynTurnBaseTriggerS - 260 &&
      distBehindThreshM < pattern.baseDistBehindThresh + 3500 &&
      (Math.abs(hdgDiffDw) < 65 || Math.abs(hdgDiffBase) < 65)
    ) {
      phaseId = 'turn_base';
    } else if (
      // Downwind leg: flying parallel opposite runway on pattern side
      latOnPatternSide > pattern.offset * 0.35 &&
      latOnPatternSide < pattern.offset + 3800 &&
      distBehindThreshM > -rwy.lengthM - 5000 &&
      distBehindThreshM < dynTurnBaseTriggerS - 260 &&
      Math.abs(hdgDiffDw) < 60
    ) {
      phaseId = 'downwind';
    } else if (
      alongFromTdM > 0 &&
      alongFromTdM < 26000 &&
      Math.abs(locAngleDeg) < 3.8 &&
      Math.abs(crossTrackM) < 900 &&
      Math.abs(hdgDiffFinal) < 40
    ) {
      phaseId = 'final';
    } else {
      phaseId = 'entry';
    }

    // 5. Phase-Specific Targets, Action Callout, Flight Director Commands & Parameter Combination
    let targetHeadingDeg = rwy.headingDeg;
    let targetAltM = rwy.elevM + pattern.dwAltAgl;
    let targetIasKt = profile.stages.downwind.iasKt;
    let targetFlapDeg = profile.stages.downwind.flapDeg;
    let targetFlapIndex = profile.stages.downwind.flapIndex;
    let targetGearDown = profile.stages.downwind.gearDown;
    let targetVsFpm = 0;
    let targetFpaDeg = 0;
    let targetBankDeg = 0;
    let recommendedBankDeg = 0;
    let recommendedTurnRateDegS = 0;
    let headline = '';
    let subAdvice = '';
    let keyMetricLabel = '';
    let keyMetricValue = '';
    let turnAlertActive = false;

    if (phaseId === 'entry') {
      // Detect 30° Radar Vector LOC Intercept geometry (outside Final intercept, off centerline, converging on runway!)
      const isRadarIntercept =
        distBehindThreshM > 4500 &&
        distBehindThreshM < 18000 &&
        Math.abs(crossTrackM) > 350 &&
        Math.abs(crossTrackM) < 4200 &&
        Math.abs(hdgDiffFinal) < 60;

      if (isRadarIntercept) {
        const interceptSideSign = crossTrackM >= 0 ? -1 : 1; // right of centerline -> fly -30° left to intercept
        const leadTurnM = Math.min(dynTurn.leadDistM * 0.48, 850);
        const turnDirTxt = crossTrackM >= 0 ? '右转' : '左转';
        const interceptHdg = normalizeHeadingDeg(rwy.headingDeg + 30 * interceptSideSign);
        const needStartTurn = Math.abs(crossTrackM) <= leadTurnM;

        targetHeadingDeg = needStartTurn
          ? normalizeHeadingDeg(rwy.headingDeg + clamp((-crossTrackM / 450) * 14, -22, 22) + wcaDeg)
          : interceptHdg;
        targetAltM = Math.min(rwy.elevM + pattern.finalRolloutAltAgl + 60, gsIdealAltM - 30);
        targetAltM = Math.max(rwy.elevM + 220, targetAltM);

        const st = profile.stages.base;
        targetIasKt = st.iasKt;
        targetFlapDeg = st.flapDeg;
        targetFlapIndex = st.flapIndex;
        targetGearDown = distBehindThreshM < 10500;

        const altErrM = targetAltM - pos.y;
        targetVsFpm = Math.abs(altErrM) < 25 ? 0 : clamp(Math.round((altErrM * 0.16) * 196.85 / 50) * 50, -800, 600);
        targetFpaDeg = Math.asin(clamp((targetVsFpm / 196.85) / Math.max(curSpeedMs, 35), -0.09, 0.08)) * RAD2DEG;

        const hdgErr = shortestAngleDiffDeg(targetHeadingDeg, physics.headingDeg);
        targetBankDeg = clamp(hdgErr * 1.1, -profile.recommendedBankDeg, profile.recommendedBankDeg);
        recommendedBankDeg = Math.abs(hdgErr) > 8 ? Math.sign(hdgErr) * profile.recommendedBankDeg : 0;
        recommendedTurnRateDegS = Math.abs(hdgErr) > 8 ? Math.sign(hdgErr) * dynTurn.turnRateDegS : 0;
        turnAlertActive = needStartTurn;

        const distToLocM = Math.abs(crossTrackM) / Math.sin(30 * DEG2RAD);
        const secToLoc = Math.round(distToLocM / curSpeedMs);
        if (needStartTurn) {
          headline = `LOC 菱形接近中心 · 立即${turnDirTxt}对准 ${String(Math.round(rwy.headingDeg) % 360).padStart(3, '0')}°！`;
          subAdvice = `距中线 ${Math.round(Math.abs(crossTrackM))}m · 压坡度 ${profile.recommendedBankDeg}°（${dynTurn.turnRateDegS.toFixed(1)}°/s）截获航向道，随后从下方接 3° 下滑道`;
        } else {
          headline = `30° 雷达引导切入 · 保持 ${String(Math.round(interceptHdg) % 360).padStart(3, '0')}° 截获 LOC`;
          subAdvice = `距中线 ${(Math.abs(crossTrackM) / 1000).toFixed(2)}km（约 ${secToLoc}s）· 保持平飞，距中线 ${Math.round(leadTurnM)}m 时${turnDirTxt}切入五边`;
        }
        keyMetricLabel = '30°切入 · 距中线 / 提前量';
        keyMetricValue = `${(Math.abs(crossTrackM) / 1000).toFixed(2)}km · ${Math.round(leadTurnM)}m处${turnDirTxt}`;
      } else {
        // Guide player smoothly onto the Downwind leg entry (abeam threshold) or straight-in Final if behind threshold
        const isBehindAndAligned = distBehindThreshM > 2500 && Math.abs(crossTrackM) < pattern.offset * 0.85;
        const aimPt = isBehindAndAligned ? pattern.points.pFinalIntercept : pattern.points.pAbeamThresh;
        targetHeadingDeg = dirXZToHeading(aimPt.x - pos.x, aimPt.z - pos.z);
        targetAltM = aimPt.y;
        const st = profile.stages.downwind;
        targetIasKt = st.iasKt;
        targetFlapDeg = st.flapDeg;
        targetFlapIndex = st.flapIndex;
        targetGearDown = st.gearDown;

        const distAimM = Math.hypot(aimPt.x - pos.x, aimPt.z - pos.z);
        const altErrM = targetAltM - pos.y;
        targetVsFpm = clamp(Math.round((altErrM * 0.25) * 196.85 / 50) * 50, -1400, 1200);
        targetFpaDeg = Math.asin(clamp((targetVsFpm / 196.85) / Math.max(curSpeedMs, 35), -0.14, 0.14)) * RAD2DEG;

        const hdgErr = shortestAngleDiffDeg(targetHeadingDeg, physics.headingDeg);
        targetBankDeg = clamp(hdgErr * 0.9, -profile.recommendedBankDeg, profile.recommendedBankDeg);
        recommendedBankDeg = Math.abs(hdgErr) > 10 ? Math.sign(hdgErr) * profile.recommendedBankDeg : 0;
        recommendedTurnRateDegS = Math.abs(hdgErr) > 10 ? Math.sign(hdgErr) * dynTurn.turnRateDegS : 0;

        const destName = isBehindAndAligned ? '五边截获点' : `${side === 1 ? '右' : '左'}三边入场点`;
        headline = `切入${destName} · 目标航向 ${String(Math.round(targetHeadingDeg) % 360).padStart(3, '0')}°`;
        subAdvice = `飞向${destName}（距 ${(distAimM / 1000).toFixed(1)} km），高度调整至 ${Math.round(targetAltM * M_TO_FT)} FT (${Math.round(targetAltM - rwy.elevM)}m AGL)`;
        keyMetricLabel = `距${destName}`;
        keyMetricValue = `${(distAimM / 1000).toFixed(1)} km · 预计 ${Math.round(distAimM / curSpeedMs)}s`;
      }
    } else if (phaseId === 'downwind') {
      // Downwind leg: stay parallel to runway at target lateral offset & watch Turn-to-Base countdown
      const offsetErrM = latOnPatternSide - pattern.offset; // + too far from runway, - too close
      // Gentle lateral correction (up to +/-12°) to hold exact parallel track
      const lateralCorrDeg = clamp((offsetErrM / 900) * 10, -14, 14) * side;
      targetHeadingDeg = normalizeHeadingDeg(pattern.dwHeading + lateralCorrDeg);

      const distToTurnBaseM = Math.max(0, dynTurnBaseTriggerS - distBehindThreshM);
      const secToTurnBase = Math.round(distToTurnBaseM / curSpeedMs);

      // Airline SOP: fly LEVEL at constant downwind platform altitude (0 fpm) until Turn-to-Base!
      targetAltM = rwy.elevM + pattern.dwAltAgl;
      const st = profile.stages.downwind;
      targetIasKt = st.iasKt;
      targetFlapDeg = st.flapDeg;
      targetFlapIndex = st.flapIndex;
      targetGearDown = st.gearDown;

      const altErrM = targetAltM - pos.y;
      targetVsFpm = Math.abs(altErrM) < 25
        ? 0
        : clamp(Math.round((altErrM * 0.14) * 196.85 / 50) * 50, -600, 600);
      targetFpaDeg = Math.asin(clamp((targetVsFpm / 196.85) / Math.max(curSpeedMs, 35), -0.08, 0.08)) * RAD2DEG;

      const hdgErr = shortestAngleDiffDeg(targetHeadingDeg, physics.headingDeg);
      targetBankDeg = clamp(hdgErr * 1.1, -20, 20);
      recommendedBankDeg = profile.recommendedBankDeg * turnDirSign;
      recommendedTurnRateDegS = dynTurn.turnRateDegS * turnDirSign;

      const parallelErr = shortestAngleDiffDeg(pattern.dwHeading, physics.headingDeg);
      const parallelStr =
        Math.abs(parallelErr) <= 3
          ? '已与跑道平行 ✓'
          : parallelErr > 0
            ? `右修 ${Math.round(parallelErr)}° 对齐 ${String(Math.round(pattern.dwHeading) % 360).padStart(3, '0')}°`
            : `左修 ${Math.round(-parallelErr)}° 对齐 ${String(Math.round(pattern.dwHeading) % 360).padStart(3, '0')}°`;

      const latStr =
        Math.abs(offsetErrM) < 280
          ? `侧距 ${(latOnPatternSide / 1000).toFixed(2)}km 合适`
          : offsetErrM > 0
            ? `偏远 +${Math.round(offsetErrM)}m`
            : `偏近 ${Math.round(offsetErrM)}m`;

      if (distToTurnBaseM < 750) {
        turnAlertActive = true;
        headline = `准备${turnWord}四边！剩 ${Math.round(distToTurnBaseM)}m (${secToTurnBase}s)`;
        subAdvice = `届时${bankWord} ${profile.recommendedBankDeg}° 坡度（角速度 ${dynTurn.turnRateDegS.toFixed(1)}°/s）转向 ${String(Math.round(pattern.baseHeading) % 360).padStart(3, '0')}°`;
      } else {
        headline = `三边保持 ${String(Math.round(pattern.dwHeading) % 360).padStart(3, '0')}° · ${parallelStr}`;
        subAdvice = `${latStr} · 距三转四点 ${(distToTurnBaseM / 1000).toFixed(2)} km (${secToTurnBase}s后${turnWord})`;
      }

      keyMetricLabel = '三边侧距 / 距转四边';
      keyMetricValue = `${(latOnPatternSide / 1000).toFixed(2)}km (目标${(pattern.offset / 1000).toFixed(1)}km) · 剩 ${(distToTurnBaseM / 1000).toFixed(2)}km`;
    } else if (phaseId === 'turn_base') {
      // Active 90° turn from Downwind onto Base
      targetHeadingDeg = pattern.baseHeading;
      const st = profile.stages.base;
      targetIasKt = st.iasKt;
      targetFlapDeg = st.flapDeg;
      targetFlapIndex = st.flapIndex;
      targetGearDown = st.gearDown;
      targetAltM = rwy.elevM + (pattern.turnBaseEntryAltAgl + pattern.finalRolloutAltAgl) * 0.56;

      const hdgErr = shortestAngleDiffDeg(targetHeadingDeg, physics.headingDeg);
      const bankCmd = clamp(hdgErr * 1.15, -profile.recommendedBankDeg, profile.recommendedBankDeg);
      targetBankDeg = bankCmd;
      recommendedBankDeg = profile.recommendedBankDeg * turnDirSign;
      recommendedTurnRateDegS = dynTurn.turnRateDegS * turnDirSign;
      turnAlertActive = true;

      const altErrM = targetAltM - pos.y;
      targetVsFpm = clamp(Math.round((-3.0 + altErrM * 0.04) * 196.85 / 50) * 50, -950, 200);
      targetFpaDeg = Math.asin(clamp((targetVsFpm / 196.85) / Math.max(curSpeedMs, 35), -0.1, 0.08)) * RAD2DEG;

      headline = `立即${turnWord}四边 → 航向 ${String(Math.round(pattern.baseHeading) % 360).padStart(3, '0')}° (剩 ${Math.abs(Math.round(hdgErr))}°)`;
      subAdvice = `${bankWord} ${profile.recommendedBankDeg}° 坡度 · 推荐角速度 ${dynTurn.turnRateDegS.toFixed(1)}°/s（转弯半径 ${(dynTurn.turnRadiusM / 1000).toFixed(2)}km）· 放襟翼20°/起落架`;
      keyMetricLabel = '转弯角速度 (当前/建议)';
      keyMetricValue = `${Math.abs(curYawRateDegS).toFixed(1)}°/s / ${dynTurn.turnRateDegS.toFixed(1)}°/s · R=${Math.round(dynTurn.turnRadiusM)}m`;
    } else if (phaseId === 'base') {
      // Base leg: fly perpendicular toward runway extended centerline, monitor exact Turn-to-Final lead point
      const alongErrM = distBehindThreshM - pattern.baseDistBehindThresh; // + too far out, - too close to threshold
      // Gentle track correction to keep Base aligned with nominal final intercept distance
      const trackCorrDeg = clamp((alongErrM / 1200) * 10, -12, 12) * side;
      targetHeadingDeg = normalizeHeadingDeg(pattern.baseHeading + trackCorrDeg);

      const distToTurnFinalM = Math.max(0, latOnPatternSide - dynTurnFinalLeadLat);
      const secToTurnFinal = Math.round(distToTurnFinalM / curSpeedMs);
      const baseProgress = clamp(1 - distToTurnFinalM / Math.max(pattern.offset - dynTurnFinalLeadLat, 400), 0, 1);

      const startBaseAlt = pattern.turnBaseEntryAltAgl * 0.92;
      const endBaseAlt = pattern.finalRolloutAltAgl + 60;
      targetAltM = rwy.elevM + (startBaseAlt + (endBaseAlt - startBaseAlt) * baseProgress);

      const st = profile.stages.base;
      targetIasKt = st.iasKt;
      targetFlapDeg = st.flapDeg;
      targetFlapIndex = st.flapIndex;
      targetGearDown = st.gearDown;

      const altErrM = targetAltM - pos.y;
      targetVsFpm = clamp(Math.round((-3.3 + altErrM * 0.05) * 196.85 / 50) * 50, -1100, 200);
      targetFpaDeg = Math.asin(clamp((targetVsFpm / 196.85) / Math.max(curSpeedMs, 35), -0.1, 0.08)) * RAD2DEG;

      const hdgErr = shortestAngleDiffDeg(targetHeadingDeg, physics.headingDeg);
      targetBankDeg = clamp(hdgErr * 1.1, -20, 20);
      recommendedBankDeg = profile.recommendedBankDeg * turnDirSign;
      recommendedTurnRateDegS = dynTurn.turnRateDegS * turnDirSign;

      if (distToTurnFinalM < 650) {
        turnAlertActive = true;
        headline = `准备${turnWord}五边！距提前点 ${Math.round(distToTurnFinalM)}m (${secToTurnFinal}s)`;
        subAdvice = `在距中线 ${(dynTurnFinalLeadLat / 1000).toFixed(2)}km 处${bankWord} ${profile.recommendedBankDeg}°（${dynTurn.turnRateDegS.toFixed(1)}°/s）改出对准 ${String(Math.round(rwy.headingDeg) % 360).padStart(3, '0')}°`;
      } else {
        headline = `四边保持 ${String(Math.round(pattern.baseHeading) % 360).padStart(3, '0')}° · 切向跑道中线`;
        subAdvice = `距中线 ${(latOnPatternSide / 1000).toFixed(2)}km · 飞至 ${(dynTurnFinalLeadLat / 1000).toFixed(2)}km 时${turnWord}五边（剩 ${(distToTurnFinalM / 1000).toFixed(2)}km / ${secToTurnFinal}s）`;
      }

      keyMetricLabel = '距跑道中线 / 转五边点';
      keyMetricValue = `${(latOnPatternSide / 1000).toFixed(2)}km · 在 ${(dynTurnFinalLeadLat / 1000).toFixed(2)}km 处转弯`;
    } else if (phaseId === 'turn_final') {
      // Active 90° turn from Base onto Final centerline!
      // Blend intercept heading slightly based on remaining cross-track error to prevent overshoot
      const interceptBias = clamp((-crossTrackM / 550) * 14, -22, 22);
      targetHeadingDeg = normalizeHeadingDeg(rwy.headingDeg + interceptBias);
      targetAltM = Math.max(rwy.elevM + 100, gsIdealAltM);

      const st = profile.stages.finalFar;
      targetIasKt = st.iasKt;
      targetFlapDeg = st.flapDeg;
      targetFlapIndex = st.flapIndex;
      targetGearDown = st.gearDown;

      const hdgErr = shortestAngleDiffDeg(targetHeadingDeg, physics.headingDeg);
      targetBankDeg = clamp(hdgErr * 1.15, -profile.recommendedBankDeg, profile.recommendedBankDeg);
      recommendedBankDeg = profile.recommendedBankDeg * turnDirSign;
      recommendedTurnRateDegS = dynTurn.turnRateDegS * turnDirSign;
      turnAlertActive = true;

      // Descend smoothly onto 3° glideslope during Turn-to-Final
      const nomVsFpm = -curGsKt * 101.27 * glideTan;
      const gsCorrFpm = clamp(-gsAltErrM * 6.0, -450, 350);
      targetVsFpm = clamp(Math.round((nomVsFpm + gsCorrFpm) / 50) * 50, -1200, 0);
      targetFpaDeg = Math.asin(clamp((targetVsFpm / 196.85) / Math.max(curSpeedMs, 35), -0.12, 0.05)) * RAD2DEG;

      headline = `立即${turnWord}五边 → 对准跑道 ${rwy.ident} (${String(Math.round(rwy.headingDeg) % 360).padStart(3, '0')}°)`;
      subAdvice = `${bankWord} ${profile.recommendedBankDeg}°（角速度 ${dynTurn.turnRateDegS.toFixed(1)}°/s）· 剩余转角 ${Math.abs(Math.round(hdgDiffFinal))}° · 距中线 ${Math.abs(Math.round(crossTrackM))}m`;
      keyMetricLabel = '转弯角速度 / 距中线';
      keyMetricValue = `${Math.abs(curYawRateDegS).toFixed(1)}°/s (建议${dynTurn.turnRateDegS.toFixed(1)}°/s) · ${Math.abs(Math.round(crossTrackM))}m`;
    } else if (phaseId === 'final') {
      // Precision ILS Final Approach along 3° Glideslope
      const isShortFinal = alongFromTdM < (profile.isDrone ? 350 : profile.isVtol ? 950 : 3800);
      const st = isShortFinal ? profile.stages.finalShort : profile.stages.finalFar;
      targetIasKt = st.iasKt;
      targetFlapDeg = st.flapDeg;
      targetFlapIndex = st.flapIndex;
      targetGearDown = st.gearDown;
      targetAltM = Math.max(rwy.elevM + 10, gsIdealAltM);

      // Localizer tracking heading correction + Wind Correction Angle (WCA crab into crosswind)
      const locCorrDeg = clamp(-locAngleDeg * 5.2 - (crossTrackM / Math.max(alongFromTdM, 400)) * 90, -24, 24);
      targetHeadingDeg = normalizeHeadingDeg(rwy.headingDeg + locCorrDeg + wcaDeg);
      const hdgErr = shortestAngleDiffDeg(targetHeadingDeg, physics.headingDeg);
      targetBankDeg = clamp(hdgErr * 1.0, -18, 18);
      recommendedBankDeg = Math.abs(targetBankDeg) > 3 ? Math.round(targetBankDeg) : 0;
      recommendedTurnRateDegS = Math.abs(targetBankDeg) > 3
        ? Math.sign(targetBankDeg) * this.computeTurnKinematics(curSpeedMs, Math.abs(targetBankDeg)).turnRateDegS
        : 0;

      // Exact 3° glideslope vertical speed = -GS(kt) * 101.27 * tan(glideAngle) + height error correction
      const nominalVsFpm = -Math.max(curGsKt, targetIasKt * 0.85) * 101.27 * glideTan;
      const gsCorrectionFpm = clamp(-gsAltErrM * 8.5, -450, 420);
      targetVsFpm = clamp(Math.round((nominalVsFpm + gsCorrectionFpm) / 25) * 25, -1500, -150);
      targetFpaDeg = Math.asin(clamp((targetVsFpm / 196.85) / Math.max(curSpeedMs, 30), -0.14, -0.01)) * RAD2DEG;

      const locHint =
        Math.abs(crossTrackM) < 25
          ? '航向道居中 ✓'
          : crossTrackM > 0
            ? `偏右 ${Math.round(crossTrackM)}m (左修 ${Math.min(15, Math.max(1, Math.round(Math.abs(locCorrDeg))))}°)`
            : `偏左 ${Math.round(-crossTrackM)}m (右修 ${Math.min(15, Math.max(1, Math.round(Math.abs(locCorrDeg))))}°)`;

      const gsHint =
        Math.abs(gsAltErrM) < 15
          ? '下滑道锁定 ✓'
          : gsAltErrM > 0
            ? `偏高 +${Math.round(gsAltErrM)}m (收油门增下降)`
            : `偏低 ${Math.round(gsAltErrM)}m (加油门减下降)`;

      headline = `五边 ${profile.glideAngleDeg.toFixed(1)}° 下滑 · ${gsHint}`;
      subAdvice = `${locHint} · 建议下降率 ${targetVsFpm} fpm · 襟翼 ${targetFlapDeg}°${!physics.gearDown ? ' · ⚠请按G放起落架！' : ''}`;
      const etaSec = Math.max(0, Math.round(alongFromTdM / curSpeedMs));
      keyMetricLabel = '距接地点 / 下滑角';
      keyMetricValue = `${(alongFromTdM / 1000).toFixed(2)}km (${etaSec}s) · 实测 ${gsActualAngleDeg.toFixed(1)}°`;
    } else if (phaseId === 'flare') {
      // Final flare & touchdown callout!
      const st = profile.stages.flare;
      targetHeadingDeg = rwy.headingDeg;
      targetAltM = rwy.elevM;
      targetIasKt = st.iasKt;
      targetFlapDeg = st.flapDeg;
      targetFlapIndex = st.flapIndex;
      targetGearDown = true;
      targetVsFpm = -150;
      targetFpaDeg = -0.8;
      targetBankDeg = 0;
      turnAlertActive = true;

      if (altAboveRwyM < 22 && !profile.isVtol) {
        headline = `AGL ${Math.round(altAboveRwyM)}m · 收光油门、轻拉杆至 +5° 拉平！`;
        subAdvice = '视线看跑道尽头，保持机翼水平，让主起落架轻柔自行接地（目标 -100~-200 fpm）';
      } else {
        headline = `即将接地 (AGL ${Math.round(altAboveRwyM)}m) · 准备拉平`;
        subAdvice = profile.isVtol
          ? '收油门减水平速度，保持机身水平垂直缓降接地'
          : '对准跑道中线，高度 18m 以下收油门至慢车并柔和带杆拉平';
      }
      keyMetricLabel = '离地高度 / 下降率';
      keyMetricValue = `AGL ${Math.round(altAboveRwyM)}m (${Math.round(altAboveRwyM * M_TO_FT)}ft) · ${Math.round(curVsFpm)} fpm`;
    } else {
      // Rollout on runway after touchdown (or standing on runway before takeoff)
      const hasLanded = physics.lastTouchdownFpm != null;
      targetHeadingDeg = rwy.headingDeg;
      targetAltM = rwy.elevM;
      targetIasKt = 0;
      targetFlapDeg = hasLanded ? profile.stages.finalShort.flapDeg : (profile.isVtol ? 0 : 10);
      targetFlapIndex = hasLanded ? profile.stages.finalShort.flapIndex : (profile.isVtol ? 0 : 1);
      targetGearDown = true;
      targetVsFpm = 0;
      targetFpaDeg = 0;
      targetBankDeg = 0;

      if (curGsKt > 25 && hasLanded) {
        headline = `跑道滑跑减速 (${Math.round(curGsKt)} KT) · 保持中线`;
        subAdvice = '按 R 开启发动机反推 + K 展开减速板 + B 机轮刹车，用 Q/E 保持跑道中线';
      } else if (hasLanded) {
        headline = `着陆完成 ✓ (${rwy.icao} RWY ${rwy.ident})`;
        subAdvice = `本次接地下降率 ${physics.lastTouchdownFpm} fpm · 可滑行脱离跑道或按 ESC 重新部署`;
      } else {
        headline = `地面待命 · 目标着陆 ${rwy.icao} RWY ${rwy.ident}`;
        subAdvice = '起飞离地后将自动接入五边路线引导，或按 ESC 切换「五边进近 / 机场盘旋」场景';
      }
      keyMetricLabel = '地面滑跑速度 / 偏心';
      keyMetricValue = `${Math.round(curGsKt)} KT · 距中线 ${Math.abs(Math.round(crossTrackM))}m`;
    }

    // 6. Aerodynamic trim prediction (recommended Pitch & Throttle % for current phase)
    const trimRec = this.computeAeroTrimRecommendation(spec, physics, {
      targetIasKt: Math.max(targetIasKt, 20),
      targetFpaDeg,
      targetFlapDeg,
      targetGearDown,
      altM: Math.max(pos.y, rwy.elevM),
    });

    // Special flare override for pitch & throttle
    const recPitchDeg =
      phaseId === 'flare' && !profile.isVtol && altAboveRwyM < 22
        ? 5.0
        : phaseId === 'rollout'
          ? 0.0
          : trimRec.pitchDeg;
    const recThrottlePct =
      phaseId === 'flare' && !profile.isVtol && altAboveRwyM < 22
        ? 0
        : phaseId === 'rollout'
          ? 0
          : trimRec.throttlePct;

    // 7. Flight Director Crossbars (pitch & bank command deltas relative to current attitude)
    // Used on Artificial Horizon & HUD so player just flies the aircraft symbol onto the magenta cross
    const fdTargetPitchDeg = clamp(recPitchDeg, -8, 12);
    const fdTargetRollDeg = clamp(targetBankDeg, -profile.recommendedBankDeg, profile.recommendedBankDeg);
    const fdActive = this.enabled && !physics.onGround && phaseId !== 'rollout';

    // 8. Find active 3D sky gate index (next gate ahead along pattern)
    let activeGateIndex = 0;
    const gates = pattern.gates;
    if (phaseId === 'downwind') {
      activeGateIndex = distBehindThreshM < 200 ? 0 : distBehindThreshM < pattern.turnBaseStartS * 0.55 ? 1 : 2;
    } else if (phaseId === 'turn_base' || phaseId === 'base') {
      const baseIdx = gates.findIndex((g) => g.id === 'base_mid');
      const tfIdx = gates.findIndex((g) => g.id === 'turn_final');
      if (baseIdx >= 0 && latOnPatternSide > (pattern.offset - pattern.rTurnBase + pattern.rTurnFinal) * 0.55) {
        activeGateIndex = baseIdx;
      } else if (tfIdx >= 0) {
        activeGateIndex = tfIdx;
      }
    } else if (phaseId === 'turn_final') {
      const fin0 = gates.findIndex((g) => g.id === 'fin_0');
      activeGateIndex = fin0 >= 0 ? fin0 : gates.length - 1;
    } else if (phaseId === 'final' || phaseId === 'flare') {
      const firstFin = gates.findIndex((g) => g.leg === 'final');
      let bestIdx = gates.length - 1;
      for (let i = Math.max(0, firstFin); i < gates.length; i++) {
        const g = gates[i];
        const gAlong = -((g.pos.x - rwy.tdX) * rwy.dir.x + (g.pos.z - rwy.tdZ) * rwy.dir.z);
        if (gAlong <= alongFromTdM + 120) {
          bestIdx = i;
          break;
        }
      }
      activeGateIndex = bestIdx;
    }

    // 9. Config status checks (for green/amber/red visual feedback in the parameter combo grid)
    const spdDiffKt = curIasKt - targetIasKt;
    const spdStatus = Math.abs(spdDiffKt) <= 10 ? 'ok' : Math.abs(spdDiffKt) <= 22 ? 'warn' : 'danger';
    const vsDiffFpm = curVsFpm - targetVsFpm;
    const vsStatus = Math.abs(vsDiffFpm) <= 180 ? 'ok' : Math.abs(vsDiffFpm) <= 400 ? 'warn' : 'danger';
    const curTargetFlap = FLAP_DETENTS_DEG[physics.flapIndex] ?? Math.round(physics.flapAngleDeg);
    const flapStatus = profile.isVtol || curTargetFlap === targetFlapDeg ? 'ok' : Math.abs(curTargetFlap - targetFlapDeg) <= 10 ? 'warn' : 'danger';
    const gearStatus = physics.gearDown === targetGearDown || (!targetGearDown && !physics.gearDown) ? 'ok' : targetGearDown && !physics.gearDown ? 'danger' : 'warn';

    // 10. Stabilized Approach Gate Check (Real-world Airline SOP: 1000ft/500ft AGL criteria)
    const aglFt = altAboveRwyM * M_TO_FT;
    const stabChecks = {
      loc: Math.abs(locAngleDeg) <= 1.25 && Math.abs(crossTrackM) <= 180,
      gs: Math.abs(gsActualAngleDeg - profile.glideAngleDeg) <= 0.45 || Math.abs(gsAltErrM) <= 28,
      spd: spdDiffKt >= -10 && spdDiffKt <= 18,
      vs: curVsFpm >= -1150 && curVsFpm <= 150,
      cfg: (profile.isVtol || curTargetFlap >= 30) && physics.gearDown,
    };
    const stabPassCount = Object.values(stabChecks).filter(Boolean).length;
    const isStabilized = stabPassCount === 5;
    const belowGate = (phaseId === 'final' || phaseId === 'flare') && aglFt <= 600 && aglFt >= 45 && !physics.onGround;
    const unstableGoAround = belowGate && (!stabChecks.cfg || stabPassCount <= 3);

    // Radio Altitude (RA) professional callout milestone during Final / Flare
    let raCallout = '';
    if (!physics.onGround && (phaseId === 'final' || phaseId === 'flare')) {
      if (aglFt <= 25 && !profile.isVtol) raCallout = 'RETARD · 拉平收油门';
      else if (aglFt <= 55) raCallout = '50 FT · 准备拉平';
      else if (aglFt <= 115) raCallout = '100 FT';
      else if (aglFt <= 215) raCallout = '200 FT · 决断高度 MINIMUMS';
      else if (aglFt <= 520 && aglFt >= 460) raCallout = '500 FT · 稳定进近检查';
    }

    // Reference combo table for the active aircraft (so user can inspect full 3->4->5 recipe anytime)
    const referenceTable = this._buildReferenceTable(profile, rwy);

    return {
      enabled: this.enabled,
      show3DPath: this.show3DPath,
      panelOpen: this.panelOpen,
      runway: rwy,
      profile,
      pattern,
      phase: PHASE_META[phaseId] || PHASE_META.entry,
      phaseId,
      turnAlertActive,
      headline,
      subAdvice,
      keyMetricLabel,
      keyMetricValue,

      // Position & ILS geometry
      alongFromTdM,
      distBehindThreshM,
      crossTrackM,
      latOnPatternSide,
      altAboveRwyM,
      aglFt: Math.round(aglFt),
      horizDistToTdM,
      locAngleDeg,
      locDeflection,
      locCaptured,
      locMode,
      gsIdealAltM,
      gsAltErrM,
      gsActualAngleDeg,
      gsDeflection,
      gsCaptured,
      gsMode,
      ilsInRange,
      papiLights,
      papiText,

      // Wind & Crab (WCA)
      headwindKt,
      crosswindKt,
      wcaDeg: Number(wcaDeg.toFixed(1)),

      // Stabilized Approach Gate & RA Callouts
      stabilized: {
        isStabilized,
        passCount: stabPassCount,
        checks: stabChecks,
        belowGate,
        unstableGoAround,
      },
      raCallout,

      // Flight Director
      fdActive,
      fdTargetPitchDeg,
      fdTargetRollDeg,

      // Turn kinematics & targets
      targetHeadingDeg: normalizeHeadingDeg(targetHeadingDeg),
      headingErrDeg: shortestAngleDiffDeg(targetHeadingDeg, physics.headingDeg),
      targetAltM,
      targetAltFt: Math.round((targetAltM * M_TO_FT) / 100) * 100,
      targetIasKt: Math.round(targetIasKt),
      curIasKt: Math.round(curIasKt),
      spdDiffKt: Math.round(spdDiffKt),
      spdStatus,
      targetVsFpm: Math.round(targetVsFpm),
      curVsFpm: Math.round(curVsFpm),
      vsStatus,
      targetFlapDeg,
      targetFlapIndex,
      curFlapDeg: curTargetFlap,
      flapStatus,
      targetGearDown,
      curGearDown: physics.gearDown,
      gearStatus,
      recPitchDeg,
      recThrottlePct,
      recommendedBankDeg,
      recommendedTurnRateDegS: Number(recommendedTurnRateDegS.toFixed(1)),
      curYawRateDegS: Number(curYawRateDegS.toFixed(1)),
      turnRadiusM: Math.round(dynTurn.turnRadiusM),
      turnLeadDistM: Math.round(dynTurn.leadDistM),
      activeGateIndex,
      approachType: this.approachType,
      referenceTable,
    };
  }

  _buildReferenceTable(profile, rwy) {
    const glideTan = Math.tan(profile.glideAngleDeg * DEG2RAD);
    const s = profile.stages;
    const vsFinalFar = Math.round((-s.finalFar.iasKt * 101.27 * glideTan) / 25) * 25;
    const vsFinalShort = Math.round((-s.finalShort.iasKt * 101.27 * glideTan) / 25) * 25;
    const dwTurn = this.computeTurnKinematics(s.downwind.iasKt * KT_TO_MS, profile.recommendedBankDeg);
    const baseTurn = this.computeTurnKinematics(s.base.iasKt * KT_TO_MS, profile.recommendedBankDeg);

    return [
      {
        stage: '三边平飞',
        hdg: `${String(Math.round(rwy.reverseHeadingDeg) % 360).padStart(3, '0')}°`,
        ias: `${s.downwind.iasKt} KT`,
        vs: '0 (定高)',
        flaps: profile.isVtol ? '—' : `${s.downwind.flapDeg}°`,
        gear: s.downwind.gearDown ? '放' : '收',
        turn: `侧距 ${(profile.downwindOffsetM / 1000).toFixed(1)}km · ${profile.recommendedBankDeg}°/${dwTurn.turnRateDegS.toFixed(1)}°/s`,
      },
      {
        stage: '四边切入',
        hdg: `${String(Math.round(normalizeHeadingDeg(rwy.headingDeg - 90 * this.patternSide)) % 360).padStart(3, '0')}°`,
        ias: `${s.base.iasKt} KT`,
        vs: '-600',
        flaps: profile.isVtol ? '—' : `${s.base.flapDeg}°`,
        gear: '放',
        turn: `距中线 ${(baseTurn.leadDistM / 1000).toFixed(2)}km 转五边`,
      },
      {
        stage: '五边远段',
        hdg: `${String(Math.round(rwy.headingDeg) % 360).padStart(3, '0')}°`,
        ias: `${s.finalFar.iasKt} KT`,
        vs: `${vsFinalFar}`,
        flaps: profile.isVtol ? '—' : `${s.finalFar.flapDeg}°`,
        gear: '放',
        turn: `${profile.glideAngleDeg.toFixed(1)}° 下滑道截获`,
      },
      {
        stage: '五边稳定',
        hdg: `${String(Math.round(rwy.headingDeg) % 360).padStart(3, '0')}°`,
        ias: `${s.finalShort.iasKt} KT`,
        vs: `${vsFinalShort}`,
        flaps: profile.isVtol ? '—' : `${s.finalShort.flapDeg}°`,
        gear: '放',
        turn: '3.5km内满襟翼稳定',
      },
      {
        stage: '拉平接地',
        hdg: `${String(Math.round(rwy.headingDeg) % 360).padStart(3, '0')}°`,
        ias: `${s.flare.iasKt} KT`,
        vs: '-150',
        flaps: profile.isVtol ? '—' : `${s.flare.flapDeg}°`,
        gear: '放',
        turn: 'AGL 18m 收油门拉杆',
      },
    ];
  }
}
