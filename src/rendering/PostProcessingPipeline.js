import * as THREE from 'three/webgpu';
import {
  pass,
  Fn,
  uniform,
  uv,
  screenSize,
  vec2,
  vec3,
  vec4,
  float,
  clamp,
  max,
  min,
  mix,
  dot,
  length,
  exp,
  pow,
  abs,
  step,
  smoothstep,
  luminance,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';

/**
 * WebGPU / TSL HDR Post-Processing Pipeline:
 * HalfFloat MSAA Scene Pass -> Selective HDR BloomNode -> Single Fused Cinematic TSL Pass
 * (4-tap Clarity High-Pass + Additive Bloom + 5-tap Sun Visibility Probe & Glare/Corona/Anamorphic +
 *  Filmic Split-Toning + Pivot-0.18 S-Curve Contrast + Smart Vibrance + Subtle Vignette) ->
 * Automatic ACESFilmicToneMapping + sRGB Output Transform (`outputColorTransform = true`).
 *
 * Falls back seamlessly to direct `renderer.render()` on 'low' quality preset or before `init()`.
 */
export class PostProcessingPipeline {
  constructor(renderer, scene, camera, qualityPreset) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.quality = qualityPreset;

    this._initialized = false;
    this.enabled = false;
    this.postProcessing = null;
    this.scenePass = null;
    this.bloomPass = null;
    this._activeSamples = -1;
    this._activeBloom = false;

    this.timeOfDay = 'day';
    this.weather = 'clear';
    this._width = window.innerWidth;
    this._height = window.innerHeight;
    this._dpr = Math.min(window.devicePixelRatio || 1, qualityPreset.pixelRatioCap || 1.5);

    this._tmpSunWorld = new THREE.Vector3();
    this._tmpCamForward = new THREE.Vector3();
    this._tmpSunDir = new THREE.Vector3(0.4, 0.7, 0.5).normalize();

    // Persistent TSL uniforms (updated live without rebuilding shader graph)
    this.uniforms = {
      uSunUV: uniform(new THREE.Vector2(0.5, 0.5)),
      uSunFacing: uniform(0.0),
      uGlareStrength: uniform(0.36),
      uGlareColor: uniform(new THREE.Color('#ffefc8')),
      uShadowTint: uniform(new THREE.Color(0.93, 0.98, 1.07)),
      uHighlightTint: uniform(new THREE.Color(1.03, 1.01, 0.97)),
      uContrast: uniform(1.035),
      uClarity: uniform(0.12),
      uVibrance: uniform(0.14),
      uVignette: uniform(0.08),
    };

    this._syncAtmosphereParams();
  }

  /**
   * Must be called AFTER `await renderer.init()` so WebGPU/WebGL2 backend is ready.
   */
  init() {
    this._initialized = true;
    this.applyQuality(this.quality);
  }

  _resolveSampleCount(qualityPreset) {
    const requested = qualityPreset?.msaaSamples || 0;
    if (this.renderer.backend?.isWebGPUBackend) {
      // WebGPU only supports 1 (0) or 4 MSAA samples; normalizing prevents redundant rebuilds on medium<->high
      return requested > 0 ? 4 : 0;
    }
    return requested;
  }

  _buildPipeline() {
    this._disposePasses();

    const samples = this._resolveSampleCount(this.quality);
    const useBloom = Boolean(this.quality.enableBloom);

    try {
      if (!this.postProcessing) {
        this.postProcessing = new THREE.PostProcessing(this.renderer);
        this.postProcessing.outputColorTransform = true;
      }

      this.scenePass = pass(this.scene, this.camera, { samples });
      const scenePassColor = this.scenePass.getTextureNode('output');

      this.bloomPass = useBloom ? bloom(scenePassColor, 0.14, 0.42, 1.22) : null;

      const u = this.uniforms;
      const bloomNode = this.bloomPass;

      const cinematicPost = Fn(() => {
        const uvNode = uv();
        const baseSample = scenePassColor.sample(uvNode);
        const col = max(baseSample.rgb, vec3(0.0)).toVar();

        // 1. 4-tap linear micro-contrast / clarity high-pass (clamped so HDR edges never ring)
        const res = max(screenSize, vec2(1.0));
        const texel = vec2(1.35).div(res);
        const n1 = scenePassColor.sample(uvNode.add(vec2(texel.x, texel.y))).rgb;
        const n2 = scenePassColor.sample(uvNode.add(vec2(texel.x.negate(), texel.y))).rgb;
        const n3 = scenePassColor.sample(uvNode.add(vec2(texel.x, texel.y.negate()))).rgb;
        const n4 = scenePassColor.sample(uvNode.add(vec2(texel.x.negate(), texel.y.negate()))).rgb;
        const blur = max(n1.add(n2).add(n3).add(n4).mul(0.25), vec3(0.0));
        const detail = clamp(col.sub(blur), vec3(-0.18), vec3(0.18));
        col.assign(max(col.add(detail.mul(u.uClarity)), vec3(0.0)));

        // 2. Selective HDR Bloom (additive in linear HDR space before grading & ACES)
        if (bloomNode) {
          col.addAssign(max(bloomNode.rgb, vec3(0.0)));
        }

        // 3. 5-tap HDR Sun Visibility Probe + Directional Atmospheric Sun Glare / Corona / Anamorphic Shimmer
        const aspect = res.x.div(res.y);
        const delta = uvNode.sub(u.uSunUV);
        const aspectDelta = vec2(delta.x.mul(aspect), delta.y);
        const dist = length(aspectDelta);

        const probeUV = clamp(u.uSunUV, vec2(0.015), vec2(0.985));
        const onScreen = step(float(-0.08), u.uSunUV.x)
          .mul(step(u.uSunUV.x, float(1.08)))
          .mul(step(float(-0.08), u.uSunUV.y))
          .mul(step(u.uSunUV.y, float(1.08)));
        const off = vec2(float(0.014).div(aspect), float(0.014));
        const p0 = luminance(scenePassColor.sample(probeUV).rgb);
        const p1 = luminance(
          scenePassColor.sample(clamp(probeUV.add(vec2(off.x, 0.0)), vec2(0.01), vec2(0.99))).rgb,
        );
        const p2 = luminance(
          scenePassColor.sample(clamp(probeUV.add(vec2(off.x.negate(), 0.0)), vec2(0.01), vec2(0.99))).rgb,
        );
        const p3 = luminance(
          scenePassColor.sample(clamp(probeUV.add(vec2(0.0, off.y)), vec2(0.01), vec2(0.99))).rgb,
        );
        const p4 = luminance(
          scenePassColor.sample(clamp(probeUV.add(vec2(0.0, off.y.negate())), vec2(0.01), vec2(0.99))).rgb,
        );
        const probeLum = p0.mul(2.0).add(p1).add(p2).add(p3).add(p4).div(6.0);
        const directVis = mix(float(0.32), smoothstep(float(0.30), float(1.25), probeLum), onScreen);

        const wideVeil = exp(dist.mul(-3.85)).mul(0.11).add(exp(dist.mul(-9.5)).mul(0.17));
        const corona = exp(dist.mul(-24.0)).mul(0.52).mul(directVis);
        const anamorphic = exp(abs(delta.y).mul(-52.0))
          .mul(exp(abs(delta.x).mul(-4.2)))
          .mul(0.16)
          .mul(directVis);

        const glareAmt = wideVeil
          .mul(float(0.40).add(directVis.mul(0.60)))
          .add(corona)
          .add(anamorphic)
          .mul(u.uSunFacing)
          .mul(u.uGlareStrength);
        const coreTint = mix(
          u.uGlareColor,
          vec3(1.0, 0.97, 0.90),
          clamp(corona.mul(1.15), float(0.0), float(0.65)),
        );
        col.addAssign(coreTint.mul(glareAmt));

        // 4. Filmic Split-Toning (crisp cool slate shadows + warm sunlit highlights)
        const luma = luminance(col);
        const shadowWeight = float(1.0).sub(smoothstep(float(0.02), float(0.38), luma));
        const highWeight = smoothstep(float(0.28), float(1.15), luma);
        const gradeTint = mix(vec3(1.0), u.uShadowTint, shadowWeight.mul(0.65)).toVar();
        gradeTint.assign(mix(gradeTint, u.uHighlightTint, highWeight.mul(0.55)));
        col.mulAssign(gradeTint);

        // 5. Gentle S-curve contrast around linear middle-grey (0.18)
        const pivot = float(0.18);
        col.assign(pivot.mul(pow(max(col.div(pivot), vec3(0.0001)), vec3(u.uContrast))));

        // 6. Smart Vibrance (lifts muted tones without clipping whites or oversaturating reds)
        const cMax = max(col.r, max(col.g, col.b));
        const cMin = min(col.r, min(col.g, col.b));
        const sat = cMax.sub(cMin).div(max(cMax, float(0.0001)));
        const vibBoost = u.uVibrance
          .mul(float(1.0).sub(smoothstep(float(0.35), float(0.88), sat)))
          .mul(smoothstep(float(0.01), float(0.08), cMax));
        const lumaPost = luminance(col);
        col.assign(mix(vec3(lumaPost), col, float(1.0).add(vibBoost)));

        // 7. Subtle Cinematic Vignette
        const centered = uvNode.sub(0.5).mul(2.0);
        const r2 = dot(centered, centered);
        const vig = float(1.0).sub(smoothstep(float(0.55), float(2.25), r2).mul(u.uVignette));
        col.mulAssign(vig);

        return vec4(max(col, vec3(0.0)), baseSample.a);
      });

      this.postProcessing.outputNode = cinematicPost();
      this.postProcessing.needsUpdate = true;

      this._activeSamples = samples;
      this._activeBloom = useBloom;
      this.enabled = true;
      this._syncAtmosphereParams();
    } catch (err) {
      console.warn('WebGPU PostProcessingPipeline initialization failed, falling back to direct render:', err);
      this._disposePasses();
      this.enabled = false;
    }
  }

  _disposePasses() {
    if (this.bloomPass) {
      this.bloomPass.dispose?.();
      this.bloomPass = null;
    }
    if (this.scenePass) {
      this.scenePass.renderTarget?.dispose?.();
      this.scenePass.dispose?.();
      this.scenePass = null;
    }
    this._activeSamples = -1;
    this._activeBloom = false;
  }

  applyQuality(qualityPreset) {
    this.quality = qualityPreset;
    this._dpr = Math.min(window.devicePixelRatio || 1, qualityPreset.pixelRatioCap || 1.5);
    this.renderer.setPixelRatio(this._dpr);
    this.renderer.setSize(this._width, this._height);

    if (!this._initialized) {
      this._syncAtmosphereParams();
      return;
    }

    if (qualityPreset.enableBloom) {
      const samples = this._resolveSampleCount(qualityPreset);
      if (this.postProcessing && this.scenePass && this._activeSamples === samples && this._activeBloom) {
        this.enabled = true;
        this._syncAtmosphereParams();
      } else {
        this._buildPipeline();
      }
    } else {
      // 'low' preset: bypass PostProcessing for direct zero-overhead rendering without tearing down active GPU targets
      this.enabled = false;
      this._syncAtmosphereParams();
    }
  }

  setAtmosphere(timeOfDay, weather) {
    this.timeOfDay = timeOfDay || 'day';
    this.weather = weather || 'clear';
    this._syncAtmosphereParams();
  }

  _syncAtmosphereParams() {
    const scale = this.quality?.bloomScale ?? 1.0;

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

      this.bloomPass.strength.value = strength * scale;
      this.bloomPass.threshold.value = threshold;
      this.bloomPass.radius.value = radius;
    }

    const u = this.uniforms;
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

  /**
   * Projects world sun direction into top-left WebGPU screen UV space for directional sun glare & occlusion probe.
   */
  updateSun(sunVec, camera) {
    if (!sunVec || !camera) return;
    const u = this.uniforms;

    this._tmpSunDir.copy(sunVec).normalize();
    const elevFade = THREE.MathUtils.smoothstep(this._tmpSunDir.y, -0.04, 0.045);
    if (elevFade <= 0.001 || this.timeOfDay === 'night') {
      u.uSunFacing.value = 0.0;
      return;
    }

    camera.getWorldDirection(this._tmpCamForward);
    const forwardDot = this._tmpCamForward.dot(this._tmpSunDir);
    const facing = THREE.MathUtils.smoothstep(forwardDot, 0.18, 0.98);
    if (facing <= 0.001) {
      u.uSunFacing.value = 0.0;
      return;
    }

    this._tmpSunWorld.copy(camera.position).addScaledVector(this._tmpSunDir, 100000);
    this._tmpSunWorld.project(camera);
    const sx = this._tmpSunWorld.x * 0.5 + 0.5;
    // WebGPU QuadGeometry / screenUV uses top-left origin (y = 0 at top, y = 1 at bottom)
    const sy = 0.5 - this._tmpSunWorld.y * 0.5;

    u.uSunUV.value.set(sx, sy);
    u.uSunFacing.value = facing * elevFade;
  }

  resize(width, height) {
    this._width = Math.max(1, width);
    this._height = Math.max(1, height);
    this._dpr = Math.min(window.devicePixelRatio || 1, this.quality.pixelRatioCap || 1.5);
    this.renderer.setPixelRatio(this._dpr);
    this.renderer.setSize(this._width, this._height);
  }

  render() {
    if (this._initialized && this.enabled && this.postProcessing) {
      this.postProcessing.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  dispose() {
    this._disposePasses();
    this.postProcessing = null;
  }
}
