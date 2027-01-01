import * as THREE from 'three/webgpu';
import {
  attribute,
  texture,
  uv,
  vec2,
  vec4,
  abs,
  max,
  smoothstep,
  mix,
  select,
  bumpMap,
  materialReference,
  positionGeometry,
  normalGeometry,
  varying,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { DEG2RAD, clamp } from './geo.js';

// Beijing–Hebei real urban centers & height envelopes (lat, lon, radiusKm, maxHeightM, densityBoost, glassShare)
const URBAN_ZONES = [
  // Beijing CBD (Guomao / China Zun / CCTV)
  { lat: 39.912, lon: 116.461, radiusKm: 3.4, maxH: 195, density: 1.35, glass: 0.72 },
  // Beijing Financial Street
  { lat: 39.914, lon: 116.362, radiusKm: 2.4, maxH: 125, density: 1.25, glass: 0.58 },
  // Wangjing CBD (visible shortly after ZBAA takeoff!)
  { lat: 39.996, lon: 116.478, radiusKm: 3.6, maxH: 135, density: 1.25, glass: 0.55 },
  // Zhongguancun / Haidian Tech Core
  { lat: 39.983, lon: 116.316, radiusKm: 4.0, maxH: 115, density: 1.2, glass: 0.5 },
  // Olympic Park / Yayuncun
  { lat: 40.002, lon: 116.395, radiusKm: 3.8, maxH: 105, density: 1.15, glass: 0.42 },
  // Tongzhou Sub-center
  { lat: 39.908, lon: 116.663, radiusKm: 4.5, maxH: 115, density: 1.1, glass: 0.44 },
  // Yizhuang / BDA
  { lat: 39.796, lon: 116.512, radiusKm: 4.2, maxH: 90, density: 1.05, glass: 0.38 },
  // Shunyi / Tianzhu Airport Business Park (right beside ZBAA)
  { lat: 40.068, lon: 116.548, radiusKm: 4.2, maxH: 52, density: 1.0, glass: 0.28 },
  { lat: 40.128, lon: 116.654, radiusKm: 4.5, maxH: 62, density: 0.95, glass: 0.25 },
  // Beijing Greater Urban Ring (within 5th Ring)
  { lat: 39.908, lon: 116.405, radiusKm: 18.5, maxH: 82, density: 1.05, glass: 0.26 },
  // Daxing New City / ZBAD Corridor
  { lat: 39.728, lon: 116.340, radiusKm: 4.5, maxH: 76, density: 0.95, glass: 0.28 },
  { lat: 39.535, lon: 116.345, radiusKm: 5.0, maxH: 48, density: 0.85, glass: 0.22 },
  // Major Hebei & Tianjin Cities
  { lat: 39.126, lon: 117.200, radiusKm: 13.0, maxH: 140, density: 1.15, glass: 0.42 }, // Tianjin
  { lat: 38.043, lon: 114.514, radiusKm: 11.0, maxH: 115, density: 1.1, glass: 0.36 },  // Shijiazhuang
  { lat: 39.630, lon: 118.180, radiusKm: 9.0, maxH: 95, density: 1.0, glass: 0.30 },    // Tangshan
  { lat: 38.874, lon: 115.464, radiusKm: 8.5, maxH: 92, density: 1.0, glass: 0.28 },    // Baoding
  { lat: 39.538, lon: 116.683, radiusKm: 6.5, maxH: 84, density: 0.95, glass: 0.28 },   // Langfang
  { lat: 39.935, lon: 119.600, radiusKm: 7.5, maxH: 85, density: 0.95, glass: 0.28 },   // Qinhuangdao
  { lat: 40.811, lon: 114.886, radiusKm: 6.5, maxH: 78, density: 0.9, glass: 0.24 },    // Zhangjiakou
  { lat: 36.625, lon: 114.539, radiusKm: 8.5, maxH: 90, density: 0.95, glass: 0.28 },   // Handan
  { lat: 40.952, lon: 117.963, radiusKm: 5.5, maxH: 65, density: 0.85, glass: 0.22 },   // Chengde
  // Major Sichuan, Yunnan & Tibet Cities
  { lat: 30.658, lon: 104.066, radiusKm: 16.0, maxH: 155, density: 1.25, glass: 0.52 }, // Chengdu Core (Tianfu Sq / Chunxi)
  { lat: 30.574, lon: 104.068, radiusKm: 6.0, maxH: 175, density: 1.30, glass: 0.64 },  // Chengdu High-Tech / Financial City
  { lat: 30.405, lon: 104.075, radiusKm: 6.5, maxH: 120, density: 1.10, glass: 0.48 },  // Chengdu Tianfu New Area
  { lat: 31.467, lon: 104.742, radiusKm: 7.0, maxH: 85, density: 0.95, glass: 0.30 },   // Mianyang
  { lat: 28.752, lon: 104.643, radiusKm: 6.5, maxH: 82, density: 0.95, glass: 0.28 },   // Yibin
  { lat: 28.872, lon: 105.442, radiusKm: 6.5, maxH: 82, density: 0.95, glass: 0.28 },   // Luzhou
  { lat: 30.838, lon: 106.111, radiusKm: 6.5, maxH: 80, density: 0.92, glass: 0.26 },   // Nanchong
  { lat: 27.895, lon: 102.264, radiusKm: 5.5, maxH: 72, density: 0.88, glass: 0.25 },   // Xichang
  { lat: 25.039, lon: 102.718, radiusKm: 13.5, maxH: 145, density: 1.18, glass: 0.45 }, // Kunming Core
  { lat: 24.880, lon: 102.833, radiusKm: 6.5, maxH: 105, density: 1.05, glass: 0.38 },  // Kunming Chenggong
  { lat: 26.872, lon: 100.230, radiusKm: 5.5, maxH: 42, density: 0.85, glass: 0.16 },   // Lijiang
  { lat: 25.606, lon: 100.268, radiusKm: 6.0, maxH: 68, density: 0.90, glass: 0.24 },   // Dali Xiaguan
  { lat: 22.008, lon: 100.797, radiusKm: 5.0, maxH: 64, density: 0.88, glass: 0.24 },   // Xishuangbanna Jinghong
  { lat: 29.653, lon: 91.117, radiusKm: 7.5, maxH: 52, density: 0.92, glass: 0.18 },    // Lhasa Valley
  { lat: 29.267, lon: 88.881, radiusKm: 4.5, maxH: 40, density: 0.80, glass: 0.14 },    // Shigatse
  { lat: 29.649, lon: 94.361, radiusKm: 4.0, maxH: 38, density: 0.78, glass: 0.14 },    // Nyingchi Bayi
  // Dubai Metropolitan & Skyline Corridor (visible immediately on OMDB takeoff & approach!)
  { lat: 25.1972, lon: 55.2744, radiusKm: 3.6, maxH: 265, density: 1.45, glass: 0.84 }, // Downtown Dubai / Burj Khalifa
  { lat: 25.2110, lon: 55.2800, radiusKm: 3.2, maxH: 220, density: 1.35, glass: 0.80 }, // DIFC / Sheikh Zayed Road
  { lat: 25.2680, lon: 55.3180, radiusKm: 4.2, maxH: 105, density: 1.15, glass: 0.55 }, // Deira / Dubai Creek
  { lat: 25.2240, lon: 55.3520, radiusKm: 4.0, maxH: 110, density: 1.05, glass: 0.62 }, // Dubai Festival City / Garhoud
  { lat: 25.0800, lon: 55.1400, radiusKm: 4.0, maxH: 235, density: 1.35, glass: 0.82 }, // Dubai Marina / JLT
  // Hong Kong Metropolitan, Tung Chung & Victoria Harbour Skyline (visible immediately on VHHH departure & approach!)
  { lat: 22.2895, lon: 113.9415, radiusKm: 2.6, maxH: 155, density: 1.25, glass: 0.56 }, // Tung Chung New Town (across channel from VHHH!)
  { lat: 22.2815, lon: 114.1585, radiusKm: 3.4, maxH: 310, density: 1.55, glass: 0.85 }, // Central / Admiralty / Wan Chai (IFC & Bank of China)
  { lat: 22.3035, lon: 114.1605, radiusKm: 3.2, maxH: 320, density: 1.50, glass: 0.84 }, // West Kowloon / Tsim Sha Tsui (ICC)
  { lat: 22.2800, lon: 114.1850, radiusKm: 2.8, maxH: 220, density: 1.40, glass: 0.72 }, // Causeway Bay / North Point
  { lat: 22.3710, lon: 114.1140, radiusKm: 3.6, maxH: 195, density: 1.30, glass: 0.62 }, // Tsuen Wan / Tsing Yi
  // Tokyo Bay Metropolitan & Skyline Corridor (visible immediately on RJTT Haneda takeoff & approach!)
  { lat: 35.6275, lon: 139.7760, radiusKm: 3.2, maxH: 155, density: 1.25, glass: 0.72 }, // Odaiba / Ariake Waterfront (just north of Haneda!)
  { lat: 35.6285, lon: 139.7405, radiusKm: 3.0, maxH: 175, density: 1.30, glass: 0.74 }, // Shinagawa / Osaki
  { lat: 35.6812, lon: 139.7671, radiusKm: 4.2, maxH: 255, density: 1.50, glass: 0.80 }, // Marunouchi / Ginza / Toranomon / Roppongi
  { lat: 35.6895, lon: 139.6917, radiusKm: 3.8, maxH: 265, density: 1.48, glass: 0.82 }, // Shinjuku Skyscraper District
  { lat: 35.6580, lon: 139.7016, radiusKm: 3.0, maxH: 225, density: 1.40, glass: 0.78 }, // Shibuya
  { lat: 35.4550, lon: 139.6320, radiusKm: 3.8, maxH: 245, density: 1.30, glass: 0.75 }, // Yokohama Minato Mirai (SW of Haneda!)
  // Singapore Metropolitan, Marina Bay & East Coast Skyline (visible on WSSS Changi departure & approach!)
  { lat: 1.2830, lon: 103.8515, radiusKm: 3.4, maxH: 285, density: 1.50, glass: 0.86 }, // Marina Bay / Raffles Place CBD
  { lat: 1.3045, lon: 103.8318, radiusKm: 3.0, maxH: 215, density: 1.35, glass: 0.76 }, // Orchard Road / Novena
  { lat: 1.3530, lon: 103.9445, radiusKm: 3.2, maxH: 95, density: 1.15, glass: 0.42 },  // Tampines / Pasir Ris (just west of Changi!)
  { lat: 1.3120, lon: 103.9200, radiusKm: 3.4, maxH: 120, density: 1.18, glass: 0.54 }, // East Coast / Bedok / Katong
  // Maldives Malé Capital Island & Hulhumalé Skyline (tightly island-bounded across Sinamalé Bridge from VRMM!)
  { lat: 4.1750, lon: 73.5095, radiusKm: 0.82, maxH: 76, density: 1.45, glass: 0.44 },  // Malé Capital Dense Island Skyline
  { lat: 4.2140, lon: 73.5430, radiusKm: 0.72, maxH: 68, density: 1.25, glass: 0.48 },  // Hulhumalé Phase 1
  { lat: 4.2285, lon: 73.5470, radiusKm: 0.72, maxH: 82, density: 1.30, glass: 0.50 },  // Hulhumalé Phase 2 (Hiyaa Towers)
  // San Francisco Bay Area Skyline (visible on KSFO 28R/28L & 01R/01L departure/approach!)
  { lat: 37.7897, lon: -122.3972, radiusKm: 2.8, maxH: 265, density: 1.45, glass: 0.78 }, // Downtown SF / Financial District
  { lat: 37.7760, lon: -122.3960, radiusKm: 2.4, maxH: 155, density: 1.25, glass: 0.65 }, // SoMa / Mission Bay
  { lat: 37.8044, lon: -122.2712, radiusKm: 3.0, maxH: 145, density: 1.15, glass: 0.52 }, // Oakland Downtown (across SF Bay)
  { lat: 37.6590, lon: -122.3920, radiusKm: 2.2, maxH: 62, density: 0.95, glass: 0.55 },  // South San Francisco Biotech
  // Los Angeles Metropolitan Skyline (visible on KLAX 25R/24R arrival & departure!)
  { lat: 34.0505, lon: -118.2551, radiusKm: 3.4, maxH: 285, density: 1.42, glass: 0.78 }, // Downtown LA (Wilshire Grand / US Bank)
  { lat: 34.0575, lon: -118.4145, radiusKm: 2.6, maxH: 175, density: 1.28, glass: 0.74 }, // Century City / Westwood
  { lat: 34.0155, lon: -118.4910, radiusKm: 2.8, maxH: 78, density: 1.05, glass: 0.48 },  // Santa Monica / Marina del Rey
  { lat: 33.9460, lon: -118.3740, radiusKm: 2.4, maxH: 68, density: 1.05, glass: 0.52 },  // El Segundo / Century Blvd Corridor
  // Osaka Bay & Rinku Town Skyline (visible across Sky Gate Bridge R from RJBB Kansai!)
  { lat: 34.4110, lon: 135.2990, radiusKm: 2.2, maxH: 155, density: 1.15, glass: 0.72 }, // Rinku Town / Gate Tower (bridge landfall!)
  { lat: 34.5730, lon: 135.4830, radiusKm: 4.5, maxH: 120, density: 1.10, glass: 0.48 }, // Sakai Waterfront
  { lat: 34.6463, lon: 135.5133, radiusKm: 4.2, maxH: 260, density: 1.45, glass: 0.78 }, // Osaka Tennoji / Abeno Harukas / Namba
  { lat: 34.7024, lon: 135.4959, radiusKm: 4.2, maxH: 245, density: 1.48, glass: 0.80 }, // Osaka Umeda / Kita CBD
  // Shenzhen Pearl River Estuary Skyline (visible on ZGSZ Bao'an departure & approach!)
  { lat: 22.5555, lon: 113.8840, radiusKm: 3.6, maxH: 195, density: 1.35, glass: 0.72 }, // Bao'an Center / Qianhai Bay (just south of ZGSZ!)
  { lat: 22.5220, lon: 113.9380, radiusKm: 4.2, maxH: 295, density: 1.48, glass: 0.82 }, // Nanshan Houhai / Shenzhen Bay HQ
  { lat: 22.5431, lon: 114.0579, radiusKm: 4.6, maxH: 360, density: 1.55, glass: 0.86 }, // Futian CBD (Ping An Finance Centre)
  // Paris Metropolitan & La Défense Skyline (visible on LFPG CDG 26L/26R/27L/27R westbound departures!)
  { lat: 48.8918, lon: 2.2380, radiusKm: 2.6, maxH: 235, density: 1.45, glass: 0.82 },  // La Défense Skyscraper Business District
  { lat: 48.8566, lon: 2.3522, radiusKm: 6.8, maxH: 48, density: 1.25, glass: 0.24 },   // Historic Haussmannian Paris Core
  { lat: 48.8422, lon: 2.3219, radiusKm: 1.8, maxH: 185, density: 1.20, glass: 0.65 },  // Tour Montparnasse / Front de Seine
  { lat: 48.9720, lon: 2.5180, radiusKm: 2.8, maxH: 52, density: 0.95, glass: 0.42 },   // Paris Nord 2 / Villepinte (just SW of CDG)
  // Greater Cairo & Nile Valley Urban Core (safely East of Giza Necropolis Plateau)
  { lat: 30.0444, lon: 31.2357, radiusKm: 5.5, maxH: 115, density: 1.32, glass: 0.36 }, // Downtown Cairo & Nile Corniche
  { lat: 30.0131, lon: 31.2089, radiusKm: 4.0, maxH: 72, density: 1.25, glass: 0.25 },  // Giza City / Dokki / Mohandessin
];

// Historic Inner Beijing height-limit zone (Forbidden City & Old Hutong Core)
const HISTORIC_CORE = { lat: 39.918, lon: 116.397, radiusKm: 2.35 };

// Iconic real-world skyline & world wonder landmarks at exact WGS84 coordinates (Beijing + Dubai + Giza Egypt)
const LANDMARKS = [
  { id: 'china_zun', name: '中国尊 CITIC Tower', lat: 39.9125, lon: 116.4606, heightM: 528 },
  { id: 'cctv_hq', name: '央视总部大楼 CCTV HQ', lat: 39.9154, lon: 116.4638, heightM: 234 },
  { id: 'cwt_a', name: '国贸三期 A座', lat: 39.9092, lon: 116.4586, heightM: 330 },
  { id: 'cwt_b', name: '国贸三期 B座', lat: 39.9102, lon: 116.4614, heightM: 296 },
  { id: 'wangjing_soho', name: '望京 SOHO', lat: 39.9963, lon: 116.4807, heightM: 200 },
  { id: 'olympic_tower', name: '北京奥林匹克塔', lat: 40.0086, lon: 116.3910, heightM: 246 },
  { id: 'central_tv', name: '中央广播电视塔', lat: 39.9186, lon: 116.3005, heightM: 405 },
  // Dubai Iconic Supertall Landmark (10.9 km SW of OMDB Runway 30R/30L departure!)
  { id: 'burj_khalifa', name: '哈利法塔 Burj Khalifa', lat: 25.197197, lon: 55.274376, heightM: 828, maxVisDist: 92000, groundOffset: 0 },
  // Giza Necropolis World Wonders (individually ground-seated onto exact plateau DEM elevation!)
  { id: 'giza_khufu', name: '胡夫大金字塔 Great Pyramid of Khufu', lat: 29.979235, lon: 31.134202, heightM: 138.5, maxVisDist: 92000, groundOffset: 0, exclusionRadiusM: 420 },
  { id: 'giza_khafre', name: '哈夫拉金字塔 Pyramid of Khafre', lat: 29.975992, lon: 31.130833, heightM: 136.4, maxVisDist: 92000, groundOffset: 0, exclusionRadiusM: 400 },
  { id: 'giza_menkaure', name: '孟卡拉金字塔 Pyramid of Menkaure', lat: 29.972496, lon: 31.128268, heightM: 61.0, maxVisDist: 92000, groundOffset: 0, exclusionRadiusM: 320 },
  { id: 'giza_sphinx', name: '吉萨狮身人面像 Great Sphinx of Giza', lat: 29.975269, lon: 31.137567, heightM: 20.2, maxVisDist: 72000, groundOffset: 0, exclusionRadiusM: 280 },
];

function hash2D(x, y, seed = 1337) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/**
 * Generates realistic 3D buildings directly from the 3D terrain map's satellite imagery
 * and Terrarium elevation DEM, using GPU-instanced multi-archetype PBR architecture
 * with world-scale non-stretching facade shaders, day/night interior window glow,
 * and hand-crafted iconic Beijing skyline landmarks.
 */
export class CityBuildingsManager {
  constructor(scene, projection) {
    this.scene = scene;
    this.projection = projection;

    this.enabled = true;
    this.group = new THREE.Group();
    this.group.name = 'CityBuildingsGroup';
    this.scene.add(this.group);

    this.landmarksGroup = new THREE.Group();
    this.landmarksGroup.name = 'BeijingLandmarksGroup';
    this.group.add(this.landmarksGroup);

    this.tileGroups = new Map(); // tileKey -> { group, cx, cz, z, terrainVisible, count }
    this.exclusionZones = []; // rotated runway/apron/approach rectangles
    this.roadExclusionFn = null; // optional (wx, wz) => boolean to keep roads clear of buildings
    this.beaconMats = []; // blinking red aviation obstruction beacons
    this.nightEmissiveMaterials = []; // wall & landmark materials whose glow responds to time-of-day
    this.envReflectiveMaterials = []; // glass facades & landmarks that reflect sky envMap
    this._envMap = null;
    this._aerialUniforms = null;
    this._landmarkEntries = []; // { mesh, lat, lon, settled, maxVisDist, groundOffset }
    this._landmarkBuildSeq = 0;

    // Draco-enabled GLTFLoader for handcrafted Blender skyline landmarks (e.g., Burj Khalifa 828m)
    this.gltfLoader = new GLTFLoader();
    this.dracoLoader = new DRACOLoader();
    this.dracoLoader.setDecoderPath('./assets/draco/');
    this.gltfLoader.setDRACOLoader(this.dracoLoader);

    // Offscreen canvas for fast satellite pixel extraction
    this._satCanvas = document.createElement('canvas');
    this._satCanvas.width = 128;
    this._satCanvas.height = 128;
    this._satCtx = this._satCanvas.getContext('2d', { willReadFrequently: true });

    this._elapsed = 0;
    this._currentTimeOfDay = 'day';

    // Lazily built only if tile-based autogen buildings are requested (Clipmap terrain uses landmarks directly)
    this.archetypes = null;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    this.group.visible = this.enabled;
  }

  /** Applies the scene's sky PMREM environment map to glass facades & landmarks for natural sunlit reflections. */
  setEnvironmentMap(envMap) {
    this._envMap = envMap;
    for (const mat of this.envReflectiveMaterials) {
      mat.envMap = envMap;
      mat.needsUpdate = true;
    }
  }

  /** Aerial perspective is now applied globally via scene.fogNode in EnvironmentManager. */
  setAerialUniforms() {}

  /**
   * Rebuilds runway/apron/approach safety exclusion zones and repositions iconic landmarks
   * whenever the local map projection origin changes (e.g. airport switch or destination plan).
   */
  resetForWorld(activeRunwaysLocal = [], destRunwaysLocal = [], baseElevM = 35, clearTiles = true, facilityZones = []) {
    this.exclusionZones = [];
    const addRunwayExclusions = (runways) => {
      for (let i = 0; i < runways.length; i++) {
        const r = runways[i];
        const hRad = r.headingDeg * DEG2RAD;
        const dirX = Math.sin(hRad);
        const dirZ = -Math.cos(hRad);
        const rightX = Math.cos(hRad);
        const rightZ = Math.sin(hRad);

        // Main runway + safety overrun + approach corridor (950m beyond each end)
        this.exclusionZones.push({
          cx: r.centerX,
          cz: r.centerZ,
          halfL: r.lengthM * 0.5 + 950,
          halfW: Math.max(r.widthM * 0.5 + 220, 270),
          dirX,
          dirZ,
          rightX,
          rightZ,
        });
      }
    };

    addRunwayExclusions(activeRunwaysLocal);
    addRunwayExclusions(destRunwaysLocal);
    // Exclude real-world terminal / apron / taxiway complexes (ZBAA T1-T3, ZBAD Starfish, regional terminals)
    for (const fz of facilityZones) {
      this.exclusionZones.push({
        ...fz,
        halfL: fz.halfL + 120,
        halfW: fz.halfW + 120,
      });
    }

    if (clearTiles) {
      this.clearTiles();
      this._buildLandmarks(baseElevM);
    }
  }

  /** Removes all cached tile building batches (called on airport/origin reset). */
  clearTiles() {
    for (const rec of this.tileGroups.values()) {
      this.group.remove(rec.group);
      // Materials are shared across tiles; each tile owns a cloned BufferGeometry with its own attributes
      // (avoiding Three.js r172's DataMap.delete null!==undefined double-destroy bug on shared BufferAttributes).
      rec.group.traverse((obj) => {
        if (obj.isInstancedMesh) {
          if (obj.geometry) obj.geometry.dispose();
          obj.dispose();
        }
      });
    }
    this.tileGroups.clear();
  }

  /** Syncs building group visibility with TerrainManager's active LOD tiles. */
  setTileVisibility(key, visible) {
    const rec = this.tileGroups.get(key);
    if (!rec) return;
    rec.terrainVisible = visible;
    if (!visible) {
      rec.group.visible = false;
    }
  }

  /**
   * Extracts realistic 3D buildings directly from a loaded 3D terrain tile's
   * satellite imagery and Terrarium DEM height grid.
   */
  buildForTile(entry, satImage, isFinestAvailable) {
    if (!entry || !entry.elevGrid || !satImage) return;
    // Build on high-detail Greater Beijing / airport tiles (z>=12) OR finest available Hebei tiles (z>=10)
    if (entry.z < 10) return;
    if (entry.z < 12 && !isFinestAvailable) return;
    if (this.tileGroups.has(entry.key)) return;

    const { boundsXZ, elevGrid, segments, z, x: tileX, y: tileY } = entry;
    const widthX = boundsXZ.maxX - boundsXZ.minX;
    const depthZ = boundsXZ.maxZ - boundsXZ.minZ;
    if (widthX < 50 || depthZ < 50) return;

    // 1. Sample satellite tile into analysis buffer
    const res = z >= 13 ? 128 : z === 12 ? 112 : 96;
    if (this._satCanvas.width !== res) {
      this._satCanvas.width = res;
      this._satCanvas.height = res;
    }
    this._satCtx.drawImage(satImage, 0, 0, res, res);
    const rgba = this._satCtx.getImageData(0, 0, res, res).data;

    // Precompute luminance buffer for fast gradient & cast-shadow analysis
    const lum = new Float32Array(res * res);
    for (let i = 0; i < res * res; i++) {
      const p = i * 4;
      lum[i] = rgba[p] * 0.299 + rgba[p + 1] * 0.587 + rgba[p + 2] * 0.114;
    }

    // Helper: bilinear sample tile elevation & slope from DEM elevGrid
    const stride = segments + 1;
    const sampleElevAndSlope = (u, v) => {
      const fx = clamp(u, 0, 1) * segments;
      const fz = clamp(v, 0, 1) * segments;
      const ix = Math.min(segments - 1, Math.floor(fx));
      const iz = Math.min(segments - 1, Math.floor(fz));
      const tx = fx - ix;
      const tz = fz - iz;
      const h00 = elevGrid[iz * stride + ix];
      const h10 = elevGrid[iz * stride + ix + 1];
      const h01 = elevGrid[(iz + 1) * stride + ix];
      const h11 = elevGrid[(iz + 1) * stride + ix + 1];
      const h0 = h00 + (h10 - h00) * tx;
      const h1 = h01 + (h11 - h01) * tx;
      const h = h0 + (h1 - h0) * tz;
      const cellX = widthX / segments;
      const cellZ = depthZ / segments;
      const dhdx = Math.abs((h10 - h00) / Math.max(cellX, 1));
      const dhdz = Math.abs((h01 - h00) / Math.max(cellZ, 1));
      return { h, slope: dhdx + dhdz };
    };

    // Grid spacing & density budget tuned per zoom level for realistic clustered urban blocks
    const cellStepPx = z >= 13 ? 2 : 2;
    const maxBuildings = z >= 14 ? 680 : z === 13 ? 960 : z === 12 ? 1400 : 900;
    const metersPerPx = widthX / res;

    // Collect candidate placements grouped by archetype
    const buckets = {
      glass: [],
      resHigh: [],
      urbanMid: [],
      industrial: [],
    };
    let totalCount = 0;

    // Fine occupancy grid to form dense, non-overlapping residential compounds & city blocks
    const occCells = Math.max(36, Math.floor(res / cellStepPx));
    const occupied = new Uint8Array(occCells * occCells);

    for (let gy = 2; gy < res - 3; gy += cellStepPx) {
      for (let gx = 2; gx < res - 3; gx += cellStepPx) {
        if (totalCount >= maxBuildings) break;

        const r1 = hash2D(gx + tileX * 131, gy + tileY * 197, z * 17 + 1);
        const r2 = hash2D(gx + tileX * 257, gy + tileY * 311, z * 31 + 2);
        const r3 = hash2D(gx + tileX * 389, gy + tileY * 443, z * 43 + 3);
        const r4 = hash2D(gx + tileX * 521, gy + tileY * 613, z * 59 + 4);

        const px = clamp(gx + Math.floor((r1 - 0.5) * cellStepPx), 2, res - 3);
        const py = clamp(gy + Math.floor((r2 - 0.5) * cellStepPx), 2, res - 3);
        const idx = py * res + px;
        const p4 = idx * 4;
        const R = rgba[p4];
        const G = rgba[p4 + 1];
        const B = rgba[p4 + 2];
        const L = lum[idx];

        // Reject dark shadow pits, water, dense forest/parks, and bright clouds
        if (L < 58 || L > 238) continue;
        const maxC = Math.max(R, G, B);
        const minC = Math.min(R, G, B);
        const sat = maxC > 1 ? (maxC - minC) / maxC : 0;

        // Strong green vegetation / park / farmland check
        const greenExcess = G - (R + B) * 0.5;
        if (greenExcess > 9 && G > R * 1.04) continue;
        if (greenExcess > 5 && L < 115) continue;

        // Water bodies (rivers, lakes, reservoirs, Bohai Sea)
        const isBlueIndustrialRoof = B > R + 16 && B > G + 4 && L > 88 && L < 210 && sat < 0.62;
        if (!isBlueIndustrialRoof && B > R + 12 && L < 130) continue;

        // Compute local Sobel gradient & urban contrast directly from satellite map
        const lL = lum[idx - 1];
        const lR = lum[idx + 1];
        const lU = lum[idx - res];
        const lD = lum[idx + res];
        const gxSobel = (lR - lL);
        const gySobel = (lD - lU);
        const edgeMag = Math.hypot(gxSobel, gySobel);

        // Local 3x3 contrast & northern-hemisphere southward-sun cast shadow detection!
        // Real buildings in Beijing satellite tiles show a bright rooftop directly south (+y) of a dark shadow (-y)
        let localMin = 255;
        let localMax = 0;
        let northShadowMin = 255;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const v = lum[(py + dy) * res + (px + dx)];
            if (v < localMin) localMin = v;
            if (v > localMax) localMax = v;
            if (dy < 0 && Math.abs(dx) <= 1 && v < northShadowMin) {
              northShadowMin = v;
            }
          }
        }
        const localContrast = localMax - localMin;
        const northShadowDrop = L - northShadowMin; // Strong positive value => tall structure casting northward shadow!

        // Reject uniform smooth farmland, desert, bare dirt, clouds, or empty tarmac
        if (localContrast < 26 && !isBlueIndustrialRoof) continue;
        if (edgeMag < 7 && northShadowDrop < 22 && !isBlueIndustrialRoof) continue;

        // Reject mountain/cloud white puffs (very bright + low-ish saturation + high elevation checked below)
        if (L > 218 && localContrast < 42 && !isBlueIndustrialRoof) continue;

        // Map pixel to world XZ & terrain elevation
        const u = (px + 0.5) / res;
        const v = (py + 0.5) / res;
        const worldX = boundsXZ.minX + u * widthX;
        const worldZ = boundsXZ.minZ + v * depthZ;

        // Strict airport runway, apron, terminal, approach corridor & 3D highway exclusion
        if (this._isInExclusionZone(worldX, worldZ)) continue;
        if (this.roadExclusionFn && this.roadExclusionFn(worldX, worldZ)) continue;

        // Terrain DEM elevation & slope check (no buildings on steep mountains!)
        const { h: groundY, slope } = sampleElevAndSlope(u, v);
        if (slope > 0.115 || groundY > 420) continue;

        // Sample geographic urban profile at actual (lat, lon)
        const { lat, lon } = this.projection.xzToLatLon(worldX, worldZ);
        const urban = this._sampleUrbanProfile(lat, lon);

        // Outside known city zones, require an even stronger rooftop+shadow signature so rural plains stay clean
        const builtScore =
          clamp((localContrast - 22) / 95, 0, 1) * 0.45 +
          clamp((northShadowDrop - 12) / 80, 0, 1) * 0.40 +
          clamp((edgeMag - 6) / 45, 0, 1) * 0.15 +
          (isBlueIndustrialRoof ? 0.35 : 0);

        const threshold = urban.factor > 0.35 ? 0.19 : urban.factor > 0.1 ? 0.27 : 0.38;
        if (builtScore < threshold) continue;

        // Occupancy check to keep neat street spacing between neighboring buildings
        const ox = Math.min(occCells - 1, Math.floor((px / res) * occCells));
        const oy = Math.min(occCells - 1, Math.floor((py / res) * occCells));
        if (occupied[oy * occCells + ox]) continue;
        occupied[oy * occCells + ox] = 1;

        // Don't spawn autogen right on top of hand-crafted iconic landmarks
        if (this._isNearLandmark(worldX, worldZ)) continue;

        // Estimate natural street/building orientation from satellite image gradient
        let yaw = 0;
        if (edgeMag > 16) {
          const rawAngle = Math.atan2(gySobel, gxSobel);
          // Snap gently to N-S/E-W (Beijing's dominant grid) unless clearly diagonal
          const snapped90 = Math.round(rawAngle / (Math.PI / 2)) * (Math.PI / 2);
          const diff = Math.abs(rawAngle - snapped90);
          yaw = diff < 0.28 ? snapped90 : rawAngle;
        } else {
          yaw = r4 > 0.5 ? 0 : Math.PI * 0.5;
        }

        // Determine building archetype, footprint, height & harmonized color from satellite map + urban envelope
        const shadowStrength = clamp((northShadowDrop - 14) / 78, 0, 1);
        const isTerracottaRoof = R > G + 11 && R > B + 18 && L > 78 && L < 175;
        const isBrightFlatWarehouse = L > 175 && sat < 0.12 && northShadowDrop < 32 && urban.factor < 0.65;

        let archetype = 'urbanMid';
        let w = 22;
        let d = 18;
        let h = 16;
        let colorHex = 0xd8dce0;

        if ((isBlueIndustrialRoof || isBrightFlatWarehouse) && !urban.isHistoric) {
          archetype = 'industrial';
          const scaleBase = clamp(metersPerPx * 2.2, 26, 56);
          w = scaleBase * (0.85 + r3 * 0.65);
          d = scaleBase * (0.65 + r4 * 0.45);
          h = 9 + r1 * 8 + shadowStrength * 4;
          colorHex = isBlueIndustrialRoof
            ? r2 > 0.5 ? 0x6b92b8 : 0x547aa5
            : r2 > 0.5 ? 0xd4dae0 : 0xbcc6d0;
        } else if (
          !urban.isHistoric &&
          urban.glassShare > 0.18 &&
          (shadowStrength > 0.36 || urban.maxH >= 110) &&
          r3 < urban.glassShare * (0.65 + shadowStrength * 0.7)
        ) {
          archetype = 'glass';
          const baseFoot = z >= 13 ? 28 : 34;
          w = baseFoot + r1 * 24;
          d = baseFoot + r2 * 22;
          const hFrac = clamp(0.28 + shadowStrength * 0.58 + r4 * 0.28, 0.25, 1.0);
          h = clamp(urban.maxH * hFrac, 36, Math.min(220, urban.maxH));
          const glassPalette = [0xa8c6dc, 0x90b4ce, 0xb8cddb, 0x89a8be, 0xc4d4df, 0x9ab8c8];
          colorHex = glassPalette[Math.floor(r4 * glassPalette.length) % glassPalette.length];
        } else if (
          !urban.isHistoric &&
          (shadowStrength > 0.22 || urban.factor > 0.42) &&
          r3 < 0.68
        ) {
          archetype = 'resHigh';
          // Classic Beijing/Hebei residential slab (elongated E-W for south-facing sunlight!) or point tower
          const isSlab = r2 > 0.36;
          if (isSlab) {
            w = (z >= 13 ? 34 : 42) + r1 * 28;
            d = (z >= 13 ? 15 : 18) + r4 * 8;
            yaw = (r3 - 0.5) * 0.14; // Predominantly East-West facing South
          } else {
            w = (z >= 13 ? 22 : 26) + r1 * 12;
            d = (z >= 13 ? 20 : 24) + r4 * 12;
          }
          const resCap = Math.min(98, Math.max(38, urban.maxH * 0.78));
          h = clamp(24 + shadowStrength * (resCap - 24) * 0.85 + r4 * 24, 22, resCap);
          const resPalette = isTerracottaRoof
            ? [0xdcc3ae, 0xd4b69d, 0xe2ceb8]
            : [0xe3dfd5, 0xd8d3c8, 0xcfd4d8, 0xded5c5, 0xc8ced4, 0xe0d8cc];
          colorHex = resPalette[Math.floor(r1 * resPalette.length) % resPalette.length];
        } else {
          archetype = 'urbanMid';
          const footScale = z >= 13 ? 1.0 : 1.25;
          w = (16 + r1 * 22) * footScale;
          d = (14 + r2 * 18) * footScale;
          const midCap = urban.isHistoric ? 16 : 30;
          h = clamp(9 + shadowStrength * 14 + r4 * 10, 8, midCap);
          // Blend subtly with real satellite rooftop tone
          const tintR = Math.round(clamp(R * 0.45 + 125, 145, 228));
          const tintG = Math.round(clamp(G * 0.45 + 122, 142, 224));
          const tintB = Math.round(clamp(B * 0.45 + 118, 138, 220));
          colorHex = (tintR << 16) | (tintG << 8) | tintB;
        }

        // Slightly widen footprints on lower zoom tiles (z=10..11) so Hebei skylines read clearly from the air
        if (z <= 11) {
          w *= 1.45;
          d *= 1.45;
          h *= 1.1;
        }

        buckets[archetype].push({ x: worldX, y: groundY, z: worldZ, w, d, h, yaw, colorHex });
        totalCount++;
      }
      if (totalCount >= maxBuildings) break;
    }

    if (totalCount === 0) return;

    if (!this.archetypes) {
      this.archetypes = this._createArchetypes();
    }

    // 2. Pack tile buildings into GPU InstancedMeshes (up to 4 draw groups per tile)
    const tileGroup = new THREE.Group();
    tileGroup.name = `Buildings_${entry.key}`;
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    const buildInstanced = (keyName, list) => {
      if (!list.length) return;
      const arch = this.archetypes[keyName];

      // Clone the lightweight archetype BufferGeometry (~40-230 verts) so each tile owns independent
      // vertex attributes (prevents WebGPU double-destroy of shared BufferAttributes on tile disposal)
      // and attach per-instance scale & phase InstancedBufferAttributes for crisp non-stretching UVs.
      const tileGeo = arch.geometry.clone();

      const instScaleArr = new Float32Array(list.length * 3);
      const instPhaseArr = new Float32Array(list.length * 2);

      const inst = new THREE.InstancedMesh(tileGeo, arch.materials, list.length);
      inst.castShadow = z >= 13; // Real shadows near airports/low altitude; skip far tiles for speed
      inst.receiveShadow = true;
      inst.frustumCulled = true;

      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        dummy.position.set(b.x, b.y, b.z);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(b.w, b.h, b.d);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
        color.setHex(b.colorHex);
        inst.setColorAt(i, color);

        instScaleArr[i * 3] = b.w;
        instScaleArr[i * 3 + 1] = b.h;
        instScaleArr[i * 3 + 2] = b.d;

        // Deterministic 8-step quantized UV phase offset matching original GLSL facade variation
        const p1 = Math.sin(b.x * 12.9898 + b.z * 78.233) * 43758.5453;
        const p2 = Math.sin(b.x * 39.346 + b.z * 11.135) * 43758.5453;
        instPhaseArr[i * 2] = Math.floor((p1 - Math.floor(p1)) * 8.0) * 0.125;
        instPhaseArr[i * 2 + 1] = Math.floor((p2 - Math.floor(p2)) * 8.0) * 0.125;
      }

      tileGeo.setAttribute('aInstScale', new THREE.InstancedBufferAttribute(instScaleArr, 3));
      tileGeo.setAttribute('aInstPhase', new THREE.InstancedBufferAttribute(instPhaseArr, 2));

      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.computeBoundingSphere();
      tileGroup.add(inst);
    };

    buildInstanced('glass', buckets.glass);
    buildInstanced('resHigh', buckets.resHigh);
    buildInstanced('urbanMid', buckets.urbanMid);
    buildInstanced('industrial', buckets.industrial);

    const cx = (boundsXZ.minX + boundsXZ.maxX) * 0.5;
    const cz = (boundsXZ.minZ + boundsXZ.maxZ) * 0.5;
    tileGroup.visible = Boolean(entry.mesh?.visible);
    this.group.add(tileGroup);

    this.tileGroups.set(entry.key, {
      group: tileGroup,
      cx,
      cz,
      z,
      terrainVisible: Boolean(entry.mesh?.visible),
      count: totalCount,
    });
  }

  /**
   * Updates day/dusk/night window illumination, aviation obstruction beacon pulse,
   * landmark terrain seating, and distance-based LOD visibility.
   */
  update(dt, playerPos, timeOfDay, terrainManager) {
    this._elapsed += dt;

    // 1. Update facade window glow smoothly based on time of day (HDR boost at night triggers subtle Bloom)
    if (timeOfDay !== this._currentTimeOfDay) {
      this._currentTimeOfDay = timeOfDay;
      const glowTarget =
        timeOfDay === 'night' ? 1.48 : timeOfDay === 'dusk' ? 0.62 : timeOfDay === 'dawn' ? 0.38 : 0.0;
      for (const mat of this.nightEmissiveMaterials) {
        if (mat.userData?.customGlow) {
          mat.emissiveIntensity =
            timeOfDay === 'night'
              ? mat.userData.nightEmissive
              : timeOfDay === 'dusk' || timeOfDay === 'dawn'
                ? mat.userData.duskEmissive
                : mat.userData.dayEmissive;
        } else {
          mat.emissiveIntensity = glowTarget;
        }
      }
    }

    // 2. Pulse HDR red aviation obstruction beacons atop supertall landmarks
    const pulse = 0.45 + 0.55 * Math.max(0, Math.sin(this._elapsed * 3.2));
    const nightBoost = timeOfDay === 'night' || timeOfDay === 'dusk' ? 2.2 : 1.05;
    for (const mat of this.beaconMats) {
      mat.toneMapped = false;
      mat.color.setRGB(1.15 * pulse * nightBoost + 0.3, 0.08 * pulse, 0.1 * pulse);
    }

    if (!this.enabled || !playerPos) return;

    // 3. Distance-cull tile building batches (keep smooth 60 FPS even at high cruise altitude)
    const maxDistHighZ = 20000;
    const maxDistLowZ = 28000;
    for (const rec of this.tileGroups.values()) {
      if (!rec.terrainVisible) {
        rec.group.visible = false;
        continue;
      }
      const dist = Math.hypot(rec.cx - playerPos.x, rec.cz - playerPos.z);
      const limit = rec.z >= 12 ? maxDistHighZ : maxDistLowZ;
      rec.group.visible = dist < limit;
    }

    // 4. Seat iconic skyline & world wonder landmarks accurately onto streamed terrain elevation as finer DEM tiles arrive
    if (terrainManager) {
      for (const lm of this._landmarkEntries) {
        const dist = Math.hypot(lm.mesh.position.x - playerPos.x, lm.mesh.position.z - playerPos.z);
        lm.mesh.visible = dist < (lm.maxVisDist || 58000);
        if (dist < 42000) {
          const groundY = terrainManager.getElevationAt(lm.mesh.position.x, lm.mesh.position.z);
          if (Number.isFinite(groundY)) {
            const targetY = groundY + (lm.groundOffset ?? -2);
            if (!lm.settled || Math.abs(targetY - lm.mesh.position.y) > 0.25) {
              lm.mesh.position.y = targetY;
              lm.settled = true;
            }
          }
        }
      }
    }
  }

  // =========================================================================
  // URBAN PROFILE & EXCLUSION HELPERS
  // =========================================================================

  _sampleUrbanProfile(lat, lon) {
    // Check historic inner Beijing height-limit zone first
    const cosLat = Math.cos(lat * DEG2RAD);
    const dHistKm = Math.hypot((lat - HISTORIC_CORE.lat) * 111.1, (lon - HISTORIC_CORE.lon) * 111.3 * cosLat);
    if (dHistKm < HISTORIC_CORE.radiusKm) {
      return { factor: 0.9, maxH: 18, glassShare: 0.02, isHistoric: true };
    }

    let factor = 0;
    let maxH = 24;
    let glassShare = 0.08;
    for (const z of URBAN_ZONES) {
      const dKm = Math.hypot((lat - z.lat) * 111.1, (lon - z.lon) * 111.3 * cosLat);
      if (dKm < z.radiusKm) {
        const t = 1 - dKm / z.radiusKm;
        const smooth = t * t * (3 - 2 * t);
        const f = smooth * z.density;
        if (f > factor) factor = f;
        maxH = Math.max(maxH, 24 + (z.maxH - 24) * smooth);
        glassShare = Math.max(glassShare, z.glass * smooth);
      }
    }
    return { factor: clamp(factor, 0, 1.35), maxH, glassShare, isHistoric: false };
  }

  _isInExclusionZone(wx, wz) {
    for (const z of this.exclusionZones) {
      const dx = wx - z.cx;
      const dz = wz - z.cz;
      const along = Math.abs(dx * z.dirX + dz * z.dirZ);
      if (along > z.halfL) continue;
      const across = Math.abs(dx * z.rightX + dz * z.rightZ);
      if (across <= z.halfW) return true;
    }
    return false;
  }

  _isNearLandmark(wx, wz) {
    for (const lm of this._landmarkEntries) {
      const dx = wx - lm.mesh.position.x;
      const dz = wz - lm.mesh.position.z;
      const r = lm.exclusionRadiusM || 190;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }

  // =========================================================================
  // PROCEDURAL ARCHITECTURAL GEOMETRIES & WORLD-SCALE PBR MATERIALS
  // =========================================================================

  _createArchetypes() {
    const wallTexGlass = this._makeFacadeTextures('glass');
    const wallTexRes = this._makeFacadeTextures('resHigh');
    const wallTexMid = this._makeFacadeTextures('urbanMid');
    const wallTexInd = this._makeFacadeTextures('industrial');

    const roofConcrete = this._makeRoofTexture('concrete');
    const roofDark = this._makeRoofTexture('dark');
    const roofCorrugated = this._makeRoofTexture('corrugated');

    const makeWallMat = (_id, texSet, tileW, tileH, opts) => {
      const mat = new THREE.MeshStandardNodeMaterial({
        emissive: new THREE.Color(opts.emissiveHex ?? 0xffe4b5),
        emissiveIntensity: 0.0,
        roughness: opts.roughness ?? 0.72,
        metalness: opts.metalness ?? 0.08,
        bumpScale: opts.bumpScale ?? 0.35,
        envMap: opts.useEnvMap ? this._envMap : null,
        envMapIntensity: opts.envMapIntensity ?? 0.85,
      });

      // Physical world-scale UV tiling per instance via InstancedBufferAttributes so windows never stretch across heights
      const instScale = attribute('aInstScale', 'vec3');
      const instPhase = attribute('aInstPhase', 'vec2');
      const wallW = select(abs(normalGeometry.x).greaterThan(0.5), instScale.z, instScale.x);
      const rep = vec2(max(0.5, wallW.div(tileW)), max(0.5, instScale.y.div(tileH)));
      const vWallUv = varying(uv().mul(rep).add(instPhase), 'vWallUv');
      const vBuildAO = varying(mix(0.84, 1.0, smoothstep(-0.02, 0.24, positionGeometry.y)), 'vBuildAO');

      const mapSample = texture(texSet.map, vWallUv);
      mat.colorNode = vec4(mapSample.rgb.mul(vBuildAO), mapSample.a);
      mat.roughnessNode = texture(texSet.roughnessMap, vWallUv).g.mul(materialReference('roughness', 'float'));
      mat.normalNode = bumpMap(texture(texSet.bumpMap, vWallUv).r, materialReference('bumpScale', 'float'));
      mat.emissiveNode = texture(texSet.emissiveMap, vWallUv).rgb
        .mul(materialReference('emissive', 'color'))
        .mul(materialReference('emissiveIntensity', 'float'));

      this.nightEmissiveMaterials.push(mat);
      if (opts.useEnvMap) this.envReflectiveMaterials.push(mat);
      return mat;
    };

    const roofMatConcrete = new THREE.MeshStandardMaterial({
      map: roofConcrete,
      roughness: 0.84,
      metalness: 0.02,
      envMap: this._envMap,
      envMapIntensity: 0.55,
    });
    const roofMatDark = new THREE.MeshStandardMaterial({
      map: roofDark,
      roughness: 0.72,
      metalness: 0.08,
      envMap: this._envMap,
      envMapIntensity: 0.75,
    });
    const roofMatInd = new THREE.MeshStandardMaterial({
      map: roofCorrugated,
      roughness: 0.58,
      metalness: 0.12,
      envMap: this._envMap,
      envMapIntensity: 0.65,
    });
    this.envReflectiveMaterials.push(roofMatConcrete, roofMatDark, roofMatInd);

    return {
      glass: {
        geometry: this._buildGlassTowerGeo(),
        materials: [
          makeWallMat('glass', wallTexGlass, 18, 26, {
            roughness: 0.28,
            metalness: 0.18,
            useEnvMap: true,
            envMapIntensity: 1.35,
            bumpScale: 0.25,
            emissiveHex: 0xffe8b8,
          }),
          roofMatDark,
        ],
      },
      resHigh: {
        geometry: this._buildResHighGeo(),
        materials: [
          makeWallMat('resHigh', wallTexRes, 20, 22, {
            roughness: 0.78,
            metalness: 0.02,
            useEnvMap: true,
            envMapIntensity: 0.75,
            bumpScale: 0.4,
            emissiveHex: 0xffd194,
          }),
          roofMatConcrete,
        ],
      },
      urbanMid: {
        geometry: this._buildUrbanMidGeo(),
        materials: [
          makeWallMat('urbanMid', wallTexMid, 16, 16, {
            roughness: 0.82,
            metalness: 0.02,
            useEnvMap: true,
            envMapIntensity: 0.70,
            bumpScale: 0.35,
            emissiveHex: 0xffd599,
          }),
          roofMatConcrete,
        ],
      },
      industrial: {
        geometry: this._buildIndustrialGeo(),
        materials: [
          makeWallMat('industrial', wallTexInd, 24, 14, {
            roughness: 0.68,
            metalness: 0.08,
            useEnvMap: true,
            envMapIntensity: 0.75,
            bumpScale: 0.3,
            emissiveHex: 0xdbeeff,
          }),
          roofMatInd,
        ],
      },
    };
  }

  /** Helper: builds a box with side walls only (for group 0) or full box (for roof/penthouse details in group 1). */
  _makeBoxWallsOnly(w, h, d, yBottom) {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(0, yBottom + h * 0.5, 0);
    // Keep only the 4 side faces (+X, -X, +Z, -Z); BoxGeometry has 6 groups of 6 indices each:
    // 0:+X, 1:-X, 2:+Y(top), 3:-Y(bottom), 4:+Z, 5:-Z
    const nonIdx = g.toNonIndexed();
    g.dispose();
    const pos = nonIdx.attributes.position;
    const norm = nonIdx.attributes.normal;
    const uv = nonIdx.attributes.uv;
    // 4 sides = faces 0,1,4,5 (6 verts each = 24 verts)
    const keepFaces = [0, 1, 4, 5];
    const pArr = new Float32Array(24 * 3);
    const nArr = new Float32Array(24 * 3);
    const uArr = new Float32Array(24 * 2);
    let dst = 0;
    for (const f of keepFaces) {
      const start = f * 6;
      for (let i = 0; i < 6; i++) {
        const s = start + i;
        pArr[dst * 3] = pos.getX(s);
        pArr[dst * 3 + 1] = pos.getY(s);
        pArr[dst * 3 + 2] = pos.getZ(s);
        nArr[dst * 3] = norm.getX(s);
        nArr[dst * 3 + 1] = norm.getY(s);
        nArr[dst * 3 + 2] = norm.getZ(s);
        uArr[dst * 2] = uv.getX(s);
        uArr[dst * 2 + 1] = uv.getY(s);
        dst++;
      }
    }
    nonIdx.dispose();
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pArr, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nArr, 3));
    out.setAttribute('uv', new THREE.BufferAttribute(uArr, 2));
    return out;
  }

  _makeBoxFull(w, h, d, x, yBottom, z) {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, yBottom + h * 0.5, z);
    const nonIdx = g.toNonIndexed();
    g.dispose();
    return nonIdx;
  }

  _mergeWallAndRoof(wallParts, roofParts) {
    const wallMerged = mergeGeometries(wallParts, false);
    const roofMerged = mergeGeometries(roofParts, false);
    wallParts.forEach((g) => g.dispose());
    roofParts.forEach((g) => g.dispose());
    const combined = mergeGeometries([wallMerged, roofMerged], true);
    wallMerged.dispose();
    roofMerged.dispose();
    return combined;
  }

  /** Glass skyscraper with recessed foundation skirt, setback crown, mechanical penthouse & twin masts. */
  _buildGlassTowerGeo() {
    const walls = [
      this._makeBoxWallsOnly(1.0, 1.04, 1.0, -0.16), // main shaft (-0.16 to 0.88)
      this._makeBoxWallsOnly(0.84, 0.12, 0.84, 0.88), // upper setback crown (0.88 to 1.0)
    ];
    const roofs = [
      this._makeBoxFull(1.02, 0.025, 1.02, 0, 0.865, 0), // setback ledge
      this._makeBoxFull(0.86, 0.025, 0.86, 0, 0.99, 0),  // top crown cap
      this._makeBoxFull(0.36, 0.055, 0.34, 0.04, 1.01, -0.03), // mechanical penthouse
      this._makeBoxFull(0.025, 0.14, 0.025, -0.18, 1.01, 0.16), // twin spire 1
      this._makeBoxFull(0.02, 0.10, 0.02, 0.22, 1.01, -0.18),   // twin spire 2
    ];
    return this._mergeWallAndRoof(walls, roofs);
  }

  /** High-rise residential tower/slab with rooftop parapet, elevator core, water tank & HVAC boxes. */
  _buildResHighGeo() {
    const walls = [this._makeBoxWallsOnly(1.0, 1.16, 1.0, -0.16)];
    const roofs = [
      this._makeBoxFull(1.02, 0.028, 1.02, 0, 0.985, 0),       // parapet cap
      this._makeBoxFull(0.28, 0.075, 0.38, -0.14, 1.01, 0.0),  // elevator machine room 1
      this._makeBoxFull(0.24, 0.065, 0.34, 0.22, 1.01, 0.04),  // elevator machine room 2
      this._makeBoxFull(0.16, 0.035, 0.18, 0.04, 1.01, -0.24), // rooftop HVAC unit
    ];
    return this._mergeWallAndRoof(walls, roofs);
  }

  /** Mid-rise urban commercial/residential block with crisp parapet cornice & rooftop skylights. */
  _buildUrbanMidGeo() {
    const walls = [this._makeBoxWallsOnly(1.0, 1.18, 1.0, -0.18)];
    const roofs = [
      this._makeBoxFull(1.03, 0.04, 1.03, 0, 0.97, 0),         // roof slab + cornice lip
      this._makeBoxFull(0.34, 0.06, 0.26, -0.12, 1.01, 0.08),  // rooftop stair/AC housing
      this._makeBoxFull(0.22, 0.035, 0.22, 0.22, 1.01, -0.14), // chiller box
    ];
    return this._mergeWallAndRoof(walls, roofs);
  }

  /** Wide-span industrial / airport cargo hall with authentic pitched gable roof ridge. */
  _buildIndustrialGeo() {
    const walls = [this._makeBoxWallsOnly(1.0, 0.94, 1.0, -0.20)]; // -0.20 to 0.74
    // Build a clean pitched gable roof prism (ridge along X axis, sloping to +-Z)
    const yBase = 0.74;
    const yPeak = 1.0;
    const hw = 0.52;
    const hd = 0.52;
    const verts = [
      // +Z roof slope
      -hw, yBase, hd,  hw, yBase, hd,  hw, yPeak, 0,
      -hw, yBase, hd,  hw, yPeak, 0,  -hw, yPeak, 0,
      // -Z roof slope
      hw, yBase, -hd, -hw, yBase, -hd, -hw, yPeak, 0,
      hw, yBase, -hd, -hw, yPeak, 0,   hw, yPeak, 0,
      // +X gable triangle
      hw, yBase, hd,   hw, yBase, -hd, hw, yPeak, 0,
      // -X gable triangle
      -hw, yBase, -hd, -hw, yBase, hd, -hw, yPeak, 0,
    ];
    const uvs = [
      0, 0, 1, 0, 1, 1,  0, 0, 1, 1, 0, 1,
      0, 0, 1, 0, 1, 1,  0, 0, 1, 1, 0, 1,
      0, 0, 1, 0, 0.5, 1,
      0, 0, 1, 0, 0.5, 1,
    ];
    const gable = new THREE.BufferGeometry();
    gable.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    gable.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    gable.computeVertexNormals();
    return this._mergeWallAndRoof(walls, [gable]);
  }

  /** Synthesizes crisp 512x512 procedural PBR facade textures (albedo, roughness, bump, night emissive). */
  _makeFacadeTextures(style) {
    const size = 512;
    const cMap = document.createElement('canvas');
    const cRough = document.createElement('canvas');
    const cBump = document.createElement('canvas');
    const cEmis = document.createElement('canvas');
    [cMap, cRough, cBump, cEmis].forEach((c) => {
      c.width = size;
      c.height = size;
    });

    const ctxM = cMap.getContext('2d');
    const ctxR = cRough.getContext('2d');
    const ctxB = cBump.getContext('2d');
    const ctxE = cEmis.getContext('2d');

    // Fill wall base (bright sunlit daytime values calibrated for 0.6 ACES tone-mapping exposure)
    if (style === 'glass') {
      ctxM.fillStyle = '#5f809c';
      ctxR.fillStyle = '#484848';
      ctxB.fillStyle = '#c8c8c8';
    } else if (style === 'resHigh') {
      ctxM.fillStyle = '#eee9e0';
      ctxR.fillStyle = '#d8d8d8';
      ctxB.fillStyle = '#d8d8d8';
    } else if (style === 'urbanMid') {
      ctxM.fillStyle = '#e3ddd3';
      ctxR.fillStyle = '#dcdcdc';
      ctxB.fillStyle = '#d4d4d4';
    } else {
      ctxM.fillStyle = '#dde3ea';
      ctxR.fillStyle = '#b4b4b4';
      ctxB.fillStyle = '#c8c8c8';
    }
    ctxM.fillRect(0, 0, size, size);
    ctxR.fillRect(0, 0, size, size);
    ctxB.fillRect(0, 0, size, size);
    ctxE.fillStyle = '#000000';
    ctxE.fillRect(0, 0, size, size);

    const cols = style === 'glass' ? 8 : style === 'resHigh' ? 6 : style === 'urbanMid' ? 6 : 8;
    const rows = style === 'glass' ? 8 : style === 'resHigh' ? 8 : style === 'urbanMid' ? 6 : 4;
    const cellW = size / cols;
    const cellH = size / rows;

    // Subtle concrete/cladding micro-texture noise
    for (let i = 0; i < 1600; i++) {
      const nx = hash2D(i, 11, cols) * size;
      const ny = hash2D(i, 23, rows) * size;
      const alpha = 0.025 + hash2D(i, 37, 5) * 0.035;
      ctxM.fillStyle = hash2D(i, 41, 7) > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
      ctxM.fillRect(nx, ny, 4, 2);
    }

    if (style === 'industrial') {
      // Vertical corrugated metal rib lines
      for (let x = 0; x < size; x += 8) {
        ctxM.fillStyle = 'rgba(255,255,255,0.08)';
        ctxM.fillRect(x, 0, 2, size);
        ctxM.fillStyle = 'rgba(0,0,0,0.09)';
        ctxM.fillRect(x + 4, 0, 2, size);
        ctxB.fillStyle = '#e8e8e8';
        ctxB.fillRect(x, 0, 3, size);
        ctxB.fillStyle = '#a0a0a0';
        ctxB.fillRect(x + 4, 0, 3, size);
      }
      // Horizontal steel girt trim & upper clerestory ribbon windows
      for (let r = 0; r < rows; r++) {
        const y0 = r * cellH;
        ctxM.fillStyle = '#8b97a4';
        ctxM.fillRect(0, y0, size, 6);
        const wy = y0 + cellH * 0.22;
        const wh = cellH * 0.28;
        for (let c = 0; c < cols; c++) {
          const wx = c * cellW + 5;
          const ww = cellW - 10;
          ctxM.fillStyle = '#2d4152';
          ctxM.fillRect(wx, wy, ww, wh);
          ctxR.fillStyle = '#282828';
          ctxR.fillRect(wx, wy, ww, wh);
          ctxB.fillStyle = '#555555';
          ctxB.fillRect(wx, wy, ww, wh);
          if (hash2D(c, r, 91) > 0.48) {
            ctxE.fillStyle = '#cfe8ff';
            ctxE.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
          }
        }
      }
    } else {
      // Floor spandrel bands & vertical pilasters
      for (let r = 0; r < rows; r++) {
        const y0 = r * cellH;
        // Horizontal cornice / spandrel shadow line
        ctxM.fillStyle = style === 'glass' ? '#25384a' : 'rgba(60, 68, 76, 0.22)';
        ctxM.fillRect(0, y0, size, style === 'glass' ? Math.max(8, cellH * 0.22) : 5);
        ctxB.fillStyle = '#eeeeee';
        ctxB.fillRect(0, y0, size, 4);

        for (let c = 0; c < cols; c++) {
          const x0 = c * cellW;
          const padX = style === 'glass' ? 3 : style === 'resHigh' ? 8 : 10;
          const padTop = style === 'glass' ? cellH * 0.24 : style === 'resHigh' ? 9 : 11;
          const padBot = style === 'glass' ? 4 : style === 'resHigh' ? 9 : 12;
          const wx = x0 + padX;
          const wy = y0 + padTop;
          const ww = cellW - padX * 2;
          const wh = cellH - padTop - padBot;

          const rnd = hash2D(c + 13, r + 29, style.length * 19);
          const rnd2 = hash2D(c + 53, r + 71, style.length * 37);

          // Window glass gradient (bright daytime sky reflection top -> deep interior bottom)
          const grad = ctxM.createLinearGradient(wx, wy, wx, wy + wh);
          if (style === 'glass') {
            const tint = Math.round(rnd * 24);
            grad.addColorStop(0, `rgb(${124 + tint}, ${164 + tint}, ${196 + tint})`);
            grad.addColorStop(0.55, `rgb(${78 + tint}, ${112 + tint}, ${142 + tint})`);
            grad.addColorStop(1, `rgb(${48 + tint}, ${74 + tint}, ${98 + tint})`);
          } else {
            grad.addColorStop(0, '#7290aa');
            grad.addColorStop(0.45, '#465e74');
            grad.addColorStop(1, '#2f4254');
          }
          ctxM.fillStyle = grad;
          ctxM.fillRect(wx, wy, ww, wh);

          // Subtle interior blinds / curtain variation
          if (rnd > 0.62) {
            ctxM.fillStyle = 'rgba(220, 232, 245, 0.20)';
            ctxM.fillRect(wx + 2, wy + 2, ww - 4, wh * (0.25 + rnd2 * 0.35));
          }

          // Recessed residential balcony rail / window mullions
          ctxM.strokeStyle = style === 'glass' ? '#70879c' : '#535c66';
          ctxM.lineWidth = style === 'glass' ? 1.5 : 2;
          ctxM.strokeRect(wx, wy, ww, wh);
          if (style === 'resHigh') {
            // Center vertical mullion + lower balcony railing bar
            ctxM.fillStyle = '#64707c';
            ctxM.fillRect(wx + ww * 0.5 - 1, wy, 2, wh);
            ctxM.fillStyle = 'rgba(215, 222, 230, 0.45)';
            ctxM.fillRect(wx, wy + wh * 0.68, ww, 3);
          } else if (style === 'urbanMid') {
            ctxM.fillStyle = '#5c6670';
            ctxM.fillRect(wx + ww * 0.5 - 1, wy, 2, wh);
            // Window sill highlight
            ctxM.fillStyle = '#e5e0d8';
            ctxM.fillRect(wx - 2, wy + wh, ww + 4, 3);
          }

          // Glossy glass roughness & recessed bump
          ctxR.fillStyle = style === 'glass' ? '#1c1c1c' : '#262626';
          ctxR.fillRect(wx, wy, ww, wh);
          ctxB.fillStyle = '#484848';
          ctxB.fillRect(wx, wy, ww, wh);

          // Night-time interior emissive map (~32-40% lit rooms with varied brightness & color temperatures)
          const litChance = style === 'glass' ? 0.38 : 0.30;
          if (rnd2 < litChance) {
            const temp = hash2D(c * 7 + 3, r * 11 + 5, 101);
            const dim = hash2D(c * 13 + 7, r * 17 + 11, 211);
            const alpha = (0.48 + dim * 0.52).toFixed(2);
            if (style === 'glass') {
              ctxE.fillStyle =
                temp > 0.55
                  ? `rgba(255,238,200,${alpha})`
                  : temp > 0.2
                    ? `rgba(195,225,255,${alpha})`
                    : `rgba(255,205,138,${alpha})`;
            } else {
              ctxE.fillStyle =
                temp > 0.65
                  ? `rgba(255,216,146,${alpha})`
                  : temp > 0.25
                    ? `rgba(255,188,104,${alpha})`
                    : `rgba(218,234,255,${alpha})`;
            }
            const inset = 3;
            ctxE.fillRect(wx + inset, wy + inset, ww - inset * 2, wh - inset * 2);
            // Subtle dim mullion silhouette across lit glass
            ctxE.fillStyle = 'rgba(0,0,0,0.5)';
            ctxE.fillRect(wx + ww * 0.5 - 1, wy, 2, wh);
          }
        }
      }
    }

    const toTex = (canvas, isColor) => {
      const tex = new THREE.CanvasTexture(canvas);
      if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = 4;
      return tex;
    };

    return {
      map: toTex(cMap, true),
      roughnessMap: toTex(cRough, false),
      bumpMap: toTex(cBump, false),
      emissiveMap: toTex(cEmis, true),
    };
  }

  /** Synthesizes realistic rooftop textures (parapet frame, membrane/gravel, skylights, HVAC pads, corrugated steel). */
  _makeRoofTexture(kind) {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    if (kind === 'corrugated') {
      ctx.fillStyle = '#dde5ee';
      ctx.fillRect(0, 0, size, size);
      for (let y = 0; y < size; y += 8) {
        ctx.fillStyle = 'rgba(255,255,255,0.16)';
        ctx.fillRect(0, y, size, 2);
        ctx.fillStyle = 'rgba(0,0,0,0.12)';
        ctx.fillRect(0, y + 4, size, 2);
      }
      // Subtle translucent skylight strips on factory roof
      ctx.fillStyle = 'rgba(245, 250, 255, 0.42)';
      ctx.fillRect(36, 20, 22, size - 40);
      ctx.fillRect(size - 58, 20, 22, size - 40);
    } else {
      ctx.fillStyle = kind === 'dark' ? '#8c97a4' : '#ced4da';
      ctx.fillRect(0, 0, size, size);

      // Gravel / tar membrane weathering
      for (let i = 0; i < 1200; i++) {
        const x = hash2D(i, 3, 19) * size;
        const y = hash2D(i, 7, 29) * size;
        const v = hash2D(i, 13, 31) > 0.5 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.07)';
        ctx.fillStyle = v;
        ctx.fillRect(x, y, 3, 3);
      }

      // Parapet inner border shadow
      ctx.strokeStyle = kind === 'dark' ? '#636e7b' : '#9aa3ad';
      ctx.lineWidth = 10;
      ctx.strokeRect(5, 5, size - 10, size - 10);
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 3;
      ctx.strokeRect(12, 12, size - 24, size - 24);

      // Rooftop HVAC vent grilles & maintenance walkways
      ctx.fillStyle = kind === 'dark' ? '#6e7a87' : '#aeb6bf';
      ctx.fillRect(42, 46, 52, 34);
      ctx.fillRect(156, 162, 48, 36);
      ctx.fillStyle = '#47525e';
      ctx.fillRect(48, 52, 40, 22);
      ctx.fillRect(162, 168, 36, 24);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  // =========================================================================
  // ICONIC REAL-WORLD BEIJING 3D LANDMARKS
  // =========================================================================

  _clearLandmarks() {
    while (this.landmarksGroup.children.length > 0) {
      const child = this.landmarksGroup.children[0];
      this.landmarksGroup.remove(child);
      child.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => m.dispose());
        }
      });
    }
    this.beaconMats = [];
    this._landmarkEntries = [];
    // Keep only shared archetype wall materials in nightEmissiveMaterials
    if (this.archetypes) {
      this.nightEmissiveMaterials = [
        this.archetypes.glass.materials[0],
        this.archetypes.resHigh.materials[0],
        this.archetypes.urbanMid.materials[0],
        this.archetypes.industrial.materials[0],
      ];
      this.envReflectiveMaterials = [
        this.archetypes.glass.materials[0],
        this.archetypes.glass.materials[1],
        this.archetypes.resHigh.materials[0],
        this.archetypes.resHigh.materials[1],
        this.archetypes.urbanMid.materials[0],
        this.archetypes.industrial.materials[0],
        this.archetypes.industrial.materials[1],
      ];
    }
  }

  _buildLandmarks(defaultElevM) {
    this._clearLandmarks();
    const buildSeq = ++this._landmarkBuildSeq;

    const addBeacon = (parent, x, y, z, radius = 2.6) => {
      const bMat = new THREE.MeshBasicMaterial({ color: 0xff2233 });
      const bMesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 8, 8), bMat);
      bMesh.position.set(x, y, z);
      parent.add(bMesh);
      this.beaconMats.push(bMat);
    };

    const makeLandmarkGlassMat = (colorHex, emissiveHex, metalness = 0.35) => {
      const m = new THREE.MeshPhysicalMaterial({
        color: colorHex,
        roughness: 0.22,
        metalness: Math.min(metalness, 0.42),
        clearcoat: 0.85,
        clearcoatRoughness: 0.10,
        envMap: this._envMap,
        envMapIntensity: 1.15,
        emissive: new THREE.Color(emissiveHex),
        emissiveIntensity: this._currentTimeOfDay === 'night' ? 1.35 : this._currentTimeOfDay === 'dusk' ? 0.58 : 0.0,
      });
      this.nightEmissiveMaterials.push(m);
      this.envReflectiveMaterials.push(m);
      return m;
    };

    for (const lm of LANDMARKS) {
      const xz = this.projection.latLonToXZ(lm.lat, lm.lon);
      // Skip if landmark is too far from current airport (> 120 km)
      if (Math.hypot(xz.x, xz.z) > 120000) continue;

      const g = new THREE.Group();
      g.name = `Landmark_${lm.id}`;
      g.position.set(xz.x, defaultElevM + (lm.groundOffset ?? -2), xz.z);

      if (lm.id === 'china_zun') {
        // 中国尊 CITIC Tower (528m) — iconic concave waisted silhouette tapering inward then flaring at crown
        const glassMat = makeLandmarkGlassMat(0x88b4d4, 0x3b6084, 0.72);
        const ribMat = new THREE.MeshStandardMaterial({ color: 0xd8e2ec, roughness: 0.4, metalness: 0.55 });
        const tiers = [
          { y0: 0, h: 110, w0: 78, w1: 62 },
          { y0: 110, h: 160, w0: 62, w1: 54 },
          { y0: 270, h: 170, w0: 54, w1: 60 },
          { y0: 440, h: 88, w0: 60, w1: 69 },
        ];
        for (const t of tiers) {
          const seg = new THREE.Mesh(new THREE.CylinderGeometry(t.w1 * 0.62, t.w0 * 0.62, t.h, 4), glassMat);
          seg.position.y = t.y0 + t.h * 0.5;
          seg.rotation.y = Math.PI / 4;
          g.add(seg);
        }
        const crown = new THREE.Mesh(new THREE.BoxGeometry(66, 16, 66), ribMat);
        crown.position.y = 522;
        g.add(crown);
        addBeacon(g, -28, 534, -28, 3.2);
        addBeacon(g, 28, 534, 28, 3.2);
      } else if (lm.id === 'cctv_hq') {
        // 央视总部大楼 CCTV HQ (234m) — iconic twin leaning towers + cantilevered top bridge
        const cctvMat = makeLandmarkGlassMat(0x748ea6, 0x3d556e, 0.68);
        const leg1 = new THREE.Mesh(new THREE.BoxGeometry(38, 225, 44), cctvMat);
        leg1.position.set(-46, 110, 0);
        leg1.rotation.z = -0.11;
        const leg2 = new THREE.Mesh(new THREE.BoxGeometry(38, 200, 44), cctvMat);
        leg2.position.set(44, 98, 22);
        leg2.rotation.z = 0.09;
        const bridge = new THREE.Mesh(new THREE.BoxGeometry(126, 46, 56), cctvMat);
        bridge.position.set(-2, 206, 10);
        const podium = new THREE.Mesh(new THREE.BoxGeometry(132, 32, 84), cctvMat);
        podium.position.set(0, 16, 10);
        g.add(podium, leg1, leg2, bridge);
        addBeacon(g, -54, 235, 10, 2.8);
        addBeacon(g, 52, 235, 10, 2.8);
      } else if (lm.id === 'cwt_a' || lm.id === 'cwt_b') {
        // 国贸三期 A/B 座 (330m / 296m) — sleek tapered fluted skyscrapers
        const H = lm.heightM;
        const mat = makeLandmarkGlassMat(0x9dc2dc, 0x456b8c, 0.72);
        const body = new THREE.Mesh(new THREE.BoxGeometry(52, H * 0.88, 52), mat);
        body.position.y = H * 0.44;
        const crown = new THREE.Mesh(new THREE.BoxGeometry(44, H * 0.12, 44), mat);
        crown.position.y = H * 0.94;
        g.add(body, crown);
        addBeacon(g, 0, H + 5, 0, 2.8);
      } else if (lm.id === 'wangjing_soho') {
        // 望京 SOHO — 3 curved sculpted white/glass pebble towers (only 12km SW of ZBAA!)
        const sohoMat = makeLandmarkGlassMat(0xe2e8f0, 0x627d98, 0.42);
        const specs = [
          { x: 0, z: 0, r: 28, h: 200 },
          { x: -68, z: 36, r: 22, h: 127 },
          { x: 64, z: 42, r: 21, h: 118 },
        ];
        for (const s of specs) {
          const tower = new THREE.Mesh(new THREE.CylinderGeometry(s.r * 0.55, s.r, s.h, 16), sohoMat);
          tower.scale.set(1.25, 1, 0.72);
          tower.position.set(s.x, s.h * 0.5, s.z);
          g.add(tower);
        }
        addBeacon(g, 0, 205, 0, 2.6);
      } else if (lm.id === 'olympic_tower') {
        // 北京奥林匹克塔 (246m) — 5 clustered observation shafts with circular crown decks
        const steelMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35, metalness: 0.6 });
        const podMat = makeLandmarkGlassMat(0x60a5fa, 0x2563eb, 0.75);
        const shafts = [
          { x: 0, z: 0, h: 246, r: 16 },
          { x: 24, z: 8, h: 214, r: 13 },
          { x: -22, z: 12, h: 206, r: 13 },
          { x: 10, z: -22, h: 196, r: 12 },
          { x: -16, z: -18, h: 186, r: 12 },
        ];
        for (const s of shafts) {
          const col = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 5.2, s.h, 10), steelMat);
          col.position.set(s.x, s.h * 0.5, s.z);
          const deck = new THREE.Mesh(new THREE.CylinderGeometry(s.r, s.r * 0.85, 11, 16), podMat);
          deck.position.set(s.x, s.h - 4, s.z);
          g.add(col, deck);
        }
        addBeacon(g, 0, 254, 0, 2.8);
      } else if (lm.id === 'central_tv') {
        // 中央广播电视塔 (405m) — slender spire + observation pod
        const concreteMat = new THREE.MeshStandardMaterial({ color: 0xdbe2ea, roughness: 0.5, metalness: 0.2 });
        const podMat = makeLandmarkGlassMat(0xf59e0b, 0xb45309, 0.5);
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(7, 15, 250, 14), concreteMat);
        shaft.position.y = 125;
        const pod = new THREE.Mesh(new THREE.CylinderGeometry(24, 18, 26, 16), podMat);
        pod.position.y = 242;
        const spire = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 5.5, 155, 10), concreteMat);
        spire.position.y = 327;
        g.add(shaft, pod, spire);
        addBeacon(g, 0, 408, 0, 3.0);
      } else if (lm.id === 'burj_khalifa') {
        // 哈利法塔 Burj Khalifa (828m, Dubai) — Handcrafted Blender 3D Model (Y-shaped spiraling tiers + 243m telescopic spire)
        // Pulsing HDR red aviation obstruction beacons atop 828m spire & mid-spire tiers
        addBeacon(g, 0, 829.5, 0, 3.6);
        addBeacon(g, 0, 757.5, 0, 2.8);
        addBeacon(g, 0, 640.0, 0, 2.8);
        for (const azDeg of [65, 185, 305]) {
          const a = azDeg * DEG2RAD;
          addBeacon(g, Math.sin(a) * 14, 586.0, -Math.cos(a) * 14, 2.4);
        }

        const tod = this._currentTimeOfDay;
        this.gltfLoader.load(
          './model/Burj_Khalifa_hq.glb',
          (gltf) => {
            if (buildSeq !== this._landmarkBuildSeq) return;
            const burjRoot = gltf.scene;
            burjRoot.name = 'Burj_Khalifa_HQ_Model';
            burjRoot.traverse((obj) => {
              if (!obj.isMesh || !obj.material) return;
              obj.castShadow = true;
              obj.receiveShadow = true;
              const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
              for (const m of mats) {
                if (m.name === 'BURJ_CurtainGlass') {
                  m.userData.customGlow = true;
                  m.userData.dayEmissive = 0.06;
                  m.userData.duskEmissive = 0.68;
                  m.userData.nightEmissive = 1.42;
                  m.emissiveIntensity =
                    tod === 'night' ? 1.42 : tod === 'dusk' || tod === 'dawn' ? 0.68 : 0.06;
                  m.envMap = this._envMap;
                  m.envMapIntensity = 1.25;
                  this.nightEmissiveMaterials.push(m);
                  this.envReflectiveMaterials.push(m);
                } else if (m.name === 'BURJ_CrownLight') {
                  m.userData.customGlow = true;
                  m.userData.dayEmissive = 0.35;
                  m.userData.duskEmissive = 1.65;
                  m.userData.nightEmissive = 2.85;
                  m.emissiveIntensity =
                    tod === 'night' ? 2.85 : tod === 'dusk' || tod === 'dawn' ? 1.65 : 0.35;
                  this.nightEmissiveMaterials.push(m);
                } else if (m.name === 'BURJ_TitaniumSteel' || m.name === 'BURJ_Mechanical') {
                  m.envMap = this._envMap;
                  m.envMapIntensity = 1.15;
                  this.envReflectiveMaterials.push(m);
                }
                m.needsUpdate = true;
              }
            });
            g.add(burjRoot);
          },
          undefined,
          (err) => {
            console.warn('[CityBuildingsManager] Failed to load Burj_Khalifa_hq.glb:', err);
          },
        );
      } else if (
        lm.id === 'giza_khufu' ||
        lm.id === 'giza_khafre' ||
        lm.id === 'giza_menkaure' ||
        lm.id === 'giza_sphinx'
      ) {
        const gizaModels = {
          giza_khufu: './model/Giza_Khufu_hq.glb',
          giza_khafre: './model/Giza_Khafre_hq.glb',
          giza_menkaure: './model/Giza_Menkaure_hq.glb',
          giza_sphinx: './model/Giza_Sphinx_hq.glb',
        };
        const glbUrl = gizaModels[lm.id];
        const tod = this._currentTimeOfDay;
        const litStoneMats = new Set([
          'GIZA_Limestone',
          'GIZA_TuraCasing',
          'GIZA_AswanGranite',
          'SPHINX_Bedrock',
          'SPHINX_Face',
          'SPHINX_Nemes',
          'SPHINX_DreamStele',
        ]);
        this.gltfLoader.load(
          glbUrl,
          (gltf) => {
            if (buildSeq !== this._landmarkBuildSeq) return;
            const root = gltf.scene;
            root.name = `${lm.id}_HQ_Model`;
            root.traverse((obj) => {
              if (!obj.isMesh || !obj.material) return;
              obj.castShadow = true;
              obj.receiveShadow = true;
              const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
              for (const m of mats) {
                if (litStoneMats.has(m.name)) {
                  // Iconic Giza Sound & Light Show warm golden desert floodlighting at dusk & night!
                  if (m.emissive) m.emissive.setHex(0xffb454);
                  m.userData.customGlow = true;
                  m.userData.dayEmissive = 0.0;
                  m.userData.duskEmissive = 0.14;
                  m.userData.nightEmissive = 0.34;
                  m.emissiveIntensity =
                    tod === 'night' ? 0.34 : tod === 'dusk' || tod === 'dawn' ? 0.14 : 0.0;
                  m.envMap = this._envMap;
                  m.envMapIntensity = 0.42;
                  this.nightEmissiveMaterials.push(m);
                  this.envReflectiveMaterials.push(m);
                }
                m.needsUpdate = true;
              }
            });
            g.add(root);
          },
          undefined,
          (err) => {
            console.warn(`[CityBuildingsManager] Failed to load ${glbUrl}:`, err);
          },
        );
      }

      this.landmarksGroup.add(g);
      this._landmarkEntries.push({
        mesh: g,
        lat: lm.lat,
        lon: lm.lon,
        settled: false,
        maxVisDist: lm.maxVisDist || 58000,
        groundOffset: lm.groundOffset ?? -2,
        exclusionRadiusM: lm.exclusionRadiusM || 190,
      });
    }
  }
}
