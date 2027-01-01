import { FLAP_DETENTS_DEG, computeISA } from '../aircraft/FlightPhysics.js';
import { formatFuelWeight, formatEndurance } from '../aircraft/FuelSystem.js';
import { computeTakeoffVSpeeds } from '../audio/CockpitVoice.js';
import { DEG2RAD, M_TO_FT, MS_TO_KT, clamp, dirXZToHeading, normalizeHeadingDeg } from '../world/geo.js';
import { formatDateTimeWithOffset, formatUtcOffsetLabel } from '../world/SolarTime.js';

const WEATHER_LABELS = {
  clear: '晴天',
  overcast: '阴天',
  rain: '雨天',
  snow: '雪天',
  wind: '大风',
};

const TIME_LABELS = {
  dawn: '黎明',
  day: '白天',
  dusk: '黄昏',
  night: '夜晚',
};

const CAMERA_LABELS = {
  chase: '尾随视角',
  orbit: '环绕视角',
  cockpit: '驾驶舱',
};

const SCENARIO_LABELS = {
  takeoff: '跑道起飞',
  low_cruise: '低空巡航',
  cruise: '高空巡航',
  approach: '进近着陆',
  emergency: '突发险情',
  pattern: '三边起落',
};

const APPROACH_SUB_LABELS = {
  final_ils: '五边直飞 ILS',
  downwind_pattern: '三边起落',
  radar_vector_30: '30°雷达切入',
  base_entry: '四边切入',
  crosswind_circling: '强侧风·盘旋换端',
};

/**
 * Renders and wires all cockpit UI elements:
 * - Top-Left Flight Telemetry & System Status display (Flaps angle, Gear status, Engine thrust, etc.)
 * - Bottom 5-Panel Instrument Deck (left to right):
 *   1. 水平仪 (Artificial Horizon / Attitude Indicator)
 *   2. 机载导航 (Airborne Navigation Display / ND with NPC traffic & ILS)
 *   3. 控制面板 (Throttle, Flaps, Speedbrake, Brakes, Gear, Reverse Thrust + shortcuts)
 *   4. AP面板 (Single toggle button with top-left yellow LED + HDG / ALT / SPD settings)
 *   5. 安定面控制 (Pitch Lock, Heading Lock, Roll Lock)
 */
export class InstrumentsUI {
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.ndRangeKm = 25;
    this.showNpcTags = true;

    this._cacheElements();
    this._bindControls();
    this._setupCanvases();
  }

  _cacheElements() {
    // Top-left telemetry elements
    this.elAcftBadge = document.getElementById('hud-acft-badge');
    this.elAirportBadge = document.getElementById('hud-airport-badge');
    this.elScenarioBadge = document.getElementById('hud-scenario-badge');
    this.elCameraBadge = document.getElementById('hud-camera-badge');
    this.elTzLabel = document.getElementById('tel-tz-label');
    this.elTimeLocal = document.getElementById('tel-time-local');
    this.elTimeUtc = document.getElementById('tel-time-utc');
    this.elSimSlowerBtn = document.getElementById('btn-sim-slower');
    this.elSimRateBtn = document.getElementById('btn-sim-rate');
    this.elSimFasterBtn = document.getElementById('btn-sim-faster');

    this.elIas = document.getElementById('tel-ias');
    this.elIasKmh = document.getElementById('tel-ias-kmh');
    this.elIasSub = document.getElementById('tel-ias-sub');
    this.elAlt = document.getElementById('tel-alt');
    this.elAltSub = document.getElementById('tel-alt-sub');
    this.elVs = document.getElementById('tel-vs');
    this.elHdg = document.getElementById('tel-hdg');
    this.elAtt = document.getElementById('tel-att');
    this.elAoa = document.getElementById('tel-aoa');

    this.elFlapsVal = document.getElementById('sys-flaps-val');
    this.elFlapsBar = document.getElementById('sys-flaps-bar');
    this.elGearVal = document.getElementById('sys-gear-val');
    this.elGearDots = [
      document.getElementById('gear-dot-n'),
      document.getElementById('gear-dot-l'),
      document.getElementById('gear-dot-r'),
    ];
    this.elEngMode = document.getElementById('sys-eng-mode');
    this.elEngDetail = document.getElementById('sys-eng-detail');
    this.elEngBar = document.getElementById('sys-eng-bar');
    this.elSpdBrkVal = document.getElementById('sys-spdbrk-val');
    this.elBrkVal = document.getElementById('sys-brk-val');
    this.elWeatherVal = document.getElementById('sys-weather-val');
    this.elNpcCount = document.getElementById('sys-npc-count');
    this.elStructVal = document.getElementById('sys-struct-val');
    this.elStructBar = document.getElementById('sys-struct-bar');
    this.elFuelVal = document.getElementById('sys-fuel-val');
    this.elFuelFlowLbl = document.getElementById('sys-fuel-flow-lbl');
    this.elFuelDetail = document.getElementById('sys-fuel-detail');
    this.elFuelBar = document.getElementById('sys-fuel-bar');
    this.elFuelTanks = document.getElementById('sys-fuel-tanks');

    this.elCrashOverlay = document.getElementById('crash-overlay');
    this.elCrashCause = document.getElementById('crash-cause-text');
    this.elCsSpeed = document.getElementById('cs-speed');
    this.elCsVs = document.getElementById('cs-vs');
    this.elCsAtt = document.getElementById('cs-att');
    this.elCsGear = document.getElementById('cs-gear');
    this.elCrashEvents = document.getElementById('crash-events-list');

    this.elAlertBanner = document.getElementById('alert-banner');
    this.elRaCallout = document.getElementById('ra-callout-banner');
    this.elEmergencyBox = document.getElementById('emergency-box');
    this.elEmergencyTitle = document.getElementById('emergency-title');
    this.elEmergencyDesc = document.getElementById('emergency-desc');
    this.elToast = document.getElementById('sim-toast');

    // Top-right ILS & 5-Leg Landing Aid elements
    this.elLaPanel = document.getElementById('landing-aid-panel');
    this.elLaReopenBtn = document.getElementById('btn-landing-aid-reopen');
    this.elLaFmaLoc = document.getElementById('la-fma-loc');
    this.elLaFmaGs = document.getElementById('la-fma-gs');
    this.elLaRwyBadge = document.getElementById('la-rwy-badge');
    this.elLaIlsBtn = document.getElementById('btn-la-ils');
    this.elLaEndBtn = document.getElementById('btn-la-end');
    this.elLaSideBtn = document.getElementById('btn-la-side');
    this.elLa3dBtn = document.getElementById('btn-la-3d');
    this.elLaCloseBtn = document.getElementById('btn-la-close');
    this.elLaSteps = Array.from(document.querySelectorAll('#la-phase-bar .la-step'));
    this.elLaDirectiveBox = document.getElementById('la-directive-box');
    this.elLaHeadline = document.getElementById('la-headline');
    this.elLaSubadvice = document.getElementById('la-subadvice');
    this.elLaLocDiamond = document.getElementById('la-loc-diamond');
    this.elLaLocVal = document.getElementById('la-loc-val');
    this.elLaGsDiamond = document.getElementById('la-gs-diamond');
    this.elLaGsVal = document.getElementById('la-gs-val');
    this.elLaPapiDots = [0, 1, 2, 3].map((i) => document.getElementById(`la-papi-${i}`));
    this.elLaPapiTxt = document.getElementById('la-papi-txt');
    this.elLaWindWca = document.getElementById('la-wind-wca');
    this.elLaMetricLbl = document.getElementById('la-metric-lbl');
    this.elLaMetricVal = document.getElementById('la-metric-val');
    this.elLaTurnVal = document.getElementById('la-turn-val');
    this.elLaCardSpd = document.getElementById('la-card-spd');
    this.elLaPSpd = document.getElementById('la-p-spd');
    this.elLaPSpdHint = document.getElementById('la-p-spd-hint');
    this.elLaCardVs = document.getElementById('la-card-vs');
    this.elLaPVs = document.getElementById('la-p-vs');
    this.elLaPVsHint = document.getElementById('la-p-vs-hint');
    this.elLaCardFlaps = document.getElementById('la-card-flaps');
    this.elLaPFlaps = document.getElementById('la-p-flaps');
    this.elLaPFlapsHint = document.getElementById('la-p-flaps-hint');
    this.elLaCardGear = document.getElementById('la-card-gear');
    this.elLaPGear = document.getElementById('la-p-gear');
    this.elLaPGearHint = document.getElementById('la-p-gear-hint');
    this.elLaTrimVal = document.getElementById('la-trim-val');
    this.elLaStabLoc = document.getElementById('la-st-loc');
    this.elLaStabGs = document.getElementById('la-st-gs');
    this.elLaStabSpd = document.getElementById('la-st-spd');
    this.elLaStabVs = document.getElementById('la-st-vs');
    this.elLaStabCfg = document.getElementById('la-st-cfg');
    this.elLaStabBadge = document.getElementById('la-stab-badge');
    this.elLaSyncApBtn = document.getElementById('btn-la-sync-ap');
    this.elLaToggleRefBtn = document.getElementById('btn-la-toggle-ref');
    this.elLaRefDrawer = document.getElementById('la-ref-drawer');
    this.elLaRefTbody = document.getElementById('la-ref-tbody');
    this.elLaRefTips = document.getElementById('la-ref-tips');
    this._lastRefSignature = '';

    // Bottom instruments
    this.horizonCanvas = document.getElementById('horizon-canvas');
    this.horizonCtx = this.horizonCanvas.getContext('2d');
    this.elPitchMini = document.getElementById('ai-pitch-val');
    this.elRollMini = document.getElementById('ai-roll-val');

    this.ndCanvas = document.getElementById('nd-canvas');
    this.ndCtx = this.ndCanvas.getContext('2d');
    this.elNdZoomOut = document.getElementById('nd-zoom-out');
    this.elNdZoomIn = document.getElementById('nd-zoom-in');
    this.elNdRangeVal = document.getElementById('nd-range-val');
    this.elNdInfo = document.getElementById('nd-dest-info');
    this.elNdNearby = document.getElementById('nd-nearby-info');

    // Control panel elements
    this.elThrottleSlider = document.getElementById('ctrl-throttle-slider');
    this.elThrottleFill = document.getElementById('ctrl-throttle-fill');
    this.elThrottlePct = document.getElementById('ctrl-throttle-pct');

    this.elFlapsDeg = document.getElementById('ctrl-flaps-deg');
    this.elFlapsUpBtn = document.getElementById('btn-flaps-up');
    this.elFlapsDnBtn = document.getElementById('btn-flaps-dn');
    this.elSpdBrkBtn = document.getElementById('btn-spdbrk');
    this.elBrakesBtn = document.getElementById('btn-brakes');
    this.elGearBtn = document.getElementById('btn-gear');
    this.elRevBtn = document.getElementById('btn-reverse');
    this.elCockpitLightBtn = document.getElementById('btn-cockpit-light');
    this.elCtrlFuelStrip = document.getElementById('ctrl-fuel-strip');
    this.elCtrlFuelBar = document.getElementById('ctrl-fuel-bar');
    this.elCtrlFuelPct = document.getElementById('ctrl-fuel-pct');
    this.elFuelDumpBtn = document.getElementById('btn-fuel-dump');
    this.elCtrlDumpStatus = document.getElementById('ctrl-dump-status');

    // AP panel elements
    this.elApToggleBtn = document.getElementById('btn-ap-toggle');
    this.elApLed = document.getElementById('ap-yellow-led');
    this.elAthrToggleBtn = document.getElementById('btn-athr-toggle');
    this.elAthrLed = document.getElementById('athr-led');
    this.elApFmaStatus = document.getElementById('ap-fma-status');
    this.elApHdgVal = document.getElementById('ap-hdg-val');
    this.elApAltVal = document.getElementById('ap-alt-val');
    this.elApAltM = document.getElementById('ap-alt-m');
    this.elApSpdModeBtn = document.getElementById('btn-ap-spd-mode');
    this.elApSpdVal = document.getElementById('ap-spd-val');
    this.elApSpdUnit = document.getElementById('ap-spd-unit');
    this.elApSpdSub = document.getElementById('ap-spd-sub');
    this.elApSpdStepBtns = {
      dnLg: document.getElementById('ap-spd-dn-lg'),
      dnSm: document.getElementById('ap-spd-dn-sm'),
      upSm: document.getElementById('ap-spd-up-sm'),
      upLg: document.getElementById('ap-spd-up-lg'),
    };

    // Stabilizer panel elements
    this.elStabPitchBtn = document.getElementById('btn-stab-pitch');
    this.elStabHdgBtn = document.getElementById('btn-stab-hdg');
    this.elStabRollBtn = document.getElementById('btn-stab-roll');
    this.elStabPitchVal = document.getElementById('stab-pitch-val');
    this.elStabHdgVal = document.getElementById('stab-hdg-val');
    this.elStabRollVal = document.getElementById('stab-roll-val');

    // Cockpit overlay frame & 3D NPC label layer
    this.elCockpitFrame = document.getElementById('cockpit-frame');
    this.elNpcLabelLayer = document.getElementById('npc-label-layer');
    this._npcLabelNodes = new Map();
  }

  _setupCanvases() {
    const setupHiDPI = (canvas, w, h) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return { w, h };
    };
    this.aiSize = setupHiDPI(this.horizonCanvas, 176, 152);
    this.ndSize = setupHiDPI(this.ndCanvas, 214, 146);
  }

  _bindControls() {
    // Quick top-left Menu / Camera / Sim Rate buttons
    document.getElementById('btn-open-menu')?.addEventListener('click', () => this.callbacks.onOpenMenu());
    document.getElementById('btn-cycle-cam')?.addEventListener('click', () => this.callbacks.onCycleCamera());
    this.elSimSlowerBtn?.addEventListener('click', () => this.callbacks.onStepSimRate?.(-1));
    this.elSimRateBtn?.addEventListener('click', () => this.callbacks.onCycleSimRate?.());
    this.elSimFasterBtn?.addEventListener('click', () => this.callbacks.onStepSimRate?.(1));
    document.getElementById('btn-crash-retry')?.addEventListener('click', () => this.callbacks.onCrashRetry());
    document.getElementById('btn-crash-menu')?.addEventListener('click', () => {
      this.hideCrashReport();
      this.callbacks.onOpenMenu();
    });

    // ND +/- zoom controls
    this.ndRanges = [5, 10, 25, 50, 100, 200];
    this._applyNdRangeIndex = (idx, notify = false) => {
      const clamped = clamp(idx, 0, this.ndRanges.length - 1);
      this.ndRangeKm = this.ndRanges[clamped];
      if (this.elNdRangeVal) this.elNdRangeVal.textContent = `${this.ndRangeKm} km`;
      if (this.elNdZoomIn) this.elNdZoomIn.disabled = clamped === 0;
      if (this.elNdZoomOut) this.elNdZoomOut.disabled = clamped === this.ndRanges.length - 1;
      if (notify) this.callbacks.onNdRangeChange?.(this.ndRangeKm);
    };
    this.elNdZoomIn?.addEventListener('click', () => {
      this._applyNdRangeIndex(this.ndRanges.indexOf(this.ndRangeKm) - 1, true);
    });
    this.elNdZoomOut?.addEventListener('click', () => {
      this._applyNdRangeIndex(this.ndRanges.indexOf(this.ndRangeKm) + 1, true);
    });
    this._applyNdRangeIndex(this.ndRanges.indexOf(this.ndRangeKm), false);

    // Control Panel: Throttle slider
    this.elThrottleSlider?.addEventListener('input', (e) => {
      this.callbacks.onSetThrottle(Number(e.target.value) / 100);
    });

    // Control Panel: Buttons
    this.elFlapsUpBtn?.addEventListener('click', () => this.callbacks.onStepFlaps(-1));
    this.elFlapsDnBtn?.addEventListener('click', () => this.callbacks.onStepFlaps(1));
    this.elSpdBrkBtn?.addEventListener('click', () => this.callbacks.onToggleSpeedbrake());
    this.elBrakesBtn?.addEventListener('click', () => this.callbacks.onToggleBrakes());
    this.elGearBtn?.addEventListener('click', () => this.callbacks.onToggleGear());
    this.elRevBtn?.addEventListener('click', () => this.callbacks.onToggleReverse());
    this.elCockpitLightBtn?.addEventListener('click', () => this.callbacks.onToggleCockpitLight?.());
    this.elFuelDumpBtn?.addEventListener('click', () => this.callbacks.onToggleFuelDump?.());

    // AP Panel: Single toggle button (with top-left yellow LED) + Independent A/THR + Route LNAV/VNAV + IAS/MACH C/O
    this.elApToggleBtn?.addEventListener('click', () => this.callbacks.onToggleAp());
    this.elAthrToggleBtn?.addEventListener('click', () => this.callbacks.onToggleAutoThrottle?.());
    this.elApSpdModeBtn?.addEventListener('click', () => this.callbacks.onToggleApSpeedMode?.());

    // AP Panel: HDG / ALT / SPD step buttons
    document.querySelectorAll('[data-ap-adjust]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [field, deltaStr] = btn.dataset.apAdjust.split(':');
        if (deltaStr === 'sync') {
          this.callbacks.onSyncApField(field);
        } else {
          this.callbacks.onAdjustAp(field, Number(deltaStr));
        }
      });
    });

    // Stabilizer Panel: 3 Lock Buttons
    this.elStabPitchBtn?.addEventListener('click', () => this.callbacks.onToggleStabilizer('pitch'));
    this.elStabHdgBtn?.addEventListener('click', () => this.callbacks.onToggleStabilizer('heading'));
    this.elStabRollBtn?.addEventListener('click', () => this.callbacks.onToggleStabilizer('roll'));

    // Top-right Landing Aid Controls (open/hide panel does NOT turn off 3D route or ILS!)
    this.elLaReopenBtn?.addEventListener('click', () => this.callbacks.onToggleLandingPanel?.());
    this.elLaCloseBtn?.addEventListener('click', () => this.callbacks.onToggleLandingPanel?.());
    this.elLaIlsBtn?.addEventListener('click', () => this.callbacks.onToggleLandingAid?.());
    this.elLa3dBtn?.addEventListener('click', () => this.callbacks.onToggleLanding3D?.());
    this.elLaSideBtn?.addEventListener('click', () => this.callbacks.onTogglePatternSide?.());
    this.elLaEndBtn?.addEventListener('click', () => this.callbacks.onToggleRunwayEnd?.());
    this.elLaSyncApBtn?.addEventListener('click', () => this.callbacks.onSyncGuidanceToAp?.());
    this.elLaToggleRefBtn?.addEventListener('click', () => {
      if (!this.elLaRefDrawer) return;
      const hidden = this.elLaRefDrawer.classList.toggle('hidden');
      this.elLaToggleRefBtn.textContent = hidden ? '五边参数速查表 ▾' : '收起参数速查表 ▴';
    });
  }

  setNdRangeKm(km) {
    if (!this.ndRanges || !this._applyNdRangeIndex) return;
    const idx = this.ndRanges.indexOf(km);
    if (idx !== -1) this._applyNdRangeIndex(idx, false);
  }

  showCrashReport({ cause, stats, events }) {
    if (!this.elCrashOverlay) return;
    this.elCrashCause.textContent = cause || '机体严重受损坠毁';
    if (stats) {
      this.elCsSpeed.textContent = `${stats.speedKt} KT`;
      this.elCsVs.textContent = `${stats.vsFpm >= 0 ? '+' : ''}${stats.vsFpm} fpm`;
      this.elCsAtt.textContent = `${stats.pitchDeg >= 0 ? '+' : ''}${stats.pitchDeg}° / ${stats.rollDeg >= 0 ? '+' : ''}${stats.rollDeg}°`;
      this.elCsGear.textContent = `${stats.gForce.toFixed(1)}G · ${stats.gearDown ? '起落架已放' : '起落架未放'}`;
    }
    if (this.elCrashEvents) {
      this.elCrashEvents.innerHTML = '';
      (events && events.length ? events : [cause]).forEach((ev) => {
        const li = document.createElement('li');
        li.textContent = ev;
        this.elCrashEvents.appendChild(li);
      });
    }
    this.elCrashOverlay.classList.add('open');
  }

  hideCrashReport() {
    this.elCrashOverlay?.classList.remove('open');
  }

  showToast(message, durationMs = 3400) {
    if (!this.elToast) return;
    this.elToast.textContent = message;
    this.elToast.classList.add('visible');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this.elToast.classList.remove('visible');
    }, durationMs);
  }

  /** Updates all DOM telemetry, instrument buttons, Artificial Horizon canvas, and ND canvas. */
  update({
    physics,
    spec,
    liveryLabel = '',
    airport,
    runwaysLocal,
    destRunwaysLocal = [],
    allAirportsLocal,
    flightPlanLocal,
    npcs,
    wind,
    weather,
    timeOfDay,
    cameraMode,
    scenario,
    isWonderMode = false,
    approachType = 'final_ils',
    camera,
    viewportW,
    viewportH,
    landingGuidance = null,
    activeRunwayIndex = 0,
    has3DCockpit = false,
    simTimeMs = Date.now(),
    localTzOffsetMin = 480,
    simRate = 1,
    solarElevationDeg = null,
    cockpitLightOn = true,
  }) {
    const iasMs = physics.iasMs ?? physics.airspeedMs;
    const iasKt = iasMs * MS_TO_KT;
    const tasMs = physics.airspeedMs;
    const tasKmh = tasMs * 3.6;
    const tasKt = tasMs * MS_TO_KT;
    const altFt = physics.altitudeM * M_TO_FT;
    const aglM = Math.max(0, physics.aglM);
    const vsFpm = physics.verticalSpeedMs * 196.85;
    const spdLimitKt = physics.overspeedLimitKt || Math.round(physics.getSpeedLimits(physics.altitudeM).activeLimitKt);

    // 1. Top-Left Telemetry Display
    this.elAcftBadge.textContent = liveryLabel
      ? `${spec.id} · ${spec.name} · ${liveryLabel}`
      : `${spec.id} · ${spec.name}`;
    this.elAirportBadge.textContent =
      isWonderMode && airport?.wonderName ? `✦ ${airport.wonderName}` : `${airport.icao} ${airport.cnName}`;
    this.elScenarioBadge.textContent =
      scenario === 'approach'
        ? `进近 · ${APPROACH_SUB_LABELS[approachType] || '五边直飞'}`
        : SCENARIO_LABELS[scenario] || scenario;
    this.elCameraBadge.textContent = CAMERA_LABELS[cameraMode] || cameraMode;

    this.elIas.textContent = `${Math.round(tasKt)}`;
    if (this.elIasKmh) {
      this.elIasKmh.textContent = `${Math.round(tasKmh)}`;
    }
    const takeoffV = physics.onGround ? computeTakeoffVSpeeds(spec) : null;
    this.elIasSub.textContent = takeoffV
      ? `V1 ${takeoffV.v1Kt} · VR ${takeoffV.vrKt} · V2 ${takeoffV.v2Kt}`
      : `IAS ${Math.round(iasKt)}kt · M${physics.mach.toFixed(2)} · 限${spdLimitKt}`;
    this.elAlt.textContent = `${Math.round(altFt)}`;
    this.elAltSub.textContent = `${Math.round(physics.altitudeM)}m · AGL ${Math.round(aglM)}m`;
    this.elVs.textContent = `${vsFpm >= 0 ? '+' : ''}${Math.round(vsFpm)} fpm`;
    this.elVs.className = 'tel-val-sm ' + (vsFpm < -1200 ? 'text-warn' : '');
    this.elHdg.textContent = `${String(Math.round(physics.headingDeg) % 360).padStart(3, '0')}°`;
    this.elAtt.textContent = `${physics.pitchDeg >= 0 ? '+' : ''}${physics.pitchDeg.toFixed(1)}° / ${physics.rollDeg >= 0 ? '+' : ''}${physics.rollDeg.toFixed(1)}°`;
    const betaDeg = physics.sideslipDeg || 0;
    this.elAoa.textContent =
      Math.abs(betaDeg) >= 0.5
        ? `${physics.aoaDeg.toFixed(1)}° · β${betaDeg >= 0 ? '+' : ''}${betaDeg.toFixed(1)}°`
        : `${physics.aoaDeg.toFixed(1)}° · ${physics.gForce.toFixed(1)}G`;

    // Flaps status
    const targetFlap = FLAP_DETENTS_DEG[physics.flapIndex];
    this.elFlapsVal.textContent = `${Math.round(physics.flapAngleDeg)}° (设定 ${targetFlap}°)`;
    this.elFlapsBar.style.width = `${(physics.flapAngleDeg / 40) * 100}%`;

    // Gear status & 3-green dots
    this.elGearVal.textContent = physics.getGearStatusText();
    const gearStateClass =
      physics.gearPos >= 0.98 ? 'green' : physics.gearPos <= 0.02 ? 'off' : 'amber';
    this.elGearVal.className = 'sys-val ' + (gearStateClass === 'green' ? 'text-ok' : gearStateClass === 'amber' ? 'text-warn' : 'text-muted');
    for (const dot of this.elGearDots) {
      dot.className = `gear-dot ${gearStateClass}`;
    }

    // Engine thrust status
    const thrustKn = Math.round(physics.currentThrustN / 1000);
    this.elEngMode.textContent = physics.getEngineStatusText();
    this.elEngMode.className =
      'sys-val ' +
      (physics.emergency.engine1Failed
        ? 'text-danger'
        : physics.reverseThrust
          ? 'text-warn'
          : 'text-ok');
    this.elEngDetail.textContent = `N1 ${Math.round(physics.n1Pct)}% · ${thrustKn >= 0 ? '+' : ''}${thrustKn} kN`;
    this.elEngBar.style.width = `${clamp(physics.n1Pct, 0, 100)}%`;
    this.elEngBar.className =
      'sys-bar-fill ' +
      (physics.emergency.engine1Failed ? 'bar-danger' : physics.reverseThrust ? 'bar-warn' : 'bar-ok');

    // Speedbrake / Brakes / Weather / NPC count
    this.elSpdBrkVal.textContent = physics.speedbrake ? '展开 (100%)' : '收回 (0%)';
    this.elSpdBrkVal.className = 'sys-val ' + (physics.speedbrake ? 'text-warn' : 'text-muted');
    this.elBrkVal.textContent = physics.brakes ? '刹车激活' : '已松开';
    this.elBrkVal.className = 'sys-val ' + (physics.brakes ? 'text-danger' : 'text-muted');

    const windKt = Math.round((wind?.speedMs || 0) * MS_TO_KT);
    const sunTag = solarElevationDeg != null ? ` · 太阳 ${solarElevationDeg >= 0 ? '+' : ''}${Math.round(solarElevationDeg)}°` : '';
    this.elWeatherVal.textContent = `${TIME_LABELS[timeOfDay] || timeOfDay} · ${WEATHER_LABELS[weather] || weather} · 风 ${String(Math.round(wind?.fromDeg || 0)).padStart(3, '0')}°/${windKt}kt${sunTag}`;

    // Dual aviation clocks (Local timezone at aircraft longitude + GMT/UTC) & Sim Rate display
    if (this.elTzLabel) {
      this.elTzLabel.textContent = `当地 ${formatUtcOffsetLabel(localTzOffsetMin)}`;
    }
    if (this.elTimeLocal) {
      this.elTimeLocal.textContent = formatDateTimeWithOffset(simTimeMs, localTzOffsetMin);
    }
    if (this.elTimeUtc) {
      this.elTimeUtc.textContent = formatDateTimeWithOffset(simTimeMs, 0);
    }
    if (this.elSimRateBtn) {
      this.elSimRateBtn.textContent = `${simRate}×`;
      this.elSimRateBtn.classList.toggle('is-fast', simRate > 1);
    }
    if (this.elSimSlowerBtn) {
      this.elSimSlowerBtn.disabled = simRate <= 1;
    }
    if (this.elSimFasterBtn) {
      this.elSimFasterBtn.disabled = simRate >= 10;
    }

    this.elNpcCount.textContent = `${npcs.length} 架在途/起降`;

    // Fuel System telemetry readout (Top-Left Panel)
    if (this.elFuelVal && this.elFuelBar) {
      if (!physics.fuelEnabled) {
        this.elFuelVal.textContent = '无限 (已关闭)';
        this.elFuelVal.className = 'sys-val text-cyan';
        if (this.elFuelFlowLbl) this.elFuelFlowLbl.textContent = '油耗 / 续航';
        if (this.elFuelDetail) this.elFuelDetail.textContent = '不耗油 · 同原版飞行';
        this.elFuelBar.style.width = '100%';
        this.elFuelBar.className = 'sys-bar-fill bar-cyan';
        if (this.elFuelTanks) this.elFuelTanks.classList.add('hidden');
      } else {
        const cap = Math.max(0.01, physics.fuelCapacityKg || 1);
        const pct = clamp(Math.round((physics.fuelKg / cap) * 100), 0, 100);
        const wStr = formatFuelWeight(physics.fuelKg, cap);
        this.elFuelVal.textContent = `${pct}% · ${wStr}`;
        this.elFuelVal.className =
          'sys-val ' +
          (physics.refueling?.active
            ? 'text-ok'
            : physics.fuelExhausted || physics.fuelCritical
              ? 'text-danger'
              : physics.fuelLow || physics.fuelDumpActive
                ? 'text-warn'
                : 'text-ok');

        const ffStr = cap >= 100
          ? `${Math.round(physics.fuelFlowKgPerHr).toLocaleString()} kg/h`
          : `${physics.fuelFlowKgPerHr.toFixed(2)} kg/h`;
        const endStr = formatEndurance(physics.fuelEnduranceSec);
        const grossStr = cap >= 5000
          ? `${(physics.grossMassKg / 1000).toFixed(1)}t`
          : cap >= 50
            ? `${Math.round(physics.grossMassKg)}kg`
            : `${physics.grossMassKg.toFixed(1)}kg`;
        const statusParts = [];
        if (physics.refueling?.active) statusParts.push('自动加油中');
        else if (physics.fuelDumpActive) statusParts.push('放油中');
        if (physics.overweightForLanding) statusParts.push('超MLW');

        if (this.elFuelFlowLbl) {
          this.elFuelFlowLbl.textContent = physics.refueling?.active
            ? '加油进度'
            : physics.fuelDumpActive
              ? '油耗 / 放油'
              : '油耗 / 续航';
        }
        if (this.elFuelDetail) {
          const extraTag = statusParts.length ? ` · ${statusParts.join('/')}` : '';
          this.elFuelDetail.textContent = physics.refueling?.active
            ? `目标 ${formatFuelWeight(physics.refueling.targetKg, cap)} · ${extraTag.slice(3)}`
            : `${ffStr} · ${endStr} · 重${grossStr}${extraTag}`;
        }

        this.elFuelBar.style.width = `${pct}%`;
        this.elFuelBar.className =
          'sys-bar-fill ' +
          (physics.fuelExhausted || physics.fuelCritical
            ? 'bar-danger'
            : physics.fuelLow || physics.fuelDumpActive
              ? 'bar-warn'
              : 'bar-ok');

        if (this.elFuelTanks) {
          const hasWings = (spec?.fuel?.tanks?.leftKg || 0) > 0 && (spec?.fuel?.tanks?.rightKg || 0) > 0;
          if (hasWings) {
            this.elFuelTanks.classList.remove('hidden');
            const fw = (kg) => formatFuelWeight(kg, cap);
            this.elFuelTanks.textContent = `左翼 ${fw(physics.fuelTanks.leftKg)} · 中央 ${fw(physics.fuelTanks.centerKg)} · 右翼 ${fw(physics.fuelTanks.rightKg)}`;
          } else {
            this.elFuelTanks.classList.add('hidden');
          }
        }
      }
    }

    // Structural integrity & damage status readout
    if (this.elStructVal && this.elStructBar) {
      const dmg = physics.damage;
      const pct = Math.round(dmg.integrity);
      const flags = [];
      if (dmg.crashed) flags.push('已坠毁');
      else {
        if (dmg.engineFireL || dmg.engineFireR) flags.push('发火');
        if (dmg.gearDamaged) flags.push('起落架损');
        if (dmg.flapsDamaged) flags.push('襟翼卡阻');
      }
      const statusText = !physics.damageEnabled
        ? '无敌模式'
        : dmg.crashed
          ? '0% 已坠毁'
          : `${pct}% ${flags.length ? flags.join('/') : pct >= 85 ? '完好' : pct >= 50 ? '轻度受损' : '严重受损'}`;
      this.elStructVal.textContent = statusText;
      this.elStructVal.className =
        'sys-val ' +
        (!physics.damageEnabled ? 'text-cyan' : pct >= 80 ? 'text-ok' : pct >= 45 ? 'text-warn' : 'text-danger');
      this.elStructBar.style.width = `${physics.damageEnabled ? pct : 100}%`;
      this.elStructBar.className =
        'sys-bar-fill ' +
        (!physics.damageEnabled ? 'bar-cyan' : pct >= 80 ? 'bar-ok' : pct >= 45 ? 'bar-warn' : 'bar-danger');
    }

    // Warnings & Emergency Banner
    const warns = [];
    if (physics.damage.crashed) warns.push('MAYDAY · 飞机已坠毁');
    if (physics.fuelEnabled && physics.fuelExhausted) warns.push('燃油耗尽 FUEL EXHAUSTED');
    else if (physics.fuelEnabled && physics.fuelCritical) warns.push('燃油告急 FUEL CRITICAL');
    else if (physics.fuelEnabled && physics.fuelLow) warns.push('燃油偏低 LOW FUEL');
    if (physics.fuelEnabled && physics.fuelDumpActive) warns.push('空中放油 FUEL JETTISON');
    if (physics.fuelEnabled && physics.refueling?.active) warns.push(`自动加油中 REFUELING · ${physics.refueling.airportIcao}`);
    if (physics.damage.engineFireL || physics.damage.engineFireR) warns.push('发动机火警 ENG FIRE');
    if (physics.stall) warns.push('失速告警 STALL');
    if (physics.terrainWarning) warns.push('近地告警 PULL UP');
    if (physics.overspeed) warns.push(physics.overspeedMessage || '超速告警 OVERSPEED');
    if (warns.length > 0) {
      this.elAlertBanner.textContent = warns.join('  |  ');
      this.elAlertBanner.classList.add('active');
    } else {
      this.elAlertBanner.classList.remove('active');
    }

    if (physics.emergency.active) {
      this.elEmergencyBox.classList.add('active');
      this.elEmergencyTitle.textContent = physics.emergency.title;
      this.elEmergencyDesc.textContent = physics.emergency.description;
    } else {
      this.elEmergencyBox.classList.remove('active');
    }

    // Cockpit window frame overlay (only shown as fallback when no 3D cockpit is active)
    if (this.elCockpitFrame) {
      this.elCockpitFrame.classList.toggle('active', cameraMode === 'cockpit' && !has3DCockpit);
    }

    // 2. Control Panel (Panel 3)
    const thrPct = Math.round(physics.throttle * 100);
    if (document.activeElement !== this.elThrottleSlider) {
      this.elThrottleSlider.value = String(thrPct);
    }
    this.elThrottleFill.style.height = `${thrPct}%`;
    this.elThrottlePct.textContent = `${thrPct}%`;

    this.elFlapsDeg.textContent = `${targetFlap}°`;
    this.elSpdBrkBtn.classList.toggle('is-active-amber', physics.speedbrake);
    this.elBrakesBtn.classList.toggle('is-active-red', physics.brakes);
    this.elGearBtn.classList.toggle('is-active-green', physics.gearDown);
    this.elRevBtn.classList.toggle('is-active-amber', physics.reverseThrust);
    this.elCockpitLightBtn?.classList.toggle('is-active-amber', Boolean(cockpitLightOn));

    // Control Panel Fuel Strip & Emergency Fuel Dump Switch
    if (this.elCtrlFuelBar && this.elCtrlFuelPct) {
      if (!physics.fuelEnabled) {
        this.elCtrlFuelBar.style.width = '100%';
        this.elCtrlFuelBar.className = 'ctrl-fuel-bar bar-cyan';
        this.elCtrlFuelPct.textContent = '∞';
        this.elCtrlFuelPct.className = 'ctrl-fuel-pct text-cyan';
      } else {
        const cap = Math.max(0.01, physics.fuelCapacityKg || 1);
        const pct = clamp(Math.round((physics.fuelKg / cap) * 100), 0, 100);
        this.elCtrlFuelBar.style.width = `${pct}%`;
        this.elCtrlFuelBar.className =
          'ctrl-fuel-bar ' +
          (physics.fuelExhausted || physics.fuelCritical
            ? 'bar-danger'
            : physics.fuelLow || physics.fuelDumpActive
              ? 'bar-warn'
              : 'bar-ok');
        this.elCtrlFuelPct.textContent = `${pct}% ${formatFuelWeight(physics.fuelKg, cap).replace(/\s+/g, '')}`;
        this.elCtrlFuelPct.className =
          'ctrl-fuel-pct ' +
          (physics.fuelExhausted || physics.fuelCritical
            ? 'text-danger'
            : physics.fuelLow || physics.fuelDumpActive
              ? 'text-warn'
              : 'text-ok');
      }
    }
    if (this.elFuelDumpBtn) {
      const dumping = Boolean(physics.fuelEnabled && physics.fuelDumpActive);
      this.elFuelDumpBtn.classList.toggle('is-active-amber', dumping);
      this.elFuelDumpBtn.disabled = !physics.fuelEnabled;
      if (this.elCtrlDumpStatus) {
        this.elCtrlDumpStatus.textContent = !physics.fuelEnabled
          ? '已禁用'
          : dumping
            ? '放油中'
            : '关闭';
      }
    }

    // 3. AP Panel (Panel 4) — single AP button with top-left yellow LED + Independent A/THR + Route LNAV/VNAV
    this.elApToggleBtn.classList.toggle('ap-engaged', physics.ap.enabled);
    this.elApLed.classList.toggle('on', physics.ap.enabled);
    const athrOn = Boolean(physics.ap.autoThrottle || physics.ap.enabled);
    this.elAthrToggleBtn?.classList.toggle('athr-engaged', athrOn);
    this.elAthrLed?.classList.toggle('on', athrOn);

    const hasPlan = Boolean(flightPlanLocal?.legs?.length > 0);
    const navOn = Boolean(physics.ap.navManaged && hasPlan);
    const navEngaged = navOn && physics.ap.enabled;
    const navArmed = navOn && !physics.ap.enabled;
    if (this.elApFmaStatus) {
      this.elApFmaStatus.classList.toggle('fma-nav-on', navEngaged);
      this.elApFmaStatus.classList.toggle('fma-nav-armed', navArmed);
      if (navEngaged) {
        const phaseMap = { CLB: '爬升', CRZ: '巡航', DES: '下降', APP: '进近' };
        const ph = phaseMap[physics.ap.navPhase] || '巡航';
        const tgt = physics.ap.navTargetName ? `→${physics.ap.navTargetName}` : '';
        this.elApFmaStatus.textContent = `NAV ${ph}${tgt}`;
      } else if (navArmed) {
        const tgt = physics.ap.navTargetName ? `→${physics.ap.navTargetName}` : '';
        this.elApFmaStatus.textContent = `NAV 预位${tgt}`;
      } else {
        this.elApFmaStatus.textContent = 'AUTOPILOT';
      }
    }
    this.elApHdgVal?.classList.toggle('ap-managed', navOn);
    this.elApAltVal?.closest('.ap-num')?.classList.toggle('ap-managed', navOn);
    this.elApSpdVal?.closest('.ap-num')?.classList.toggle('ap-managed', navOn);
    this.elApHdgVal.textContent = `${String(Math.round(physics.ap.targetHeadingDeg) % 360).padStart(3, '0')}°`;
    this.elApAltVal.textContent = `${Math.round(physics.ap.targetAltitudeFt)}`;
    this.elApAltM.textContent = `${Math.round(physics.ap.targetAltitudeFt * 0.3048)}m`;
    const isVtol = Boolean(spec?.physics?.vtol);
    const isMachMode = !isVtol && physics.ap.speedMode === 'mach';
    if (this.elApSpdModeBtn) {
      this.elApSpdModeBtn.textContent = isMachMode ? 'MCH' : 'IAS';
      this.elApSpdModeBtn.classList.toggle('is-mach', isMachMode);
      this.elApSpdModeBtn.disabled = isVtol;
    }
    if (this.elApSpdStepBtns?.dnLg) {
      this.elApSpdStepBtns.dnLg.textContent = isMachMode ? '-.05' : '-20';
      this.elApSpdStepBtns.dnSm.textContent = isMachMode ? '-.01' : '-5';
      this.elApSpdStepBtns.upSm.textContent = isMachMode ? '+.01' : '+5';
      this.elApSpdStepBtns.upLg.textContent = isMachMode ? '+.05' : '+20';
    }
    if (isMachMode) {
      this.elApSpdVal.textContent = `M${physics.ap.targetMach.toFixed(2).slice(1)}`;
      if (this.elApSpdUnit) this.elApSpdUnit.textContent = '';
    } else {
      this.elApSpdVal.textContent = `${Math.round(physics.ap.targetSpeedKt)}`;
      if (this.elApSpdUnit) this.elApSpdUnit.textContent = isVtol ? 'KT' : 'IAS';
    }
    if (this.elApSpdSub) {
      if (isVtol) {
        this.elApSpdSub.textContent = `${Math.round((physics.ap.targetSpeedKt / MS_TO_KT) * 3.6)}km/h`;
      } else {
        const tgtInfo = physics.getApTargetTasInfo(physics.altitudeM);
        const effTasKt = Math.round(tgtInfo.targetTasMs * MS_TO_KT);
        const effKmh = Math.round(tgtInfo.targetTasMs * 3.6);
        if (tgtInfo.limitedBy === 'MMO') {
          this.elApSpdSub.textContent = `限M${tgtInfo.effMach.toFixed(2).slice(1)}·${effTasKt}T`;
        } else if (tgtInfo.limitedBy === 'VMO') {
          this.elApSpdSub.textContent = `限VMO·${effTasKt}T`;
        } else if (isMachMode) {
          this.elApSpdSub.textContent = `${effTasKt}T·${effKmh}`;
        } else if (physics.altitudeM > 1500 || tgtInfo.effMach >= 0.55) {
          this.elApSpdSub.textContent = `${effTasKt}T·M${tgtInfo.effMach.toFixed(2).slice(1)}`;
        } else {
          this.elApSpdSub.textContent = `${effKmh}km/h`;
        }
      }
    }

    // 4. Stabilizer Panel (Panel 5)
    this.elStabPitchBtn.classList.toggle('is-active-cyan', physics.stabilizer.pitchLock);
    this.elStabHdgBtn.classList.toggle('is-active-cyan', physics.stabilizer.headingLock);
    this.elStabRollBtn.classList.toggle('is-active-cyan', physics.stabilizer.rollLock);
    this.elStabPitchVal.textContent = physics.stabilizer.pitchLock
      ? `${physics.stabilizer.lockedPitchDeg >= 0 ? '+' : ''}${physics.stabilizer.lockedPitchDeg.toFixed(1)}°`
      : '未锁定';
    this.elStabHdgVal.textContent = physics.stabilizer.headingLock
      ? `${String(Math.round(physics.stabilizer.lockedHeadingDeg) % 360).padStart(3, '0')}°`
      : '未锁定';
    this.elStabRollVal.textContent = physics.stabilizer.rollLock
      ? `${physics.stabilizer.lockedRollDeg >= 0 ? '+' : ''}${physics.stabilizer.lockedRollDeg.toFixed(1)}°`
      : '未锁定';

    // 5. Render Artificial Horizon (Panel 1) with ILS LOC/GS & Flight Director crossbars
    this._renderHorizon(physics, landingGuidance);

    // 6. Render Airborne Navigation Display (Panel 2) with 5-Leg Pattern & Curved Turn Predictor
    this._renderNavDisplay(physics, airport, runwaysLocal, destRunwaysLocal, allAirportsLocal, flightPlanLocal, npcs, landingGuidance, activeRunwayIndex);

    // 7. Update Top-Right ILS & 5-Leg Approach Assistant Panel + RA Callouts
    this._updateLandingAidPanel(landingGuidance, physics);

    // 8. Render 3D Projected NPC Air Traffic & Waypoint Labels
    this._updateNpcLabels(npcs, flightPlanLocal, physics.position, camera, viewportW, viewportH);
  }

  _renderHorizon(physics, landingGuidance = null) {
    const ctx = this.horizonCtx;
    const { w, h } = this.aiSize;
    const cx = w / 2;
    const cy = h / 2;
    const pxPerDeg = 2.6;

    ctx.clearRect(0, 0, w, h);
    ctx.save();

    // Rounded instrument bezel clip
    ctx.beginPath();
    ctx.roundRect(4, 4, w - 8, h - 8, 10);
    ctx.clip();

    // Rotating Sky + Ground + Pitch Ladder
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-physics.rollDeg * DEG2RAD);
    const pitchOff = clamp(physics.pitchDeg, -45, 45) * pxPerDeg;

    // Sky gradient
    const skyGrad = ctx.createLinearGradient(0, pitchOff - 220, 0, pitchOff);
    skyGrad.addColorStop(0, '#0f4c81');
    skyGrad.addColorStop(1, '#3b9be0');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(-200, pitchOff - 260, 400, 260);

    // Ground gradient
    const gndGrad = ctx.createLinearGradient(0, pitchOff, 0, pitchOff + 220);
    gndGrad.addColorStop(0, '#8d5b34');
    gndGrad.addColorStop(1, '#4a2e19');
    ctx.fillStyle = gndGrad;
    ctx.fillRect(-200, pitchOff, 400, 260);

    // Horizon line
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-180, pitchOff);
    ctx.lineTo(180, pitchOff);
    ctx.stroke();

    // Pitch ladder ticks
    ctx.strokeStyle = 'rgba(255,255,255,0.88)';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 9px Consolas, monospace';
    ctx.textBaseline = 'middle';

    for (let deg = -30; deg <= 30; deg += 5) {
      if (deg === 0) continue;
      const y = pitchOff - deg * pxPerDeg;
      if (Math.abs(y) > h * 0.65) continue;
      const halfW = deg % 10 === 0 ? 24 : 11;
      ctx.lineWidth = deg % 10 === 0 ? 1.3 : 1;
      ctx.beginPath();
      if (deg < 0) ctx.setLineDash([4, 3]);
      else ctx.setLineDash([]);
      ctx.moveTo(-halfW, y);
      ctx.lineTo(halfW, y);
      ctx.stroke();
      ctx.setLineDash([]);

      if (deg % 10 === 0) {
        ctx.textAlign = 'right';
        ctx.fillText(String(Math.abs(deg)), -halfW - 4, y);
        ctx.textAlign = 'left';
        ctx.fillText(String(Math.abs(deg)), halfW + 4, y);
      }
    }
    ctx.restore();

    // Bank / Roll Scale Arc at top
    const arcR = 58;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(0, 0, arcR, -150 * DEG2RAD, -30 * DEG2RAD);
    ctx.stroke();

    for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
      const rad = (a - 90) * DEG2RAD;
      const len = a === 0 || Math.abs(a) === 30 || Math.abs(a) === 60 ? 6 : 4;
      ctx.beginPath();
      ctx.moveTo(Math.cos(rad) * arcR, Math.sin(rad) * arcR);
      ctx.lineTo(Math.cos(rad) * (arcR + len), Math.sin(rad) * (arcR + len));
      ctx.stroke();
    }

    // Moving roll pointer triangle + real Boeing/Airbus PFD Slip/Skid Indicator bar underneath
    const rollClampedRad = -clamp(physics.rollDeg, -60, 60) * DEG2RAD;
    ctx.save();
    ctx.rotate(rollClampedRad);
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.moveTo(0, -(arcR - 1));
    ctx.lineTo(-4.6, -(arcR - 8));
    ctx.lineTo(4.6, -(arcR - 8));
    ctx.closePath();
    ctx.fill();

    // Slip/Skid bar: slides left when right rudder skids without bank ("step on the ball")
    const betaSlip = physics.sideslipDeg || 0;
    const slipOffsetPx = clamp(betaSlip * 1.15, -13, 13);
    ctx.fillStyle = Math.abs(betaSlip) >= 3.0 ? '#fb923c' : '#facc15';
    ctx.fillRect(slipOffsetPx - 5.2, -(arcR - 9.5), 10.4, 2.8);
    ctx.restore();
    ctx.restore();

    // Flight Director (FD) magenta crossbars (real PFD pitch & roll steering commands)
    if (landingGuidance && landingGuidance.enabled && landingGuidance.fdActive) {
      const fdPitchOffY = clamp((physics.pitchDeg - landingGuidance.fdTargetPitchDeg) * pxPerDeg, -38, 38);
      const fdRollOffX = clamp((landingGuidance.fdTargetRollDeg - physics.rollDeg) * 1.4, -38, 38);
      ctx.save();
      ctx.strokeStyle = '#f0abfc';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      // Horizontal pitch command bar
      ctx.moveTo(cx - 26, cy + fdPitchOffY);
      ctx.lineTo(cx + 26, cy + fdPitchOffY);
      // Vertical roll command bar
      ctx.moveTo(cx + fdRollOffX, cy - 24);
      ctx.lineTo(cx + fdRollOffX, cy + 24);
      ctx.stroke();
      ctx.restore();
    }

    // Fixed yellow/orange aircraft reference symbol
    ctx.strokeStyle = '#f59e0b';
    ctx.fillStyle = '#f59e0b';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(cx - 32, cy);
    ctx.lineTo(cx - 10, cy);
    ctx.lineTo(cx - 10, cy + 6);
    ctx.moveTo(cx + 32, cy);
    ctx.lineTo(cx + 10, cy);
    ctx.lineTo(cx + 10, cy + 6);
    ctx.stroke();
    ctx.fillRect(cx - 2.5, cy - 2.5, 5, 5);

    // PFD-style ILS Localizer (bottom) & Glideslope (right) deviation scales + magenta diamonds
    if (landingGuidance && landingGuidance.enabled && landingGuidance.ilsInRange) {
      // Bottom LOC scale
      const locY = h - 14;
      const locHalf = 46;
      ctx.fillStyle = 'rgba(7, 12, 22, 0.72)';
      ctx.fillRect(cx - locHalf - 8, locY - 7, (locHalf + 8) * 2, 14);
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.85)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(cx, locY - 5);
      ctx.lineTo(cx, locY + 5);
      ctx.stroke();
      for (const f of [-0.8, -0.4, 0.4, 0.8]) {
        ctx.beginPath();
        ctx.arc(cx + f * locHalf, locY, 1.8, 0, Math.PI * 2);
        ctx.stroke();
      }
      const lx = cx + landingGuidance.locDeflection * locHalf;
      ctx.fillStyle = landingGuidance.locCaptured ? '#4ade80' : '#f0abfc';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(lx, locY - 4.5);
      ctx.lineTo(lx + 4.5, locY);
      ctx.lineTo(lx, locY + 4.5);
      ctx.lineTo(lx - 4.5, locY);
      ctx.closePath();
      if (Math.abs(landingGuidance.locDeflection) < 0.98) ctx.fill();
      ctx.stroke();

      // Right G/S scale
      const gsX = w - 13;
      const gsHalf = 42;
      ctx.fillStyle = 'rgba(7, 12, 22, 0.72)';
      ctx.fillRect(gsX - 7, cy - gsHalf - 6, 14, (gsHalf + 6) * 2);
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.85)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(gsX - 5, cy);
      ctx.lineTo(gsX + 5, cy);
      ctx.stroke();
      for (const f of [-0.8, -0.4, 0.4, 0.8]) {
        ctx.beginPath();
        ctx.arc(gsX, cy + f * gsHalf, 1.8, 0, Math.PI * 2);
        ctx.stroke();
      }
      const gy = cy - landingGuidance.gsDeflection * gsHalf;
      ctx.fillStyle = landingGuidance.gsCaptured ? '#4ade80' : '#f0abfc';
      ctx.strokeStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(gsX, gy - 4.5);
      ctx.lineTo(gsX + 4.5, gy);
      ctx.lineTo(gsX, gy + 4.5);
      ctx.lineTo(gsX - 4.5, gy);
      ctx.closePath();
      if (Math.abs(landingGuidance.gsDeflection) < 0.98) ctx.fill();
      ctx.stroke();
    }

    ctx.restore();

    // Update mini numeric labels
    this.elPitchMini.textContent = `俯仰 ${physics.pitchDeg >= 0 ? '+' : ''}${physics.pitchDeg.toFixed(1)}°`;
    this.elRollMini.textContent = `滚转 ${physics.rollDeg >= 0 ? '+' : ''}${physics.rollDeg.toFixed(1)}°`;
  }

  _renderNavDisplay(physics, airport, runwaysLocal, destRunwaysLocal, allAirportsLocal, flightPlanLocal, npcs, landingGuidance = null, activeRunwayIndex = 0) {
    const ctx = this.ndCtx;
    const { w, h } = this.ndSize;
    const cx = w / 2;
    const cy = h * 0.57;
    const radius = 56;
    const rangeM = this.ndRangeKm * 1000;
    const pxPerM = radius / rangeM;

    ctx.clearRect(0, 0, w, h);

    // Background radar glass
    ctx.fillStyle = '#07111c';
    ctx.beginPath();
    ctx.roundRect(3, 3, w - 6, h - 6, 8);
    ctx.fill();

    // Range rings
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
    ctx.lineWidth = 1;
    for (const frac of [0.5, 1.0]) {
      ctx.beginPath();
      ctx.arc(cx, cy, radius * frac, 0, Math.PI * 2);
      ctx.stroke();
    }

    const hdgRad = physics.headingDeg * DEG2RAD;
    const cosH = Math.cos(hdgRad);
    const sinH = Math.sin(hdgRad);
    const worldToNd = (wx, wz) => {
      const dx = wx - physics.position.x;
      const dz = wz - physics.position.z;
      const fwd = dx * sinH - dz * cosH;
      const right = dx * cosH + dz * sinH;
      return {
        x: cx + right * pxPerM,
        y: cy - fwd * pxPerM,
      };
    };

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.clip();

    // Draw active airport runways & extended ILS localizer centerline
    if (runwaysLocal) {
      const selIdx = clamp(activeRunwayIndex || 0, 0, Math.max(0, runwaysLocal.length - 1));
      for (let i = 0; i < runwaysLocal.length; i++) {
        const rwy = runwaysLocal[i];
        const pLe = worldToNd(rwy.leX, rwy.leZ);
        const pHe = worldToNd(rwy.heX, rwy.heZ);

        if (i === selIdx && (!landingGuidance || !landingGuidance.enabled)) {
          const pApp = worldToNd(rwy.leX - rwy.dir.x * 12000, rwy.leZ - rwy.dir.z * 12000);
          ctx.strokeStyle = 'rgba(52, 211, 153, 0.55)';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(pApp.x, pApp.y);
          ctx.lineTo(pLe.x, pLe.y);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        ctx.strokeStyle = i === selIdx ? '#4ade80' : '#94a3b8';
        ctx.lineWidth = i === selIdx ? 2.5 : 1.6;
        ctx.beginPath();
        ctx.moveTo(pLe.x, pLe.y);
        ctx.lineTo(pHe.x, pHe.y);
        ctx.stroke();
      }
    }

    // Draw Transfer Destination Airport Runways (gold)
    if (destRunwaysLocal && destRunwaysLocal.length) {
      for (const rwy of destRunwaysLocal) {
        const pLe = worldToNd(rwy.leX, rwy.leZ);
        const pHe = worldToNd(rwy.heX, rwy.heZ);
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(pLe.x, pLe.y);
        ctx.lineTo(pHe.x, pHe.y);
        ctx.stroke();
      }
    }

    // Draw 5-Leg Traffic Pattern & ILS Approach Corridor on ND
    if (landingGuidance && landingGuidance.enabled && landingGuidance.pattern) {
      const pat = landingGuidance.pattern;
      const gRwy = landingGuidance.runway;
      const strokePts = (pts, color, width = 1.4, dash = []) => {
        if (!pts || pts.length < 2) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.setLineDash(dash);
        ctx.beginPath();
        pts.forEach((p, idx) => {
          const np = worldToNd(p.x, p.z);
          if (idx === 0) ctx.moveTo(np.x, np.y);
          else ctx.lineTo(np.x, np.y);
        });
        ctx.stroke();
        ctx.setLineDash([]);
      };

      // Highlight landing runway bar in case it's a transfer destination runway
      const pTh = worldToNd(gRwy.threshX, gRwy.threshZ);
      const pEnd = worldToNd(gRwy.endX, gRwy.endZ);
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(pTh.x, pTh.y);
      ctx.lineTo(pEnd.x, pEnd.y);
      ctx.stroke();

      // Downwind (cyan), Turn-3->4 & Base (amber), Turn-4->5 (amber), Final (emerald)
      strokePts(pat.downwindPts, 'rgba(56, 189, 248, 0.85)', 1.5, [4, 2]);
      strokePts(pat.arcBasePts, 'rgba(251, 191, 36, 0.9)', 1.5);
      strokePts(pat.basePts, 'rgba(251, 191, 36, 0.9)', 1.6, [4, 2]);
      strokePts(pat.arcFinalPts, 'rgba(251, 191, 36, 0.92)', 1.6);
      strokePts(pat.finalPts, 'rgba(74, 222, 128, 0.95)', 1.8);

      // Extended ILS centerline beyond final intercept (out to 16 km)
      const extStart = worldToNd(gRwy.threshX - gRwy.dir.x * 16000, gRwy.threshZ - gRwy.dir.z * 16000);
      const extEnd = worldToNd(pat.points.pFinalIntercept.x, pat.points.pFinalIntercept.z);
      ctx.strokeStyle = 'rgba(74, 222, 128, 0.35)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(extStart.x, extStart.y);
      ctx.lineTo(extEnd.x, extEnd.y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Key Turn Trigger Markers: T-BASE & dynamic T-FIN (lead-turn point)
      const drawTurnDot = (wx, wz, color, lbl) => {
        const pt = worldToNd(wx, wz);
        if (Math.hypot(pt.x - cx, pt.y - cy) > radius - 3) return;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 2.7, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = 'bold 7.5px Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(lbl, pt.x + 4, pt.y);
      };
      drawTurnDot(pat.points.pTurnBaseStart.x, pat.points.pTurnBaseStart.z, '#fbbf24', '转4');
      const dynLeadLat = clamp(landingGuidance.turnLeadDistM, 350, pat.offset * 0.72);
      const dynTfX = gRwy.threshX - gRwy.dir.x * pat.baseDistBehindThresh + gRwy.right.x * (dynLeadLat * pat.side);
      const dynTfZ = gRwy.threshZ - gRwy.dir.z * pat.baseDistBehindThresh + gRwy.right.z * (dynLeadLat * pat.side);
      drawTurnDot(dynTfX, dynTfZ, '#fde047', '转5');
    }

    // Boeing/Airbus-style Curved Flight Path Trend Vector (predicts next 30s turn arc at current yawRate & groundspeed!)
    if (!physics.onGround && physics.groundSpeedMs > 18) {
      const gs = physics.groundSpeedMs;
      const omegaRad = (physics.yawRate || 0) * DEG2RAD;
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.72)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      let px = 0; // local right (m)
      let py = 0; // local fwd (m)
      let relAngle = 0;
      const stepSec = 2.0;
      const totalSteps = 15; // 30 seconds ahead
      for (let i = 1; i <= totalSteps; i++) {
        relAngle += omegaRad * stepSec;
        px += Math.sin(relAngle) * gs * stepSec;
        py += Math.cos(relAngle) * gs * stepSec;
        const sx = cx + px * pxPerM;
        const sy = cy - py * pxPerM;
        ctx.lineTo(sx, sy);
        if (Math.hypot(sx - cx, sy - cy) > radius) break;
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Draw Active Flight Plan Route (Departure -> Custom Waypoints -> Destination)
    const destIcao = flightPlanLocal?.destinationIcao || null;
    if (flightPlanLocal && flightPlanLocal.legs && flightPlanLocal.legs.length > 0) {
      const legs = flightPlanLocal.legs;
      const activeIdx = clamp(flightPlanLocal.activeLegIndex || 0, 0, legs.length - 1);

      // Dashed magenta guide from player to active waypoint
      const activeLeg = legs[activeIdx];
      const pAct = worldToNd(activeLeg.x, activeLeg.z);
      ctx.strokeStyle = 'rgba(232, 121, 249, 0.9)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(pAct.x, pAct.y);
      ctx.stroke();

      // Solid/dashed subsequent flight plan legs
      if (legs.length > 1) {
        ctx.strokeStyle = 'rgba(217, 70, 239, 0.65)';
        ctx.lineWidth = 1.3;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        for (let i = activeIdx; i < legs.length; i++) {
          const pt = worldToNd(legs[i].x, legs[i].z);
          if (i === activeIdx) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Draw waypoint diamonds & names
      ctx.font = 'bold 8px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (let i = activeIdx; i < legs.length; i++) {
        const lg = legs[i];
        const pt = worldToNd(lg.x, lg.z);
        if (Math.hypot(pt.x - cx, pt.y - cy) > radius - 2) continue;
        const isNext = i === activeIdx;
        ctx.fillStyle = lg.isDestination ? '#facc15' : isNext ? '#f0abfc' : '#c084fc';
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y - 3.8);
        ctx.lineTo(pt.x + 3.8, pt.y);
        ctx.lineTo(pt.x, pt.y + 3.8);
        ctx.lineTo(pt.x - 3.8, pt.y);
        ctx.closePath();
        ctx.fill();
        ctx.fillText(lg.shortName || lg.name, pt.x + 5, pt.y - 4);
      }
    }

    // Draw nearby airports from Beijing & Hebei database (with ICAO + distance & de-cluttering)
    const nearbySorted = [];
    if (allAirportsLocal) {
      for (const ap of allAirportsLocal) {
        const dx = ap.x - physics.position.x;
        const dz = ap.z - physics.position.z;
        const distKm = Math.hypot(dx, dz) / 1000;
        const brg = Math.round(dirXZToHeading(dx, dz)) % 360;
        nearbySorted.push({ ...ap, distKm, brg });
      }
      nearbySorted.sort((a, b) => a.distKm - b.distKm);

      const placedLabels = [];
      ctx.font = '8px Consolas, "PingFang SC", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';

      for (const ap of nearbySorted) {
        const pt = worldToNd(ap.x, ap.z);
        if (Math.hypot(pt.x - cx, pt.y - cy) > radius - 4) continue;
        const isCurrent = ap.icao === airport.icao;
        const isDest = ap.icao === destIcao;

        // Airport circle-with-runway-bar symbol
        const col = isDest ? '#facc15' : isCurrent ? '#4ade80' : '#38bdf8';
        ctx.strokeStyle = col;
        ctx.lineWidth = isDest || isCurrent ? 1.5 : 1.1;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, isDest || isCurrent ? 3.8 : 2.8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(pt.x - 2.5, pt.y);
        ctx.lineTo(pt.x + 2.5, pt.y);
        ctx.stroke();

        // De-cluttered label: always label active/dest; label nearby featured/closest airports if no overlap
        const tooClose = placedLabels.some((p) => Math.abs(p.x - pt.x) < 36 && Math.abs(p.y - pt.y) < 11);
        if (isDest || isCurrent || (!tooClose && (ap.featured || ap.distKm < this.ndRangeKm * 0.75))) {
          placedLabels.push(pt);
          ctx.fillStyle = col;
          const shortCn = (ap.cnName || '').replace(/国际机场|机场/g, '').slice(0, 4);
          const distStr = ap.distKm < 10 ? `${ap.distKm.toFixed(1)}k` : `${Math.round(ap.distKm)}k`;
          const lbl = this.ndRangeKm <= 25 && shortCn ? `${ap.icao} ${shortCn}` : `${ap.icao} ${distStr}`;
          ctx.fillText(lbl, pt.x + 5, pt.y - 2);
        }
      }
    }

    // Draw live NPC aircraft blips (TCAS style)
    if (npcs) {
      ctx.font = '8px Consolas, monospace';
      const playerAltFt = physics.altitudeM * M_TO_FT;
      for (const n of npcs) {
        const pt = worldToNd(n.x, n.z);
        if (Math.hypot(pt.x - cx, pt.y - cy) > radius - 3) continue;
        const relAltHund = Math.round((n.altFt - playerAltFt) / 100);
        const isClose = Math.hypot(n.x - physics.position.x, n.z - physics.position.z) < 4000 && Math.abs(relAltHund) < 12;
        const col = isClose ? '#fbbf24' : '#7dd3fc';

        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y - 3);
        ctx.lineTo(pt.x + 3, pt.y);
        ctx.lineTo(pt.x, pt.y + 3);
        ctx.lineTo(pt.x - 3, pt.y);
        ctx.closePath();
        ctx.fill();

        const relHdg = (n.headingDeg - physics.headingDeg) * DEG2RAD;
        ctx.strokeStyle = col;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y);
        ctx.lineTo(pt.x + Math.sin(relHdg) * 7, pt.y - Math.cos(relHdg) * 7);
        ctx.stroke();

        const altStr = `${relAltHund >= 0 ? '+' : ''}${relAltHund}`;
        ctx.fillStyle = col;
        ctx.textAlign = 'left';
        ctx.fillText(altStr, pt.x + 4, pt.y + 3);
      }
    }
    ctx.restore();

    // Rotating Compass Rose Ticks & Labels
    ctx.save();
    ctx.translate(cx, cy);
    ctx.font = 'bold 9px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let deg = 0; deg < 360; deg += 15) {
      const relRad = (deg - physics.headingDeg) * DEG2RAD;
      const sx = Math.sin(relRad);
      const sy = -Math.cos(relRad);
      const isMajor = deg % 30 === 0;
      ctx.strokeStyle = isMajor ? 'rgba(226, 232, 240, 0.85)' : 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = isMajor ? 1.2 : 0.8;
      ctx.beginPath();
      ctx.moveTo(sx * radius, sy * radius);
      ctx.lineTo(sx * (radius - (isMajor ? 5 : 3)), sy * (radius - (isMajor ? 5 : 3)));
      ctx.stroke();

      if (deg % 90 === 0) {
        const lbl = deg === 0 ? 'N' : deg === 90 ? 'E' : deg === 180 ? 'S' : 'W';
        ctx.fillStyle = deg === 0 ? '#f87171' : '#e2e8f0';
        ctx.fillText(lbl, sx * (radius + 9), sy * (radius + 9));
      } else if (deg % 30 === 0) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '8px Consolas, monospace';
        ctx.fillText(String(deg / 10), sx * (radius + 9), sy * (radius + 9));
        ctx.font = 'bold 9px Consolas, monospace';
      }
    }

    // Active Flight Plan Bearing Bug on Compass Rim (gold triangle)
    if (flightPlanLocal && flightPlanLocal.legs && flightPlanLocal.legs.length > 0) {
      const activeLeg = flightPlanLocal.legs[clamp(flightPlanLocal.activeLegIndex || 0, 0, flightPlanLocal.legs.length - 1)];
      const legBrg = dirXZToHeading(activeLeg.x - physics.position.x, activeLeg.z - physics.position.z);
      const lRad = (legBrg - physics.headingDeg) * DEG2RAD;
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(Math.sin(lRad) * radius, -Math.cos(lRad) * radius, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Landing Guidance Recommended Heading Bug on Compass Rim (cyan triangle)
    if (landingGuidance && landingGuidance.enabled) {
      const gRad = (landingGuidance.targetHeadingDeg - physics.headingDeg) * DEG2RAD;
      const gx = Math.sin(gRad);
      const gy = -Math.cos(gRad);
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.moveTo(gx * (radius - 5), gy * (radius - 5));
      ctx.lineTo(gx * (radius + 2) - gy * 3.2, gy * (radius + 2) + gx * 3.2);
      ctx.lineTo(gx * (radius + 2) + gy * 3.2, gy * (radius + 2) - gx * 3.2);
      ctx.closePath();
      ctx.fill();
    }

    // AP Heading Bug (magenta)
    const bugRad = (physics.ap.targetHeadingDeg - physics.headingDeg) * DEG2RAD;
    const bx = Math.sin(bugRad);
    const by = -Math.cos(bugRad);
    if (physics.ap.enabled) {
      ctx.strokeStyle = 'rgba(232, 121, 249, 0.55)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(bx * radius, by * radius);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = '#e879f9';
    ctx.beginPath();
    ctx.arc(bx * radius, by * radius, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Player Aircraft Icon at center
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 6);
    ctx.lineTo(cx, cy + 6);
    ctx.moveTo(cx - 6, cy);
    ctx.lineTo(cx + 6, cy);
    ctx.moveTo(cx - 3, cy + 5);
    ctx.lineTo(cx + 3, cy + 5);
    ctx.stroke();

    // Top Heading Digital Readout Box
    ctx.fillStyle = '#0f172a';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1;
    ctx.fillRect(cx - 21, 5, 42, 16);
    ctx.strokeRect(cx - 21, 5, 42, 16);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 10px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${String(Math.round(physics.headingDeg) % 360).padStart(3, '0')}°`, cx, 13);

    // Line 1: Active Flight Plan Leg OR Active Departure Runway
    if (flightPlanLocal && flightPlanLocal.legs && flightPlanLocal.legs.length > 0) {
      const idx = clamp(flightPlanLocal.activeLegIndex || 0, 0, flightPlanLocal.legs.length - 1);
      const leg = flightPlanLocal.legs[idx];
      const dx = leg.x - physics.position.x;
      const dz = leg.z - physics.position.z;
      const distKm = Math.hypot(dx, dz) / 1000;
      const brg = Math.round(dirXZToHeading(dx, dz)) % 360;
      const prefix = leg.isDestination
        ? '转场'
        : `航点${flightPlanLocal.legs.length > 1 ? ` ${idx + 1}/${flightPlanLocal.legs.length}` : ''}`;
      this.elNdInfo.textContent = `${prefix} ${leg.shortName || leg.name} · ${distKm.toFixed(1)}km · ${String(brg).padStart(3, '0')}°`;
      this.elNdInfo.className = 'mono-truncate nd-route-active';
    } else if (landingGuidance && landingGuidance.enabled && landingGuidance.runway) {
      const rwy = landingGuidance.runway;
      const distKm = landingGuidance.horizDistToTdM / 1000;
      const brg = Math.round(dirXZToHeading(rwy.tdX - physics.position.x, rwy.tdZ - physics.position.z)) % 360;
      this.elNdInfo.textContent = `${rwy.icao} RWY${rwy.ident} (${landingGuidance.phase.short}) · ${distKm.toFixed(1)}km · ${String(brg).padStart(3, '0')}°`;
      this.elNdInfo.className = 'mono-truncate';
    } else if (runwaysLocal && runwaysLocal[0]) {
      const selIdx = clamp(activeRunwayIndex || 0, 0, runwaysLocal.length - 1);
      const rwy = runwaysLocal[selIdx] || runwaysLocal[0];
      const dx = rwy.leX - physics.position.x;
      const dz = rwy.leZ - physics.position.z;
      const distKm = Math.hypot(dx, dz) / 1000;
      const brg = Math.round(dirXZToHeading(dx, dz)) % 360;
      this.elNdInfo.textContent = `${airport.icao} RWY${rwy.leIdent} · ${distKm.toFixed(1)}km · ${String(brg).padStart(3, '0')}°`;
      this.elNdInfo.className = 'mono-truncate';
    }

    // Line 2: Nearby Airports Live Info (closest 2 neighboring major/civil airports with ICAO, short Chinese name, distance & bearing)
    if (this.elNdNearby && nearbySorted.length > 0) {
      const away = nearbySorted.filter((a) => a.distKm > 4.5);
      const featuredAway = away.filter((a) => a.featured);
      const closest = (featuredAway.length >= 2 ? featuredAway : away.length > 0 ? away : nearbySorted).slice(0, 2);
      const text = closest
        .map((a) => {
          const rawShort = (a.cnName || '').replace(/国际机场|机场/g, '').replace(/^北京|^河北/, '');
          const hasCjk = /[\u4e00-\u9fa5]/.test(rawShort);
          const shortCn = hasCjk ? rawShort.slice(0, 2) : '';
          return `${a.icao}${shortCn} ${a.distKm.toFixed(0)}km/${String(a.brg).padStart(3, '0')}°`;
        })
        .join(' · ');
      this.elNdNearby.textContent = `近场: ${text}`;
      this.elNdNearby.title = nearbySorted
        .slice(0, 6)
        .map((a) => `${a.icao} ${a.cnName}: ${a.distKm.toFixed(1)}km (${String(a.brg).padStart(3, '0')}°)`)
        .join('\n');
    }
  }

  _updateLandingAidPanel(g, physics) {
    if (!this.elLaPanel) return;

    const panelOpen = Boolean(g && g.panelOpen);
    const aidActive = Boolean(g && (g.enabled || g.show3DPath));
    this.elLaPanel.classList.toggle('hidden', !panelOpen);
    this.elLaReopenBtn?.classList.toggle('hidden', panelOpen);
    this.elLaReopenBtn?.classList.toggle('aid-active', aidActive);

    // Update top-center Radio Altitude Callout banner whenever ILS guidance is enabled (even if panel is hidden!)
    if (this.elRaCallout) {
      if (g && g.enabled && g.raCallout) {
        this.elRaCallout.textContent = g.raCallout;
        this.elRaCallout.classList.add('active');
        this.elRaCallout.classList.toggle('retard', g.raCallout.startsWith('RETARD'));
      } else {
        this.elRaCallout.classList.remove('active', 'retard');
      }
    }

    if (!panelOpen) return;

    // 1. Header FMA pills & Runway Info
    const setFma = (el, mode) => {
      if (!el) return;
      el.textContent = mode;
      el.className =
        'fma-pill ' +
        (mode === 'LOC' || mode === 'G/S'
          ? 'captured'
          : mode.endsWith('*')
            ? 'capturing'
            : mode === 'ARM'
              ? 'armed'
              : '');
    };
    setFma(this.elLaFmaLoc, g.locMode);
    setFma(this.elLaFmaGs, g.gsMode);

    const sideLabel = g.pattern.side === 1 ? '右五边' : '左五边';
    const rwyHdgStr = String(Math.round(g.runway.headingDeg) % 360).padStart(3, '0');
    const appShort = APPROACH_SUB_LABELS[g.approachType] || '';
    this.elLaRwyBadge.textContent = `${g.runway.icao} RWY ${g.runway.ident} (${rwyHdgStr}°)${appShort ? ` · ${appShort}` : ''}`;
    if (this.elLaSideBtn) this.elLaSideBtn.textContent = sideLabel;
    if (this.elLaIlsBtn) this.elLaIlsBtn.classList.toggle('active', g.enabled);
    if (this.elLa3dBtn) this.elLa3dBtn.classList.toggle('active', g.show3DPath);

    // 2. Phase Stepper Progress
    const curStepIdx = g.phase.index;
    const phaseOrder = { downwind: 1, turn_base: 2, base: 3, turn_final: 4, final: 5, flare: 6 };
    for (const stepEl of this.elLaSteps) {
      const idx = phaseOrder[stepEl.dataset.phase] || 0;
      const isActive = stepEl.dataset.phase === g.phaseId || (g.phaseId === 'rollout' && idx === 6);
      const isPassed = curStepIdx > idx;
      stepEl.classList.toggle('active', isActive);
      stepEl.classList.toggle('passed', isPassed);
      stepEl.classList.toggle('turn-alert', isActive && g.turnAlertActive);
    }

    // 3. Directive Banner
    this.elLaHeadline.textContent = g.stabilized.unstableGoAround
      ? '⚠ 进近不稳定 (UNSTABLE) · 建议推满油门复飞！'
      : g.headline;
    this.elLaSubadvice.textContent = g.stabilized.unstableGoAround
      ? '离地不足 600ft 且构型/航道超限！按 Shift 推满油门拉起复飞，或立即修正构型。'
      : g.subAdvice;
    this.elLaDirectiveBox.className =
      'la-directive-box' +
      (g.stabilized.unstableGoAround
        ? ' goaround-alert'
        : g.phaseId === 'flare' || g.phaseId === 'rollout'
          ? ' flare-alert'
          : g.turnAlertActive
            ? ' turn-alert'
            : '');

    // 4. ILS LOC & G/S Deviation Bars
    // LOC: -1 = fly left (diamond left), +1 = fly right (diamond right)
    const locPct = clamp(50 + g.locDeflection * 42, 8, 92);
    if (this.elLaLocDiamond) {
      this.elLaLocDiamond.style.left = `${locPct}%`;
      this.elLaLocDiamond.className =
        'la-diamond' +
        (g.locCaptured ? ' captured' : Math.abs(g.locDeflection) >= 0.98 ? ' hollow' : '');
    }
    if (this.elLaLocVal) {
      const absXt = Math.abs(Math.round(g.crossTrackM));
      this.elLaLocVal.textContent =
        absXt < 20
          ? '居中 ✓'
          : `${g.crossTrackM > 0 ? '右' : '左'}${absXt >= 1000 ? `${(absXt / 1000).toFixed(1)}k` : `${absXt}m`}`;
    }

    // G/S: horizontalized bar where left = low (偏低), center = 3.0°, right = high (偏高)
    // Note: gsDeflection = +1 when low, -1 when high => so high is (-gsDeflection) > 0 => right side!
    const gsPct = clamp(50 - g.gsDeflection * 42, 8, 92);
    if (this.elLaGsDiamond) {
      this.elLaGsDiamond.style.left = `${gsPct}%`;
      this.elLaGsDiamond.className =
        'la-diamond gs' +
        (g.gsCaptured ? ' captured' : Math.abs(g.gsDeflection) >= 0.98 ? ' hollow' : '');
    }
    if (this.elLaGsVal) {
      const errM = Math.round(g.gsAltErrM);
      this.elLaGsVal.textContent =
        Math.abs(errM) < 12 ? `${g.gsActualAngleDeg.toFixed(1)}° ✓` : `${errM > 0 ? '+' : ''}${errM}m`;
    }

    // PAPI 4 Lights & Wind / WCA
    for (let i = 0; i < 4; i++) {
      const dot = this.elLaPapiDots[i];
      if (!dot) continue;
      dot.className = `papi-dot ${g.papiLights[i] === 'W' ? 'white' : 'red'}`;
    }
    if (this.elLaPapiTxt) this.elLaPapiTxt.textContent = g.papiText;
    if (this.elLaWindWca) {
      const hwStr = g.headwindKt >= 0 ? `顶风 ${g.headwindKt}kt` : `顺风 ${-g.headwindKt}kt`;
      const wcaStr = Math.abs(g.wcaDeg) < 0.5 ? '偏流 0°' : `偏流 ${g.wcaDeg > 0 ? '+' : ''}${g.wcaDeg.toFixed(0)}°`;
      this.elLaWindWca.textContent = `${hwStr} · ${wcaStr}`;
    }

    // 5. Key Leg Metric & Turn Kinematics
    if (this.elLaMetricLbl) this.elLaMetricLbl.textContent = g.keyMetricLabel;
    if (this.elLaMetricVal) this.elLaMetricVal.textContent = g.keyMetricValue;
    if (this.elLaTurnVal) {
      if (physics.onGround) {
        this.elLaTurnVal.textContent = '地面状态 · 用 Q/E 保持跑道中线';
      } else {
        const bankAbs = Math.abs(g.recommendedBankDeg || g.profile.recommendedBankDeg);
        const rateAbs = Math.abs(g.recommendedTurnRateDegS || (9.81 * Math.tan(bankAbs * DEG2RAD) / Math.max(physics.groundSpeedMs, 35) * (180 / Math.PI)));
        this.elLaTurnVal.textContent = `${Math.round(bankAbs)}° · 建议 ${rateAbs.toFixed(1)}°/s (实测 ${Math.abs(g.curYawRateDegS).toFixed(1)}°/s) · R${(g.turnRadiusM / 1000).toFixed(1)}k`;
      }
    }

    // 6. 4-Cell Configuration Combo Matrix
    const setCardStatus = (el, st) => {
      if (!el) return;
      el.className = `la-param-card st-${st}`;
    };
    setCardStatus(this.elLaCardSpd, g.spdStatus);
    this.elLaPSpd.textContent = `${g.curIasKt} / ${g.targetIasKt} KT`;
    this.elLaPSpdHint.textContent =
      Math.abs(g.spdDiffKt) <= 8 ? '空速合适 ✓' : g.spdDiffKt > 0 ? `偏快 +${g.spdDiffKt}kt · 收油门` : `偏慢 ${g.spdDiffKt}kt · 加油门`;

    setCardStatus(this.elLaCardVs, g.vsStatus);
    this.elLaPVs.textContent = `${g.curVsFpm >= 0 ? '+' : ''}${g.curVsFpm} / ${g.targetVsFpm}`;
    const vsDiff = g.curVsFpm - g.targetVsFpm;
    this.elLaPVsHint.textContent =
      Math.abs(vsDiff) <= 180 ? '下降率稳定 ✓' : vsDiff > 0 ? '下降不足 · 略收油门' : '下沉偏快 · 加油门稳住';

    setCardStatus(this.elLaCardFlaps, g.flapStatus);
    if (g.profile.isVtol) {
      this.elLaPFlaps.textContent = 'VTOL 无襟翼';
      this.elLaPFlapsHint.textContent = '直接用油门/俯仰控速';
    } else {
      this.elLaPFlaps.textContent = `${g.curFlapDeg}° / ${g.targetFlapDeg}°`;
      this.elLaPFlapsHint.textContent =
        g.curFlapDeg === g.targetFlapDeg
          ? '襟翼到位 ✓'
          : g.curFlapDeg < g.targetFlapDeg
            ? `请按 F 放至 ${g.targetFlapDeg}°`
            : `可按 V 收至 ${g.targetFlapDeg}°`;
    }

    setCardStatus(this.elLaCardGear, g.gearStatus);
    this.elLaPGear.textContent = `${g.curGearDown ? '已放' : '已收'} / ${g.targetGearDown ? '放下' : '收起'}`;
    this.elLaPGearHint.textContent =
      g.curGearDown === g.targetGearDown
        ? '构型正确 ✓'
        : g.targetGearDown
          ? '⚠ 请按 G 放下起落架！'
          : '当前阶段可暂收起';

    // 7. Trim Reference & Stabilized Approach Gate
    const tgtHdgStr = String(Math.round(g.targetHeadingDeg) % 360).padStart(3, '0');
    this.elLaTrimVal.textContent = `配平参考：航向 ${tgtHdgStr}° · 俯仰 ${g.recPitchDeg >= 0 ? '+' : ''}${g.recPitchDeg.toFixed(1)}° · 油门 ~${g.recThrottlePct}%`;

    const setStabPill = (el, ok) => {
      if (!el) return;
      el.className = `st-pill ${ok ? 'pass' : 'fail'}`;
    };
    const ck = g.stabilized.checks;
    setStabPill(this.elLaStabLoc, ck.loc);
    setStabPill(this.elLaStabGs, ck.gs);
    setStabPill(this.elLaStabSpd, ck.spd);
    setStabPill(this.elLaStabVs, ck.vs);
    setStabPill(this.elLaStabCfg, ck.cfg);
    if (this.elLaStabBadge) {
      if (g.stabilized.isStabilized) {
        this.elLaStabBadge.textContent = 'STABILIZED ✓';
        this.elLaStabBadge.className = 'la-stab-badge ok';
      } else if (g.stabilized.unstableGoAround) {
        this.elLaStabBadge.textContent = '建议复飞！';
        this.elLaStabBadge.className = 'la-stab-badge danger';
      } else {
        this.elLaStabBadge.textContent = `${g.stabilized.passCount}/5 建立中`;
        this.elLaStabBadge.className = 'la-stab-badge warn';
      }
    }

    // 8. Populate Aircraft-Specific 5-Leg Reference Table (only when aircraft or runway/side changes)
    const refSig = `${g.runway.key}_${g.pattern.side}_${g.profile.vRefKt || (g.profile.isDrone ? 'drn' : 'vtl')}`;
    if (refSig !== this._lastRefSignature && this.elLaRefTbody) {
      this._lastRefSignature = refSig;
      this.elLaRefTbody.innerHTML = g.referenceTable
        .map(
          (row) => `
          <tr>
            <td>${row.stage}</td>
            <td>${row.hdg}</td>
            <td>${row.ias}</td>
            <td>${row.vs}</td>
            <td>${row.flaps}/${row.gear}</td>
          </tr>`,
        )
        .join('');
      if (this.elLaRefTips) {
        const turnRule = g.profile.isVtol
          ? `转弯建议坡度 ${g.profile.recommendedBankDeg}°，关注 ND 白色预测弧线压准跑道延长线。`
          : `核心法则：俯仰控空速，油门控下滑道。三转四/四转五使用 ${g.profile.recommendedBankDeg}° 坡度（约 3°/s），参考 ND 雷达白色预测弧线对准跑道中线；AGL 18m 以下收光油门轻拉至 +5° 拉平接地。`;
        this.elLaRefTips.textContent = turnRule;
      }
    }
  }

  _updateNpcLabels(npcs, flightPlanLocal, playerPos, camera, viewportW, viewportH) {
    if (!this.elNpcLabelLayer) return;
    if (!camera) {
      this.elNpcLabelLayer.style.display = 'none';
      return;
    }
    this.elNpcLabelLayer.style.display = 'block';
    if (!this._tmpVec) this._tmpVec = camera.position.clone();

    const activeIds = new Set();

    // 1. Nearby NPC traffic callsign labels
    if (this.showNpcTags && npcs) {
      for (const n of npcs) {
        const distM = Math.hypot(n.x - playerPos.x, n.y - playerPos.y, n.z - playerPos.z);
        if (distM > 14000 || distM < 45) continue;

        this._tmpVec.set(n.x, n.y + 18, n.z).project(camera);
        if (this._tmpVec.z > 1) continue;

        const sx = (this._tmpVec.x * 0.5 + 0.5) * viewportW;
        const sy = (-this._tmpVec.y * 0.5 + 0.5) * viewportH;
        if (sx < 10 || sx > viewportW - 10 || sy < 10 || sy > viewportH - 190) continue;

        const key = `npc_${n.id}`;
        activeIds.add(key);
        let node = this._npcLabelNodes.get(key);
        if (!node) {
          node = document.createElement('div');
          node.className = 'npc-tag';
          this.elNpcLabelLayer.appendChild(node);
          this._npcLabelNodes.set(key, node);
        }
        node.style.transform = `translate(${Math.round(sx)}px, ${Math.round(sy)}px)`;
        node.innerHTML = `<span class="npc-cs">${n.callsign}</span> <span class="npc-meta">${n.modelId} · ${(distM / 1000).toFixed(1)}km · ${n.phaseLabel}</span>`;
      }
    }

    // 2. Active Flight Plan Next Waypoint / Destination 3D Sky Marker
    if (flightPlanLocal && flightPlanLocal.legs && flightPlanLocal.legs.length > 0) {
      const idx = clamp(flightPlanLocal.activeLegIndex || 0, 0, flightPlanLocal.legs.length - 1);
      const leg = flightPlanLocal.legs[idx];
      const markerY = leg.isDestination ? (leg.elevM || 40) + 120 : Math.max(playerPos.y, 1200);
      this._tmpVec.set(leg.x, markerY, leg.z).project(camera);
      if (this._tmpVec.z <= 1) {
        const sx = clamp((this._tmpVec.x * 0.5 + 0.5) * viewportW, 24, viewportW - 150);
        const sy = clamp((-this._tmpVec.y * 0.5 + 0.5) * viewportH, 48, viewportH - 210);
        const distKm = Math.hypot(leg.x - playerPos.x, leg.z - playerPos.z) / 1000;
        const key = 'active_wpt';
        activeIds.add(key);
        let node = this._npcLabelNodes.get(key);
        if (!node) {
          node = document.createElement('div');
          node.className = 'wpt-sky-tag';
          this.elNpcLabelLayer.appendChild(node);
          this._npcLabelNodes.set(key, node);
        }
        node.style.transform = `translate(${Math.round(sx)}px, ${Math.round(sy)}px)`;
        node.innerHTML = `<span class="wpt-diamond">◆</span> <b>${leg.isDestination ? '目标 ' : ''}${leg.shortName || leg.name}</b> <span>${distKm.toFixed(1)} km</span>`;
      }
    }

    for (const [id, node] of this._npcLabelNodes.entries()) {
      if (!activeIds.has(id)) {
        node.remove();
        this._npcLabelNodes.delete(id);
      }
    }
  }
}
