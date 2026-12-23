import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/**
 * Linear-HDR Cinematic Color Grading, Local Clarity (Micro-Contrast) & Directional Sun Glare / Light Wrap Pass.
 * Runs right before OutputPass (ACESFilmicToneMapping + sRGB) so highlights & sun glare compress organically.
 */
const CINEMATIC_GRADE_GLARE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uSunUV: { value: new THREE.Vector2(0.5, 0.5) },
    uSunFacing: { value: 0.0 },
    uGlareStrength: { value: 0.55 },
    uGlareColor: { value: new THREE.Color('#ffba70') },
    uShadowTint: { value: new THREE.Color('#ebf2ff') },
    uHighlightTint: { value: new THREE.Color('#fff9ef') },
    uContrast: { value: 1.06 },
    uClarity: { value: 0.12 },
    uVibrance: { value: 0.13 },
    uVignette: { value: 0.12 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform vec2 uSunUV;
    uniform float uSunFacing;
    uniform float uGlareStrength;
    uniform vec3 uGlareColor;
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;
    uniform float uContrast;
    uniform float uClarity;
    uniform float uVibrance;
    uniform float uVignette;

    varying vec2 vUv;

    float getLuma(vec3 c) {
      return dot(c, vec3(0.2126, 0.7152, 0.0722));
    }

    void main() {
      vec4 baseSample = texture2D(tDiffuse, vUv);
      vec3 col = max(baseSample.rgb, vec3(0.0));

      // 1. Subtle linear micro-contrast / clarity (removes grey WebGL flatness & boosts airiness)
      if (uClarity > 0.001) {
        vec2 texel = 1.35 / max(uResolution, vec2(1.0));
        vec3 n1 = texture2D(tDiffuse, vUv + vec2( texel.x,  texel.y)).rgb;
        vec3 n2 = texture2D(tDiffuse, vUv + vec2(-texel.x,  texel.y)).rgb;
        vec3 n3 = texture2D(tDiffuse, vUv + vec2( texel.x, -texel.y)).rgb;
        vec3 n4 = texture2D(tDiffuse, vUv + vec2(-texel.x, -texel.y)).rgb;
        vec3 blur = max((n1 + n2 + n3 + n4) * 0.25, vec3(0.0));
        // Clamp high-pass delta so bright HDR edges never ring or halo
        vec3 detail = clamp(col - blur, vec3(-0.18), vec3(0.18));
        col = max(col + detail * uClarity, vec3(0.0));
      }

      // 2. Directional Atmospheric Sun Glare / Light Wrap / Subtle Anamorphic Corona
      if (uSunFacing > 0.001 && uGlareStrength > 0.001) {
        float aspect = uResolution.x / max(uResolution.y, 1.0);
        vec2 delta = vUv - uSunUV;
        vec2 aspectDelta = vec2(delta.x * aspect, delta.y);
        float dist = length(aspectDelta);

        // 5-tap HDR sky visibility probe near sun screen position so terrain/fuselage naturally occludes tight corona
        vec2 probeUV = clamp(uSunUV, vec2(0.015), vec2(0.985));
        float onScreen =
          step(-0.08, uSunUV.x) * step(uSunUV.x, 1.08) *
          step(-0.08, uSunUV.y) * step(uSunUV.y, 1.08);
        vec2 off = vec2(0.014 / aspect, 0.014);
        float p0 = getLuma(texture2D(tDiffuse, probeUV).rgb);
        float p1 = getLuma(texture2D(tDiffuse, clamp(probeUV + vec2( off.x, 0.0), 0.01, 0.99)).rgb);
        float p2 = getLuma(texture2D(tDiffuse, clamp(probeUV + vec2(-off.x, 0.0), 0.01, 0.99)).rgb);
        float p3 = getLuma(texture2D(tDiffuse, clamp(probeUV + vec2(0.0,  off.y), 0.01, 0.99)).rgb);
        float p4 = getLuma(texture2D(tDiffuse, clamp(probeUV + vec2(0.0, -off.y), 0.01, 0.99)).rgb);
        float probeLum = (p0 * 2.0 + p1 + p2 + p3 + p4) / 6.0;
        float directVis = mix(0.32, smoothstep(0.30, 1.25, probeLum), onScreen);

        // Controlled atmospheric light-wrap (keeps upper sky crisp & transparent without whiteout)
        float wideVeil = exp(-dist * 3.85) * 0.11 + exp(-dist * 9.5) * 0.17;
        // Crisp brilliant sun-disc corona
        float corona = exp(-dist * 24.0) * 0.52 * directVis;
        // Subtle cinema-lens horizontal anamorphic shimmer
        float anamorphic = exp(-abs(delta.y) * 52.0) * exp(-abs(delta.x) * 4.2) * 0.16 * directVis;

        float glareAmt = (wideVeil * (0.40 + 0.60 * directVis) + corona + anamorphic) * uSunFacing * uGlareStrength;
        // Keep outer veil rich golden-amber while center glows crisp warm-white
        vec3 coreTint = mix(uGlareColor, vec3(1.0, 0.97, 0.90), clamp(corona * 1.15, 0.0, 0.65));
        col += coreTint * glareAmt;
      }

      // 3. Filmic Split-Toning (crisp cool slate shadows + warm sunlit highlights)
      float luma = getLuma(col);
      float shadowWeight = 1.0 - smoothstep(0.02, 0.38, luma);
      float highWeight = smoothstep(0.28, 1.15, luma);
      vec3 gradeTint = mix(vec3(1.0), uShadowTint, shadowWeight * 0.65);
      gradeTint = mix(gradeTint, uHighlightTint, highWeight * 0.55);
      col *= gradeTint;

      // 4. Gentle S-curve contrast around linear middle-grey (0.18) for clean dark-to-bright separation
      float pivot = 0.18;
      col = pivot * pow(max(col / pivot, vec3(0.0001)), vec3(uContrast));

      // 5. Smart Vibrance (lifts muted blues/golds without clipping whites or oversaturating reds)
      float cMax = max(col.r, max(col.g, col.b));
      float cMin = min(col.r, min(col.g, col.b));
      float sat = (cMax - cMin) / max(cMax, 0.0001);
      float vibBoost = uVibrance * (1.0 - smoothstep(0.35, 0.88, sat)) * smoothstep(0.01, 0.08, cMax);
      float lumaPost = getLuma(col);
      col = mix(vec3(lumaPost), col, 1.0 + vibBoost);

      // 6. Subtle Cinematic Vignette (clean edge framing while keeping cockpit & corner instruments crisp)
      vec2 centered = (vUv - 0.5) * 2.0;
      float r2 = dot(centered, centered);
      float vig = 1.0 - smoothstep(0.55, 2.25, r2) * uVignette;
      col *= vig;

      gl_FragColor = vec4(max(col, vec3(0.0)), baseSample.a);
    }
  `,
};

/**
 * HDR Post-Processing Pipeline:
 * HalfFloat MSAA RenderTarget -> Selective UnrealBloomPass -> Filmic Color Grading & Sun Glare Pass -> ACES OutputPass.
 * Falls back seamlessly to direct renderer.render() on 'low' preset or unsupported WebGL contexts.
 */
export class PostProcessingPipeline {
  constructor(renderer, scene, camera, qualityPreset) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.quality = qualityPreset;

    this.enabled = false;
    this.composer = null;
    this.renderTarget = null;
    this.renderPass = null;
    this.bloomPass = null;
    this.gradePass = null;
    this.outputPass = null;

    this.timeOfDay = 'day';
    this.weather = 'clear';
    this._width = window.innerWidth;
    this._height = window.innerHeight;
    this._dpr = Math.min(window.devicePixelRatio || 1, qualityPreset.pixelRatioCap || 1.5);

    this._tmpSunWorld = new THREE.Vector3();
    this._tmpCamForward = new THREE.Vector3();
    this._tmpSunDir = new THREE.Vector3(0.4, 0.7, 0.5).normalize();

    this.applyQuality(qualityPreset);
  }

  _buildComposer() {
    this._disposeComposer();

    const isWebGL2 = Boolean(this.renderer.capabilities?.isWebGL2);
    if (!isWebGL2) {
      this.enabled = false;
      return;
    }

    const maxSamples = this.renderer.capabilities?.maxSamples || 0;
    const samples = Math.min(this.quality.msaaSamples || 0, maxSamples);

    const rtW = Math.max(1, Math.floor(this._width * this._dpr));
    const rtH = Math.max(1, Math.floor(this._height * this._dpr));

    try {
      this.renderTarget = new THREE.WebGLRenderTarget(rtW, rtH, {
        type: THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        colorSpace: THREE.LinearSRGBColorSpace,
        depthBuffer: true,
        stencilBuffer: false,
        samples,
      });

      this.composer = new EffectComposer(this.renderer, this.renderTarget);
      this.composer.setPixelRatio(this._dpr);
      this.composer.setSize(this._width, this._height);

      this.renderPass = new RenderPass(this.scene, this.camera);
      this.composer.addPass(this.renderPass);

      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(Math.max(1, Math.floor(this._width * 0.5)), Math.max(1, Math.floor(this._height * 0.5))),
        0.18,
        0.44,
        1.15,
      );
      this.composer.addPass(this.bloomPass);

      this.gradePass = new ShaderPass(CINEMATIC_GRADE_GLARE_SHADER);
      this.gradePass.uniforms.uResolution.value.set(rtW, rtH);
      this.composer.addPass(this.gradePass);

      this.outputPass = new OutputPass();
      this.composer.addPass(this.outputPass);

      this.enabled = true;
      this._syncAtmosphereParams();
    } catch (err) {
      console.warn('HDR PostProcessingPipeline initialization failed, falling back to direct render:', err);
      this._disposeComposer();
      this.enabled = false;
    }
  }

  _disposeComposer() {
    if (this.bloomPass) {
      this.bloomPass.dispose();
      this.bloomPass = null;
    }
    if (this.gradePass) {
      this.gradePass.dispose?.();
      this.gradePass = null;
    }
    if (this.outputPass) {
      this.outputPass.dispose?.();
      this.outputPass = null;
    }
    if (this.renderTarget) {
      this.renderTarget.dispose();
      this.renderTarget = null;
    }
    this.composer = null;
    this.renderPass = null;
  }

  applyQuality(qualityPreset) {
    this.quality = qualityPreset;
    this._dpr = Math.min(window.devicePixelRatio || 1, qualityPreset.pixelRatioCap || 1.5);
    this.renderer.setPixelRatio(this._dpr);
    this.renderer.setSize(this._width, this._height);

    if (qualityPreset.enableBloom) {
      this._buildComposer();
    } else {
      this._disposeComposer();
      this.enabled = false;
    }
  }

  setAtmosphere(timeOfDay, weather) {
    this.timeOfDay = timeOfDay || 'day';
    this.weather = weather || 'clear';
    this._syncAtmosphereParams();
  }

  _syncAtmosphereParams() {
    const scale = this.quality.bloomScale ?? 1.0;

    if (this.bloomPass) {
      let strength = 0.14;
      let threshold = 1.22;
      let radius = 0.42;

      if (this.timeOfDay === 'night') {
        strength = 0.40;
        threshold = 0.94;
        radius = 0.56;
      } else if (this.timeOfDay === 'dusk') {
        strength = 0.26;
        threshold = 1.06;
        radius = 0.50;
      } else if (this.timeOfDay === 'dawn') {
        strength = 0.22;
        threshold = 1.08;
        radius = 0.46;
      }

      if (this.timeOfDay === 'day' && (this.weather === 'overcast' || this.weather === 'snow')) {
        strength *= 0.72;
        threshold = 1.26;
      }

      this.bloomPass.strength = strength * scale;
      this.bloomPass.threshold = threshold;
      this.bloomPass.radius = radius;
    }

    if (this.gradePass) {
      const u = this.gradePass.uniforms;
      const weatherGlare =
        this.weather === 'clear'
          ? 1.0
          : this.weather === 'wind'
            ? 0.85
            : this.weather === 'overcast'
              ? 0.22
              : this.weather === 'snow'
                ? 0.20
                : 0.12;

      if (this.timeOfDay === 'dusk') {
        // Low Sun signature: luminous cool slate-blue shadows vs warm molten-gold highlights & tight sun glare
        u.uShadowTint.value.setRGB(0.88, 0.95, 1.12);
        u.uHighlightTint.value.setRGB(1.09, 0.99, 0.87);
        u.uGlareColor.value.set('#ff9944');
        u.uGlareStrength.value = 0.56 * weatherGlare * scale;
        u.uContrast.value = 1.045;
        u.uClarity.value = 0.13;
        u.uVibrance.value = 0.16;
        u.uVignette.value = 0.12;
      } else if (this.timeOfDay === 'dawn') {
        u.uShadowTint.value.setRGB(0.89, 0.96, 1.10);
        u.uHighlightTint.value.setRGB(1.06, 1.00, 0.92);
        u.uGlareColor.value.set('#ffc578');
        u.uGlareStrength.value = 0.48 * weatherGlare * scale;
        u.uContrast.value = 1.04;
        u.uClarity.value = 0.12;
        u.uVibrance.value = 0.14;
        u.uVignette.value = 0.11;
      } else if (this.timeOfDay === 'night') {
        u.uShadowTint.value.setRGB(0.92, 0.97, 1.09);
        u.uHighlightTint.value.setRGB(1.04, 1.00, 0.94);
        u.uGlareColor.value.set('#5c7fb8');
        u.uGlareStrength.value = 0.0;
        u.uContrast.value = 1.035;
        u.uClarity.value = 0.09;
        u.uVibrance.value = 0.11;
        u.uVignette.value = 0.13;
      } else {
        // Crisp, airy clear daytime: clean azure shadow separation + crystal clarity
        u.uShadowTint.value.setRGB(0.93, 0.98, 1.07);
        u.uHighlightTint.value.setRGB(1.03, 1.01, 0.97);
        u.uGlareColor.value.set('#ffefc8');
        u.uGlareStrength.value = 0.36 * weatherGlare * scale;
        u.uContrast.value = 1.035;
        u.uClarity.value = 0.12;
        u.uVibrance.value = 0.14;
        u.uVignette.value = 0.08;
      }

      if (this.weather === 'rain' || this.weather === 'overcast') {
        u.uContrast.value = Math.max(1.03, u.uContrast.value - 0.02);
        u.uClarity.value *= 0.85;
      }
    }
  }

  /** Projects world sun direction into camera screen space for directional sun glare & light wrap. */
  updateSun(sunVec, camera) {
    if (!this.gradePass || !sunVec || !camera) return;
    const u = this.gradePass.uniforms;

    this._tmpSunDir.copy(sunVec).normalize();
    // Fade glare out smoothly when sun drops below horizon
    const elevFade = THREE.MathUtils.smoothstep(this._tmpSunDir.y, -0.04, 0.045);
    if (elevFade <= 0.001 || this.timeOfDay === 'night') {
      u.uSunFacing.value = 0.0;
      return;
    }

    camera.getWorldDirection(this._tmpCamForward);
    const forwardDot = this._tmpCamForward.dot(this._tmpSunDir);
    // Smooth angular response: begins gently around 75° off-axis, peaks looking directly toward sun
    const facing = THREE.MathUtils.smoothstep(forwardDot, 0.18, 0.98);
    if (facing <= 0.001) {
      u.uSunFacing.value = 0.0;
      return;
    }

    this._tmpSunWorld.copy(camera.position).addScaledVector(this._tmpSunDir, 100000);
    this._tmpSunWorld.project(camera);
    const sx = this._tmpSunWorld.x * 0.5 + 0.5;
    const sy = this._tmpSunWorld.y * 0.5 + 0.5;

    u.uSunUV.value.set(sx, sy);
    u.uSunFacing.value = facing * elevFade;
  }

  resize(width, height) {
    this._width = Math.max(1, width);
    this._height = Math.max(1, height);
    this._dpr = Math.min(window.devicePixelRatio || 1, this.quality.pixelRatioCap || 1.5);
    this.renderer.setPixelRatio(this._dpr);
    this.renderer.setSize(this._width, this._height);

    if (this.enabled && this.composer) {
      this.composer.setPixelRatio(this._dpr);
      this.composer.setSize(this._width, this._height);
      const rtW = Math.max(1, Math.floor(this._width * this._dpr));
      const rtH = Math.max(1, Math.floor(this._height * this._dpr));
      if (this.bloomPass) {
        this.bloomPass.resolution.set(
          Math.max(1, Math.floor(this._width * 0.5)),
          Math.max(1, Math.floor(this._height * 0.5)),
        );
      }
      if (this.gradePass) {
        this.gradePass.uniforms.uResolution.value.set(rtW, rtH);
      }
    }
  }

  render() {
    if (this.enabled && this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  dispose() {
    this._disposeComposer();
  }
}
