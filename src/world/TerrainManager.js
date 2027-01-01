import * as THREE from 'three/webgpu';
import {
  Fn,
  uniform,
  attribute,
  texture,
  vec2,
  vec3,
  vec4,
  float,
  abs,
  min,
  max,
  dot,
  pow,
  sqrt,
  fract,
  dFdx,
  dFdy,
  clamp as tslClamp,
  smoothstep,
  mix,
  length,
  normalize,
  positionGeometry,
  positionWorld,
  cameraPosition,
  transformNormalToView,
  varying,
} from 'three/tsl';
import tileIndexData from '../data/tile_index.json';
import { latLonToTile, clamp } from './geo.js';
import { createClipmapGeometries, computeClipmapRingStates } from './ClipmapGeometry.js';
import { ClipmapTextureStack } from './ClipmapTextureStack.js';
import { NightLightsStack } from './NightLightsStack.js';

const MAX_CLIPMAP_RINGS = 11;

/**
 * Creates a BufferGeometry with independent BufferAttribute instances so WebGPU r172's
 * DataMap never shares GPU attribute keys across distinct Meshes.
 */
function cloneIndependentGeometry(srcGeo) {
  const geo = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(srcGeo.attributes)) {
    geo.setAttribute(name, attr.clone());
  }
  if (srcGeo.index) {
    geo.setIndex(srcGeo.index.clone());
  }
  geo.boundingSphere = srcGeo.boundingSphere
    ? srcGeo.boundingSphere.clone()
    : new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e6);
  return geo;
}

/**
 * Layer 3 Procedural Tileable Micro-Surface Texture Pack (256x256 seamless RGBA):
 *  - detailTex:
 *      R = organic earth/meadow FBM grain (0..1)
 *      G = forest canopy tree-crown clump heightmap (cellular domes + foliage dapple)
 *      B = stratified cliff rock & ridged fracture heightmap (horizontal geological ledges + crags)
 *      A = fine snow sparkle / micro-grain
 *  - normalTex (periodic Sobel derivatives baked seamlessly across wrap borders):
 *      R, G = forest canopy normal slope (dG/dx, dG/dy) packed [0..1] (0.5 = flat)
 *      B, A = stratified rock normal slope (dB/dx, dB/dy) packed [0..1] (0.5 = flat)
 */
function createTerrainMicroSurfaceTextures(size = 256) {
  const detailData = new Uint8Array(size * size * 4);
  const canopyH = new Float32Array(size * size);
  const rockH = new Float32Array(size * size);

  const hash = (x, y, p, s) => {
    const ix = ((x % p) + p) % p;
    const iy = ((y % p) + p) % p;
    const h = Math.sin(ix * 127.1 + iy * 311.7 + s * 74.7) * 43758.5453;
    return h - Math.floor(h);
  };

  const vnoise = (u, v, freq, seed) => {
    const x = u * freq;
    const y = v * freq;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy, freq, seed);
    const b = hash(ix + 1, iy, freq, seed);
    const c = hash(ix, iy + 1, freq, seed);
    const d = hash(ix + 1, iy + 1, freq, seed);
    return a + (b - a) * sx + (c + (d - c) * sx - (a + (b - a) * sx)) * sy;
  };

  // Seamless tileable cellular Worley dome height (models individual conifer/broadleaf tree crowns!)
  const worleyCrown = (u, v, cells, seed) => {
    const gx = u * cells;
    const gy = v * cells;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    let minD2 = 9.0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = ix + dx;
        const cy = iy + dy;
        const jx = 0.18 + 0.64 * hash(cx, cy, cells, seed);
        const jy = 0.18 + 0.64 * hash(cx, cy, cells, seed + 37.3);
        const rx = cx + jx - gx;
        const ry = cy + jy - gy;
        const d2 = rx * rx + ry * ry;
        if (d2 < minD2) minD2 = d2;
      }
    }
    // Rounded crown dome: 1.0 at tree top center -> 0.0 in crevices between crowns
    const d = Math.sqrt(minD2);
    return clamp(1.0 - d * 1.38, 0, 1);
  };

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n1 = vnoise(u, v, 8, 1.0);
      const n2 = vnoise(u, v, 16, 7.3);
      const n3 = vnoise(u, v, 32, 19.7);
      const n4 = vnoise(u, v, 64, 41.1);
      const fbm = n1 * 0.35 + n2 * 0.30 + n3 * 0.22 + n4 * 0.13;

      // Forest canopy height: two scales of tree crowns + high-freq leaf dapple
      const c1 = worleyCrown(u, v, 14, 11.2);
      const c2 = worleyCrown(u, v, 28, 53.7);
      const canopy = clamp(c1 * 0.56 + c2 * 0.30 + n4 * 0.14, 0, 1);

      // Stratified cliff rock: horizontal geological strata warped gently by FBM + ridged fractures
      const strataWarp = v * 9.0 + n1 * 1.15 + n2 * 0.45;
      const strataBand = 0.5 + 0.5 * Math.sin(strataWarp * Math.PI * 2.0);
      const strataFine = 0.5 + 0.5 * Math.sin((v * 24.0 + n2 * 0.9) * Math.PI * 2.0);
      const ridge1 = 1.0 - Math.abs(vnoise(u, v, 12, 83.0) * 2.0 - 1.0);
      const ridge2 = 1.0 - Math.abs(vnoise(u, v, 24, 131.5) * 2.0 - 1.0);
      const rock = clamp(
        strataBand * 0.36 + strataFine * 0.16 + ridge1 * ridge1 * 0.28 + ridge2 * 0.20,
        0,
        1,
      );

      // High-frequency crisp snow sparkle / micro grain
      const sparkle = clamp(hash(x, y, size, 211.7) * 0.6 + n4 * 0.4, 0, 1);

      const p = y * size + x;
      canopyH[p] = canopy;
      rockH[p] = rock;

      const idx = p * 4;
      detailData[idx] = Math.round(clamp(fbm, 0, 1) * 255);
      detailData[idx + 1] = Math.round(canopy * 255);
      detailData[idx + 2] = Math.round(rock * 255);
      detailData[idx + 3] = Math.round(sparkle * 255);
    }
  }

  // Periodic Sobel normal map packing BOTH forest canopy slopes (RG) and stratified rock slopes (BA)
  const normalData = new Uint8Array(size * size * 4);
  const wrap = (i) => ((i % size) + size) % size;
  const sampleGrid = (arr, x, y) => arr[wrap(y) * size + wrap(x)];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cDx =
        (sampleGrid(canopyH, x + 1, y - 1) +
          2 * sampleGrid(canopyH, x + 1, y) +
          sampleGrid(canopyH, x + 1, y + 1) -
          (sampleGrid(canopyH, x - 1, y - 1) +
            2 * sampleGrid(canopyH, x - 1, y) +
            sampleGrid(canopyH, x - 1, y + 1))) *
        1.15;
      const cDy =
        (sampleGrid(canopyH, x - 1, y + 1) +
          2 * sampleGrid(canopyH, x, y + 1) +
          sampleGrid(canopyH, x + 1, y + 1) -
          (sampleGrid(canopyH, x - 1, y - 1) +
            2 * sampleGrid(canopyH, x, y - 1) +
            sampleGrid(canopyH, x + 1, y - 1))) *
        1.15;

      const rDx =
        (sampleGrid(rockH, x + 1, y - 1) +
          2 * sampleGrid(rockH, x + 1, y) +
          sampleGrid(rockH, x + 1, y + 1) -
          (sampleGrid(rockH, x - 1, y - 1) +
            2 * sampleGrid(rockH, x - 1, y) +
            sampleGrid(rockH, x - 1, y + 1))) *
        1.35;
      const rDy =
        (sampleGrid(rockH, x - 1, y + 1) +
          2 * sampleGrid(rockH, x, y + 1) +
          sampleGrid(rockH, x + 1, y + 1) -
          (sampleGrid(rockH, x - 1, y - 1) +
            2 * sampleGrid(rockH, x, y - 1) +
            sampleGrid(rockH, x + 1, y - 1))) *
        1.35;

      const idx = (y * size + x) * 4;
      normalData[idx] = Math.round(clamp(cDx * 0.5 + 0.5, 0, 1) * 255);
      normalData[idx + 1] = Math.round(clamp(cDy * 0.5 + 0.5, 0, 1) * 255);
      normalData[idx + 2] = Math.round(clamp(rDx * 0.5 + 0.5, 0, 1) * 255);
      normalData[idx + 3] = Math.round(clamp(rDy * 0.5 + 0.5, 0, 1) * 255);
    }
  }

  const makeTex = (buf) => {
    const tex = new THREE.DataTexture(buf, size, size, THREE.RGBAFormat);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    detailTex: makeTex(detailData),
    normalTex: makeTex(normalData),
  };
}

/**
 * Layer 1 WebGPU / TSL GPU Geometry Clipmap Terrain Engine.
 *
 * Replaces discrete per-tile meshes with 9–10 nested continuous Clipmap rings:
 *  - Snapped concentric grids + 1-cell L-shaped trim strips (zero holes, zero overlap)
 *  - Continuous vertex morphing (CDLOD) along outer ring bands (zero cracks, zero T-junctions, zero popping)
 *  - Forward view-bias centering (~480 m ahead of aircraft/camera) for maximum detail in the pilot's field of view
 *  - Floating-origin precision: each ring's Mesh sits at its snapped world origin so modelViewMatrix & tier UV
 *    offsets are computed in CPU float64, eliminating float32 jitter even 300+ km from departure airport
 *  - Real-time GPU vertex displacement & per-pixel central-difference DEM normals from RGBA16Float clip-textures
 *  - WebGPU-safe zero-dispose live quality switching (persistent ClipmapTextureStack + cached grid pipelines)
 */
export class TerrainManager {
  constructor(scene, projection, options = {}) {
    this.scene = scene;
    this.projection = projection;
    this.group = new THREE.Group();
    this.group.name = 'TerrainClipmapGroup';
    this.scene.add(this.group);

    const q = options.quality || {};
    this.gridSize = q.clipmapGridSize || 128;
    this.ringCount = Math.min(MAX_CLIPMAP_RINGS, q.clipmapRings || 9);
    this.baseCellM = q.clipmapBaseCellM || 14;
    // Persistent Layer 2 High-Res Backing Atlas (never recreated on live quality switches -> WebGPU-safe!)
    this.satSize = 4096;
    this.demSize = 1024;
    this.maxAnisotropy = q.maxAnisotropy || 8;
    this.waterEnabled = q.enableWater ?? true;
    this.aerialUniforms = options.aerialUniforms || null;

    this.defaultElevM = 35;
    this.flattenZones = [];

    // Build fast O(1) lookup sets from offline tile_index.json
    this.available = new Map();
    for (const [zStr, list] of Object.entries(tileIndexData)) {
      this.available.set(Number(zStr), new Set(list));
    }

    // Reusable 256x256 offscreen canvas for single-point offline elevation sampling
    this._offscreenCanvas = document.createElement('canvas');
    this._offscreenCanvas.width = 256;
    this._offscreenCanvas.height = 256;
    this._offscreenCtx = this._offscreenCanvas.getContext('2d', { willReadFrequently: true });

    // Layer 3 Procedural Micro-Surface Textures (earth/forest/rock/snow height + packed Sobel normals + water waves)
    const microPack = createTerrainMicroSurfaceTextures(256);
    this.microDetailTex = microPack.detailTex;
    this.microNormalTex = microPack.normalTex;

    const texLoader = new THREE.TextureLoader();
    this.waterNormalTex = texLoader.load('./environment/textures/water_normal.png');
    this.waterNormalTex.wrapS = THREE.RepeatWrapping;
    this.waterNormalTex.wrapT = THREE.RepeatWrapping;
    this.waterNormalTex.colorSpace = THREE.NoColorSpace;
    this.waterNormalTex.anisotropy = 8;

    // Layer 4: Live VolumetricClouds texture & uniforms for 1:1 synchronized ground cloud shadows
    const vc = options.volumetricClouds || null;
    this.cloudNoiseTex = vc?.noiseTex || this.microDetailTex;
    this.cloudUniforms = vc?.uniforms || {
      uWindOffset: uniform(new THREE.Vector2(0, 0)),
      uOriginUvMacro: uniform(new THREE.Vector2(0, 0)),
      uOriginUvMid: uniform(new THREE.Vector2(0, 0)),
      uCloudBottom: uniform(1850),
      uCloudTop: uniform(3550),
      uCoverage: uniform(0.43),
      uDensityScale: uniform(1.1),
    };
    this._weatherCloudShadowBase = 0.58;
    this._cloudShadowsQualityEnabled = q.enableCloudShadows !== false;
    this._nightLightsBase = 0.0;
    this._nightLightsQualityScale = q.nightLightsScale ?? 1.0;

    // Layer 5: Persistent NASA GIBS VIIRS Black Marble Nighttime City Lights Stack (520 km, 1 texture slot)
    this.nightLightsStack = new NightLightsStack(this.projection, {
      spanM: 520000,
      texSize: 1024,
      onlineStreaming: options.onlineStreaming ?? true,
    });

    // Persistent 3-tier GPU Clipmap Texture Stack:
    // Tier 0 = 4K Sat + 1024 DEM (razor-sharp 22 km near zone),
    // Tier 1 (96 km) & Tier 2 (520 km) = 2K Sat + 512 DEM (cuts GPU upload bandwidth by 75% for silky 60 FPS!)
    this.clipmapStack = new ClipmapTextureStack(this.projection, this.available, {
      maxAnisotropy: this.maxAnisotropy,
      waterEnabled: this.waterEnabled,
      defaultElevM: this.defaultElevM,
      nearSatSize: this.satSize,
      midSatSize: 2048,
      farSatSize: 2048,
      nearDemSize: this.demSize,
      midDemSize: 512,
      farDemSize: 512,
      onlineStreaming: options.onlineStreaming ?? true,
    });
    // City-building tile hooks left null unless explicitly subscribed (avoids per-tile CPU scans & grid copies)
    this.clipmapStack.onCityTileReady = null;
    this.clipmapStack.onCityTileVisibility = null;

    const t0 = this.clipmapStack.tiers[0];
    const t1 = this.clipmapStack.tiers[1];
    const t2 = this.clipmapStack.tiers[2];

    // Shared TSL uniforms across all clipmap rings & cached grid pipelines
    this.sharedUniforms = {
      uBaseElevM: uniform(this.defaultElevM),
      uDetailScale: uniform(q.terrainDetailScale ?? 1.0),
      uMicroSurfaceScale: uniform(q.terrainMicroSurfaceScale ?? 1.0),
      uSharpenStrength: uniform(q.terrainSharpenStrength ?? 0.9),
      uTime: uniform(0.0),
      uSunDir: uniform(new THREE.Vector3(0.45, 0.72, 0.52).normalize()),
      uSunColor: uniform(new THREE.Color(0xfff5e0)),
      uSkyColor: uniform(new THREE.Color(0x6ba6e0)),
      uSnowAmount: uniform(0.0),
      uRainWetness: uniform(0.0),
      uTimberlineLow: uniform(2250.0),
      uTimberlineHigh: uniform(3100.0),
      uSnowlineLow: uniform(2300.0),
      uSnowlineHigh: uniform(3350.0),
      uFreezeAltLow: uniform(3600.0),
      uFreezeAltHigh: uniform(4300.0),
      uWaterEnable: uniform(this.waterEnabled ? 1.0 : 0.0),
      uWaveScale: uniform(1.0),
      uOceanDeepColor: uniform(new THREE.Color(0x0b2640)),
      uOceanShallowColor: uniform(new THREE.Color(0x174d68)),
      uNightLightsIntensity: uniform(0.0),
      uInvNightLightsSpan: uniform(1 / this.nightLightsStack.spanM),
      uCloudShadowStrength: uniform(q.enableCloudShadows === false ? 0.0 : 0.58),
      uTerrainShadowScale: uniform(q.terrainShadowScale ?? 1.0),
      uCavityAoScale: uniform(q.terrainCavityAoScale ?? 1.0),
      uInvTierSpans: uniform(new THREE.Vector3(1 / t0.spanM, 1 / t1.spanM, 1 / t2.spanM)),
      uTierDemStepUV: uniform(new THREE.Vector3(1 / t0.demSize, 1 / t1.demSize, 1 / t2.demSize)),
      uTierDemStepM: uniform(
        new THREE.Vector3(t0.spanM / t0.demSize, t1.spanM / t1.demSize, t2.spanM / t2.demSize),
      ),
      uTierSatStepUV: uniform(new THREE.Vector3(1 / t0.satSize, 1 / t1.satSize, 1 / t2.satSize)),
      uHorizonColor: uniform(new THREE.Color(0x5c6858)),
    };

    // Shared TSL continuous multi-tier DEM height sampling helper (bit-for-bit identical across all rings -> zero seams!)
    const demTex0 = t0.demTex;
    const demTex1 = t1.demTex;
    const demTex2 = t2.demTex;
    this._sampleMultiTierHeight = Fn(([uv0, uv1, uv2]) => {
      // Wide radial (circular) tier blending eliminates straight square tier-transition seams across mountains!
      const d0 = length(uv0.sub(0.5));
      const d1 = length(uv1.sub(0.5));
      const d2 = length(uv2.sub(0.5));

      // Smooth radial interior masks (strictly low < high for WGSL smoothstep compliance)
      const w0Box = float(1.0).sub(smoothstep(float(0.32), float(0.485), d0));
      const w1Box = float(1.0).sub(smoothstep(float(0.32), float(0.485), d1));
      const w2Box = float(1.0).sub(smoothstep(float(0.38), float(0.492), d2));

      const s0 = texture(demTex0, tslClamp(uv0, float(0.002), float(0.998)), float(0));
      const s1 = texture(demTex1, tslClamp(uv1, float(0.002), float(0.998)), float(0));
      const s2 = texture(demTex2, tslClamp(uv2, float(0.002), float(0.998)), float(0));

      const w0 = w0Box.mul(smoothstep(float(0.45), float(0.95), s0.a));
      const w1 = w1Box.mul(smoothstep(float(0.45), float(0.95), s1.a));
      const w2 = w2Box.mul(smoothstep(float(0.45), float(0.95), s2.a));

      // Blend coarse -> fine; outside 5-province dataset smoothly settles to 0 (baseElevM)
      const h2 = s2.r.mul(w2);
      const h12 = mix(h2, s1.r, w1);
      const hFinal = mix(h12, s0.r, w0);

      // Blend airport flatten mask (channel B) so fragment shader can suppress micro-grain on tarmac
      const f12 = mix(s2.b.mul(w2), s1.b, w1);
      const fFinal = mix(f12, s0.b, w0);

      return vec4(hFinal, fFinal, w0, w1);
    });

    // Optional hooks for 3D map-driven city building generation (CityBuildingsManager)
    this.onTileLoaded = null;
    this.onTileVisibilityChanged = null;
    this.onReset = null;

    // Last focus & player tracking
    this._lastPlayerX = 0;
    this._lastPlayerZ = 0;
    this._smoothFwdX = 0;
    this._smoothFwdZ = -1;
    this._hasInitializedFocus = false;

    // Distant horizon skirt plane beyond 520 km clipmap boundary
    const skirtGeo = new THREE.PlaneGeometry(1400000, 1400000);
    skirtGeo.rotateX(-Math.PI / 2);
    this.horizonMat = new THREE.MeshLambertMaterial({ color: 0x5c6858 });
    this.horizonMesh = new THREE.Mesh(skirtGeo, this.horizonMat);
    this.horizonMesh.position.y = -32;
    this.horizonMesh.receiveShadow = false;
    this.horizonMesh.frustumCulled = false;
    this.group.add(this.horizonMesh);

    // Cached per-gridSize ring pipelines (zero WebGPU resource disposal when toggling quality presets!)
    this._pipelinesByGrid = new Map();
    this._activePipeline = null;
    this._activateGridPipeline(this.gridSize);
  }

  setAerialUniforms() {
    // Aerial perspective is applied globally via scene.fogNode in EnvironmentManager.
  }

  /** Syncs Layer 3 procedural micro-surface uniforms (sun, sky, snowline/snow, rain wet sheen) with EnvironmentManager. */
  syncAtmosphere(environment) {
    if (!environment || !this.sharedUniforms) return;
    if (environment.sunVec) {
      this.sharedUniforms.uSunDir.value.copy(environment.sunVec).normalize();
    }
    if (environment.sunLight?.color) {
      this.sharedUniforms.uSunColor.value.copy(environment.sunLight.color);
    }
    if (environment.hemiLight?.color) {
      this.sharedUniforms.uSkyColor.value.copy(environment.hemiLight.color);
    }
    const w = environment.weather || 'clear';
    this.sharedUniforms.uSnowAmount.value = w === 'snow' ? 1.0 : 0.0;
    this.sharedUniforms.uRainWetness.value = w === 'rain' ? 1.0 : 0.0;

    // Layer 4: Calibrate moving cloud shadow contrast per weather (dramatic broken cumulus in clear/wind, softer in overcast/storms)
    this._weatherCloudShadowBase =
      w === 'wind' ? 0.62 : w === 'clear' ? 0.58 : w === 'overcast' ? 0.36 : 0.30;
    this.sharedUniforms.uCloudShadowStrength.value = this._cloudShadowsQualityEnabled
      ? this._weatherCloudShadowBase
      : 0.0;

    // Unified Per-Pixel Coastal & Ocean Water palette synced to time-of-day & weather
    const tod = environment.timeOfDay || 'day';
    this.sharedUniforms.uWaveScale.value = w === 'wind' ? 1.45 : w === 'rain' ? 1.25 : 1.0;
    if (tod === 'night') {
      this.sharedUniforms.uOceanDeepColor.value.set('#050d1a');
      this.sharedUniforms.uOceanShallowColor.value.set('#0a1c30');
    } else if (tod === 'dusk') {
      this.sharedUniforms.uOceanDeepColor.value.set('#142034');
      this.sharedUniforms.uOceanShallowColor.value.set('#28415a');
    } else if (tod === 'dawn') {
      this.sharedUniforms.uOceanDeepColor.value.set('#0f2238');
      this.sharedUniforms.uOceanShallowColor.value.set('#1e4460');
    } else {
      this.sharedUniforms.uOceanDeepColor.value.set('#0b2640');
      this.sharedUniforms.uOceanShallowColor.value.set('#174d68');
    }

    // Layer 5: Calibrate NASA GIBS VIIRS Nighttime City Lights intensity per time-of-day & weather
    const todLights = tod === 'night' ? 1.0 : tod === 'dusk' ? 0.44 : tod === 'dawn' ? 0.26 : 0.0;
    const weatherLightsAtten =
      w === 'rain' || w === 'snow' ? 0.76 : w === 'overcast' ? 0.86 : 1.0;
    this._nightLightsBase = todLights * weatherLightsAtten;
    this.sharedUniforms.uNightLightsIntensity.value =
      this._nightLightsBase * this._nightLightsQualityScale;
  }

  /** Advances animated inland water wave normals smoothly. */
  updateTime(dt) {
    if (this.sharedUniforms?.uTime && dt > 0) {
      this.sharedUniforms.uTime.value = (this.sharedUniforms.uTime.value + dt) % 10000;
    }
  }

  _activateGridPipeline(gridSize) {
    const N = Math.max(16, Math.round(gridSize / 4) * 4);
    let pipeline = this._pipelinesByGrid.get(N);

    if (!pipeline) {
      const t0 = this.clipmapStack.tiers[0];
      const t1 = this.clipmapStack.tiers[1];
      const t2 = this.clipmapStack.tiers[2];
      const templateGeos = createClipmapGeometries(N);
      const pipeGroup = new THREE.Group();
      pipeGroup.name = `ClipmapPipeline_${N}`;

      const rings = [];
      for (let L = 0; L < MAX_CLIPMAP_RINGS; L++) {
        const ringU = {
          uRingParams: uniform(new THREE.Vector4(this.baseCellM * Math.pow(2, L), 1000, 0.68, 0.95)),
          uMorphEnable: uniform(L < this.ringCount - 1 ? 1.0 : 0.0),
          uFocusRelXZ: uniform(new THREE.Vector2(0, 0)),
          uRingToTier0: uniform(new THREE.Vector2(0, 0)),
          uRingToTier1: uniform(new THREE.Vector2(0, 0)),
          uRingToTier2: uniform(new THREE.Vector2(0, 0)),
          uRingToNightLights: uniform(new THREE.Vector2(0, 0)),
        };

        const mat = this._createClipmapMaterial(
          ringU,
          this.sharedUniforms,
          this.cloudUniforms,
          this._sampleMultiTierHeight,
          t0.demTex,
          t1.demTex,
          t2.demTex,
          t0.satTex,
          t1.satTex,
          t2.satTex,
          this.microDetailTex,
          this.microNormalTex,
          this.waterNormalTex,
          this.cloudNoiseTex,
          this.nightLightsStack.tex,
        );

        const ringGroup = new THREE.Group();
        ringGroup.name = `ClipmapRing_${N}_${L}`;

        let mainMesh = null;
        const trimMeshes = [];

        if (L === 0) {
          mainMesh = new THREE.Mesh(cloneIndependentGeometry(templateGeos.innerBlock), mat);
          mainMesh.name = `ClipmapInnerBlock_${N}`;
          mainMesh.receiveShadow = true;
          mainMesh.castShadow = false;
          mainMesh.frustumCulled = false;
          ringGroup.add(mainMesh);
        } else {
          mainMesh = new THREE.Mesh(cloneIndependentGeometry(templateGeos.hollowRing), mat);
          mainMesh.name = `ClipmapHollowRing_${N}_${L}`;
          mainMesh.receiveShadow = true;
          mainMesh.castShadow = false;
          mainMesh.frustumCulled = false;
          ringGroup.add(mainMesh);

          for (let ti = 0; ti < 4; ti++) {
            const trimMesh = new THREE.Mesh(cloneIndependentGeometry(templateGeos.trims[ti]), mat);
            trimMesh.name = `ClipmapTrim_${N}_${L}_${ti}`;
            trimMesh.receiveShadow = true;
            trimMesh.castShadow = false;
            trimMesh.frustumCulled = false;
            trimMesh.visible = ti === 0;
            ringGroup.add(trimMesh);
            trimMeshes.push(trimMesh);
          }
        }

        ringGroup.visible = L < this.ringCount;
        pipeGroup.add(ringGroup);
        rings.push({
          level: L,
          group: ringGroup,
          mainMesh,
          trimMeshes,
          material: mat,
          uniforms: ringU,
        });
      }

      // Template geometries were never rendered by WebGPU, safe to drop references
      this.group.add(pipeGroup);
      pipeline = { gridSize: N, group: pipeGroup, rings };
      this._pipelinesByGrid.set(N, pipeline);
    }

    for (const [key, p] of this._pipelinesByGrid.entries()) {
      p.group.visible = key === N;
    }
    this._activePipeline = pipeline;
    for (let L = 0; L < pipeline.rings.length; L++) {
      pipeline.rings[L].group.visible = L < this.ringCount;
    }

    this._publishDebugStats();
  }

  _createClipmapMaterial(
    ringU,
    sharedU,
    cloudU,
    sampleMultiTierHeight,
    demTex0,
    demTex1,
    demTex2,
    satTex0,
    satTex1,
    satTex2,
    detailTex,
    microNormTex,
    waterNormTex,
    cloudNoiseTex,
    nightLightsTex,
  ) {
    const mat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.93,
      metalness: 0.0,
    });

    // Morphed ring-local horizontal offset (evaluated in vertex stage, passed cleanly via varying to fragment)
    const morphedLocalXZ = Fn(() => {
      const gridXZ = positionGeometry.xz;
      const cellSize = ringU.uRingParams.x;
      const halfSpanM = ringU.uRingParams.y;
      const morphStart = ringU.uRingParams.z;
      const morphEnd = ringU.uRingParams.w;

      const rawLocalXZ = gridXZ.mul(cellSize);
      const relToFocus = rawLocalXZ.sub(ringU.uFocusRelXZ);
      const chebDist = max(abs(relToFocus.x), abs(relToFocus.y)).div(halfSpanM);
      const morph = smoothstep(morphStart, morphEnd, chebDist).mul(ringU.uMorphEnable);

      const morphParity = attribute('aMorph', 'vec2');
      const morphedGrid = gridXZ.sub(morphParity.mul(morph));
      return morphedGrid.mul(cellSize);
    })();

    const vLocalXZ = varying(morphedLocalXZ, 'vClipLocalXZ');

    // 1. Vertex Displacement Stage (identical continuous world elevation across all rings -> ZERO cracks!)
    mat.positionNode = Fn(() => {
      const localXZ = morphedLocalXZ;
      const uv0 = localXZ.add(ringU.uRingToTier0).mul(sharedU.uInvTierSpans.x).add(0.5);
      const uv1 = localXZ.add(ringU.uRingToTier1).mul(sharedU.uInvTierSpans.y).add(0.5);
      const uv2 = localXZ.add(ringU.uRingToTier2).mul(sharedU.uInvTierSpans.z).add(0.5);

      const hSample = sampleMultiTierHeight(uv0, uv1, uv2);
      const elevY = hSample.x.add(sharedU.uBaseElevM);
      return vec3(localXZ.x, elevY, localXZ.y);
    })();

    // Helper: per-pixel world-space DEM normal via continuous central differences on the active tier
    const computeClipmapWorldNormal = Fn(() => {
      const localXZ = vLocalXZ;
      const uv0 = localXZ.add(ringU.uRingToTier0).mul(sharedU.uInvTierSpans.x).add(0.5);
      const uv1 = localXZ.add(ringU.uRingToTier1).mul(sharedU.uInvTierSpans.y).add(0.5);
      const uv2 = localXZ.add(ringU.uRingToTier2).mul(sharedU.uInvTierSpans.z).add(0.5);

      const d0 = length(uv0.sub(0.5));
      const d1 = length(uv1.sub(0.5));
      const d2 = length(uv2.sub(0.5));

      const w0Box = float(1.0).sub(smoothstep(float(0.32), float(0.48), d0));
      const w1Box = float(1.0).sub(smoothstep(float(0.32), float(0.48), d1));
      const w2Box = float(1.0).sub(smoothstep(float(0.38), float(0.49), d2));

      // Tier 0 gradient
      const du0 = sharedU.uTierDemStepUV.x;
      const inv2Dx0 = float(0.5).div(sharedU.uTierDemStepM.x);
      const s0C = texture(demTex0, tslClamp(uv0, float(0.002), float(0.998)), float(0));
      const h0L = texture(demTex0, tslClamp(uv0.sub(vec2(du0, 0.0)), float(0.002), float(0.998)), float(0)).r;
      const h0R = texture(demTex0, tslClamp(uv0.add(vec2(du0, 0.0)), float(0.002), float(0.998)), float(0)).r;
      const h0U = texture(demTex0, tslClamp(uv0.sub(vec2(0.0, du0)), float(0.002), float(0.998)), float(0)).r;
      const h0D = texture(demTex0, tslClamp(uv0.add(vec2(0.0, du0)), float(0.002), float(0.998)), float(0)).r;
      const g0 = vec2(h0R.sub(h0L), h0D.sub(h0U)).mul(inv2Dx0).mul(1.12);
      const w0 = w0Box.mul(smoothstep(float(0.45), float(0.95), s0C.a));

      // Tier 1 gradient
      const du1 = sharedU.uTierDemStepUV.y;
      const inv2Dx1 = float(0.5).div(sharedU.uTierDemStepM.y);
      const s1C = texture(demTex1, tslClamp(uv1, float(0.002), float(0.998)), float(0));
      const h1L = texture(demTex1, tslClamp(uv1.sub(vec2(du1, 0.0)), float(0.002), float(0.998)), float(0)).r;
      const h1R = texture(demTex1, tslClamp(uv1.add(vec2(du1, 0.0)), float(0.002), float(0.998)), float(0)).r;
      const h1U = texture(demTex1, tslClamp(uv1.sub(vec2(0.0, du1)), float(0.002), float(0.998)), float(0)).r;
      const h1D = texture(demTex1, tslClamp(uv1.add(vec2(0.0, du1)), float(0.002), float(0.998)), float(0)).r;
      const g1 = vec2(h1R.sub(h1L), h1D.sub(h1U)).mul(inv2Dx1).mul(1.24);
      const w1 = w1Box.mul(smoothstep(float(0.45), float(0.95), s1C.a));

      // Tier 2 gradient (slight relief boost makes distant mountain ridges sculpt sharply!)
      const du2 = sharedU.uTierDemStepUV.z;
      const inv2Dx2 = float(0.5).div(sharedU.uTierDemStepM.z);
      const s2C = texture(demTex2, tslClamp(uv2, float(0.002), float(0.998)), float(0));
      const h2L = texture(demTex2, tslClamp(uv2.sub(vec2(du2, 0.0)), float(0.002), float(0.998)), float(0)).r;
      const h2R = texture(demTex2, tslClamp(uv2.add(vec2(du2, 0.0)), float(0.002), float(0.998)), float(0)).r;
      const h2U = texture(demTex2, tslClamp(uv2.sub(vec2(0.0, du2)), float(0.002), float(0.998)), float(0)).r;
      const h2D = texture(demTex2, tslClamp(uv2.add(vec2(0.0, du2)), float(0.002), float(0.998)), float(0)).r;
      const g2 = vec2(h2R.sub(h2L), h2D.sub(h2U)).mul(inv2Dx2).mul(1.42);
      const w2 = w2Box.mul(smoothstep(float(0.45), float(0.95), s2C.a));

      const gBase = g2.mul(w2);
      const g12 = mix(gBase, g1, w1);
      const grad = mix(g12, g0, w0);

      // Surface P(x,z) = (x, h, z) => upward normal = normalize(-dh/dx, 1, -dh/dz)
      return normalize(vec3(grad.x.negate(), float(1.0), grad.y.negate()));
    });

    // Layer 3 Helper: Fast surface material mask inference from linear satellite RGB, DEM slope, world altitude & flatten mask
    // Returns vec4(forestMask, rockMask, snowMask, inlandWaterMask)
    const inferSurfaceMasks = (baseLinearRgb, slope, worldY, flatBlend, macroNoise) => {
      // Perceptual gamma-2.0 color for robust chroma ratios across shadows & sunlit valleys
      const sCol = sqrt(max(baseLinearRgb, vec3(0.0001)));
      const sLuma = dot(sCol, vec3(0.299, 0.587, 0.114));
      const notTarmac = float(1.0).sub(tslClamp(flatBlend.mul(1.25), float(0.0), float(1.0)));

      // 1. Forest Canopy Mask: green chroma dominance + darker canopy albedo + below timberline + not sheer cliff
      const greenEx = sCol.g.sub(max(sCol.r, sCol.b));
      const isGreen = smoothstep(float(0.012), float(0.075), greenEx);
      const isDenseCanopy = float(1.0).sub(smoothstep(float(0.32), float(0.58), sLuma));
      const belowTimberline = float(1.0).sub(
        smoothstep(sharedU.uTimberlineLow, sharedU.uTimberlineHigh, worldY),
      );
      const notSheerCliff = float(1.0).sub(smoothstep(float(0.42), float(0.68), slope));
      const forestMask = isGreen.mul(isDenseCanopy).mul(belowTimberline).mul(notSheerCliff).mul(notTarmac);

      // 2. Bare Cliff Rock & High-Alpine Scree Mask: steep slopes (any elevation) + bare high-altitude rock
      const steepRock = smoothstep(float(0.11), float(0.38), slope);
      const alpineScree = smoothstep(
        sharedU.uTimberlineLow.sub(500.0),
        sharedU.uTimberlineHigh.sub(250.0),
        worldY,
      )
        .mul(float(1.0).sub(isGreen))
        .mul(float(0.65));
      const rockMask = tslClamp(max(steepRock, alpineScree), float(0.0), float(1.0)).mul(notTarmac);

      // 3. Snow Mask: latitude-calibrated natural alpine/plateau snowline + global snow weather, cleared off steep cliffs!
      const altWithNoise = worldY.add(macroNoise.sub(0.5).mul(420.0));
      const naturalAlpineSnow = smoothstep(sharedU.uSnowlineLow, sharedU.uSnowlineHigh, altWithNoise).mul(0.88);
      const weatherSnow = sharedU.uSnowAmount.mul(float(0.84).add(macroNoise.mul(0.16)));
      const rawSnow = max(naturalAlpineSnow, weatherSnow);
      // Snow slides cleanly off sheer rock faces (revealing dramatic dark rocky ribs on Alpine/Everest/Gongga peaks!)
      const slopeStick = float(1.0).sub(smoothstep(float(0.24), float(0.54), slope));
      const runwayClear = float(1.0).sub(flatBlend.mul(0.75));
      const snowMask = tslClamp(rawSnow.mul(slopeStick).mul(runwayClear), float(0.0), float(1.0));

      // 4. Unified Per-Pixel Ocean, Coastal Bay & Inland River/Lake/Reservoir Water Detection:
      //    Computes exact water boundaries directly per-pixel on the continuous Clipmap surface,
      //    completely eliminating coastal vertex-snapping water pops & shoreline Z-fighting!
      const isFlat = float(1.0).sub(smoothstep(float(0.008), float(0.042), slope));
      const blueOverRed = smoothstep(float(0.014), float(0.062), sCol.b.sub(sCol.r));
      const blueVsGreen = smoothstep(float(-0.022), float(0.028), sCol.b.sub(sCol.g.mul(0.92)));
      const darkWaterBand = smoothstep(float(0.05), float(0.13), sLuma)
        .mul(float(1.0).sub(smoothstep(float(0.30), float(0.46), sLuma)));
      const unfrozen = float(1.0)
        .sub(smoothstep(sharedU.uFreezeAltLow, sharedU.uFreezeAltHigh, worldY))
        .mul(float(1.0).sub(sharedU.uSnowAmount.mul(0.85)));
      const inlandWaterMask = isFlat
        .mul(blueOverRed)
        .mul(blueVsGreen)
        .mul(darkWaterBand)
        .mul(unfrozen)
        .mul(notTarmac)
        .mul(sharedU.uWaterEnable);

      // Coastal sea & open ocean (Bohai Bay / Yellow Sea / coastal harbors at sea level 0..2.2 m):
      // Strict satellite blue/teal chromaticity check prevents 0m coastal farms, roads & towns from flooding!
      const nearSeaLevel = float(1.0).sub(smoothstep(float(0.18), float(2.2), worldY));
      const seaFlat = float(1.0).sub(smoothstep(float(0.004), float(0.028), slope));
      const seaBlue = smoothstep(float(0.004), float(0.042), sCol.b.sub(sCol.r));
      const seaNotGreenCrop = float(1.0).sub(smoothstep(float(0.024), float(0.082), sCol.g.sub(sCol.b)));
      const seaLumaBand = smoothstep(float(0.04), float(0.11), sLuma)
        .mul(float(1.0).sub(smoothstep(float(0.44), float(0.64), sLuma)));
      const strongOpenOcean = smoothstep(float(0.045), float(0.11), sCol.b.sub(sCol.r))
        .mul(float(1.0).sub(smoothstep(float(0.58), float(0.78), sLuma)));
      const seaColorOk = max(seaBlue.mul(seaNotGreenCrop).mul(seaLumaBand), strongOpenOcean);
      const oceanMask = nearSeaLevel
        .mul(seaFlat)
        .mul(seaColorOk)
        .mul(notTarmac)
        .mul(sharedU.uWaterEnable);

      const combinedWaterMask = max(inlandWaterMask, oceanMask);
      return vec4(forestMask, rockMask, snowMask, combinedWaterMask);
    };

    // Helper: fast 1-tap multi-tier satellite + flatten lookup for normalNode & roughnessNode (lightweight!)
    const sampleQuickSatAndFlat = Fn(() => {
      const localXZ = vLocalXZ;
      const uv0 = localXZ.add(ringU.uRingToTier0).mul(sharedU.uInvTierSpans.x).add(0.5);
      const uv1 = localXZ.add(ringU.uRingToTier1).mul(sharedU.uInvTierSpans.y).add(0.5);
      const uv2 = localXZ.add(ringU.uRingToTier2).mul(sharedU.uInvTierSpans.z).add(0.5);

      const d0 = length(uv0.sub(0.5));
      const d1 = length(uv1.sub(0.5));
      const d2 = length(uv2.sub(0.5));

      const w0Box = float(1.0).sub(smoothstep(float(0.32), float(0.485), d0));
      const w1Box = float(1.0).sub(smoothstep(float(0.32), float(0.485), d1));
      const w2Box = float(1.0).sub(smoothstep(float(0.38), float(0.492), d2));

      const m0 = texture(demTex0, tslClamp(uv0, float(0.002), float(0.998)), float(0));
      const m1 = texture(demTex1, tslClamp(uv1, float(0.002), float(0.998)), float(0));
      const m2 = texture(demTex2, tslClamp(uv2, float(0.002), float(0.998)), float(0));

      const w0 = w0Box.mul(smoothstep(float(0.45), float(0.95), m0.a));
      const w1 = w1Box.mul(smoothstep(float(0.45), float(0.95), m1.a));
      const w2 = w2Box.mul(smoothstep(float(0.45), float(0.95), m2.a));

      const c0 = texture(satTex0, tslClamp(uv0, float(0.001), float(0.999))).rgb;
      const c1 = texture(satTex1, tslClamp(uv1, float(0.001), float(0.999))).rgb;
      const c2 = texture(satTex2, tslClamp(uv2, float(0.001), float(0.999))).rgb;

      const rgb = mix(mix(mix(sharedU.uHorizonColor, c2, w2), c1, w1), c0, w0);
      const flatBlend = mix(mix(m2.b.mul(w2), m1.b, w1), m0.b, w0);
      return vec4(rgb, flatBlend);
    });

    // Helper: 3-octave animated scrolling wave world normal for unified ocean, coastal bays & inland lakes/rivers
    const sampleInlandWaterNormal = (worldXZ, distDamp) => {
      const t = sharedU.uTime;
      const ws = sharedU.uWaveScale;
      const wuv1 = worldXZ.mul(ws.mul(0.0024)).add(vec2(t.mul(0.018), t.mul(0.011)));
      const wuv2 = worldXZ.mul(ws.mul(0.0068)).add(vec2(t.mul(-0.025), t.mul(0.019)));
      const wuv3 = worldXZ.mul(ws.mul(0.0185)).add(vec2(t.mul(0.031), t.mul(-0.026)));
      const wn1 = texture(waterNormTex, wuv1).rgb.mul(2.0).sub(1.0);
      const wn2 = texture(waterNormTex, wuv2).rgb.mul(2.0).sub(1.0);
      const wn3 = texture(waterNormTex, wuv3).rgb.mul(2.0).sub(1.0);
      const slopeW = wn1.xy
        .mul(0.50)
        .add(wn2.xy.mul(0.34))
        .add(wn3.xy.mul(0.16))
        .mul(float(0.18).add(distDamp.mul(0.48)));
      return normalize(vec3(slopeW.x, float(1.0), slopeW.y));
    };

    // 2. Fragment Normal Stage (Layer 1 DEM Normals + Layer 3 Forest Canopy + Stratified Cliff Rock + Animated Water Waves!)
    mat.normalNode = Fn(() => {
      const demN = computeClipmapWorldNormal();
      const slope = float(1.0).sub(tslClamp(demN.y, float(0.0), float(1.0)));
      const camDist = length(positionWorld.sub(cameraPosition));

      const quickSat = sampleQuickSatAndFlat();
      const macroNoise = texture(detailTex, positionWorld.xz.mul(0.00055)).r;
      const masks = inferSurfaceMasks(quickSat.rgb, slope, positionWorld.y, quickSat.a, macroNoise);
      const forestMask = masks.x;
      const rockMask = masks.y;
      const snowMask = masks.z;
      const waterMask = masks.w;

      // Distance attenuation for crisp close/mid/far relief with zero distant moire shimmer
      const canopyFade = float(1.0).sub(smoothstep(float(350.0), float(18000.0), camDist));
      const rockNearFade = float(1.0).sub(smoothstep(float(500.0), float(34000.0), camDist));
      const rockMacroFade = float(1.0).sub(smoothstep(float(2500.0), float(95000.0), camDist));
      const waterFade = float(1.0).sub(smoothstep(float(200.0), float(22000.0), camDist));
      const microScale = sharedU.uMicroSurfaceScale;

      // Forest canopy bump normals (2 world scales to eliminate tiling repetition)
      const cNorm1 = texture(microNormTex, positionWorld.xz.mul(0.015)).rg.mul(2.0).sub(1.0);
      const cNorm2 = texture(microNormTex, positionWorld.xz.mul(0.044)).rg.mul(2.0).sub(1.0);
      const canopySlope = cNorm1.mul(0.62).add(cNorm2.mul(0.38));
      const canopyWeight = forestMask
        .mul(float(1.0).sub(snowMask.mul(0.55)))
        .mul(canopyFade)
        .mul(microScale)
        .mul(0.52);

      // Stratified cliff rock bump normals:
      // Near strata + macro geological crag octave extending to 95 km so distant Alpine ranges never look waxy!
      const strataUv = vec2(positionWorld.x.add(positionWorld.z).mul(0.0068), positionWorld.y.mul(0.022));
      const macroRockUv = vec2(positionWorld.x.sub(positionWorld.z).mul(0.0014), positionWorld.y.mul(0.0052));
      const rNormStrata = texture(microNormTex, strataUv).ba.mul(2.0).sub(1.0);
      const rNormPlan = texture(microNormTex, positionWorld.xz.mul(0.026)).ba.mul(2.0).sub(1.0);
      const rNormMacro = texture(microNormTex, macroRockUv).ba.mul(2.0).sub(1.0);
      const rockNearSlope = rNormStrata.mul(0.68).add(rNormPlan.mul(0.32)).mul(rockNearFade);
      const rockMacroSlope = rNormMacro.mul(0.58).mul(rockMacroFade);
      const rockSlope = rockNearSlope.add(rockMacroSlope);
      const rockWeight = rockMask
        .mul(float(1.0).sub(snowMask.mul(0.65)))
        .mul(microScale)
        .mul(0.68);

      // Combine land micro-normal perturbations onto continuous DEM normal
      const landPerturb = canopySlope.mul(canopyWeight).add(rockSlope.mul(rockWeight));
      const landWorldN = normalize(
        vec3(demN.x.sub(landPerturb.x), demN.y, demN.z.sub(landPerturb.y)),
      );

      // Blend cleanly to animated scrolling wave normal on ocean, bays & inland rivers/lakes
      const waveWorldN = sampleInlandWaterNormal(positionWorld.xz, waterFade);
      const finalWorldN = normalize(mix(landWorldN, waveWorldN, waterMask));

      return transformNormalToView(finalWorldN);
    })();

    // 2b. Fragment Dynamic Roughness Stage (Layer 3: Earth / Cliff Rock / Snow Sheen / Rain Wet Puddles / Mirror Water)
    mat.roughnessNode = Fn(() => {
      const demN = computeClipmapWorldNormal();
      const slope = float(1.0).sub(tslClamp(demN.y, float(0.0), float(1.0)));
      const quickSat = sampleQuickSatAndFlat();
      const detailSample = texture(detailTex, positionWorld.xz.mul(0.0085));
      const macroNoise = texture(detailTex, positionWorld.xz.mul(0.00055)).r;
      const masks = inferSurfaceMasks(quickSat.rgb, slope, positionWorld.y, quickSat.a, macroNoise);
      const forestMask = masks.x;
      const rockMask = masks.y;
      const snowMask = masks.z;
      const waterMask = masks.w;

      // Natural matte base -> slightly crisper bare rock -> crisp sunlit alpine snow
      const baseRough = float(0.93).add(forestMask.mul(0.04));
      const withRock = mix(baseRough, float(0.80), rockMask.mul(0.75));
      const withSnow = mix(withRock, float(0.56), snowMask);

      // Rain wetness: dynamic puddle variation drops roughness to 0.28..0.46 (wet valleys, roads & tarmac!)
      const puddleMask = smoothstep(float(0.35), float(0.72), detailSample.r)
        .mul(float(1.0).sub(smoothstep(float(0.18), float(0.45), slope)));
      const rainRough = mix(float(0.46), float(0.24), max(puddleMask, quickSat.a.mul(0.65)));
      const withRain = mix(withSnow, rainRough, sharedU.uRainWetness.mul(float(1.0).sub(snowMask)));

      // Inland rivers / lakes / reservoirs get mirror-like low roughness for crisp PBR sun & sky reflections!
      const finalRough = mix(withRain, float(0.09), waterMask);
      return tslClamp(finalRough, float(0.07), float(0.98));
    })();

    // Layer 2 Helper: Screen-space derivative-guided 5-tap Contrast-Adaptive Sharpening (CAS)
    // Unconditional taps keep WGSL implicit-derivative sampling 100% uniform-control-flow legal!
    const sampleSatCAS = (satTex, uvRaw, texelStep, sharpAmt) => {
      const uvC = tslClamp(uvRaw, float(0.001), float(0.999));
      const c = texture(satTex, uvC).rgb;

      const dUvX = dFdx(uvC);
      const dUvY = dFdy(uvC);
      const stepX = min(max(length(dUvX), texelStep), texelStep.mul(3.2));
      const stepY = min(max(length(dUvY), texelStep), texelStep.mul(3.2));
      const du = vec2(stepX, float(0.0));
      const dv = vec2(float(0.0), stepY);

      const n = texture(satTex, tslClamp(uvC.sub(dv), float(0.001), float(0.999))).rgb;
      const s = texture(satTex, tslClamp(uvC.add(dv), float(0.001), float(0.999))).rgb;
      const e = texture(satTex, tslClamp(uvC.add(du), float(0.001), float(0.999))).rgb;
      const w = texture(satTex, tslClamp(uvC.sub(du), float(0.001), float(0.999))).rgb;

      const minRGB = min(c, min(min(n, s), min(e, w)));
      const maxRGB = max(c, max(max(n, s), max(e, w)));
      const span = maxRGB.sub(minRGB);
      const maxContrast = max(span.r, max(span.g, span.b));
      // Boost soft low-contrast detail more; attenuate high-contrast edges to prevent white ringing/halos
      const adaptiveW = float(1.0).sub(smoothstep(float(0.16), float(0.58), maxContrast));

      const avgNeighbors = n.add(s).add(e).add(w).mul(0.25);
      const detail = c.sub(avgNeighbors);
      const boosted = c.add(detail.mul(sharpAmt).mul(float(0.52).add(adaptiveW.mul(0.48))));
      return tslClamp(boosted, minRGB.mul(0.92), maxRGB.mul(1.05));
    };

    // 3. Fragment Color Stage (Layer 2 CAS Sharpening + Layer 3 Procedural Forest, Cliff Rock, Snow, Rain & Water!)
    mat.colorNode = Fn(() => {
      const localXZ = vLocalXZ;
      const uv0 = localXZ.add(ringU.uRingToTier0).mul(sharedU.uInvTierSpans.x).add(0.5);
      const uv1 = localXZ.add(ringU.uRingToTier1).mul(sharedU.uInvTierSpans.y).add(0.5);
      const uv2 = localXZ.add(ringU.uRingToTier2).mul(sharedU.uInvTierSpans.z).add(0.5);

      const d0 = length(uv0.sub(0.5));
      const d1 = length(uv1.sub(0.5));
      const d2 = length(uv2.sub(0.5));

      const w0Box = float(1.0).sub(smoothstep(float(0.32), float(0.485), d0));
      const w1Box = float(1.0).sub(smoothstep(float(0.32), float(0.485), d1));
      const w2Box = float(1.0).sub(smoothstep(float(0.38), float(0.492), d2));

      const m0 = texture(demTex0, tslClamp(uv0, float(0.002), float(0.998)), float(0));
      const m1 = texture(demTex1, tslClamp(uv1, float(0.002), float(0.998)), float(0));
      const m2 = texture(demTex2, tslClamp(uv2, float(0.002), float(0.998)), float(0));

      const w0 = w0Box.mul(smoothstep(float(0.45), float(0.95), m0.a));
      const w1 = w1Box.mul(smoothstep(float(0.45), float(0.95), m1.a));
      const w2 = w2Box.mul(smoothstep(float(0.45), float(0.95), m2.a));

      // Distance & grazing-angle attenuation for zero-shimmer 5-tap CAS sharpening
      const worldN = computeClipmapWorldNormal();
      const viewVec = cameraPosition.sub(positionWorld);
      const tdDist = length(viewVec);
      const viewDir = viewVec.div(max(tdDist, float(1.0)));
      const ndotv = abs(dot(worldN, viewDir));
      const grazingFade = smoothstep(float(0.08), float(0.32), ndotv);
      const sharpNearDist = float(1.0).sub(smoothstep(float(12000.0), float(45000.0), tdDist));
      const sharpMidDist = float(1.0).sub(smoothstep(float(42000.0), float(135000.0), tdDist));
      const sharpFarDist = float(1.0).sub(smoothstep(float(90000.0), float(240000.0), tdDist));

      const sharpAmt0 = sharedU.uSharpenStrength.mul(grazingFade).mul(sharpNearDist);
      const sharpAmt1 = sharedU.uSharpenStrength.mul(0.92).mul(grazingFade).mul(sharpMidDist);
      const sharpAmt2 = sharedU.uSharpenStrength.mul(0.72).mul(grazingFade).mul(sharpFarDist);

      const c0 = sampleSatCAS(satTex0, uv0, sharedU.uTierSatStepUV.x, sharpAmt0);
      const c1 = sampleSatCAS(satTex1, uv1, sharedU.uTierSatStepUV.y, sharpAmt1);
      const c2 = sampleSatCAS(satTex2, uv2, sharedU.uTierSatStepUV.z, sharpAmt2);

      // Seamless coarse -> fine satellite blend with smooth horizon edge fade
      const colFar = mix(sharedU.uHorizonColor, c2, w2);
      const colMid = mix(colFar, c1, w1);
      const baseRgb = mix(colMid, c0, w0);

      // Layer 3 Surface Inference Masks
      const terrainSlope = float(1.0).sub(tslClamp(worldN.y, float(0.0), float(1.0)));
      const flat12 = mix(m2.b.mul(w2), m1.b, w1);
      const flatBlend = mix(flat12, m0.b, w0);
      const macroNoise = texture(detailTex, positionWorld.xz.mul(0.00055)).r;
      const masks = inferSurfaceMasks(baseRgb, terrainSlope, positionWorld.y, flatBlend, macroNoise);
      const forestMask = masks.x;
      const rockMask = masks.y;
      const snowMask = masks.z;
      const waterMask = masks.w;

      // Procedural micro-detail taps (earth grain, forest canopy domes, near+macro rock strata out to 95km!)
      const microScale = sharedU.uMicroSurfaceScale;
      const tdNear = float(1.0).sub(smoothstep(float(300.0), float(8500.0), tdDist));
      const rockDistFade = float(1.0).sub(smoothstep(float(800.0), float(42000.0), tdDist));
      const rockMacroDistFade = float(1.0).sub(smoothstep(float(4000.0), float(105000.0), tdDist));
      const canopyDistFade = float(1.0).sub(smoothstep(float(350.0), float(18000.0), tdDist));

      const tdS1 = texture(detailTex, positionWorld.xz.mul(0.0095));
      const tdS2 = texture(detailTex, positionWorld.xz.mul(0.042));
      const strataSample = texture(
        detailTex,
        vec2(positionWorld.x.add(positionWorld.z).mul(0.0068), positionWorld.y.mul(0.022)),
      );
      const strataFine = texture(
        detailTex,
        vec2(positionWorld.x.sub(positionWorld.z).mul(0.019), positionWorld.y.mul(0.055)),
      );
      const strataMacro = texture(
        detailTex,
        vec2(positionWorld.x.sub(positionWorld.z).mul(0.0014), positionWorld.y.mul(0.0052)),
      );

      // A. Baseline earth/meadow organic micro-grain (attenuated on airport tarmac)
      const grain = tdS1.r.mul(0.55).add(tdS2.r.mul(0.45)).sub(0.5);
      const flatAtten = float(1.0).sub(flatBlend.mul(0.65));
      const earthMod = float(1.0).add(grain.mul(0.20).mul(tdNear).mul(sharedU.uDetailScale).mul(flatAtten));
      const rgbEarth = baseRgb.mul(tslClamp(earthMod, float(0.82), float(1.18)));

      // B. Forest Canopy Micro-Shadowing (deepens tree crevices, gives organic leafy depth to pine/woodland slopes!)
      const canopyH = tdS1.g.mul(0.60).add(tdS2.g.mul(0.40));
      const canopyRelief = canopyH.sub(0.46).mul(0.42).mul(forestMask).mul(canopyDistFade).mul(microScale);
      const rgbForest = rgbEarth.mul(tslClamp(float(1.0).add(canopyRelief), float(0.70), float(1.24)));

      // C. Stratified Steep Cliff Rock Albedo Relief (near strata + macro alpine geological crags out to 105 km!)
      const rockStrata = strataSample.b.mul(0.62).add(strataFine.b.mul(0.38));
      const rockBlendNoise = mix(strataMacro.b, rockStrata, rockDistFade);
      const rockTone = mix(vec3(0.11, 0.115, 0.125), vec3(0.31, 0.305, 0.295), rockBlendNoise);
      const rockVis = max(rockDistFade, rockMacroDistFade.mul(0.72));
      const rockDetailMod = float(1.0).add(rockBlendNoise.sub(0.5).mul(0.62).mul(rockMask).mul(rockVis).mul(microScale));
      // On steep walls (>28°), blend subtly toward crisp geological rock strata so mid/far cliffs look carved!
      const steepReplace = smoothstep(float(0.20), float(0.54), terrainSlope)
        .mul(rockMask)
        .mul(rockVis)
        .mul(microScale)
        .mul(0.46);
      const rgbRock = mix(rgbForest.mul(tslClamp(rockDetailMod, float(0.66), float(1.34))), rockTone, steepReplace);

      // D. Alpine Elevation Snowline & Snow Weather (clears off steep rock cliffs, bounded linear albedo -> never blows out!)
      const snowGrain = tdS2.a.sub(0.5).mul(0.08).mul(tdNear);
      const snowAlbedo = vec3(0.74, 0.79, 0.86).add(vec3(snowGrain));
      const rgbSnow = mix(rgbRock, snowAlbedo, snowMask.mul(tslClamp(microScale.mul(0.85).add(0.15), float(0.0), float(1.0))));

      // E. Rain Wet Surface Darkening (physically accurate wet soil/rock/asphalt darkening)
      const wetDarken = float(1.0).sub(sharedU.uRainWetness.mul(0.22).mul(float(1.0).sub(snowMask)));
      const rgbLand = rgbSnow.mul(wetDarken);

      // Layer 4 Helper: Real-time moving volumetric cloud shadows projected 1:1 from VolumetricClouds layer
      const sunL = normalize(sharedU.uSunDir);
      const sunVis = smoothstep(float(-0.02), float(0.12), sunL.y);
      const cloudMidY = mix(cloudU.uCloudBottom, cloudU.uCloudTop, float(0.36));
      const dhCloud = max(cloudMidY.sub(positionWorld.y), float(0.0));
      const sunYClamped = max(sunL.y, float(0.16));
      const projXZ = positionWorld.xz.add(vec2(sunL.x, sunL.z).mul(dhCloud.div(sunYClamped)));

      const cUvMacro = projXZ.mul(0.000018).add(cloudU.uOriginUvMacro).add(cloudU.uWindOffset.mul(0.000018));
      const cUvMid = projXZ.mul(0.000062).add(cloudU.uOriginUvMid).add(cloudU.uWindOffset.mul(0.000032));
      const cMacro = texture(cloudNoiseTex, cUvMacro).r;
      const cMid = texture(cloudNoiseTex, cUvMid).g;
      const cShape = cMacro.mul(0.62).add(cMid.mul(0.38));
      const cCov = tslClamp(cloudU.uCoverage, float(0.05), float(0.96));
      const rawCloudDens = smoothstep(float(1.0).sub(cCov), float(1.0).sub(cCov.mul(0.18)), cShape);
      const belowCloudFade = smoothstep(float(0.0), float(280.0), cloudMidY.sub(positionWorld.y));
      const cloudDistFade = float(1.0).sub(smoothstep(float(65000.0), float(185000.0), tdDist));
      const cloudShadowMask = tslClamp(
        rawCloudDens.mul(tslClamp(cloudU.uDensityScale.mul(0.85), float(0.4), float(1.25))),
        float(0.0),
        float(1.0),
      )
        .mul(belowCloudFade)
        .mul(cloudDistFade)
        .mul(sunVis)
        .mul(sharedU.uCloudShadowStrength);

      // Layer 4: Multi-kilometer directional DEM heightmap self-shadowing (3-tap horizon march along sun ray)
      // Lets Alpine / Yanshan / Everest peaks cast true sweeping mountain shadows across valleys!
      const hHere = mix(mix(m2.r.mul(w2), m1.r, w1), m0.r, w0);
      const sunHorizVec = vec2(sunL.x, sunL.z);
      const sunHorizLen = max(length(sunHorizVec), float(0.001));
      const sunHorizDir = sunHorizVec.div(sunHorizLen);
      const sunRaySlope = max(sunL.y, float(0.03)).div(sunHorizLen).add(0.032);

      const sampleRayOcclusion = (stepDistM) => {
        const offXZ = localXZ.add(sunHorizDir.mul(stepDistM));
        const rUv0 = offXZ.add(ringU.uRingToTier0).mul(sharedU.uInvTierSpans.x).add(0.5);
        const rUv1 = offXZ.add(ringU.uRingToTier1).mul(sharedU.uInvTierSpans.y).add(0.5);
        const rUv2 = offXZ.add(ringU.uRingToTier2).mul(sharedU.uInvTierSpans.z).add(0.5);
        const hOcc = sampleMultiTierHeight(rUv0, rUv1, rUv2).x;
        const rayH = hHere.add(stepDistM.mul(sunRaySlope));
        const excess = max(hOcc.sub(rayH), float(0.0)).div(stepDistM.mul(0.22));
        return smoothstep(float(0.0), float(1.0), excess);
      };

      const occ1 = sampleRayOcclusion(float(280.0));
      const occ2 = sampleRayOcclusion(float(960.0));
      const occ3 = sampleRayOcclusion(float(2650.0));
      const terrainShadowMask = tslClamp(max(occ1, max(occ2, occ3)), float(0.0), float(1.0))
        .mul(sunVis)
        .mul(sharedU.uTerrainShadowScale);

      // Layer 4: Pre-baked Multi-Scale DEM Valley Cavity AO (from Layer 2 Worker demTex.g: 0=gorge, 0.5=flat, 1=ridge)
      const cavFar = mix(float(0.5), m2.g, w2);
      const cavMid = mix(cavFar, m1.g, w1);
      const cavityAo = mix(cavMid, m0.g, w0);
      // Deep valleys darken and shift subtly cool blue; exposed mountain ridges get a gentle warm sunlit crest lift!
      const valleyDepth = float(1.0).sub(smoothstep(float(0.06), float(0.50), cavityAo));
      const ridgeExpose = smoothstep(float(0.52), float(0.92), cavityAo);
      const cavityFactor = float(1.0)
        .sub(valleyDepth.mul(0.38).mul(sharedU.uCavityAoScale))
        .add(ridgeExpose.mul(0.14).mul(sunVis).mul(sharedU.uCavityAoScale));
      const valleyBounceTint = mix(
        vec3(1.0, 1.0, 1.0),
        vec3(0.84, 0.90, 1.05),
        valleyDepth.mul(0.55).mul(sharedU.uCavityAoScale),
      );
      const ridgeWarmTint = mix(
        vec3(1.0, 1.0, 1.0),
        vec3(1.06, 1.02, 0.95),
        ridgeExpose.mul(0.45).mul(sunVis).mul(sharedU.uCavityAoScale),
      );

      // Combine cloud shadow + DEM terrain self-shadow into cool sky-filled shadow modulation
      // (real shadows block warm direct sun while retaining cool atmospheric sky bounce!)
      const combinedShadow = tslClamp(
        max(cloudShadowMask, terrainShadowMask.mul(0.76)).add(
          min(cloudShadowMask, terrainShadowMask).mul(0.22),
        ),
        float(0.0),
        float(0.82),
      );
      const shadowTint = mix(vec3(1.0, 1.0, 1.0), vec3(0.40, 0.48, 0.62), combinedShadow);
      const sunLitMask = float(1.0).sub(combinedShadow);

      // F. Unified Per-Pixel Ocean, Coastal Bay & Inland Water Surface
      //    (marine depth absorption + Schlick Fresnel sky reflection + sun specular glitter, zero shoreline Z-fighting!)
      const waterFade = float(1.0).sub(smoothstep(float(600.0), float(48000.0), tdDist));
      const waveN = sampleInlandWaterNormal(positionWorld.xz, waterFade);
      const noV = max(dot(waveN, viewDir), float(0.0));
      const fresnel = float(0.02).add(float(0.98).mul(pow(float(1.0).sub(noV), float(5.0))));
      const sunElev = tslClamp(sunL.y.mul(1.4).add(0.1), float(0.0), float(1.0));
      const oceanBody = mix(sharedU.uOceanDeepColor, sharedU.uOceanShallowColor, sunElev.mul(0.25))
        .mul(float(0.35).add(sunElev.mul(0.65)));
      const isSeaBlend = float(1.0).sub(smoothstep(float(0.25), float(2.4), positionWorld.y));
      // Blend coastal bathymetry subtly into deep marine color near sea level, while keeping inland river hues natural
      const inlandTint = mix(rgbLand.mul(0.42), sharedU.uOceanDeepColor.mul(0.95), float(0.55));
      const coastalTint = mix(rgbLand.mul(0.45), oceanBody, float(0.76));
      const waterTint = mix(inlandTint, coastalTint, isSeaBlend);
      const waterRefl = mix(
        waterTint,
        sharedU.uSkyColor.mul(0.74),
        tslClamp(fresnel.mul(0.86).add(0.07), float(0.0), float(0.90)),
      );
      // Attenuate sun glitter inside cloud & mountain shadows so shaded water stays physically grounded!
      const halfVec = normalize(sunL.add(viewDir));
      const noH = max(dot(waveN, halfVec), float(0.0));
      const specBroad = pow(noH, float(48.0)).mul(0.26).mul(isSeaBlend);
      const specSharp = pow(noH, float(260.0)).mul(1.65).mul(waterFade);
      const sparkle = specBroad.add(specSharp).mul(sunVis).mul(sunLitMask);
      const waterCol = waterRefl
        .mul(mix(vec3(1.0), shadowTint, float(0.62)))
        .add(sharedU.uSunColor.mul(sparkle));

      const shadedLand = rgbLand
        .mul(cavityFactor)
        .mul(valleyBounceTint)
        .mul(ridgeWarmTint)
        .mul(shadowTint);

      const finalRgb = mix(shadedLand, waterCol, waterMask);
      return vec4(finalRgb, float(1.0));
    })();

    // 4. Layer 5 Fragment Emissive Stage: NASA GIBS VIIRS Black Marble Nighttime City Lights
    //    True dark-velvet night-aviation optics: ~85% of urban blocks stay deep night black (0.005..0.016 linear)
    //    while crisp anti-aliased orthogonal avenues, cross-streets, intersections & sparse jewel-like
    //    sodium-amber / warm-gold / cool-LED pinpoint lamps shine strictly inside real 520 km VIIRS footprints!
    mat.emissiveNode = Fn(() => {
      const localXZ = vLocalXZ;
      const uvNight = localXZ.add(ringU.uRingToNightLights).mul(sharedU.uInvNightLightsSpan).add(0.5);
      const dNight = length(uvNight.sub(0.5));
      const nightEdgeFade = float(1.0).sub(smoothstep(float(0.38), float(0.495), dNight));

      const viirsRaw = texture(nightLightsTex, tslClamp(uvNight, float(0.002), float(0.998))).rgb;
      const viirsLuma = dot(viirsRaw, vec3(0.299, 0.587, 0.114));

      // Clean dark countryside threshold -> punchy VIIRS metropolitan & highway density
      const viirsClean = smoothstep(float(0.022), float(0.96), viirsLuma);
      const viirsBody = pow(viirsClean, float(1.30));
      const viirsCore = pow(smoothstep(float(0.36), float(0.96), viirsLuma), float(1.55));

      // Lightweight surface masks so night lights stay off water, airport runways & steep mountain cliffs
      const demN = computeClipmapWorldNormal();
      const slope = float(1.0).sub(tslClamp(demN.y, float(0.0), float(1.0)));
      const quickSat = sampleQuickSatAndFlat();
      const macroNoise = texture(detailTex, positionWorld.xz.mul(0.00055)).r;
      const masks = inferSurfaceMasks(quickSat.rgb, slope, positionWorld.y, quickSat.a, macroNoise);
      const forestMask = masks.x;
      const waterMask = masks.w;
      const flatBlend = quickSat.a;

      const camDist = length(positionWorld.sub(cameraPosition));
      const nearFade = float(1.0).sub(smoothstep(float(1800.0), float(18000.0), camDist));
      const streetFade = float(1.0).sub(smoothstep(float(3500.0), float(28000.0), camDist));
      const avenueFade = float(1.0).sub(smoothstep(float(25000.0), float(115000.0), camDist));

      // Multi-scale organic district & lamp noise taps (zero extra texture slots!)
      const nMacro = texture(detailTex, positionWorld.xz.mul(0.00055));
      const nDistrict = texture(detailTex, positionWorld.xz.mul(0.0021));
      const nStreet = texture(detailTex, positionWorld.xz.mul(0.0115));
      const nLamp = texture(detailTex, positionWorld.xz.mul(0.046));

      // Gentle warp so arterial roads follow organic topography while retaining authentic city grid structure
      const warpXZ = positionWorld.xz.add(vec2(nMacro.r.sub(0.5), nMacro.g.sub(0.5)).mul(165.0));
      const rotXZ = vec2(
        warpXZ.x.mul(0.866).sub(warpXZ.y.mul(0.5)),
        warpXZ.x.mul(0.5).add(warpXZ.y.mul(0.866)),
      );

      // Analytical crisp street grid helper: returns vec2(lineMask, intersectionMask)
      const evalGrid = (coordXZ, spacingM, halfWidth) => {
        const g = abs(fract(coordXZ.div(spacingM)).sub(0.5));
        const lx = float(1.0).sub(smoothstep(halfWidth.mul(0.28), halfWidth, g.x));
        const lz = float(1.0).sub(smoothstep(halfWidth.mul(0.28), halfWidth, g.y));
        return vec2(max(lx, lz), lx.mul(lz));
      };

      // Distance-widened widths prevent sub-pixel shimmer at 31,000 ft while staying razor-thin on approach
      const aveW = tslClamp(float(0.032).add(camDist.mul(0.0000018)), float(0.032), float(0.11));
      const subW = tslClamp(float(0.042).add(camDist.mul(0.0000032)), float(0.042), float(0.13));

      // 1. Primary urban avenues / ring-road grid (~560 m blocks) + rotated suburban arterial web (~820 m)
      const gAve = evalGrid(warpXZ, float(560.0), aveW);
      const gDiag = evalGrid(rotXZ, float(820.0), aveW.mul(0.9));
      const diagDistrict = smoothstep(float(0.56), float(0.76), nMacro.b);
      const majorLine = mix(gAve.x, max(gAve.x.mul(0.55), gDiag.x), diagDistrict)
        .mul(smoothstep(float(0.22), float(0.62), nDistrict.r.add(viirsCore.mul(0.45))))
        .mul(avenueFade);
      const majorHub = mix(gAve.y, max(gAve.y, gDiag.y), diagDistrict).mul(avenueFade);

      // 2. Secondary urban cross-streets (~140 m blocks, crisp on descent & approach)
      const gSub = evalGrid(warpXZ, float(140.0), subW);
      const blockPresence = smoothstep(float(0.28), float(0.68), nDistrict.g.add(viirsCore.mul(0.35)));
      const minorLine = gSub.x.mul(blockPresence).mul(streetFade);
      const minorHub = gSub.y.mul(blockPresence).mul(streetFade);

      // 3. Discrete twinkling streetlight beads along avenues/streets + sparse illuminated building windows
      const lampBeads = smoothstep(float(0.38), float(0.84), nLamp.a);
      const streetLights = majorLine
        .mul(float(0.55).add(lampBeads.mul(0.65).mul(nearFade)))
        .add(minorLine.mul(float(0.38).add(lampBeads.mul(0.62).mul(nearFade))).mul(0.72));

      const windowSparks = pow(smoothstep(float(0.72), float(0.96), nLamp.a), float(3.4))
        .mul(blockPresence)
        .mul(nearFade);
      const cruiseTwinkle = pow(smoothstep(float(0.64), float(0.95), nStreet.a), float(3.2))
        .mul(float(1.0).sub(smoothstep(float(18000.0), float(95000.0), camDist)));
      const intersections = max(majorHub.mul(1.15), minorHub.mul(0.85));
      const pinpoints = max(max(intersections, windowSparks.mul(1.15)), cruiseTwinkle.mul(0.95));

      // Satellite-guided dark park / farmland clearing on approach (keeps dark green parks genuinely dark!)
      const sColSat = sqrt(max(quickSat.rgb, vec3(0.0001)));
      const sLumaSat = dot(sColSat, vec3(0.299, 0.587, 0.114));
      const urbanPaving = smoothstep(float(0.16), float(0.50), sLumaSat);
      const parkClearing = float(1.0).sub(forestMask.mul(0.88));
      const urbanAffinity = mix(
        parkClearing,
        float(0.18).add(urbanPaving.mul(0.82)).mul(parkClearing),
        nearFade,
      );

      // TRUE DARK-NIGHT RADIANCE BUDGET (with night exposure 0.86 & Bloom threshold 0.94):
      // - Unlit urban block interiors stay velvety dark (0.005..0.018 linear, ZERO beige washout!)
      // - Distant cruise horizon (> 55 km) softly blends into warm VIIRS city-constellation glow (0.05..0.14 linear)
      // - Crisp street filaments glow vivid amber-gold (0.20..0.52 linear)
      // - Sparse intersections & pinpoint lamps sparkle brightly (0.60..1.12 linear -> delicate bloom stars!)
      const farHorizonGlow = smoothstep(float(40000.0), float(120000.0), camDist).mul(0.095);
      const darkBlockFloor = float(0.005).add(viirsCore.mul(0.011)).add(farHorizonGlow);
      const filamentEnergy = streetLights.mul(float(0.28).add(viirsCore.mul(0.24)));
      const starEnergy = pinpoints.mul(float(0.55).add(viirsCore.mul(0.45)));
      const rawEnergy = viirsBody.mul(darkBlockFloor.add(filamentEnergy).add(starEnergy)).mul(urbanAffinity);

      // Rich saturated aviation night spectrum (deep sodium orange -> warm arterial gold -> crisp white-gold & cool LED dots)
      const deepSodium = vec3(1.0, 0.34, 0.05);
      const warmAmber = vec3(1.0, 0.56, 0.14);
      const brightGold = vec3(1.0, 0.82, 0.48);
      const coolLed = vec3(0.78, 0.90, 1.0);

      const filamentTint = mix(deepSodium, warmAmber, smoothstep(float(0.05), float(0.55), streetLights.add(viirsCore.mul(0.4))));
      const starTint = mix(filamentTint, brightGold, tslClamp(pinpoints.mul(0.75).add(viirsCore.mul(0.25)), float(0.0), float(1.0)));
      const ledDistrict = smoothstep(float(0.68), float(0.88), nDistrict.b).mul(0.48).mul(pinpoints);
      const lightColor = mix(starTint, coolLed, ledDistrict);

      // Strict physical clearing: dark runways (let 3D runway edge/PAPI lights pop!), black oceans/lakes & dark cliff faces
      const runwayClear = float(1.0).sub(smoothstep(float(0.10), float(0.78), flatBlend).mul(0.96));
      const waterClear = float(1.0).sub(smoothstep(float(0.04), float(0.42), waterMask).mul(0.99));
      const cliffClear = float(1.0).sub(smoothstep(float(0.18), float(0.46), slope));
      const farAtten = float(1.0).sub(smoothstep(float(85000.0), float(240000.0), camDist).mul(0.50));

      const emissiveOut = lightColor
        .mul(rawEnergy)
        .mul(sharedU.uNightLightsIntensity)
        .mul(nightEdgeFade)
        .mul(runwayClear)
        .mul(waterClear)
        .mul(cliffClear)
        .mul(farAtten);

      return min(emissiveOut, vec3(1.18));
    })();

    return mat;
  }

  _publishDebugStats() {
    const N = this.gridSize;
    const innerTris = N * N * 2;
    const hollowTris = (N * N - (N / 2 + 1) * (N / 2 + 1)) * 2;
    const trimTris = (N + 1) * 2;
    const totalTris = innerTris + Math.max(0, this.ringCount - 1) * (hollowTris + trimTris);
    const maxRadiusKm = ((N / 2) * this.baseCellM * Math.pow(2, this.ringCount - 1)) / 1000;

    const stackStats = this.clipmapStack ? this.clipmapStack.getStats() : {};
    const nightStats = this.nightLightsStack ? this.nightLightsStack.getStats() : {};
    const stats = {
      mode: 'WebGPU-GPU-Clipmap-L5',
      ringCount: this.ringCount,
      gridSize: this.gridSize,
      baseCellM: this.baseCellM,
      maxRadiusKm: Math.round(maxRadiusKm * 10) / 10,
      totalTriangles: totalTris,
      drawCalls: 1 + Math.max(0, this.ringCount - 1) * 2,
      satSize: this.satSize,
      demSize: this.demSize,
      sharpenStrength: this.sharedUniforms?.uSharpenStrength?.value ?? 0,
      microSurfaceScale: this.sharedUniforms?.uMicroSurfaceScale?.value ?? 0,
      cloudShadowStrength: this.sharedUniforms?.uCloudShadowStrength?.value ?? 0,
      terrainShadowScale: this.sharedUniforms?.uTerrainShadowScale?.value ?? 0,
      nightLightsIntensity: this.sharedUniforms?.uNightLightsIntensity?.value ?? 0,
      ...stackStats,
      ...nightStats,
    };
    if (typeof window !== 'undefined') {
      window.__CLIPMAP_STATS__ = stats;
    }
    return stats;
  }

  getDebugStats() {
    return this._publishDebugStats();
  }

  applyQuality(qualityPreset, renderer = null) {
    if (!qualityPreset) return;
    const capAniso = renderer?.getMaxAnisotropy ? renderer.getMaxAnisotropy() : 16;
    const nextAniso = Math.min(qualityPreset.maxAnisotropy || 8, capAniso);
    const nextGrid = qualityPreset.clipmapGridSize || 128;
    const nextRings = Math.min(MAX_CLIPMAP_RINGS, qualityPreset.clipmapRings || 9);
    const nextBaseCell = qualityPreset.clipmapBaseCellM || 14;
    const nextWater = Boolean(qualityPreset.enableWater);

    this.sharedUniforms.uDetailScale.value = qualityPreset.terrainDetailScale ?? 1.0;
    this.sharedUniforms.uMicroSurfaceScale.value = qualityPreset.terrainMicroSurfaceScale ?? 1.0;
    this.sharedUniforms.uSharpenStrength.value = qualityPreset.terrainSharpenStrength ?? 0.9;
    this.sharedUniforms.uWaterEnable.value = nextWater ? 1.0 : 0.0;
    this._cloudShadowsQualityEnabled = qualityPreset.enableCloudShadows !== false;
    this.sharedUniforms.uCloudShadowStrength.value = this._cloudShadowsQualityEnabled
      ? this._weatherCloudShadowBase
      : 0.0;
    this.sharedUniforms.uTerrainShadowScale.value = qualityPreset.terrainShadowScale ?? 1.0;
    this.sharedUniforms.uCavityAoScale.value = qualityPreset.terrainCavityAoScale ?? 1.0;
    this._nightLightsQualityScale = qualityPreset.nightLightsScale ?? 1.0;
    this.sharedUniforms.uNightLightsIntensity.value =
      this._nightLightsBase * this._nightLightsQualityScale;
    this.maxAnisotropy = nextAniso;
    this.gridSize = nextGrid;
    this.ringCount = nextRings;
    this.baseCellM = nextBaseCell;
    this.waterEnabled = nextWater;

    this.clipmapStack.setAnisotropy(nextAniso);
    this.clipmapStack.setWaterEnabled(nextWater);

    // Zero-dispose pipeline switch: keeps persistent GPU textures intact and toggles cached ring grids!
    this._activateGridPipeline(nextGrid);
    if (this._hasInitializedFocus) {
      this.update(
        this._lastPlayerX,
        this._lastPlayerZ,
        false,
        this._smoothFwdX,
        this._smoothFwdZ,
        this._lastAltAglM || 0,
      );
    }
  }

  hasTile(z, x, y) {
    const set = this.available.get(z);
    return set ? set.has(`${x}/${y}`) : false;
  }

  isFinestAvailable(z, x, y) {
    return this.clipmapStack ? this.clipmapStack.isFinestAvailable(z, x, y) : true;
  }

  /** Reset terrain clipmap when switching airports / changing local projection origin. */
  resetForAirport(airport, runwaysLocal, baseElevM, facilityZones = []) {
    this.defaultElevM = baseElevM;
    this.sharedUniforms.uBaseElevM.value = baseElevM;
    this.horizonMesh.position.y = baseElevM > 1400 ? baseElevM - 950 : Math.min(-32, baseElevM - 135);

    // Calibrate Layer 3 biome snowline, timberline & highland lake freeze altitude by latitude:
    //  - Temperate Alps (~44..48°N): timberline 2250..3100m, snowline 2300..3350m, freeze 3600..4300m
    //  - Subtropical Sichuan / Yunnan / Tibet / Himalayas (~21..34°N):
    //    timberline 3850..4450m, snowline 4750..5550m, freeze 4850..5400m
    //    (keeps Lhasa/Nyingchi/Lijiang/Shangri-La valleys & Yamdrok/Erhai/Dianchi lakes realistic,
    //     while Gongga 7556m, Yulong 5596m, Meili 6740m, Namcha Barwa 7782m & Everest 8848m shine with snow!)
    const absLat = Math.abs(airport?.lat ?? 40.0);
    const subtropical = clamp((44.0 - absLat) / 10.0, 0.0, 1.0);
    this.sharedUniforms.uTimberlineLow.value = 2250.0 + subtropical * 1600.0;
    this.sharedUniforms.uTimberlineHigh.value = 3100.0 + subtropical * 1350.0;
    this.sharedUniforms.uSnowlineLow.value = 2300.0 + subtropical * 2450.0;
    this.sharedUniforms.uSnowlineHigh.value = 3350.0 + subtropical * 2200.0;
    this.sharedUniforms.uFreezeAltLow.value = 3600.0 + subtropical * 1250.0;
    this.sharedUniforms.uFreezeAltHigh.value = 4300.0 + subtropical * 1100.0;

    this.flattenZones = runwaysLocal.map((r) => {
      const hRad = (r.headingDeg * Math.PI) / 180;
      return {
        cx: r.centerX,
        cz: r.centerZ,
        halfL: r.lengthM / 2 + 320,
        halfW: Math.max(r.widthM / 2 + 260, 320),
        dirX: Math.sin(hRad),
        dirZ: -Math.cos(hRad),
        rightX: Math.cos(hRad),
        rightZ: Math.sin(hRad),
        elevM: baseElevM,
      };
    });
    for (const fz of facilityZones) {
      this.flattenZones.push({
        ...fz,
        elevM: baseElevM,
      });
    }

    this._hasInitializedFocus = false;
    if (this.clipmapStack) {
      this.clipmapStack.resetForAirport(baseElevM, this.flattenZones);
    }
    if (this.nightLightsStack) {
      this.nightLightsStack.resetForAirport();
    }
    if (this.onReset) this.onReset();
  }

  /** Fast O(1) elevation lookup from the finest loaded Clipmap DEM tier + airport flattening. */
  getElevationAt(x, z) {
    if (!this.clipmapStack) return this.defaultElevM;
    return this.clipmapStack.getElevationAt(x, z);
  }

  /** Preload elevation at airport center so airports without elevation_ft sit accurately on ground. */
  async sampleOfflineElevationAtLatLon(lat, lon) {
    for (let z = 14; z >= 8; z--) {
      const t = latLonToTile(lat, lon, z);
      if (!this.hasTile(z, t.x, t.y)) continue;
      try {
        const img = await this._loadImage(`./terrain/elevation/${z}/${t.x}/${t.y}.png`);
        this._offscreenCtx.clearRect(0, 0, 256, 256);
        this._offscreenCtx.drawImage(img, 0, 0, 256, 256);
        const px = clamp(Math.floor((t.fx - t.x) * 255), 0, 255);
        const py = clamp(Math.floor((t.fy - t.y) * 255), 0, 255);
        const d = this._offscreenCtx.getImageData(px, py, 1, 1).data;
        const elev = d[0] * 256 + d[1] + d[2] / 256 - 32768;
        if (Number.isFinite(elev) && elev > -100 && elev < 9000) return elev;
      } catch (_) {
        // fallback to lower zoom
      }
    }
    return null;
  }

  /**
   * Per-frame GPU Clipmap update:
   *  - Applies smooth forward focus bias (~480 m ahead of camera/aircraft) so highest triangle
   *    density always sits in the pilot's forward view
   *  - Snaps every ring origin & selects exact L-shaped trim strips (zero cracks / zero swimming)
   *  - Computes float64 relative offsets from each ring to focus & all 3 Clip-Texture Tiers
   *  - Streams/flushes offline DEM & satellite tiles into the 3 nested GPU Clip-Texture Tiers
   */
  update(playerX, playerZ, force = false, forwardX = null, forwardZ = null, altAglM = 0) {
    this._lastPlayerX = playerX;
    this._lastPlayerZ = playerZ;
    this._lastAltAglM = altAglM || 0;
    this._hasInitializedFocus = true;

    // Smooth forward view-bias direction (prevents clipmap ring thrashing when orbiting camera quickly)
    if (typeof forwardX === 'number' && typeof forwardZ === 'number') {
      const flen = Math.hypot(forwardX, forwardZ);
      if (flen > 0.05) {
        const nx = forwardX / flen;
        const nz = forwardZ / flen;
        if (force) {
          this._smoothFwdX = nx;
          this._smoothFwdZ = nz;
        } else {
          this._smoothFwdX += (nx - this._smoothFwdX) * 0.08;
          this._smoothFwdZ += (nz - this._smoothFwdZ) * 0.08;
          const slen = Math.hypot(this._smoothFwdX, this._smoothFwdZ);
          if (slen > 0.001) {
            this._smoothFwdX /= slen;
            this._smoothFwdZ /= slen;
          }
        }
      }
    }

    // Forward bias (~45% of Ring 0 half-extent, ~380..480 m ahead of player)
    const forwardBiasM = Math.min(520, this.baseCellM * (this.gridSize / 2) * 0.45);
    const focusX = playerX + this._smoothFwdX * forwardBiasM;
    const focusZ = playerZ + this._smoothFwdZ * forwardBiasM;

    // Keep far horizon skirt centered around player
    this.horizonMesh.position.x = playerX;
    this.horizonMesh.position.z = playerZ;

    // 1. Update backing 3-tier GPU Clip-Texture Stack (with altitude-aware forward horizon projection!)
    this.clipmapStack.update(
      focusX,
      focusZ,
      playerX,
      playerZ,
      force,
      this._smoothFwdX,
      this._smoothFwdZ,
      this._lastAltAglM || 0,
    );
    if (this.nightLightsStack) {
      this.nightLightsStack.update(playerX, playerZ, force);
    }
    const tier0 = this.clipmapStack.tiers[0];
    const tier1 = this.clipmapStack.tiers[1];
    const tier2 = this.clipmapStack.tiers[2];

    // 2. Compute exact snapped ring states & update active pipeline's per-ring GPU uniforms (float64 relative offsets!)
    const activeRings = this._activePipeline?.rings;
    if (!activeRings) return;

    const ringStates = computeClipmapRingStates(
      focusX,
      focusZ,
      this.ringCount,
      this.baseCellM,
      this.gridSize,
    );

    for (let L = 0; L < activeRings.length; L++) {
      const ring = activeRings[L];
      const active = L < this.ringCount;
      ring.group.visible = active;
      if (!active) continue;

      const st = ringStates[L];

      // Position ring at its snapped world origin so Three.js computes modelViewMatrix in float64!
      ring.group.position.set(st.originX, 0, st.originZ);

      // Update per-ring uniforms
      ring.uniforms.uRingParams.value.set(st.cellSize, st.halfSpanM, st.morphStart, st.morphEnd);
      ring.uniforms.uMorphEnable.value = st.morphEnable;
      ring.uniforms.uFocusRelXZ.value.set(focusX - st.originX, focusZ - st.originZ);

      // Exact CPU float64 offsets from this ring's origin to each Clip-Texture Tier's uploaded GPU center
      const t0x = tier0.gpuCenterX < 1e8 ? tier0.gpuCenterX : tier0.centerX;
      const t0z = tier0.gpuCenterZ < 1e8 ? tier0.gpuCenterZ : tier0.centerZ;
      const t1x = tier1.gpuCenterX < 1e8 ? tier1.gpuCenterX : tier1.centerX;
      const t1z = tier1.gpuCenterZ < 1e8 ? tier1.gpuCenterZ : tier1.centerZ;
      const t2x = tier2.gpuCenterX < 1e8 ? tier2.gpuCenterX : tier2.centerX;
      const t2z = tier2.gpuCenterZ < 1e8 ? tier2.gpuCenterZ : tier2.centerZ;
      ring.uniforms.uRingToTier0.value.set(st.originX - t0x, st.originZ - t0z);
      ring.uniforms.uRingToTier1.value.set(st.originX - t1x, st.originZ - t1z);
      ring.uniforms.uRingToTier2.value.set(st.originX - t2x, st.originZ - t2z);
      if (this.nightLightsStack) {
        const nlx =
          this.nightLightsStack.gpuCenterX < 1e8
            ? this.nightLightsStack.gpuCenterX
            : this.nightLightsStack.centerX;
        const nlz =
          this.nightLightsStack.gpuCenterZ < 1e8
            ? this.nightLightsStack.gpuCenterZ
            : this.nightLightsStack.centerZ;
        ring.uniforms.uRingToNightLights.value.set(st.originX - nlx, st.originZ - nlz);
      }

      // Switch exact 1-cell L-shaped trim strip for outer rings L >= 1
      if (L >= 1) {
        for (let ti = 0; ti < 4; ti++) {
          ring.trimMeshes[ti].visible = ti === st.trimIndex;
        }
      }
    }

    // Periodically refresh live Layer 2 streaming stats (every ~60 frames)
    this._statsTick = ((this._statsTick || 0) + 1) % 60;
    if (force || this._statsTick === 0) {
      this._publishDebugStats();
    }
  }

  _loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    });
  }
}
