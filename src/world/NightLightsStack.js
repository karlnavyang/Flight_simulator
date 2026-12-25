import * as THREE from 'three/webgpu';
import viirsIndexData from '../data/viirs_index.json';
import { latLonToTile, tileBounds, clamp } from './geo.js';

const VIIRS_Z = viirsIndexData?.z || 8;
const ONLINE_VIIRS_URL = (z, x, y) =>
  `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/default/GoogleMapsCompatible_Level8/${z}/${y}/${x}.png`;

const IDB_NAME = 'FlightSimViirsCache_v1';
const IDB_STORE = 'tiles';
let _idbPromise = null;

function openViirsDB() {
  if (_idbPromise) return _idbPromise;
  if (typeof indexedDB === 'undefined') {
    _idbPromise = Promise.resolve(null);
    return _idbPromise;
  }
  _idbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (_) {
      resolve(null);
    }
  });
  return _idbPromise;
}

async function idbGetBlob(key) {
  const db = await openViirsDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result?.blob || null);
      req.onerror = () => resolve(null);
    } catch (_) {
      resolve(null);
    }
  });
}

async function idbPutBlob(key, blob) {
  const db = await openViirsDB();
  if (!db) return;
  try {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put({ key, blob });
  } catch (_) {}
}

/**
 * Layer 5 NASA GIBS VIIRS Black Marble Nighttime City Lights Stack.
 *
 * Maintains a single lightweight persistent 1024x1024 world-aligned CanvasTexture covering a
 * 520 km x 520 km footprint (~508 m/px, finer than VIIRS Level-8 native 611 m/px):
 *  - Uses only 1 WebGPU fragment texture slot (keeps TerrainManager safely under 16-texture limit!)
 *  - 100% offline-first for North China, Shanxi, Shandong, Alps (LOWI/LSGS) & Himalayas (VNLK)
 *  - Seamlessly streams online NASA GIBS VIIRS Black Marble tiles + IndexedDB cache anywhere else on Earth
 *  - Atomic gpuCenterX/gpuCenterZ sync prevents frame-shift pops when recentering during long-haul flights
 */
export class NightLightsStack {
  constructor(projection, options = {}) {
    this.projection = projection;
    this.onlineStreaming = options.onlineStreaming ?? true;

    this.z = VIIRS_Z;
    this.spanM = options.spanM || 520000;
    this.halfSpanM = this.spanM * 0.5;
    this.texSize = options.texSize || 1024;

    this.offlineSet = new Set(viirsIndexData?.tiles || []);

    this.canvas = document.createElement('canvas');
    this.canvas.width = this.texSize;
    this.canvas.height = this.texSize;
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.ctx.fillStyle = '#000000';
    this.ctx.fillRect(0, 0, this.texSize, this.texSize);

    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.flipY = false;
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.wrapS = THREE.ClampToEdgeWrapping;
    this.tex.wrapT = THREE.ClampToEdgeWrapping;
    this.tex.magFilter = THREE.LinearFilter;
    this.tex.minFilter = THREE.LinearMipmapLinearFilter;
    this.tex.generateMipmaps = true;
    this.tex.needsUpdate = true;

    this.centerX = 1e9;
    this.centerZ = 1e9;
    this.gpuCenterX = 1e9;
    this.gpuCenterZ = 1e9;
    this.initialized = false;

    this.tileCache = new Map(); // "x/y" -> { x, y, bounds, img }
    this.inflight = new Set();
    this._failedUntil = new Map();
    this._needsUpload = false;
    this._lastUploadMs = 0;
    this._generation = 0;

    this._stats = {
      viirsOfflineLoaded: 0,
      viirsOnlineLoaded: 0,
      viirsUploadCount: 0,
    };
  }

  resetForAirport() {
    this._generation++;
    this.centerX = 1e9;
    this.centerZ = 1e9;
    this.gpuCenterX = 1e9;
    this.gpuCenterZ = 1e9;
    this.initialized = false;
    this.ctx.fillStyle = '#000000';
    this.ctx.fillRect(0, 0, this.texSize, this.texSize);
    this.tex.needsUpdate = true;
    this._needsUpload = false;
  }

  update(playerX, playerZ, force = false) {
    const snapStep = this.spanM / 8; // 65 km snap grid
    const targetCX = Math.round(playerX / snapStep) * snapStep;
    const targetCZ = Math.round(playerZ / snapStep) * snapStep;
    const thresh = this.halfSpanM * 0.40;
    const dist = Math.hypot(playerX - this.centerX, playerZ - this.centerZ);

    if (force || !this.initialized || dist > thresh) {
      if (!this.initialized || targetCX !== this.centerX || targetCZ !== this.centerZ || force) {
        this.centerX = targetCX;
        this.centerZ = targetCZ;
        this.initialized = true;
        this._recompositeAndSchedule();
      }
    }

    if (this._needsUpload) {
      const now = performance.now();
      if (force || now - this._lastUploadMs >= 160) {
        this.tex.needsUpdate = true;
        this.gpuCenterX = this.centerX;
        this.gpuCenterZ = this.centerZ;
        this._needsUpload = false;
        this._lastUploadMs = now;
        this._stats.viirsUploadCount++;
      }
    }
  }

  _recompositeAndSchedule() {
    this.ctx.fillStyle = '#000000';
    this.ctx.fillRect(0, 0, this.texSize, this.texSize);

    const minX = this.centerX - this.halfSpanM;
    const maxX = this.centerX + this.halfSpanM;
    const minZ = this.centerZ - this.halfSpanM; // North
    const maxZ = this.centerZ + this.halfSpanM; // South

    const nw = this.projection.xzToLatLon(minX, minZ);
    const se = this.projection.xzToLatLon(maxX, maxZ);

    const maxCoord = (1 << this.z) - 1;
    const tNW = latLonToTile(nw.lat, nw.lon, this.z);
    const tSE = latLonToTile(se.lat, se.lon, this.z);
    const x0 = clamp(Math.min(tNW.x, tSE.x), 0, maxCoord);
    const x1 = clamp(Math.max(tNW.x, tSE.x), 0, maxCoord);
    const y0 = clamp(Math.min(tNW.y, tSE.y), 0, maxCoord);
    const y1 = clamp(Math.max(tNW.y, tSE.y), 0, maxCoord);

    const now = performance.now();
    const canStream =
      this.onlineStreaming && (typeof navigator === 'undefined' || navigator.onLine !== false);

    let stampedAny = false;
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        const key = `${tx}/${ty}`;
        const cached = this.tileCache.get(key);
        if (cached) {
          this._stampTile(cached);
          stampedAny = true;
          continue;
        }
        const isOffline = this.offlineSet.has(key);
        if (!isOffline && !canStream) continue;
        if (this.inflight.has(key)) continue;
        if (now < (this._failedUntil.get(key) || 0)) continue;

        this._fetchTile(tx, ty, key, isOffline, this._generation);
      }
    }

    if (stampedAny) {
      this._needsUpload = true;
    }
  }

  async _fetchTile(x, y, key, isOffline, gen) {
    this.inflight.add(key);
    try {
      let img = null;
      if (isOffline) {
        img = await this._loadImage(`./terrain/nightlights/${this.z}/${x}/${y}.png`);
        this._stats.viirsOfflineLoaded++;
      } else {
        const cacheKey = `viirs/${this.z}/${x}/${y}`;
        let blob = await idbGetBlob(cacheKey);
        if (!blob || blob.size < 64) {
          const res = await fetch(ONLINE_VIIRS_URL(this.z, x, y), {
            mode: 'cors',
            credentials: 'omit',
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          blob = await res.blob();
          if (blob && blob.size >= 64) idbPutBlob(cacheKey, blob);
        }
        img = await createImageBitmap(blob);
        this._stats.viirsOnlineLoaded++;
      }

      const rec = {
        x,
        y,
        key,
        bounds: tileBounds(x, y, this.z),
        img,
      };
      this.tileCache.set(key, rec);

      if (gen === this._generation && this.initialized) {
        if (this._stampTile(rec)) {
          this._needsUpload = true;
        }
      }
    } catch (_) {
      this._failedUntil.set(key, performance.now() + 15000);
    } finally {
      this.inflight.delete(key);
    }
  }

  _stampTile(rec) {
    if (!rec?.img || (rec.img.width === 0 && rec.img.naturalWidth === 0)) return false;
    const b = rec.bounds;
    const nw = this.projection.latLonToXZ(b.north, b.west);
    const se = this.projection.latLonToXZ(b.south, b.east);
    const tileMinX = Math.min(nw.x, se.x);
    const tileMaxX = Math.max(nw.x, se.x);
    const tileMinZ = Math.min(nw.z, se.z);
    const tileMaxZ = Math.max(nw.z, se.z);
    const tileW = tileMaxX - tileMinX;
    const tileD = tileMaxZ - tileMinZ;
    if (tileW <= 1 || tileD <= 1) return false;

    const minX = this.centerX - this.halfSpanM;
    const maxX = this.centerX + this.halfSpanM;
    const minZ = this.centerZ - this.halfSpanM;
    const maxZ = this.centerZ + this.halfSpanM;
    if (tileMaxX <= minX || tileMinX >= maxX || tileMaxZ <= minZ || tileMinZ >= maxZ) {
      return false;
    }

    const invSpan = 1.0 / this.spanM;
    const dx = (tileMinX - minX) * invSpan * this.texSize;
    const dy = (tileMinZ - minZ) * invSpan * this.texSize;
    const dw = tileW * invSpan * this.texSize;
    const dh = tileD * invSpan * this.texSize;

    this.ctx.drawImage(rec.img, dx - 0.4, dy - 0.4, dw + 0.8, dh + 0.8);
    return true;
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

  getStats() {
    return {
      ...this._stats,
      viirsCachedTiles: this.tileCache.size,
      viirsOfflineIndexed: this.offlineSet.size,
    };
  }
}
