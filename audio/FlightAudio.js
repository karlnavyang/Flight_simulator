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

  _stopCoreLayer() {
    if (!this.coreNodes) return;
    try {
      this.coreNodes.osc1?.stop();
      this.coreNodes.osc2?.stop();
      this.coreNodes.gain?.disconnect();
    } catch (_) {}
    this.coreNodes = null;
  }

  /**
   * Adds a subtle, 100% continuous non-looping turbine/rotor harmonic core that tracks throttle
   * smoothly, enriching the jet N1 spool whine and masking any residual texture periodicity.
   */
  _startCoreLayer(profile) {
    this._stopCoreLayer();

    const gain = this.ctx.createGain();
    gain.gain.value = 0.0;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = profile === 'rotor' ? 240 : 620;
    filter.Q.value = 1.1;

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const osc2Gain = this.ctx.createGain();

    if (profile === 'rotor') {
      // Continuous soft rotor fundamental + 2nd harmonic
      osc1.type = 'triangle';
      osc1.frequency.value = 54;
      osc2.type = 'sine';
      osc2.frequency.value = 108;
      osc2Gain.gain.value = 0.45;
    } else {
      // High-bypass turbofan: deep core rumble + smooth N1 fan whine harmonic
      osc1.type = 'sawtooth';
      osc1.frequency.value = 68;
      osc2.type = 'sine';
      osc2.frequency.value = 260;
      osc2Gain.gain.value = 0.24;
    }

    osc1.connect(filter);
    osc2.connect(osc2Gain).connect(filter);
    filter.connect(gain).connect(this.ambientGain || this.masterGain);

    osc1.start();
    osc2.start();

    this.coreNodes = { profile, osc1, osc2, filter, gain };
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
        const res = await fetch(`${this.basePath}/${f}`);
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
    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0.1;
    this.engineGain.connect(this.ambientGain || this.masterGain);

    this.engineSource = this.ctx.createBufferSource();
    this.engineSource.buffer = this.seamlessBuffers.get(engineFile) || this.buffers.get(engineFile);
    this.engineSource.loop = true;
    this.engineSource.connect(this.engineGain);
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

    // Strong, full-bodied engine presence while still yielding cleanly to voice ducking & softer cabin wind
    const engVol = 0.12 + thr * 0.34;
    const engPitch = 0.78 + thr * 0.58;
    this.engineGain.gain.setTargetAtTime(engVol, now, 0.08);
    this.engineSource.playbackRate.setTargetAtTime(engPitch, now, 0.08);

    // Modulate continuous non-looping core harmonic layer
    if (this.coreNodes) {
      if (this.coreNodes.profile === 'rotor') {
        this.coreNodes.osc1.frequency.setTargetAtTime(46 + thr * 34, now, 0.08);
        this.coreNodes.osc2.frequency.setTargetAtTime(92 + thr * 68, now, 0.08);
        this.coreNodes.filter.frequency.setTargetAtTime(180 + thr * 220, now, 0.1);
        this.coreNodes.gain.gain.setTargetAtTime(0.022 + thr * 0.04, now, 0.1);
      } else {
        this.coreNodes.osc1.frequency.setTargetAtTime(58 + thr * 48, now, 0.1);
        this.coreNodes.osc2.frequency.setTargetAtTime(220 + thr * 360, now, 0.1);
        this.coreNodes.filter.frequency.setTargetAtTime(340 + thr * 680, now, 0.1);
        this.coreNodes.gain.gain.setTargetAtTime(0.02 + thr * 0.046, now, 0.1);
      }
    }

    const windNorm = Math.max(0, Math.min(1, airspeedMs / 260));
    this.windGain.gain.setTargetAtTime(Math.pow(windNorm, 1.25) * 0.11, now, 0.1);
    this.windSource.playbackRate.setTargetAtTime(0.82 + windNorm * 0.46, now, 0.1);

    if (!suppressLegacyWarnings && (stall || terrainWarning) && performance.now() - this._lastWarnAt > 1200) {
      this._lastWarnAt = performance.now();
      this.playOneShot(terrainWarning ? 'terrain_pullup.wav' : 'stall_warning.wav', 0.55);
    }
  }

  playTouchdown() {
    this.playOneShot('touchdown.wav', 0.8);
  }

  playGearTransit() {
    this.playOneShot('gear_transit.wav', 0.5);
  }

  playOneShot(file, volume = 0.7) {
    if (!this.started || !this.ctx || !this.buffers.has(file)) return;
    const src = this.ctx.createBufferSource();
    const g = this.ctx.createGain();
    g.gain.value = volume;
    src.buffer = this.buffers.get(file);
    src.connect(g).connect(this.masterGain);
    src.start();
  }
}
