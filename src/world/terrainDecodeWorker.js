/**
 * Layer 2 Dedicated Web Worker:
 *  - Offloads Terrarium DEM PNG + Esri World Imagery JPEG fetching & decoding off the main thread
 *  - Provides transparent IndexedDB persistent caching for online-streamed tiles (z=6..15)
 *  - Supports automatic parent-quadrant DEM fallback when z=15 Esri imagery exceeds Terrarium z=14
 *  - Pre-bakes multi-scale Valley Cavity AO (0..255 -> 0..1) from DEM pixels for Layer 4 readiness
 *  - Transfers zero-copy ArrayBuffers + ImageBitmap back to ClipmapTextureStack
 */

const IDB_NAME = 'FlightSimOnlineTileCache_v1';
const IDB_STORE = 'tiles';
const IDB_MAX_ENTRIES = 2400;

let idbPromise = null;
let idbWritesSincePrune = 0;

function openTileCacheDB() {
  if (idbPromise) return idbPromise;
  if (typeof indexedDB === 'undefined') {
    idbPromise = Promise.resolve(null);
    return idbPromise;
  }
  idbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          const store = db.createObjectStore(IDB_STORE, { keyPath: 'key' });
          store.createIndex('ts', 'ts', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (_) {
      resolve(null);
    }
  });
  return idbPromise;
}

async function idbGetBlob(cacheKey) {
  const db = await openTileCacheDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(cacheKey);
      req.onsuccess = () => resolve(req.result?.blob || null);
      req.onerror = () => resolve(null);
    } catch (_) {
      resolve(null);
    }
  });
}

async function idbPutBlob(cacheKey, blob) {
  const db = await openTileCacheDB();
  if (!db) return;
  try {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put({ key: cacheKey, blob, ts: Date.now() });
    idbWritesSincePrune++;
    if (idbWritesSincePrune >= 160) {
      idbWritesSincePrune = 0;
      pruneTileCacheDB(db);
    }
  } catch (_) {
    // Ignore quota / private browsing errors
  }
}

function pruneTileCacheDB(db) {
  try {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    const countReq = store.count();
    countReq.onsuccess = () => {
      const total = countReq.result || 0;
      if (total <= IDB_MAX_ENTRIES) return;
      let toDelete = total - Math.floor(IDB_MAX_ENTRIES * 0.82);
      const cursorReq = store.index('ts').openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor && toDelete > 0) {
          cursor.delete();
          toDelete--;
          cursor.continue();
        }
      };
    };
  } catch (_) {}
}

async function fetchBlobWithTimeout(url, timeoutMs = 12000) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      mode: 'cors',
      credentials: 'omit',
      signal: controller ? controller.signal : undefined,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.blob();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function loadTileBlob(url, cacheKey, useIdbCache) {
  if (useIdbCache && cacheKey) {
    const cached = await idbGetBlob(cacheKey);
    if (cached && cached.size > 64) {
      return { blob: cached, fromCache: true };
    }
  }
  const blob = await fetchBlobWithTimeout(url);
  if (useIdbCache && cacheKey && blob && blob.size > 64) {
    idbPutBlob(cacheKey, blob);
  }
  return { blob, fromCache: false };
}

// Reusable 256x256 OffscreenCanvas for fast Terrarium PNG pixel extraction
let decodeCanvas = null;
let decodeCtx = null;

function ensureDecodeCtx() {
  if (!decodeCtx) {
    decodeCanvas = new OffscreenCanvas(256, 256);
    decodeCtx = decodeCanvas.getContext('2d', { willReadFrequently: true });
  }
  return decodeCtx;
}

/**
 * Decodes a 256x256 Terrarium PNG ImageBitmap into a Float32Array(65536) of meters.
 * Optionally extracts & bilinearly upsamples a 128x128 quadrant (qx, qy in {0,1}) when using parent DEM for z=15.
 */
function decodeTerrariumElev(bitmap, quadrant = null) {
  const ctx = ensureDecodeCtx();
  ctx.clearRect(0, 0, 256, 256);
  ctx.drawImage(bitmap, 0, 0, 256, 256);
  const rgba = ctx.getImageData(0, 0, 256, 256).data;

  const raw = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) {
    const p = i * 4;
    let h = rgba[p] * 256 + rgba[p + 1] + rgba[p + 2] / 256 - 32768;
    if (!Number.isFinite(h) || h < -420) h = 0;
    raw[i] = h;
  }

  if (!quadrant) return raw;

  // Bilinearly extract quadrant (qx, qy) from parent z-1 tile into full 256x256 Float32 DEM
  const elev = new Float32Array(65536);
  const xOff = quadrant.qx ? 128 : 0;
  const yOff = quadrant.qy ? 128 : 0;
  for (let py = 0; py < 256; py++) {
    const sy = yOff + (py / 255) * 127;
    const iy0 = Math.min(254, Math.floor(sy));
    const fy = sy - iy0;
    const row0 = iy0 * 256;
    const row1 = (iy0 + 1) * 256;
    const dstRow = py * 256;
    for (let px = 0; px < 256; px++) {
      const sx = xOff + (px / 255) * 127;
      const ix0 = Math.min(254, Math.floor(sx));
      const fx = sx - ix0;
      const h00 = raw[row0 + ix0];
      const h10 = raw[row0 + ix0 + 1];
      const h01 = raw[row1 + ix0];
      const h11 = raw[row1 + ix0 + 1];
      const h0 = h00 + (h10 - h00) * fx;
      const h1 = h01 + (h11 - h01) * fx;
      elev[dstRow + px] = h0 + (h1 - h0) * fy;
    }
  }
  return elev;
}

/**
 * Pre-bakes multi-scale Valley Cavity AO (0..255 -> 0.0..1.0):
 *  - 0.50 (128) = flat plain or smooth uniform slope
 *  - < 0.50     = sheltered gorge / cirque / valley floor (darker cool AO in Layer 4)
 *  - > 0.50     = exposed ridge / mountain peak (brighter warm bounce in Layer 4)
 */
function bakeValleyCavityAO(elev, z, centerLatDeg) {
  const out = new Uint8Array(65536);
  const cosLat = Math.max(0.25, Math.cos((centerLatDeg * Math.PI) / 180));
  // Ground meters per pixel in a 256x256 Web Mercator tile
  const pixelM = (156543.03392 * cosLat) / Math.pow(2, z);
  const invNorm = 1.0 / Math.max(12.0, pixelM * 3.4);

  const r1 = 3;
  const r2 = 9;
  const d1 = 2;
  const d2 = 6;

  for (let y = 0; y < 256; y++) {
    const row = y * 256;
    const yM1 = y > r1 ? y - r1 : 0;
    const yP1 = y + r1 < 255 ? y + r1 : 255;
    const yM2 = y > r2 ? y - r2 : 0;
    const yP2 = y + r2 < 255 ? y + r2 : 255;
    const yMD1 = y > d1 ? y - d1 : 0;
    const yPD1 = y + d1 < 255 ? y + d1 : 255;
    const yMD2 = y > d2 ? y - d2 : 0;
    const yPD2 = y + d2 < 255 ? y + d2 : 255;

    const rYM1 = yM1 * 256;
    const rYP1 = yP1 * 256;
    const rYM2 = yM2 * 256;
    const rYP2 = yP2 * 256;
    const rYMD1 = yMD1 * 256;
    const rYPD1 = yPD1 * 256;
    const rYMD2 = yMD2 * 256;
    const rYPD2 = yPD2 * 256;

    for (let x = 0; x < 256; x++) {
      const h = elev[row + x];
      const xM1 = x > r1 ? x - r1 : 0;
      const xP1 = x + r1 < 255 ? x + r1 : 255;
      const xM2 = x > r2 ? x - r2 : 0;
      const xP2 = x + r2 < 255 ? x + r2 : 255;
      const xMD1 = x > d1 ? x - d1 : 0;
      const xPD1 = x + d1 < 255 ? x + d1 : 255;
      const xMD2 = x > d2 ? x - d2 : 0;
      const xPD2 = x + d2 < 255 ? x + d2 : 255;

      // Fine cavity ring (r = 3 px)
      const mean1 =
        (elev[row + xM1] +
          elev[row + xP1] +
          elev[rYM1 + x] +
          elev[rYP1 + x] +
          elev[rYMD1 + xMD1] +
          elev[rYMD1 + xPD1] +
          elev[rYPD1 + xMD1] +
          elev[rYPD1 + xPD1]) *
        0.125;

      // Broad valley cavity ring (r = 9 px)
      const mean2 =
        (elev[row + xM2] +
          elev[row + xP2] +
          elev[rYM2 + x] +
          elev[rYP2 + x] +
          elev[rYMD2 + xMD2] +
          elev[rYMD2 + xPD2] +
          elev[rYPD2 + xMD2] +
          elev[rYPD2 + xPD2]) *
        0.125;

      const rel = (h - mean1) * 0.45 + (h - mean2) * 0.55;
      // Smooth tanh-like compression so huge Alpine cliffs & gentle Hebei hills both map cleanly to [0..1]
      const scaled = rel * invNorm;
      const curved = scaled / (1.0 + Math.abs(scaled));
      const v = Math.max(0, Math.min(1, 0.5 + curved * 0.5));
      out[row + x] = Math.round(v * 255);
    }
  }
  return out;
}

self.onmessage = async (event) => {
  const msg = event.data;
  if (!msg || msg.type !== 'decodeTile') return;

  const {
    id,
    key,
    z,
    centerLatDeg,
    elevUrl,
    elevCacheKey,
    elevUseIdb,
    elevFallbackUrl,
    elevFallbackCacheKey,
    elevFallbackQuadrant,
    satUrl,
    satCacheKey,
    satUseIdb,
  } = msg;

  try {
    const satPromise = loadTileBlob(satUrl, satCacheKey, satUseIdb).then(async (res) => {
      const bmp = await createImageBitmap(res.blob);
      return { bmp, fromCache: res.fromCache };
    });

    const elevPromise = (async () => {
      try {
        const res = await loadTileBlob(elevUrl, elevCacheKey, elevUseIdb);
        const bmp = await createImageBitmap(res.blob);
        const elev = decodeTerrariumElev(bmp, null);
        bmp.close();
        return { elev, fromCache: res.fromCache };
      } catch (err) {
        if (!elevFallbackUrl) throw err;
        const res = await loadTileBlob(elevFallbackUrl, elevFallbackCacheKey, true);
        const bmp = await createImageBitmap(res.blob);
        const elev = decodeTerrariumElev(bmp, elevFallbackQuadrant || null);
        bmp.close();
        return { elev, fromCache: res.fromCache };
      }
    })();

    const [elevRes, satRes] = await Promise.all([elevPromise, satPromise]);
    const cavityAo = bakeValleyCavityAO(elevRes.elev, z, centerLatDeg ?? 40.0);

    self.postMessage(
      {
        type: 'tileDecoded',
        id,
        key,
        elev: elevRes.elev,
        cavityAo,
        satBitmap: satRes.bmp,
        fromCache: elevRes.fromCache && satRes.fromCache,
      },
      [elevRes.elev.buffer, cavityAo.buffer, satRes.bmp],
    );
  } catch (err) {
    self.postMessage({
      type: 'tileError',
      id,
      key,
      error: String(err?.message || err || 'Worker decode failed'),
    });
  }
};
