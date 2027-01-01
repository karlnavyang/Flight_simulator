import * as THREE from 'three/webgpu';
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
} from '../world/geo.js';
import {
  getFuelSpec,
  getReserveFuelKg,
  getDumpMinRemainKg,
  getDefaultScenarioFuelKg,
  distributeFuelToTanks,
  consumeFuelFromTanks,
  computeFuelFlowKgPerSec,
} from './FuelSystem.js';

export const FLAP_DETENTS_DEG = [0, 10, 20, 30, 40];

/**
 * Standard ISA Atmosphere (Troposphere <= 11,000 m, Lower Stratosphere > 11,000 m).
 * Returns temperature (K), air density rho (kg/m^3), density ratio sigma, sqrt(sigma), and speed of sound (m/s).
 */
export function computeISA(altM) {
  const h = Math.max(0, altM);
  let tempK;
  let rho;
  if (h <= 11000) {
    tempK = 288.15 - 0.0065 * h;
    rho = 1.225 * Math.pow(tempK / 288.15, 4.25588);
  } else {
    tempK = 216.65;
    rho = 0.36391 * Math.exp(-(h - 11000) / 6341.62);
  }
  const sigma = rho / 1.225;
  const sqrtSigma = Math.sqrt(sigma);
  const speedOfSound = Math.sqrt(1.4 * 287.05 * tempK);
  return { tempK, rho, sigma, sqrtSigma, speedOfSound };
}

/**
 * Flight physics, Autopilot (AP), 3-Axis Stabilizer (安定面控制),
 * control surface states (throttle, flaps, speedbrake, brakes, gear, reverse thrust),
 * and emergency scenario engine.
 */
export class FlightPhysics {
  constructor(spec) {
    this.spec = spec;
    this.position = new THREE.Vector3(0, 40, 0);
    this.velocity = new THREE.Vector3(0, 0, 0);

    // Orientation in aviation degrees:
    // headingDeg: 0=N (-Z), 90=E (+X), 180=S (+Z), 270=W (-X)
    // pitchDeg: + nose up, - nose down
    // rollDeg: + right bank (right wing down), - left bank
    this.headingDeg = 0;
    this.pitchDeg = 0;
    this.rollDeg = 0;

    this.pitchRate = 0; // deg/s
    this.rollRate = 0;
    this.yawRate = 0;

    // Control panel states
    this.throttle = 0; // 0..1
    this.effectiveThrottle = 0; // Spooled engine thrust fraction 0..1
    this.n1Pct = 22; // Engine fan speed % (idle ~22%)
    this.flapIndex = 0; // 0..4 -> [0, 10, 20, 30, 40] deg
    this.flapAngleDeg = 0; // animated actual angle
    this.speedbrake = false;
    this.speedbrakePos = 0; // 0..1
    this.brakes = false;
    this.gearDown = true;
    this.gearPos = 1; // 0 (UP) .. 1 (DOWN)
    this.reverseThrust = false;
    this.reversePos = 0; // 0..1 smooth reverser cowl animation

    // Smoothed aerodynamic control surface deflections (-1..+1) for 3D animation
    this.ctrlPitch = 0;
    this.ctrlRoll = 0;
    this.ctrlYaw = 0;

    // Derived flight telemetry
    this.airspeedMs = 0; // True Airspeed (TAS, m/s)
    this.iasMs = 0; // Indicated / Equivalent Airspeed (IAS, m/s)
    this.groundSpeedMs = 0;
    this.verticalSpeedMs = 0;
    this.altitudeM = 0;
    this.aglM = 0;
    this.aoaDeg = 0;
    this.sideslipDeg = 0; // Aerodynamic sideslip angle β (deg): <0 wind from left (right rudder), >0 wind from right (left rudder)
    this.lateralG = 0; // Felt lateral load factor (G) for slip/skid indicator
    this.mach = 0;
    this.gForce = 1.0;
    this.currentThrustN = 0;
    this.onGround = true;
    this.wasOnGround = true;
    this.lastTouchdownFpm = null;

    // Warnings
    this.stall = false;
    this.overspeed = false;
    this.overspeedReason = ''; // 'VMO' | 'MMO' | 'VFE' | 'VLE' | ''
    this.overspeedLimitKt = 0; // Active IAS overspeed limit in knots
    this.overspeedMessage = '';
    this.terrainWarning = false;

    // Autopilot (AP) & independent Auto-Throttle (A/THR) + Managed Route (LNAV/VNAV) state
    this.ap = {
      enabled: false,
      autoThrottle: false,
      navManaged: false, // Automatic waypoint LNAV + planned climb/cruise/descent VNAV & speed hold
      navPhase: '',      // 'CLB' | 'CRZ' | 'DES' | 'APP' | ''
      navTargetName: '', // active waypoint/dest short label
      speedMode: 'ias', // 'ias' | 'mach' (real Boeing/Airbus MCP IAS/MACH changeover)
      targetHeadingDeg: 0,
      targetAltitudeFt: 10000,
      targetSpeedKt: 250,
      targetMach: 0.78,
    };

    // Internal AP PID/trim integrators, FBW flight-path auto-trim & progressive input smoothing
    this._simTime = 0;
    this._apState = {
      thrInt: 0,
      pitchInt: 0,
      hdgInt: 0,
      rollInt: 0,
      prevAirspeedMs: 0,
      accelFilt: 0,
    };
    this._fbw = {
      captured: false,
      targetFpaDeg: 0,
      trimInt: 0,
      releaseTimer: 0,
      pitchHoldSec: 0,
      rollHoldSec: 0,
      yawHoldSec: 0,
    };

    // 3-Axis Stabilizer (安定面控制) state
    this.stabilizer = {
      pitchLock: false,
      headingLock: false,
      rollLock: false,
      lockedPitchDeg: 0,
      lockedHeadingDeg: 0,
      lockedRollDeg: 0,
    };

    // Emergency scenario state
    this.emergency = {
      active: false,
      type: null, // 'engine_failure' | 'wind_shear' | 'low_alt_pullup' | null
      title: '',
      description: '',
      engine1Failed: false,
      shearTimer: 0,
    };

    // Realistic physical Damage & Crash state
    this.damageEnabled = true;
    this.damage = {
      integrity: 100, // 0..100%
      crashed: false,
      crashCause: '',
      crashStats: null,
      engineFireL: false,
      engineFireR: false,
      gearDamaged: false,
      flapsDamaged: false,
      tailStrike: false,
      events: [], // history of damage events for crash debrief
      _flapOverTimer: 0,
      _gearOverTimer: 0,
      _tailStrikeCooldown: 0,
      _crashRollTarget: 18,
    };

    // Callbacks for one-shot audio/UI/VFX events
    this.onTouchdown = null;
    this.onGearTransit = null;
    this.onDamage = null; // ({ severity: 'warn'|'heavy', message, sparks?: bool, shake?: number })
    this.onCrash = null;  // ({ cause, stats, events })
    this.onFuelDumpAutoStop = null; // (minRemainKg)
    this.onFuelExhausted = null;    // ()

    // Realistic Fuel System state (enabled by default; OFF = 100% original infinite-fuel flight)
    this.fuelEnabled = true;
    this.fuelCapacityKg = 0;
    this.fuelCapacityLiters = 0;
    this.fuelDensityKgPerL = 0.803;
    this.fuelKg = 0;
    this.fuelTanks = { leftKg: 0, centerKg: 0, rightKg: 0 };
    this.fuelFlowKgPerHr = 0;
    this.fuelDumpRateKgPerHr = 0;
    this.fuelDumpActive = false;
    this.fuelExhausted = false;
    this.fuelLow = false;
    this.fuelCritical = false;
    this.fuelEnduranceSec = Infinity;
    this.grossMassKg = spec?.physics?.massKg || 50000;
    this.overweightForLanding = false;
    this.refueling = {
      active: false,
      targetKg: 0,
      startKg: 0,
      rateKgPerSec: 0,
      airportIcao: '',
      airportName: '',
      remainDistKm: 0,
      legIndex: null,
    };
    this._initFuelForSpec(spec, getDefaultScenarioFuelKg(spec, 'takeoff'));
  }

  _initFuelForSpec(spec, initialKg = null) {
    const f = getFuelSpec(spec);
    this.fuelCapacityKg = f.capacityKg;
    this.fuelCapacityLiters = f.capacityLiters;
    this.fuelDensityKgPerL = f.densityKgPerL;
    this.fuelDumpActive = false;
    this.fuelDumpRateKgPerHr = 0;
    this.fuelFlowKgPerHr = 0;
    this.refueling.active = false;
    const loadKg = initialKg != null ? initialKg : getDefaultScenarioFuelKg(spec, 'takeoff');
    this.setFuelKg(loadKg);
  }

  _updateFuelStatusFlags() {
    const f = getFuelSpec(this.spec);
    this.grossMassKg = this.getEffectiveMassKg();
    if (!this.fuelEnabled) {
      this.fuelExhausted = false;
      this.fuelLow = false;
      this.fuelCritical = false;
      this.fuelEnduranceSec = Infinity;
      this.overweightForLanding = false;
      return;
    }
    const reserveKg = getReserveFuelKg(this.spec);
    this.fuelExhausted = this.fuelKg <= 0.001;
    this.fuelCritical = !this.fuelExhausted && this.fuelKg <= Math.max(f.capacityKg * 0.05, reserveKg * 0.4);
    this.fuelLow = !this.fuelExhausted && this.fuelKg <= Math.max(f.capacityKg * 0.12, reserveKg);
    this.overweightForLanding = f.mlwKg != null && this.grossMassKg > f.mlwKg + 50;
    const flowKgSec = this.fuelFlowKgPerHr / 3600;
    const dumpKgSec = this.fuelDumpRateKgPerHr / 3600;
    const totalOutSec = flowKgSec + dumpKgSec;
    this.fuelEnduranceSec = this.fuelExhausted
      ? 0
      : flowKgSec > 1e-6
        ? this.fuelKg / (dumpKgSec > 0 ? totalOutSec : flowKgSec)
        : Infinity;
  }

  /** Effective aircraft mass (kg). Strictly returns spec.physics.massKg when fuel simulation is OFF. */
  getEffectiveMassKg() {
    const p = this.spec?.physics || { massKg: 50000 };
    if (!this.fuelEnabled) return p.massKg;
    const f = getFuelSpec(this.spec);
    const zfw = f.zfwKg ?? (p.massKg - f.capacityKg * 0.5);
    return clamp(zfw + this.fuelKg, f.oewKg || p.massKg * 0.55, f.mtowKg || p.massKg * 1.3);
  }

  setFuelEnabled(enabled) {
    this.fuelEnabled = Boolean(enabled);
    if (!this.fuelEnabled) {
      this.fuelDumpActive = false;
      this.fuelExhausted = false;
      this.fuelLow = false;
      this.fuelCritical = false;
      this.fuelFlowKgPerHr = 0;
      this.fuelDumpRateKgPerHr = 0;
      this.overweightForLanding = false;
      this.fuelEnduranceSec = Infinity;
      this.refueling.active = false;
      this.grossMassKg = this.spec?.physics?.massKg || 50000;
    } else {
      if (this.fuelKg <= 0.01) {
        this.setFuelKg(getDefaultScenarioFuelKg(this.spec, 'takeoff'));
      } else {
        this._updateFuelStatusFlags();
      }
    }
    return this.fuelEnabled;
  }

  setFuelKg(kg) {
    const dist = distributeFuelToTanks(this.spec, kg);
    this.fuelTanks = {
      leftKg: dist.leftKg,
      centerKg: dist.centerKg,
      rightKg: dist.rightKg,
    };
    this.fuelKg = dist.totalKg;
    if (this.fuelKg > 0.01) this.fuelExhausted = false;
    this._updateFuelStatusFlags();
    return this.fuelKg;
  }

  toggleFuelDump() {
    if (!this.fuelEnabled) return { ok: false, reason: 'disabled' };
    if (this.damage.crashed) return { ok: false, reason: 'crashed' };
    if (this.fuelDumpActive) {
      this.fuelDumpActive = false;
      this.fuelDumpRateKgPerHr = 0;
      return { ok: true, active: false };
    }
    if (this.onGround) {
      return { ok: false, reason: 'on_ground' };
    }
    const minRemainKg = getDumpMinRemainKg(this.spec);
    if (this.fuelKg <= minRemainKg + 0.05) {
      return { ok: false, reason: 'min_reserve', minRemainKg };
    }
    const f = getFuelSpec(this.spec);
    this.fuelDumpActive = true;
    this.fuelDumpRateKgPerHr = f.dumpRateKgPerMin * 60;
    return { ok: true, active: true, rateKgPerMin: f.dumpRateKgPerMin };
  }

  getVmoKt() {
    const p = this.spec?.physics;
    if (p?.vmoKt != null) return p.vmoKt;
    if (p?.vtol) return Math.round((p.maxSpeedMs || 80) * MS_TO_KT);
    return 340;
  }

  getMmo() {
    return this.spec?.physics?.mmo ?? 0.85;
  }

  getVleKt() {
    return this.spec?.physics?.vleKt ?? 300;
  }

  getVfeKt(flapAngleDeg = this.flapAngleDeg) {
    if (flapAngleDeg < 5) return Infinity;
    const p = this.spec?.physics;
    const table = p?.vfeKt || [this.getVmoKt(), 240, 210, 185, 170];
    if (flapAngleDeg <= 10) return table[1];
    if (flapAngleDeg <= 20) {
      const t = (flapAngleDeg - 10) / 10;
      return table[1] + (table[2] - table[1]) * t;
    }
    if (flapAngleDeg <= 30) {
      const t = (flapAngleDeg - 20) / 10;
      return table[2] + (table[3] - table[2]) * t;
    }
    const t = clamp((flapAngleDeg - 30) / 10, 0, 1);
    return table[3] + (table[4] - table[3]) * t;
  }

  /** Nonlinear Fowler-flap + leading-edge slat lift/drag increments (high lift / low drag at takeoff detents). */
  getFlapAero(flapAngleDeg = this.flapAngleDeg) {
    const flapFrac = clamp(flapAngleDeg / 40, 0, 1);
    const clBoost = flapFrac > 0 ? 0.85 * Math.pow(flapFrac, 0.62) : 0;
    const cdBoost = flapFrac > 0 ? 0.055 * Math.pow(flapFrac, 1.35) : 0;
    return { flapFrac, clBoost, cdBoost };
  }

  /** Computes ISA density/sound speed & realistic high-bypass turbofan altitude + Mach ram-drag thrust lapse factors. */
  getThrustFactors(altM, tasMs) {
    const isa = computeISA(altM);
    const mach = tasMs / isa.speedOfSound;
    // Real high-bypass turbofans lose thrust with altitude (~sigma^0.78) and intake ram drag with Mach
    const altThrustFactor = clamp(Math.pow(isa.sigma, 0.78), 0.14, 1.0);
    const machThrustFactor = clamp(1.0 - 0.68 * mach + 0.34 * mach * mach, 0.62, 1.0);
    return { isa, mach, altThrustFactor, machThrustFactor };
  }

  /** Per-aircraft transonic wave drag rise above drag-divergence Mach (Mdd = MMO - 0.06). */
  getWaveDragCd(mach) {
    if (this.spec?.physics?.vtol) return 0;
    const mdd = this.getMmo() - 0.06;
    if (mach <= mdd) return 0;
    const dm = mach - mdd;
    return 6.5 * dm * dm;
  }

  /**
   * Real-world Rudder Travel Limiter (Rudder Ratio Changer):
   * - Airliners: full low-speed authority <=145 KIAS (for crosswind decrab & single-engine failure),
   *   tapering down with dynamic pressure to ~28% at VMO to prevent structural vertical-tail overload.
   * - eVTOL / Drone: full yaw rate in hover, gently damped in high-speed forward cruise.
   */
  getYawAuthority(iasMs = this.iasMs, speedMs = this.airspeedMs) {
    const p = this.spec?.physics;
    if (p?.vtol) {
      const spdFrac = clamp(speedMs / Math.max(p.cruiseSpeedMs || 50, 10), 0, 1);
      return p.massKg > 500 ? 1.0 - 0.45 * spdFrac : 1.0 - 0.25 * spdFrac;
    }
    const iasKt = iasMs * MS_TO_KT;
    const vmoKt = Math.max(this.getVmoKt(), 260);
    if (iasKt <= 145) return 1.0;
    const frac = clamp((iasKt - 145) / Math.max(vmoKt - 145, 100), 0, 1);
    return clamp(1.0 - 0.72 * Math.pow(frac, 0.8), 0.28, 1.0);
  }

  /**
   * Computes realistic altitude-dependent overspeed limits in IAS (KIAS):
   * - Clean airframe: min(VMO, MMO converted to IAS at current altitude)
   * - Gear extended: VLE (IAS)
   * - Flaps extended: VFE per flap angle (IAS)
   */
  getSpeedLimits(altM = this.altitudeM) {
    const p = this.spec?.physics;
    const isa = computeISA(altM);
    const vmoKt = this.getVmoKt();
    if (p?.vtol) {
      return {
        vmoKt,
        mmo: null,
        mmoIasKt: Infinity,
        cleanLimitKt: vmoKt,
        cleanLimitType: 'VMO',
        vleKt: Infinity,
        vfeKt: Infinity,
        activeLimitKt: vmoKt,
        activeReason: 'VMO',
      };
    }

    const mmo = this.getMmo();
    const mmoIasKt = mmo * isa.speedOfSound * isa.sqrtSigma * MS_TO_KT;
    const cleanLimitKt = Math.min(vmoKt, mmoIasKt);
    const cleanLimitType = mmoIasKt < vmoKt ? 'MMO' : 'VMO';

    let activeLimitKt = cleanLimitKt;
    let activeReason = cleanLimitType;

    const vleKt = !this.onGround && this.gearPos > 0.5 ? this.getVleKt() : Infinity;
    if (vleKt < activeLimitKt) {
      activeLimitKt = vleKt;
      activeReason = 'VLE';
    }

    const vfeKt = !this.onGround && this.flapAngleDeg >= 5 ? this.getVfeKt(this.flapAngleDeg) : Infinity;
    if (vfeKt < activeLimitKt) {
      activeLimitKt = vfeKt;
      activeReason = 'VFE';
    }

    return {
      vmoKt,
      mmo,
      mmoIasKt,
      cleanLimitKt,
      cleanLimitType,
      vleKt,
      vfeKt,
      activeLimitKt,
      activeReason,
    };
  }

  getApSpeedBounds() {
    const p = this.spec?.physics;
    if (p?.vtol) {
      const maxKt = Math.max(40, Math.round(((p.cruiseSpeedMs * 1.15) * MS_TO_KT) / 5) * 5);
      return { min: 0, max: maxKt };
    }
    const maxIas = Math.floor(this.getVmoKt() / 5) * 5;
    return { min: 130, max: maxIas };
  }

  getApMachBounds() {
    const maxM = Math.round(this.getMmo() * 100) / 100;
    return { min: 0.40, max: maxM };
  }

  getApAltBounds() {
    const p = this.spec?.physics;
    const ceilM = p?.serviceCeilingM ?? 13100;
    const baseMaxFt = clamp(Math.round((ceilM * M_TO_FT) / 500) * 500, 3000, 43000);
    // Allow high-altitude plateau operations (e.g., Tibet/Himalayas) so AP never commands a dive into terrain
    const activeAltFt = Number.isFinite(this.altitudeM)
      ? Math.ceil(((this.altitudeM + 600) * M_TO_FT) / 500) * 500
      : 0;
    const maxFt = clamp(Math.max(baseMaxFt, activeAltFt), 3000, 43000);
    return { min: 500, max: maxFt };
  }

  /** Computes effective AP / A/THR target TAS (m/s) honoring IAS/MACH mode plus VMO & MMO envelope protection. */
  getApTargetTasInfo(altM = this.altitudeM) {
    const p = this.spec?.physics;
    const isa = computeISA(altM);
    if (p?.vtol) {
      const tasMs = this.ap.targetSpeedKt * KT_TO_MS;
      return { isa, targetTasMs: tasMs, rawTasMs: tasMs, limitedBy: null, effMach: tasMs / isa.speedOfSound };
    }
    const maxMachProt = this.getMmo() - 0.01;
    const maxMachTasMs = maxMachProt * isa.speedOfSound;
    const maxVmoTasMs = ((this.getVmoKt() - 4) * KT_TO_MS) / Math.max(isa.sqrtSigma, 0.35);

    if (this.ap.speedMode === 'mach') {
      const rawTasMs = this.ap.targetMach * isa.speedOfSound;
      const targetTasMs = Math.min(rawTasMs, maxVmoTasMs, maxMachTasMs);
      const limitedBy = rawTasMs > maxVmoTasMs + 0.5 ? 'VMO' : rawTasMs > maxMachTasMs + 0.5 ? 'MMO' : null;
      return { isa, targetTasMs, rawTasMs, limitedBy, effMach: targetTasMs / isa.speedOfSound };
    }

    const rawTasMs = (this.ap.targetSpeedKt * KT_TO_MS) / Math.max(isa.sqrtSigma, 0.35);
    const targetTasMs = Math.min(rawTasMs, maxMachTasMs);
    const limitedBy = rawTasMs > maxMachTasMs + 0.5 ? 'MMO' : null;
    return { isa, targetTasMs, rawTasMs, limitedBy, effMach: targetTasMs / isa.speedOfSound };
  }

  /** Toggles between IAS (knots) and MACH speed hold modes like a real Boeing/Airbus MCP C/O button. */
  toggleApSpeedMode() {
    if (this.spec?.physics?.vtol) {
      this.ap.speedMode = 'ias';
      return 'ias';
    }
    const isa = computeISA(this.altitudeM);
    if (this.ap.speedMode === 'ias') {
      const tasMs = (this.ap.targetSpeedKt * KT_TO_MS) / Math.max(isa.sqrtSigma, 0.35);
      const { min, max } = this.getApMachBounds();
      this.ap.targetMach = clamp(Math.round((tasMs / isa.speedOfSound) * 100) / 100, min, max);
      this.ap.speedMode = 'mach';
    } else {
      const tasMs = this.ap.targetMach * isa.speedOfSound;
      const iasKt = tasMs * isa.sqrtSigma * MS_TO_KT;
      const { min, max } = this.getApSpeedBounds();
      this.ap.targetSpeedKt = clamp(Math.round(iasKt / 5) * 5, min, max);
      this.ap.speedMode = 'ias';
    }
    return this.ap.speedMode;
  }

  _resetApIntegrators() {
    this._apState.thrInt = 0;
    this._apState.pitchInt = 0;
    this._apState.hdgInt = 0;
    this._apState.rollInt = 0;
    this._apState.prevAirspeedMs = this.airspeedMs;
    this._apState.accelFilt = 0;
    if (this._fbw) {
      this._fbw.captured = false;
      this._fbw.trimInt = 0;
      this._fbw.releaseTimer = 0;
      this._fbw.pitchHoldSec = 0;
      this._fbw.rollHoldSec = 0;
      this._fbw.yawHoldSec = 0;
    }
  }

  setSpec(spec) {
    const prevFrac = this.fuelCapacityKg > 0 ? clamp(this.fuelKg / this.fuelCapacityKg, 0, 1) : 0.65;
    this.spec = spec;
    const { min, max } = this.getApSpeedBounds();
    const altBounds = this.getApAltBounds();
    const machBounds = this.getApMachBounds();
    if (spec?.physics?.vtol) this.ap.speedMode = 'ias';
    this.ap.targetSpeedKt = clamp(this.ap.targetSpeedKt, min, max);
    this.ap.targetMach = clamp(this.ap.targetMach, machBounds.min, machBounds.max);
    this.ap.targetAltitudeFt = clamp(this.ap.targetAltitudeFt, altBounds.min, altBounds.max);
    const nextFuel = getFuelSpec(spec);
    this._initFuelForSpec(spec, prevFrac * nextFuel.capacityKg);
    this._resetApIntegrators();
  }

  resetState({
    x = 0,
    y = 40,
    z = 0,
    headingDeg = 0,
    pitchDeg = 0,
    rollDeg = 0,
    speedMs = 0,
    throttle = 0,
    flapIndex = 0,
    gearDown = true,
    brakes = false,
    speedbrake = false,
    reverseThrust = false,
    onGround = true,
    apEnabled = false,
    apAltFt = null,
    apSpeedKt = null,
    apSpeedMode = 'ias',
    apMach = null,
    emergency = null,
    fuelKg = null,
    scenario = 'takeoff',
  } = {}) {
    this.position.set(x, y, z);
    this.headingDeg = normalizeHeadingDeg(headingDeg);
    this.pitchDeg = pitchDeg;
    this.rollDeg = rollDeg;
    this.pitchRate = 0;
    this.rollRate = 0;
    this.yawRate = 0;

    const hRad = this.headingDeg * DEG2RAD;
    const pRad = this.pitchDeg * DEG2RAD;
    const cosP = Math.cos(pRad);
    this.velocity.set(
      Math.sin(hRad) * cosP * speedMs,
      Math.sin(pRad) * speedMs,
      -Math.cos(hRad) * cosP * speedMs,
    );

    this.throttle = clamp(throttle, 0, 1);
    this.effectiveThrottle = this.throttle;
    this.n1Pct = 22 + this.throttle * 78;
    this.flapIndex = clamp(flapIndex, 0, FLAP_DETENTS_DEG.length - 1);
    this.flapAngleDeg = FLAP_DETENTS_DEG[this.flapIndex];
    this.gearDown = gearDown;
    this.gearPos = gearDown ? 1 : 0;
    this.brakes = brakes;
    this.speedbrake = speedbrake;
    this.speedbrakePos = speedbrake ? 1 : 0;
    this.reverseThrust = reverseThrust;
    this.reversePos = reverseThrust ? 1 : 0;
    this.ctrlPitch = 0;
    this.ctrlRoll = 0;
    this.ctrlYaw = 0;
    this.onGround = onGround;
    this.wasOnGround = onGround;
    const initIsa = computeISA(y);
    this.airspeedMs = speedMs;
    this.iasMs = speedMs * initIsa.sqrtSigma;
    this.mach = speedMs / initIsa.speedOfSound;
    this.groundSpeedMs = speedMs * cosP;
    this.verticalSpeedMs = Math.sin(pRad) * speedMs;
    this.altitudeM = y;
    this.aglM = onGround ? 0 : Math.max(0, y - 35);
    this.aoaDeg = 0;
    this.sideslipDeg = 0;
    this.lateralG = 0;
    this.gForce = 1;
    this.stall = false;
    this.overspeed = false;
    this.overspeedReason = '';
    this.overspeedLimitKt = 0;
    this.overspeedMessage = '';
    this.terrainWarning = false;
    this.lastTouchdownFpm = null;

    const spdBounds = this.getApSpeedBounds();
    const altBounds = this.getApAltBounds();
    const machBounds = this.getApMachBounds();
    this.ap.enabled = apEnabled;
    this.ap.autoThrottle = false;
    this.ap.speedMode = !this.spec.physics.vtol && apSpeedMode === 'mach' ? 'mach' : 'ias';
    this.ap.targetHeadingDeg = normalizeHeadingDeg(Math.round(this.headingDeg));
    this.ap.targetAltitudeFt =
      apAltFt != null
        ? clamp(Math.round(apAltFt / 100) * 100, altBounds.min, altBounds.max)
        : clamp(Math.max(this.spec.physics.vtol ? 500 : 3000, Math.round((y * M_TO_FT) / 100) * 100), altBounds.min, altBounds.max);
    const defaultIasKt = this.spec.physics.vtol
      ? Math.round(((speedMs || this.spec.physics.cruiseSpeedMs * 0.85) * MS_TO_KT) / 5) * 5
      : speedMs > 10
        ? Math.round((this.iasMs * MS_TO_KT) / 5) * 5
        : 250;
    this.ap.targetSpeedKt = clamp(
      apSpeedKt != null ? Math.round(apSpeedKt / 5) * 5 : Math.max(this.spec.physics.vtol ? 0 : 150, defaultIasKt),
      spdBounds.min,
      spdBounds.max,
    );
    const defaultMach = speedMs > 10 ? Math.round(this.mach * 100) / 100 : Math.min(0.78, machBounds.max - 0.04);
    this.ap.targetMach = clamp(
      apMach != null ? Math.round(apMach * 100) / 100 : defaultMach,
      machBounds.min,
      machBounds.max,
    );
    this._resetApIntegrators();

    this.stabilizer.pitchLock = false;
    this.stabilizer.headingLock = false;
    this.stabilizer.rollLock = false;

    if (emergency) {
      this.emergency = {
        active: true,
        type: emergency.type,
        title: emergency.title,
        description: emergency.description,
        engine1Failed: emergency.type === 'engine_failure',
        shearTimer: 0,
      };
    } else {
      this.emergency = {
        active: false,
        type: null,
        title: '',
        description: '',
        engine1Failed: false,
        shearTimer: 0,
      };
    }

    this.damage = {
      integrity: emergency?.type === 'engine_failure' ? 82 : 100,
      crashed: false,
      crashCause: '',
      crashStats: null,
      engineFireL: emergency?.type === 'engine_failure',
      engineFireR: false,
      gearDamaged: false,
      flapsDamaged: false,
      tailStrike: false,
      events: emergency?.type === 'engine_failure' ? ['1号左发空中起火失效'] : [],
      _flapOverTimer: 0,
      _gearOverTimer: 0,
      _tailStrikeCooldown: 0,
      _crashRollTarget: (Math.random() > 0.5 ? 1 : -1) * (15 + Math.random() * 10),
    };

    const resolvedFuelKg = fuelKg != null ? fuelKg : getDefaultScenarioFuelKg(this.spec, scenario || (emergency ? 'emergency' : 'takeoff'));
    this.fuelDumpActive = false;
    this.fuelExhausted = false;
    this.fuelFlowKgPerHr = 0;
    this.fuelDumpRateKgPerHr = 0;
    this.refueling.active = false;
    this.setFuelKg(resolvedFuelKg);
  }

  /** Applies structural damage and triggers crash if integrity reaches 0%. */
  applyDamage(amount, reason, { sparks = false, shake = 0.35, fire = false } = {}) {
    if (!this.damageEnabled || this.damage.crashed) return;
    this.damage.integrity = clamp(this.damage.integrity - amount, 0, 100);
    if (reason && !this.damage.events.includes(reason)) {
      this.damage.events.push(reason);
    }
    if (fire && !this.damage.engineFireL) {
      this.damage.engineFireL = true;
    } else if (fire && !this.damage.engineFireR) {
      this.damage.engineFireR = true;
    }
    if (this.onDamage) {
      this.onDamage({
        severity: amount >= 20 ? 'heavy' : 'warn',
        message: reason,
        sparks,
        shake,
      });
    }
    if (this.damage.integrity <= 0.01) {
      this.triggerCrash(reason || '机体结构损毁解体');
    }
  }

  /** Immediately triggers a physical aircraft crash with black-box flight recorder stats. */
  triggerCrash(cause) {
    if (!this.damageEnabled || this.damage.crashed) return;
    this.damage.crashed = true;
    this.damage.integrity = 0;
    this.damage.crashCause = cause;
    this.damage.engineFireL = true;
    this.damage.engineFireR = true;
    if (cause && !this.damage.events.includes(cause)) {
      this.damage.events.push(cause);
    }
    this.damage.crashStats = {
      speedKt: Math.round(this.airspeedMs * MS_TO_KT),
      vsFpm: Math.round(this.verticalSpeedMs * 196.85),
      pitchDeg: Number(this.pitchDeg.toFixed(1)),
      rollDeg: Number(this.rollDeg.toFixed(1)),
      gForce: Number(this.gForce.toFixed(1)),
      gearDown: this.gearPos > 0.75,
      aglM: Math.round(this.aglM),
    };

    // Cut all engines, AP, A/THR & stabilizers
    this.throttle = 0;
    this.reverseThrust = false;
    this.ap.enabled = false;
    this.ap.autoThrottle = false;
    this.stabilizer.pitchLock = false;
    this.stabilizer.headingLock = false;
    this.stabilizer.rollLock = false;

    if (this.onCrash) {
      this.onCrash({
        cause,
        stats: this.damage.crashStats,
        events: [...this.damage.events],
      });
    }
  }

  // --- Control Panel Actions ---

  stepFlaps(delta) {
    if (this.damage.crashed || this.damage.flapsDamaged) return;
    const next = clamp(this.flapIndex + delta, 0, FLAP_DETENTS_DEG.length - 1);
    this.flapIndex = next;
  }

  toggleSpeedbrake() {
    if (this.damage.crashed) return;
    this.speedbrake = !this.speedbrake;
  }

  toggleBrakes() {
    if (this.damage.crashed) return;
    this.brakes = !this.brakes;
  }

  toggleGear() {
    if (this.damage.crashed || this.damage.gearDamaged) {
      return { ok: false, reason: 'damaged' };
    }
    // Weight-on-Wheels (WOW) safety interlock: landing gear cannot be retracted while on the ground
    if (this.gearDown && this.onGround) {
      return { ok: false, reason: 'on_ground' };
    }
    this.gearDown = !this.gearDown;
    if (this.onGearTransit) this.onGearTransit();
    return { ok: true, gearDown: this.gearDown };
  }

  toggleReverseThrust() {
    if (this.damage.crashed) return;
    this.reverseThrust = !this.reverseThrust;
    if (this.reverseThrust && this.throttle > 0.35) {
      this.throttle = 0.25;
    }
  }

  toggleAutopilot() {
    if (this.damage.crashed) return;
    this.ap.enabled = !this.ap.enabled;
    if (this.ap.enabled) {
      // Preserve the exact values configured on the AP instrument panel, only clamping to valid limits
      const { min, max } = this.getApSpeedBounds();
      const altBounds = this.getApAltBounds();
      const machBounds = this.getApMachBounds();
      this.ap.targetHeadingDeg = normalizeHeadingDeg(this.ap.targetHeadingDeg);
      this.ap.targetAltitudeFt = clamp(this.ap.targetAltitudeFt, altBounds.min, altBounds.max);
      this.ap.targetSpeedKt = clamp(this.ap.targetSpeedKt, min, max);
      this.ap.targetMach = clamp(this.ap.targetMach, machBounds.min, machBounds.max);
    }
    this._resetApIntegrators();
  }

  toggleAutoThrottle() {
    if (this.damage.crashed) return;
    this.ap.autoThrottle = !this.ap.autoThrottle;
    if (this.ap.autoThrottle) {
      const { min, max } = this.getApSpeedBounds();
      this.ap.targetSpeedKt = clamp(this.ap.targetSpeedKt, min, max);
      this._apState.thrInt = 0;
      this._apState.prevAirspeedMs = this.airspeedMs;
      this._apState.accelFilt = 0;
    }
    return this.ap.autoThrottle;
  }

  setNavManaged(active) {
    this.ap.navManaged = Boolean(active);
    if (!this.ap.navManaged) {
      this.ap.navPhase = '';
      this.ap.navTargetName = '';
    }
    return this.ap.navManaged;
  }

  toggleStabilizer(axis) {
    if (axis === 'pitch') {
      this.stabilizer.pitchLock = !this.stabilizer.pitchLock;
      if (this.stabilizer.pitchLock) {
        this.stabilizer.lockedPitchDeg = clamp(Math.round(this.pitchDeg * 10) / 10, -20, 25);
      }
    } else if (axis === 'heading') {
      this.stabilizer.headingLock = !this.stabilizer.headingLock;
      if (this.stabilizer.headingLock) {
        this.stabilizer.lockedHeadingDeg = Math.round(this.headingDeg) % 360;
      }
    } else if (axis === 'roll') {
      this.stabilizer.rollLock = !this.stabilizer.rollLock;
      if (this.stabilizer.rollLock) {
        // Snap near-level wings cleanly to 0° wing-leveler
        this.stabilizer.lockedRollDeg = Math.abs(this.rollDeg) < 8 ? 0 : clamp(Math.round(this.rollDeg), -35, 35);
      }
    }
  }

  /** Engine status label for top-left telemetry HUD */
  getEngineStatusText() {
    if (this.damage.crashed) return '发动机停车 / 起火';
    if (this.fuelEnabled && this.fuelExhausted) return '燃油耗尽停车 (FUEL OUT)';
    if (this.damage.engineFireL && this.damage.engineFireR) return '双发火警失效 (DUAL FAIL)';
    if (this.emergency.engine1Failed || this.damage.engineFireL) {
      return this.reverseThrust ? '1发火警 / 2发反推' : '1发失效起火 (单发)';
    }
    if (this.damage.engineFireR) return '2发失效起火 (单发)';
    if (this.reverseThrust) return '反推激活 (REV)';
    if (this.throttle < 0.04) return '慢车 (IDLE)';
    if (this.throttle < 0.45) return '低推力 (TAXI/APP)';
    if (this.throttle < 0.78) return '巡航推力 (CRZ)';
    if (this.throttle < 0.94) return '爬升推力 (CLB)';
    return '起飞复飞 (TO/GA)';
  }

  getGearStatusText() {
    if (this.damage.crashed || this.damage.gearDamaged) return '起落架损毁';
    if (this.gearPos >= 0.98) return '放下锁定';
    if (this.gearPos <= 0.02) return '已收起';
    return this.gearDown ? '放下中...' : '收起中...';
  }

  /**
   * Main simulation step.
   * `input`: { pitch: -1..1 (+nose up), roll: -1..1 (+right), yaw: -1..1 (+right), throttleDelta: -1..1 }
   */
  step(dt, input, terrainHeightFn, wind, isOnRunwayFn = null) {
    const stepDt = Math.min(dt, 0.05);
    this._simTime += stepDt;
    const p = this.spec.physics;
    const fuelSpec = getFuelSpec(this.spec);
    const fuelOut = this.fuelEnabled && this.fuelKg <= 0.001;
    const massKg = this.getEffectiveMassKg();
    const massScale = this.fuelEnabled ? clamp(Math.sqrt(massKg / Math.max(1, p.massKg)), 0.84, 1.15) : 1.0;

    // Post-crash wreckage skid & tumble physics
    if (this.damage.crashed) {
      this.fuelDumpActive = false;
      this.fuelDumpRateKgPerHr = 0;
      this.fuelFlowKgPerHr = 0;
      this.refueling.active = false;
      this.throttle = 0;
      this.n1Pct = Math.max(0, this.n1Pct - 35 * stepDt);
      this.currentThrustN = 0;
      this.velocity.y -= 9.81 * stepDt;
      this.position.addScaledVector(this.velocity, stepDt);

      const gElev = terrainHeightFn ? terrainHeightFn(this.position.x, this.position.z) : 0;
      const wreckMinY = gElev + 0.1;
      if (this.position.y <= wreckMinY) {
        this.position.y = wreckMinY;
        if (this.velocity.y < -2.0) {
          this.velocity.y = -this.velocity.y * 0.18;
        } else {
          this.velocity.y = 0;
        }
        this.onGround = true;
        // Heavy wreckage ground friction skidding to a halt
        const drag = Math.max(0, 1 - 1.65 * stepDt);
        this.velocity.x *= drag;
        this.velocity.z *= drag;
        if (Math.hypot(this.velocity.x, this.velocity.z) < 0.3) {
          this.velocity.x = 0;
          this.velocity.z = 0;
        }
        // Slump onto broken wing / tilted nose
        this.rollDeg += (this.damage._crashRollTarget - this.rollDeg) * clamp(stepDt * 3.5, 0, 1);
        this.pitchDeg += (-3.5 - this.pitchDeg) * clamp(stepDt * 3.5, 0, 1);
        this.headingDeg = normalizeHeadingDeg(this.headingDeg + (this.damage._crashRollTarget > 0 ? 1 : -1) * Math.min(18, Math.hypot(this.velocity.x, this.velocity.z) * 0.45) * stepDt);
      } else {
        // Tumbling while falling after mid-air breakup/collision
        this.pitchDeg = clamp(this.pitchDeg - 28 * stepDt, -75, 75);
        this.rollDeg = clamp(this.rollDeg + (this.damage._crashRollTarget > 0 ? 48 : -48) * stepDt, -180, 180);
      }

      this.altitudeM = this.position.y;
      this.aglM = Math.max(0, this.position.y - wreckMinY);
      this.verticalSpeedMs = this.velocity.y;
      this.airspeedMs = this.velocity.length();
      this.iasMs = this.airspeedMs * computeISA(this.altitudeM).sqrtSigma;
      this.groundSpeedMs = Math.hypot(this.velocity.x, this.velocity.z);
      this.sideslipDeg = 0;
      this.lateralG = 0;
      this.gearPos = Math.max(0, this.gearPos - 1.2 * stepDt);
      return;
    }

    // 1. Animate mechanical surfaces (flaps, gear, speedbrake)
    const targetFlap = FLAP_DETENTS_DEG[this.flapIndex];
    this.flapAngleDeg += clamp(targetFlap - this.flapAngleDeg, -14 * stepDt, 14 * stepDt);

    const targetGear = this.gearDown ? 1 : 0;
    this.gearPos += clamp(targetGear - this.gearPos, -0.28 * stepDt, 0.28 * stepDt);

    const targetSpdBrk = this.speedbrake ? 1 : 0;
    this.speedbrakePos += clamp(targetSpdBrk - this.speedbrakePos, -1.5 * stepDt, 1.5 * stepDt);

    const targetRev = this.reverseThrust ? 1 : 0;
    this.reversePos += clamp(targetRev - this.reversePos, -2.2 * stepDt, 2.2 * stepDt);

    // 2. Throttle input
    const athrActive = (this.ap.enabled || this.ap.autoThrottle) && !this.onGround;
    if (input.throttleDelta !== 0) {
      if (athrActive) {
        // Adjusting throttle manually nudges AP/A-THR target speed (IAS or MACH) when auto-throttle is active
        if (!p.vtol && this.ap.speedMode === 'mach') {
          const { min, max } = this.getApMachBounds();
          this.ap.targetMach = clamp(this.ap.targetMach + input.throttleDelta * 0.06 * stepDt, min, max);
        } else {
          const { min, max } = this.getApSpeedBounds();
          const stepRate = p.vtol ? 25 : 40;
          this.ap.targetSpeedKt = clamp(this.ap.targetSpeedKt + input.throttleDelta * stepRate * stepDt, min, max);
        }
      } else {
        this.throttle = clamp(this.throttle + input.throttleDelta * 0.36 * stepDt, 0, 1);
      }
      if (input.throttleDelta > 0 && this.throttle > 0.45 && this.reverseThrust) {
        this.reverseThrust = false;
      }
    }

    // 3. Determine pitch / roll / yaw commands from AP, independent A/THR, Stabilizers, FBW auto-trim & manual input
    // Progressive keyboard curve on manual pitch/roll so brief taps give silky-smooth fine trim control
    if (Math.abs(input.pitch) >= 0.05) {
      this._fbw.pitchHoldSec = Math.min(this._fbw.pitchHoldSec + stepDt, 1.0);
    } else {
      this._fbw.pitchHoldSec = 0;
    }
    if (Math.abs(input.roll) >= 0.05) {
      this._fbw.rollHoldSec = Math.min(this._fbw.rollHoldSec + stepDt, 1.0);
    } else {
      this._fbw.rollHoldSec = 0;
    }
    if (Math.abs(input.yaw) >= 0.05) {
      this._fbw.yawHoldSec = Math.min(this._fbw.yawHoldSec + stepDt, 1.0);
    } else {
      this._fbw.yawHoldSec = 0;
    }
    const pitchRamp = 0.44 + 0.56 * clamp(this._fbw.pitchHoldSec / 0.30, 0, 1);
    const rollRamp = 0.45 + 0.55 * clamp(this._fbw.rollHoldSec / 0.28, 0, 1);
    const yawRamp = 0.32 + 0.68 * clamp(this._fbw.yawHoldSec / 0.35, 0, 1);

    let cmdPitch = input.pitch * pitchRamp; // +1 = nose up
    let cmdRoll = input.roll * rollRamp; // +1 = right bank
    let cmdYaw = input.yaw * yawRamp; // +1 = right rudder

    const airborne = !this.onGround;

    if (this.ap.enabled && airborne) {
      if (this.reverseThrust) this.reverseThrust = false;

      const ap = this._apState;
      const targetSpdMs = this.ap.targetSpeedKt * KT_TO_MS;
      const targetAltM = this.ap.targetAltitudeFt * FT_TO_M;
      const hdgErr = shortestAngleDiffDeg(this.ap.targetHeadingDeg, this.headingDeg);
      const altErrM = targetAltM - this.altitudeM;

      // Filtered longitudinal acceleration for smooth auto-throttle damping
      const rawAccel = stepDt > 0.0005 ? (this.airspeedMs - ap.prevAirspeedMs) / stepDt : 0;
      ap.accelFilt += (clamp(rawAccel, -12, 12) - ap.accelFilt) * clamp(stepDt * 5, 0, 1);
      ap.prevAirspeedMs = this.airspeedMs;

      if (p.vtol) {
        // --- VTOL / Multirotor Autopilot ---
        // 1. Altitude Hold via Throttle (feedforward hover lift + vertical speed PI)
        const maxVs = Math.min(p.maxClimbRateMs * 0.8, 10);
        const targetVs = clamp(altErrM * 0.4, -maxVs, maxVs);
        const vsErr = targetVs - this.verticalSpeedMs;
        const attCos = Math.max(Math.cos(this.pitchDeg * DEG2RAD) * Math.cos(this.rollDeg * DEG2RAD), 0.5);
        const neededLiftG = 1.0 + (1.1 * targetVs + vsErr * 1.8) / 9.81;
        const thrFF = neededLiftG / (1.85 * attCos);
        const rawThr = thrFF + ap.thrInt;
        if ((rawThr > 0.05 && rawThr < 0.99) || (rawThr <= 0.05 && vsErr > 0) || (rawThr >= 0.99 && vsErr < 0)) {
          ap.thrInt = clamp(ap.thrInt + (vsErr * 0.06 + clamp(altErrM, -20, 20) * 0.01) * stepDt, -0.25, 0.25);
        }
        const desiredThr = clamp(thrFF + ap.thrInt, 0.05, 1.0);
        this.throttle += (desiredThr - this.throttle) * clamp(stepDt * 5.0, 0, 1);

        // 2. Airspeed Hold via Pitch (nose down = forward speed in VTOL model)
        const horizSpd = Math.hypot(this.velocity.x, this.velocity.z);
        const targetHorizMs = Math.sqrt(Math.max(0, targetSpdMs * targetSpdMs - Math.min(targetVs * targetVs, targetSpdMs * targetSpdMs * 0.5)));
        const spdErr = targetHorizMs - horizSpd;
        const sinPitchFF = -clamp(targetHorizMs / Math.max(p.cruiseSpeedMs * 1.4, 1), 0, 0.78);
        const pitchFF = Math.asin(sinPitchFF) * RAD2DEG;
        ap.pitchInt = clamp(ap.pitchInt - spdErr * stepDt * 0.14, -12, 12);
        const targetPitchDeg = clamp(pitchFF - spdErr * 0.42 + ap.pitchInt, -45, 12);
        const pitchScale = Math.max(p.pitchRateDegS, 10);
        cmdPitch = clamp(((targetPitchDeg - this.pitchDeg) * 3.0 - this.pitchRate * 0.35) / pitchScale, -0.85, 0.85);

        // 3. Heading Hold via Direct Yaw + Wings Level
        const vtolYawAuth = this.getYawAuthority(this.iasMs, this.airspeedMs);
        const effVtolYawMax = Math.max(p.yawRateDegS * vtolYawAuth, 8);
        ap.hdgInt = clamp(ap.hdgInt + (Math.abs(hdgErr) < 15 ? hdgErr * stepDt * 0.15 : 0), -5, 5);
        const desiredYawRate = clamp(hdgErr * 1.2 + ap.hdgInt, -effVtolYawMax * 0.85, effVtolYawMax * 0.85);
        cmdYaw = clamp((desiredYawRate - this.yawRate * 0.3) / effVtolYawMax, -0.85, 0.85);
        const rollScale = Math.max(p.rollRateDegS, 10);
        cmdRoll = clamp((-this.rollDeg * 3.0 - this.rollRate * 0.35) / rollScale, -0.8, 0.8);
      } else {
        // --- Fixed-Wing Airliner Autopilot (IAS/Mach SPD + HDG + ALT Hold) ---
        const windVxAp = wind?.vx || 0;
        const windVzAp = wind?.vz || 0;
        const airVxAp = this.velocity.x - windVxAp * 0.6;
        const airVzAp = this.velocity.z - windVzAp * 0.6;
        const vAirAp = Math.max(Math.hypot(airVxAp, this.velocity.y, airVzAp), 35);

        const { isa: isaAp, mach: machAp, altThrustFactor: altThrustFactorAp, machThrustFactor: machThrustFactorAp } =
          this.getThrustFactors(this.position.y, vAirAp);
        const rhoAp = isaAp.rho;
        const deadEnginesAp =
          (this.emergency.engine1Failed || this.damage.engineFireL ? 1 : 0) +
          (this.damage.engineFireR ? 1 : 0);
        const engineMultAp = fuelOut || deadEnginesAp >= 2 ? 0.0 : deadEnginesAp === 1 ? 0.52 : 1.0;
        const maxAvailThrustN = p.maxThrustN * altThrustFactorAp * machThrustFactorAp * engineMultAp;

        // Compute target TAS from active IAS or MACH mode with automatic VMO & MMO envelope protection
        const { targetTasMs } = this.getApTargetTasInfo(this.position.y);

        const qAp = 0.5 * rhoAp * vAirAp * vAirAp;
        const { flapFrac: flapFracAp, clBoost: flapClAp, cdBoost: flapCdAp } = this.getFlapAero(this.flapAngleDeg);
        const stallAoaAp = 15.5 + flapFracAp * 3.0;
        const effStallIas = p.stallSpeedMs * massScale * (1 - flapFracAp * 0.24);
        const effStallTas = effStallIas / Math.max(isaAp.sqrtSigma, 0.35);
        const flightPathDegAp = Math.asin(clamp(this.velocity.y / Math.max(this.airspeedMs, 10), -1, 1)) * RAD2DEG;
        const bankCos = Math.max(Math.cos(clamp(this.rollDeg, -60, 60) * DEG2RAD), 0.5);

        // Exact equilibrium CL & AoA needed to sustain level flight at current airspeed, altitude, flaps & bank
        const clReq = clamp((massKg * 9.81) / Math.max(qAp * p.wingAreaM2 * bankCos, 1), 0.02, 2.2);
        const aoaTrimDeg = clamp(((clReq - p.cl0 - flapClAp) / p.clAlpha) * RAD2DEG, -6, stallAoaAp - 3.5);

        // Estimated aerodynamic drag at current configuration (including transonic wave drag)
        const cdWaveAp = this.getWaveDragCd(machAp);
        const betaApRad = this.sideslipDeg * DEG2RAD;
        const cdEst =
          p.cd0 +
          flapCdAp +
          this.gearPos * 0.022 +
          this.speedbrakePos * 0.075 +
          cdWaveAp +
          2.2 * betaApRad * betaApRad +
          p.inducedDragK * clReq * clReq;
        const dragEstN = qAp * p.wingAreaM2 * cdEst;

        // 1. Altitude Hold (Altitude-scheduled realistic climb rate + stall protection)
        const maxClimb = clamp(p.maxClimbRateMs * 0.78 * altThrustFactorAp, 3.5, 13.5);
        const maxDescent = clamp(p.maxClimbRateMs * 0.72, 6.0, 12.5);
        let targetVs = clamp(altErrM * 0.14, -maxDescent, maxClimb);

        const spdErr = targetTasMs - this.airspeedMs;
        // Stall & low-speed protection: never pitch up into a stall when slow
        if (targetVs > 0) {
          const minSafeSpd = effStallTas * 1.18;
          if (vAirAp < minSafeSpd) {
            targetVs = Math.min(targetVs, -1.5);
          } else if (vAirAp < effStallTas * 1.32) {
            const marginFrac = clamp((vAirAp - minSafeSpd) / Math.max(effStallTas * 0.14, 1), 0, 1);
            targetVs = Math.min(targetVs, maxClimb * marginFrac);
          }
          // When well below target speed, temper climb slightly so airspeed builds crisply
          if (spdErr > 8) {
            targetVs = Math.min(targetVs, maxClimb * clamp(1 - (spdErr - 8) * 0.018, 0.45, 1.0));
          }
        }

        const vsErr = targetVs - this.verticalSpeedMs;
        const targetFpaDeg = Math.asin(clamp(targetVs / Math.max(this.airspeedMs, 40), -0.22, 0.24)) * RAD2DEG;
        const maxSafePitch = Math.min(16, flightPathDegAp + stallAoaAp - 2.8);
        const minSafePitch = -12;

        const rawPitchTarget = targetFpaDeg + aoaTrimDeg + vsErr * 0.55 + ap.pitchInt;
        if (
          (rawPitchTarget > minSafePitch + 0.2 && rawPitchTarget < maxSafePitch - 0.2) ||
          (rawPitchTarget <= minSafePitch + 0.2 && vsErr > 0) ||
          (rawPitchTarget >= maxSafePitch - 0.2 && vsErr < 0)
        ) {
          const altTrimBias = Math.abs(altErrM) < 80 ? clamp(altErrM, -25, 25) * 0.025 : 0;
          ap.pitchInt = clamp(ap.pitchInt + (vsErr * 0.16 + altTrimBias) * stepDt, -8, 8);
        }
        const targetPitchDeg = clamp(targetFpaDeg + aoaTrimDeg + vsErr * 0.55 + ap.pitchInt, minSafePitch, maxSafePitch);

        const airAuthAp = clamp(this.iasMs / (p.stallSpeedMs * 0.75), 0.35, 1.0);
        const pitchScale = Math.max(p.pitchRateDegS * airAuthAp, 6);
        const desiredPitchRate = (targetPitchDeg - this.pitchDeg) * 2.2;
        cmdPitch = clamp((desiredPitchRate - this.pitchRate * 0.38) / pitchScale, -0.85, 0.85);

        // 2. Auto-Throttle (Exact Drag + Gravity Climb Feedforward + PI + Acceleration Damping)
        const cosAoa = Math.max(Math.cos(clamp(this.aoaDeg, -20, 25) * DEG2RAD), 0.75);
        const climbGravityN = massKg * 9.81 * Math.sin(flightPathDegAp * DEG2RAD);
        const reqThrustN = (dragEstN + climbGravityN) / cosAoa;
        const thrFF = maxAvailThrustN > 1 ? reqThrustN / maxAvailThrustN : 0;
        const maxAccel = Math.max(maxAvailThrustN / massKg, 0.5);
        const desiredAccel = clamp(spdErr * 0.38, -2.2, 2.2);
        const thrFb = (desiredAccel - ap.accelFilt * 0.35) / maxAccel;

        const rawThr = thrFF + thrFb + ap.thrInt;
        if ((rawThr > 0.002 && rawThr < 0.998) || (rawThr <= 0.002 && spdErr > 0) || (rawThr >= 0.998 && spdErr < 0)) {
          ap.thrInt = clamp(ap.thrInt + spdErr * stepDt * 0.035, -0.35, 0.35);
        }
        const desiredThr = clamp(thrFF + thrFb + ap.thrInt, 0.0, 1.0);
        this.throttle += (desiredThr - this.throttle) * clamp(stepDt * 3.0, 0, 1);

        // 3. Heading Hold (Speed-Scheduled Coordinated Bank + Roll Damping + Yaw Asymmetry Trim)
        const speedSafe = Math.max(this.airspeedMs, 35);
        if (Math.abs(hdgErr) < 12) {
          ap.hdgInt = clamp(ap.hdgInt + hdgErr * stepDt * 0.09, -3.5, 3.5);
        } else {
          ap.hdgInt *= Math.max(0, 1 - stepDt * 0.5);
        }
        const desiredYawRate = hdgErr * 0.45 + ap.hdgInt;
        const rawBank = Math.atan((desiredYawRate * DEG2RAD * speedSafe) / 9.81) * RAD2DEG;
        const targetBank = clamp(rawBank, -25, 25);

        const rollErr = targetBank - this.rollDeg;
        if (Math.abs(targetBank) < 24.5 || rollErr * ap.rollInt < 0) {
          ap.rollInt = clamp(ap.rollInt + rollErr * stepDt * 0.22, -8, 8);
        }
        const rollScale = Math.max(p.rollRateDegS * airAuthAp, 8);
        const desiredRollRate = rollErr * 2.2 + ap.rollInt;
        cmdRoll = clamp((desiredRollRate - this.rollRate * 0.35) / rollScale, -0.85, 0.85);

        // Yaw damper + asymmetry rejection (e.g., single-engine failure or turbulence yaw pull)
        const expectedBankYaw =
          Math.abs(this.rollDeg) > 0.01
            ? clamp(((9.81 * Math.tan(clamp(this.rollDeg, -65, 65) * DEG2RAD)) / speedSafe) * RAD2DEG, -24, 24)
            : 0;
        const yawDist = this.yawRate - expectedBankYaw;
        const fineHdgYaw = Math.abs(hdgErr) < 1.5 && Math.abs(this.rollDeg) < 2 ? hdgErr * 0.25 : 0;
        const yawAuthAp = this.getYawAuthority(this.iasMs, this.airspeedMs);
        const effYawMax = Math.max(p.yawRateDegS * yawAuthAp, 1.5);
        // Feedforward asymmetric rudder trim when one engine is failed so AP holds heading without banking into the dead engine
        const leftDeadAp = this.emergency.engine1Failed || this.damage.engineFireL;
        const rightDeadAp = this.damage.engineFireR;
        const asymTrimYaw =
          leftDeadAp && !rightDeadAp ? this.throttle * 2.4 : rightDeadAp && !leftDeadAp ? -this.throttle * 2.4 : 0;
        cmdYaw = clamp((asymTrimYaw + fineHdgYaw - yawDist * 0.85) / effYawMax, -0.95, 0.95);
      }
    } else {
      // Independent 3-Axis Stabilizer (安定面控制), Fly-By-Wire Auto-Trim & Independent Auto-Throttle (A/THR) when AP is OFF
      const fbw = this._fbw;
      if (this.stabilizer.pitchLock && Math.abs(input.pitch) < 0.05 && airborne) {
        const pitchErr = this.stabilizer.lockedPitchDeg - this.pitchDeg;
        cmdPitch = clamp(pitchErr * 0.16, -0.65, 0.65);
        fbw.captured = false;
      } else if (!p.vtol && airborne && !this.stall && this.aglM > 14 && Math.abs(this.rollDeg) < 42) {
        // Modern Airliner Fly-By-Wire Flight-Path Auto-Trim (Airbus Normal Law / B787 C*U):
        // Holds captured flight path angle / descent rate smoothly when stick is released,
        // eliminating wild V/S rollercoasters when adjusting throttle or extending flaps!
        const windVxF = wind?.vx || 0;
        const windVzF = wind?.vz || 0;
        const vAirF = Math.max(
          Math.hypot(this.velocity.x - windVxF * 0.6, this.velocity.y, this.velocity.z - windVzF * 0.6),
          35,
        );
        const curFpaDeg = Math.asin(clamp(this.velocity.y / Math.max(this.airspeedMs, 15), -1, 1)) * RAD2DEG;

        if (Math.abs(input.pitch) >= 0.05) {
          // Pilot is actively commanding pitch: release FBW capture and track current trajectory
          fbw.captured = false;
          fbw.releaseTimer = 0;
          fbw.targetFpaDeg = clamp(curFpaDeg, -12, 16);
          fbw.trimInt = 0;
        } else {
          fbw.releaseTimer += stepDt;
          if (!fbw.captured) {
            // Let short pitch-rate inertia settle (~0.28s) then capture the exact flight path angle!
            fbw.targetFpaDeg = clamp(curFpaDeg, -12, 16);
            if (fbw.releaseTimer >= 0.28 && Math.abs(this.pitchRate) < 1.0) {
              fbw.captured = true;
              fbw.trimInt = 0;
            }
          } else {
            const isaF = computeISA(this.position.y);
            const qF = 0.5 * isaF.rho * vAirF * vAirF;
            const { flapFrac: ffF, clBoost: fClF } = this.getFlapAero(this.flapAngleDeg);
            const stallAoaF = 15.5 + ffF * 3.0;
            const effStallIasF = p.stallSpeedMs * massScale * (1 - ffF * 0.24);
            const bankCosF = Math.max(Math.cos(clamp(this.rollDeg, -45, 45) * DEG2RAD), 0.65);

            // Exact equilibrium AoA at current speed, flap setting & bank angle
            const clReqF = clamp((massKg * 9.81) / Math.max(qF * p.wingAreaM2 * bankCosF, 1), 0.04, 2.1);
            const aoaTrimF = clamp(((clReqF - p.cl0 - fClF) / p.clAlpha) * RAD2DEG, -6, stallAoaF - 3.8);

            // Alpha-floor / low-speed protection: gently lower target FPA if nearing stall speed
            let effTargetFpa = fbw.targetFpaDeg;
            if (this.iasMs < effStallIasF * 1.14 && effTargetFpa > -3.0) {
              effTargetFpa = -3.0;
            }

            const fpaErr = clamp(effTargetFpa - curFpaDeg, -5, 5);
            const maxSafePitchF = Math.min(16, curFpaDeg + stallAoaF - 3.2);
            const minSafePitchF = -13;
            const rawPitchF = effTargetFpa + aoaTrimF + fpaErr * 0.85 + fbw.trimInt;
            if (
              (rawPitchF > minSafePitchF + 0.2 && rawPitchF < maxSafePitchF - 0.2) ||
              (rawPitchF <= minSafePitchF + 0.2 && fpaErr > 0) ||
              (rawPitchF >= maxSafePitchF - 0.2 && fpaErr < 0)
            ) {
              fbw.trimInt = clamp(fbw.trimInt + fpaErr * 0.28 * stepDt, -6, 6);
            }
            const targetPitchF = clamp(effTargetFpa + aoaTrimF + fpaErr * 0.85 + fbw.trimInt, minSafePitchF, maxSafePitchF);
            const airAuthF = clamp(this.iasMs / (p.stallSpeedMs * 0.75), 0.35, 1.0);
            const pitchScaleF = Math.max(p.pitchRateDegS * airAuthF * 0.62, 5);
            const desiredRateF = (targetPitchF - this.pitchDeg) * 1.9;
            cmdPitch = clamp((desiredRateF - this.pitchRate * 0.42) / pitchScaleF, -0.55, 0.55);
          }
        }
      } else {
        fbw.captured = false;
        fbw.trimInt = 0;
      }

      // Independent Auto-Throttle (A/THR) when full AP is OFF (airline standard hand-flown approach!)
      if (this.ap.autoThrottle && airborne && !p.vtol && !this.reverseThrust) {
        const ap = this._apState;
        const rawAccel = stepDt > 0.0005 ? (this.airspeedMs - ap.prevAirspeedMs) / stepDt : 0;
        ap.accelFilt += (clamp(rawAccel, -12, 12) - ap.accelFilt) * clamp(stepDt * 5, 0, 1);
        ap.prevAirspeedMs = this.airspeedMs;

        const windVxT = wind?.vx || 0;
        const windVzT = wind?.vz || 0;
        const vAirT = Math.max(
          Math.hypot(this.velocity.x - windVxT * 0.6, this.velocity.y, this.velocity.z - windVzT * 0.6),
          35,
        );
        const { isa: isaT, mach: machT, altThrustFactor: atfT, machThrustFactor: mtfT } =
          this.getThrustFactors(this.position.y, vAirT);
        const deadEnginesT =
          (this.emergency.engine1Failed || this.damage.engineFireL ? 1 : 0) +
          (this.damage.engineFireR ? 1 : 0);
        const engineMultT = fuelOut || deadEnginesT >= 2 ? 0.0 : deadEnginesT === 1 ? 0.52 : 1.0;
        const maxAvailThrustT = p.maxThrustN * atfT * mtfT * engineMultT;

        const { targetTasMs: targetTasT } = this.getApTargetTasInfo(this.position.y);

        const qT = 0.5 * isaT.rho * vAirT * vAirT;
        const { cdBoost: flapCdT } = this.getFlapAero(this.flapAngleDeg);
        const bankCosT = Math.max(Math.cos(clamp(this.rollDeg, -60, 60) * DEG2RAD), 0.5);
        const clReqT = clamp((massKg * 9.81) / Math.max(qT * p.wingAreaM2 * bankCosT, 1), 0.02, 2.2);
        const cdWaveT = this.getWaveDragCd(machT);
        const betaTRad = this.sideslipDeg * DEG2RAD;
        const cdEstT =
          p.cd0 +
          flapCdT +
          this.gearPos * 0.022 +
          this.speedbrakePos * 0.075 +
          cdWaveT +
          2.2 * betaTRad * betaTRad +
          p.inducedDragK * clReqT * clReqT;
        const dragEstT = qT * p.wingAreaM2 * cdEstT;

        const fpaDegT = Math.asin(clamp(this.velocity.y / Math.max(this.airspeedMs, 10), -1, 1)) * RAD2DEG;
        const cosAoaT = Math.max(Math.cos(clamp(this.aoaDeg, -20, 25) * DEG2RAD), 0.75);
        const climbGravityT = massKg * 9.81 * Math.sin(fpaDegT * DEG2RAD);
        const reqThrustT = (dragEstT + climbGravityT) / cosAoaT;
        const thrFFT = maxAvailThrustT > 1 ? reqThrustT / maxAvailThrustT : 0;
        const maxAccelT = Math.max(maxAvailThrustT / massKg, 0.5);
        const spdErrT = targetTasT - this.airspeedMs;
        const desiredAccelT = clamp(spdErrT * 0.36, -2.0, 2.0);
        const thrFbT = (desiredAccelT - ap.accelFilt * 0.35) / maxAccelT;

        const rawThrT = thrFFT + thrFbT + ap.thrInt;
        if ((rawThrT > 0.002 && rawThrT < 0.998) || (rawThrT <= 0.002 && spdErrT > 0) || (rawThrT >= 0.998 && spdErrT < 0)) {
          ap.thrInt = clamp(ap.thrInt + spdErrT * stepDt * 0.035, -0.35, 0.35);
        }
        const desiredThrT = clamp(thrFFT + thrFbT + ap.thrInt, 0.0, 1.0);
        this.throttle += (desiredThrT - this.throttle) * clamp(stepDt * 3.0, 0, 1);
      }

      if (this.stabilizer.headingLock && Math.abs(input.roll) < 0.05 && Math.abs(input.yaw) < 0.05) {
        const hdgErr = shortestAngleDiffDeg(this.stabilizer.lockedHeadingDeg, this.headingDeg);
        if (airborne) {
          const targetBank = clamp(hdgErr * 1.0, -20, 20);
          cmdRoll = clamp((targetBank - this.rollDeg) * 0.09, -0.65, 0.65);
        } else {
          cmdYaw = clamp(hdgErr * 0.08, -0.5, 0.5);
        }
      } else if (this.stabilizer.rollLock && Math.abs(input.roll) < 0.05 && airborne) {
        const rollErr = this.stabilizer.lockedRollDeg - this.rollDeg;
        cmdRoll = clamp(rollErr * 0.11, -0.65, 0.65);
      }
    }

    // Smooth actual control surface deflections for 3D visual animation (elevators, ailerons, rudder)
    const surfLerp = clamp(stepDt * 10, 0, 1);
    const yawAuthority = this.getYawAuthority(this.iasMs, this.airspeedMs);
    const visualYawDefl = airborne && !p.vtol ? clamp(cmdYaw, -1, 1) * yawAuthority : clamp(cmdYaw, -1, 1);
    this.ctrlPitch += (clamp(cmdPitch, -1, 1) - this.ctrlPitch) * surfLerp;
    this.ctrlRoll += (clamp(cmdRoll, -1, 1) - this.ctrlRoll) * surfLerp;
    this.ctrlYaw += (visualYawDefl - this.ctrlYaw) * surfLerp;

    // 4. Emergency turbulence / wind shear / engine failure asymmetry
    let turbPitch = 0;
    let turbRoll = 0;
    let turbYaw = 0;
    let extraDowndraft = 0;
    const tLevel = wind?.turbulence || 0;
    if (airborne && tLevel > 0.05) {
      const t = this._simTime;
      turbPitch = Math.sin(t * 2.3) * tLevel * 2.2;
      turbRoll = Math.cos(t * 1.9 + 1.1) * tLevel * 4.5;
      turbYaw = Math.sin(t * 1.3 + 2.4) * tLevel * 1.2;
    }
    if (this.emergency.active) {
      this.emergency.shearTimer += stepDt;
      if (this.emergency.type === 'wind_shear') {
        const pulse = Math.sin(this.emergency.shearTimer * 1.4);
        turbRoll += pulse * 8.5;
        turbPitch += Math.cos(this.emergency.shearTimer * 1.9) * 3.8;
        extraDowndraft = -4.5 * Math.max(0, pulse);
      }
    }

    // 4b. Asymmetric torque from single-engine failure / fire or jammed asymmetric flaps (single source, never double-counted)
    const leftEngDead = this.emergency.engine1Failed || this.damage.engineFireL;
    const rightEngDead = this.damage.engineFireR;
    if (leftEngDead && !rightEngDead) {
      turbYaw -= this.throttle * (airborne ? 2.4 : 0.8);
      turbRoll -= this.throttle * (airborne ? 1.8 : 0);
    } else if (rightEngDead && !leftEngDead) {
      turbYaw += this.throttle * (airborne ? 2.4 : 0.8);
      turbRoll += this.throttle * (airborne ? 1.8 : 0);
    }
    if (this.damage.flapsDamaged && airborne) {
      turbRoll += 3.2; // asymmetric jammed flap roll pull
    }

    // 5. Angular rates & orientation integration (with realistic aerodynamic sideslip coupling)
    const windVxPre = wind?.vx || 0;
    const windVzPre = wind?.vz || 0;
    let curBetaDeg = 0;
    let weathercockYaw = 0;
    let dihedralRoll = 0;
    if (airborne && !p.vtol) {
      const hRadPre = this.headingDeg * DEG2RAD;
      const airVxPre = this.velocity.x - windVxPre * 0.6;
      const airVzPre = this.velocity.z - windVzPre * 0.6;
      const horizAirPre = Math.hypot(airVxPre, airVzPre);
      if (horizAirPre > 12) {
        const fwdXPre = Math.sin(hRadPre);
        const fwdZPre = -Math.cos(hRadPre);
        const rightXPre = Math.cos(hRadPre);
        const rightZPre = Math.sin(hRadPre);
        const vFwdPre = airVxPre * fwdXPre + airVzPre * fwdZPre;
        const vLatPre = airVxPre * rightXPre + airVzPre * rightZPre;
        curBetaDeg = clamp(Math.atan2(vLatPre, Math.max(vFwdPre, 5)) * RAD2DEG, -30, 30);

        const slipBlend = clamp((horizAirPre - 15) / 25, 0, 1);
        const qFactor = clamp(this.iasMs / Math.max(p.takeoffSpeedMs, 65), 0.35, 2.4);
        // Cn_beta: vertical stabilizer weathercock restoring torque (swings nose back into airflow)
        const cnBetaRate = 0.38 * qFactor;
        weathercockYaw = clamp(curBetaDeg * cnBetaRate, -14, 14) * slipBlend;
        // Cl_beta: swept-wing dihedral effect (right rudder -> wind on left wing -> rolls right into rudder)
        const clBetaRate = 0.56 * clamp(qFactor, 0.5, 1.5);
        dihedralRoll = clamp(-curBetaDeg * clBetaRate, -14, 14) * slipBlend;
      }
    }

    let pitchAuthority = 1.0;
    let rollAuthority = 1.0;
    if (p.vtol) {
      // VTOL/drone resting on ground cannot tilt into the tarmac until lifting off
      pitchAuthority = this.onGround ? 0 : 1.0;
      rollAuthority = this.onGround ? 0 : 1.0;
    } else if (this.onGround) {
      // Fixed-wing on runway: zero pitch authority while stationary/taxiing;
      // elevator smoothly builds controlled rotation authority approaching Vr (~140-160 kt)
      const vrMin = p.takeoffSpeedMs * massScale * 0.65;
      const vrFull = p.takeoffSpeedMs * massScale * 0.94;
      const rawAuth = clamp((this.airspeedMs - vrMin) / Math.max(1, vrFull - vrMin), 0, 1);
      // Cap ground rotation speed to a smooth commercial airliner rate (~7.5 deg/s) to prevent sudden over-rotation
      const groundRateCap = clamp(7.5 / Math.max(p.pitchRateDegS, 1), 0.3, 0.55);
      pitchAuthority = rawAuth * groundRateCap;
      rollAuthority = 0;
    } else {
      const airAuth = clamp(this.iasMs / (p.stallSpeedMs * 0.75), 0.35, 1.0);
      // Realistic airliner inertia on manual controls; AP keeps full proportional authority
      pitchAuthority = airAuth * (this.ap.enabled ? 1.0 : 0.62);
      rollAuthority = airAuth * (this.ap.enabled ? 1.0 : 0.75);
    }

    // On ground, cannot push nose below level (0°) into the runway
    const effectiveCmdPitch =
      this.onGround && this.pitchDeg <= 0.05 && cmdPitch < 0 ? 0 : cmdPitch;
    const targetPitchRate =
      effectiveCmdPitch * p.pitchRateDegS * pitchAuthority + (this.onGround ? 0 : turbPitch);
    const targetRollRate =
      cmdRoll * p.rollRateDegS * rollAuthority + (this.onGround ? 0 : turbRoll + dihedralRoll);

    // Coordinated bank turn yaw rate + manual rudder + aerodynamic weathercock stability
    let bankTurnYaw = 0;
    if (airborne && Math.abs(this.rollDeg) > 0.01) {
      const speedSafe = Math.max(this.airspeedMs, 35);
      // Standard turn formula: omega = g * tan(bank) / V
      const omegaRad = (9.81 * Math.tan(clamp(this.rollDeg, -65, 65) * DEG2RAD)) / speedSafe;
      bankTurnYaw = clamp(omegaRad * RAD2DEG, -24, 24);
    }
    // Realistic ground steering: nosewheel tiller at taxi speeds (<25 kt), tapering smoothly to fine rudder alignment at takeoff/landing roll speeds
    let groundSteerRate = 0;
    if (this.onGround && this.groundSpeedMs > 0.3) {
      const taxiMaxDegS = p.vtol
        ? Math.min(p.yawRateDegS, 24)
        : clamp(p.yawRateDegS * 2.5, 9.5, 14.5);
      const rollMaxDegS = p.vtol ? taxiMaxDegS * 0.6 : clamp(p.yawRateDegS * 0.9, 3.2, 5.2);
      const lowRamp = clamp(this.groundSpeedMs / 6, 0, 1);
      const highTaper = clamp((this.groundSpeedMs - 14) / 30, 0, 1);
      const maxGndRate = taxiMaxDegS + (rollMaxDegS - taxiMaxDegS) * highTaper;
      groundSteerRate = cmdYaw * maxGndRate * lowRamp;
    }
    const targetYawRate = this.onGround
      ? groundSteerRate
      : bankTurnYaw + cmdYaw * p.yawRateDegS * yawAuthority + weathercockYaw + turbYaw;

    const damp = clamp(p.damping * stepDt, 0, 0.5);
    this.pitchRate += (targetPitchRate - this.pitchRate) * damp;
    this.rollRate += (targetRollRate - this.rollRate) * damp;
    this.yawRate += (targetYawRate - this.yawRate) * damp;

    // Auto-level tendency slightly when near level & no roll input (subtle dihedral stability)
    if (airborne && Math.abs(cmdRoll) < 0.02 && !this.stabilizer.rollLock && !this.ap.enabled) {
      this.rollRate -= clamp(this.rollDeg * 0.12, -3, 3) * stepDt * 3;
    }

    if (this.onGround && pitchAuthority <= 0.001) {
      // Stationary / low-speed taxi: wheels planted firmly on runway, level fuselage smoothly
      this.pitchRate = 0;
      this.pitchDeg = Math.max(0, this.pitchDeg - 14 * stepDt);
    } else {
      this.pitchDeg = clamp(this.pitchDeg + this.pitchRate * stepDt, this.onGround ? 0 : -55, this.onGround ? 18 : 55);
    }
    this.rollDeg = this.onGround
      ? this.rollDeg * Math.max(0, 1 - 6 * stepDt)
      : clamp(this.rollDeg + this.rollRate * stepDt, -75, 75);
    this.headingDeg = normalizeHeadingDeg(this.headingDeg + this.yawRate * stepDt);

    // 6. Aerodynamic forces (Thrust, Lift, Drag, Gravity) or VTOL physics
    const hRad = this.headingDeg * DEG2RAD;
    const pRad = this.pitchDeg * DEG2RAD;
    const rRad = this.rollDeg * DEG2RAD;

    const forward = new THREE.Vector3(
      Math.sin(hRad) * Math.cos(pRad),
      Math.sin(pRad),
      -Math.cos(hRad) * Math.cos(pRad),
    ).normalize();

    const windVx = wind?.vx || 0;
    const windVz = wind?.vz || 0;

    // Air-relative velocity
    const airVel = new THREE.Vector3(
      this.velocity.x - windVx * (this.onGround ? 0.15 : 0.6),
      this.velocity.y,
      this.velocity.z - windVz * (this.onGround ? 0.15 : 0.6),
    );
    const speed = airVel.length();
    this.airspeedMs = speed;
    this.groundSpeedMs = Math.hypot(this.velocity.x, this.velocity.z);

    // Engine spool lag & thrust calculation (accounting for single or dual damaged/burning engines and fuel exhaustion)
    const deadEngines =
      (this.emergency.engine1Failed || this.damage.engineFireL ? 1 : 0) +
      (this.damage.engineFireR ? 1 : 0);
    const engineMult = fuelOut || deadEngines >= 2 ? 0.0 : deadEngines === 1 ? 0.52 : 1.0;

    // Realistic jet engine spool-up/spool-down lag
    const spoolRate = p.vtol ? 8.0 : 1.15;
    this.effectiveThrottle += (this.throttle - this.effectiveThrottle) * clamp(stepDt * spoolRate, 0, 1);

    const targetN1 = fuelOut
      ? this.onGround ? 0 : clamp(this.iasMs * 0.14, 4, 14)
      : deadEngines >= 2
        ? 0
        : deadEngines === 1
          ? 22 + this.effectiveThrottle * 44
          : this.reverseThrust
            ? 25 + (0.4 + this.effectiveThrottle * 0.45) * 60
            : 22 + this.effectiveThrottle * 78;
    this.n1Pct += (targetN1 - this.n1Pct) * clamp(stepDt * 3.5, 0, 1);

    const { isa, mach: curMach, altThrustFactor, machThrustFactor } = this.getThrustFactors(this.position.y, speed);
    const rho = isa.rho;
    const iasCurMs = speed * isa.sqrtSigma;

    let netThrustN = 0;
    if (fuelOut) {
      netThrustN = 0;
    } else if (this.reverseThrust) {
      // Reverse thrust acts opposite to motion (~42% max thrust braking)
      netThrustN = -p.maxThrustN * 0.42 * (0.35 + this.effectiveThrottle * 0.65) * engineMult;
    } else if (p.vtol) {
      netThrustN = p.maxThrustN * this.effectiveThrottle * altThrustFactor * engineMult;
    } else {
      netThrustN = p.maxThrustN * this.effectiveThrottle * altThrustFactor * machThrustFactor * engineMult;
    }
    this.currentThrustN = netThrustN;

    // Real-time fuel consumption & emergency jettison (only active when fuelEnabled is ON and not actively refueling)
    if (this.fuelEnabled && !this.refueling?.active) {
      const burnKgPerSec = computeFuelFlowKgPerSec(this.spec, {
        effectiveThrottle: this.effectiveThrottle,
        currentThrustN: this.currentThrustN,
        altM: this.position.y,
        reverseThrust: this.reverseThrust,
        deadEngines,
        onGround: this.onGround,
        crashed: this.damage.crashed,
        fuelExhausted: fuelOut,
      });
      this.fuelFlowKgPerHr = burnKgPerSec * 3600;
      const burnConsumed = consumeFuelFromTanks(this.fuelTanks, burnKgPerSec * stepDt);
      this.fuelTanks = {
        leftKg: burnConsumed.leftKg,
        centerKg: burnConsumed.centerKg,
        rightKg: burnConsumed.rightKg,
      };
      this.fuelKg = burnConsumed.totalKg;

      if (this.fuelDumpActive) {
        if (this.onGround) {
          this.fuelDumpActive = false;
          this.fuelDumpRateKgPerHr = 0;
        } else {
          const minRemainKg = getDumpMinRemainKg(this.spec);
          if (this.fuelKg <= minRemainKg + 0.01) {
            this.fuelDumpActive = false;
            this.fuelDumpRateKgPerHr = 0;
            this.onFuelDumpAutoStop?.(minRemainKg);
          } else {
            const dumpStepKg = Math.min(
              (fuelSpec.dumpRateKgPerMin / 60) * stepDt,
              Math.max(0, this.fuelKg - minRemainKg),
            );
            const dumpConsumed = consumeFuelFromTanks(this.fuelTanks, dumpStepKg);
            this.fuelTanks = {
              leftKg: dumpConsumed.leftKg,
              centerKg: dumpConsumed.centerKg,
              rightKg: dumpConsumed.rightKg,
            };
            this.fuelKg = dumpConsumed.totalKg;
            this.fuelDumpRateKgPerHr = fuelSpec.dumpRateKgPerMin * 60;
          }
        }
      } else {
        this.fuelDumpRateKgPerHr = 0;
      }

      if (this.fuelKg <= 0.001) {
        this.fuelKg = 0;
        if (!this.fuelExhausted) {
          this.fuelExhausted = true;
          this.onFuelExhausted?.();
        }
      }
      this._updateFuelStatusFlags();
    } else {
      this.fuelFlowKgPerHr = 0;
      this.fuelDumpRateKgPerHr = 0;
      this.fuelDumpActive = false;
    }

    const accel = new THREE.Vector3(0, -9.81 + extraDowndraft, 0);
    let liftWeightRatio = 0;

    if (p.vtol) {
      // Smooth VTOL / drone flight model (respects fuel exhaustion when fuelEnabled is ON)
      const liftFactor = fuelOut ? 0 : this.effectiveThrottle * 1.85;
      const liftAcc = liftFactor * 9.81 * (this.fuelEnabled ? (p.massKg / Math.max(1, massKg)) : 1.0);
      accel.y += liftAcc * Math.cos(pRad) * Math.cos(rRad);
      const fwdSpeedTarget = fuelOut ? 0 : -Math.sin(pRad) * p.cruiseSpeedMs * 1.4;
      accel.x += (Math.sin(hRad) * fwdSpeedTarget - this.velocity.x) * (fuelOut ? 0.25 : 1.2);
      accel.z += (-Math.cos(hRad) * fwdSpeedTarget - this.velocity.z) * (fuelOut ? 0.25 : 1.2);
      accel.y += (-this.velocity.y) * (fuelOut ? 0.2 : 1.1);
      if (this.speedbrake) {
        accel.x -= this.velocity.x * 1.5;
        accel.z -= this.velocity.z * 1.5;
      }
      this.aoaDeg = 0;
      this.sideslipDeg = 0;
      this.lateralG = 0;
      this.stall = false;
    } else {
      // Fixed-wing airliner aerodynamics
      const q = 0.5 * rho * speed * speed; // dynamic pressure

      // True aerodynamic sideslip angle β between nose heading and horizontal air-relative velocity
      const horizAirSpdNow = Math.hypot(airVel.x, airVel.z);
      const fwdHorizX = Math.sin(hRad);
      const fwdHorizZ = -Math.cos(hRad);
      const rightHorizX = Math.cos(hRad);
      const rightHorizZ = Math.sin(hRad);
      let betaRad = 0;
      if (airborne && horizAirSpdNow > 10) {
        const vFwd = airVel.x * fwdHorizX + airVel.z * fwdHorizZ;
        const vLat = airVel.x * rightHorizX + airVel.z * rightHorizZ;
        betaRad = clamp(Math.atan2(vLat, Math.max(vFwd, 5)), -0.55, 0.55);
      }

      // Angle of attack between aircraft pitch & flight path angle
      const flightPathDeg = speed > 5 ? Math.asin(clamp(airVel.y / speed, -1, 1)) * RAD2DEG : this.pitchDeg;
      let aoaDeg = this.onGround ? this.pitchDeg : clamp(this.pitchDeg - flightPathDeg, -20, 28);
      this.aoaDeg = aoaDeg;

      const { flapFrac, clBoost: flapCl, cdBoost: cdFlaps } = this.getFlapAero(this.flapAngleDeg);
      const stallAoa = 15.5 + flapFrac * 3.0;
      const aoaRad = aoaDeg * DEG2RAD;

      // Ground effect: suppresses wingtip vortices within 1 wingspan of runway (+12% lift, -28% induced drag)
      const wingspanM = this.spec?.geometry?.targetWingspanMeters || 45;
      const hSpan = clamp(this.aglM / Math.max(wingspanM, 10), 0, 1);
      const groundEffect = (1 - hSpan) * (1 - hSpan);
      const liftGeMult = 1 + 0.12 * groundEffect;
      const inducedDragGeMult = 1 - 0.28 * groundEffect;

      // Lift coefficient with nonlinear Fowler flaps, ground effect & realistic stall drop-off
      let cl = (p.cl0 + flapCl + p.clAlpha * aoaRad) * liftGeMult;
      const effectiveStallIas = p.stallSpeedMs * massScale * (1 - flapFrac * 0.24);
      const isStalling = airborne && (aoaDeg > stallAoa || iasCurMs < effectiveStallIas * 0.96);
      if (aoaDeg > stallAoa) {
        cl *= Math.max(0.35, 1 - (aoaDeg - stallAoa) * 0.075);
      }
      this.stall = isStalling;

      // Drag coefficient (parasitic + induced + flaps + gear + speedbrake + transonic wave + sideslip drag)
      const cdGear = this.gearPos * 0.022;
      const cdSpdBrk = this.speedbrakePos * 0.075;
      const cdWave = this.getWaveDragCd(curMach);
      const cdSideslip = 2.2 * betaRad * betaRad;
      const cd = p.cd0 + cdFlaps + cdGear + cdSpdBrk + cdWave + cdSideslip + p.inducedDragK * cl * cl * inducedDragGeMult;

      const liftN = q * p.wingAreaM2 * cl;
      const dragN = q * p.wingAreaM2 * cd;

      // Thrust vector along nose
      accel.addScaledVector(forward, netThrustN / massKg);

      // Lift acts strictly perpendicular to air-relative velocity vector & banked by roll angle,
      // conserving mechanical energy so climbing naturally trades excess thrust/speed for altitude
      const liftAcc = liftN / massKg;
      liftWeightRatio = liftAcc / 9.81;
      this.gForce = clamp(liftWeightRatio, -1.5, 4.5);

      if (this.onGround || speed < 1.0) {
        accel.y += liftAcc * Math.cos(rRad) * Math.cos(pRad);
      } else {
        const horizAirSpd = horizAirSpdNow;
        const sinGamma = clamp(airVel.y / speed, -1, 1);
        const cosGamma = Math.sqrt(Math.max(0, 1 - sinGamma * sinGamma));
        let uhx = fwdHorizX;
        let uhz = fwdHorizZ;
        if (horizAirSpd > 0.5) {
          uhx = airVel.x / horizAirSpd;
          uhz = airVel.z / horizAirSpd;
        }
        const nUpX = -sinGamma * uhx;
        const nUpY = cosGamma;
        const nUpZ = -sinGamma * uhz;
        const nRightX = -uhz;
        const nRightZ = uhx;

        const cosR = Math.cos(rRad);
        const sinR = Math.sin(rRad);
        accel.x += liftAcc * (cosR * nUpX + sinR * nRightX);
        accel.y += liftAcc * (cosR * nUpY);
        accel.z += liftAcc * (cosR * nUpZ + sinR * nRightZ);
      }

      // Drag opposes air velocity
      if (speed > 0.5) {
        const dragAcc = dragN / massKg;
        accel.addScaledVector(airVel, -dragAcc / speed);
      }

      // Physical fuselage + vertical-fin aerodynamic sideforce (Cy_beta):
      // Rudder deflection produces real sideslip rather than magically snapping velocity to the nose!
      if (airborne && horizAirSpdNow > 10) {
        const cyBeta = 0.52;
        const sideForceN = -q * p.wingAreaM2 * cyBeta * betaRad;
        const sideAccel = clamp(sideForceN / massKg, -6.5, 6.5);
        accel.x += rightHorizX * sideAccel;
        accel.z += rightHorizZ * sideAccel;
        this.lateralG = clamp(-sideAccel / 9.81, -0.5, 0.5);
      } else {
        this.lateralG = 0;
      }

      // Stall nose-drop recovery torque
      if (isStalling && this.pitchDeg > -10) {
        this.pitchDeg -= 6.5 * stepDt;
      }
    }

    // Integrate velocity & position
    this.velocity.addScaledVector(accel, stepDt);

    // Clamp extreme overspeed gently via aerodynamic drag wall (VMO + 55kt / MMO + 0.08)
    const maxWallTas = p.vtol
      ? p.maxSpeedMs * 1.08
      : Math.min(
          ((this.getVmoKt() + 55) * KT_TO_MS) / Math.max(isa.sqrtSigma, 0.35),
          (this.getMmo() + 0.08) * isa.speedOfSound,
        );
    const curSpd = this.velocity.length();
    if (curSpd > maxWallTas) {
      this.velocity.multiplyScalar(maxWallTas / curSpd);
    }

    this.position.addScaledVector(this.velocity, stepDt);

    // 7. Ground / Runway contact & landing physics
    const groundElev = terrainHeightFn ? terrainHeightFn(this.position.x, this.position.z) : 0;
    const wheelOffset = 0.35; // Model bottom is already y = 0; runway surface sits at groundElev + 0.35
    const minY = groundElev + wheelOffset;

    this.wasOnGround = this.onGround;
    // Only stay clamped to the runway when actually below surface or rolling downward/level;
    // once lift exceeds weight (velocity.y > 0 && position.y > minY), allow silky-smooth continuous liftoff!
    const touchingGround =
      this.position.y <= minY ||
      (this.onGround && this.velocity.y <= 0 && this.position.y <= minY + 0.15);
    if (touchingGround) {
      const impactVs = this.velocity.y;
      this.position.y = minY;
      if (this.velocity.y < 0) {
        this.velocity.y = 0;
      }
      this.onGround = true;

      if (!this.wasOnGround && impactVs < -0.5) {
        const impactFpm = Math.round(impactVs * 196.85);
        this.lastTouchdownFpm = impactFpm;
        const absFpm = Math.abs(impactFpm);
        const absRoll = Math.abs(this.rollDeg);
        const impactSpd = this.airspeedMs;
        const gearReady = this.gearPos >= 0.75 && !this.damage.gearDamaged;
        const onPaved = isOnRunwayFn ? isOnRunwayFn(this.position.x, this.position.z) : true;

        // Auto-disengage AP, A/THR & fuel jettison upon touchdown
        if (this.fuelDumpActive) {
          this.fuelDumpActive = false;
          this.fuelDumpRateKgPerHr = 0;
        }
        if (this.ap.enabled) this.ap.enabled = false;
        if (this.ap.autoThrottle) {
          this.ap.autoThrottle = false;
          this.throttle = 0;
        }

        if (this.damageEnabled) {
          // 1. Steep nose-down dive into terrain -> immediate crash
          if (this.pitchDeg < -9 && impactSpd > 32) {
            this.triggerCrash(`低空俯冲撞地解体（俯仰 ${this.pitchDeg.toFixed(1)}° · 空速 ${Math.round(impactSpd * MS_TO_KT)} KT）`);
            return;
          }
          // 2. Wingtip / inverted high-bank impact -> immediate crash
          if (absRoll >= 24 && impactSpd > 26) {
            this.triggerCrash(`大坡度翼尖触地翻滚坠毁（滚转 ${this.rollDeg.toFixed(1)}°）`);
            return;
          }
          // 3. Catastrophic vertical impact (>= 1100 fpm) -> immediate structural breakup
          if (absFpm >= 1100) {
            this.triggerCrash(`高下降率硬着陆解体（下降率 ${impactFpm} fpm）`);
            return;
          }
          // 4. High-speed impact onto rough off-runway terrain
          if (!onPaved && impactSpd > 68 && !p.vtol) {
            this.triggerCrash(`跑道外粗糙地形高速迫降撞毁（${Math.round(impactSpd * MS_TO_KT)} KT）`);
            return;
          }
          // 5. Gear-up belly impact check
          if (!gearReady && !p.vtol) {
            if (absFpm >= 550 || impactSpd >= 100 || absRoll >= 12) {
              this.triggerCrash(`未放起落架高速触地坠毁（${Math.round(impactSpd * MS_TO_KT)} KT · ${impactFpm} fpm）`);
              return;
            }
            // Survivable emergency belly landing!
            this.applyDamage(28, '未放起落架机腹迫降刮擦', { sparks: true, shake: 0.75, fire: impactSpd > 65 });
          } else if (absFpm >= 610) {
            // 6. Hard landing damage (610..1099 fpm)
            const dmg = clamp(Math.round(((absFpm - 550) / 550) * 48 + 18), 20, 58);
            if (absFpm >= 860) {
              this.damage.gearDamaged = true;
            }
            // Slight realistic bounce recoil
            this.velocity.y = Math.min(3.5, Math.abs(impactVs) * 0.28);
            this.applyDamage(
              dmg,
              absFpm >= 860 ? `严重重着陆（${impactFpm} fpm · 起落架受损）` : `重着陆结构受损（${impactFpm} fpm）`,
              { sparks: true, shake: 0.7, fire: absFpm >= 950 },
            );
          } else if (this.fuelEnabled && this.overweightForLanding && absFpm >= 420 && absFpm < 610) {
            this.applyDamage(
              12,
              `超最大着陆重量重着陆 (OVERWEIGHT ${Math.round(this.grossMassKg / 1000)}t · ${impactFpm} fpm)`,
              { sparks: true, shake: 0.45 },
            );
          } else if (this.onTouchdown) {
            this.onTouchdown(this.lastTouchdownFpm);
          }
        } else if (this.onTouchdown) {
          this.onTouchdown(this.lastTouchdownFpm);
        }
      }

      // Ground rolling & wheel alignment
      const fwdHorizX = Math.sin(hRad);
      const fwdHorizZ = -Math.cos(hRad);
      let fwdSpeed = this.velocity.x * fwdHorizX + this.velocity.z * fwdHorizZ;

      const onPaved = isOnRunwayFn ? isOnRunwayFn(this.position.x, this.position.z) : true;
      const bellyScraping = this.gearPos < 0.75 && !p.vtol;

      // Rolling resistance + brakes + speedbrake + belly scrape + rough off-runway drag
      const brakeDecel =
        (this.brakes ? 7.8 : 0.45) +
        this.speedbrakePos * 2.2 +
        (bellyScraping ? 9.5 : 0) +
        (this.damage.gearDamaged ? 3.2 : 0) +
        (!onPaved ? 2.8 : 0);

      // Continuous physical wear while scraping belly or speeding on rough terrain off-runway
      if (this.damageEnabled && Math.abs(fwdSpeed) > 12) {
        if (bellyScraping) {
          this.applyDamage(7.5 * stepDt, '机腹高速摩擦地面受损', { sparks: true, shake: 0.25 });
        } else if (!onPaved && Math.abs(fwdSpeed) > 45 && !p.vtol) {
          if (Math.abs(fwdSpeed) > 74) {
            this.triggerCrash(`高速冲出跑道撞毁（${Math.round(Math.abs(fwdSpeed) * MS_TO_KT)} KT）`);
            return;
          }
          this.applyDamage(14 * stepDt, '冲出跑道崎岖地面起落架受损', { sparks: false, shake: 0.35 });
        }
      }

      // Tailstrike detection during aggressive rotation on runway
      this.damage._tailStrikeCooldown = Math.max(0, this.damage._tailStrikeCooldown - stepDt);
      if (this.damageEnabled && !p.vtol && this.pitchDeg > 14.5 && fwdSpeed > 42 && this.damage._tailStrikeCooldown <= 0) {
        this.damage.tailStrike = true;
        this.damage._tailStrikeCooldown = 3.0;
        this.applyDamage(18, `起飞拉杆过猛机尾擦地 (Tailstrike ${this.pitchDeg.toFixed(1)}°)`, { sparks: true, shake: 0.55 });
      }
      if (fwdSpeed > 0.1) {
        fwdSpeed = Math.max(0, fwdSpeed - brakeDecel * stepDt);
      } else if (fwdSpeed < -0.1) {
        fwdSpeed = Math.min(0, fwdSpeed + brakeDecel * stepDt);
      } else if (this.brakes || (!this.reverseThrust && this.throttle < 0.05)) {
        fwdSpeed = 0;
      }

      // Keep aircraft tracking its nosewheel heading on the runway
      this.velocity.x = fwdHorizX * fwdSpeed;
      this.velocity.z = fwdHorizZ * fwdSpeed;

      // Prevent rotation until near liftoff speed for airliners; gently settle nosewheel if stick released while still heavy
      if (!p.vtol && fwdSpeed < p.takeoffSpeedMs * 0.65 && this.pitchDeg > 1.5) {
        this.pitchDeg = Math.max(0, this.pitchDeg - 12 * stepDt);
      } else if (!p.vtol && cmdPitch <= 0.05 && this.pitchDeg > 0.2 && liftWeightRatio < 0.85) {
        this.pitchDeg = Math.max(0, this.pitchDeg - 4.5 * (1 - liftWeightRatio) * stepDt);
      }
    } else {
      this.onGround = false;
    }

    // 8. Update final telemetry & alerts
    this.altitudeM = this.position.y;
    this.aglM = Math.max(0, this.position.y - minY);
    this.verticalSpeedMs = this.velocity.y;
    this.groundSpeedMs = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.onGround && this.groundSpeedMs < 0.5) {
      this.airspeedMs = this.groundSpeedMs;
    } else {
      const windFactor = this.onGround ? 0.15 : 0.6;
      this.airspeedMs = Math.hypot(
        this.velocity.x - windVx * windFactor,
        this.velocity.y,
        this.velocity.z - windVz * windFactor,
      );
    }
    const finalIsa = computeISA(this.altitudeM);
    this.iasMs = this.airspeedMs * finalIsa.sqrtSigma;
    this.mach = this.airspeedMs / finalIsa.speedOfSound;
    if (!this.onGround && !p.vtol) {
      const fWindX = this.velocity.x - windVx * 0.6;
      const fWindZ = this.velocity.z - windVz * 0.6;
      const fHoriz = Math.hypot(fWindX, fWindZ);
      if (fHoriz > 10) {
        const fhRad = this.headingDeg * DEG2RAD;
        const vFwdF = fWindX * Math.sin(fhRad) - fWindZ * Math.cos(fhRad);
        const vLatF = fWindX * Math.cos(fhRad) + fWindZ * Math.sin(fhRad);
        this.sideslipDeg = clamp(Math.atan2(vLatF, Math.max(vFwdF, 5)) * RAD2DEG, -30, 30);
      } else {
        this.sideslipDeg = 0;
      }
    } else {
      this.sideslipDeg = 0;
      this.lateralG = 0;
    }
    const iasKt = this.iasMs * MS_TO_KT;

    // Altitude- & configuration-dependent overspeed thresholds (IAS: VFE / VLE / VMO / MMO)
    const lims = this.getSpeedLimits(this.altitudeM);
    this.overspeedLimitKt = Math.round(lims.activeLimitKt);
    this.overspeed = !this.onGround && iasKt > lims.activeLimitKt;
    if (this.overspeed) {
      this.overspeedReason = lims.activeReason;
      if (lims.activeReason === 'VFE') {
        this.overspeedMessage = `襟翼超速 FLAP OVERSPEED (${Math.round(this.flapAngleDeg)}°限速 ${this.overspeedLimitKt} KT · 按V收襟翼)`;
      } else if (lims.activeReason === 'VLE') {
        this.overspeedMessage = `起落架超速 GEAR OVERSPEED (限速 ${this.overspeedLimitKt} KT · 按G收起落架)`;
      } else if (lims.activeReason === 'MMO') {
        this.overspeedMessage = `马赫超速 OVERSPEED (MMO M${lims.mmo.toFixed(2)} · 限速 ${this.overspeedLimitKt} KIAS)`;
      } else {
        this.overspeedMessage = `超速告警 OVERSPEED (VMO 限速 ${this.overspeedLimitKt} KIAS)`;
      }
    } else {
      this.overspeedReason = '';
      this.overspeedMessage = '';
    }

    // GPWS Terrain Pull Up warning: low AGL + high sink rate & gear not configured or diving steep
    this.terrainWarning =
      !this.onGround &&
      this.aglM < 180 &&
      ((this.verticalSpeedMs < -8.5 && this.aglM < 160) ||
        (this.aglM < 90 && !this.gearDown && this.verticalSpeedMs < -3.5));

    // 9. In-Flight Real-World Aerodynamic & Structural Overload Checks (based on IAS & Mach with safety margins above warning)
    if (this.damageEnabled && !this.onGround && !p.vtol) {
      // Flap overspeed damage (Vfe + 20 KT margin)
      const vfeDmgKt = this.flapAngleDeg >= 10 ? this.getVfeKt(this.flapAngleDeg) + 20 : Infinity;
      if (this.flapAngleDeg >= 10 && iasKt > vfeDmgKt && !this.damage.flapsDamaged) {
        this.damage._flapOverTimer += stepDt;
        if (this.damage._flapOverTimer > 3.0) {
          this.damage.flapsDamaged = true;
          this.applyDamage(16, `襟翼超速气动过载卡阻受损 (Vfe ${Math.round(vfeDmgKt - 20)}KT 超限)`, { shake: 0.55 });
        }
      } else {
        this.damage._flapOverTimer = Math.max(0, this.damage._flapOverTimer - stepDt);
      }

      // Landing gear overspeed damage (Vle + 25 KT margin)
      const vleDmgKt = this.getVleKt() + 25;
      if (this.gearPos > 0.55 && iasKt > vleDmgKt && !this.damage.gearDamaged) {
        this.damage._gearOverTimer += stepDt;
        if (this.damage._gearOverTimer > 3.5) {
          this.damage.gearDamaged = true;
          this.applyDamage(14, `起落架超速气动受损 (Vle ${Math.round(this.getVleKt())}KT 超限)`, { shake: 0.45 });
        }
      } else {
        this.damage._gearOverTimer = Math.max(0, this.damage._gearOverTimer - stepDt);
      }

      // Airframe Vne/Mne overspeed structural flutter & breakup (+35 KIAS above VMO or +0.05 Mach above MMO)
      if (iasKt > lims.vmoKt + 35 || this.mach > lims.mmo + 0.05) {
        this.applyDamage(14 * stepDt, '空中严重超速气动解体 (VMO/MMO 严重超限)', { shake: 0.3 });
      }

      // High-G structural spar overload (airliner limit +3.5G / -1.2G)
      if (this.gForce > 3.5 || this.gForce < -1.2) {
        this.applyDamage(22 * stepDt, `过载超限机翼结构受损 (${this.gForce.toFixed(1)}G)`, { shake: 0.4 });
      }
    }
  }

  /** Applies current position & YXZ aviation Euler angles to a Three.js Object3D. */
  applyToMesh(mesh) {
    mesh.position.copy(this.position);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.y = -this.headingDeg * DEG2RAD;
    mesh.rotation.x = this.pitchDeg * DEG2RAD;
    mesh.rotation.z = -this.rollDeg * DEG2RAD;
  }
}
