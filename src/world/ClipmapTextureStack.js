import * as THREE from 'three/webgpu';
import { latLonToTile, tileBounds, clamp } from './geo.js';

/**
 * Fast IEEE 754 float32 -> float16 bit encoder (zero external dependencies, WebGPU rgba16float compliant).
 */
const _f32View = new Float32Array(1);
const _u32View = new Uint32Array(_f32View.buffer);

export function floatToHalf(val) {
  if (!Number.isFinite(val)) return 0;
  _f32View[0] = val;
  const x = _u32View[0];
  const sign = (x >>> 16) & 0x8000;
  let exp = ((x >>> 23) & 0xff) - 127 + 15;
  let mant = x & 0x007fffff;

  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = (mant | 0x00800000) >>> (1 - exp);
    return sign | ((mant + 0x00001000) >>> 13);
  }
  if (exp >= 31) {
    return sign | 0x7bff; // clamp to max finite half-float (65504)
  }
  return sign | (exp << 10) | ((mant + 0x00001000) >>> 13);
}

const HALF_ZERO = floatToHalf(0.0);
const HALF_HALF = floatToHalf(0.5);
const HALF_ONE = floatToHalf(1.0);

const ONLINE_TERRARIUM_URL = (z, x, y) =>
  `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
const ONLINE_ESRI_SAT_URL = (z, x, y) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;

function resolveLocalUrl(relPath) {
  try {
    if (typeof window !== 'undefined' && window.location) {
      return new URL(relPath, window.location.href).href;
    }
  } catch (_) {}
  return relPath;
}

/**
 * Main-thread fallback Valley Cavity AO baker (used only if OffscreenCanvas/Worker is unavailable).
 */
function bakeValleyCavityAOFallback(elev, z, centerLatDeg) {
  const out = new Uint8Array(65536);
  const cosLat = Math.max(0.25, Math.cos((centerLatDeg * Math.PI) / 180));
  const pixelM = (156543.03392 * cosLat) / Math.pow(2, z);
  const invNorm = 1.0 / Math.max(12.0, pixelM * 3.4);
  const r1 = 3;
  const r2 = 9;
  for (let y = 0; y < 256; y++) {
    const row = y * 256;
    const yM1 = Math.max(0, y - r1) * 256;
    const yP1 = Math.min(255, y + r1) * 256;
    const yM2 = Math.max(0, y - r2) * 256;
    const yP2 = Math.min(255, y + r2) * 256;
    for (let x = 0; x < 256; x++) {
      const h = elev[row + x];
      const xM1 = Math.max(0, x - r1);
      const xP1 = Math.min(255, x + r1);
      const xM2 = Math.max(0, x - r2);
      const xP2 = Math.min(255, x + r2);
      const mean1 = (elev[row + xM1] + elev[row + xP1] + elev[yM1 + x] + elev[yP1 + x]) * 0.25;
      const mean2 = (elev[row + xM2] + elev[row + xP2] + elev[yM2 + x] + elev[yP2 + x]) * 0.25;
      const rel = (h - mean1) * 0.45 + (h - mean2) * 0.55;
      const scaled = rel * invNorm;
      const curved = scaled / (1.0 + Math.abs(scaled));
      out[row + x] = Math.round(clamp(0.5 + curved * 0.5, 0, 1) * 255);
    }
  }
  return out;
}

/**
 * Layer 2 Upgraded Three-Tier Nested World-Aligned GPU Clipmap Texture Pyramid (Near / Mid / Far).
 *
 * Architecture:
 *  - Dedicated 2-Worker async decode pool (`terrainDecodeWorker.js`) offloads Terrarium PNG & Esri JPEG
 *    fetching/decoding + Valley Cavity AO pre-baking off the main thread
 *  - Transparent IndexedDB persistent cache for online-streamed tiles (z=6..15), with 100% offline-first
 *    priority for local North China & Shandong tiles (`./terrain/elevation` & `./terrain/satellite`)
 *  - High-resolution persistent GPU Atlas Rings (zero mid-flight disposal on quality switch):
 *      Tier 0 (Near): 12 km x 12 km, 1024x1024 RGBA16Float DEM (11.7 m/px) + 4096x4096 Sat (2.93 m/px)
 *      Tier 1 (Mid) : 72 km x 72 km, 1024x1024 RGBA16Float DEM (70 m/px)   + 2048x2048 Sat
 *      Tier 2 (Far) : 380 km x 380 km, 512x512 RGBA16Float DEM             + 2048x2048 Sat
 *  - DEM rgba16float channel layout (flipY = false on BOTH DEM & Sat for WGSL/WebGL2 parity):
 *      R = visualElevM - baseElevM  (sub-mm precision near airport, smooth peaks, open-sea recess)
 *      G = cavityAo (0..1)          (pre-baked multi-scale Valley Cavity AO: 0.5=flat, <0.5=valley, >0.5=ridge)
 *      B = flattenBlend (0..1)      (airport runway/apron mask)
 *      A = validMask (0..1)         (1.0 where real DEM data is populated)
 *  - Strict per-frame stamp & GPU upload budget to guarantee butter-smooth 60 FPS streaming
 */
export class ClipmapTextureStack {
  constructor(projection, availableMap, options = {}) {
    this.projection = projection;
    this.available = availableMap;

    this.maxAnisotropy = options.maxAnisotropy || 8;
    this.waterEnabled = options.waterEnabled ?? true;
    this.defaultElevM = options.defaultElevM ?? 35;
    this.onlineStreaming = options.onlineStreaming ?? true;
    this.flattenZones = [];

    // High-resolution persistent Atlas dimensions (never recreated mid-flight -> WebGPU-safe!)
    // Tier 0 uses 4096 Sat + 1024 DEM for razor-sharp close/mid detail; Tier 1/2 use fast 2048 Sat + 512 DEM
    // so GPU texture uploads stay lightweight (~75% less upload bandwidth -> silky smooth 60 FPS UI!)
    const nearSatSize = options.nearSatSize || 4096;
    const midSatSize = options.midSatSize || 2048;
    const farSatSize = options.farSatSize || 2048;
    const nearDemSize = options.nearDemSize || 1024;
    const midDemSize = options.midDemSize || 512;
    const farDemSize = options.farDemSize || 512;

    this._satSize = nearSatSize;
    this._demSize = nearDemSize;

    // Tier definitions (Near / Mid / Far) — smooth span progression out to 520 km world coverage
    this.tiers = [
      this._createTier(0, 'near', 22000, nearDemSize, nearSatSize, [10, 11, 12, 13, 14, 15]),
      this._createTier(1, 'mid', 96000, midDemSize, midSatSize, [8, 9, 10, 11, 12, 13]),
      this._createTier(2, 'far', 520000, farDemSize, farSatSize, [6, 7, 8, 9, 10]),
    ];

    // LRU cache of decoded tiles:
    // key "z/x/y" -> { z, x, y, key, bounds, elev: Float32Array(65536), cavityAo: Uint8Array(65536), satImg, isOffline, lastUsed }
    this.tileDataCache = new Map();
    this.inflightTiles = new Map();
    this._failedUntil = new Map();
    this._maxCacheSize = 720;
    this._consecutiveOnlineErrors = 0;
    this._onlineBackoffUntil = 0;

    // Reusable 256x256 main-thread canvas (fallback only if Worker/OffscreenCanvas unavailable)
    this._decodeCanvas = null;
    this._decodeCtx = null;

    // Worker pool (2 dedicated ES module workers)
    this._workers = [];
    this._workerJobId = 1;
    this._workerNextIdx = 0;
    this._pendingWorkerJobs = new Map();
    this._initWorkerPool();

    // Decoded-tile staging queue for frame-budgeted stamping & GPU texture upload
    this._readyToStampQueue = [];
    this._generation = 0;
    this._lastUploadMs = [0, 0, 0];
    this._dirtyTiers = new Set();

    // Telemetry counters for diagnostics & browser verification
    this._stats = {
      tilesDecodedWorker: 0,
      tilesDecodedMain: 0,
      tilesFromIdbCache: 0,
      tilesOnlineFetched: 0,
      tilesOfflineFetched: 0,
      uploadCount: 0,
    };

    // CityBuildingsManager compatibility tracking (North China offline urban tiles)
    this.onCityTileReady = null;
    this.onCityTileVisibility = null;
    this._emittedCityTiles = new Set();
    this._activeCityKeys = new Set();
    this._lastCityUpdatePos = new THREE.Vector3(1e9, 0, 1e9);

    // Concurrent fetch queue (prioritizes coarse base tiles first, then nearest fine tiles)
    this._fetchQueue = [];
    this._queuedKeys = new Set();
    this._activeFetches = 0;
    this._maxConcurrentFetches = 8;
  }

  _initWorkerPool() {
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') {
      return;
    }
    const poolSize = 3;
    for (let i = 0; i < poolSize; i++) {
      try {
        const w = new Worker(new URL('./terrainDecodeWorker.js', import.meta.url), {
          type: 'module',
        });
        w.onmessage = (ev) => this._onWorkerMessage(ev.data);
        w.onerror = (err) => {
          console.warn('Terrain decode worker error (falling back if needed):', err?.message || err);
        };
        this._workers.push(w);
      } catch (err) {
        console.warn('Could not spawn terrain decode worker, using main-thread fallback:', err);
        this._workers.length = 0;
        break;
      }
    }
  }

  _onWorkerMessage(msg) {
    if (!msg || !msg.id) return;
    const pending = this._pendingWorkerJobs.get(msg.id);
    if (!pending) {
      if (msg.satBitmap && typeof msg.satBitmap.close === 'function') {
        msg.satBitmap.close();
      }
      return;
    }
    this._pendingWorkerJobs.delete(msg.id);
    if (msg.type === 'tileDecoded') {
      pending.resolve(msg);
    } else {
      pending.reject(new Error(msg.error || 'Worker decode failed'));
    }
  }

  _createTier(index, name, spanM, demSize, satSize, zoomLadder) {
    const demPixels = demSize * demSize;
    const demHalfData = new Uint16Array(demPixels * 4);
    for (let i = 0; i < demPixels; i++) {
      const o = i * 4;
      demHalfData[o] = HALF_ZERO;
      demHalfData[o + 1] = HALF_HALF; // neutral cavity AO = 0.5
      demHalfData[o + 2] = HALF_ZERO;
      demHalfData[o + 3] = HALF_ZERO; // validMask = 0 until populated
    }

    const demTex = new THREE.DataTexture(
      demHalfData,
      demSize,
      demSize,
      THREE.RGBAFormat,
      THREE.HalfFloatType,
    );
    // CRITICAL: flipY = false on BOTH DataTexture and CanvasTexture guarantees row 0 = North (minZ) = uv.y 0.0
    // identically across WebGPU (WGSL) and WebGL2 backends!
    demTex.flipY = false;
    demTex.wrapS = THREE.ClampToEdgeWrapping;
    demTex.wrapT = THREE.ClampToEdgeWrapping;
    demTex.magFilter = THREE.LinearFilter;
    demTex.minFilter = THREE.LinearFilter;
    demTex.generateMipmaps = false;
    demTex.needsUpdate = true;

    const satCanvas = document.createElement('canvas');
    satCanvas.width = satSize;
    satCanvas.height = satSize;
    const satCtx = satCanvas.getContext('2d', { alpha: false });
    satCtx.fillStyle = '#4e5d4a';
    satCtx.fillRect(0, 0, satSize, satSize);

    const satTex = new THREE.CanvasTexture(satCanvas);
    satTex.flipY = false;
    satTex.colorSpace = THREE.SRGBColorSpace;
    satTex.wrapS = THREE.ClampToEdgeWrapping;
    satTex.wrapT = THREE.ClampToEdgeWrapping;
    satTex.magFilter = THREE.LinearFilter;
    satTex.minFilter = THREE.LinearMipmapLinearFilter;
    satTex.generateMipmaps = true;
    satTex.anisotropy = this.maxAnisotropy;
    satTex.needsUpdate = true;

    return {
      index,
      name,
      spanM,
      halfSpanM: spanM * 0.5,
      demSize,
      satSize,
      zoomLadder,
      centerX: 1e9,
      centerZ: 1e9,
      gpuCenterX: 1e9,
      gpuCenterZ: 1e9,
      initialized: false,
      demHalfData,
      demPhysElev: new Float32Array(demPixels),
      demZoomStamp: new Uint8Array(demPixels),
      satTileZoomStamped: new Map(),
      demTex,
      satCanvas,
      satCtx,
      satTex,
      needsDemUpload: false,
      needsSatUpload: false,
    };
  }

  hasOfflineTile(z, x, y) {
    const set = this.available.get(z);
    return set ? set.has(`${x}/${y}`) : false;
  }

  hasTile(z, x, y) {
    return this.hasOfflineTile(z, x, y);
  }

  _canUseOnlineStreaming() {
    if (!this.onlineStreaming) return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    if (performance.now() < this._onlineBackoffUntil) return false;
    return true;
  }

  setOnlineStreaming(enabled) {
    this.onlineStreaming = Boolean(enabled);
    if (this.onlineStreaming) {
      this._consecutiveOnlineErrors = 0;
      this._onlineBackoffUntil = 0;
    }
  }

  isFinestAvailable(z, x, y) {
    if (z >= 14) return true;
    const cx0 = x * 2;
    const cy0 = y * 2;
    return !(
      this.hasOfflineTile(z + 1, cx0, cy0) &&
      this.hasOfflineTile(z + 1, cx0 + 1, cy0) &&
      this.hasOfflineTile(z + 1, cx0, cy0 + 1) &&
      this.hasOfflineTile(z + 1, cx0 + 1, cy0 + 1)
    );
  }

  setAnisotropy(aniso) {
    // Keep live WebGPU GPUSampler stable after initial creation to avoid mid-flight bind-group invalidation
    this.maxAnisotropy = aniso;
    for (const t of this.tiers) {
      if (!t.initialized && t.satTex.anisotropy !== aniso) {
        t.satTex.anisotropy = aniso;
      }
    }
  }

  setWaterEnabled(enabled) {
    if (this.waterEnabled === Boolean(enabled)) return;
    this.waterEnabled = Boolean(enabled);
    for (const t of this.tiers) {
      if (t.initialized) {
        this._recompositeTierFromCache(t);
      }
    }
  }

  resetForAirport(baseElevM, flattenZones) {
    this._generation++;
    this.defaultElevM = baseElevM;
    this.flattenZones = flattenZones || [];
    this._fetchQueue.length = 0;
    this._queuedKeys.clear();
    this._readyToStampQueue.length = 0;
    this._emittedCityTiles.clear();
    this._activeCityKeys.clear();
    this._lastCityUpdatePos.set(1e9, 0, 1e9);

    for (const t of this.tiers) {
      t.centerX = 1e9;
      t.centerZ = 1e9;
      t.gpuCenterX = 1e9;
      t.gpuCenterZ = 1e9;
      t.initialized = false;
      t.demZoomStamp.fill(0);
      t.demPhysElev.fill(baseElevM);
      t.satTileZoomStamped.clear();
      const demPixels = t.demSize * t.demSize;
      for (let i = 0; i < demPixels; i++) {
        const o = i * 4;
        t.demHalfData[o] = HALF_ZERO;
        t.demHalfData[o + 1] = HALF_HALF;
        t.demHalfData[o + 2] = HALF_ZERO;
        t.demHalfData[o + 3] = HALF_ZERO;
      }
      t.satCtx.fillStyle = '#4e5d4a';
      t.satCtx.fillRect(0, 0, t.satSize, t.satSize);
      t.demTex.needsUpdate = true;
      t.satTex.needsUpdate = true;
      t.needsDemUpload = false;
      t.needsSatUpload = false;
    }
    this._dirtyTiers.clear();
  }

  /**
   * Checks whether any tier needs recentering around aircraft-heading-anchored centers (immune to Orbit
   * camera rotation!), drains time-budgeted (<= 3.5 ms/frame) decoded tiles, schedules missing loads,
   * and flushes batched GPU texture uploads smoothly.
   */
  update(focusX, focusZ, playerX, playerZ, force = false, fwdX = 0, fwdZ = -1, altAglM = 0) {
    const agl = Math.max(0, altAglM || 0);
    // Modest aircraft-heading forward bias keeps 360° surroundings well-covered while extending forward range!
    const tierBiases = [
      Math.min(2400, agl * 0.35),
      Math.min(12000, agl * 1.45),
      Math.min(48000, agl * 4.0),
    ];

    for (let i = 0; i < this.tiers.length; i++) {
      const tier = this.tiers[i];
      const tfx = playerX + fwdX * tierBiases[i];
      const tfz = playerZ + fwdZ * tierBiases[i];

      // Snap tier center to 1/8th of tier span with generous hysteresis (0.40 * halfSpan) so small turns
      // or orbiting never cause unnecessary tier recentering or texture churn!
      const snapStep = tier.spanM / 8;
      const targetCX = Math.round(tfx / snapStep) * snapStep;
      const targetCZ = Math.round(tfz / snapStep) * snapStep;
      const recenterThresh = tier.halfSpanM * 0.40;

      const dist = Math.hypot(tfx - tier.centerX, tfz - tier.centerZ);
      if (force || !tier.initialized || dist > recenterThresh) {
        if (!tier.initialized || targetCX !== tier.centerX || targetCZ !== tier.centerZ || force) {
          tier.centerX = targetCX;
          tier.centerZ = targetCZ;
          tier.initialized = true;
          this._recompositeTierFromCache(tier, playerX, playerZ);
          this._scheduleTierTiles(tier, playerX, playerZ);
        }
      }
    }

    // Drain Worker-decoded & recomposite tiles within strict 3.5 ms/frame main-thread time budget!
    this._drainReadyStampQueue(force);

    // Update city building tiles (skipped immediately when no listener is registered)
    this._updateCityBuildingTiles(playerX, playerZ, force);

    // Flush at most 1 dirty tier GPU texture per frame using smart batched cadence
    this.flushUploads(force);
  }

  _drainReadyStampQueue(force = false) {
    if (this._readyToStampQueue.length === 0) return;

    // Strict main-thread time budget (<= 3.5 ms/frame during live flight) guarantees 60 FPS UI responsiveness
    // even when 60+ cached tiles are recompositing after crossing a tier boundary!
    const maxMs = force ? 14.0 : 3.5;
    const tStart = performance.now();
    let count = 0;

    while (this._readyToStampQueue.length > 0) {
      if (count >= 1 && performance.now() - tStart >= maxMs) break;
      const item = this._readyToStampQueue.shift();
      if (item.gen !== this._generation) continue;

      const tileRec = item.tileRec;
      if (item.targetTierIdx != null) {
        const tier = this.tiers[item.targetTierIdx];
        if (tier && tier.initialized) {
          this._stampTileIntoTier(tier, tileRec);
        }
      } else {
        for (let ti = 0; ti < this.tiers.length; ti++) {
          const tier = this.tiers[ti];
          if (!tier.initialized) continue;
          if (!tier.zoomLadder.includes(tileRec.z)) continue;
          this._stampTileIntoTier(tier, tileRec);
        }
      }

      if (tileRec.isOffline && this._activeCityKeys.has(tileRec.key) && !this._emittedCityTiles.has(tileRec.key)) {
        this._emitCityTile(tileRec);
      }

      count++;
      if (!force && count >= 4) break;
    }
  }

  flushUploads(force = false) {
    if (this._dirtyTiers.size === 0) return;
    const now = performance.now();

    if (force) {
      for (const tierIdx of this._dirtyTiers) {
        this._uploadTierNow(tierIdx, now);
      }
      this._dirtyTiers.clear();
      return;
    }

    // Batch uploads smoothly while tiles are actively streaming (prevents repeating 64 MB 4K GPU uploads
    // every 120ms!), then flush promptly once streaming settles so final fine tiles appear crisply!
    const busyStreaming = this._readyToStampQueue.length > 0 || this._activeFetches > 0;
    const order = [2, 1, 0];
    for (let i = 0; i < order.length; i++) {
      const idx = order[i];
      if (!this._dirtyTiers.has(idx)) continue;
      const minIntervalMs = idx === 0 ? (busyStreaming ? 360 : 120) : busyStreaming ? 220 : 90;
      if (now - this._lastUploadMs[idx] < minIntervalMs) continue;

      this._uploadTierNow(idx, now);
      this._dirtyTiers.delete(idx);
      break; // max 1 GPU texture tier upload per frame!
    }
  }

  _uploadTierNow(tierIdx, now) {
    const tier = this.tiers[tierIdx];
    if (!tier) return;
    if (tier.needsDemUpload) {
      tier.demTex.needsUpdate = true;
      tier.needsDemUpload = false;
      this._stats.uploadCount++;
    }
    if (tier.needsSatUpload) {
      tier.satTex.needsUpdate = true;
      tier.needsSatUpload = false;
      this._stats.uploadCount++;
    }
    // Atomically lock GPU UV center to the exact world center just uploaded to GPU!
    tier.gpuCenterX = tier.centerX;
    tier.gpuCenterZ = tier.centerZ;
    this._lastUploadMs[tierIdx] = now;
  }

  /**
   * Computes exact world bounds for a tier and collects tiles covering it across its zoom ladder.
   * Respects offline-first priority and tight distance caps on z=14/z=15 online streaming so queues stay crisp.
   */
  _collectTierTileRequests(tier, playerX = null, playerZ = null) {
    const minX = tier.centerX - tier.halfSpanM;
    const maxX = tier.centerX + tier.halfSpanM;
    const minZ = tier.centerZ - tier.halfSpanM; // North
    const maxZ = tier.centerZ + tier.halfSpanM; // South

    const nw = this.projection.xzToLatLon(minX, minZ);
    const se = this.projection.xzToLatLon(maxX, maxZ);
    const canStream = this._canUseOnlineStreaming();

    const refX = playerX ?? tier.centerX;
    const refZ = playerZ ?? tier.centerZ;

    const requests = [];
    for (let zi = 0; zi < tier.zoomLadder.length; zi++) {
      const z = tier.zoomLadder[zi];
      const maxTileCoord = (1 << z) - 1;
      const tNW = latLonToTile(nw.lat, nw.lon, z);
      const tSE = latLonToTile(se.lat, se.lon, z);
      const x0 = clamp(Math.min(tNW.x, tSE.x), 0, maxTileCoord);
      const x1 = clamp(Math.max(tNW.x, tSE.x), 0, maxTileCoord);
      const y0 = clamp(Math.min(tNW.y, tSE.y), 0, maxTileCoord);
      const y1 = clamp(Math.max(tNW.y, tSE.y), 0, maxTileCoord);

      // Generous radial coverage ensures uniform high-zoom mountain detail well past each tier's feather edge!
      const maxDistForZ =
        tier.index === 0
          ? z >= 15
            ? 3400
            : z === 14
              ? 6800
              : z === 13
                ? 11800
                : 1e9
          : tier.index === 1
            ? z >= 13
              ? 20000
              : z === 12
                ? 44000
                : 1e9
            : z >= 10
              ? 125000
              : 1e9;

      for (let ty = y0; ty <= y1; ty++) {
        for (let tx = x0; tx <= x1; tx++) {
          const isOffline = this.hasOfflineTile(z, tx, ty);
          if (!isOffline && !canStream) continue;

          // Distance-gate ultra-fine tiles (z=14/15 in Near, z=12 in Mid) so bandwidth & VRAM focus around the aircraft
          if (maxDistForZ < 1e8) {
            const b = tileBounds(tx, ty, z);
            const bnw = this.projection.latLonToXZ(b.north, b.west);
            const bse = this.projection.latLonToXZ(b.south, b.east);
            const cx = (bnw.x + bse.x) * 0.5;
            const cz = (bnw.z + bse.z) * 0.5;
            if (Math.hypot(cx - refX, cz - refZ) > maxDistForZ) continue;
          }

          requests.push({ z, x: tx, y: ty, key: `${z}/${tx}/${ty}`, isOffline });
        }
      }
    }
    return requests;
  }

  /**
   * Incrementally recomposites a recentered tier window from already-cached RAM tiles:
   *  - Immediately seeds canvas from coarser tier (< 0.5ms -> zero flicker)
   *  - Enqueues cached tiles into the 3.5 ms/frame time-budgeted stamp queue instead of freezing the main thread!
   */
  _recompositeTierFromCache(tier, playerX = null, playerZ = null) {
    const demPixels = tier.demSize * tier.demSize;
    tier.demZoomStamp.fill(0);
    tier.demPhysElev.fill(this.defaultElevM);
    tier.satTileZoomStamped.clear();

    for (let i = 0; i < demPixels; i++) {
      const o = i * 4;
      tier.demHalfData[o] = HALF_ZERO;
      tier.demHalfData[o + 1] = HALF_HALF;
      tier.demHalfData[o + 2] = HALF_ZERO;
      tier.demHalfData[o + 3] = HALF_ZERO;
    }

    // Seed background from coarser tier immediately (< 0.5ms) so recentering never flashes flat green
    const coarser = this.tiers[tier.index + 1];
    if (coarser && coarser.initialized) {
      const scale = tier.spanM / coarser.spanM;
      const u0 = (tier.centerX - tier.halfSpanM - (coarser.centerX - coarser.halfSpanM)) / coarser.spanM;
      const v0 = (tier.centerZ - tier.halfSpanM - (coarser.centerZ - coarser.halfSpanM)) / coarser.spanM;
      const sx = u0 * coarser.satSize;
      const sy = v0 * coarser.satSize;
      const sw = scale * coarser.satSize;
      const sh = scale * coarser.satSize;
      tier.satCtx.drawImage(coarser.satCanvas, sx, sy, sw, sh, 0, 0, tier.satSize, tier.satSize);
    } else {
      tier.satCtx.fillStyle = '#4e5d4a';
      tier.satCtx.fillRect(0, 0, tier.satSize, tier.satSize);
    }

    // Enqueue all already-cached tiles covering this tier (coarse -> fine) into the time-budgeted stamp queue
    const requests = this._collectTierTileRequests(tier, playerX, playerZ);
    const now = performance.now();
    let queuedAny = false;
    for (let i = 0; i < requests.length; i++) {
      const cached = this.tileDataCache.get(requests[i].key);
      if (cached) {
        cached.lastUsed = now;
        this._readyToStampQueue.push({
          tileRec: cached,
          gen: this._generation,
          targetTierIdx: tier.index,
        });
        queuedAny = true;
      }
    }

    if (queuedAny) {
      this._readyToStampQueue.sort((a, b) => a.tileRec.z - b.tileRec.z);
    } else if (coarser?.initialized) {
      tier.needsDemUpload = true;
      tier.needsSatUpload = true;
      this._dirtyTiers.add(tier.index);
    }
  }

  _scheduleTierTiles(tier, playerX, playerZ) {
    const requests = this._collectTierTileRequests(tier, playerX, playerZ);
    const now = performance.now();

    for (let i = 0; i < requests.length; i++) {
      const req = requests[i];
      if (this.tileDataCache.has(req.key)) continue;
      if (this.inflightTiles.has(req.key) || this._queuedKeys.has(req.key)) continue;
      const failUntil = this._failedUntil.get(req.key) || 0;
      if (now < failUntil) continue;

      const b = tileBounds(req.x, req.y, req.z);
      const nw = this.projection.latLonToXZ(b.north, b.west);
      const se = this.projection.latLonToXZ(b.south, b.east);
      const cx = (nw.x + se.x) * 0.5;
      const cz = (nw.z + se.z) * 0.5;
      const dist = Math.hypot(cx - playerX, cz - playerZ);

      // Coarse base tiles (z <= 10) load FIRST so the entire 380 km world has real DEM + Sat immediately,
      // followed by z=11..14, and finally ultra-sharp z=15 closest to the aircraft!
      const zoomBand = req.z <= 9 ? 0 : req.z === 10 ? 1 : req.z <= 12 ? 2 : req.z <= 14 ? 3 : 4;
      const priority = zoomBand * 1e6 + dist;

      this._queuedKeys.add(req.key);
      this._fetchQueue.push({
        z: req.z,
        x: req.x,
        y: req.y,
        key: req.key,
        isOffline: req.isOffline,
        priority,
        gen: this._generation,
      });
    }

    this._fetchQueue.sort((a, b) => a.priority - b.priority);
    this._pumpFetchQueue();
  }

  _pumpFetchQueue() {
    while (this._activeFetches < this._maxConcurrentFetches && this._fetchQueue.length > 0) {
      const job = this._fetchQueue.shift();
      this._queuedKeys.delete(job.key);
      if (job.gen !== this._generation) continue;
      if (this.tileDataCache.has(job.key) || this.inflightTiles.has(job.key)) continue;
      if (!job.isOffline && !this._canUseOnlineStreaming()) continue;

      this._activeFetches++;
      const p = this._fetchAndDecodeTile(job)
        .catch(() => {})
        .finally(() => {
          this._activeFetches--;
          this.inflightTiles.delete(job.key);
          this._pumpFetchQueue();
        });
      this.inflightTiles.set(job.key, p);
    }
  }

  async _fetchAndDecodeTile(job) {
    const { z, x, y, key, isOffline, gen } = job;
    const b = tileBounds(x, y, z);
    const centerLatDeg = (b.north + b.south) * 0.5;

    try {
      let elev;
      let cavityAo;
      let satImg;
      let fromCache = false;

      if (this._workers.length > 0) {
        const res = await this._decodeViaWorker(z, x, y, key, isOffline, centerLatDeg);
        if (gen !== this._generation) {
          if (res.satBitmap && typeof res.satBitmap.close === 'function') res.satBitmap.close();
          return;
        }
        elev = res.elev;
        cavityAo = res.cavityAo;
        satImg = res.satBitmap;
        fromCache = Boolean(res.fromCache);
        this._stats.tilesDecodedWorker++;
      } else {
        const res = await this._decodeOnMainThread(z, x, y, isOffline, centerLatDeg);
        if (gen !== this._generation) return;
        elev = res.elev;
        cavityAo = res.cavityAo;
        satImg = res.satImg;
        this._stats.tilesDecodedMain++;
      }

      if (isOffline) {
        this._stats.tilesOfflineFetched++;
      } else {
        this._consecutiveOnlineErrors = 0;
        if (fromCache) this._stats.tilesFromIdbCache++;
        else this._stats.tilesOnlineFetched++;
      }

      const tileRec = {
        z,
        x,
        y,
        key,
        bounds: b,
        elev,
        cavityAo,
        satImg,
        isOffline,
        lastUsed: performance.now(),
      };

      this.tileDataCache.set(key, tileRec);
      this._evictLruIfNeeded();

      // Queue for frame-budgeted CPU stamping (sorted coarse -> fine so startup fills immediately!)
      this._readyToStampQueue.push({ tileRec, gen });
      if (this._readyToStampQueue.length > 1) {
        this._readyToStampQueue.sort((a, bItem) => a.tileRec.z - bItem.tileRec.z);
      }

      // If it's a coarse startup tile (z <= 9), immediately drain one slice so initial frame populates rapidly
      if (z <= 9) {
        this._drainReadyStampQueue(false);
        this.flushUploads(false);
      }
    } catch (err) {
      if (!isOffline) {
        this._consecutiveOnlineErrors++;
        if (this._consecutiveOnlineErrors >= 8) {
          // Temporary backoff when user is offline or remote host is unreachable
          this._onlineBackoffUntil = performance.now() + 20000;
          this._consecutiveOnlineErrors = 0;
        }
      }
      this._failedUntil.set(key, performance.now() + (isOffline ? 2500 : 12000));
    }
  }

  _decodeViaWorker(z, x, y, key, isOffline, centerLatDeg) {
    const id = this._workerJobId++;
    const worker = this._workers[this._workerNextIdx % this._workers.length];
    this._workerNextIdx++;

    const elevUrl = isOffline
      ? resolveLocalUrl(`./terrain/elevation/${z}/${x}/${y}.png`)
      : ONLINE_TERRARIUM_URL(z, x, y);
    const satUrl = isOffline
      ? resolveLocalUrl(`./terrain/satellite/${z}/${x}/${y}.jpg`)
      : ONLINE_ESRI_SAT_URL(z, x, y);

    // For online z=15 tiles, AWS Terrarium occasionally caps at z=14 in remote areas:
    // provide automatic z=14 parent quadrant fallback!
    let elevFallbackUrl = null;
    let elevFallbackCacheKey = null;
    let elevFallbackQuadrant = null;
    if (!isOffline && z >= 15) {
      const pz = z - 1;
      const px = x >> 1;
      const py = y >> 1;
      const parentOffline = this.hasOfflineTile(pz, px, py);
      elevFallbackUrl = parentOffline
        ? resolveLocalUrl(`./terrain/elevation/${pz}/${px}/${py}.png`)
        : ONLINE_TERRARIUM_URL(pz, px, py);
      elevFallbackCacheKey = parentOffline ? null : `elev/${pz}/${px}/${py}`;
      elevFallbackQuadrant = { qx: x & 1, qy: y & 1 };
    }

    return new Promise((resolve, reject) => {
      this._pendingWorkerJobs.set(id, { resolve, reject });
      worker.postMessage({
        type: 'decodeTile',
        id,
        key,
        z,
        centerLatDeg,
        elevUrl,
        elevCacheKey: isOffline ? null : `elev/${z}/${x}/${y}`,
        elevUseIdb: !isOffline,
        elevFallbackUrl,
        elevFallbackCacheKey,
        elevFallbackQuadrant,
        satUrl,
        satCacheKey: isOffline ? null : `sat/${z}/${x}/${y}`,
        satUseIdb: !isOffline,
      });
    });
  }

  async _decodeOnMainThread(z, x, y, isOffline, centerLatDeg) {
    if (!this._decodeCanvas) {
      this._decodeCanvas = document.createElement('canvas');
      this._decodeCanvas.width = 256;
      this._decodeCanvas.height = 256;
      this._decodeCtx = this._decodeCanvas.getContext('2d', { willReadFrequently: true });
    }
    const elevUrl = isOffline ? `./terrain/elevation/${z}/${x}/${y}.png` : ONLINE_TERRARIUM_URL(z, x, y);
    const satUrl = isOffline ? `./terrain/satellite/${z}/${x}/${y}.jpg` : ONLINE_ESRI_SAT_URL(z, x, y);
    const [elevImg, satImg] = await Promise.all([this._loadImage(elevUrl), this._loadImage(satUrl)]);

    this._decodeCtx.clearRect(0, 0, 256, 256);
    this._decodeCtx.drawImage(elevImg, 0, 0, 256, 256);
    const rgba = this._decodeCtx.getImageData(0, 0, 256, 256).data;
    const elev = new Float32Array(65536);
    for (let i = 0; i < 65536; i++) {
      const p = i * 4;
      let h = rgba[p] * 256 + rgba[p + 1] + rgba[p + 2] / 256 - 32768;
      if (!Number.isFinite(h) || h < -420) h = 0;
      elev[i] = h;
    }
    const cavityAo = bakeValleyCavityAOFallback(elev, z, centerLatDeg);
    return { elev, cavityAo, satImg };
  }

  _evictLruIfNeeded() {
    if (this.tileDataCache.size <= this._maxCacheSize) return;
    const pinnedKeys = new Set();
    for (let i = 0; i < this._readyToStampQueue.length; i++) {
      pinnedKeys.add(this._readyToStampQueue[i].tileRec.key);
    }
    // Pin all tiles currently active in Tier 0 & Tier 1 so orbiting or circling never evicts live fine tiles!
    for (let ti = 0; ti <= 1; ti++) {
      const t = this.tiers[ti];
      if (!t || !t.initialized) continue;
      for (const k of t.satTileZoomStamped.keys()) pinnedKeys.add(k);
    }
    const entries = Array.from(this.tileDataCache.values());
    entries.sort((a, b) => a.lastUsed - b.lastUsed);
    const removeCount = this.tileDataCache.size - Math.floor(this._maxCacheSize * 0.85);
    for (let i = 0; i < removeCount; i++) {
      const rec = entries[i];
      if (rec.z <= 9 || pinnedKeys.has(rec.key)) continue;
      this.tileDataCache.delete(rec.key);
      if (rec.satImg && typeof rec.satImg.close === 'function') {
        try {
          rec.satImg.close();
        } catch (_) {}
      }
      rec.satImg = null;
    }
  }

  /**
   * Stamps a decoded Terrarium DEM + pre-baked Cavity AO + Esri satellite tile into a Clipmap Tier.
   * Finer zoom always overwrites coarser zoom; coarser zoom never degrades finer zoom.
   */
  _stampTileIntoTier(tier, tileRec) {
    const { z, bounds, elev, cavityAo, satImg, key } = tileRec;
    // Closed/detached ImageBitmaps report width === 0 per spec; guard cleanly against stale references
    if (!satImg || !elev || satImg.width === 0 || satImg.height === 0) return;

    const nw = this.projection.latLonToXZ(bounds.north, bounds.west);
    const se = this.projection.latLonToXZ(bounds.south, bounds.east);
    const tileMinX = Math.min(nw.x, se.x);
    const tileMaxX = Math.max(nw.x, se.x);
    const tileMinZ = Math.min(nw.z, se.z); // North
    const tileMaxZ = Math.max(nw.z, se.z); // South
    const tileW = tileMaxX - tileMinX;
    const tileD = tileMaxZ - tileMinZ;
    if (tileW <= 1 || tileD <= 1) return;

    const tierMinX = tier.centerX - tier.halfSpanM;
    const tierMaxX = tier.centerX + tier.halfSpanM;
    const tierMinZ = tier.centerZ - tier.halfSpanM;
    const tierMaxZ = tier.centerZ + tier.halfSpanM;

    if (tileMaxX <= tierMinX || tileMinX >= tierMaxX || tileMaxZ <= tierMinZ || tileMinZ >= tierMaxZ) {
      return;
    }

    // 1. Stamp Satellite Tile into Tier Canvas
    const satSize = tier.satSize;
    const invSpan = 1.0 / tier.spanM;
    const dx = (tileMinX - tierMinX) * invSpan * satSize;
    const dy = (tileMinZ - tierMinZ) * invSpan * satSize;
    const dw = tileW * invSpan * satSize;
    const dh = tileD * invSpan * satSize;

    tier.satCtx.drawImage(satImg, dx - 0.35, dy - 0.35, dw + 0.7, dh + 0.7);
    tier.satTileZoomStamped.set(key, z);

    // If a coarser tile arrived AFTER finer tiles were stamped, re-stamp overlapping finer tiles in ascending zoom order
    let maxStampedZ = 0;
    for (const sz of tier.satTileZoomStamped.values()) {
      if (sz > maxStampedZ) maxStampedZ = sz;
    }
    if (z < maxStampedZ) {
      const overlappingFiner = [];
      for (const [otherKey, otherZ] of tier.satTileZoomStamped.entries()) {
        if (otherZ <= z) continue;
        const other = this.tileDataCache.get(otherKey);
        if (!other || !other.satImg || other.satImg.width === 0 || other.satImg.height === 0) continue;
        const onw = this.projection.latLonToXZ(other.bounds.north, other.bounds.west);
        const ose = this.projection.latLonToXZ(other.bounds.south, other.bounds.east);
        const oMinX = Math.min(onw.x, ose.x);
        const oMaxX = Math.max(onw.x, ose.x);
        const oMinZ = Math.min(onw.z, ose.z);
        const oMaxZ = Math.max(onw.z, ose.z);
        if (oMaxX <= tileMinX || oMinX >= tileMaxX || oMaxZ <= tileMinZ || oMinZ >= tileMaxZ) continue;
        overlappingFiner.push({ other, otherZ, oMinX, oMaxX, oMinZ, oMaxZ });
      }
      overlappingFiner.sort((a, b) => a.otherZ - b.otherZ);
      for (let i = 0; i < overlappingFiner.length; i++) {
        const { other, oMinX, oMaxX, oMinZ, oMaxZ } = overlappingFiner[i];
        const odx = (oMinX - tierMinX) * invSpan * satSize;
        const ody = (oMinZ - tierMinZ) * invSpan * satSize;
        const odw = (oMaxX - oMinX) * invSpan * satSize;
        const odh = (oMaxZ - oMinZ) * invSpan * satSize;
        tier.satCtx.drawImage(other.satImg, odx - 0.35, ody - 0.35, odw + 0.7, odh + 0.7);
      }
    }

    // 2. Stamp Elevation DEM + Valley Cavity AO into Tier RGBA16Float + CPU Float32 buffers
    const demSize = tier.demSize;
    const px0 = clamp(Math.floor(((tileMinX - tierMinX) * invSpan) * demSize), 0, demSize - 1);
    const px1 = clamp(Math.ceil(((tileMaxX - tierMinX) * invSpan) * demSize), 0, demSize - 1);
    const py0 = clamp(Math.floor(((tileMinZ - tierMinZ) * invSpan) * demSize), 0, demSize - 1);
    const py1 = clamp(Math.ceil(((tileMaxZ - tierMinZ) * invSpan) * demSize), 0, demSize - 1);

    const invTileW = 1.0 / tileW;
    const invTileD = 1.0 / tileD;
    const baseElevM = this.defaultElevM;
    const waterEnabled = this.waterEnabled;
    const demHalfData = tier.demHalfData;
    const demPhysElev = tier.demPhysElev;
    const demZoomStamp = tier.demZoomStamp;
    const inv255 = 1.0 / 255.0;

    for (let py = py0; py <= py1; py++) {
      const worldZ = tierMinZ + ((py + 0.5) / demSize) * tier.spanM;
      const tv = (worldZ - tileMinZ) * invTileD;
      if (tv < -0.002 || tv > 1.002) continue;
      const fy = clamp(tv, 0, 1) * 255;
      const iy0 = Math.min(254, Math.floor(fy));
      const sy = fy - iy0;
      const row0 = iy0 * 256;
      const row1 = (iy0 + 1) * 256;
      const dstRow = py * demSize;

      for (let px = px0; px <= px1; px++) {
        const dstIdx = dstRow + px;
        if (demZoomStamp[dstIdx] > z) continue;

        const worldX = tierMinX + ((px + 0.5) / demSize) * tier.spanM;
        const tu = (worldX - tileMinX) * invTileW;
        if (tu < -0.002 || tu > 1.002) continue;
        const fx = clamp(tu, 0, 1) * 255;
        const ix0 = Math.min(254, Math.floor(fx));
        const sx = fx - ix0;

        // Bilinear sample from 256x256 Terrarium elevation array
        const idx00 = row0 + ix0;
        const idx10 = idx00 + 1;
        const idx01 = row1 + ix0;
        const idx11 = idx01 + 1;
        const h0 = elev[idx00] + (elev[idx10] - elev[idx00]) * sx;
        const h1 = elev[idx01] + (elev[idx11] - elev[idx01]) * sx;
        const rawH = h0 + (h1 - h0) * sy;

        // Bilinear sample from pre-baked Valley Cavity AO (0..1, 0.5 = neutral)
        let cav = 0.5;
        if (cavityAo) {
          const c0 = cavityAo[idx00] + (cavityAo[idx10] - cavityAo[idx00]) * sx;
          const c1 = cavityAo[idx01] + (cavityAo[idx11] - cavityAo[idx01]) * sx;
          cav = (c0 + (c1 - c0) * sy) * inv255;
        }

        const flatRes = this._applyFlattenInfo(worldX, worldZ, rawH);
        const physH = flatRes.h;
        // Keep sea level smoothly continuous at 0.0 m (no artificial -2.6 m cliff notch!):
        // ocean, bays, coastal waterways & inland lakes are shaded per-pixel in TerrainManager's
        // TSL Clipmap shader, eliminating clipmap vertex-snapping water pop & shoreline Z-fighting.
        const visualH = Math.max(0.0, physH);
        // Neutralize cavity AO smoothly on flattened airport tarmac
        if (flatRes.blend > 0) {
          cav = cav * (1 - flatRes.blend) + 0.5 * flatRes.blend;
        }

        demZoomStamp[dstIdx] = z;
        demPhysElev[dstIdx] = physH;

        const o = dstIdx * 4;
        demHalfData[o] = floatToHalf(visualH - baseElevM);
        demHalfData[o + 1] = floatToHalf(cav);
        demHalfData[o + 2] = flatRes.blend > 0 ? floatToHalf(flatRes.blend) : HALF_ZERO;
        demHalfData[o + 3] = HALF_ONE;
      }
    }

    tier.needsDemUpload = true;
    tier.needsSatUpload = true;
    this._dirtyTiers.add(tier.index);
  }

  /**
   * Fast O(1) bilinear elevation sampling from the finest populated Clipmap Tier (Near -> Mid -> Far),
   * with exact airport flattening applied on top for zero-drift landing gear contact.
   */
  getElevationAt(x, z) {
    let flatBlend = 0;
    let flatElev = this.defaultElevM;
    for (let i = 0; i < this.flattenZones.length; i++) {
      const zone = this.flattenZones[i];
      const dx = x - zone.cx;
      const dz = z - zone.cz;
      const along = Math.abs(dx * zone.dirX + dz * zone.dirZ);
      const across = Math.abs(dx * zone.rightX + dz * zone.rightZ);
      const margin = 450;
      if (along < zone.halfL + margin && across < zone.halfW + margin) {
        const bx = clamp(1 - Math.max(0, along - zone.halfL) / margin, 0, 1);
        const bz = clamp(1 - Math.max(0, across - zone.halfW) / margin, 0, 1);
        const b = bx * bz;
        if (b > flatBlend) {
          flatBlend = b;
          flatElev = zone.elevM;
        }
      }
    }
    if (flatBlend >= 0.999) return flatElev;

    let rawElev = this.defaultElevM;
    for (let ti = 0; ti < this.tiers.length; ti++) {
      const tier = this.tiers[ti];
      if (!tier.initialized) continue;
      const u = (x - (tier.centerX - tier.halfSpanM)) / tier.spanM;
      const v = (z - (tier.centerZ - tier.halfSpanM)) / tier.spanM;
      if (u < 0.01 || u > 0.99 || v < 0.01 || v > 0.99) continue;

      const s = tier.demSize;
      const fx = u * s - 0.5;
      const fy = v * s - 0.5;
      const ix0 = clamp(Math.floor(fx), 0, s - 2);
      const iy0 = clamp(Math.floor(fy), 0, s - 2);
      const idx00 = iy0 * s + ix0;
      if (tier.demZoomStamp[idx00] === 0) continue;

      const tx = clamp(fx - ix0, 0, 1);
      const ty = clamp(fy - iy0, 0, 1);
      const arr = tier.demPhysElev;
      const h00 = arr[idx00];
      const h10 = arr[idx00 + 1];
      const h01 = arr[idx00 + s];
      const h11 = arr[idx00 + s + 1];
      const h0 = h00 + (h10 - h00) * tx;
      const h1 = h01 + (h11 - h01) * tx;
      rawElev = h0 + (h1 - h0) * ty;
      break;
    }

    if (flatBlend > 0) {
      return rawElev * (1 - flatBlend) + flatElev * flatBlend;
    }
    return rawElev;
  }

  _applyFlattenInfo(worldX, worldZ, rawH) {
    let blend = 0;
    let target = rawH;
    for (let i = 0; i < this.flattenZones.length; i++) {
      const zone = this.flattenZones[i];
      const dx = worldX - zone.cx;
      const dz = worldZ - zone.cz;
      const along = Math.abs(dx * zone.dirX + dz * zone.dirZ);
      const across = Math.abs(dx * zone.rightX + dz * zone.rightZ);
      const margin = 450;
      if (along < zone.halfL + margin && across < zone.halfW + margin) {
        const bx = clamp(1 - Math.max(0, along - zone.halfL) / margin, 0, 1);
        const bz = clamp(1 - Math.max(0, across - zone.halfW) / margin, 0, 1);
        const b = bx * bz;
        if (b > blend) {
          blend = b;
          target = zone.elevM;
        }
      }
    }
    return {
      h: blend > 0 ? rawH * (1 - blend) + target * blend : rawH,
      blend,
    };
  }

  /**
   * Maintains a clean non-overlapping set of finest urban tiles around the aircraft so
   * CityBuildingsManager generates realistic 3D Beijing/Hebei/Shandong skylines seamlessly.
   */
  _updateCityBuildingTiles(playerX, playerZ, force = false) {
    if (!this.onCityTileReady && !this.onCityTileVisibility) return;
    const moved = Math.hypot(playerX - this._lastCityUpdatePos.x, playerZ - this._lastCityUpdatePos.z);
    if (!force && moved < 650) return;
    this._lastCityUpdatePos.set(playerX, 0, playerZ);

    const { lat, lon } = this.projection.xzToLatLon(playerX, playerZ);
    const rootZ = 10;
    const center = latLonToTile(lat, lon, rootZ);
    const desiredCity = new Set();

    const collectCityLeaves = (z, x, y) => {
      if (!this.hasOfflineTile(z, x, y)) return;
      const b = tileBounds(x, y, z);
      const nw = this.projection.latLonToXZ(b.north, b.west);
      const se = this.projection.latLonToXZ(b.south, b.east);
      const cx = (nw.x + se.x) * 0.5;
      const cz = (nw.z + se.z) * 0.5;
      const dist = Math.hypot(cx - playerX, cz - playerZ);

      const splitDist = z === 10 ? 28000 : z === 11 ? 16000 : z === 12 ? 9500 : z === 13 ? 4800 : 0;
      if (splitDist > 0 && dist < splitDist && z < 14) {
        const cx0 = x * 2;
        const cy0 = y * 2;
        if (
          this.hasOfflineTile(z + 1, cx0, cy0) &&
          this.hasOfflineTile(z + 1, cx0 + 1, cy0) &&
          this.hasOfflineTile(z + 1, cx0, cy0 + 1) &&
          this.hasOfflineTile(z + 1, cx0 + 1, cy0 + 1)
        ) {
          collectCityLeaves(z + 1, cx0, cy0);
          collectCityLeaves(z + 1, cx0 + 1, cy0);
          collectCityLeaves(z + 1, cx0, cy0 + 1);
          collectCityLeaves(z + 1, cx0 + 1, cy0 + 1);
          return;
        }
      }
      if (dist < 26000) {
        desiredCity.add(`${z}/${x}/${y}`);
      }
    };

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        collectCityLeaves(rootZ, center.x + dx, center.y + dy);
      }
    }

    if (this.onCityTileVisibility) {
      for (const oldKey of this._activeCityKeys) {
        if (!desiredCity.has(oldKey)) {
          this.onCityTileVisibility(oldKey, false);
        }
      }
      for (const newKey of desiredCity) {
        if (this._emittedCityTiles.has(newKey)) {
          this.onCityTileVisibility(newKey, true);
        }
      }
    }
    this._activeCityKeys = desiredCity;

    for (const key of desiredCity) {
      if (this._emittedCityTiles.has(key)) continue;
      const cached = this.tileDataCache.get(key);
      if (cached && cached.isOffline) {
        this._emitCityTile(cached);
      }
    }
  }

  _emitCityTile(tileRec) {
    if (!this.onCityTileReady) return;
    const { z, x, y, key, bounds, elev, satImg } = tileRec;
    if (!satImg || !elev) return;
    this._emittedCityTiles.add(key);

    const nw = this.projection.latLonToXZ(bounds.north, bounds.west);
    const se = this.projection.latLonToXZ(bounds.south, bounds.east);
    const minX = Math.min(nw.x, se.x);
    const maxX = Math.max(nw.x, se.x);
    const minZ = Math.min(nw.z, se.z);
    const maxZ = Math.max(nw.z, se.z);

    const seg = 32;
    const stride = seg + 1;
    const elevGrid = new Float32Array(stride * stride);
    const widthX = maxX - minX;
    const depthZ = maxZ - minZ;

    for (let iz = 0; iz <= seg; iz++) {
      const v = iz / seg;
      const py = Math.min(255, Math.round(v * 255));
      for (let ix = 0; ix <= seg; ix++) {
        const u = ix / seg;
        const px = Math.min(255, Math.round(u * 255));
        const rawH = elev[py * 256 + px];
        elevGrid[iz * stride + ix] = this._applyFlattenInfo(minX + u * widthX, minZ + v * depthZ, rawH).h;
      }
    }

    const entry = {
      z,
      x,
      y,
      key,
      boundsXZ: { minX, maxX, minZ, maxZ },
      segments: seg,
      elevGrid,
    };
    this.onCityTileReady(entry, satImg, this.isFinestAvailable(z, x, y));
    if (this.onCityTileVisibility) {
      this.onCityTileVisibility(key, this._activeCityKeys.has(key));
    }
  }

  getStats() {
    return {
      workerPoolSize: this._workers.length,
      onlineStreaming: this.onlineStreaming,
      tilesCached: this.tileDataCache.size,
      fetchQueueLen: this._fetchQueue.length,
      pendingStamp: this._readyToStampQueue.length,
      tier0SatSize: this.tiers[0].satSize,
      tier0DemSize: this.tiers[0].demSize,
      tier1DemSize: this.tiers[1].demSize,
      ...this._stats,
    };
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

  dispose() {
    this._generation++;
    this._fetchQueue.length = 0;
    this._queuedKeys.clear();
    this._readyToStampQueue.length = 0;
    for (const w of this._workers) {
      try {
        w.terminate();
      } catch (_) {}
    }
    this._workers.length = 0;
    this._pendingWorkerJobs.clear();
    for (const rec of this.tileDataCache.values()) {
      if (rec.satImg && typeof rec.satImg.close === 'function') {
        try {
          rec.satImg.close();
        } catch (_) {}
      }
    }
    this.tileDataCache.clear();
    for (const t of this.tiers) {
      t.demTex.dispose();
      t.satTex.dispose();
    }
  }
}
