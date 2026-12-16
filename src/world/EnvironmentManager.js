import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { DEG2RAD } from './geo.js';

/**
 * Manages time-of-day sky lighting (Dawn / Day / Dusk / Night),
 * weather simulation (Clear / Overcast / Rain / Snow / High Wind),
 * volumetric billboard clouds, precipitation particles, stars, and wind vectors.
 */
export class EnvironmentManager {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.skyPresets = null;

    this.timeOfDay = 'day'; // 'dawn' | 'day' | 'dusk' | 'night'
    this.weather = 'clear'; // 'clear' | 'overcast' | 'rain' | 'snow' | 'wind'

    // Sky shader dome
    this.sky = new Sky();
    this.sky.scale.setScalar(450000);
    this.scene.add(this.sky);
    this.sunVec = new THREE.Vector3();

    // Lighting
    this.sunLight = new THREE.DirectionalLight(0xffffff, 3.0);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    // Tight shadow frustum centered on player aircraft (700m along sun ray) for sharp, acne-free fuselage/runway shadows
    this.sunLight.shadow.camera.near = 180;
    this.sunLight.shadow.camera.far = 1500;
    const d = 200;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.00025;
    this.sunLight.shadow.normalBias = 0.22;
    this.sunLight.shadow.radius = 2.0;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight(0x8ec5fc, 0x4c5448, 0.9);
    this.scene.add(this.hemiLight);

    // Very subtle opposite-side fill light so shaded fuselage details stay readable without brightening ground
    this.fillLight = new THREE.DirectionalLight(0xb8d4f0, 0.18);
    this.fillLight.position.set(-300, 180, -300);
    this.scene.add(this.fillLight);

    // Controlled LDR sky-gradient PMREM environment map used ONLY on aircraft materials (never on terrain/ground!)
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();
    this.envRenderTarget = null;
    this.aircraftEnvMap = null;
    this._envScene = new THREE.Scene();
    const envTopGeo = new THREE.SphereGeometry(200, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.52);
    this._envSkyMat = new THREE.MeshBasicMaterial({ color: 0x6286ad, side: THREE.BackSide });
    this._envScene.add(new THREE.Mesh(envTopGeo, this._envSkyMat));
    const envBotGeo = new THREE.SphereGeometry(200, 24, 16, 0, Math.PI * 2, Math.PI * 0.48, Math.PI * 0.52);
    this._envBounceMat = new THREE.MeshBasicMaterial({ color: 0x303842, side: THREE.BackSide });
    this._envScene.add(new THREE.Mesh(envBotGeo, this._envBounceMat));
    // Soft sun highlight disc inside LDR env sphere for gentle curved fuselage highlight
    this._envSunDisc = new THREE.Mesh(
      new THREE.SphereGeometry(18, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xcfdbe6 }),
    );
    this._envScene.add(this._envSunDisc);

    this.fog = new THREE.FogExp2(0xbfd9f2, 0.000014);
    this.scene.fog = this.fog;

    // Night stars
    this._createStarfield();

    // Cloud & precipitation systems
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
    this.timeOfDay = tod;
    this.applyAtmosphere();
  }

  setWeather(weather) {
    this.weather = weather;
    this.windOverride = null;
    this.applyAtmosphere();
  }

  setWindOverride(override) {
    this.windOverride = override || null;
  }

  isNightOrDusk() {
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

    // Fine-tune Dawn so it feels distinct from Day (warm golden-rose low sun)
    if (this.timeOfDay === 'dawn') {
      base.sunElevationDeg = 7.5;
      base.sunAzimuthDeg = 92;
      base.turbidity = 6.2;
      base.rayleigh = 2.4;
      base.sunColor = '#ffd8a8';
      base.hemiSkyColor = '#93c5fd';
      base.fogColor = '#d8c9d4';
    }

    // Weather modifiers on top of Time of Day
    let fogMult = 1.0;
    let sunMult = 1.0;
    let cloudOpacity = 0.65;
    let cloudTint = new THREE.Color(0xffffff);
    let cloudAltOffset = 0;

    if (this.timeOfDay === 'dawn') cloudTint.set('#ffe4cc');
    if (this.timeOfDay === 'dusk') cloudTint.set('#ffad7a');
    if (this.timeOfDay === 'night') cloudTint.set('#27344f');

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

    // Apply Sky shader uniforms
    const uniforms = this.sky.material.uniforms;
    uniforms.turbidity.value = base.turbidity;
    uniforms.rayleigh.value = base.rayleigh;
    uniforms.mieCoefficient.value = base.mieCoefficient;
    uniforms.mieDirectionalG.value = base.mieDirectionalG;

    const phi = THREE.MathUtils.degToRad(90 - base.sunElevationDeg);
    const theta = THREE.MathUtils.degToRad(base.sunAzimuthDeg);
    this.sunVec.setFromSphericalCoords(1, phi, theta);
    uniforms.sunPosition.value.copy(this.sunVec);

    // Apply Lights & Fog (balanced natural exposure; avoid over-brightening ground or white paint)
    this.sunLight.color.set(base.sunColor);
    this.sunLight.intensity = base.sunIntensity * sunMult;
    this.hemiLight.color.set(base.hemiSkyColor);
    this.hemiLight.groundColor.set(base.hemiGroundColor);
    this.hemiLight.intensity = base.hemiIntensity * (this.weather === 'rain' ? 0.82 : 1.0);

    // Very subtle fill light opposite sun azimuth
    const fillDir = this.sunVec.clone().normalize();
    this.fillLight.position.set(-fillDir.x * 400, Math.max(140, fillDir.y * 260), -fillDir.z * 400);
    this.fillLight.color.set(this.timeOfDay === 'dusk' ? '#e8b694' : this.timeOfDay === 'night' ? '#2c4474' : '#b8d4ee');
    this.fillLight.intensity =
      this.timeOfDay === 'night' ? 0.08 : (this.weather === 'rain' ? 0.12 : 0.16);

    const fogCol = new THREE.Color(base.fogColor);
    if (this.weather === 'overcast' || this.weather === 'rain') {
      fogCol.lerp(new THREE.Color(this.timeOfDay === 'night' ? 0x101828 : 0x8e9eab), 0.55);
    } else if (this.weather === 'snow') {
      fogCol.lerp(new THREE.Color(this.timeOfDay === 'night' ? 0x1a2438 : 0xd5e1ed), 0.6);
    }
    this.fog.color.copy(fogCol);
    this.fog.density = base.fogDensity * fogMult;
    this.renderer.toneMappingExposure = base.exposure;

    // Generate soft controlled LDR environment map for aircraft ONLY (keep scene.environment = null so terrain has zero glare!)
    this._updateEnvironmentMap(base, sunMult);

    // Sync subtle vertical-stabilizer sky-bounce / night logo-light illumination with atmosphere
    const isDimWeather = this.weather === 'overcast' || this.weather === 'rain' || this.weather === 'snow';
    let tailColor = '#f4f8ff';
    let tailStrength = isDimWeather ? 0.20 : 0.26;
    if (this.timeOfDay === 'dawn') {
      tailColor = '#ffe8d0';
      tailStrength = isDimWeather ? 0.18 : 0.22;
    } else if (this.timeOfDay === 'dusk') {
      tailColor = '#ffdfc4';
      tailStrength = isDimWeather ? 0.18 : 0.22;
    } else if (this.timeOfDay === 'night') {
      tailColor = '#fff0d4';
      tailStrength = 0.17;
    }
    this.tailLightColor = tailColor;
    this.tailLightStrength = tailStrength;
    if (this.onTailLightingUpdated) {
      this.onTailLightingUpdated(tailColor, tailStrength);
    }

    // Stars visibility
    this.starMat.opacity =
      this.timeOfDay === 'night' && this.weather === 'clear'
        ? 0.9
        : this.timeOfDay === 'night'
          ? 0.35
          : this.timeOfDay === 'dawn' || this.timeOfDay === 'dusk'
            ? 0.12
            : 0;

    // Clouds appearance
    this.cloudMaterials[0].opacity = cloudOpacity;
    this.cloudMaterials[0].color.copy(cloudTint);
    this.cloudMaterials[1].opacity = cloudOpacity * 0.55;
    this.cloudMaterials[1].color.copy(cloudTint);
    for (const sp of this.clouds) {
      sp.position.y = Math.max(650, sp.userData.baseAlt + cloudAltOffset);
    }

    // Precipitation visibility
    this.rainSystem.visible = this.weather === 'rain';
    this.snowSystem.visible = this.weather === 'snow';
  }

  _updateEnvironmentMap(base, sunMult) {
    if (this.timeOfDay === 'night') {
      this._envSkyMat.color.set('#142038');
      this._envBounceMat.color.set('#0c121e');
      this._envSunDisc.material.color.set('#334a70');
    } else if (this.timeOfDay === 'dusk') {
      this._envSkyMat.color.set('#8c6858');
      this._envBounceMat.color.set('#2c2420');
      this._envSunDisc.material.color.set('#d49068');
    } else if (this.timeOfDay === 'dawn') {
      this._envSkyMat.color.set('#748ca8');
      this._envBounceMat.color.set('#2e343c');
      this._envSunDisc.material.color.set('#d8c0a0');
    } else {
      const k = 0.65 + 0.35 * sunMult;
      this._envSkyMat.color.setRGB(0.36 * k, 0.50 * k, 0.66 * k);
      this._envBounceMat.color.set('#2b323b');
      this._envSunDisc.material.color.setRGB(0.76 * k, 0.80 * k, 0.84 * k);
    }
    this._envSunDisc.position.copy(this.sunVec).normalize().multiplyScalar(150);

    const nextRT = this.pmrem.fromScene(this._envScene, 0.06);
    if (this.envRenderTarget) this.envRenderTarget.dispose();
    this.envRenderTarget = nextRT;
    this.aircraftEnvMap = nextRT.texture;

    // Crucial: keep scene.environment NULL so terrain & runway stay rich matte with ZERO glare!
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

  update(dt, playerPos, cameraPos) {
    this.elapsed += dt;

    // Keep shadow frustum centered near player
    if (playerPos) {
      const sunDir = this.sunVec.clone().normalize();
      if (sunDir.y < 0.15) sunDir.y = 0.25; // moon/ambient shadow angle at night
      this.sunLight.position.copy(playerPos).addScaledVector(sunDir, 700);
      this.sunLight.target.position.copy(playerPos);
      this.sunLight.target.updateMatrixWorld();

      // Drift clouds slowly around player
      const wind = this.getWind(2000);
      for (const sp of this.clouds) {
        sp.userData.ox += wind.vx * dt * 1.4;
        sp.userData.oz += wind.vz * dt * 1.4;
        // Wrap within 50km box around player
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

      this.stars.position.copy(playerPos);
    }

    // Animate rain / snow particles around active camera
    if (cameraPos) {
      this.precipGroup.position.copy(cameraPos);

      if (this.rainSystem.visible) {
        const attr = this.rainSystem.geometry.attributes.position;
        const arr = attr.array;
        const fall = 95 * dt;
        const driftX = -14 * dt;
        for (let i = 0; i < arr.length; i += 6) {
          arr[i] += driftX;
          arr[i + 1] -= fall;
          arr[i + 3] = arr[i] - 0.5;
          arr[i + 4] = arr[i + 1] - 4.8;
          if (arr[i + 1] < -55) {
            arr[i] = (Math.random() - 0.5) * 160;
            arr[i + 1] = 55;
            arr[i + 2] = (Math.random() - 0.5) * 160;
            arr[i + 3] = arr[i] - 0.5;
            arr[i + 4] = arr[i + 1] - 4.8;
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
}
