import { M_TO_FT, MS_TO_KT } from '../world/geo.js';

/**
 * Computes consistent takeoff V-speeds (KIAS) for any fixed-wing aircraft spec:
 * - V1: Decision speed on takeoff roll (cannot abort safely past V1)
 * - VR: Rotation speed on runway (pull back to lift off)
 * - V2: Takeoff safety climb speed (achieved after liftoff at screen height)
 */
export function computeTakeoffVSpeeds(spec) {
  const p = spec?.physics || {};
  if (p.vtol) return null;
  const vrKt = Math.round((p.takeoffSpeedMs || 75) * MS_TO_KT);
  const stallKt = (p.stallSpeedMs || 62) * MS_TO_KT;
  const v1Kt = Math.round(Math.max(vrKt - 10, stallKt * 1.05));
  const v2Kt = vrKt + 10;
  return { v1Kt, vrKt, v2Kt };
}

const RA_THRESHOLDS_FT = [
  { ft: 2500, text: 'Twenty-five hundred', rate: 1.04 },
  { ft: 1000, text: 'One thousand', rate: 1.06 },
  { ft: 500, text: 'Five hundred', rate: 1.08 },
  { ft: 400, text: 'Four hundred', rate: 1.08 },
  { ft: 300, text: 'One hundred above', rate: 1.08 },
  { ft: 200, text: 'Minimums', rate: 1.06, priority: 2 },
  { ft: 100, text: 'One hundred', rate: 1.1 },
  { ft: 50, text: 'Fifty', rate: 1.16 },
  { ft: 40, text: 'Forty', rate: 1.18 },
  { ft: 30, text: 'Thirty', rate: 1.2 },
  { ft: 20, text: 'Twenty', rate: 1.2 },
  { ft: 10, text: 'Ten', rate: 1.22 },
];

/**
 * Authentic Commercial Flight-Deck Voice & Aural Warning System (PM / EGPWS / FWC).
 *
 * Combines:
 * 1. Zero-latency Web Audio synthesized cockpit aural warnings:
 *    - Autopilot Disconnect Cavalry Charge (750 <-> 1000 Hz warble) & Engage click
 *    - EGPWS "WHOOP WHOOP" rising sweep before "TERRAIN, TERRAIN! PULL UP!"
 *    - Overspeed mechanical solenoid Clacker (~7.5 Hz)
 *    - Stall Stick Shaker + dual-tone cricket
 *    - Altitude capture C-Chord & Master Warning / Master Caution chimes
 * 2. Priority-queued aviation English SpeechSynthesis callouts:
 *    - Takeoff roll: "Thrust set", "Eighty knots", "V one", "Rotate", "Positive climb", "V two"
 *    - Gear / Rollout: "Gear up", "Gear down", "Spoilers", "Reverse green", "Seventy knots"
 *    - Radio Altimeter: 2500, 1000, 500, 400, "One hundred above", "Minimums", 100, 50, 40, 30, 20/"Retard", 10
 *    - GPWS & Abnormal: "Terrain, terrain! Pull up!", "Windshear!", "Sink rate!", "Don't sink!",
 *      "Too low, gear!", "Too low, flaps!", "Glideslope", "Stall! Stall!", "Overspeed", "Autopilot", "Engine fire"
 */
export class CockpitVoice {
  constructor(flightAudio) {
    this.flightAudio = flightAudio;
    this.enabled = true;
    this.muted = false;

    this._speechSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;
    this._selectedVoice = null;
    this._speechQueue = [];
    this._speaking = false;
    this._currentPriority = 0;
    this._speakTimer = null;
    this._speakScheduledAt = 0;
    this._utterWatchdog = null;

    if (this._speechSupported) {
      this._pickVoice();
      window.speechSynthesis.addEventListener?.('voiceschanged', () => this._pickVoice());
    }

    this._resetState();
  }

  _pickVoice() {
    if (!this._speechSupported) return;
    const voices = window.speechSynthesis.getVoices() || [];
    if (voices.length === 0) return;

    const preferredNames = [
      'Microsoft Mark',
      'Microsoft David',
      'Microsoft Guy',
      'Microsoft Andrew',
      'Google US English',
      'Microsoft Zira',
      'Microsoft Aria',
    ];
    for (const name of preferredNames) {
      const match = voices.find((v) => v.name && v.name.includes(name));
      if (match) {
        this._selectedVoice = match;
        return;
      }
    }
    this._selectedVoice =
      voices.find((v) => v.lang === 'en-US') ||
      voices.find((v) => v.lang && v.lang.startsWith('en')) ||
      null;
  }

  _resetState() {
    this._armTimerSec = 0;
    this._prevOnGround = true;
    this._prevApEnabled = false;
    this._prevAthrEnabled = false;
    this._prevGearDown = true;
    this._prevReverseThrust = false;
    this._prevSpeedbrake = false;
    this._prevStall = false;
    this._prevOverspeed = false;
    this._prevFuelLow = false;
    this._prevFuelExhausted = false;
    this._prevDeadEngines = 0;
    this._prevEngineFire = false;
    this._prevAglFt = null;
    this._altAlertArmed = false;

    // Per-takeoff callout flags
    this._takeoffRollActive = false;
    this._calledThrustSet = false;
    this._called80Kt = false;
    this._calledV1 = false;
    this._calledVR = false;
    this._calledPositiveClimb = false;
    this._calledV2 = false;
    this._justTookOffSec = 999;

    // Landing rollout callouts
    this._rolloutArmed = false;
    this._calledRollout70 = false;
    this._calledRetard = false;
    this._calledRetardLow = false;

    // Cooldown timestamps (ms; -1e9 ensures immediate first trigger even right after page load)
    this._lastPullUpAt = -1e9;
    this._lastWindshearAt = -1e9;
    this._lastSinkRateAt = -1e9;
    this._lastDontSinkAt = -1e9;
    this._lastTooLowAt = -1e9;
    this._lastGlideslopeAt = -1e9;
    this._lastStallVoiceAt = -1e9;
    this._lastOverspeedVoiceAt = -1e9;

    // Continuous aural synthesis timers
    this._clackerNextAt = 0;
    this._shakerNextAt = 0;
    this._gpwsToneNextAt = 0;
    this._noiseBuffer = null;

    this.lastCalloutText = '';
    this.lastCalloutAt = 0;
  }

  /** Call whenever a flight scenario is (re-)deployed so no stale edge triggers fire on frame 1. */
  reset(physics = null) {
    this.stopAllSpeech();
    this._resetState();
    if (physics) {
      this._prevOnGround = Boolean(physics.onGround);
      this._prevApEnabled = Boolean(physics.ap?.enabled);
      this._prevAthrEnabled = Boolean(physics.ap?.autoThrottle);
      this._prevGearDown = Boolean(physics.gearDown);
      this._prevReverseThrust = Boolean(physics.reverseThrust);
      this._prevSpeedbrake = Boolean(physics.speedbrake);
      this._prevFuelLow = Boolean(physics.fuelEnabled && physics.fuelLow);
      this._prevFuelExhausted = Boolean(physics.fuelEnabled && physics.fuelExhausted);
      this._prevAglFt = (physics.aglM || 0) * M_TO_FT;
      // Already airborne scenario: mark takeoff callouts as already completed
      if (!physics.onGround) {
        this._calledThrustSet = true;
        this._called80Kt = true;
        this._calledV1 = true;
        this._calledVR = true;
        this._calledPositiveClimb = true;
        this._calledV2 = true;
        this._rolloutArmed = true;
      }
    }
    // Brief grace period after deploy so initial airspeed/AGL state settles cleanly
    this._armTimerSec = 0.65;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (!this.enabled) {
      this.stopAllSpeech();
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.muted) {
      this.stopAllSpeech();
    }
  }

  stopAllSpeech() {
    this._speechQueue.length = 0;
    this._speaking = false;
    this._currentPriority = 0;
    clearTimeout(this._speakTimer);
    this._speakTimer = null;
    this._speakScheduledAt = 0;
    clearTimeout(this._utterWatchdog);
    this._utterWatchdog = null;
    if (this._speechSupported) {
      try {
        window.speechSynthesis.cancel();
      } catch (_) {}
    }
  }

  _getAudioNodes() {
    const fa = this.flightAudio;
    if (!fa || !fa.started || !fa.ctx || fa.ctx.state !== 'running' || this.muted || !this.enabled) {
      return null;
    }
    return { ctx: fa.ctx, out: fa.masterGain || fa.ctx.destination };
  }

  _getNoiseBuffer(ctx) {
    if (this._noiseBuffer && this._noiseBuffer.sampleRate === ctx.sampleRate) {
      return this._noiseBuffer;
    }
    const len = Math.floor(ctx.sampleRate * 0.25);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this._noiseBuffer = buf;
    return buf;
  }

  // =========================================================================
  // Web Audio Flight-Deck Aural Warnings & Chimes
  // =========================================================================

  /** Boeing/Airbus AP Disconnect Cavalry Charge: alternating 750 Hz <-> 1000 Hz warble (~1.05s). */
  playApDisconnect() {
    const audio = this._getAudioNodes();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    const pulses = [
      [0.0, 0.14, 760],
      [0.14, 0.14, 1020],
      [0.28, 0.14, 760],
      [0.42, 0.14, 1020],
      [0.56, 0.14, 760],
      [0.70, 0.16, 1020],
    ];

    for (const [offset, dur, freq] of pulses) {
      const osc = ctx.createOscillator();
      const sub = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const g = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now + offset);
      sub.type = 'square';
      sub.frequency.setValueAtTime(freq * 1.5, now + offset);

      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1400, now + offset);
      filter.Q.setValueAtTime(1.4, now + offset);

      g.gain.setValueAtTime(0.001, now + offset);
      g.gain.linearRampToValueAtTime(0.16, now + offset + 0.012);
      g.gain.setValueAtTime(0.16, now + offset + dur - 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + dur);

      osc.connect(filter);
      sub.connect(filter);
      filter.connect(g).connect(out);

      osc.start(now + offset);
      sub.start(now + offset);
      osc.stop(now + offset + dur + 0.01);
      sub.stop(now + offset + dur + 0.01);
    }
  }

  /** Subtle mechanical relay click when engaging AP. */
  playApEngage() {
    const audio = this._getAudioNodes();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.045);
    g.gain.setValueAtTime(0.12, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(g).connect(out);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  /** Crisp single chime for A/THR disconnect or Master Caution. */
  playSingleChime(freq = 988) {
    const audio = this._getAudioNodes();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.2, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    osc.connect(g).connect(out);
    osc.start(now);
    osc.stop(now + 0.45);
  }

  /** Boeing-style Altitude Alert C-Chord when capturing preselected altitude. */
  playAltAlertChord() {
    const audio = this._getAudioNodes();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const freqs = [523.25, 659.25, 783.99]; // C5 - E5 - G5
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      const t0 = now + idx * 0.04;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t0);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.11, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.62);
      osc.connect(g).connect(out);
      osc.start(t0);
      osc.stop(t0 + 0.65);
    });
  }

  /** Master Warning dual-tone siren chime (Engine fire / structural emergency). */
  playMasterWarning() {
    const audio = this._getAudioNodes();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    [
      [0.0, 0.13, 587],
      [0.14, 0.13, 880],
      [0.28, 0.13, 587],
      [0.42, 0.16, 880],
    ].forEach(([off, dur, f]) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, now + off);
      g.gain.setValueAtTime(0.14, now + off);
      g.gain.exponentialRampToValueAtTime(0.001, now + off + dur);
      osc.connect(g).connect(out);
      osc.start(now + off);
      osc.stop(now + off + dur + 0.01);
    });
  }

  /** Classic EGPWS "WHOOP WHOOP" rising frequency sweep before "PULL UP!". */
  playGpwsWhoopWhoop() {
    const audio = this._getAudioNodes();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    for (let k = 0; k < 2; k++) {
      const t0 = now + k * 0.22;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(420, t0);
      osc.frequency.exponentialRampToValueAtTime(1180, t0 + 0.17);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2200, t0);

      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.22, t0 + 0.015);
      g.gain.setValueAtTime(0.22, t0 + 0.14);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.19);

      osc.connect(lp).connect(g).connect(out);
      osc.start(t0);
      osc.stop(t0 + 0.2);
    }
  }

  /** Predictive Windshear two-tone urgent siren. */
  playWindshearTone() {
    const audio = this._getAudioNodes();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    for (let k = 0; k < 3; k++) {
      const t0 = now + k * 0.16;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(1120, t0);
      osc.frequency.linearRampToValueAtTime(740, t0 + 0.13);
      g.gain.setValueAtTime(0.14, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.14);
      osc.connect(g).connect(out);
      osc.start(t0);
      osc.stop(t0 + 0.15);
    }
  }

  /** Mechanical Overspeed Solenoid Clacker tick (~7.5 Hz). */
  playOverspeedTick() {
    const audio = this._getAudioNodes();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this._getNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1850, now);
    bp.Q.setValueAtTime(4.0, now);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.028);
    src.connect(bp).connect(g).connect(out);
    src.start(now);
    src.stop(now + 0.03);
  }

  /** Mechanical Stick Shaker rattle pulse (~24 Hz tactile yoke vibration). */
  playStickShakerBurst() {
    const audio = this._getAudioNodes();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(26, now);

    const src = ctx.createBufferSource();
    src.buffer = this._getNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(360, now);
    bp.Q.setValueAtTime(1.8, now);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    osc.connect(g);
    src.connect(bp).connect(g);
    g.connect(out);

    osc.start(now);
    src.start(now);
    osc.stop(now + 0.095);
    src.stop(now + 0.095);
  }

  // =========================================================================
  // Priority-Queued Flight Deck Speech Engine
  // =========================================================================

  /**
   * Queues a cockpit voice callout.
   * priority:
   *  3 = CRITICAL (Pull Up, Windshear, Stall) -> immediately interrupts current speech
   *  2 = HIGH (Overspeed, AP Disconnect, Minimums, Sink Rate, Too Low) -> interrupts priority 1
   *  1 = STANDARD (V1, Rotate, V2, RA heights, Gear) -> queued cleanly in order
   */
  say(text, { priority = 1, rate = 1.08, pitch = 0.96, volume = 1.0, delayMs = 0 } = {}) {
    if (!this.enabled || this.muted || !text) return;
    this.lastCalloutText = text;
    this.lastCalloutAt = performance.now();

    if (!this._speechSupported) return;

    // Deduplicate identical consecutive message already pending
    if (this._speechQueue.some((q) => q.text === text)) return;

    const item = { text, priority, rate, pitch, volume: Math.min(1, Math.max(0, volume)) };
    const now = performance.now();

    if (priority >= 3 || (priority === 2 && this._currentPriority < 2)) {
      this._speechQueue.unshift(item);
      if (this._speaking) {
        try {
          window.speechSynthesis.cancel();
        } catch (_) {}
        this._speaking = false;
        this._currentPriority = 0;
        clearTimeout(this._utterWatchdog);
        this._utterWatchdog = null;
      }
      clearTimeout(this._speakTimer);
      const waitMs = Math.max(30, delayMs);
      this._speakScheduledAt = now + waitMs;
      this._speakTimer = setTimeout(() => this._pumpQueue(), waitMs);
      return;
    }

    // Keep queue bounded so rapid altitude descent doesn't build up stale callouts
    if (this._speechQueue.length >= 6) {
      this._speechQueue.shift();
    }
    this._speechQueue.push(item);

    if (!this._speaking) {
      // Respect an already-pending delayed critical/tone-preceded slot (e.g. Cavalry Charge)
      if (this._speakTimer && this._speakScheduledAt > now + 10) {
        return;
      }
      clearTimeout(this._speakTimer);
      this._speakScheduledAt = now + delayMs;
      this._speakTimer = setTimeout(() => this._pumpQueue(), delayMs);
    }
  }

  _pumpQueue() {
    this._speakTimer = null;
    this._speakScheduledAt = 0;
    if (!this._speechSupported || !this.enabled || this.muted) return;
    if (this._speaking || this._speechQueue.length === 0) return;

    const synth = window.speechSynthesis;
    if (synth.paused) {
      try {
        synth.resume();
      } catch (_) {}
    }

    const item = this._speechQueue.shift();
    const utter = new SpeechSynthesisUtterance(item.text);
    utter.lang = 'en-US';
    if (this._selectedVoice) utter.voice = this._selectedVoice;
    utter.rate = item.rate;
    utter.pitch = item.pitch;
    utter.volume = item.volume;

    this._speaking = true;
    this._currentPriority = item.priority;

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(this._utterWatchdog);
      this._utterWatchdog = null;
      this._speaking = false;
      this._currentPriority = 0;
      if (this._speechQueue.length > 0) {
        this._speakTimer = setTimeout(() => this._pumpQueue(), 30);
      }
    };

    utter.onend = finish;
    utter.onerror = finish;
    // Watchdog prevents stuck speech queue if OS TTS drops the onend callback
    clearTimeout(this._utterWatchdog);
    this._utterWatchdog = setTimeout(finish, 5500);

    try {
      synth.speak(utter);
    } catch (_) {
      finish();
    }
  }

  // =========================================================================
  // Real-Time Flight State Callout & Warning Tracker
  // =========================================================================

  update({ dt = 0.016, physics, spec, guidance = null }) {
    if (!physics || !spec) return;
    if (!this.enabled || this.muted) {
      this._syncSnapshots(physics);
      return;
    }

    const nowMs = performance.now();
    const p = spec.physics || {};
    const isVtol = Boolean(p.vtol);
    const aglM = physics.aglM || 0;
    const aglFt = aglM * M_TO_FT;
    const iasKt = (physics.iasMs || 0) * MS_TO_KT;
    const vsMs = physics.verticalSpeedMs || 0;

    if (this._armTimerSec > 0) {
      this._armTimerSec = Math.max(0, this._armTimerSec - dt);
      this._syncSnapshots(physics);
      return;
    }

    // -----------------------------------------------------------------
    // 1. Autopilot & Auto-Throttle Disconnect / Engage Alerts
    // -----------------------------------------------------------------
    const apOn = Boolean(physics.ap?.enabled);
    const athrOn = Boolean(physics.ap?.autoThrottle);
    if (this._prevApEnabled && !apOn) {
      this.playApDisconnect();
      this.say('Autopilot', { priority: 2, rate: 1.05, delayMs: 280 });
    } else if (!this._prevApEnabled && apOn) {
      this.playApEngage();
    }

    if (this._prevAthrEnabled && !athrOn && !physics.onGround) {
      this.playSingleChime(988);
      this.say('Auto throttle', { priority: 2, rate: 1.08, delayMs: 180 });
    }

    // Altitude Capture C-Chord (approaching AP target altitude)
    if (!isVtol && !physics.onGround && apOn && physics.ap?.targetAltitudeFt != null) {
      const altErrFt = Math.abs(physics.altitudeM * M_TO_FT - physics.ap.targetAltitudeFt);
      if (altErrFt > 1200) {
        this._altAlertArmed = true;
      } else if (this._altAlertArmed && altErrFt <= 900 && altErrFt >= 250) {
        this._altAlertArmed = false;
        this.playAltAlertChord();
      }
    }

    // -----------------------------------------------------------------
    // 2. Engine Fire / Emergency Master Warning
    // -----------------------------------------------------------------
    const deadEngines =
      (physics.emergency?.engine1Failed || physics.damage?.engineFireL ? 1 : 0) +
      (physics.damage?.engineFireR ? 1 : 0);
    const anyFire = Boolean(physics.damage?.engineFireL || physics.damage?.engineFireR);

    if (anyFire && !this._prevEngineFire) {
      this.playMasterWarning();
      this.say('Engine fire', { priority: 3, rate: 1.08, delayMs: 240 });
    } else if (deadEngines > this._prevDeadEngines) {
      this.playMasterWarning();
      this.say('Engine failure', { priority: 2, rate: 1.05, delayMs: 240 });
    }

    // -----------------------------------------------------------------
    // 3. EGPWS Critical Alerts: Windshear / Terrain Pull Up / Sink Rate / Stall
    // -----------------------------------------------------------------
    if (physics.emergency?.active && physics.emergency?.type === 'wind_shear' && !physics.onGround) {
      if (nowMs - this._lastWindshearAt > 3200) {
        this._lastWindshearAt = nowMs;
        this.playWindshearTone();
        this.say('Windshear! Windshear!', { priority: 3, rate: 1.12, delayMs: 220 });
      }
    }

    const gpwsPullUp =
      Boolean(physics.terrainWarning) ||
      (!physics.onGround && physics.emergency?.active && physics.emergency?.type === 'low_alt_pullup' && aglM < 260 && vsMs < -4.0);

    if (gpwsPullUp) {
      if (nowMs >= this._gpwsToneNextAt) {
        this._gpwsToneNextAt = nowMs + 2600;
        this.playGpwsWhoopWhoop();
      }
      if (nowMs - this._lastPullUpAt > 2600) {
        this._lastPullUpAt = nowMs;
        this.say('Terrain, terrain! Pull up!', { priority: 3, rate: 1.12, pitch: 0.94, delayMs: 380 });
      }
    } else if (!physics.onGround && aglM > 15 && aglM < 320 && vsMs < -8.0) {
      if (nowMs - this._lastSinkRateAt > 2800) {
        this._lastSinkRateAt = nowMs;
        this.playSingleChime(780);
        this.say('Sink rate!', { priority: 2, rate: 1.12, delayMs: 120 });
      }
    }

    // Stall Stick Shaker + Voice
    if (physics.stall && !physics.onGround) {
      if (nowMs >= this._shakerNextAt) {
        this._shakerNextAt = nowMs + 75;
        this.playStickShakerBurst();
      }
      if (!this._prevStall || nowMs - this._lastStallVoiceAt > 2400) {
        this._lastStallVoiceAt = nowMs;
        this.say('Stall! Stall!', { priority: 3, rate: 1.12, pitch: 0.95 });
      }
    }

    // Overspeed Clacker + Voice
    if (physics.overspeed && !physics.onGround) {
      if (nowMs >= this._clackerNextAt) {
        this._clackerNextAt = nowMs + 135;
        this.playOverspeedTick();
      }
      if (!this._prevOverspeed || nowMs - this._lastOverspeedVoiceAt > 4200) {
        this._lastOverspeedVoiceAt = nowMs;
        const msg =
          physics.overspeedReason === 'VFE'
            ? 'Flap overspeed'
            : physics.overspeedReason === 'VLE'
              ? 'Gear overspeed'
              : 'Overspeed';
        this.say(msg, { priority: 2, rate: 1.1 });
      }
    }

    // GPWS Mode 3 ("Don't sink") right after liftoff if descending before climb established
    if (!physics.onGround) {
      this._justTookOffSec += dt;
      if (!isVtol && this._justTookOffSec < 25 && aglM > 15 && aglM < 180 && vsMs < -3.2 && !gpwsPullUp) {
        if (nowMs - this._lastDontSinkAt > 3000) {
          this._lastDontSinkAt = nowMs;
          this.say("Don't sink!", { priority: 2, rate: 1.12 });
        }
      }
    }

    // GPWS Mode 4 ("Too low, gear" / "Too low, flaps") & Mode 5 ("Glideslope")
    if (!isVtol && !physics.onGround && !gpwsPullUp) {
      const approaching = !guidance || guidance.phase === 'final' || guidance.phase === 'base' || guidance.phase === 'flare';
      if (approaching && aglM > 22 && aglM < 145 && vsMs < -2.2 && !physics.gearDown) {
        if (nowMs - this._lastTooLowAt > 3600) {
          this._lastTooLowAt = nowMs;
          this.say('Too low, gear!', { priority: 2, rate: 1.12 });
        }
      } else if (approaching && aglM > 20 && aglM < 85 && vsMs < -2.2 && physics.gearDown && physics.flapAngleDeg < 5) {
        if (nowMs - this._lastTooLowAt > 3600) {
          this._lastTooLowAt = nowMs;
          this.say('Too low, flaps!', { priority: 2, rate: 1.1 });
        }
      } else if (
        guidance &&
        guidance.enabled &&
        guidance.ilsInRange &&
        guidance.phase === 'final' &&
        aglM > 38 &&
        aglM < 305 &&
        guidance.gsAltErrM < -18 &&
        guidance.gsDeflection < -0.55
      ) {
        if (nowMs - this._lastGlideslopeAt > 4200) {
          this._lastGlideslopeAt = nowMs;
          this.say('Glideslope', { priority: 2, rate: 1.05 });
        }
      }
    }

    // -----------------------------------------------------------------
    // 4. Takeoff Roll Callouts (Thrust set -> 80 kt -> V1 -> Rotate -> Positive climb -> V2)
    // -----------------------------------------------------------------
    const vSpeeds = computeTakeoffVSpeeds(spec);
    if (vSpeeds) {
      const { v1Kt, vrKt, v2Kt } = vSpeeds;

      if (physics.onGround) {
        // Reset takeoff flags when slowed back down on runway
        if (iasKt < 35) {
          this._takeoffRollActive = false;
          this._calledThrustSet = false;
          this._called80Kt = false;
          this._calledV1 = false;
          this._calledVR = false;
          this._calledPositiveClimb = false;
          this._calledV2 = false;
        }

        if (physics.throttle > 0.65 && !physics.reverseThrust) {
          if (iasKt >= 45) {
            this._takeoffRollActive = true;
          }
          if (!this._calledThrustSet && physics.effectiveThrottle > 0.72 && iasKt > 20) {
            this._calledThrustSet = true;
            this.say('Thrust set', { priority: 1, rate: 1.08 });
          }
          if (!this._called80Kt && iasKt >= 80) {
            this._called80Kt = true;
            this.say('Eighty knots', { priority: 1, rate: 1.1 });
          }
          if (!this._calledV1 && iasKt >= v1Kt) {
            this._calledV1 = true;
            this.say('V one', { priority: 1, rate: 1.12 });
          }
          if (!this._calledVR && iasKt >= vrKt) {
            this._calledVR = true;
            this.say('Rotate', { priority: 1, rate: 1.12 });
          }
        }
      } else {
        if (aglM > 350) {
          this._takeoffRollActive = false;
        }
        // Airborne takeoff continuation
        if (!this._calledPositiveClimb && aglM > 4.5 && aglM < 180 && vsMs > 1.8) {
          this._calledPositiveClimb = true;
          this.say('Positive climb', { priority: 1, rate: 1.12 });
        }
        if (!this._calledV2 && (this._takeoffRollActive || this._calledVR) && aglM > 6 && aglM < 250 && iasKt >= v2Kt) {
          this._calledV2 = true;
          this.say('V two', { priority: 1, rate: 1.12 });
        }
      }
    }

    // Liftoff transition
    if (this._prevOnGround && !physics.onGround) {
      this._justTookOffSec = 0;
      this._rolloutArmed = false;
      this._calledRollout70 = false;
      this._calledRetard = false;
      this._calledRetardLow = false;
    }

    // Touchdown & Rollout callouts
    if (!this._prevOnGround && physics.onGround) {
      this._rolloutArmed = true;
      this._calledRollout70 = false;
      if (physics.speedbrake) {
        this.say('Spoilers', { priority: 1, rate: 1.1 });
      }
    }

    if (physics.onGround && this._rolloutArmed) {
      if (!this._prevReverseThrust && physics.reverseThrust) {
        this.say('Reverse green', { priority: 1, rate: 1.08 });
      }
      if (!this._calledRollout70 && iasKt <= 70 && physics.groundSpeedMs > 15) {
        this._calledRollout70 = true;
        this.say('Seventy knots', { priority: 1, rate: 1.08 });
      }
      if (physics.groundSpeedMs < 10) {
        this._rolloutArmed = false;
      }
    }

    // Gear retraction / extension callout
    if (this._prevGearDown !== physics.gearDown) {
      this.say(physics.gearDown ? 'Gear down' : 'Gear up', { priority: 1, rate: 1.08 });
    }

    // Fuel system edge-triggered alerts (respects fuelEnabled)
    if (physics.fuelEnabled) {
      if (!this._prevFuelExhausted && physics.fuelExhausted) {
        this.playMasterWarning();
        this.say('Fuel exhausted, engine flameout', { priority: 1, rate: 1.05 });
      } else if (!this._prevFuelLow && physics.fuelLow && !physics.fuelExhausted) {
        this.playSingleChime(880);
        this.say('Low fuel', { priority: 1, rate: 1.08 });
      }
    }

    // -----------------------------------------------------------------
    // 5. Radio Altimeter Descent Callouts (2500 .. 10 ft + Retard)
    // -----------------------------------------------------------------
    if (!physics.onGround && this._prevAglFt != null && aglFt < this._prevAglFt && vsMs < -0.6) {
      for (const item of RA_THRESHOLDS_FT) {
        if (this._prevAglFt > item.ft && aglFt <= item.ft) {
          if (item.ft === 20 && !isVtol && physics.throttle > 0.14) {
            this._calledRetard = true;
            this.say('Retard', { priority: 2, rate: 1.08 });
          } else {
            this.say(item.text, { priority: item.priority || 1, rate: item.rate });
          }
          break;
        }
      }

      // Secondary Retard reminder if throttle is still high right above the runway
      if (!isVtol && aglFt <= 15 && aglFt > 4 && physics.throttle > 0.18 && !this._calledRetardLow) {
        this._calledRetardLow = true;
        this.say('Retard, retard', { priority: 1, rate: 1.12 });
      }
    }

    this._syncSnapshots(physics, aglFt);
  }

  _syncSnapshots(physics, aglFt = null) {
    this._prevOnGround = Boolean(physics.onGround);
    this._prevApEnabled = Boolean(physics.ap?.enabled);
    this._prevAthrEnabled = Boolean(physics.ap?.autoThrottle);
    this._prevGearDown = Boolean(physics.gearDown);
    this._prevReverseThrust = Boolean(physics.reverseThrust);
    this._prevSpeedbrake = Boolean(physics.speedbrake);
    this._prevStall = Boolean(physics.stall);
    this._prevOverspeed = Boolean(physics.overspeed);
    this._prevFuelLow = Boolean(physics.fuelEnabled && physics.fuelLow);
    this._prevFuelExhausted = Boolean(physics.fuelEnabled && physics.fuelExhausted);
    this._prevDeadEngines =
      (physics.emergency?.engine1Failed || physics.damage?.engineFireL ? 1 : 0) +
      (physics.damage?.engineFireR ? 1 : 0);
    this._prevEngineFire = Boolean(physics.damage?.engineFireL || physics.damage?.engineFireR);
    this._prevAglFt = aglFt != null ? aglFt : (physics.aglM || 0) * M_TO_FT;
  }
}
