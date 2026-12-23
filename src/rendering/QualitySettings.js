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
    description: '兼容模式：WebGPU 直通渲染 + 精灵云 + 单级阴影 + 32×32 地形（核显流畅优先）',
    pixelRatioCap: 1.0,
    terrainSegments: 32,
    terrainDetailScale: 0.0,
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
    description: '均衡模式：轻量体积云 + 2 级联阴影 + HDR 泛光 + 动态水面',
    pixelRatioCap: 1.25,
    terrainSegments: 48,
    terrainDetailScale: 0.75,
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
    description: '推荐默认：WebGPU HDR 后处理 + Raymarching 体积云 + 3 级联阴影 + 64×64 法线地形',
    pixelRatioCap: 1.5,
    terrainSegments: 64,
    terrainDetailScale: 1.0,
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
    description: '旗舰画质：高精度体积云 + 超远 3 级联阴影 + 16x 各向异性 + 原生高分屏',
    pixelRatioCap: 2.0,
    terrainSegments: 64,
    terrainDetailScale: 1.0,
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
