import * as THREE from 'three/webgpu';
import { DEG2RAD, clamp } from './geo.js';

/**
 * Real-world Beijing–Hebei expressways, ring roads, airport connectors, and urban arterials (WGS84).
 * Types:
 *   - 'expressway': 6-8 lane divided expressway with median barrier & highway streetlights (width ~28-34m)
 *   - 'ring': Beijing Ring Road / major urban expressway (width ~30-34m)
 *   - 'arterial': 4-lane urban boulevard / regional highway (width ~18-22m)
 */
const ROAD_DEFS = [
  // === ZBAA Beijing Capital Airport Expressways & Surroundings (immediately visible at takeoff/pattern!) ===
  {
    id: 's12_airport_expwy',
    name: '首都机场高速 S12',
    type: 'expressway',
    widthM: 32,
    speedMs: 28,
    pts: [
      [40.0785, 116.5825],
      [40.0680, 116.5785],
      [40.0540, 116.5665],
      [40.0365, 116.5440],
      [40.0225, 116.5260],
      [40.0080, 116.5080],
      [39.9920, 116.4895],
      [39.9745, 116.4730],
      [39.9585, 116.4585],
    ],
  },
  {
    id: 's51_airport_2nd_expwy',
    name: '首都机场第二高速 S51',
    type: 'expressway',
    widthM: 30,
    speedMs: 27,
    pts: [
      [40.0565, 116.6125],
      [40.0420, 116.6095],
      [40.0240, 116.6030],
      [40.0030, 116.5890],
      [39.9810, 116.5720],
      [39.9590, 116.5570],
      [39.9360, 116.5480],
      [39.9140, 116.5460],
    ],
  },
  {
    id: 's28_airport_north',
    name: '首都机场北线高速 S28',
    type: 'expressway',
    widthM: 28,
    speedMs: 26,
    pts: [
      [40.1060, 116.4400],
      [40.1075, 116.4850],
      [40.1095, 116.5350],
      [40.1110, 116.5780],
      [40.1120, 116.6250],
      [40.1115, 116.6780],
    ],
  },
  {
    id: 's32_jingping',
    name: '京平高速 S32',
    type: 'expressway',
    widthM: 28,
    speedMs: 27,
    pts: [
      [40.0225, 116.5260],
      [40.0235, 116.5650],
      [40.0250, 116.6150],
      [40.0290, 116.6750],
      [40.0420, 116.7450],
      [40.0680, 116.8400],
    ],
  },
  {
    id: 'shunyi_shunping',
    name: '顺平路 / 顺义主干道',
    type: 'arterial',
    widthM: 22,
    speedMs: 20,
    pts: [
      [40.1290, 116.5500],
      [40.1295, 116.6050],
      [40.1300, 116.6550],
      [40.1290, 116.7150],
      [40.1260, 116.7850],
    ],
  },
  {
    id: 'tianzhu_fuhou_ave',
    name: '天竺府前街 / 京密路 G101',
    type: 'arterial',
    widthM: 22,
    speedMs: 20,
    pts: [
      [39.9610, 116.4560],
      [39.9850, 116.4880],
      [40.0140, 116.5190],
      [40.0440, 116.5440],
      [40.0720, 116.5600],
      [40.1050, 116.5820],
      [40.1380, 116.6120],
      [40.1750, 116.6480],
    ],
  },
  {
    id: 'zbaa_east_ring_road',
    name: '首都机场东路 / 李天路',
    type: 'arterial',
    widthM: 20,
    speedMs: 19,
    pts: [
      [40.0250, 116.6320],
      [40.0550, 116.6340],
      [40.0840, 116.6360],
      [40.1120, 116.6380],
      [40.1320, 116.6520],
    ],
  },

  // === Beijing Concentric Ring Roads (Iconic 3rd, 4th, 5th, 6th Rings) ===
  {
    id: 'bj_3rd_ring',
    name: '北京三环路',
    type: 'ring',
    widthM: 32,
    speedMs: 24,
    closed: true,
    pts: [
      [39.9675, 116.3200],
      [39.9685, 116.3950],
      [39.9670, 116.4585],
      [39.9350, 116.4615],
      [39.9080, 116.4615],
      [39.8620, 116.4590],
      [39.8555, 116.3950],
      [39.8570, 116.3180],
      [39.9080, 116.3110],
      [39.9450, 116.3130],
    ],
  },
  {
    id: 'bj_4th_ring',
    name: '北京四环路',
    type: 'ring',
    widthM: 34,
    speedMs: 26,
    closed: true,
    pts: [
      [39.9865, 116.2920],
      [39.9880, 116.3900],
      [39.9860, 116.4840],
      [39.9450, 116.4910],
      [39.9080, 116.4915],
      [39.8420, 116.4890],
      [39.8325, 116.3950],
      [39.8350, 116.2880],
      [39.9080, 116.2780],
      [39.9550, 116.2800],
    ],
  },
  {
    id: 'bj_5th_ring',
    name: '北京五环路 S50',
    type: 'ring',
    widthM: 34,
    speedMs: 28,
    closed: true,
    pts: [
      [40.0180, 116.2550],
      [40.0225, 116.3920],
      [40.0160, 116.5120],
      [39.9750, 116.5440],
      [39.9080, 116.5480],
      [39.8120, 116.5350],
      [39.7840, 116.4200],
      [39.7860, 116.3100],
      [39.8250, 116.2350],
      [39.9080, 116.2150],
      [39.9780, 116.2240],
    ],
  },
  {
    id: 'bj_6th_ring',
    name: '北京六环路 G4501',
    type: 'expressway',
    widthM: 32,
    speedMs: 30,
    closed: true,
    pts: [
      [40.1480, 116.2650],
      [40.1560, 116.4400],
      [40.1460, 116.6450],
      [40.0720, 116.6950],
      [39.9650, 116.7150],
      [39.8450, 116.6900],
      [39.7280, 116.5800],
      [39.6980, 116.3850],
      [39.7180, 116.1950],
      [39.8450, 116.1050],
      [39.9850, 116.1080],
      [40.0950, 116.1650],
    ],
  },

  // === Central Beijing Iconic Axes ===
  {
    id: 'changan_avenue',
    name: '长安街 / 建国路 / 复兴路',
    type: 'arterial',
    widthM: 30,
    speedMs: 20,
    pts: [
      [39.9068, 116.1950],
      [39.9070, 116.2800],
      [39.9072, 116.3550],
      [39.9075, 116.4050],
      [39.9078, 116.4620],
      [39.9082, 116.5480],
      [39.9065, 116.6650],
    ],
  },
  {
    id: 'central_axis_north',
    name: '北中轴路 / 安立路',
    type: 'arterial',
    widthM: 24,
    speedMs: 20,
    pts: [
      [39.9500, 116.3970],
      [39.9880, 116.3980],
      [40.0250, 116.4050],
      [40.0680, 116.4150],
      [40.1150, 116.4250],
    ],
  },

  // === Radial National Expressways (Beijing -> Tianjin / Hebei) ===
  {
    id: 'g45_jingcheng',
    name: '京承高速 G45',
    type: 'expressway',
    widthM: 32,
    speedMs: 29,
    pts: [
      [39.9685, 116.4340],
      [39.9980, 116.4520],
      [40.0380, 116.4680],
      [40.0880, 116.4840],
      [40.1450, 116.5120],
      [40.2200, 116.5700],
      [40.3200, 116.7200],
      [40.4800, 117.0200],
      [40.7500, 117.5500],
      [40.9500, 117.9500],
    ],
  },
  {
    id: 's3501_daxing_expwy',
    name: '大兴机场高速 S3501',
    type: 'expressway',
    widthM: 34,
    speedMs: 30,
    pts: [
      [39.7860, 116.3820],
      [39.7350, 116.3880],
      [39.6750, 116.3960],
      [39.6150, 116.4040],
      [39.5620, 116.4080],
      [39.5240, 116.4105],
    ],
  },
  {
    id: 's3801_daxing_north',
    name: '大兴机场北线高速 S3801',
    type: 'expressway',
    widthM: 30,
    speedMs: 28,
    pts: [
      [39.5650, 116.2200],
      [39.5640, 116.3150],
      [39.5620, 116.4080],
      [39.5600, 116.5200],
      [39.5520, 116.6450],
    ],
  },
  {
    id: 'g2_jinghu',
    name: '京沪高速 G2 (北京–廊坊–天津)',
    type: 'expressway',
    widthM: 32,
    speedMs: 30,
    pts: [
      [39.8580, 116.4620],
      [39.8050, 116.5250],
      [39.7150, 116.6050],
      [39.5800, 116.7150],
      [39.4200, 116.8700],
      [39.2500, 117.0400],
      [39.1300, 117.2000],
    ],
  },
  {
    id: 'g1_jingha',
    name: '京哈高速 G1 (北京–唐山–秦皇岛)',
    type: 'expressway',
    widthM: 32,
    speedMs: 30,
    pts: [
      [39.8820, 116.4910],
      [39.8780, 116.6200],
      [39.8720, 116.8200],
      [39.8500, 117.1500],
      [39.7800, 117.6500],
      [39.6800, 118.1800],
      [39.7800, 118.8500],
      [39.9200, 119.5500],
    ],
  },
  {
    id: 'g4_jinggangao',
    name: '京港澳高速 G4 (北京–保定–石家庄–邯郸)',
    type: 'expressway',
    widthM: 32,
    speedMs: 30,
    pts: [
      [39.8650, 116.2900],
      [39.8050, 116.2000],
      [39.6800, 116.0800],
      [39.4200, 115.9200],
      [39.1000, 115.6800],
      [38.8700, 115.4800],
      [38.5200, 115.0500],
      [38.2800, 114.7200],
      [38.0500, 114.5600],
      [37.5500, 114.5300],
      [37.0500, 114.5200],
      [36.6200, 114.5400],
    ],
  },
  {
    id: 'g6_jingzang',
    name: '京藏高速 G6 (北京–昌平–张家口)',
    type: 'expressway',
    widthM: 30,
    speedMs: 28,
    pts: [
      [39.9680, 116.3780],
      [40.0250, 116.3450],
      [40.1150, 116.2850],
      [40.2200, 116.2100],
      [40.3550, 115.9800],
      [40.5100, 115.5500],
      [40.6900, 115.1400],
      [40.8100, 114.8900],
    ],
  },

  // === Hebei Airport & City Connector Highways ===
  {
    id: 'zbsj_connector',
    name: '石家庄正定机场高速',
    type: 'expressway',
    widthM: 28,
    speedMs: 26,
    pts: [
      [38.2760, 114.7020],
      [38.2450, 114.6850],
      [38.1900, 114.6300],
      [38.1200, 114.5750],
      [38.0500, 114.5200],
    ],
  },
  {
    id: 'zbtj_connector',
    name: '天津滨海机场高速',
    type: 'expressway',
    widthM: 28,
    speedMs: 26,
    pts: [
      [39.1380, 117.3450],
      [39.1420, 117.2950],
      [39.1360, 117.2450],
      [39.1260, 117.2000],
    ],
  },
  {
    id: 'zbsn_connector',
    name: '唐山机场连接线',
    type: 'arterial',
    widthM: 22,
    speedMs: 22,
    pts: [
      [39.7100, 118.0150],
      [39.6850, 118.0700],
      [39.6550, 118.1300],
      [39.6300, 118.1800],
    ],
  },
];

/**
 * Renders 3D terrain-draped expressways, Beijing ring roads, airport connectors,
 * highway streetlights, and live GPU-instanced two-way moving traffic (cars + headlights/taillights).
 */
export class RoadNetworkManager {
  constructor(scene, projection) {
    this.scene = scene;
    this.projection = projection;

    this.enabled = true;
    this.group = new THREE.Group();
    this.group.name = 'RoadNetworkGroup';
    this.scene.add(this.group);

    this.roadMeshesGroup = new THREE.Group();
    this.group.add(this.roadMeshesGroup);

    this.lightsGroup = new THREE.Group();
    this.group.add(this.lightsGroup);

    this.trafficGroup = new THREE.Group();
    this.group.add(this.trafficGroup);

    this.exclusionZones = [];
    this.polylines = []; // built local polylines { def, pts: [{x,z,y,dist,dirX,dirZ}], totalLen, bbox, mesh, settled }
    this.vehicles = []; // { roadIdx, dist, laneSign, speed, colorHex }
    this.streetLights = []; // { x, y, z, roadIdx, ptIdx }

    this._elapsed = 0;
    this._redrapeTimer = 0;
    this._currentTimeOfDay = 'day';

    // Shared procedural PBR road materials
    this.materials = this._createRoadMaterials();

    // Shared instanced traffic meshes
    this._carInst = null;
    this._headlightInst = null;
    this._taillightInst = null;
    this._lampPoleInst = null;
    this._lampBulbInst = null;
    this._lampBulbMat = null;
    this._dummy = new THREE.Object3D();
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    this.group.visible = this.enabled;
  }

  setAerialUniforms() {
    // Aerial perspective is now applied globally via scene.fogNode in EnvironmentManager.
  }

  /** Fast check used by CityBuildingsManager so buildings never spawn on top of 3D highways. */
  isOnRoad(wx, wz, padM = 8) {
    for (const pl of this.polylines) {
      const b = pl.bbox;
      const halfW = pl.def.widthM * 0.5 + padM;
      if (wx < b.minX - halfW || wx > b.maxX + halfW || wz < b.minZ - halfW || wz > b.maxZ + halfW) {
        continue;
      }
      const halfW2 = halfW * halfW;
      const pts = pl.pts;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const c = pts[i + 1];
        const abx = c.x - a.x;
        const abz = c.z - a.z;
        const abLen2 = abx * abx + abz * abz;
        if (abLen2 < 1) continue;
        const t = clamp(((wx - a.x) * abx + (wz - a.z) * abz) / abLen2, 0, 1);
        const px = a.x + abx * t;
        const pz = a.z + abz * t;
        const dx = wx - px;
        const dz = wz - pz;
        if (dx * dx + dz * dz <= halfW2) return true;
      }
    }
    return false;
  }

  /**
   * Rebuilds the 3D road network in local coordinates for the active airport origin,
   * clipping out airport runways/aprons and populating streetlights + moving 3D traffic.
   */
  resetForWorld(activeRunwaysLocal = [], destRunwaysLocal = [], terrainManager = null, defaultElevM = 35, facilityZones = []) {
    this._clear();

    // Build airport runway/apron exclusion rectangles
    this.exclusionZones = [];
    const addExcl = (runways) => {
      for (let i = 0; i < runways.length; i++) {
        const r = runways[i];
        const hRad = r.headingDeg * DEG2RAD;
        const dirX = Math.sin(hRad);
        const dirZ = -Math.cos(hRad);
        const rightX = Math.cos(hRad);
        const rightZ = Math.sin(hRad);
        this.exclusionZones.push({
          cx: r.centerX,
          cz: r.centerZ,
          halfL: r.lengthM * 0.5 + 320,
          halfW: Math.max(r.widthM * 0.5 + 150, 200),
          dirX,
          dirZ,
          rightX,
          rightZ,
        });
      }
    };
    addExcl(activeRunwaysLocal);
    addExcl(destRunwaysLocal);
    for (const fz of facilityZones) {
      this.exclusionZones.push({ ...fz });
    }

    const maxRadiusM = 95000; // Build roads within 95 km of active airport
    const sampleY = (x, z) => {
      if (terrainManager) {
        const y = terrainManager.getElevationAt(x, z);
        if (Number.isFinite(y)) return y;
      }
      return defaultElevM;
    };

    for (const def of ROAD_DEFS) {
      // Project control points to local XZ
      const ctrl = def.pts.map(([lat, lon]) => this.projection.latLonToXZ(lat, lon));
      // Quick proximity check
      let minDist = Infinity;
      for (const p of ctrl) {
        const d = Math.hypot(p.x, p.z);
        if (d < minDist) minDist = d;
      }
      if (minDist > maxRadiusM) continue;

      // Smoothly interpolate via Catmull-Rom curve & subdivide every ~160m so ribbons hug 3D terrain
      const curvePts = ctrl.map((p) => new THREE.Vector3(p.x, 0, p.z));
      const curve = new THREE.CatmullRomCurve3(curvePts, Boolean(def.closed), 'centripetal', 0.5);
      const approxLen = curve.getLength();
      const divisions = clamp(Math.round(approxLen / 160), 16, 420);
      const sampled3 = curve.getPoints(divisions);

      // Split curve into contiguous runs that stay within maxRadiusM and outside airport runways
      let currentRun = [];
      const runs = [];
      for (const sp of sampled3) {
        const insideRange = Math.hypot(sp.x, sp.z) <= maxRadiusM + 12000;
        const blocked = this._isInExclusionZone(sp.x, sp.z);
        if (insideRange && !blocked) {
          currentRun.push({ x: sp.x, z: sp.z, y: sampleY(sp.x, sp.z) });
        } else if (currentRun.length >= 2) {
          runs.push(currentRun);
          currentRun = [];
        } else {
          currentRun = [];
        }
      }
      if (currentRun.length >= 2) runs.push(currentRun);

      for (const run of runs) {
        const pl = this._buildRibbonPolyline(def, run);
        if (pl) this.polylines.push(pl);
      }
    }

    this._buildStreetLights();
    this._buildTrafficFleet();
    this._applyTimeOfDay(this._currentTimeOfDay);
  }

  /** Re-drapes road ribbons & streetlights onto freshly streamed high-res DEM terrain tiles. */
  redrapeToTerrain(terrainManager, playerPos) {
    if (!terrainManager || !playerPos) return;

    for (const pl of this.polylines) {
      const b = pl.bbox;
      const cx = (b.minX + b.maxX) * 0.5;
      const cz = (b.minZ + b.maxZ) * 0.5;
      if (Math.hypot(cx - playerPos.x, cz - playerPos.z) > 45000) continue;

      const posAttr = pl.mesh.geometry.attributes.position;
      const pts = pl.pts;
      let changed = false;
      for (let i = 0; i < pts.length; i++) {
        const pt = pts[i];
        const newY = terrainManager.getElevationAt(pt.x, pt.z);
        if (Number.isFinite(newY) && Math.abs(newY - pt.y) > 0.12) {
          pt.y = newY;
          const roadY = newY + 0.55;
          posAttr.setY(i * 2, roadY);
          posAttr.setY(i * 2 + 1, roadY);
          changed = true;
        }
      }
      if (changed) {
        posAttr.needsUpdate = true;
        pl.mesh.geometry.computeVertexNormals();
      }
    }

    // Re-seat streetlights too
    if (this._lampPoleInst && this._lampBulbInst && this.streetLights.length > 0) {
      let dirty = false;
      for (let i = 0; i < this.streetLights.length; i++) {
        const sl = this.streetLights[i];
        const pt = this.polylines[sl.roadIdx]?.pts[sl.ptIdx];
        if (!pt) continue;
        if (Math.abs(pt.y - sl.y) > 0.12) {
          sl.y = pt.y;
          this._dummy.position.set(sl.x, sl.y + 4.5, sl.z);
          this._dummy.rotation.set(0, 0, 0);
          this._dummy.scale.set(1, 1, 1);
          this._dummy.updateMatrix();
          this._lampPoleInst.setMatrixAt(i, this._dummy.matrix);

          this._dummy.position.set(sl.x, sl.y + 9.2, sl.z);
          this._dummy.updateMatrix();
          this._lampBulbInst.setMatrixAt(i, this._dummy.matrix);
          dirty = true;
        }
      }
      if (dirty) {
        this._lampPoleInst.instanceMatrix.needsUpdate = true;
        this._lampBulbInst.instanceMatrix.needsUpdate = true;
      }
    }
  }

  /** Animates 3D highway traffic, syncs day/night road illumination, and refreshes terrain draping. */
  update(dt, playerPos, timeOfDay, terrainManager) {
    this._elapsed += dt;

    if (timeOfDay !== this._currentTimeOfDay) {
      this._currentTimeOfDay = timeOfDay;
      this._applyTimeOfDay(timeOfDay);
    }

    if (!this.enabled) return;

    // Periodically re-drape nearby road vertices as higher-LOD terrain tiles finish streaming
    this._redrapeTimer += dt;
    if (this._redrapeTimer > 1.2 && terrainManager && playerPos) {
      this._redrapeTimer = 0;
      this.redrapeToTerrain(terrainManager, playerPos);
    }

    // Update live moving 3D cars + headlights + taillights
    if (this._carInst && this.vehicles.length > 0) {
      const dummy = this._dummy;
      const isNight = timeOfDay === 'night' || timeOfDay === 'dusk' || timeOfDay === 'dawn';
      const headScale = isNight ? 1.35 : 0.45;
      const tailScale = isNight ? 1.25 : 0.4;

      for (let i = 0; i < this.vehicles.length; i++) {
        const v = this.vehicles[i];
        const pl = this.polylines[v.roadIdx];
        if (!pl || pl.totalLen < 50) continue;

        v.dist += v.speed * dt * v.laneSign;
        if (v.dist > pl.totalLen) v.dist -= pl.totalLen;
        else if (v.dist < 0) v.dist += pl.totalLen;

        // Sample position & tangent along polyline
        const sample = this._samplePolylineAtDist(pl, v.dist);
        const dirX = sample.dirX * v.laneSign;
        const dirZ = sample.dirZ * v.laneSign;
        // Right-hand driving lane offset (China RHT)
        const rightX = -dirZ;
        const rightZ = dirX;
        const laneOffset = pl.def.widthM * (v.laneOffsetFrac);

        const cx = sample.x + rightX * laneOffset;
        const cz = sample.z + rightZ * laneOffset;
        const cy = sample.y + 0.55;
        const yaw = Math.atan2(dirX, dirZ);

        // Car body
        dummy.position.set(cx, cy + v.height * 0.5, cz);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(v.width, v.height, v.length);
        dummy.updateMatrix();
        this._carInst.setMatrixAt(i, dummy.matrix);

        // Front headlight glow point
        dummy.position.set(cx + dirX * (v.length * 0.55), cy + 1.0, cz + dirZ * (v.length * 0.55));
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(v.width * 0.9 * headScale, 0.75 * headScale, 1.3 * headScale);
        dummy.updateMatrix();
        this._headlightInst.setMatrixAt(i, dummy.matrix);

        // Rear taillight glow point
        dummy.position.set(cx - dirX * (v.length * 0.55), cy + 1.0, cz - dirZ * (v.length * 0.55));
        dummy.scale.set(v.width * 0.85 * tailScale, 0.65 * tailScale, 1.1 * tailScale);
        dummy.updateMatrix();
        this._taillightInst.setMatrixAt(i, dummy.matrix);
      }

      this._carInst.instanceMatrix.needsUpdate = true;
      this._headlightInst.instanceMatrix.needsUpdate = true;
      this._taillightInst.instanceMatrix.needsUpdate = true;
    }
  }

  // =========================================================================
  // GEOMETRY, TRAFFIC & STREETLIGHT BUILDERS
  // =========================================================================

  _clear() {
    const disposedGeos = new Set();
    const disposedMats = new Set();
    const disposeGroup = (grp, disposeMat = false) => {
      while (grp.children.length > 0) {
        const ch = grp.children[0];
        grp.remove(ch);
        ch.traverse((o) => {
          if (o.isInstancedMesh) o.dispose();
          if (o.geometry && !disposedGeos.has(o.geometry)) {
            disposedGeos.add(o.geometry);
            o.geometry.dispose();
          }
          if (disposeMat && o.material) {
            const ms = Array.isArray(o.material) ? o.material : [o.material];
            ms.forEach((m) => {
              if (disposedMats.has(m)) return;
              disposedMats.add(m);
              m.dispose();
            });
          }
        });
      }
    };
    disposeGroup(this.roadMeshesGroup, false);
    disposeGroup(this.lightsGroup, true);
    disposeGroup(this.trafficGroup, true);

    this.polylines = [];
    this.vehicles = [];
    this.streetLights = [];
    this._carInst = null;
    this._headlightInst = null;
    this._taillightInst = null;
    this._lampPoleInst = null;
    this._lampBulbInst = null;
    this._lampBulbMat = null;
  }

  _buildRibbonPolyline(def, rawPts) {
    if (rawPts.length < 2) return null;

    // Precompute cumulative distance, tangent & bounding box
    const pts = [];
    let accDist = 0;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;

    for (let i = 0; i < rawPts.length; i++) {
      const p = rawPts[i];
      if (i > 0) {
        accDist += Math.hypot(p.x - rawPts[i - 1].x, p.z - rawPts[i - 1].z);
      }
      const prev = rawPts[Math.max(0, i - 1)];
      const next = rawPts[Math.min(rawPts.length - 1, i + 1)];
      let dx = next.x - prev.x;
      let dz = next.z - prev.z;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;

      pts.push({ x: p.x, z: p.z, y: p.y, dist: accDist, dirX: dx, dirZ: dz });
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }

    if (accDist < 120) return null;

    const n = pts.length;
    const halfW = def.widthM * 0.5;
    const positions = new Float32Array(n * 2 * 3);
    const uvs = new Float32Array(n * 2 * 2);
    const indices = new Uint32Array((n - 1) * 6);
    const repeatLenM = def.type === 'arterial' ? 38 : 48;

    for (let i = 0; i < n; i++) {
      const pt = pts[i];
      // Right vector perpendicular to tangent
      const rx = -pt.dirZ;
      const rz = pt.dirX;
      const roadY = pt.y + 0.55;

      // Left edge vertex
      positions[i * 6] = pt.x - rx * halfW;
      positions[i * 6 + 1] = roadY;
      positions[i * 6 + 2] = pt.z - rz * halfW;

      // Right edge vertex
      positions[i * 6 + 3] = pt.x + rx * halfW;
      positions[i * 6 + 4] = roadY;
      positions[i * 6 + 5] = pt.z + rz * halfW;

      const vCoord = pt.dist / repeatLenM;
      uvs[i * 4] = 0;
      uvs[i * 4 + 1] = vCoord;
      uvs[i * 4 + 2] = 1;
      uvs[i * 4 + 3] = vCoord;

      if (i < n - 1) {
        const base = i * 2;
        const idx = i * 6;
        indices[idx] = base;
        indices[idx + 1] = base + 2;
        indices[idx + 2] = base + 1;
        indices[idx + 3] = base + 1;
        indices[idx + 4] = base + 2;
        indices[idx + 5] = base + 3;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();

    const mat = def.type === 'arterial' ? this.materials.arterial : this.materials.expressway;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.name = `Road_${def.id}`;
    this.roadMeshesGroup.add(mesh);

    return {
      def,
      pts,
      totalLen: accDist,
      bbox: { minX, maxX, minZ, maxZ },
      mesh,
    };
  }

  _buildStreetLights() {
    this.streetLights = [];
    const maxLampDistM = 34000; // Place physical streetlights on highways within 34 km of active airport
    const maxLamps = 1600;

    for (let rIdx = 0; rIdx < this.polylines.length; rIdx++) {
      const pl = this.polylines[rIdx];
      if (this.streetLights.length >= maxLamps) break;
      const stepPts = pl.def.type === 'arterial' ? 2 : 1; // ~160-320m spacing along median
      for (let i = 1; i < pl.pts.length - 1; i += stepPts) {
        if (this.streetLights.length >= maxLamps) break;
        const pt = pl.pts[i];
        if (Math.hypot(pt.x, pt.z) > maxLampDistM) continue;
        this.streetLights.push({ x: pt.x, y: pt.y, z: pt.z, roadIdx: rIdx, ptIdx: i });
      }
    }

    const count = this.streetLights.length;
    if (count === 0) return;

    const poleGeo = new THREE.CylinderGeometry(0.18, 0.28, 9.0, 5);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x8e99a6, roughness: 0.6, metalness: 0.4 });
    const bulbGeo = new THREE.SphereGeometry(1.15, 6, 6);
    // HDR warm-sodium highway streetlight color triggers soft Bloom at dusk/night
    const bulbMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.1, 1.62, 0.85),
      toneMapped: false,
    });

    const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, count);
    const bulbInst = new THREE.InstancedMesh(bulbGeo, bulbMat, count);
    const dummy = this._dummy;

    for (let i = 0; i < count; i++) {
      const sl = this.streetLights[i];
      dummy.position.set(sl.x, sl.y + 4.5, sl.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poleInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(sl.x, sl.y + 9.2, sl.z);
      dummy.updateMatrix();
      bulbInst.setMatrixAt(i, dummy.matrix);
    }
    poleInst.instanceMatrix.needsUpdate = true;
    bulbInst.instanceMatrix.needsUpdate = true;
    poleInst.computeBoundingSphere();
    bulbInst.computeBoundingSphere();

    this.lightsGroup.add(poleInst, bulbInst);
    this._lampPoleInst = poleInst;
    this._lampBulbInst = bulbInst;
    this._lampBulbMat = bulbMat;
  }

  _buildTrafficFleet() {
    this.vehicles = [];
    const carPalette = [0xf1f5f9, 0xcbd5e1, 0x334155, 0x1e293b, 0x94a3b8, 0xdc2626, 0x2563eb, 0xeab308];
    const maxVehicles = 900;

    for (let rIdx = 0; rIdx < this.polylines.length; rIdx++) {
      const pl = this.polylines[rIdx];
      if (this.vehicles.length >= maxVehicles) break;
      const b = pl.bbox;
      const cx = (b.minX + b.maxX) * 0.5;
      const cz = (b.minZ + b.maxZ) * 0.5;
      if (Math.hypot(cx, cz) > 55000) continue;

      const densityPerKm = pl.def.type === 'ring' ? 3.2 : pl.def.type === 'expressway' ? 2.4 : 1.8;
      const count = clamp(Math.round((pl.totalLen / 1000) * densityPerKm), 4, 85);

      for (let k = 0; k < count; k++) {
        if (this.vehicles.length >= maxVehicles) break;
        const laneSign = k % 2 === 0 ? 1 : -1;
        const isTruck = (k * 7 + rIdx * 3) % 9 === 0;
        const laneFrac = ((k * 5 + rIdx) % 2 === 0 ? 0.16 : 0.34);
        const speedJitter = 0.8 + ((k * 17 + rIdx * 11) % 10) * 0.04;

        this.vehicles.push({
          roadIdx: rIdx,
          dist: ((k + 0.37) / count) * pl.totalLen,
          laneSign,
          laneOffsetFrac: laneFrac,
          speed: (pl.def.speedMs || 24) * (isTruck ? 0.78 : speedJitter),
          width: isTruck ? 2.6 : 2.0,
          height: isTruck ? 3.1 : 1.55,
          length: isTruck ? 9.5 : 4.6,
          colorHex: isTruck ? 0xe2e8f0 : carPalette[(k + rIdx * 3) % carPalette.length],
        });
      }
    }

    const total = this.vehicles.length;
    if (total === 0) return;

    const carGeo = new THREE.BoxGeometry(1, 1, 1);
    const carMat = new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0.35 });
    const carInst = new THREE.InstancedMesh(carGeo, carMat, total);
    carInst.frustumCulled = false;

    const glowGeo = new THREE.BoxGeometry(1, 1, 1);
    // HDR vehicle headlights & ruby taillights create realistic nighttime highway light streams
    const headMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.2, 2.08, 1.78),
      toneMapped: false,
    });
    const tailMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.45, 0.22, 0.28),
      toneMapped: false,
    });
    const headInst = new THREE.InstancedMesh(glowGeo, headMat, total);
    const tailInst = new THREE.InstancedMesh(glowGeo, tailMat, total);
    headInst.frustumCulled = false;
    tailInst.frustumCulled = false;

    const col = new THREE.Color();
    for (let i = 0; i < total; i++) {
      col.setHex(this.vehicles[i].colorHex);
      carInst.setColorAt(i, col);
    }
    if (carInst.instanceColor) carInst.instanceColor.needsUpdate = true;

    this.trafficGroup.add(carInst, headInst, tailInst);
    this._carInst = carInst;
    this._headlightInst = headInst;
    this._taillightInst = tailInst;
  }

  _samplePolylineAtDist(pl, targetDist) {
    const pts = pl.pts;
    let lo = 0;
    let hi = pts.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].dist <= targetDist) lo = mid;
      else hi = mid;
    }
    const a = pts[lo];
    const b = pts[hi];
    const span = Math.max(0.001, b.dist - a.dist);
    const t = clamp((targetDist - a.dist) / span, 0, 1);
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    return {
      x: a.x + dx * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + dz * t,
      dirX: dx / len,
      dirZ: dz / len,
    };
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

  _applyTimeOfDay(timeOfDay) {
    const isNight = timeOfDay === 'night';
    const isTwilight = timeOfDay === 'dusk' || timeOfDay === 'dawn';
    const roadGlow = isNight ? 0.95 : isTwilight ? 0.42 : 0.0;

    this.materials.expressway.emissiveIntensity = roadGlow;
    this.materials.arterial.emissiveIntensity = roadGlow * 0.8;

    if (this._lampBulbInst) {
      this._lampBulbInst.visible = isNight || isTwilight;
    }
    if (this._lampBulbMat) {
      this._lampBulbMat.color.setHex(isNight ? 0xffd07a : 0xffb85c);
    }
  }

  // =========================================================================
  // PROCEDURAL HIGH-RES ASPHALT & LANE MARKING TEXTURES
  // =========================================================================

  _createRoadMaterials() {
    const makeRoadMat = (isExpressway) => {
      const w = 512;
      const h = 256;
      const cMap = document.createElement('canvas');
      const cEmis = document.createElement('canvas');
      cMap.width = cEmis.width = w;
      cMap.height = cEmis.height = h;
      const ctx = cMap.getContext('2d');
      const ctxE = cEmis.getContext('2d');

      // Base concrete shoulders / curbs
      ctx.fillStyle = '#737980';
      ctx.fillRect(0, 0, w, h);

      // Asphalt carriageway
      const margin = 20;
      ctx.fillStyle = isExpressway ? '#353a40' : '#3d4248';
      ctx.fillRect(margin, 0, w - margin * 2, h);

      // Subtle asphalt mineral grain & tire wear tracks
      for (let i = 0; i < 3200; i++) {
        const rx = margin + ((i * 73) % (w - margin * 2));
        const ry = (i * 137) % h;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.06)';
        ctx.fillRect(rx, ry, 2, 3);
      }

      // Subtle darker wheel ruts per lane
      ctx.fillStyle = 'rgba(0,0,0,0.12)';
      const laneCenters = isExpressway ? [78, 138, 198, 314, 374, 434] : [100, 185, 327, 412];
      for (const lx of laneCenters) {
        ctx.fillRect(lx - 14, 0, 28, h);
      }

      // Crisp white outer shoulder lines
      ctx.fillStyle = '#eef2f6';
      ctx.fillRect(margin + 12, 0, 6, h);
      ctx.fillRect(w - margin - 18, 0, 6, h);

      // Center median divider
      if (isExpressway) {
        // Raised concrete median + green/gray barrier + twin yellow edge lines
        ctx.fillStyle = '#8b929a';
        ctx.fillRect(w / 2 - 14, 0, 28, h);
        ctx.fillStyle = '#536252';
        ctx.fillRect(w / 2 - 6, 0, 12, h);
        ctx.fillStyle = '#facc15';
        ctx.fillRect(w / 2 - 20, 0, 4, h);
        ctx.fillRect(w / 2 + 16, 0, 4, h);

        // Dashed white lane dividers (3 lanes each way)
        ctx.fillStyle = '#e2e8f0';
        for (const dx of [108, 168, 344, 404]) {
          for (let y = 14; y < h; y += 64) {
            ctx.fillRect(dx - 2, y, 4, 30);
          }
        }
      } else {
        // Double yellow center line for 4-lane arterial
        ctx.fillStyle = '#facc15';
        ctx.fillRect(w / 2 - 7, 0, 4, h);
        ctx.fillRect(w / 2 + 3, 0, 4, h);

        // Dashed white lane dividers (2 lanes each way)
        ctx.fillStyle = '#e2e8f0';
        for (const dx of [142, 370]) {
          for (let y = 16; y < h; y += 64) {
            ctx.fillRect(dx - 2, y, 4, 28);
          }
        }
      }

      // Night-time golden streetlight pool emissive map (so ring roads & expressways glow realistically at night!)
      ctxE.fillStyle = '#000000';
      ctxE.fillRect(0, 0, w, h);
      const glowCenters = isExpressway ? [[w / 2, h * 0.25], [w / 2, h * 0.75]] : [[w / 2, h * 0.5]];
      for (const [gx, gy] of glowCenters) {
        const g = ctxE.createRadialGradient(gx, gy, 8, gx, gy, w * 0.44);
        g.addColorStop(0, 'rgba(255, 205, 115, 0.72)');
        g.addColorStop(0.45, 'rgba(255, 175, 80, 0.26)');
        g.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctxE.fillStyle = g;
        ctxE.fillRect(margin, 0, w - margin * 2, h);
      }

      const mapTex = new THREE.CanvasTexture(cMap);
      mapTex.colorSpace = THREE.SRGBColorSpace;
      mapTex.wrapS = THREE.ClampToEdgeWrapping;
      mapTex.wrapT = THREE.RepeatWrapping;
      mapTex.anisotropy = 8;

      const emisTex = new THREE.CanvasTexture(cEmis);
      emisTex.colorSpace = THREE.SRGBColorSpace;
      emisTex.wrapS = THREE.ClampToEdgeWrapping;
      emisTex.wrapT = THREE.RepeatWrapping;
      emisTex.anisotropy = 4;

      return new THREE.MeshStandardMaterial({
        map: mapTex,
        emissive: new THREE.Color(0xffca7a),
        emissiveMap: emisTex,
        emissiveIntensity: 0.0,
        roughness: 0.88,
        metalness: 0.04,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      });
    };

    return {
      expressway: makeRoadMat(true),
      arterial: makeRoadMat(false),
    };
  }
}
