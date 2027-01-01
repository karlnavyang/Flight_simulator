import * as THREE from 'three/webgpu';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import {
  Fn,
  uniform,
  positionLocal,
  normalize,
  pow,
  clamp,
  mix,
  max,
  dot,
  vec4,
  float,
  select,
} from 'three/tsl';
import { DEG2RAD } from './geo.js';
import { computeSolarPosition } from './SolarTime.js';
import { VolumetricClouds } from './VolumetricClouds.js';
import { createAerialPerspectiveFogNode } from '../rendering/AerialPerspective.js';

/**
 * Manages time-of-day sky lighting (Dawn / Day / Dusk / Night),
 * weather simulation (Clear / Overcast / Rain / Snow / High Wind),
 * GPU raymarched volumetric clouds (with sprite fallback on low preset),
 * dual-range texel-snapped shadows, real-sky PMREM reflections,
 * directional Rayleigh/Mie aerial perspective haze, precipitation particles, stars, and wind vectors.
 */
export class EnvironmentManager {
  constructor(scene, renderer, qualityPreset = null) {
    this.scene = scene;
    this.renderer = renderer;
    this.skyPresets = null;
    this.quality = qualityPreset || {
      id: 'high',
      enableCsm: true,
      csmMapSize: 2048,
      csmMaxFar: 3200,
      cloudMode: 'volumetric',
      cloudSteps: 32,
    };

    this.timeOfDay = 'day'; // 'dawn' | 'day' | 'dusk' | 'night'
    this.weather = 'clear'; // 'clear' | 'overcast' | 'rain' | 'snow' | 'wind'
    this.solarState = null; // Live astronomical { elevationDeg, azimuthDeg, isMorning, phase, sunDir }
    this._solarMode = false;
    this._lastUtcMs = Date.now();
    this._lastLatDeg = 40.08;
    this._lastLonDeg = 116.6;
    this._lastBakedElevDeg = -999;
    this._lastBakedAzDeg = -999;
    this._lastBakedPhase = '';
    this._lastBakedWeather = '';
    this._tmpColorA = new THREE.Color();
    this._tmpColorB = new THREE.Color();

    // Global WebGPU / TSL directional aerial-perspective fog node (auto-applied to all materials with fog: true)
    const { fogNode, uniforms: aerialUniforms } = createAerialPerspectiveFogNode();
    this.aerialFogNode = fogNode;
    this.aerialUniforms = aerialUniforms;
    this.scene.fogNode = this.aerialFogNode;
    this._initialized = false;

    // Sky shader dome (WebGPU SkyMesh; centered on active camera every frame so walls stay at a constant 100 km radius)
    this.sky = new SkyMesh();
    this.sky.scale.setScalar(200000);
    this.sky.material.depthTest = false;
    this.sky.material.depthWrite = false;
    this.sky.renderOrder = -1000;
    this.sky.frustumCulled = false;
    this.scene.add(this.sky);
    this.sunVec = new THREE.Vector3(0.3, 0.8, 0.5).normalize();

    // Primary sharp near-field sun shadow (texel-snapped around player aircraft)
    this.sunLight = new THREE.DirectionalLight(0xffffff, 3.0);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 120;
    this.sunLight.shadow.camera.far = 1800;
    const d = 220;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.00022;
    this.sunLight.shadow.normalBias = 0.22;
    this.sunLight.shadow.radius = 2.0;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Secondary wide-field architectural/landscape shadow (covers airport terminals & nearby skyline)
    this.wideShadowLight = new THREE.DirectionalLight(0xffffff, 0.9);
    this.wideShadowLight.castShadow = true;
    this.wideShadowLight.shadow.mapSize.set(2048, 2048);
    this.wideShadowLight.shadow.camera.near = 200;
    this.wideShadowLight.shadow.camera.far = 6500;
    const wd = 1650;
    this.wideShadowLight.shadow.camera.left = -wd;
    this.wideShadowLight.shadow.camera.right = wd;
    this.wideShadowLight.shadow.camera.top = wd;
    this.wideShadowLight.shadow.camera.bottom = -wd;
    this.wideShadowLight.shadow.bias = -0.00045;
    this.wideShadowLight.shadow.normalBias = 0.85;
    this.wideShadowLight.shadow.radius = 2.5;
    this.scene.add(this.wideShadowLight);
    this.scene.add(this.wideShadowLight.target);

    this._baseSunIntensity = 3.0;
    this._shadowRight = new THREE.Vector3();
    this._shadowUp = new THREE.Vector3();
    this._worldUp = new THREE.Vector3(0, 1, 0);
    this._tmpVec = new THREE.Vector3();

    this.hemiLight = new THREE.HemisphereLight(0x8ec5fc, 0x4c5448, 0.9);
    this.scene.add(this.hemiLight);

    // Subtle opposite-side fill light so shaded fuselage details stay readable without brightening ground
    this.fillLight = new THREE.DirectionalLight(0xb8d4f0, 0.18);
    this.fillLight.position.set(-300, 180, -300);
    this.scene.add(this.fillLight);
    this.scene.add(this.fillLight.target);

    // Controlled atmospheric sky-gradient PMREM environment map (zenith -> horizon -> sun glow -> ground bounce)
    // Strictly bounded radiance prevents raw Sky shader HDR blow-out on white aircraft paint while giving
    // crisp colored reflections on ClearCoat fuselages, terminal glass & wet rain runways.
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRenderTarget = null;
    this.aircraftEnvMap = null;
    this._envScene = new THREE.Scene();
    this._envUniforms = {
      uZenithColor: uniform(new THREE.Color('#3a6ea5')),
      uHorizonColor: uniform(new THREE.Color('#8cb4d8')),
      uGroundColor: uniform(new THREE.Color('#283038')),
      uSunColor: uniform(new THREE.Color('#fff2d6')),
      uSunDir: uniform(new THREE.Vector3(0.4, 0.7, 0.5).normalize()),
      uSunGlowStrength: uniform(0.75),
    };
    const envU = this._envUniforms;
    const envDomeFragment = Fn(() => {
      const d = normalize(positionLocal);
      const skyT = pow(clamp(d.y, float(0.0), float(1.0)), float(0.55));
      const skyCol = mix(envU.uHorizonColor, envU.uZenithColor, skyT);
      const groundT = pow(clamp(d.y.negate(), float(0.0), float(1.0)), float(0.45));
      const groundCol = mix(envU.uHorizonColor.mul(0.55), envU.uGroundColor, groundT);
      const baseCol = select(d.y.greaterThanEqual(0.0), skyCol, groundCol);

      const sunDot = max(dot(d, normalize(envU.uSunDir)), float(0.0));
      const halo = pow(sunDot, float(12.0)).mul(0.35).add(pow(sunDot, float(120.0)).mul(1.15));
      const col = baseCol.add(envU.uSunColor.mul(halo).mul(envU.uSunGlowStrength));
      return vec4(col, 1.0);
    });
    const envDomeMat = new THREE.NodeMaterial();
    envDomeMat.side = THREE.BackSide;
    envDomeMat.depthWrite = false;
    envDomeMat.fog = false;
    envDomeMat.fragmentNode = envDomeFragment();
    this._envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 20), envDomeMat));

    this.fog = new THREE.FogExp2(0xbfd9f2, 0.000014);
    this.scene.fog = this.fog;

    // Night stars
    this._createStarfield();

    // GPU Raymarched Volumetric Clouds (primary on medium/high/ultra)
    this.volumetricClouds = new VolumetricClouds(this.scene);

    // Legacy sprite cloud field (kept as zero-cost fallback for 'low' quality preset)
    this.cloudGroup = new THREE.Group();
    this.scene.add(this.cloudGroup);
    this.clouds = [];
    this.cloudMaterials = [];

    this.precipGroup = new THREE.Group();
    this.scene.add(this.precipGroup);
    this.rainSystem = null;
    this.snowSystem = null;
    this._createPrecipitation();

    // Current wind state (m/s)
    this.windBaseHeadingDeg = 285;
    this.windSpeedMs = 3.5;
    this.turbulenceLevel = 0.08;
    this.windOverride = null; // Optional { fromDeg, speedMs, turbulence } for crosswind training
    this.elapsed = 0;

    // Optional hooks
    this.onEnvMapUpdated = null;
    this.onTailLightingUpdated = null;
    this.onAtmosphereChanged = null;

    this.applyQuality(this.quality);
  }

  applyQuality(qualityPreset) {
    if (!qualityPreset) return;
    this.quality = qualityPreset;

    const useVolumetric = qualityPreset.cloudMode !== 'sprites';
    this.volumetricClouds.setEnabled(useVolumetric);
    this.volumetricClouds.setSteps(qualityPreset.cloudSteps || 32);
    this.cloudGroup.visible = !useVolumetric;

    // Shadow resolution & dual-range cascade toggle
    // Note: WebGPU ShadowNode automatically resizes its internal shadowMap via shadowMap.setSize()
    // in renderShadow(); manually disposing shadow.map would destroy ShadowNode's active GPUTexture!
    const mapSize = qualityPreset.csmMapSize || 2048;
    if (this.sunLight.shadow.mapSize.width !== mapSize) {
      this.sunLight.shadow.mapSize.set(mapSize, mapSize);
    }
    const useWide = Boolean(qualityPreset.enableCsm);
    this.wideShadowLight.visible = useWide;
    this.wideShadowLight.castShadow = useWide;
    const wideHalf = Math.max(900, Math.min(2400, (qualityPreset.csmMaxFar || 3200) * 0.52));
    this.wideShadowLight.shadow.camera.left = -wideHalf;
    this.wideShadowLight.shadow.camera.right = wideHalf;
    this.wideShadowLight.shadow.camera.top = wideHalf;
    this.wideShadowLight.shadow.camera.bottom = -wideHalf;
    this.wideShadowLight.shadow.camera.updateProjectionMatrix();

    this._syncSunLightSplit();
  }

  _syncSunLightSplit() {
    const total = this._baseSunIntensity;
    if (this.wideShadowLight.visible && this.timeOfDay !== 'night') {
      // Split 68% near sharp shadow + 32% wide architectural/city shadow (100% total illumination)
      this.sunLight.intensity = total * 0.68;
      this.wideShadowLight.intensity = total * 0.32;
      this.wideShadowLight.color.copy(this.sunLight.color);
    } else {
      this.sunLight.intensity = total;
      this.wideShadowLight.intensity = 0;
    }
  }

  async init() {
    const res = await fetch('./environment/sky_presets.json');
    const data = await res.json();
    this.skyPresets = data.presets;

    const loader = new THREE.TextureLoader();
    const [softTex, wispyTex] = await Promise.all([
      loader.loadAsync('./environment/textures/cloud_soft.png'),
      loader.loadAsync('./environment/textures/cloud_wispy.png'),
    ]);
    softTex.colorSpace = THREE.SRGBColorSpace;
    wispyTex.colorSpace = THREE.SRGBColorSpace;

    this._createCloudField(softTex, wispyTex);
    this._initialized = true;
    this.applyAtmosphere();
  }

  _createStarfield() {
    const count = 1200;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(0.08 + Math.random() * 0.92);
      const r = 200000;
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.starMat = new THREE.PointsMaterial({
      color: 0xe6f0ff,
      size: 650,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
    });
    this.stars = new THREE.Points(geo, this.starMat);
    this.scene.add(this.stars);
  }

  _createCloudField(softTex, wispyTex) {
    // Low/mid cumulus puffs + high cirrus wisps
    const softMat = new THREE.SpriteMaterial({
      map: softTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const wispyMat = new THREE.SpriteMaterial({
      map: wispyTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    this.cloudMaterials = [softMat, wispyMat];

    for (let i = 0; i < 110; i++) {
      const isHigh = i >= 80;
      const sp = new THREE.Sprite(isHigh ? wispyMat : softMat);
      const radius = 1500 + Math.random() * 48000;
      const angle = Math.random() * Math.PI * 2;
      const alt = isHigh ? 6200 + Math.random() * 3200 : 1400 + Math.random() * 2400;
      const scaleW = isHigh ? 5500 + Math.random() * 4000 : 1800 + Math.random() * 2600;
      const scaleH = isHigh ? scaleW * 0.35 : scaleW * 0.46;
      sp.scale.set(scaleW, scaleH, 1);
      sp.userData = {
        ox: Math.cos(angle) * radius,
        oz: Math.sin(angle) * radius,
        baseAlt: alt,
        isHigh,
      };
      sp.position.set(sp.userData.ox, alt, sp.userData.oz);
      this.cloudGroup.add(sp);
      this.clouds.push(sp);
    }
  }

  _createPrecipitation() {
    // Rain streaks (LineSegments around camera)
    const rainCount = 1400;
    const rainPos = new Float32Array(rainCount * 6);
    for (let i = 0; i < rainCount; i++) {
      const x = (Math.random() - 0.5) * 160;
      const y = (Math.random() - 0.5) * 110;
      const z = (Math.random() - 0.5) * 160;
      rainPos[i * 6] = x;
      rainPos[i * 6 + 1] = y;
      rainPos[i * 6 + 2] = z;
      rainPos[i * 6 + 3] = x - 0.4;
      rainPos[i * 6 + 4] = y - 4.8;
      rainPos[i * 6 + 5] = z;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
    const rainMat = new THREE.LineBasicMaterial({
      color: 0xcbe4ff,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    this.rainSystem = new THREE.LineSegments(rainGeo, rainMat);
    this.rainSystem.visible = false;
    this.rainSystem.frustumCulled = false;
    this.precipGroup.add(this.rainSystem);

    // Snowflakes (Points around camera)
    const snowCount = 1600;
    const snowPos = new Float32Array(snowCount * 3);
    for (let i = 0; i < snowCount; i++) {
      snowPos[i * 3] = (Math.random() - 0.5) * 150;
      snowPos[i * 3 + 1] = (Math.random() - 0.5) * 100;
      snowPos[i * 3 + 2] = (Math.random() - 0.5) * 150;
    }
    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
    const snowMat = new THREE.PointsMaterial({
      color: 0xf1f5f9,
      size: 0.85,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    this.snowSystem = new THREE.Points(snowGeo, snowMat);
    this.snowSystem.visible = false;
    this.snowSystem.frustumCulled = false;
    this.precipGroup.add(this.snowSystem);
  }

  setTimeOfDay(tod) {
    this._solarMode = false;
    this.timeOfDay = tod;
    this.applyAtmosphere();
  }

  setWeather(weather) {
    this.weather = weather;
    this.windOverride = null;
    if (this._solarMode) {
      this.syncSolarTime(this._lastUtcMs, this._lastLatDeg, this._lastLonDeg, { forceEnvMap: true });
    } else {
      this.applyAtmosphere();
    }
  }

  /**
   * Drives sky dome, sun elevation/azimuth, lighting, fog, stars, clouds, and PMREM
   * continuously from real astronomical solar position at (utcMs, latDeg, lonDeg).
   */
  syncSolarTime(utcMs, latDeg, lonDeg, { forceEnvMap = false } = {}) {
    this._solarMode = true;
    this._lastUtcMs = utcMs;
    this._lastLatDeg = latDeg;
    this._lastLonDeg = lonDeg;

    const solar = computeSolarPosition(utcMs, latDeg, lonDeg);
    this.solarState = solar;
    this.timeOfDay = solar.phase;
    if (!this.skyPresets) return solar;

    const elev = solar.elevationDeg;
    const isMorning = solar.isMorning;

    // Continuous smoothstep blend helper
    const smooth = (edge0, edge1, x) => {
      const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
      return t * t * (3 - 2 * t);
    };
    const lerpNum = (a, b, t) => a + (b - a) * t;
    const lerpHex = (hexA, hexB, t) => {
      this._tmpColorA.set(hexA);
      this._tmpColorB.set(hexB);
      return '#' + this._tmpColorA.lerp(this._tmpColorB, t).getHexString();
    };

    // Anchor presets derived from calibrated sky_presets.json
    const pNight = this.skyPresets.night;
    const pNoon = this.skyPresets.noon;
    const pMorning = this.skyPresets.morning;
    const pTwilight = isMorning
      ? {
          ...pMorning,
          turbidity: 4.4,
          rayleigh: 2.2,
          mieCoefficient: 0.0055,
          mieDirectionalG: 0.90,
          exposure: 0.68,
          sunColor: '#ffc884',
          sunIntensity: 2.85,
          hemiSkyColor: '#6da5ea',
          hemiGroundColor: '#283447',
          hemiIntensity: 0.90,
          fogColor: '#b4cce8',
          fogDensity: 0.0000135,
        }
      : {
          ...this.skyPresets.sunset,
        };

    const blendPreset = (a, b, t) => ({
      turbidity: lerpNum(a.turbidity, b.turbidity, t),
      rayleigh: lerpNum(a.rayleigh, b.rayleigh, t),
      mieCoefficient: lerpNum(a.mieCoefficient, b.mieCoefficient, t),
      mieDirectionalG: lerpNum(a.mieDirectionalG, b.mieDirectionalG, t),
      exposure: lerpNum(a.exposure, b.exposure, t),
      sunColor: lerpHex(a.sunColor, b.sunColor, t),
      sunIntensity: lerpNum(a.sunIntensity, b.sunIntensity, t),
      hemiSkyColor: lerpHex(a.hemiSkyColor, b.hemiSkyColor, t),
      hemiGroundColor: lerpHex(a.hemiGroundColor, b.hemiGroundColor, t),
      hemiIntensity: lerpNum(a.hemiIntensity, b.hemiIntensity, t),
      fogColor: lerpHex(a.fogColor, b.fogColor, t),
      fogDensity: lerpNum(a.fogDensity, b.fogDensity, t),
    });

    // Piecewise C1 continuous blend across astronomical elevation regimes:
    //  <= -8°   : Deep Astronomical Night
    //  -8°..+5° : Civil/Nautical Twilight -> Golden Sunrise / Sunset
    //  +5°..+17°: Golden Hour -> Morning / Afternoon
    //  +17°..+46°: Morning / Afternoon -> Crisp High Noon
    let base;
    if (elev <= -8) {
      base = { ...pNight };
    } else if (elev < 5) {
      const t = smooth(-8, 5, elev);
      base = blendPreset(pNight, pTwilight, t);
    } else if (elev < 17) {
      const t = smooth(5, 17, elev);
      base = blendPreset(pTwilight, pMorning, t);
    } else if (elev < 46) {
      const t = smooth(17, 46, elev);
      base = blendPreset(pMorning, pNoon, t);
    } else {
      base = { ...pNoon };
    }

    // Clamp SkyMesh sun elevation floor softly at -10° to avoid shader NaNs at deep nadir
    const clampedElRad = Math.max(-10, elev) * DEG2RAD;
    const azRad = solar.azimuthDeg * DEG2RAD;
    const cosEl = Math.cos(clampedElRad);
    this.sunVec.set(Math.sin(azRad) * cosEl, Math.sin(clampedElRad), -Math.cos(azRad) * cosEl).normalize();

    // Throttle expensive PMREM & heavy downstream notifications until sun moves noticeably or weather/phase changes
    const azDiff = Math.abs((((solar.azimuthDeg - this._lastBakedAzDeg + 540) % 360) - 180));
    const needHeavyRefresh =
      forceEnvMap ||
      this._lastBakedPhase !== solar.phase ||
      this._lastBakedWeather !== this.weather ||
      Math.abs(elev - this._lastBakedElevDeg) >= 1.8 ||
      azDiff >= 6.0;

    this._applyAtmosphereParams(base, {
      useCurrentSunVec: true,
      solarElevDeg: elev,
      isMorning,
      refreshEnvMap: needHeavyRefresh,
      notifyAtmosphere: needHeavyRefresh,
    });

    if (needHeavyRefresh) {
      this._lastBakedElevDeg = elev;
      this._lastBakedAzDeg = solar.azimuthDeg;
      this._lastBakedPhase = solar.phase;
      this._lastBakedWeather = this.weather;
    }

    return solar;
  }

  setWindOverride(override) {
    this.windOverride = override || null;
  }

  isNightOrDusk() {
    if (this._solarMode && this.solarState) {
      return this.solarState.elevationDeg < 10.5;
    }
    return this.timeOfDay === 'night' || this.timeOfDay === 'dusk' || this.timeOfDay === 'dawn';
  }

  applyAtmosphere() {
    if (!this.skyPresets) return;

    // Map 4 user time modes to sky_presets.json
    const presetMap = {
      dawn: this.skyPresets.morning,
      day: this.skyPresets.noon,
      dusk: this.skyPresets.sunset,
      night: this.skyPresets.night,
    };
    const base = { ...(presetMap[this.timeOfDay] || this.skyPresets.noon) };

    // Fine-tune Dawn so it feels distinct from Day (warm golden-apricot low sun vs crisp cool morning sky shadows)
    if (this.timeOfDay === 'dawn') {
      base.sunElevationDeg = 7.2;
      base.sunAzimuthDeg = 92;
      base.turbidity = 4.4;
      base.rayleigh = 2.2;
      base.mieCoefficient = 0.0055;
      base.mieDirectionalG = 0.90;
      base.sunColor = '#ffc884';
      base.hemiSkyColor = '#6da5ea';
      base.hemiGroundColor = '#283447';
      base.fogColor = '#b4cce8';
    }

    const phi = THREE.MathUtils.degToRad(90 - base.sunElevationDeg);
    const theta = THREE.MathUtils.degToRad(base.sunAzimuthDeg);
    this.sunVec.setFromSphericalCoords(1, phi, theta);

    this._applyAtmosphereParams(base, {
      useCurrentSunVec: true,
      solarElevDeg: base.sunElevationDeg,
      isMorning: this.timeOfDay === 'dawn',
      refreshEnvMap: true,
      notifyAtmosphere: true,
    });
  }

  _applyAtmosphereParams(
    base,
    { useCurrentSunVec = true, solarElevDeg = 35, isMorning = false, refreshEnvMap = true, notifyAtmosphere = true } = {},
  ) {
    // Weather modifiers on top of astronomical/preset atmosphere
    let fogMult = 1.0;
    let sunMult = 1.0;
    let cloudOpacity = 0.65;
    let cloudTint = new THREE.Color(0xffffff);
    let cloudAltOffset = 0;

    // Continuous cloud tint from night -> twilight -> day
    const nightWeight = Math.max(0, Math.min(1, (-solarElevDeg + 2) / 10));
    const goldenWeight = Math.max(0, 1 - Math.abs(solarElevDeg - 4) / 11) * (1 - nightWeight * 0.85);
    if (goldenWeight > 0.01) {
      cloudTint.lerp(new THREE.Color(isMorning ? '#ffe0c4' : '#ffad7a'), goldenWeight * 0.85);
    }
    if (nightWeight > 0.01) {
      cloudTint.lerp(new THREE.Color('#27344f'), nightWeight);
    }

    switch (this.weather) {
      case 'clear':
        this.windSpeedMs = 3.0;
        this.windBaseHeadingDeg = 285;
        this.turbulenceLevel = 0.05;
        fogMult = 0.85;
        cloudOpacity = 0.5;
        break;
      case 'overcast':
        this.windSpeedMs = 6.5;
        this.windBaseHeadingDeg = 310;
        this.turbulenceLevel = 0.16;
        fogMult = 2.4;
        sunMult = 0.45;
        base.turbidity = Math.max(base.turbidity, 9.5);
        cloudOpacity = 0.92;
        cloudTint.multiplyScalar(0.76);
        cloudAltOffset = -550;
        break;
      case 'rain':
        this.windSpeedMs = 11.5;
        this.windBaseHeadingDeg = 250;
        this.turbulenceLevel = 0.42;
        fogMult = 3.4;
        sunMult = 0.35;
        base.turbidity = 10.0;
        cloudOpacity = 0.96;
        cloudTint.multiplyScalar(0.58);
        cloudAltOffset = -750;
        break;
      case 'snow':
        this.windSpeedMs = 8.5;
        this.windBaseHeadingDeg = 340;
        this.turbulenceLevel = 0.28;
        fogMult = 3.8;
        sunMult = 0.48;
        cloudOpacity = 0.94;
        cloudTint.lerp(new THREE.Color(0xdbe7f5), 0.45);
        cloudAltOffset = -650;
        break;
      case 'wind':
        this.windSpeedMs = 21.0;
        this.windBaseHeadingDeg = 295;
        this.turbulenceLevel = 0.85;
        fogMult = 1.6;
        sunMult = 0.85;
        cloudOpacity = 0.78;
        cloudTint.multiplyScalar(0.88);
        cloudAltOffset = -200;
        break;
    }

    // Apply SkyMesh TSL uniforms
    this.sky.turbidity.value = base.turbidity;
    this.sky.rayleigh.value = base.rayleigh;
    this.sky.mieCoefficient.value = base.mieCoefficient;
    this.sky.mieDirectionalG.value = base.mieDirectionalG;
    if (!useCurrentSunVec) {
      const phi = THREE.MathUtils.degToRad(90 - (base.sunElevationDeg ?? 35));
      const theta = THREE.MathUtils.degToRad(base.sunAzimuthDeg ?? 175);
      this.sunVec.setFromSphericalCoords(1, phi, theta);
    }
    this.sky.sunPosition.value.copy(this.sunVec);

    // Apply Lights & Fog (balanced natural exposure; avoid over-brightening ground or white paint)
    this.sunLight.color.set(base.sunColor);
    this._baseSunIntensity = base.sunIntensity * sunMult;
    this._syncSunLightSplit();
    this.hemiLight.color.set(base.hemiSkyColor);
    this.hemiLight.groundColor.set(base.hemiGroundColor);
    const hemiBoost = 1.0 + goldenWeight * 0.24 + nightWeight * 0.12;
    this.hemiLight.intensity = base.hemiIntensity * hemiBoost * (this.weather === 'rain' ? 0.85 : 1.0);

    // Cool sky-bounce fill light opposite sun azimuth creates photographic warm-vs-cool contrast & airiness
    const fillDir = this.sunVec.clone().normalize();
    this.fillLight.position.set(-fillDir.x * 400, Math.max(140, fillDir.y * 260), -fillDir.z * 400);
    const fillCol = new THREE.Color('#8ec0f6');
    if (goldenWeight > 0.01) {
      fillCol.lerp(new THREE.Color(isMorning ? '#7cb0ec' : '#6c92d0'), goldenWeight);
    }
    if (nightWeight > 0.01) {
      fillCol.lerp(new THREE.Color('#2a457a'), nightWeight);
    }
    this.fillLight.color.copy(fillCol);
    const dayFillInt = this.weather === 'rain' ? 0.14 : 0.22;
    this.fillLight.intensity = dayFillInt * (1 - nightWeight) + 0.09 * nightWeight;

    const fogCol = new THREE.Color(base.fogColor);
    if (this.weather === 'overcast' || this.weather === 'rain') {
      fogCol.lerp(new THREE.Color(nightWeight > 0.5 ? 0x101828 : 0x8a9cad), 0.55);
    } else if (this.weather === 'snow') {
      fogCol.lerp(new THREE.Color(nightWeight > 0.5 ? 0x1a2438 : 0xd5e1ed), 0.6);
    }
    this.fog.color.copy(fogCol);
    this.fog.density = base.fogDensity * fogMult;
    this.renderer.toneMappingExposure = base.exposure;

    // Sync global Directional Aerial Perspective fogNode uniforms
    this.aerialUniforms.uFogColor.value.copy(fogCol);
    this.aerialUniforms.uFogDensity.value = base.fogDensity * fogMult;
    this.aerialUniforms.uSunDir.value.copy(this.sunVec).normalize();
    this.aerialUniforms.uHeightFalloff.value = 0.00011;

    const scatterCol = new THREE.Color('#fff1d6');
    if (goldenWeight > 0.01) {
      scatterCol.lerp(new THREE.Color(isMorning ? '#ffd29b' : '#ffaa5e'), goldenWeight);
    }
    if (nightWeight > 0.01) {
      scatterCol.lerp(new THREE.Color('#223456'), nightWeight);
    }
    this.aerialUniforms.uSunScatterColor.value.copy(scatterCol);
    const baseAerial =
      this.weather === 'overcast' || this.weather === 'rain'
        ? 0.26
        : 0.58 + goldenWeight * (isMorning ? 0.20 : 0.34);
    this.aerialUniforms.uAerialStrength.value = baseAerial * (1 - nightWeight) + 0.25 * nightWeight;

    // Generate atmospheric gradient PMREM environment map only when needed
    if (refreshEnvMap) {
      this._updateEnvironmentMap(base, sunMult);
    }

    // Sync vertical-stabilizer sky-bounce & bottom-up diffuse Tail Logo Floodlights with atmosphere
    const isDimWeather = this.weather === 'overcast' || this.weather === 'rain' || this.weather === 'snow';
    let tailColor = '#f4f8ff';
    let tailStrength = isDimWeather ? 0.18 : 0.24;
    let logoColor = '#fff4de';
    let logoStrength = isDimWeather ? 0.16 : 0.05;
    if (this.timeOfDay === 'dawn') {
      tailColor = '#ffe8d0';
      tailStrength = isDimWeather ? 0.12 : 0.15;
      logoColor = '#fff0d4';
      logoStrength = isDimWeather ? 0.58 : 0.48;
    } else if (this.timeOfDay === 'dusk') {
      tailColor = '#ffdfc4';
      tailStrength = isDimWeather ? 0.12 : 0.15;
      logoColor = '#ffefd0';
      logoStrength = isDimWeather ? 0.60 : 0.50;
    } else if (this.timeOfDay === 'night') {
      tailColor = '#dce8ff';
      tailStrength = 0.04;
      logoColor = '#fff1d4';
      logoStrength = 0.88;
    }
    this.tailLightColor = tailColor;
    this.tailLightStrength = tailStrength;
    this.logoLightColor = logoColor;
    this.logoLightStrength = logoStrength;
    if (notifyAtmosphere && this.onTailLightingUpdated) {
      this.onTailLightingUpdated(tailColor, tailStrength, logoColor, logoStrength);
    }

    // Continuous stars visibility (fade smoothly in below +3° solar elevation)
    const starVis = Math.max(0, Math.min(1, (3.0 - solarElevDeg) / 11.0));
    const weatherStarScale = this.weather === 'clear' ? 0.92 : 0.35;
    this.starMat.opacity = starVis * weatherStarScale;

    // Volumetric clouds + legacy sprite fallback appearance
    this.volumetricClouds.applyAtmosphere({
      timeOfDay: this.timeOfDay,
      weather: this.weather,
      sunVec: this.sunVec,
      fogColor: fogCol,
    });
    if (this.cloudMaterials.length >= 2) {
      this.cloudMaterials[0].opacity = cloudOpacity;
      this.cloudMaterials[0].color.copy(cloudTint);
      this.cloudMaterials[1].opacity = cloudOpacity * 0.55;
      this.cloudMaterials[1].color.copy(cloudTint);
      for (const sp of this.clouds) {
        sp.position.y = Math.max(650, sp.userData.baseAlt + cloudAltOffset);
      }
    }

    // Precipitation visibility
    this.rainSystem.visible = this.weather === 'rain';
    this.snowSystem.visible = this.weather === 'snow';

    if (notifyAtmosphere && this.onAtmosphereChanged) {
      this.onAtmosphereChanged({
        timeOfDay: this.timeOfDay,
        weather: this.weather,
        sunVec: this.sunVec,
        sunColor: this.sunLight.color,
        fogColor: fogCol,
        isNightOrDusk: this.isNightOrDusk(),
        solarElevationDeg: solarElevDeg,
      });
    }
  }

  _updateEnvironmentMap(base, sunMult) {
    if (!this._initialized) return;
    const u = this._envUniforms;
    const isDim = this.weather === 'overcast' || this.weather === 'rain' || this.weather === 'snow';
    u.uSunDir.value.copy(this.sunVec).normalize();

    if (this.timeOfDay === 'night') {
      u.uZenithColor.value.set('#0c172e');
      u.uHorizonColor.value.set('#1a2b4a');
      u.uGroundColor.value.set('#090e18');
      u.uSunColor.value.set('#4c6a9c');
      u.uSunGlowStrength.value = 0.22;
    } else if (this.timeOfDay === 'dusk') {
      u.uZenithColor.value.set('#1e3463');
      u.uHorizonColor.value.set('#c47448');
      u.uGroundColor.value.set('#1c2230');
      u.uSunColor.value.set('#ffaa58');
      u.uSunGlowStrength.value = isDim ? 0.25 : 0.82;
    } else if (this.timeOfDay === 'dawn') {
      u.uZenithColor.value.set('#284c82');
      u.uHorizonColor.value.set('#b89b8e');
      u.uGroundColor.value.set('#202836');
      u.uSunColor.value.set('#ffd29c');
      u.uSunGlowStrength.value = isDim ? 0.25 : 0.68;
    } else {
      const k = 0.62 + 0.38 * sunMult;
      if (isDim) {
        u.uZenithColor.value.setRGB(0.36 * k, 0.42 * k, 0.48 * k);
        u.uHorizonColor.value.setRGB(0.50 * k, 0.55 * k, 0.60 * k);
        u.uGroundColor.value.set('#272d34');
        u.uSunColor.value.set('#cfd8e2');
        u.uSunGlowStrength.value = 0.18;
      } else {
        u.uZenithColor.value.setRGB(0.15 * k, 0.38 * k, 0.70 * k);
        u.uHorizonColor.value.setRGB(0.46 * k, 0.64 * k, 0.82 * k);
        u.uGroundColor.value.set('#222b36');
        u.uSunColor.value.set('#fff4dc');
        u.uSunGlowStrength.value = 0.62;
      }
    }

    // Reuse a single persistent PMREM RenderTarget in-place so the WebGPU GPUTexture ("PMREM.cubeUv")
    // is never destroyed while cached bind groups / materials still reference it.
    // sigmaRadians = 0.038 stays strictly within PMREMGenerator MAX_SAMPLES (20) with zero clipping warning.
    this.envRenderTarget = this.pmrem.fromScene(
      this._envScene,
      0.038,
      0.1,
      200,
      this.envRenderTarget,
    );
    this.aircraftEnvMap = this.envRenderTarget.texture;

    // Crucial: keep scene.environment NULL so matte terrain stays rich with ZERO glare!
    this.scene.environment = null;
    if (this.onEnvMapUpdated) {
      this.onEnvMapUpdated(this.aircraftEnvMap);
    }
    void base;
  }

  /** Instantaneous wind vector in world m/s (plus gust factor) at player altitude. */
  getWind(altitudeM) {
    const baseSpeed = this.windOverride?.speedMs ?? this.windSpeedMs;
    const baseFromDeg = this.windOverride?.fromDeg ?? this.windBaseHeadingDeg;
    const turb = this.windOverride?.turbulence ?? this.turbulenceLevel;

    const altFactor = 1 + Math.min(altitudeM / 8000, 1.0) * 0.7;
    const gust =
      1 +
      Math.sin(this.elapsed * 0.7) * 0.18 * turb +
      Math.cos(this.elapsed * 1.9) * 0.12 * turb;
    const speed = baseSpeed * altFactor * gust;
    // Meteorological wind direction = direction wind blows FROM; velocity vector points opposite (+180°)
    const toRad = ((baseFromDeg + 180) % 360) * DEG2RAD;
    return {
      vx: Math.sin(toRad) * speed,
      vz: -Math.cos(toRad) * speed,
      speedMs: speed,
      fromDeg: baseFromDeg,
      turbulence: turb,
    };
  }

  /** Snaps a directional shadow frustum center to shadow-map texel grid in light space to eliminate shimmer. */
  _positionSnappedShadowLight(light, centerPos, sunDir, distAlongSun, frustumHalfWidth) {
    const mapW = Math.max(256, light.shadow.mapSize.width || 2048);
    const texelWorldSize = (frustumHalfWidth * 2) / mapW;

    this._shadowRight.crossVectors(this._worldUp, sunDir);
    if (this._shadowRight.lengthSq() < 1e-5) {
      this._shadowRight.set(1, 0, 0);
    } else {
      this._shadowRight.normalize();
    }
    this._shadowUp.crossVectors(sunDir, this._shadowRight).normalize();

    const u = Math.round(centerPos.dot(this._shadowRight) / texelWorldSize) * texelWorldSize;
    const v = Math.round(centerPos.dot(this._shadowUp) / texelWorldSize) * texelWorldSize;
    const w = centerPos.dot(sunDir);

    this._tmpVec
      .set(0, 0, 0)
      .addScaledVector(this._shadowRight, u)
      .addScaledVector(this._shadowUp, v)
      .addScaledVector(sunDir, w);

    light.target.position.copy(this._tmpVec);
    light.position.copy(this._tmpVec).addScaledVector(sunDir, distAlongSun);
    light.target.updateMatrixWorld();
  }

  update(dt, playerPos, cameraPos, airspeedMs = 0) {
    this.elapsed += dt;
    const wind = this.getWind(2000);

    // Keep dual-range shadow frustums texel-snapped around player
    if (playerPos) {
      const sunDir = this.sunVec.clone().normalize();
      if (sunDir.y < 0.16) {
        sunDir.y = 0.24;
        sunDir.normalize();
      }

      // Near sharp shadow: tight ±220m near ground, smoothly widening up to ±460m at high altitude
      const nearHalf = Math.min(460, 220 + Math.max(0, playerPos.y - 80) * 0.08);
      if (Math.abs(this.sunLight.shadow.camera.right - nearHalf) > 8) {
        this.sunLight.shadow.camera.left = -nearHalf;
        this.sunLight.shadow.camera.right = nearHalf;
        this.sunLight.shadow.camera.top = nearHalf;
        this.sunLight.shadow.camera.bottom = -nearHalf;
        this.sunLight.shadow.camera.updateProjectionMatrix();
      }
      this._positionSnappedShadowLight(this.sunLight, playerPos, sunDir, 760, nearHalf);

      if (this.wideShadowLight.visible) {
        const wideHalf = this.wideShadowLight.shadow.camera.right || 1650;
        this._positionSnappedShadowLight(this.wideShadowLight, playerPos, sunDir, 2400, wideHalf);
      }

      // Drift legacy sprite clouds only when active (low preset)
      if (this.cloudGroup.visible) {
        for (const sp of this.clouds) {
          sp.userData.ox += wind.vx * dt * 1.4;
          sp.userData.oz += wind.vz * dt * 1.4;
          let dx = sp.userData.ox - playerPos.x;
          let dz = sp.userData.oz - playerPos.z;
          const wrap = 50000;
          if (dx > wrap) sp.userData.ox -= wrap * 2;
          if (dx < -wrap) sp.userData.ox += wrap * 2;
          if (dz > wrap) sp.userData.oz -= wrap * 2;
          if (dz < -wrap) sp.userData.oz += wrap * 2;
          sp.position.x = sp.userData.ox;
          sp.position.z = sp.userData.oz;
        }
      }

      if (!cameraPos) {
        this.syncSkyToCamera(playerPos);
      }
    }

    if (cameraPos) {
      this.syncSkyToCamera(cameraPos);
    }

    // Update GPU Raymarched Volumetric Clouds
    this.volumetricClouds.update(dt, cameraPos || playerPos, wind);

    // Animate rain / snow particles around active camera (speed-responsive streak length)
    if (cameraPos) {
      this.precipGroup.position.copy(cameraPos);

      if (this.rainSystem.visible) {
        const attr = this.rainSystem.geometry.attributes.position;
        const arr = attr.array;
        const speedStretch = 1.0 + Math.min(airspeedMs / 95, 2.2);
        const fall = 95 * dt * (0.85 + 0.25 * speedStretch);
        const driftX = -16 * dt * speedStretch;
        const streakX = -0.55 * speedStretch;
        const streakY = -4.8 * (0.85 + 0.35 * speedStretch);
        for (let i = 0; i < arr.length; i += 6) {
          arr[i] += driftX;
          arr[i + 1] -= fall;
          arr[i + 3] = arr[i] + streakX;
          arr[i + 4] = arr[i + 1] + streakY;
          if (arr[i + 1] < -55) {
            arr[i] = (Math.random() - 0.5) * 160;
            arr[i + 1] = 55;
            arr[i + 2] = (Math.random() - 0.5) * 160;
            arr[i + 3] = arr[i] + streakX;
            arr[i + 4] = arr[i + 1] + streakY;
            arr[i + 5] = arr[i + 2];
          }
        }
        attr.needsUpdate = true;
      }

      if (this.snowSystem.visible) {
        const attr = this.snowSystem.geometry.attributes.position;
        const arr = attr.array;
        const fall = 14 * dt;
        for (let i = 0; i < arr.length; i += 3) {
          arr[i] += Math.sin(this.elapsed * 1.5 + i) * 3.5 * dt;
          arr[i + 1] -= fall;
          arr[i + 2] += Math.cos(this.elapsed * 1.2 + i) * 2.5 * dt;
          if (arr[i + 1] < -50) {
            arr[i] = (Math.random() - 0.5) * 150;
            arr[i + 1] = 50;
            arr[i + 2] = (Math.random() - 0.5) * 150;
          }
        }
        attr.needsUpdate = true;
      }
    }
  }

  /**
   * Locks the BackSide SkyMesh dome and starfield to the exact active camera position
   * right before rendering so the skybox never clips or goes black at any distance/altitude.
   */
  syncSkyToCamera(cameraPos) {
    if (!cameraPos) return;
    this.sky.position.copy(cameraPos);
    this.sky.updateMatrixWorld();
    if (this.stars) {
      this.stars.position.copy(cameraPos);
      this.stars.updateMatrixWorld();
    }
  }
}
