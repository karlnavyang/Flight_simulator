/**
 * Web Audio mixer for flight simulation.
 * Loads WAV loops & one-shot alerts from ./audio/, converts short raw loop clips into
 * long (~12s) click-free equal-power crossfaded seamless buffers, blends a continuous
 * procedural turbine/rotor hum layer so there is never an audible loop gap, and modulates
 * pitch/gain smoothly by flight state.
 */
export class FlightAudio {
  constructor(basePath = './audio') {
    this.basePath = basePath.replace(/\/$/, '');
    this.ctx = null;
    this.buffers = new Map();
    this.seamlessBuffers = new Map();
    this.masterGain = null;
    this.ambientGain = null;
    this.engineGain = null;
    this.engineFilter = null;
    this.engineShelf = null;
    this.windGain = null;
    this.engineSource = null;
    this.windSource = null;
    this.coreNodes = null;
    this.activeProfile = null;
    this.started = false;
    this.muted = false;
    this._voiceDucked = false;
    this._lastWarnAt = 0;
  }

  /**
   * Builds a long, mathematically seamless, zero-gap loop AudioBuffer from a short source clip.
   * Uses equal-power cosine/sine overlap-add crossfading (cos^2 + sin^2 = 1) across staggered
   * non-repeating slice offsets and wraps the tail into the head so looping has zero energy dip
   * and zero click/seam.
   */
  _buildSeamlessLoopBuffer(srcBuffer, targetDurationSec = 14.0) {
    const sr = srcBuffer.sampleRate;
    const chCount = srcBuffer.numberOfChannels;
    const srcLen = srcBuffer.length;

    // Trim 25ms safety margin from both ends of the raw WAV to discard any edge artifact
    const edgeTrim = Math.min(Math.floor(sr * 0.025), Math.floor(srcLen * 0.05));
    const usableLen = Math.max(Math.floor(sr * 0.5), srcLen - edgeTrim * 2);

    // Each chunk is a 100% contiguous slice (never crossing the raw WAV boundary!)
    // leaving ~32% room to stagger chunk start positions so no 2-3s cycle repeats audibly.
    const chunkLen = Math.floor(usableLen * 0.68);
    const maxStart = Math.max(0, usableLen - chunkLen);
    const xfade = Math.min(Math.floor(sr * 0.55), Math.floor(chunkLen * 0.35));
    const step = Math.max(Math.floor(sr * 0.25), chunkLen - xfade);
    const numChunks = Math.max(6, Math.ceil((targetDurationSec * sr) / step));
    const totalLen = numChunks * step;

    const out = this.ctx.createBuffer(chCount, totalLen, sr);

    // Deterministic quasi-random start offsets inside [0, maxStart]
    const offsets = [];
    for (let k = 0; k < numChunks; k++) {
      const frac = (k * 0.61803398875) % 1;
      offsets.push(Math.floor(frac * maxStart));
    }

    const halfPi = Math.PI * 0.5;

    for (let ch = 0; ch < chCount; ch++) {
      const src = srcBuffer.getChannelData(ch);
      const dst = out.getChannelData(ch);
      dst.fill(0);

      for (let k = 0; k < numChunks; k++) {
        const writeBase = k * step;
        const readBase = edgeTrim + offsets[k];

        for (let i = 0; i < chunkLen; i++) {
          let w = 1.0;
          if (i < xfade) {
            // Equal-power fade-in: sin(t * pi/2)
            w = Math.sin((i / xfade) * halfPi);
          } else if (i >= chunkLen - xfade) {
            // Equal-power fade-out: cos(t * pi/2)
            const t = (i - (chunkLen - xfade)) / xfade;
            w = Math.cos(t * halfPi);
          }

          // Wrap write index modulo totalLen so the final chunk crossfades seamlessly into chunk 0!
          const dstIdx = (writeBase + i) % totalLen;
          dst[dstIdx] += src[readBase + i] * w;
        }
      }

      // Soft headroom normalization so overlapping transients never clip > 0.96
      let peak = 0;
      for (let i = 0; i < totalLen; i++) {
        const a = Math.abs(dst[i]);
        if (a > peak) peak = a;
      }
      if (peak > 0.96) {
        const scale = 0.96 / peak;
        for (let i = 0; i < totalLen; i++) dst[i] *= scale;
      }
    }

    return out;
  }

  _makeWarmSaturationCurve(drive = 1.6) {
    const n = 512;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / (n - 1) - 1;
      curve[i] = Math.tanh(x * drive);
    }
    return curve;
  }

  _stopCoreLayer() {
    if (!this.coreNodes) return;
    try {
      for (const osc of this.coreNodes.oscs || []) {
        osc?.stop();
        osc?.disconnect();
      }
      this.coreNodes.out?.disconnect();
    } catch (_) {}
    this.coreNodes = null;
  }

  /**
   * Real-time multi-layer turbofan / rotor harmonic synthesizer routed into ambientGain:
   * - Jet profile: twin-engine slightly detuned buzzsaw growl (soft-saturated + warm LP so zero harshness),
   *   deep sub-mechanical turbine rumble, and silky N1/N2 spool whine tracking actual engine N1 RPM.
   * - Rotor profile: smooth low-frequency blade-pass fundamental + 2nd harmonic.
   */
  _startCoreLayer(profile) {
    this._stopCoreLayer();

    const out = this.ctx.createGain();
    out.gain.value = 1.0;
    out.connect(this.ambientGain || this.masterGain);

    if (profile === 'rotor') {
      const gain = this.ctx.createGain();
      gain.gain.value = 0.0;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 240;
      filter.Q.value = 1.1;

      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const osc2Gain = this.ctx.createGain();

      osc1.type = 'triangle';
      osc1.frequency.value = 54;
      osc2.type = 'sine';
      osc2.frequency.value = 108;
      osc2Gain.gain.value = 0.45;

      osc1.connect(filter);
      osc2.connect(osc2Gain).connect(filter);
      filter.connect(gain).connect(out);

      osc1.start();
      osc2.start();

      this.coreNodes = { profile, oscs: [osc1, osc2], osc1, osc2, filter, gain, out };
      return;
    }

    // 1. Twin-engine detuned turbofan buzzsaw growl (50-120 Hz fundamental, warm LP rolls off synthetic highs)
    const buzz1 = this.ctx.createOscillator();
    const buzz2 = this.ctx.createOscillator();
    buzz1.type = 'sawtooth';
    buzz2.type = 'sawtooth';
    buzz1.frequency.value = 52;
    buzz2.frequency.value = 52.5;

    const buzzMix = this.ctx.createGain();
    buzzMix.gain.value = 0.55;

    const shaper = this.ctx.createWaveShaper();
    shaper.curve = this._makeWarmSaturationCurve(1.65);
    shaper.oversample = '2x';

    const buzzLp1 = this.ctx.createBiquadFilter();
    buzzLp1.type = 'lowpass';
    buzzLp1.frequency.value = 220;
    buzzLp1.Q.value = 1.45;

    const buzzLp2 = this.ctx.createBiquadFilter();
    buzzLp2.type = 'lowpass';
    buzzLp2.frequency.value = 340;
    buzzLp2.Q.value = 0.8;

    const buzzGain = this.ctx.createGain();
    buzzGain.gain.value = 0.0;

    buzz1.connect(buzzMix);
    buzz2.connect(buzzMix);
    buzzMix.connect(shaper).connect(buzzLp1).connect(buzzLp2).connect(buzzGain).connect(out);

    // 2. Deep mechanical sub-rumble (38-76 Hz chest-felt engine weight)
    const subOsc = this.ctx.createOscillator();
    subOsc.type = 'triangle';
    subOsc.frequency.value = 42;
    const subLp = this.ctx.createBiquadFilter();
    subLp.type = 'lowpass';
    subLp.frequency.value = 145;
    const subGain = this.ctx.createGain();
    subGain.gain.value = 0.0;
    subOsc.connect(subLp).connect(subGain).connect(out);

    // 3. Silky N1 fan & N2 compressor spool whine (tracks N1 RPM cleanly on spool-up / spool-down)
    const whine1 = this.ctx.createOscillator();
    const whine2 = this.ctx.createOscillator();
    whine1.type = 'sine';
    whine2.type = 'sine';
    whine1.frequency.value = 220;
    whine2.frequency.value = 440;
    const whine2Gain = this.ctx.createGain();
    whine2Gain.gain.value = 0.24;
    const whineLp = this.ctx.createBiquadFilter();
    whineLp.type = 'lowpass';
    whineLp.frequency.value = 1550;
    const whineGain = this.ctx.createGain();
    whineGain.gain.value = 0.0;

    whine1.connect(whineLp);
    whine2.connect(whine2Gain).connect(whineLp);
    whineLp.connect(whineGain).connect(out);

    buzz1.start();
    buzz2.start();
    subOsc.start();
    whine1.start();
    whine2.start();

    this.coreNodes = {
      profile,
      oscs: [buzz1, buzz2, subOsc, whine1, whine2],
      buzz1,
      buzz2,
      buzzLp1,
      buzzLp2,
      buzzGain,
      subOsc,
      subGain,
      whine1,
      whine2,
      whineGain,
      out,
    };
  }

  async init(audioProfile = 'jet') {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.72;
      this.masterGain.connect(this.ctx.destination);

      // Dedicated ambient bus for engine + core harmonic + wind so cockpit voice can duck it cleanly
      this.ambientGain = this.ctx.createGain();
      this.ambientGain.gain.value = this._voiceDucked ? 0.16 : 1.0;
      this.ambientGain.connect(this.masterGain);
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    const files = [
      'jet_engine_loop.wav',
      'prop_rotor_loop.wav',
      'wind_loop.wav',
      'touchdown.wav',
      'stall_warning.wav',
      'terrain_pullup.wav',
      'gear_transit.wav',
    ];
    await Promise.all(
      files.map(async (f) => {
        if (this.buffers.has(f)) return;
        const res = await fetch(`${this.basePath}/${f}?v=3`);
        const arr = await res.arrayBuffer();
        const decoded = await this.ctx.decodeAudioData(arr);
        this.buffers.set(f, decoded);
        if (f.endsWith('_loop.wav')) {
          this.seamlessBuffers.set(f, this._buildSeamlessLoopBuffer(decoded, 14.0));
        }
      }),
    );

    this._startLoops(audioProfile);
    this.started = true;
  }

  _startLoops(profile) {
    if (this.engineSource) {
      try {
        this.engineSource.stop();
        this.engineSource.disconnect();
      } catch (_) {}
      this.engineSource = null;
    }
    if (this.engineFilter) {
      try {
        this.engineFilter.disconnect();
      } catch (_) {}
      this.engineFilter = null;
    }
    if (this.engineShelf) {
      try {
        this.engineShelf.disconnect();
      } catch (_) {}
      this.engineShelf = null;
    }
    if (this.engineGain) {
      try {
        this.engineGain.disconnect();
      } catch (_) {}
      this.engineGain = null;
    }

    if (!this.windSource) {
      this.windGain = this.ctx.createGain();
      this.windGain.gain.value = 0;
      this.windGain.connect(this.ambientGain || this.masterGain);
      this.windSource = this.ctx.createBufferSource();
      this.windSource.buffer = this.seamlessBuffers.get('wind_loop.wav') || this.buffers.get('wind_loop.wav');
      this.windSource.loop = true;
      this.windSource.connect(this.windGain);
      this.windSource.start();
    }

    const engineFile = profile === 'rotor' ? 'prop_rotor_loop.wav' : 'jet_engine_loop.wav';
    this.engineFilter = this.ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = profile === 'rotor' ? 520 : 380;
    this.engineFilter.Q.value = 0.75;

    this.engineShelf = this.ctx.createBiquadFilter();
    this.engineShelf.type = 'lowshelf';
    this.engineShelf.frequency.value = 155;
    this.engineShelf.gain.value = profile === 'rotor' ? 2.0 : 4.5;

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0.1;
    this.engineGain.connect(this.ambientGain || this.masterGain);

    this.engineSource = this.ctx.createBufferSource();
    this.engineSource.buffer = this.seamlessBuffers.get(engineFile) || this.buffers.get(engineFile);
    this.engineSource.loop = true;
    this.engineSource.connect(this.engineFilter).connect(this.engineShelf).connect(this.engineGain);
    this.engineSource.start();

    this._startCoreLayer(profile);
    this.activeProfile = profile;
  }

  setProfile(profile) {
    if (this.started && profile !== this.activeProfile) {
      this._startLoops(profile);
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, this.ctx.currentTime, 0.05);
    }
  }

  /**
   * Smoothly ducks engine & wind ambient mix while cockpit speech is active so Web Speech API
   * voice callouts (capped at volume 1.0) remain crisp and intelligible even at TOGA takeoff thrust.
   */
  setVoiceDucking(active) {
    this._voiceDucked = Boolean(active);
    if (!this.ambientGain || !this.ctx) return;
    const now = this.ctx.currentTime;
    const target = this._voiceDucked ? 0.16 : 1.0;
    const timeConst = this._voiceDucked ? 0.04 : 0.3;
    this.ambientGain.gain.setTargetAtTime(target, now, timeConst);
  }

  update({
    throttle = 0,
    airspeedMs = 0,
    stall = false,
    terrainWarning = false,
    suppressLegacyWarnings = false,
  }) {
    if (!this.started || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const thr = Math.max(0, Math.min(1, throttle));

    // Deep combustion roar base loop shaped by dynamic throttle-tracking lowpass (zero airy hiss at idle!)
    const engVol = 0.13 + thr * 0.37;
    const engPitch = this.activeProfile === 'rotor' ? 0.78 + thr * 0.56 : 0.76 + thr * 0.48;
    this.engineGain.gain.setTargetAtTime(engVol, now, 0.08);
    this.engineSource.playbackRate.setTargetAtTime(engPitch, now, 0.08);
    if (this.engineFilter) {
      const lpFreq = this.activeProfile === 'rotor' ? 420 + thr * 880 : 320 + thr * 720;
      this.engineFilter.frequency.setTargetAtTime(lpFreq, now, 0.1);
    }

    // Modulate continuous real-time turbofan growl / rumble / turbine whine layer
    if (this.coreNodes) {
      if (this.coreNodes.profile === 'rotor') {
        this.coreNodes.osc1.frequency.setTargetAtTime(46 + thr * 34, now, 0.08);
        this.coreNodes.osc2.frequency.setTargetAtTime(92 + thr * 68, now, 0.08);
        this.coreNodes.filter.frequency.setTargetAtTime(180 + thr * 220, now, 0.1);
        this.coreNodes.gain.gain.setTargetAtTime(0.024 + thr * 0.044, now, 0.1);
      } else {
        // Iconic high-bypass turbofan twin-engine buzzsaw growl (detuned 0.9% for natural twin-engine throb)
        const buzzF0 = 48 + thr * 68;
        this.coreNodes.buzz1.frequency.setTargetAtTime(buzzF0, now, 0.1);
        this.coreNodes.buzz2.frequency.setTargetAtTime(buzzF0 * 1.009, now, 0.1);
        const buzzCutoff = 165 + Math.pow(thr, 1.3) * 355;
        this.coreNodes.buzzLp1.frequency.setTargetAtTime(buzzCutoff, now, 0.1);
        this.coreNodes.buzzLp2.frequency.setTargetAtTime(buzzCutoff * 1.45, now, 0.1);
        this.coreNodes.buzzGain.gain.setTargetAtTime(0.025 + Math.pow(thr, 1.35) * 0.165, now, 0.1);

        // Chest-felt deep sub-mechanical turbine rumble
        this.coreNodes.subOsc.frequency.setTargetAtTime(38 + thr * 36, now, 0.1);
        this.coreNodes.subGain.gain.setTargetAtTime(0.03 + thr * 0.085, now, 0.1);

        // Silky N1 fan & N2 core spool whine
        this.coreNodes.whine1.frequency.setTargetAtTime(220 + thr * 420, now, 0.1);
        this.coreNodes.whine2.frequency.setTargetAtTime(440 + thr * 860, now, 0.1);
        this.coreNodes.whineGain.gain.setTargetAtTime(0.012 + Math.pow(thr, 1.1) * 0.042, now, 0.1);
      }
    }

    const windNorm = Math.max(0, Math.min(1, airspeedMs / 260));
    this.windGain.gain.setTargetAtTime(Math.pow(windNorm, 1.35) * 0.095, now, 0.1);
    this.windSource.playbackRate.setTargetAtTime(0.82 + windNorm * 0.46, now, 0.1);

    if (!suppressLegacyWarnings && (stall || terrainWarning) && performance.now() - this._lastWarnAt > 1200) {
      this._lastWarnAt = performance.now();
      this.playOneShot(terrainWarning ? 'terrain_pullup.wav' : 'stall_warning.wav', 0.55);
    }
  }

  playTouchdown(impactFpm = -240) {
    const absFpm = Math.abs(Number.isFinite(impactFpm) ? impactFpm : 240);
    // Scale tire scrub loudness & pitch naturally by touchdown firmness (butter vs firm vs heavy)
    const intensity = Math.max(0, Math.min(1, (absFpm - 80) / 480));
    const vol = 0.65 + intensity * 0.4;
    const rate = 1.06 - intensity * 0.14;
    this.playOneShot('touchdown.wav', vol, rate);
  }

  playGearTransit() {
    this.playOneShot('gear_transit.wav', 0.5);
  }

  playOneShot(file, volume = 0.7, playbackRate = 1.0) {
    if (!this.started || !this.ctx || !this.buffers.has(file)) return;
    const src = this.ctx.createBufferSource();
    const g = this.ctx.createGain();
    g.gain.value = volume;
    src.buffer = this.buffers.get(file);
    src.playbackRate.value = playbackRate;
    src.connect(g).connect(this.masterGain);
    src.start();
  }
}
