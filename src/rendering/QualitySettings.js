/**
 * Centralized Graphics Quality Presets for Three.js WebGPU (with WebGL2 fallback) Visual Pipeline.
 * Persists user preference in localStorage and drives:
 *  - TSL Post-processing HDR Bloom, Sun Glare, Color Grading & MSAA samples
 *  - Volumetric Raymarched Clouds vs Sprite fallback
 *  - Dual-Range Cascaded Shadow Maps
 *  - Terrain LOD vertex resolution, normal maps & micro-detail
 *  - Dynamic water shader, PBR runway resolution & aircraft landing lights
 */

const STORAGE_KEY = 'flightSim_qualityPreset_v1';

export const QUALITY_PRESETS = {
  low: {
    id: 'low',
    label: '流畅',
    description: '兼容模式：WebGPU 直通渲染 + 精灵云 + 单级阴影 + 9环 64×64 Clipmap（核显流畅优先）',
    pixelRatioCap: 1.0,
    terrainSegments: 32,
    clipmapGridSize: 64,
    clipmapRings: 9,
    clipmapBaseCellM: 24,
    clipmapSatSize: 2048,
    clipmapDemSize: 512,
    terrainDetailScale: 0.0,
    terrainMicroSurfaceScale: 0.0,
    terrainSharpenStrength: 0.0,
    enableCloudShadows: false,
    terrainShadowScale: 0.0,
    terrainCavityAoScale: 0.45,
    nightLightsScale: 0.72,
    maxAnisotropy: 4,
    enableBloom: false,
    bloomScale: 0,
    msaaSamples: 0,
    enableCsm: false,
    csmCascades: 1,
    csmMapSize: 1024,
    csmMaxFar: 450,
    cloudMode: 'sprites',
    cloudSteps: 0,
    enableWater: false,
    runwayHighRes: false,
    enableLandingSpots: false,
  },
  medium: {
    id: 'medium',
    label: '均衡',
    description: '均衡模式：轻量体积云 + 2 级联阴影 + HDR 泛光 + 9环 96×96 Clipmap',
    pixelRatioCap: 1.25,
    terrainSegments: 48,
    clipmapGridSize: 96,
    clipmapRings: 10,
    clipmapBaseCellM: 18,
    clipmapSatSize: 2048,
    clipmapDemSize: 1024,
    terrainDetailScale: 0.75,
    terrainMicroSurfaceScale: 0.75,
    terrainSharpenStrength: 0.55,
    enableCloudShadows: true,
    terrainShadowScale: 0.65,
    terrainCavityAoScale: 0.85,
    nightLightsScale: 0.90,
    maxAnisotropy: 8,
    enableBloom: true,
    bloomScale: 0.85,
    msaaSamples: 2,
    enableCsm: true,
    csmCascades: 2,
    csmMapSize: 1536,
    csmMaxFar: 1800,
    cloudMode: 'volumetric',
    cloudSteps: 20,
    enableWater: true,
    runwayHighRes: false,
    enableLandingSpots: true,
  },
  high: {
    id: 'high',
    label: '高清',
    description: '推荐默认：WebGPU HDR + 体积云与流动云影 + 山谷AO自阴影 + VIIRS夜景灯海 + 4K Clipmap',
    pixelRatioCap: 1.5,
    terrainSegments: 64,
    clipmapGridSize: 128,
    clipmapRings: 10,
    clipmapBaseCellM: 14,
    clipmapSatSize: 4096,
    clipmapDemSize: 1024,
    terrainDetailScale: 1.0,
    terrainMicroSurfaceScale: 1.0,
    terrainSharpenStrength: 0.90,
    enableCloudShadows: true,
    terrainShadowScale: 1.0,
    terrainCavityAoScale: 1.0,
    nightLightsScale: 1.0,
    maxAnisotropy: 8,
    enableBloom: true,
    bloomScale: 1.0,
    msaaSamples: 4,
    enableCsm: true,
    csmCascades: 3,
    csmMapSize: 2048,
    csmMaxFar: 3200,
    cloudMode: 'volumetric',
    cloudSteps: 32,
    enableWater: true,
    runwayHighRes: true,
    enableLandingSpots: true,
  },
  ultra: {
    id: 'ultra',
    label: '极致',
    description: '旗舰画质：高精度体积云影 + 11环 520km Clipmap + 4K微地表 + 山谷AO + NASA VIIRS夜景灯海',
    pixelRatioCap: 2.0,
    terrainSegments: 64,
    clipmapGridSize: 128,
    clipmapRings: 11,
    clipmapBaseCellM: 11.5,
    clipmapSatSize: 4096,
    clipmapDemSize: 1024,
    terrainDetailScale: 1.0,
    terrainMicroSurfaceScale: 1.15,
    terrainSharpenStrength: 1.05,
    enableCloudShadows: true,
    terrainShadowScale: 1.15,
    terrainCavityAoScale: 1.15,
    nightLightsScale: 1.10,
    maxAnisotropy: 16,
    enableBloom: true,
    bloomScale: 1.12,
    msaaSamples: 4,
    enableCsm: true,
    csmCascades: 3,
    csmMapSize: 2048,
    csmMaxFar: 4600,
    cloudMode: 'volumetric',
    cloudSteps: 44,
    enableWater: true,
    runwayHighRes: true,
    enableLandingSpots: true,
  },
};

export const QUALITY_ORDER = ['low', 'medium', 'high', 'ultra'];

export function getQualityPreset(id) {
  return QUALITY_PRESETS[id] || QUALITY_PRESETS.high;
}

export function loadSavedQualityId() {
  try {
    const saved = window.localStorage?.getItem(STORAGE_KEY);
    if (saved && QUALITY_PRESETS[saved]) return saved;
  } catch (_) {}
  return 'high';
}

export function saveQualityId(id) {
  if (!QUALITY_PRESETS[id]) return;
  try {
    window.localStorage?.setItem(STORAGE_KEY, id);
  } catch (_) {}
}
