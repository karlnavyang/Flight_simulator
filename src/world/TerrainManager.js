import * as THREE from 'three';
import tileIndexData from '../data/tile_index.json';
import { latLonToTile, tileBounds, clamp } from './geo.js';
import { applyAerialPerspective, chainOnBeforeCompile } from '../rendering/AerialPerspective.js';

// Distance thresholds (meters from player) to subdivide a tile at zoom z -> z+1
const SPLIT_DIST_M = {
  7: 220000,
  8: 120000,
  9: 62000,
  10: 32000,
  11: 17500,
  12: 9200,
  13: 4600,
};

/**
 * Generates a tileable 256x256 organic micro-detail luminance texture (grass/earth/rock grain)
 * blended onto terrain at low altitudes so satellite imagery stays crisp near runways and ridges.
 */
function createTerrainMicroDetailTexture(size = 256) {
  const data = new Uint8Array(size * size * 4);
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
    return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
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
      const rock = vnoise(u, v, 24, 83.0) * 0.6 + n4 * 0.4;
      const idx = (y * size + x) * 4;
      data[idx] = Math.round(clamp(fbm, 0, 1) * 255);
      data[idx + 1] = Math.round(clamp(rock, 0, 1) * 255);
      data[idx + 2] = Math.round(clamp(n3, 0, 1) * 255);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export class TerrainManager {
  constructor(scene, projection, options = {}) {
    this.scene = scene;
    this.projection = projection;
    this.group = new THREE.Group();
    this.group.name = 'TerrainGroup';
    this.scene.add(this.group);

    const q = options.quality || {};
    this.gridSegments = q.terrainSegments || 64;
    this.maxAnisotropy = q.maxAnisotropy || 8;
    this.waterEnabled = q.enableWater ?? true;
    this.aerialUniforms = options.aerialUniforms || null;
    this.detailScaleUniform = { value: q.terrainDetailScale ?? 1.0 };
    this.microDetailTex = createTerrainMicroDetailTexture(256);

    // Build fast O(1) lookup sets from tile_index.json
    this.available = new Map();
    for (const [zStr, list] of Object.entries(tileIndexData)) {
      this.available.set(Number(zStr), new Set(list));
    }

    this.tileCache = new Map(); // key "z/x/y" -> { mesh, elevGrid, size, boundsXZ, z, loading }
    this.activeKeys = new Set();
    this._desiredLeaves = [];
    this._rootTiles = [];
    this._retryAfter = new Map(); // key -> timestamp(ms) after which a failed tile may retry
    this._retryTimer = null;
    this.flattenZones = []; // { cx, cz, halfL, halfW, cosH, sinH, elevM }
    this.defaultElevM = 35;

    this.texLoader = new THREE.TextureLoader();
    this._offscreenCanvas = document.createElement('canvas');
    this._offscreenCanvas.width = 256;
    this._offscreenCanvas.height = 256;
    this._offscreenCtx = this._offscreenCanvas.getContext('2d', { willReadFrequently: true });

    // Distant horizon skirt plane so far mountains merge smoothly into atmospheric fog
    const skirtGeo = new THREE.PlaneGeometry(700000, 700000);
    skirtGeo.rotateX(-Math.PI / 2);
    this.horizonMat = new THREE.MeshLambertMaterial({ color: 0x5c6858 });
    if (this.aerialUniforms) {
      applyAerialPerspective(this.horizonMat, this.aerialUniforms);
    }
    this.horizonMesh = new THREE.Mesh(skirtGeo, this.horizonMat);
    this.horizonMesh.position.y = -25;
    this.horizonMesh.receiveShadow = false;
    this.group.add(this.horizonMesh);

    this._lastUpdatePos = new THREE.Vector3(1e9, 0, 1e9);

    // Optional hooks for 3D map-driven city building generation
    this.onTileLoaded = null;
    this.onTileVisibilityChanged = null;
    this.onReset = null;
  }

  setAerialUniforms(aerialUniforms) {
    this.aerialUniforms = aerialUniforms;
    if (this.horizonMat && aerialUniforms) {
      applyAerialPerspective(this.horizonMat, aerialUniforms);
    }
  }

  applyQuality(qualityPreset, renderer = null) {
    if (!qualityPreset) return;
    const capAniso = renderer?.capabilities?.getMaxAnisotropy
      ? renderer.capabilities.getMaxAnisotropy()
      : 16;
    const nextAniso = Math.min(qualityPreset.maxAnisotropy || 8, capAniso);
    const nextSegs = qualityPreset.terrainSegments || 64;
    const nextWater = Boolean(qualityPreset.enableWater);

    this.detailScaleUniform.value = qualityPreset.terrainDetailScale ?? 1.0;
    this.maxAnisotropy = nextAniso;

    const needsRebuild = nextSegs !== this.gridSegments || nextWater !== this.waterEnabled;
    this.gridSegments = nextSegs;
    this.waterEnabled = nextWater;

    if (needsRebuild && this.tileCache.size > 0) {
      const lastPos = this._lastUpdatePos.clone();
      this._clearTileMeshes();
      if (lastPos.x < 1e8) {
        this.update(lastPos.x, lastPos.z, true);
      }
    } else {
      for (const entry of this.tileCache.values()) {
        if (entry.mesh?.material?.map) {
          entry.mesh.material.map.anisotropy = nextAniso;
          entry.mesh.material.map.needsUpdate = true;
        }
      }
    }
  }

  _clearTileMeshes() {
    for (const entry of this.tileCache.values()) {
      if (entry.mesh) {
        this.group.remove(entry.mesh);
        entry.mesh.geometry.dispose();
        if (entry.mesh.material.map) entry.mesh.material.map.dispose();
        if (entry.mesh.material.normalMap) entry.mesh.material.normalMap.dispose();
        entry.mesh.material.dispose();
      }
    }
    this.tileCache.clear();
    this.activeKeys.clear();
    this._desiredLeaves = [];
    this._rootTiles = [];
    this._retryAfter.clear();
    if (this._retryTimer) {
      clearTimeout(this._retryTimer);
      this._retryTimer = null;
    }
    this._lastUpdatePos.set(1e9, 0, 1e9);
    if (this.onReset) this.onReset();
  }

  hasTile(z, x, y) {
    const set = this.available.get(z);
    return set ? set.has(`${x}/${y}`) : false;
  }

  /** Returns true if no higher-zoom child tiles exist in offline data for (z, x, y). */
  isFinestAvailable(z, x, y) {
    if (z >= 14) return true;
    const cx0 = x * 2;
    const cy0 = y * 2;
    return !(
      this.hasTile(z + 1, cx0, cy0) &&
      this.hasTile(z + 1, cx0 + 1, cy0) &&
      this.hasTile(z + 1, cx0, cy0 + 1) &&
      this.hasTile(z + 1, cx0 + 1, cy0 + 1)
    );
  }

  /** Reset terrain meshes when switching airports / changing local projection origin. */
  resetForAirport(airport, runwaysLocal, baseElevM, facilityZones = []) {
    this.defaultElevM = baseElevM;
    this.horizonMesh.position.y = Math.min(-25, baseElevM - 120);

    // Build flattening zones around active runways + real-world terminal/apron areas so facilities never clip terrain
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

    // Clear old meshes since projection origin shifted
    this._clearTileMeshes();
  }

  /** Sample elevation at world (x, z) from highest-zoom loaded tile + airport flattening. */
  getElevationAt(x, z) {
    // Check flatten blend first
    let flatBlend = 0;
    let flatElev = this.defaultElevM;
    for (const zone of this.flattenZones) {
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

    // Sample highest-zoom loaded tile containing (x, z)
    let bestZ = -1;
    let rawElev = this.defaultElevM;
    for (const entry of this.tileCache.values()) {
      if (!entry.elevGrid || entry.z <= bestZ) continue;
      const b = entry.boundsXZ;
      if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) {
        const u = clamp((x - b.minX) / (b.maxX - b.minX), 0, 1);
        const v = clamp((z - b.minZ) / (b.maxZ - b.minZ), 0, 1);
        const seg = entry.segments;
        const fx = u * seg;
        const fz = v * seg;
        const ix = Math.min(seg - 1, Math.floor(fx));
        const iz = Math.min(seg - 1, Math.floor(fz));
        const tx = fx - ix;
        const tz = fz - iz;
        const stride = seg + 1;
        const h00 = entry.elevGrid[iz * stride + ix];
        const h10 = entry.elevGrid[iz * stride + ix + 1];
        const h01 = entry.elevGrid[(iz + 1) * stride + ix];
        const h11 = entry.elevGrid[(iz + 1) * stride + ix + 1];
        const h0 = h00 + (h10 - h00) * tx;
        const h1 = h01 + (h11 - h01) * tx;
        rawElev = h0 + (h1 - h0) * tz;
        bestZ = entry.z;
      }
    }

    if (flatBlend > 0) {
      return rawElev * (1 - flatBlend) + flatElev * flatBlend;
    }
    return rawElev;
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
        if (Number.isFinite(elev) && elev > -100 && elev < 5000) return elev;
      } catch (_) {
        // fallback to lower zoom
      }
    }
    return 35;
  }

  /** Update visible LOD tiles around player world position (x, z). */
  update(playerX, playerZ, force = false) {
    const distMoved = Math.hypot(playerX - this._lastUpdatePos.x, playerZ - this._lastUpdatePos.z);
    if (!force && distMoved < 350) return;
    this._lastUpdatePos.set(playerX, 0, playerZ);

    const { lat, lon } = this.projection.xzToLatLon(playerX, playerZ);
    const rootZ = 8;
    const centerTile = latLonToTile(lat, lon, rootZ);

    const desiredLeaves = [];
    const collectLeaves = (z, x, y) => {
      if (!this.hasTile(z, x, y)) return;
      const b = tileBounds(x, y, z);
      const nw = this.projection.latLonToXZ(b.north, b.west);
      const se = this.projection.latLonToXZ(b.south, b.east);
      const cx = (nw.x + se.x) * 0.5;
      const cz = (nw.z + se.z) * 0.5;
      const dist = Math.hypot(cx - playerX, cz - playerZ);

      const splitDist = SPLIT_DIST_M[z];
      if (splitDist && dist < splitDist && z < 14) {
        const cx0 = x * 2;
        const cy0 = y * 2;
        const allChildren =
          this.hasTile(z + 1, cx0, cy0) &&
          this.hasTile(z + 1, cx0 + 1, cy0) &&
          this.hasTile(z + 1, cx0, cy0 + 1) &&
          this.hasTile(z + 1, cx0 + 1, cy0 + 1);
        if (allChildren) {
          collectLeaves(z + 1, cx0, cy0);
          collectLeaves(z + 1, cx0 + 1, cy0);
          collectLeaves(z + 1, cx0, cy0 + 1);
          collectLeaves(z + 1, cx0 + 1, cy0 + 1);
          return;
        }
      }
      desiredLeaves.push({ z, x, y, key: `${z}/${x}/${y}`, bounds: b, nw, se });
    };

    // Cover a 5x5 grid of z=8 tiles around the player
    const rootTiles = [];
    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        const rx = centerTile.x + dx;
        const ry = centerTile.y + dy;
        if (this.hasTile(rootZ, rx, ry)) {
          rootTiles.push({ z: rootZ, x: rx, y: ry, key: `${rootZ}/${rx}/${ry}` });
          collectLeaves(rootZ, rx, ry);
        }
      }
    }

    const desiredKeys = new Set(desiredLeaves.map((t) => t.key));
    this._desiredLeaves = desiredLeaves;
    this._rootTiles = rootTiles;
    this.activeKeys = desiredKeys;

    const now = performance.now();

    // Ensure z=8 root tiles are cached as instant zero-hole fallback whenever children are still streaming in
    for (const rt of rootTiles) {
      if (!this.tileCache.has(rt.key) && !desiredKeys.has(rt.key)) {
        const retryAt = this._retryAfter.get(rt.key) || 0;
        if (now >= retryAt) {
          const b = tileBounds(rt.x, rt.y, rt.z);
          const nw = this.projection.latLonToXZ(b.north, b.west);
          const se = this.projection.latLonToXZ(b.south, b.east);
          this._loadTile({ z: rt.z, x: rt.x, y: rt.y, key: rt.key, bounds: b, nw, se });
        }
      }
    }

    // Request any missing desired leaf tiles (respecting retry backoff for transient errors)
    for (const leaf of desiredLeaves) {
      const existing = this.tileCache.get(leaf.key);
      if (!existing) {
        const retryAt = this._retryAfter.get(leaf.key) || 0;
        if (now >= retryAt) {
          this._loadTile(leaf);
        }
      }
    }

    // Reconcile visibility atomically: NEVER hide a loaded parent until ALL its desired descendants finish loading!
    this._reconcileVisibility();
  }

  /** Returns true iff every desired leaf inside tile (z, x, y)'s footprint has a ready mesh. */
  _isSubtreeReady(z, x, y) {
    const key = `${z}/${x}/${y}`;
    if (this.activeKeys.has(key)) {
      const entry = this.tileCache.get(key);
      return Boolean(entry && entry.mesh);
    }
    if (z >= 14) return false;
    const cx0 = x * 2;
    const cy0 = y * 2;
    return (
      this._isSubtreeReady(z + 1, cx0, cy0) &&
      this._isSubtreeReady(z + 1, cx0 + 1, cy0) &&
      this._isSubtreeReady(z + 1, cx0, cy0 + 1) &&
      this._isSubtreeReady(z + 1, cx0 + 1, cy0 + 1)
    );
  }

  /**
   * Computes exact non-overlapping visible tile set:
   *  - Keeps loaded parent tile visible while any of its 4 children are still loading (zero green holes!);
   *  - Swaps atomically to higher-LOD children the moment all 4 siblings are ready;
   *  - Falls back gracefully to any loaded children if parent wasn't cached yet on initial spawn.
   */
  _reconcileVisibility() {
    const visibleKeys = new Set();

    const resolveNode = (z, x, y) => {
      if (!this.hasTile(z, x, y)) return;
      const key = `${z}/${x}/${y}`;
      if (this.activeKeys.has(key)) {
        const entry = this.tileCache.get(key);
        if (entry && entry.mesh) {
          visibleKeys.add(key);
        }
        return;
      }

      if (z < 14) {
        if (this._isSubtreeReady(z, x, y)) {
          const cx0 = x * 2;
          const cy0 = y * 2;
          resolveNode(z + 1, cx0, cy0);
          resolveNode(z + 1, cx0 + 1, cy0);
          resolveNode(z + 1, cx0, cy0 + 1);
          resolveNode(z + 1, cx0 + 1, cy0 + 1);
          return;
        }
        // Children still loading or retrying: keep loaded parent visible so terrain never develops holes!
        const parentEntry = this.tileCache.get(key);
        if (parentEntry && parentEntry.mesh) {
          visibleKeys.add(key);
          return;
        }
        // Cold start before parent finished: show whichever children are already loaded
        const cx0 = x * 2;
        const cy0 = y * 2;
        resolveNode(z + 1, cx0, cy0);
        resolveNode(z + 1, cx0 + 1, cy0);
        resolveNode(z + 1, cx0, cy0 + 1);
        resolveNode(z + 1, cx0 + 1, cy0 + 1);
      }
    };

    for (const rt of this._rootTiles) {
      resolveNode(rt.z, rt.x, rt.y);
    }

    for (const [key, entry] of this.tileCache.entries()) {
      const vis = visibleKeys.has(key);
      if (entry.mesh) {
        entry.mesh.visible = vis;
      }
      if (this.onTileVisibilityChanged) {
        this.onTileVisibilityChanged(key, vis);
      }
    }
  }

  _scheduleRetry() {
    if (this._retryTimer) return;
    this._retryTimer = setTimeout(() => {
      this._retryTimer = null;
      const now = performance.now();
      let pendingRetry = false;
      for (const leaf of this._desiredLeaves) {
        if (this.tileCache.has(leaf.key)) continue;
        const retryAt = this._retryAfter.get(leaf.key) || 0;
        if (now >= retryAt) {
          this._loadTile(leaf);
        } else {
          pendingRetry = true;
        }
      }
      if (pendingRetry) this._scheduleRetry();
    }, 2200);
  }

  async _loadTile(leaf) {
    const { z, x, y, key, nw, se } = leaf;
    const minX = Math.min(nw.x, se.x);
    const maxX = Math.max(nw.x, se.x);
    const minZ = Math.min(nw.z, se.z);
    const maxZ = Math.max(nw.z, se.z);

    const seg = this.gridSegments;
    const entry = {
      z,
      x,
      y,
      key,
      boundsXZ: { minX, maxX, minZ, maxZ },
      segments: seg,
      elevGrid: null,
      mesh: null,
      loading: true,
    };
    this.tileCache.set(key, entry);

    try {
      const [elevImg, satTex] = await Promise.all([
        this._loadImage(`./terrain/elevation/${z}/${x}/${y}.png`),
        new Promise((resolve, reject) => {
          this.texLoader.load(
            `./terrain/satellite/${z}/${x}/${y}.jpg`,
            (tex) => {
              tex.colorSpace = THREE.SRGBColorSpace;
              tex.wrapS = THREE.ClampToEdgeWrapping;
              tex.wrapT = THREE.ClampToEdgeWrapping;
              tex.anisotropy = this.maxAnisotropy;
              resolve(tex);
            },
            undefined,
            reject,
          );
        }),
      ]);

      // Bail if terrain was reset while loading
      if (this.tileCache.get(key) !== entry) {
        satTex.dispose();
        return;
      }

      // Decode full 256x256 Terrarium PNG into Float32 elevation buffer (fast & powers normal map baking)
      this._offscreenCtx.clearRect(0, 0, 256, 256);
      this._offscreenCtx.drawImage(elevImg, 0, 0, 256, 256);
      const rgba = this._offscreenCtx.getImageData(0, 0, 256, 256).data;
      const fullElev = new Float32Array(256 * 256);
      for (let i = 0; i < 65536; i++) {
        const pIdx = i * 4;
        let h = rgba[pIdx] * 256 + rgba[pIdx + 1] + rgba[pIdx + 2] / 256 - 32768;
        if (!Number.isFinite(h) || h < -100) h = 0;
        fullElev[i] = h;
      }

      const stride = seg + 1;
      const elevGrid = new Float32Array(stride * stride);

      const widthX = maxX - minX;
      const depthZ = maxZ - minZ;

      // Bake crisp 256x256 tangent-space Normal Map directly from Terrarium DEM
      const normalData = new Uint8Array(256 * 256 * 4);
      const mPerPxX = Math.max(widthX / 255, 0.5);
      const mPerPxZ = Math.max(depthZ / 255, 0.5);
      const inv2Dx = 1.0 / (2.0 * mPerPxX);
      const inv2Dz = 1.0 / (2.0 * mPerPxZ);
      // Slight gentle exaggeration on coarse zoom tiles makes distant Taihang/Yanshan ridges pop in sunset light
      const reliefGain = z <= 9 ? 1.45 : z <= 11 ? 1.25 : 1.1;

      for (let py = 0; py < 256; py++) {
        const pyUp = py > 0 ? py - 1 : 0;
        const pyDn = py < 255 ? py + 1 : 255;
        const rowOff = py * 256;
        const rowUp = pyUp * 256;
        const rowDn = pyDn * 256;
        for (let px = 0; px < 256; px++) {
          const pxL = px > 0 ? px - 1 : 0;
          const pxR = px < 255 ? px + 1 : 255;
          const dhdx = (fullElev[rowOff + pxR] - fullElev[rowOff + pxL]) * inv2Dx * reliefGain;
          // +V points North (decreasing py), so -dh/dV = (h(south) - h(north)) / (2*dZ)
          const dhdy = (fullElev[rowDn + px] - fullElev[rowUp + px]) * inv2Dz * reliefGain;

          const nx = -dhdx;
          const ny = dhdy;
          const nz = 1.0;
          const invLen = 1.0 / Math.hypot(nx, ny, nz);

          const oIdx = (rowOff + px) * 4;
          normalData[oIdx] = Math.round(clamp(nx * invLen * 0.5 + 0.5, 0, 1) * 255);
          normalData[oIdx + 1] = Math.round(clamp(ny * invLen * 0.5 + 0.5, 0, 1) * 255);
          normalData[oIdx + 2] = Math.round(clamp(nz * invLen * 0.5 + 0.5, 0, 1) * 255);
          normalData[oIdx + 3] = 255;
        }
      }

      const normalTex = new THREE.DataTexture(normalData, 256, 256, THREE.RGBAFormat);
      normalTex.flipY = true;
      normalTex.wrapS = THREE.ClampToEdgeWrapping;
      normalTex.wrapT = THREE.ClampToEdgeWrapping;
      normalTex.magFilter = THREE.LinearFilter;
      normalTex.minFilter = THREE.LinearMipmapLinearFilter;
      normalTex.generateMipmaps = true;
      normalTex.needsUpdate = true;

      const geo = new THREE.PlaneGeometry(widthX, depthZ, seg, seg);
      geo.rotateX(-Math.PI / 2);

      const pos = geo.attributes.position;
      const centerX = (minX + maxX) * 0.5;
      const centerZ = (minZ + maxZ) * 0.5;

      for (let iz = 0; iz <= seg; iz++) {
        const v = iz / seg;
        const py = Math.min(255, Math.round(v * 255));
        for (let ix = 0; ix <= seg; ix++) {
          const u = ix / seg;
          const px = Math.min(255, Math.round(u * 255));
          const rawH = fullElev[py * 256 + px];

          const worldX = minX + u * widthX;
          const worldZ = minZ + v * depthZ;
          const flatRes = this._applyFlattenInfo(worldX, worldZ, rawH);
          const physH = flatRes.h;

          // Keep physics elevation >= 0m, while recessing open sea floor (<= 0.12m outside airports)
          // slightly below WaterLayer (-0.25m) so Bohai Bay / Yellow Sea show animated specular waves!
          let visualH = physH;
          if (this.waterEnabled && rawH <= 0.12 && flatRes.blend < 0.05) {
            visualH = -2.6;
          }

          const vIdx = iz * stride + ix;
          elevGrid[vIdx] = physH;
          pos.setY(vIdx, visualH);
        }
      }

      geo.computeVertexNormals();

      const mat = new THREE.MeshStandardMaterial({
        map: satTex,
        normalMap: normalTex,
        normalScale: new THREE.Vector2(1.05, 1.05),
        roughness: 0.94,
        metalness: 0.0,
      });

      // Inject world-space micro-detail splatting (breaks up stretched satellite pixels at low altitude)
      const detailTex = this.microDetailTex;
      const detailScaleUniform = this.detailScaleUniform;
      chainOnBeforeCompile(mat, 'terrain_micro_detail_v1', (shader) => {
        shader.uniforms.uTerrainDetailTex = { value: detailTex };
        shader.uniforms.uTerrainDetailScale = detailScaleUniform;

        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
varying vec3 vTerrainWorldPos;
varying float vTerrainSlope;`,
          )
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
vTerrainWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
vTerrainSlope = 1.0 - clamp( abs( normal.y ), 0.0, 1.0 );`,
          );

        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
uniform sampler2D uTerrainDetailTex;
uniform float uTerrainDetailScale;
varying vec3 vTerrainWorldPos;
varying float vTerrainSlope;`,
          )
          .replace(
            '#include <map_fragment>',
            `#include <map_fragment>
if (uTerrainDetailScale > 0.01) {
  float tdDist = length(vTerrainWorldPos - cameraPosition);
  float tdNear = smoothstep(4600.0, 220.0, tdDist);
  if (tdNear > 0.005) {
    vec2 tdUv1 = vTerrainWorldPos.xz * 0.0095;
    vec2 tdUv2 = vTerrainWorldPos.xz * 0.042;
    vec3 tdS1 = texture2D(uTerrainDetailTex, tdUv1).rgb;
    vec3 tdS2 = texture2D(uTerrainDetailTex, tdUv2).rgb;
    float grain = (tdS1.r * 0.55 + tdS2.r * 0.45) - 0.5;
    float rockGrain = (tdS1.g * 0.5 + tdS2.g * 0.5) - 0.5;
    float slopeMix = smoothstep(0.12, 0.45, vTerrainSlope);
    float modFactor = 1.0 + mix(grain * 0.24, rockGrain * 0.36, slopeMix) * tdNear * uTerrainDetailScale;
    diffuseColor.rgb *= clamp(modFactor, 0.78, 1.24);
  }
}`,
          );
      });

      if (this.aerialUniforms) {
        applyAerialPerspective(mat, this.aerialUniforms);
      }

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(centerX, 0, centerZ);
      mesh.receiveShadow = true;
      mesh.visible = this.activeKeys.has(key);

      entry.elevGrid = elevGrid;
      entry.mesh = mesh;
      entry.loading = false;
      this._retryAfter.delete(key);
      this.group.add(mesh);

      // Reconcile parent/child LOD visibility cleanly now that this tile is ready
      this._reconcileVisibility();

      if (this.onTileLoaded && satTex.image) {
        this.onTileLoaded(entry, satTex.image, this.isFinestAvailable(z, x, y));
      }
    } catch (err) {
      // Remove failed entry so it never permanently poisons the tileCache, keep parent visible, and auto-retry!
      if (this.tileCache.get(key) === entry) {
        this.tileCache.delete(key);
        this._retryAfter.set(key, performance.now() + 2000);
        this._reconcileVisibility();
        this._scheduleRetry();
      }
      console.warn(`Terrain tile load failed (${key}), will retry:`, err);
    }
  }

  _applyFlattenInfo(worldX, worldZ, rawH) {
    let blend = 0;
    let target = rawH;
    for (const zone of this.flattenZones) {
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

  _applyFlatten(worldX, worldZ, rawH) {
    return this._applyFlattenInfo(worldX, worldZ, rawH).h;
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
