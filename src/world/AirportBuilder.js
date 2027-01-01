import * as THREE from 'three/webgpu';
import {
  Fn,
  uniform,
  vec2,
  vec3,
  vec4,
  float,
  clamp,
  max,
  smoothstep,
  mix,
  pow,
  sin,
  cos,
  texture,
  normalize,
  positionWorld,
  cameraPosition,
  materialRoughness,
} from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { createRunwayCanvasTexture, createRunwayPbrCanvases } from '../../environment/runwayTextureGenerator.js';
import { DEG2RAD } from './geo.js';
import { buildNearRunwayProps, updateNearRunwayProps } from './AirportPropsBuilder.js';

/**
 * Returns local-XZ rectangular exclusion / terrain-flattening zones for the active
 * airport's real-world terminal & apron complex so terrain stays flat under terminals
 * and auto-generated city buildings/roads never overlap airport facilities.
 */
export function getAirportFacilityZones(airport, runwaysLocal, projection) {
  const zones = [];
  if (!airport || !runwaysLocal?.length) return zones;

  if (airport.icao === 'ZBAA' && projection) {
    // Full ZBAA 3-runway airfield terrain flattening & building exclusion zones
    const hRad = 353.2 * DEG2RAD;
    const dirs = { dirX: Math.sin(hRad), dirZ: -Math.cos(hRad), rightX: Math.cos(hRad), rightZ: Math.sin(hRad) };
    // 1. East Field: T3C/D/E/GTC + Runway 01/19 + Runway 18L/36R + North Cargo + West Remote Stands
    const east = projection.latLonToXZ(40.0750, 116.6050);
    zones.push({ cx: east.x, cz: east.z, halfL: 3450, halfW: 1380, ...dirs });
    // 2. West Field: T1/T2 + Ameco Hangars + Runway 18R/36L + North Cargo
    const west = projection.latLonToXZ(40.0910, 116.5825);
    zones.push({ cx: west.x, cz: west.z, halfL: 2150, halfW: 1120, ...dirs });
    return zones;
  }

  if (airport.icao === 'ZBAD' && projection) {
    // Full ZBAD 4-runway airfield terrain flattening & building exclusion zones
    const hMain = 353.1 * DEG2RAD;
    const dMain = { dirX: Math.sin(hMain), dirZ: -Math.cos(hMain), rightX: Math.cos(hMain), rightZ: Math.sin(hMain) };
    // 1. Central Starfish + West Dual Runways (17R/35L, 17L/35R) + South Remote Aprons
    const core = projection.latLonToXZ(39.5030, 116.4045);
    zones.push({ cx: core.x, cz: core.z, halfL: 2450, halfW: 1950, ...dMain });
    // 2. East Runway (01L/19R) + East Cargo & Parallel Taxiways
    const east = projection.latLonToXZ(39.4880, 116.4265);
    zones.push({ cx: east.x, cz: east.z, halfL: 2550, halfW: 850, ...dMain });
    // 3. North-East Crosswind Runway (11L/29R) + North Parallel Concrete Taxiway
    const ne = projection.latLonToXZ(39.5122, 116.4505);
    const hNe = 103.2 * DEG2RAD;
    zones.push({
      cx: ne.x,
      cz: ne.z,
      halfL: 2350,
      halfW: 540,
      dirX: Math.sin(hNe),
      dirZ: -Math.cos(hNe),
      rightX: Math.cos(hNe),
      rightZ: Math.sin(hNe),
    });
    return zones;
  }

  // Large / Regional / VIP / GA airports: exclude real terminalSide & full airfield perimeter
  const r = runwaysLocal[0];
  const side = airport.terminalSide ?? 1;
  const isGa = airport.archStyle === 'ga_airfield';
  const isLarge = airport.type === 'large_airport' || airport.archStyle === 'zbaa_hub' || airport.archStyle === 'zbad_hub';
  const hRad = r.headingDeg * DEG2RAD;
  const dirX = Math.sin(hRad);
  const dirZ = -Math.cos(hRad);
  const rightX = Math.cos(hRad);
  const rightZ = Math.sin(hRad);

  if (isLarge) {
    // Cover all runways + generous terminal/apron side corridor so airfield grass sits 100% flat
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const rw of runwaysLocal) {
      const pts = [
        [rw.leX, rw.leZ],
        [rw.heX, rw.heZ],
      ];
      for (const [px, pz] of pts) {
        const dx = px - r.centerX;
        const dz = pz - r.centerZ;
        const u = dx * dirX + dz * dirZ;
        const v = dx * rightX + dz * rightZ;
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
    }
    const termExtent = airport.archStyle === 'zbaa_hub' || airport.archStyle === 'zbad_hub' ? 880 : 620;
    if (side >= 0) maxV = Math.max(maxV, termExtent);
    else minV = Math.min(minV, -termExtent);
    minU -= 320;
    maxU += 320;
    minV -= 280;
    maxV += 280;
    const midU = 0.5 * (minU + maxU);
    const midV = 0.5 * (minV + maxV);
    zones.push({
      cx: r.centerX + dirX * midU + rightX * midV,
      cz: r.centerZ + dirZ * midU + rightZ * midV,
      halfL: 0.5 * (maxU - minU),
      halfW: 0.5 * (maxV - minV),
      dirX,
      dirZ,
      rightX,
      rightZ,
    });
    return zones;
  }

  const offset = r.widthM * 0.5 + (isGa ? 120 : 280);
  zones.push({
    cx: r.centerX + rightX * offset * side,
    cz: r.centerZ + rightZ * offset * side,
    halfL: Math.max(r.lengthM * (isGa ? 0.45 : 0.44), isGa ? 260 : 580),
    halfW: isGa ? 160 : 340,
    dirX,
    dirZ,
    rightX,
    rightZ,
  });
  return zones;
}

/**
 * Generates reusable procedural architectural CanvasTextures for realistic airport
 * terminals, curtain walls, roofs, aprons, taxiways, and hangars.
 */
function createAirportTexturePack() {
  const makeTex = (w, h, drawFn, repeatX = 1, repeatY = 1) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    drawFn(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeatX, repeatY);
    t.anisotropy = 4;
    return t;
  };

  // 1. Modern terminal mullioned glass curtain wall
  const glassCurtain = makeTex(256, 256, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#385d82');
    grad.addColorStop(0.5, '#4c79a4');
    grad.addColorStop(1, '#263f5b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle interior concourse floor slab glow
    ctx.fillStyle = 'rgba(255, 232, 185, 0.18)';
    ctx.fillRect(0, h * 0.42, w, h * 0.14);
    ctx.fillRect(0, h * 0.78, w, h * 0.12);

    // Horizontal aluminum spandrels
    ctx.fillStyle = '#1e293b';
    for (let y = 0; y < h; y += 64) {
      ctx.fillRect(0, y, w, 6);
    }
    // Vertical aluminum mullions
    ctx.fillStyle = '#cbd5e1';
    for (let x = 0; x < w; x += 32) {
      ctx.fillRect(x, 0, 3, h);
    }
    // Diagonal sky glint streaks
    ctx.fillStyle = 'rgba(224, 242, 254, 0.11)';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.3);
    ctx.lineTo(w * 0.45, 0);
    ctx.lineTo(w * 0.65, 0);
    ctx.lineTo(0, h * 0.55);
    ctx.closePath();
    ctx.fill();
  });

  // 2. ZBAA T3 Iconic Golden-Amber & Imperial-Crimson ribbed skylight dragon roof
  const zbaaDragonRoof = makeTex(256, 256, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0.0, '#b9442a'); // Imperial red wing eaves
    grad.addColorStop(0.22, '#cf7a32');
    grad.addColorStop(0.50, '#e3ad4b'); // Golden amber spine
    grad.addColorStop(0.78, '#cf7a32');
    grad.addColorStop(1.0, '#b9442a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Iconic triangular skylight strips across the dragon back
    ctx.fillStyle = 'rgba(226, 240, 252, 0.46)';
    for (let y = 16; y < h; y += 32) {
      for (let x = 24; x < w - 24; x += 36) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + 22, y);
        ctx.lineTo(x + 11, y + 14);
        ctx.closePath();
        ctx.fill();
      }
    }
    // Structural standing ribs
    ctx.strokeStyle = 'rgba(92, 34, 18, 0.32)';
    ctx.lineWidth = 2;
    for (let y = 0; y < h; y += 16) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
  });

  // 3. ZBAD Iconic Golden-Bronze Champagne sweeping Phoenix roof
  const zbadPhoenixRoof = makeTex(256, 256, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0.0, '#c69a63');
    grad.addColorStop(0.45, '#d9b584');
    grad.addColorStop(0.75, '#b68652');
    grad.addColorStop(1.0, '#9d6e3e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Sweeping linear skylight bands
    ctx.fillStyle = 'rgba(235, 245, 255, 0.36)';
    ctx.fillRect(w * 0.43, 0, w * 0.14, h);
    ctx.strokeStyle = 'rgba(84, 54, 24, 0.28)';
    ctx.lineWidth = 2;
    for (let y = 0; y < h; y += 16) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    for (let x = 0; x < w; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
  });

  // 4. Modern brushed silver-white regional terminal roof with skylights
  const modernRoof = makeTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#d4dbe3';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.25)';
    ctx.lineWidth = 2;
    for (let x = 0; x < w; x += 16) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    // Skylight bands
    ctx.fillStyle = 'rgba(147, 197, 253, 0.42)';
    ctx.fillRect(w * 0.22, 0, w * 0.12, h);
    ctx.fillRect(w * 0.66, 0, w * 0.12, h);
  });

  // 5. Realistic Poured Portland Cement Concrete Apron (seamless 512x512 slabs + aggregate + weathering, ZERO mosaic!)
  const concreteApron = makeTex(512, 512, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    const data = img.data;
    const slabs = 8;
    const slabPx = w / slabs;

    const hash2 = (x, y, seed = 1337) => {
      let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
      n = Math.imul(n ^ (n >>> 13), 1274126177);
      return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
    };

    const tileNoise = (u, v, gridSize, seed) => {
      const gx = u * gridSize;
      const gy = v * gridSize;
      const x0 = Math.floor(gx);
      const y0 = Math.floor(gy);
      const fx = gx - x0;
      const fy = gy - y0;
      const sx = fx * fx * (3 - 2 * fx);
      const sy = fy * fy * (3 - 2 * fy);
      const ix0 = ((x0 % gridSize) + gridSize) % gridSize;
      const iy0 = ((y0 % gridSize) + gridSize) % gridSize;
      const ix1 = (ix0 + 1) % gridSize;
      const iy1 = (iy0 + 1) % gridSize;
      const n00 = hash2(ix0, iy0, seed);
      const n10 = hash2(ix1, iy0, seed);
      const n01 = hash2(ix0, iy1, seed);
      const n11 = hash2(ix1, iy1, seed);
      const nx0 = n00 + (n10 - n00) * sx;
      const nx1 = n01 + (n11 - n01) * sx;
      return nx0 + (nx1 - nx0) * sy;
    };

    for (let y = 0; y < h; y++) {
      const v = y / h;
      const sr = Math.floor(y / slabPx);
      const ly = y - sr * slabPx;
      for (let x = 0; x < w; x++) {
        const u = x / w;
        const sc = Math.floor(x / slabPx);
        const lx = x - sc * slabPx;

        const slabTint = (hash2(sc, sr, 401) - 0.5) * 7.0;
        const slabWarm = (hash2(sc, sr, 919) - 0.5) * 3.0;
        const macro = (tileNoise(u, v, 4, 17) - 0.5) * 14.0;
        const mid = (tileNoise(u, v, 16, 73) - 0.5) * 11.0;
        const fine = (tileNoise(u, v, 64, 211) - 0.5) * 8.0;
        const grain = (hash2(x, y, 887) - 0.5) * 7.5;
        const broom = (tileNoise(u, v, 128, 557) - 0.5) * 3.0;

        let lum = 194 + slabTint + macro + mid + fine + grain + broom;
        if (lx === 0 || ly === 0) {
          lum -= 24;
        } else if (lx === 1 || ly === 1) {
          lum += 5;
        } else if (lx === slabPx - 1 || ly === slabPx - 1) {
          lum -= 10;
        }

        const r = Math.max(120, Math.min(232, Math.round(lum + 2 + slabWarm)));
        const g = Math.max(120, Math.min(230, Math.round(lum + 1)));
        const b = Math.max(115, Math.min(226, Math.round(lum - 4 - slabWarm * 0.5)));

        const idx = (y * w + x) * 4;
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  });

  // Matching seamless concrete roughness map
  const concreteApronRoughness = makeTex(256, 256, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    const data = img.data;
    const slabPx = w / 8;
    const hash2 = (x, y, seed = 99) => {
      let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
      n = Math.imul(n ^ (n >>> 13), 1274126177);
      return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
    };
    for (let y = 0; y < h; y++) {
      const sr = Math.floor(y / slabPx);
      const ly = y - sr * slabPx;
      for (let x = 0; x < w; x++) {
        const sc = Math.floor(x / slabPx);
        const lx = x - sc * slabPx;
        const base = 224 + (hash2(sc, sr, 303) - 0.5) * 18 + (hash2(x, y, 701) - 0.5) * 16;
        const seam = (lx === 0 || ly === 0) ? -22 : 0;
        const v = Math.max(175, Math.min(248, Math.round(base + seam)));
        const idx = (y * w + x) * 4;
        data[idx] = v;
        data[idx + 1] = v;
        data[idx + 2] = v;
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  });
  concreteApronRoughness.colorSpace = THREE.NoColorSpace;

  // 6. Taxiway surface with yellow ICAO centerline + edge stripes (fallback for small/GA airfields)
  const taxiway = makeTex(128, 256, (ctx, w, h) => {
    ctx.fillStyle = '#9aa0a6';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(60, 66, 74, 0.22)';
    ctx.lineWidth = 1;
    for (let y = 0; y < h; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.fillStyle = '#eab308';
    ctx.fillRect(10, 0, 3, h);
    ctx.fillRect(w - 13, 0, 3, h);
    ctx.fillStyle = '#facc15';
    ctx.fillRect(w / 2 - 3, 0, 6, h);
  });

  // 7. Corrugated hangar siding + large bay doors
  const hangarWall = makeTex(256, 128, (ctx, w, h) => {
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(71, 85, 105, 0.14)';
    for (let x = 0; x < w; x += 8) {
      ctx.fillRect(x, 0, 3, h);
    }
    ctx.fillStyle = '#1e40af';
    ctx.fillRect(0, 8, w, 14);
    ctx.fillStyle = '#64748b';
    ctx.fillRect(28, 34, w - 56, h - 34);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    for (let x = 28; x <= w - 28; x += 33) {
      ctx.beginPath();
      ctx.moveTo(x, 34);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
  });

  // 8. Seamless Manicured Airfield Turf / Mowed Grass (replaces raw satellite ground inside airport perimeter!)
  const airfieldTurf = makeTex(512, 512, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    const data = img.data;
    const hash2 = (x, y, seed = 4219) => {
      let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
      n = Math.imul(n ^ (n >>> 13), 1274126177);
      return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
    };
    const tileNoise = (u, v, gridSize, seed) => {
      const gx = u * gridSize;
      const gy = v * gridSize;
      const x0 = Math.floor(gx);
      const y0 = Math.floor(gy);
      const fx = gx - x0;
      const fy = gy - y0;
      const sx = fx * fx * (3 - 2 * fx);
      const sy = fy * fy * (3 - 2 * fy);
      const ix0 = ((x0 % gridSize) + gridSize) % gridSize;
      const iy0 = ((y0 % gridSize) + gridSize) % gridSize;
      const ix1 = (ix0 + 1) % gridSize;
      const iy1 = (iy0 + 1) % gridSize;
      const n00 = hash2(ix0, iy0, seed);
      const n10 = hash2(ix1, iy0, seed);
      const n01 = hash2(ix0, iy1, seed);
      const n11 = hash2(ix1, iy1, seed);
      const nx0 = n00 + (n10 - n00) * sx;
      const nx1 = n01 + (n11 - n01) * sx;
      return nx0 + (nx1 - nx0) * sy;
    };
    for (let y = 0; y < h; y++) {
      const v = y / h;
      for (let x = 0; x < w; x++) {
        const u = x / w;
        const macro = (tileNoise(u, v, 4, 31) - 0.5) * 22.0;
        const mid = (tileNoise(u, v, 16, 107) - 0.5) * 16.0;
        const fine = (tileNoise(u, v, 64, 313) - 0.5) * 12.0;
        const blade = (hash2(x, y, 991) - 0.5) * 14.0;
        const mow = Math.sin(u * Math.PI * 8.0) * 4.5;
        const dryPatch = tileNoise(u, v, 8, 619);

        const r = Math.max(58, Math.min(165, Math.round(104 + dryPatch * 18 + macro + mid + fine * 0.7 + blade * 0.6 + mow)));
        const g = Math.max(66, Math.min(172, Math.round(118 + dryPatch * 8 + macro * 0.95 + mid * 0.95 + fine * 0.8 + blade * 0.7 + mow * 1.1)));
        const b = Math.max(46, Math.min(138, Math.round(78 + dryPatch * 10 + macro * 0.7 + mid * 0.65 + fine * 0.5 + blade * 0.45 + mow * 0.6)));
        const idx = (y * w + x) * 4;
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  });

  return {
    glassCurtain,
    zbaaDragonRoof,
    zbadPhoenixRoof,
    modernRoof,
    concreteApron,
    concreteApronRoughness,
    taxiway,
    hangarWall,
    airfieldTurf,
  };
}

/**
 * Builds 3D runways (with upright ICAO/CAAC markings & concrete/asphalt surfaces),
 * runway/approach/PAPI lights, taxiways, real-world-aligned iconic terminals
 * (ZBAA Dragon T3 + T1/T2, ZBAD 5-Arm Starfish Phoenix, regional hubs & GA airfields),
 * and ATC Control Towers.
 */
export class AirportBuilder {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'AirportGroup';
    this.scene.add(this.group);

    this.destGroup = new THREE.Group();
    this.destGroup.name = 'DestinationAirportGroup';
    this.scene.add(this.destGroup);

    this.asphaltImg = null;
    this.textures = null;
    this.runwayPbrMaps = null;
    this.papiLights = [];
    this.nightLights = [];
    this.nightWindowMats = [];
    this.reflectiveMats = [];
    this.runwayMaterials = [];
    this.radarDish = null;
    this.towerViewPos = new THREE.Vector3(300, 80, 0);

    // Draco-enabled GLTFLoader for handcrafted Blender landmark terminals (ZBAA T3, ZBAD Phoenix)
    this.gltfLoader = new GLTFLoader();
    this.dracoLoader = new DRACOLoader();
    this.dracoLoader.setDecoderPath('./assets/draco/');
    this.gltfLoader.setDRACOLoader(this.dracoLoader);

    this._envMap = null;
    this._weather = 'clear';
    this._timeOfDay = 'day';
    this._aerialUniforms = null;
    this._highResRunway = true;
    this._maxAnisotropy = 8;
    this._qualityId = 'high';
    this._nearRunwayProps = [];
    this._elapsed = 0;
    this._lastAtmosphere = null;

    // Shared grazing-angle runway sun-sheen TSL uniforms (creates shimmering low-sun reflection ribbon down the tarmac)
    this._runwaySheenUniforms = {
      uSunDir: uniform(new THREE.Vector3(0.4, 0.7, 0.5).normalize()),
      uSunColor: uniform(new THREE.Color('#fff5e0')),
      uSheenStrength: uniform(0.48),
      uWetFactor: uniform(0.0),
    };
  }

  setAerialUniforms() {
    // Aerial perspective is now applied globally via scene.fogNode in EnvironmentManager.
  }

  applyQuality(qualityPreset) {
    if (!qualityPreset) return;
    this._highResRunway = Boolean(qualityPreset.runwayHighRes);
    this._maxAnisotropy = qualityPreset.maxAnisotropy || 8;
    this._qualityId = qualityPreset.id || 'high';
  }

  setAtmosphere(atmosphere) {
    if (!atmosphere) return;
    this._lastAtmosphere = atmosphere;
    this._timeOfDay = atmosphere.timeOfDay || 'day';
    if (atmosphere.sunVec) {
      this._runwaySheenUniforms.uSunDir.value.copy(atmosphere.sunVec).normalize();
    }
    if (atmosphere.sunColor) {
      this._runwaySheenUniforms.uSunColor.value.copy(atmosphere.sunColor);
    }
    this.setWeather(atmosphere.weather || this._weather);
  }

  setEnvironmentMap(envMap) {
    this._envMap = envMap;
    for (const mat of this.reflectiveMats) {
      mat.envMap = envMap;
      mat.needsUpdate = true;
    }
    for (const mat of this.runwayMaterials) {
      mat.envMap = envMap;
      mat.needsUpdate = true;
    }
  }

  setWeather(weather) {
    this._weather = weather || 'clear';
    const isRain = this._weather === 'rain';
    const isSnow = this._weather === 'snow';
    const isOvercast = this._weather === 'overcast';
    const isGolden = this._timeOfDay === 'dusk' || this._timeOfDay === 'dawn';
    const isNight = this._timeOfDay === 'night';

    // Sync grazing-angle sun sheen strength with time-of-day & precipitation
    this._runwaySheenUniforms.uWetFactor.value = isRain ? 1.0 : 0.0;
    this._runwaySheenUniforms.uSheenStrength.value = isNight
      ? 0.0
      : isRain
        ? 0.92
        : isSnow || isOvercast
          ? 0.14
          : isGolden
            ? 0.88
            : 0.46;

    for (const mat of this.runwayMaterials) {
      const baseRough = mat.userData?.baseRoughness ?? 0.82;
      if (isRain) {
        // Wet grooved runway with patchy mirror puddles reflecting sky & approach lights!
        mat.roughness = 0.26;
        mat.metalness = 0.16;
        mat.envMapIntensity = 1.30;
        mat.color.setHex(0xb4beca);
      } else if (isSnow) {
        mat.roughness = 0.94;
        mat.metalness = 0.02;
        mat.envMapIntensity = 0.14;
        mat.color.setHex(0xe8eff6);
      } else {
        // Crisp dry runway with subtle grazing sky reflection (stronger golden glint at dawn/dusk)
        mat.roughness = baseRough;
        mat.metalness = 0.04;
        mat.envMapIntensity = isGolden ? 0.36 : 0.24;
        mat.color.setHex(0xffffff);
      }
      mat.needsUpdate = true;
    }
  }

  async loadBaseTextures() {
    if (!this.textures) {
      this.textures = createAirportTexturePack();
    }
    if (!this.runwayPbrMaps) {
      const makePack = (surface) => {
        const { normalCanvas, roughnessCanvas } = createRunwayPbrCanvases(surface, 256);
        const normalMap = new THREE.CanvasTexture(normalCanvas);
        normalMap.wrapS = THREE.RepeatWrapping;
        normalMap.wrapT = THREE.RepeatWrapping;
        normalMap.anisotropy = 8;

        const roughnessMap = new THREE.CanvasTexture(roughnessCanvas);
        roughnessMap.wrapS = THREE.RepeatWrapping;
        roughnessMap.wrapT = THREE.RepeatWrapping;
        roughnessMap.anisotropy = 8;
        return { normalMap, roughnessMap };
      };
      this.runwayPbrMaps = {
        CON: makePack('CON'),
        ASP: makePack('ASP'),
      };
    }
    if (this.asphaltImg) return;
    this.asphaltImg = await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = './environment/textures/runway_asphalt.png';
    });
  }

  clear() {
    const sharedTexSet = new Set(this.textures ? Object.values(this.textures) : []);
    if (this.runwayPbrMaps) {
      sharedTexSet.add(this.runwayPbrMaps.CON.normalMap);
      sharedTexSet.add(this.runwayPbrMaps.CON.roughnessMap);
      sharedTexSet.add(this.runwayPbrMaps.ASP.normalMap);
      sharedTexSet.add(this.runwayPbrMaps.ASP.roughnessMap);
    }
    const disposedGeos = new Set();
    const disposedMats = new Set();
    while (this.group.children.length > 0) {
      const child = this.group.children[0];
      this.group.remove(child);
      child.traverse((obj) => {
        if (obj.isInstancedMesh) obj.dispose();
        if (obj.geometry && !disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => {
            if (disposedMats.has(m)) return;
            disposedMats.add(m);
            if (m.map && !sharedTexSet.has(m.map)) m.map.dispose();
            if (m.normalMap && !sharedTexSet.has(m.normalMap)) m.normalMap.dispose();
            if (m.roughnessMap && !sharedTexSet.has(m.roughnessMap)) m.roughnessMap.dispose();
            if (m.emissiveMap && !sharedTexSet.has(m.emissiveMap)) m.emissiveMap.dispose();
            m.dispose();
          });
        }
      });
    }
    this.papiLights = [];
    this.nightLights = [];
    this.nightWindowMats = [];
    this.reflectiveMats = [];
    this.runwayMaterials = [];
    this._nearRunwayProps = [];
    this.radarDish = null;
  }

  /**
   * Builds the active airport complex at `elevM`, aligned to real-world coordinates via `projection`.
   */
  async buildAirport(airport, runwaysLocal, elevM, projection = null) {
    await this.loadBaseTextures();
    this.clear();

    const primaryRwy = runwaysLocal[0];
    const rwyY = elevM + 0.35; // Slightly above flattened terrain to prevent z-fighting
    const terminalSide = airport.terminalSide ?? 1;

    const isLargeAirport =
      airport.type === 'large_airport' ||
      airport.archStyle === 'zbaa_hub' ||
      airport.archStyle === 'zbad_hub';

    // 1. Build every runway with accurate concrete/asphalt surface, upright ICAO markings & near-runway 3D props
    for (let i = 0; i < runwaysLocal.length; i++) {
      const rwy = runwaysLocal[i];
      // Large & flagship hub airports build their own full poured-concrete taxiway + airfield turf networks!
      const buildTaxiway = i === 0 && !isLargeAirport;
      this._buildRunwayMesh(rwy, rwyY, buildTaxiway, terminalSide);
      this._buildRunwayLighting(rwy, rwyY + 0.15, i === 0);
      const propEntry = buildNearRunwayProps({
        parentGroup: this.group,
        rwy,
        rwyY,
        isPrimary: i === 0,
        terminalSide,
        qualityId: this._qualityId,
        aerialUniforms: this._aerialUniforms,
      });
      this._nearRunwayProps.push(propEntry);
    }

    // 2. Build real-world-aligned terminal architecture, concrete aprons/taxiways, grass airfield turf & ATC tower
    if (airport.icao === 'ZBAA' && projection) {
      await this._buildZbaaComplex(runwaysLocal, elevM, projection);
    } else if (airport.icao === 'ZBAD' && projection) {
      await this._buildZbadComplex(airport, runwaysLocal, elevM, projection);
    } else if (isLargeAirport) {
      await this._buildLargeAirportComplex(airport, runwaysLocal, elevM, terminalSide);
    } else if (airport.archStyle === 'ga_airfield') {
      this._buildGaAirfield(airport, primaryRwy, elevM, terminalSide);
    } else {
      this._buildRegionalComplex(airport, primaryRwy, elevM, terminalSide);
    }

    // Apply current sky PMREM & wet/snow weather state to newly built meshes
    this.group.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (
          m.isMeshStandardMaterial ||
          m.isMeshPhysicalMaterial ||
          m.isMeshLambertMaterial ||
          m.isMeshStandardNodeMaterial ||
          m.isMeshPhysicalNodeMaterial
        ) {
          if (m.metalness >= 0.35 && !this.reflectiveMats.includes(m)) {
            this.reflectiveMats.push(m);
            m.envMap = this._envMap;
            if (m.envMapIntensity == null || m.envMapIntensity === 1) {
              m.envMapIntensity = 0.65;
            }
          }
        }
      }
    });
    if (this._envMap) this.setEnvironmentMap(this._envMap);
    this.setWeather(this._weather);
  }

  clearDestination() {
    const sharedTexSet = new Set(this.textures ? Object.values(this.textures) : []);
    const disposedGeos = new Set();
    const disposedMats = new Set();
    while (this.destGroup.children.length > 0) {
      const child = this.destGroup.children[0];
      this.destGroup.remove(child);
      child.traverse((obj) => {
        if (obj.isInstancedMesh) obj.dispose();
        if (obj.geometry && !disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => {
            if (disposedMats.has(m)) return;
            disposedMats.add(m);
            if (m.map && !sharedTexSet.has(m.map)) m.map.dispose();
            m.dispose();
          });
        }
      });
    }
  }

  /** Internal helper to add 3D paved runways & high-visibility edge lights for transfer/refuel airports. */
  _addTransferAirportRunways(airport, runwaysLocal, elevM, isRefuelStop = false) {
    if (!airport || !runwaysLocal?.length) return;
    const rwyY = elevM + 0.45;
    for (const rwy of runwaysLocal) {
      const rwyCanvas = createRunwayCanvasTexture({
        leIdent: rwy.leIdent,
        heIdent: rwy.heIdent,
        lengthMeters: rwy.lengthM,
        widthMeters: rwy.widthM,
        surface: rwy.surface || 'CON',
        asphaltImage: this.asphaltImg,
      });
      const tex = new THREE.CanvasTexture(rwyCanvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;

      const geo = new THREE.PlaneGeometry(rwy.widthM, rwy.lengthM);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.88,
        metalness: 0.03,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(rwy.centerX, rwyY, rwy.centerZ);
      mesh.rotation.y = -rwy.headingDeg * DEG2RAD;
      mesh.receiveShadow = true;
      this.destGroup.add(mesh);

      // High-visibility threshold & edge markers (cyan/amber for refuel stops, emerald/amber for destination)
      const lightGroup = new THREE.Group();
      lightGroup.position.set(rwy.centerX, rwyY + 0.5, rwy.centerZ);
      lightGroup.rotation.y = -rwy.headingDeg * DEG2RAD;
      const halfL = rwy.lengthM / 2;
      const halfW = rwy.widthM / 2 + 2.5;
      const bulbGeo = new THREE.SphereGeometry(isRefuelStop ? 1.25 : 1.1, 6, 6);
      const threshMat = new THREE.MeshBasicMaterial({ color: isRefuelStop ? 0x38bdf8 : 0x4ade80 });
      const edgeMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
      const count = 8;
      const gInst = new THREE.InstancedMesh(bulbGeo, threshMat, count);
      const aInst = new THREE.InstancedMesh(bulbGeo, edgeMat, 16);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < count; i++) {
        const x = -halfW + (i / (count - 1)) * (halfW * 2);
        dummy.position.set(x, 0.5, halfL + 2);
        dummy.updateMatrix();
        gInst.setMatrixAt(i, dummy.matrix);
      }
      for (let i = 0; i < 8; i++) {
        const z = -halfL + (i / 7) * rwy.lengthM;
        dummy.position.set(-halfW, 0.5, z);
        dummy.updateMatrix();
        aInst.setMatrixAt(i * 2, dummy.matrix);
        dummy.position.set(halfW, 0.5, z);
        dummy.updateMatrix();
        aInst.setMatrixAt(i * 2 + 1, dummy.matrix);
      }
      lightGroup.add(gInst, aInst);
      this.destGroup.add(lightGroup);
    }
  }

  /** Builds 3D paved runways & edge lights for the Transfer destination airport. */
  async buildDestinationAirport(destAirport, destRunwaysLocal, destElevM) {
    await this.loadBaseTextures();
    this.clearDestination();
    this._addTransferAirportRunways(destAirport, destRunwaysLocal, destElevM, false);
  }

  /** Builds 3D paved runways & lights for all intermediate refueling stops and final destination. */
  async buildTransferAirports(entries = []) {
    await this.loadBaseTextures();
    this.clearDestination();
    for (const entry of entries) {
      if (!entry?.airport || !entry?.runwaysLocal?.length) continue;
      this._addTransferAirportRunways(
        entry.airport,
        entry.runwaysLocal,
        entry.elevM,
        Boolean(entry.isRefuelStop),
      );
    }
  }

  _buildRunwayMesh(rwy, y, buildParallelTaxiway, side = 1) {
    // Runway texture now aligns leIdent upright at local +Z (LE takeoff threshold)
    // and heIdent upright at local -Z (HE opposite landing end)
    const canvas = createRunwayCanvasTexture({
      leIdent: rwy.leIdent,
      heIdent: rwy.heIdent,
      lengthMeters: rwy.lengthM,
      widthMeters: rwy.widthM,
      surface: rwy.surface || 'CON',
      asphaltImage: this.asphaltImg,
      highRes: this._highResRunway,
    });

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this._maxAnisotropy;

    const geo = new THREE.PlaneGeometry(rwy.widthM, rwy.lengthM);
    geo.rotateX(-Math.PI / 2);

    const isConcrete = (rwy.surface || 'CON') === 'CON';
    const pbrKey = isConcrete ? 'CON' : 'ASP';
    const pbrSrc = this.runwayPbrMaps?.[pbrKey];
    let rwyNormal = null;
    let rwyRough = null;
    if (pbrSrc) {
      rwyNormal = pbrSrc.normalMap.clone();
      rwyNormal.needsUpdate = true;
      rwyNormal.repeat.set(Math.max(2, Math.round(rwy.widthM / 14)), Math.max(16, Math.round(rwy.lengthM / 18)));
      rwyNormal.anisotropy = this._maxAnisotropy;

      rwyRough = pbrSrc.roughnessMap.clone();
      rwyRough.needsUpdate = true;
      rwyRough.repeat.set(Math.max(2, Math.round(rwy.widthM / 22)), Math.max(12, Math.round(rwy.lengthM / 34)));
      rwyRough.anisotropy = this._maxAnisotropy;
    }

    const baseRoughness = isConcrete ? 0.84 : 0.78;
    const mat = new THREE.MeshStandardNodeMaterial({
      map: tex,
      normalMap: rwyNormal,
      normalScale: new THREE.Vector2(0.58, 0.58),
      roughnessMap: rwyRough,
      roughness: baseRoughness,
      metalness: 0.04,
      envMap: this._envMap,
      envMapIntensity: 0.24,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    mat.userData.baseRoughness = baseRoughness;
    this._patchRunwayGrazingSheen(mat);
    this.runwayMaterials.push(mat);

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(rwy.centerX, y, rwy.centerZ);
    mesh.rotation.y = -rwy.headingDeg * DEG2RAD;
    mesh.receiveShadow = true;
    this.group.add(mesh);

    // Paved runway shoulder & blast pad apron
    const shoulderGeo = new THREE.PlaneGeometry(rwy.widthM + 16, rwy.lengthM + 60);
    shoulderGeo.rotateX(-Math.PI / 2);
    const shoulderMat = new THREE.MeshStandardMaterial({
      color: isConcrete ? 0x626970 : 0x383d44,
      roughness: 0.95,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const shoulder = new THREE.Mesh(shoulderGeo, shoulderMat);
    shoulder.position.set(rwy.centerX, y - 0.12, rwy.centerZ);
    shoulder.rotation.y = -rwy.headingDeg * DEG2RAD;
    this.group.add(shoulder);

    // Parallel taxiway with yellow ICAO centerline on the REAL terminal side
    if (buildParallelTaxiway) {
      const offset = rwy.widthM * 0.5 + (rwy.lengthM < 1200 ? 55 : 115);
      const twW = rwy.lengthM < 1200 ? 14 : 23;
      const twL = rwy.lengthM * 0.94;
      const twTex = this.textures.taxiway.clone();
      twTex.needsUpdate = true;
      twTex.repeat.set(1, Math.max(4, Math.round(twL / 120)));

      const twGeo = new THREE.PlaneGeometry(twW, twL);
      twGeo.rotateX(-Math.PI / 2);
      const twMat = new THREE.MeshStandardMaterial({
        map: twTex,
        roughness: 0.92,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      });
      const tw = new THREE.Mesh(twGeo, twMat);
      tw.position.set(
        rwy.centerX + rwy.right.x * offset * side,
        y - 0.08,
        rwy.centerZ + rwy.right.z * offset * side,
      );
      tw.rotation.y = -rwy.headingDeg * DEG2RAD;
      tw.receiveShadow = true;
      this.group.add(tw);

      // Connector taxiways linking runway to parallel taxiway
      const connMat = new THREE.MeshStandardMaterial({
        color: 0x6c727a,
        roughness: 0.92,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      });
      const fracs = rwy.lengthM < 1200 ? [-0.36, 0.36] : [-0.45, -0.15, 0.15, 0.45];
      for (const frac of fracs) {
        const connGeo = new THREE.PlaneGeometry(offset, rwy.lengthM < 1200 ? 14 : 22);
        connGeo.rotateX(-Math.PI / 2);
        const conn = new THREE.Mesh(connGeo, connMat);
        conn.position.set(
          rwy.centerX + rwy.dir.x * (rwy.lengthM * frac) + rwy.right.x * (offset * 0.5 * side),
          y - 0.09,
          rwy.centerZ + rwy.dir.z * (rwy.lengthM * frac) + rwy.right.z * (offset * 0.5 * side),
        );
        conn.rotation.y = -rwy.headingDeg * DEG2RAD;
        this.group.add(conn);
      }
    }
  }

  _buildRunwayLighting(rwy, y, isPrimary) {
    const lightGroup = new THREE.Group();
    lightGroup.position.set(rwy.centerX, y, rwy.centerZ);
    lightGroup.rotation.y = -rwy.headingDeg * DEG2RAD;

    const halfL = rwy.lengthM / 2;
    const halfW = rwy.widthM / 2 + 2.5;

    const edgeStep = rwy.lengthM < 1200 ? 50 : 75;
    const countPerSide = Math.floor(rwy.lengthM / edgeStep) + 1;
    const bulbGeo = new THREE.SphereGeometry(0.46, 8, 8);
    // HDR color multipliers (> 1.0) trigger selective UnrealBloomPass for authentic aviation light halos
    const whiteMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.0, 1.85, 1.45), toneMapped: false });
    const greenMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.35, 2.35, 1.05), toneMapped: false });
    const redMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.45, 0.35, 0.45), toneMapped: false });
    const appMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.25, 2.05, 1.65), toneMapped: false });

    const edgeInst = new THREE.InstancedMesh(bulbGeo, whiteMat, countPerSide * 2);
    const dummy = new THREE.Object3D();
    let idx = 0;
    for (let i = 0; i < countPerSide; i++) {
      const z = -halfL + i * edgeStep;
      dummy.position.set(-halfW, 0.66, z);
      dummy.updateMatrix();
      edgeInst.setMatrixAt(idx++, dummy.matrix);
      dummy.position.set(halfW, 0.66, z);
      dummy.updateMatrix();
      edgeInst.setMatrixAt(idx++, dummy.matrix);
    }
    lightGroup.add(edgeInst);
    this.nightLights.push(edgeInst);

    // Threshold green lights at LE (+halfL) and end red lights at HE (-halfL)
    const threshCount = 10;
    const greenInst = new THREE.InstancedMesh(bulbGeo, greenMat, threshCount);
    const redInst = new THREE.InstancedMesh(bulbGeo, redMat, threshCount);
    for (let i = 0; i < threshCount; i++) {
      const x = -halfW + (i / (threshCount - 1)) * (halfW * 2);
      dummy.position.set(x, 0.7, halfL + 1.5);
      dummy.updateMatrix();
      greenInst.setMatrixAt(i, dummy.matrix);
      dummy.position.set(x, 0.7, -halfL - 1.5);
      dummy.updateMatrix();
      redInst.setMatrixAt(i, dummy.matrix);
    }
    lightGroup.add(greenInst, redInst);
    this.nightLights.push(greenInst, redInst);

    if (isPrimary) {
      const appDistMax = rwy.lengthM < 1200 ? 300 : 600;
      const appPositions = [];
      for (let d = 60; d <= appDistMax; d += 60) {
        const barWidth = d === 300 ? 6 : 2;
        for (let k = -barWidth; k <= barWidth; k++) {
          appPositions.push([k * 3.5, 1.0, halfL + d]);
        }
      }
      const appInst = new THREE.InstancedMesh(bulbGeo, appMat, appPositions.length);
      appPositions.forEach(([px, py, pz], i) => {
        dummy.position.set(px, py, pz);
        dummy.updateMatrix();
        appInst.setMatrixAt(i, dummy.matrix);
      });
      lightGroup.add(appInst);
      this.nightLights.push(appInst);

      // PAPI 4-light glide slope indicator on left side of LE touchdown zone
      const papiThresholdsDeg = [2.5, 2.83, 3.17, 3.5];
      const papiDist = Math.min(300, rwy.lengthM * 0.2);
      const papiZ = halfL - papiDist;
      const papiGeo = new THREE.SphereGeometry(1.5, 8, 8);
      for (let i = 0; i < 4; i++) {
        const pMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.3, 2.25, 2.15), toneMapped: false });
        const pMesh = new THREE.Mesh(papiGeo, pMat);
        pMesh.position.set(-halfW - 14 - i * 8, 1.6, papiZ);
        lightGroup.add(pMesh);
        this.papiLights.push({
          mat: pMat,
          angleDeg: papiThresholdsDeg[i],
          rwy,
          touchdownX: rwy.leX + rwy.dir.x * papiDist,
          touchdownZ: rwy.leZ + rwy.dir.z * papiDist,
          touchdownY: y,
        });
      }
    }

    this.group.add(lightGroup);
  }

  /** Helper: creates a reusable glass curtain-wall material tracked for sky reflections & night glow. */
  _makeGlassMat(tintHex = 0x7cb2dc, repeatX = 6, repeatY = 1) {
    const tex = this.textures.glassCurtain.clone();
    tex.needsUpdate = true;
    tex.repeat.set(repeatX, repeatY);
    const mat = new THREE.MeshPhysicalMaterial({
      map: tex,
      color: tintHex,
      roughness: 0.14,
      metalness: 0.65,
      clearcoat: 0.9,
      clearcoatRoughness: 0.08,
      envMap: this._envMap,
      envMapIntensity: 0.95,
      emissive: 0x4b77a8,
      emissiveIntensity: 0.18,
    });
    this.nightWindowMats.push(mat);
    this.reflectiveMats.push(mat);
    return mat;
  }

  /** Helper: builds a realistic sculpted ATC Control Tower + rotating surveillance radar. */
  _buildAtcTower(parent, x, z, heightM, { shaftColor = 0xe8edf3, cabTint = 0x2563eb, isPrimary = true } = {}) {
    const towerGroup = new THREE.Group();
    towerGroup.position.set(x, 0, z);

    // Flared base podium
    const baseMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.55, metalness: 0.15 });
    const podium = new THREE.Mesh(new THREE.CylinderGeometry(heightM * 0.14, heightM * 0.18, 6, 12), baseMat);
    podium.position.y = 3;
    podium.castShadow = true;
    podium.receiveShadow = true;
    towerGroup.add(podium);

    // Tapered sculptural concrete shaft
    const shaftMat = new THREE.MeshStandardMaterial({ color: shaftColor, roughness: 0.45, metalness: 0.12 });
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(heightM * 0.082, heightM * 0.115, heightM, 16),
      shaftMat,
    );
    shaft.position.y = heightM * 0.5;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    towerGroup.add(shaft);

    // Sub-cab equipment collar
    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(heightM * 0.15, heightM * 0.09, 5.5, 16),
      baseMat,
    );
    collar.position.y = heightM - 1;
    towerGroup.add(collar);

    // Panoramic outward-slanted ATC control cab glass
    const cabMat = this._makeGlassMat(cabTint, 8, 1);
    cabMat.emissive.setHex(0x60a5fa);
    cabMat.emissiveIntensity = 0.35;
    const cabRTop = Math.max(7.5, heightM * 0.175);
    const cabRBot = cabRTop * 0.80;
    const cabH = Math.max(5.5, heightM * 0.105);
    const cab = new THREE.Mesh(new THREE.CylinderGeometry(cabRTop, cabRBot, cabH, 16), cabMat);
    cab.position.y = heightM + cabH * 0.5 + 1.5;
    towerGroup.add(cab);

    // Overhanging disc roof
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.4, metalness: 0.35 });
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(cabRTop * 1.15, cabRTop * 1.05, 2.4, 16), roofMat);
    roof.position.y = heightM + cabH + 2.6;
    towerGroup.add(roof);

    // Rotating ASR radar + aviation red obstruction beacon
    const radarGroup = new THREE.Group();
    radarGroup.position.y = heightM + cabH + 5.8;
    const dish = new THREE.Mesh(
      new THREE.BoxGeometry(Math.min(11, cabRTop * 0.85), 2.4, 1.1),
      new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.4, metalness: 0.2 }),
    );
    radarGroup.add(dish);
    const mast = new THREE.Mesh(
      new THREE.CylinderGeometry(0.4, 0.5, 3.2, 8),
      new THREE.MeshStandardMaterial({ color: 0x94a3b8 }),
    );
    mast.position.y = -1.2;
    radarGroup.add(mast);
    const beacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.95, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xff2233 }),
    );
    beacon.position.y = 3.0;
    radarGroup.add(beacon);
    towerGroup.add(radarGroup);

    if (isPrimary) {
      this.radarDish = radarGroup;
    }

    parent.add(towerGroup);
    return { cabY: heightM + cabH * 0.6 + 1.5, cabR: cabRTop };
  }

  /** Helper: builds rows of 3D boarding jet bridges along a concourse wall. */
  _addJetBridges(parent, count, xEdge, zStart, zEnd, dirXSign = 1, mat) {
    const bridgeGeo = new THREE.BoxGeometry(24, 4.2, 4.4);
    const headGeo = new THREE.BoxGeometry(6, 4.6, 6.2);
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      const z = zStart + (zEnd - zStart) * t;
      const b = new THREE.Mesh(bridgeGeo, mat);
      b.position.set(xEdge + dirXSign * 12, 5.2, z);
      parent.add(b);
      const h = new THREE.Mesh(headGeo, mat);
      h.position.set(xEdge + dirXSign * 24, 5.2, z);
      parent.add(h);
    }
  }

  /** Helper: builds a world-space dual-scale poured cement concrete material (zero tiling/mosaic from air!). */
  _makeConcreteApronMaterial() {
    const baseTex = this.textures.concreteApron;
    const roughTex = this.textures.concreteApronRoughness;
    baseTex.anisotropy = this._maxAnisotropy;
    roughTex.anisotropy = this._maxAnisotropy;

    const mat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.92,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });

    const wp = positionWorld.xz;
    const uvDetail = wp.mul(float(1.0 / 64.0));
    const uvMacro = vec2(
      wp.x.mul(0.866).sub(wp.y.mul(0.5)),
      wp.x.mul(0.5).add(wp.y.mul(0.866)),
    ).mul(float(1.0 / 235.0));

    const cDetail = texture(baseTex, uvDetail).rgb;
    const cMacro = texture(baseTex, uvMacro).rgb;
    const wWave1 = sin(wp.x.mul(0.0091).add(wp.y.mul(0.0053))).mul(cos(wp.y.mul(0.0079).sub(wp.x.mul(0.0041))));
    const wWave2 = sin(wp.x.mul(0.023).sub(wp.y.mul(0.017)));
    const weatherMul = float(0.975).add(wWave1.mul(0.045)).add(wWave2.mul(0.02));
    const camDist = cameraPosition.sub(positionWorld).length();
    const farBlend = smoothstep(260.0, 1400.0, camDist);
    const cementColor = mix(cDetail, mix(cDetail, cMacro, float(0.55)), farBlend).mul(weatherMul);

    mat.colorNode = vec4(cementColor, float(1.0));
    mat.roughnessNode = texture(roughTex, uvDetail).r.mul(float(0.96));
    return mat;
  }

  /** Helper: builds a world-space dual-scale procedural manicured airfield grass/turf material
   * (100% replaces raw satellite imagery inside the airport boundary with crisp zero-tiling grass!).
   */
  _makeAirfieldTurfMaterial() {
    const turfTex = this.textures.airfieldTurf;
    turfTex.anisotropy = this._maxAnisotropy;

    const mat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.96,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: 0,
    });

    const wp = positionWorld.xz;
    const uvDetail = wp.mul(float(1.0 / 58.0));
    const uvMacro = vec2(
      wp.x.mul(0.866).sub(wp.y.mul(0.5)),
      wp.x.mul(0.5).add(wp.y.mul(0.866)),
    ).mul(float(1.0 / 260.0));

    const tDetail = texture(turfTex, uvDetail).rgb;
    const tMacro = texture(turfTex, uvMacro).rgb;
    const w1 = sin(wp.x.mul(0.0047).add(wp.y.mul(0.0031))).mul(cos(wp.y.mul(0.0053).sub(wp.x.mul(0.0029))));
    const w2 = sin(wp.x.mul(0.015).sub(wp.y.mul(0.011)));
    const turfMod = float(0.96).add(w1.mul(0.07)).add(w2.mul(0.03));

    const camDist = cameraPosition.sub(positionWorld).length();
    const farBlend = smoothstep(320.0, 1800.0, camDist);
    const turfColor = mix(tDetail, mix(tDetail, tMacro, float(0.58)), farBlend).mul(turfMod);

    mat.colorNode = vec4(turfColor, float(1.0));
    return mat;
  }

  /** Helper: creates a realistic poured cement concrete apron slab. */
  _addConcreteApron(parent, x, z, w, l, y = 0.19) {
    const geo = new THREE.PlaneGeometry(w, l);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, this._makeConcreteApronMaterial());
    mesh.position.set(x, y, z);
    mesh.receiveShadow = true;
    parent.add(mesh);
  }

  /** Helper: creates a shared batched concrete pavement + yellow ICAO marking builder. */
  _createConcreteNetworkBuilder() {
    const concPos = [];
    const concNorm = [];
    const concUv = [];
    const concIdx = [];

    const markPos = [];
    const markNorm = [];
    const markIdx = [];

    const pushQuad = (posArr, normArr, uvArr, idxArr, p0, p1, p2, p3, y) => {
      const base = posArr.length / 3;
      posArr.push(
        p0[0], y, p0[1],
        p1[0], y, p1[1],
        p2[0], y, p2[1],
        p3[0], y, p3[1],
      );
      for (let k = 0; k < 4; k++) normArr.push(0, 1, 0);
      if (uvArr) uvArr.push(0, 0, 1, 0, 1, 1, 0, 1);
      idxArr.push(base, base + 2, base + 1, base, base + 3, base + 2);
    };

    const addRectSlab = (cx, cz, w, l, y = 0.19) => {
      const hw = w * 0.5;
      const hl = l * 0.5;
      pushQuad(
        concPos, concNorm, concUv, concIdx,
        [cx - hw, cz - hl],
        [cx + hw, cz - hl],
        [cx + hw, cz + hl],
        [cx - hw, cz + hl],
        y,
      );
    };

    const addPolygonSlab = (pts, y = 0.19) => {
      const n = pts.length;
      if (n < 3) return;
      let cx = 0;
      let cz = 0;
      for (const p of pts) {
        cx += p[0];
        cz += p[1];
      }
      cx /= n;
      cz /= n;
      const base = concPos.length / 3;
      concPos.push(cx, y, cz);
      concNorm.push(0, 1, 0);
      concUv.push(0.5, 0.5);
      for (let i = 0; i < n; i++) {
        concPos.push(pts[i][0], y, pts[i][1]);
        concNorm.push(0, 1, 0);
        concUv.push(0, 0);
      }
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        concIdx.push(base, base + 1 + j, base + 1 + i);
      }
    };

    const addSegment = (x0, z0, x1, z1, width, { centerLine = true, edgeLines = false, extend = 14 } = {}) => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      if (len < 1) return;
      const ux = dx / len;
      const uz = dz / len;
      const px = uz;
      const pz = -ux;

      const sx0 = x0 - ux * extend;
      const sz0 = z0 - uz * extend;
      const sx1 = x1 + ux * extend;
      const sz1 = z1 + uz * extend;
      const hw = width * 0.5;

      pushQuad(
        concPos, concNorm, concUv, concIdx,
        [sx0 - px * hw, sz0 - pz * hw],
        [sx0 + px * hw, sz0 + pz * hw],
        [sx1 + px * hw, sz1 + pz * hw],
        [sx1 - px * hw, sz1 - pz * hw],
        0.19,
      );

      if (centerLine) {
        const cw = 0.54;
        pushQuad(
          markPos, markNorm, null, markIdx,
          [x0 - px * cw, z0 - pz * cw],
          [x0 + px * cw, z0 + pz * cw],
          [x1 + px * cw, z1 + pz * cw],
          [x1 - px * cw, z1 - pz * cw],
          0.225,
        );
      }
      if (edgeLines) {
        const eo = hw - 3.2;
        const ew = 0.35;
        for (const sgn of [-1, 1]) {
          const ox = px * eo * sgn;
          const oz = pz * eo * sgn;
          pushQuad(
            markPos, markNorm, null, markIdx,
            [x0 + ox - px * ew, z0 + oz - pz * ew],
            [x0 + ox + px * ew, z0 + oz + pz * ew],
            [x1 + ox + px * ew, z1 + oz + pz * ew],
            [x1 + ox - px * ew, z1 + oz - pz * ew],
            0.225,
          );
        }
      }
    };

    const addPolyline = (pts, width, opts = {}) => {
      for (let i = 0; i < pts.length - 1; i++) {
        addSegment(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], width, opts);
      }
    };

    const commit = (parent, namePrefix) => {
      if (concIdx.length > 0) {
        const concGeo = new THREE.BufferGeometry();
        concGeo.setAttribute('position', new THREE.Float32BufferAttribute(concPos, 3));
        concGeo.setAttribute('normal', new THREE.Float32BufferAttribute(concNorm, 3));
        concGeo.setAttribute('uv', new THREE.Float32BufferAttribute(concUv, 2));
        concGeo.setIndex(concIdx);
        const concMesh = new THREE.Mesh(concGeo, this._makeConcreteApronMaterial());
        concMesh.name = `${namePrefix}_ConcreteTaxiwaysAndAprons`;
        concMesh.receiveShadow = true;
        parent.add(concMesh);
      }
      if (markIdx.length > 0) {
        const markGeo = new THREE.BufferGeometry();
        markGeo.setAttribute('position', new THREE.Float32BufferAttribute(markPos, 3));
        markGeo.setAttribute('normal', new THREE.Float32BufferAttribute(markNorm, 3));
        markGeo.setIndex(markIdx);
        const markMat = new THREE.MeshStandardMaterial({
          color: 0xeab308,
          roughness: 0.72,
          metalness: 0.04,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        const markMesh = new THREE.Mesh(markGeo, markMat);
        markMesh.name = `${namePrefix}_TaxiwayMarkings`;
        markMesh.receiveShadow = true;
        parent.add(markMesh);
      }
    };

    return { addRectSlab, addPolygonSlab, addSegment, addPolyline, commit };
  }

  /** Helper: builds a closed polygonal manicured airfield grass turf mesh (NO raw satellite imagery!). */
  _addAirfieldTurfPolygon(parent, perimPts, name) {
    const turfShape = new THREE.Shape();
    for (let i = perimPts.length - 1; i >= 0; i--) {
      const [lx, lz] = perimPts[i];
      if (i === perimPts.length - 1) turfShape.moveTo(lx, -lz);
      else turfShape.lineTo(lx, -lz);
    }
    turfShape.closePath();
    const turfGeo = new THREE.ShapeGeometry(turfShape);
    turfGeo.rotateX(-Math.PI / 2);
    const turfMesh = new THREE.Mesh(turfGeo, this._makeAirfieldTurfMaterial());
    turfMesh.name = name;
    turfMesh.position.y = 0.11;
    turfMesh.receiveShadow = true;
    parent.add(turfMesh);
  }

  /** Helper: hooks loaded Blender GLB terminal materials into night glow & sky reflection registries. */
  _hookGlbTerminalMaterials(root, emissiveProfiles, reflectiveNames) {
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.castShadow = true;
      obj.receiveShadow = true;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m) continue;
        const prof = emissiveProfiles[m.name];
        if (prof) {
          m.userData.dayEmissive = prof.day;
          m.userData.nightEmissive = prof.night;
          m.emissiveIntensity = prof.day;
          if (!this.nightWindowMats.includes(m)) this.nightWindowMats.push(m);
          if (prof.env != null) {
            m.envMapIntensity = prof.env;
            if (!this.reflectiveMats.includes(m)) this.reflectiveMats.push(m);
          }
        } else if (reflectiveNames.has(m.name)) {
          m.envMapIntensity = 0.9;
          if (!this.reflectiveMats.includes(m)) this.reflectiveMats.push(m);
        }
      }
    });
  }

  /**
   * Builds Beijing Capital International Airport's (ZBAA) full satellite-calibrated airfield ground:
   *   1. Manicured procedural grass turf base covering 100% of the 3-runway airport perimeter
   *      (ZERO raw satellite imagery visible anywhere inside Beijing Capital Airport!)
   *   2. Sculpted poured Portland Cement Concrete aprons (T3E/D/C, T3 North remote stands,
   *      T1/T2 West aprons, West Remote Cargo stands, North Midfield aprons — preserving grass infields!)
   *   3. Full 3-runway poured concrete taxiway network (01/19, 18L/36R, 18R/36L, RETs, twin cross-field bridges)
   */
  _buildZbaaConcreteAirfield(t3Group) {
    // 1. Complete ZBAA 3-Runway Airport Perimeter Grass Turf Polygon (y = +0.11m)
    //    Traced directly from rectified Z=14 satellite tiles in t3Group local (lx, lz) meters.
    this._addAirfieldTurfPolygon(
      t3Group,
      [
        [-2920, -4500], // NW corner (west of 18R threshold)
        [-2920, -960],  // SW corner of 36L / West Field
        [-1460, -960],  // Step east past South T1/T2 road (keeps outside residential town untouched)
        [-1460, 1460],  // West edge of West Remote Stand Apron
        [-1050, 1460],
        [-1050, 1560],  // South of 36R threshold
        [-540, 1560],
        [-540, 1960],   // Wraps cleanly around T3C GTC south plaza
        [540, 1960],
        [540, 1560],
        [960, 1560],    // SE corner (east of 01 threshold)
        [960, -3100],   // East edge of Runway 01/19
        [620, -3100],
        [620, -4420],   // NE Cargo / North Field perimeter
      ],
      'ZBAA_AirfieldTurfBase',
    );

    const net = this._createConcreteNetworkBuilder();

    // 2. Sculpted Poured Concrete Aprons (preserving real grass infield strips!)
    // T3C, T3D, T3E Contact Aprons & T3 North Widebody Remote Stands
    net.addRectSlab(0, 1240, 820, 440);
    net.addRectSlab(0, 800, 620, 560);
    net.addRectSlab(0, 415, 920, 165);
    net.addRectSlab(0, 45, 610, 570);
    net.addRectSlab(0, -310, 920, 175);
    net.addRectSlab(0, -760, 610, 740);
    net.addRectSlab(0, -1340, 830, 540);
    net.addRectSlab(0, -1880, 860, 320);

    // West Remote Stand Apron (west of 18L/36R parallel taxiways, Z = -960..+1380)
    net.addRectSlab(-1275, 210, 310, 2320);
    // T1/T2 Main Contact Apron (aligned to T2 at local -1425, -1560)
    net.addRectSlab(-1680, -1620, 1140, 1180);
    // North Midfield Widebody & Ameco Hangar Concrete Aprons (preserving central grass rectangle!)
    net.addRectSlab(-840, -4080, 1080, 320);
    net.addRectSlab(-1220, -3520, 360, 1060);
    net.addRectSlab(-420, -3520, 380, 1060);
    net.addRectSlab(-1980, -2960, 960, 320);

    // 3. East Field Concrete Taxiways (between T3 and Runway 01/19 at x = +764)
    net.addSegment(465, -2850, 465, 1180, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(575, -2855, 575, 945, 36, { centerLine: true, edgeLines: true, extend: 18 });
    for (const z of [925, 815, -840, -1400, -2000, -2550, -2835]) {
      net.addSegment(575, z, 755, z, 34, { centerLine: true, extend: 16 });
    }
    net.addSegment(755, 455, 575, 210, 34, { centerLine: true, extend: 16 });
    net.addSegment(755, -175, 575, -420, 34, { centerLine: true, extend: 16 });
    net.addSegment(755, -685, 575, -930, 34, { centerLine: true, extend: 16 });
    net.addSegment(755, -1355, 575, -1615, 34, { centerLine: true, extend: 16 });
    net.addSegment(755, -1085, 575, -835, 34, { centerLine: true, extend: 16 });
    net.addSegment(755, -1725, 575, -1475, 34, { centerLine: true, extend: 16 });
    net.addSegment(755, -2225, 575, -1965, 34, { centerLine: true, extend: 16 });
    for (const z of [1040, 690, 415, 180, -250, -355, -760, -1120, -1450, -1780, -2060, -2550, -2820]) {
      net.addSegment(295, z, 575, z, 32, { centerLine: true, extend: 14 });
    }

    // 4. West-of-T3 Concrete Taxiways (between T3 and Runway 18L/36R at x = -758)
    net.addSegment(-465, -4080, -465, 1210, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-565, -2645, -565, 1140, 36, { centerLine: true, edgeLines: true, extend: 18 });
    for (const z of [1120, 990, 505, -2120, -2520, -2630]) {
      net.addSegment(-750, z, -565, z, 34, { centerLine: true, extend: 16 });
    }
    net.addSegment(-750, 315, -565, 55, 34, { centerLine: true, extend: 16 });
    net.addSegment(-750, -115, -565, -375, 34, { centerLine: true, extend: 16 });
    net.addSegment(-750, -685, -565, -945, 34, { centerLine: true, extend: 16 });
    net.addSegment(-750, -1255, -565, -1515, 34, { centerLine: true, extend: 16 });
    net.addSegment(-750, -1845, -565, -1585, 34, { centerLine: true, extend: 16 });
    for (const z of [1080, 690, 415, 180, -250, -355, -760, -1120, -1450, -1780, -2060, -2520]) {
      net.addSegment(-565, z, -295, z, 32, { centerLine: true, extend: 14 });
    }
    for (const z of [415, -250, -355, -1780, -2040, -2620, -2820]) {
      net.addSegment(-565, z, 575, z, 34, { centerLine: true, extend: 14 });
    }

    // 5. West Field Concrete Taxiways (Runway 18L/36R West Side, T1/T2 & Runway 18R/36L)
    net.addSegment(-965, -2645, -965, 1130, 34, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-1140, -4080, -1140, 1320, 34, { centerLine: true, edgeLines: true, extend: 18 });
    for (const z of [1120, 990, 480, -2140, -2275, -2630]) {
      net.addSegment(-1140, z, -765, z, 34, { centerLine: true, extend: 16 });
    }
    net.addSegment(-765, 180, -965, -80, 34, { centerLine: true, extend: 16 });
    net.addSegment(-765, -360, -965, -620, 34, { centerLine: true, extend: 16 });
    net.addSegment(-765, -920, -965, -1180, 34, { centerLine: true, extend: 16 });
    net.addSegment(-765, -1440, -965, -1700, 34, { centerLine: true, extend: 16 });
    net.addSegment(-765, -1960, -965, -1700, 34, { centerLine: true, extend: 16 });

    // Iconic Twin Cross-Field Concrete Taxiway Bridges (T1/T2 West Field <-> T3 East Field!)
    for (const z of [-2140, -2275, -2780, -3020]) {
      net.addSegment(-2535, z, -965, z, 34, { centerLine: true, edgeLines: true, extend: 16 });
    }
    net.addSegment(-1140, -2780, -465, -2780, 34, { centerLine: true, edgeLines: true, extend: 16 });

    // Runway 18R/36L (x = -2718, z = -4316..-1106) East Parallel Concrete Taxiway & Exits
    net.addSegment(-2535, -4310, -2535, -1105, 34, { centerLine: true, edgeLines: true, extend: 18 });
    for (const z of [-1115, -1240, -2140, -2275, -2780, -3020, -3820, -4300]) {
      net.addSegment(-2715, z, -2535, z, 32, { centerLine: true, extend: 16 });
    }
    net.addSegment(-2715, -1540, -2535, -1780, 32, { centerLine: true, extend: 16 });
    net.addSegment(-2715, -2420, -2535, -2660, 32, { centerLine: true, extend: 16 });
    net.addSegment(-2715, -3340, -2535, -3580, 32, { centerLine: true, extend: 16 });
    net.addSegment(-2715, -3720, -2535, -3480, 32, { centerLine: true, extend: 16 });

    net.commit(t3Group, 'ZBAA');
  }

  // =========================================================================
  // 1. ZBAA — 北京首都国际机场 (Blender 高精度 T3 龙形航站楼 + 全水泥停机坪/滑行道 + 无卫星图草坪地基 + T1/T2 + 98.3m 东塔台)
  //    Aligned directly to Z=14 ESRI satellite coordinates (40.0665°N, 116.60738°E, heading 353.2°)
  // =========================================================================
  async _buildZbaaComplex(runwaysLocal, elevM, projection) {
    const hRad = 353.2 * DEG2RAD;

    const t3Mid = projection.latLonToXZ(40.0665, 116.60738);
    const t3Group = new THREE.Group();
    t3Group.name = 'ZBAA_T3_Complex';
    t3Group.position.set(t3Mid.x, elevM, t3Mid.z);
    t3Group.rotation.y = -hRad;

    // Complete grass airfield turf (NO satellite imagery inside ZBAA!) + full 3-runway concrete aprons & taxiways
    this._buildZbaaConcreteAirfield(t3Group);

    const bridgeMat = new THREE.MeshStandardMaterial({ color: 0xdbe3ec, roughness: 0.45, metalness: 0.35 });

    // Load handcrafted Blender ZBAA Terminal 3 Draco GLB (synced with C:\Users\shane\Documents\3D_models\ZBAA_T3_hq.glb)
    let loadedHqT3 = false;
    try {
      const gltf = await this.gltfLoader.loadAsync('./model/ZBAA_T3_hq.glb');
      const t3Root = gltf.scene;
      t3Root.name = 'ZBAA_T3_HQ_Model';
      t3Root.position.y = 0.24;
      this._hookGlbTerminalMaterials(
        t3Root,
        {
          T3_CurtainGlass: { day: 0.16, night: 1.05, env: 1.05 },
          T3_GtcGlass: { day: 0.20, night: 0.95, env: 1.0 },
          T3_SkylightGlass: { day: 0.12, night: 0.82, env: 1.1 },
          T3_BridgeGlass: { day: 0.14, night: 0.90, env: 0.9 },
          T3_DragonSoffit: { day: 0.10, night: 0.42, env: 0.5 },
          T3_Signage: { day: 0.85, night: 2.1, env: 0.4 },
          T3_WarmLight: { day: 0.65, night: 3.2, env: 0.2 },
        },
        new Set(['T3_DragonRoof']),
      );
      t3Group.add(t3Root);
      loadedHqT3 = true;
    } catch (err) {
      console.warn('[AirportBuilder] Failed to load ZBAA_T3_hq.glb, falling back to procedural T3:', err);
    }

    if (!loadedHqT3) {
      const dragonRoofTex = this.textures.zbaaDragonRoof.clone();
      dragonRoofTex.needsUpdate = true;
      dragonRoofTex.repeat.set(1, 3);
      const dragonRoofMat = new THREE.MeshStandardMaterial({ map: dragonRoofTex, roughness: 0.38, metalness: 0.35 });
      const wallGlassMat = this._makeGlassMat(0x88b8de, 14, 1);
      const addDragonHall = (x, z, w, l, h) => {
        const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), wallGlassMat);
        body.position.set(x, h * 0.5, z);
        body.castShadow = true;
        body.receiveShadow = true;
        t3Group.add(body);
        const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 26, 4.2, l + 28), dragonRoofMat);
        roof.position.set(x, h + 2.0, z);
        roof.castShadow = true;
        t3Group.add(roof);
      };
      addDragonHall(0, 1020, 120, 480, 29);
      addDragonHall(0, 65, 120, 400, 25);
      addDragonHall(0, -900, 120, 560, 26);
    }

    this.group.add(t3Group);

    // --- B. Terminal 1 & Terminal 2 Complex (between 18R/36L and 18L/36R, sits on ZBAA concrete apron) ---
    const t2Pos = projection.latLonToXZ(40.0789, 116.5886);
    const t12Group = new THREE.Group();
    t12Group.position.set(t2Pos.x, elevM, t2Pos.z);
    t12Group.rotation.y = -hRad;

    const modRoofMat = new THREE.MeshStandardMaterial({ map: this.textures.modernRoof, roughness: 0.42, metalness: 0.32 });
    const t2GlassMat = this._makeGlassMat(0x6fa8dc, 10, 1);
    const addT2Block = (x, z, w, l, h) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), t2GlassMat);
      m.position.set(x, h * 0.5, z);
      m.castShadow = true;
      t12Group.add(m);
      const r = new THREE.Mesh(new THREE.BoxGeometry(w + 10, 2.8, l + 10), modRoofMat);
      r.position.set(x, h + 1.4, z);
      t12Group.add(r);
    };
    addT2Block(40, 0, 52, 520, 22);
    addT2Block(-90, 0, 52, 460, 22);
    addT2Block(-25, 0, 140, 110, 24);
    this._addJetBridges(t12Group, 6, 66, -220, 220, 1, bridgeMat);
    this._addJetBridges(t12Group, 5, -116, -190, 190, -1, bridgeMat);
    addT2Block(-420, 20, 130, 190, 18);
    addT2Block(-420, -110, 240, 48, 16);

    const hangarMat = new THREE.MeshStandardMaterial({ map: this.textures.hangarWall, roughness: 0.58, metalness: 0.3 });
    const ameco = new THREE.Mesh(new THREE.BoxGeometry(240, 32, 120), hangarMat);
    ameco.position.set(-40, 16, -680);
    ameco.castShadow = true;
    t12Group.add(ameco);

    this.group.add(t12Group);

    // --- C. ZBAA 98.3m East ATC Control Tower ---
    const twrXZ = projection.latLonToXZ(40.0680, 116.6032);
    const towerWrap = new THREE.Group();
    towerWrap.position.set(twrXZ.x, elevM, twrXZ.z);
    const { cabY, cabR } = this._buildAtcTower(towerWrap, 0, 0, 96, {
      shaftColor: 0xf1f5f9,
      cabTint: 0x38bdf8,
      isPrimary: true,
    });
    this.group.add(towerWrap);
    this.towerViewPos.set(twrXZ.x + cabR + 4, elevM + cabY, twrXZ.z);
  }

  /**
   * Builds Beijing Daxing International Airport's (ZBAD) complete airfield ground:
   *   1. Procedural manicured grass turf polygon covering 100% of the 4-runway airport perimeter
   *      (ZERO raw satellite imagery visible anywhere inside Beijing Daxing Airport!)
   *   2. Sculpted poured cement concrete aprons (preserving lush green park grass inside North U-highway!)
   *   3. Complete satellite-calibrated 4-runway concrete taxiway network + merged ICAO yellow markings
   */
  _buildZbadConcreteAirfield(zbadGroup) {
    this._addAirfieldTurfPolygon(
      zbadGroup,
      [
        [-2480, -1580],
        [-2480, 320],
        [-2120, 320],
        [-2120, 2940],
        [-740, 2940],
        [-740, 2460],
        [-220, 2460],
        [-220, 1760],
        [880, 1760],
        [940, 4620],
        [1520, 4620],
        [1580, 1720],
        [2120, 1720],
        [2120, 720],
        [1720, 140],
        [2340, 20],
        [5560, 1080],
        [5740, 560],
        [1960, -1160],
        [1120, -1280],
        [620, -1280],
        [620, -1120],
        [-640, -1120],
        [-680, -1580],
      ],
      'ZBAD_AirfieldTurfBase',
    );

    const net = this._createConcreteNetworkBuilder();

    // Starfish Airside Contact Apron (stops cleanly at south rim of North U-highway so U-interior stays green grass!)
    net.addPolygonSlab([
      [-790, -540],
      [-515, -420],
      [-310, -295],
      [0, -250],
      [310, -295],
      [515, -420],
      [875, -560],
      [895, 760],
      [-790, 760],
    ]);

    // South Remote Widebody Aprons, West/East Cargo Aprons & Mid-West Hangar Pad
    net.addRectSlab(50, 910, 1680, 290);
    net.addRectSlab(50, 1510, 1680, 260);
    net.addRectSlab(-560, 1980, 520, 740);
    net.addRectSlab(-2250, -640, 340, 1740);
    net.addRectSlab(-1460, 340, 260, 960);
    net.addRectSlab(1820, 1140, 420, 1080);
    net.addRectSlab(1280, -420, 520, 620);

    // West Dual Runways (17R/35L at X=-1860, 17L/35R at X=-1100, Z=-1080..+2730) Concrete Taxiways
    net.addSegment(-915, -1480, -915, 2740, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-795, -1480, -795, 2740, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-1315, -1480, -1315, 2740, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addPolyline(
      [
        [-1645, -1480],
        [-1645, -520],
        [-1680, -180],
        [-1680, 1480],
        [-1645, 1850],
        [-1645, 2740],
      ],
      34,
      { centerLine: true, edgeLines: true, extend: 18 },
    );
    for (const z of [-1460, -1080, -680, 2320, 2730]) {
      net.addSegment(-2120, z, -795, z, 34, { centerLine: true, extend: 16 });
    }
    for (const z of [-240, 1040, 1520, 1880]) {
      net.addSegment(-1855, z, -915, z, 32, { centerLine: true, extend: 16 });
    }
    for (const [zRwy, zTw] of [
      [-120, 140], [340, 600], [820, 1080], [1360, 1620],
      [420, 160], [920, 660], [1460, 1200], [1980, 1720],
    ]) {
      net.addSegment(-1855, zRwy, -1675, zTw, 32, { centerLine: true, extend: 16 });
    }
    for (const [zRwy, zTw] of [
      [-420, -160], [120, 380], [660, 920], [1280, 1540], [1860, 2120],
      [260, 0], [840, 580], [1420, 1160], [2020, 1760],
    ]) {
      net.addSegment(-1095, zRwy, -915, zTw, 32, { centerLine: true, extend: 16 });
      net.addSegment(-1105, zRwy, -1315, zTw, 32, { centerLine: true, extend: 16 });
    }

    // Central South Cross-Field & East N-S Trunk Concrete Taxiways
    for (const z of [785, 920, 1035, 1480, 1605]) {
      net.addSegment(-915, z, 1125, z, 36, { centerLine: true, edgeLines: true, extend: 18 });
    }
    net.addSegment(885, -760, 885, 1620, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(1005, -860, 1005, 1620, 36, { centerLine: true, edgeLines: true, extend: 18 });

    // East Runway (01L/19R) Parallel Concrete Taxiways & Diamond RETs
    const rwy01 = (t) => [1315.3 + (1249.6 - 1315.3) * t, 1028.0 + (4429.2 - 1028.0) * t];
    net.addSegment(1125, 1025, 1060, 4435, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addPolyline(
      [
        [1005, 1025],
        [980, 2450],
        [1078, 3050],
      ],
      34,
      { centerLine: true, edgeLines: true, extend: 18 },
    );
    for (const t of [0.005, 0.08, 0.22, 0.50, 0.78, 0.94, 0.995]) {
      const [rx, rz] = rwy01(t);
      net.addSegment(rx - 195, rz, rx - 8, rz, 32, { centerLine: true, extend: 16 });
    }
    for (const [tRwy, tTw] of [
      [0.18, 0.25], [0.34, 0.41], [0.54, 0.61], [0.72, 0.79],
      [0.32, 0.25], [0.48, 0.41], [0.68, 0.61], [0.86, 0.79],
    ]) {
      const [rx, rz] = rwy01(tRwy);
      const [tx, tz] = rwy01(tTw);
      net.addSegment(rx - 8, rz, tx - 190, tz, 32, { centerLine: true, extend: 16 });
    }
    net.addSegment(1005, 1030, 1640, 1030, 32, { centerLine: true, extend: 16 });

    // North-East Crosswind Runway (11L/29R) North Parallel Concrete Taxiway, Curved NE Arc & RETs
    const ux11 = 0.9390;
    const uz11 = 0.3441;
    const nx11 = 0.3441;
    const nz11 = -0.9390;
    const r11 = (s, off = 0) => [1856.8 + ux11 * s + nx11 * off, -588.4 + uz11 * s + nz11 * off];
    const p11Start = r11(-40, 205);
    const p11End = r11(3575, 205);
    net.addSegment(p11Start[0], p11Start[1], p11End[0], p11End[1], 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addPolyline(
      [
        [885, -760],
        [930, -960],
        [1080, -1085],
        [1360, -1105],
        [1650, -1020],
        p11Start,
      ],
      36,
      { centerLine: true, edgeLines: true, extend: 18 },
    );
    net.addPolyline(
      [
        [1005, -760],
        [1080, -930],
        [1280, -975],
        [1560, -900],
        r11(-20, 15),
      ],
      34,
      { centerLine: true, edgeLines: true, extend: 18 },
    );
    net.addPolyline(
      [
        [1005, -520],
        [1620, -520],
        r11(420, -180),
        r11(420, 10),
      ],
      32,
      { centerLine: true, extend: 16 },
    );
    for (const s of [15, 220, 1180, 2320, 3360, 3555]) {
      const a = r11(s, 8);
      const b = r11(s, 205);
      net.addSegment(a[0], a[1], b[0], b[1], 32, { centerLine: true, extend: 16 });
    }
    for (const [sRwy, sTw] of [
      [780, 1040], [1640, 1900], [2560, 2820],
      [1480, 1220], [2380, 2120],
    ]) {
      const a = r11(sRwy, 8);
      const b = r11(sTw, 205);
      net.addSegment(a[0], a[1], b[0], b[1], 32, { centerLine: true, extend: 16 });
    }

    net.commit(zbadGroup, 'ZBAD');
  }

  // =========================================================================
  // 2. ZBAD — 北京大兴国际机场 (Blender 高精度金色凤凰航站楼 + U字型高架公路 + 独立北指廊 + 全水泥停机坪/滑行道 + 无卫星图草坪地基)
  //    Aligned directly to Z=14 ESRI satellite imagery (39.50945°N, 116.41036°E, heading 353.1°)
  // =========================================================================
  async _buildZbadComplex(airport, runwaysLocal, elevM, projection) {
    const hRad = 353.1 * DEG2RAD;
    const hubXZ = projection.latLonToXZ(39.50945, 116.41036);
    const hubGroup = new THREE.Group();
    hubGroup.name = 'ZBAD_Phoenix_Complex';
    hubGroup.position.set(hubXZ.x, elevM, hubXZ.z);
    hubGroup.rotation.y = -hRad;

    this._buildZbadConcreteAirfield(hubGroup);

    // Load handcrafted Blender ZBAD Golden Phoenix Draco GLB (synced with C:\Users\shane\Documents\3D_models\ZBAD_Phoenix_hq.glb)
    let loadedHqZbad = false;
    try {
      const gltf = await this.gltfLoader.loadAsync('./model/ZBAD_Phoenix_hq.glb');
      const phoenixRoot = gltf.scene;
      phoenixRoot.name = 'ZBAD_Phoenix_HQ_Model';
      phoenixRoot.position.y = 0.24;
      this._hookGlbTerminalMaterials(
        phoenixRoot,
        {
          ZBAD_CurtainGlass: { day: 0.18, night: 1.10, env: 1.05 },
          ZBAD_SkylightGlass: { day: 0.16, night: 0.95, env: 1.10 },
          ZBAD_BridgeGlass: { day: 0.14, night: 0.92, env: 0.90 },
          ZBAD_RoofSoffit: { day: 0.10, night: 0.44, env: 0.55 },
          ZBAD_WarmLight: { day: 0.65, night: 3.20, env: 0.20 },
        },
        new Set(['ZBAD_PhoenixRoof', 'ZBAD_WhiteFascia']),
      );
      hubGroup.add(phoenixRoot);
      loadedHqZbad = true;
    } catch (err) {
      console.warn('[AirportBuilder] Failed to load ZBAD_Phoenix_hq.glb, falling back to procedural Starfish:', err);
    }

    if (!loadedHqZbad) {
      const phoenixRoofMat = new THREE.MeshStandardMaterial({ map: this.textures.zbadPhoenixRoof, roughness: 0.32, metalness: 0.48 });
      const glassMat = this._makeGlassMat(0x7cc0e8, 12, 1);
      const coreWall = new THREE.Mesh(new THREE.CylinderGeometry(148, 162, 32, 12), glassMat);
      coreWall.position.y = 16;
      hubGroup.add(coreWall);
      const coreDome = new THREE.Mesh(new THREE.SphereGeometry(168, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.42), phoenixRoofMat);
      coreDome.scale.set(1, 0.26, 1);
      coreDome.position.y = 26;
      hubGroup.add(coreDome);
    }

    this.group.add(hubGroup);

    // ZBAD 70.3m Sculpted West ATC Tower
    const twrXZ = projection.latLonToXZ(39.5055, 116.4025);
    const towerWrap = new THREE.Group();
    towerWrap.position.set(twrXZ.x, elevM, twrXZ.z);
    const { cabY, cabR } = this._buildAtcTower(towerWrap, 0, 0, 72, {
      shaftColor: 0xf5efe6,
      cabTint: 0x38bdf8,
      isPrimary: true,
    });
    this.group.add(towerWrap);
    this.towerViewPos.set(twrXZ.x + cabR + 4, elevM + cabY, twrXZ.z);
  }

  // =========================================================================
  // 2.5 All Other Large Airports (ZUTF, ZUUU, ZPPP, ZWWW, ZBTJ, ZBSJ, ZBYN, ZSJN, ZSQD, ZSYT, ZULS, etc.)
  //     - Full manicured airfield grass turf base (NO satellite imagery inside airport perimeter!)
  //     - Full poured concrete parallel taxiways, 30° RETs, connectors & wide contact aprons
  //     - Modern arched glass terminal, annex concourse, boarding jet bridges, hangars & ATC tower
  //       (ZBAA_T3_hq.glb is strictly exclusive to ZBAA; ZBAD_Phoenix_hq.glb is strictly exclusive to ZBAD!)
  // =========================================================================
  _buildLargeAirportComplex(airport, runwaysLocal, elevM, side) {
    const r0 = runwaysLocal[0];
    const hRad = r0.headingDeg * DEG2RAD;
    const dirX = Math.sin(hRad);
    const dirZ = -Math.cos(hRad);
    const rightX = Math.cos(hRad);
    const rightZ = Math.sin(hRad);

    const airGroup = new THREE.Group();
    airGroup.name = `${airport.icao || 'LARGE'}_AirfieldComplex`;
    airGroup.position.set(r0.centerX, elevM, r0.centerZ);
    // Local +X = right of primary runway, local -Z = along headingDeg (LE->HE)
    airGroup.rotation.y = -hRad;

    const worldToLocal = (wx, wz) => {
      const dx = wx - r0.centerX;
      const dz = wz - r0.centerZ;
      return [dx * rightX + dz * rightZ, -(dx * dirX + dz * dirZ)];
    };

    // Compute oriented bounding perimeter covering ALL runways + terminal apron side
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const rw of runwaysLocal) {
      for (const [wx, wz] of [[rw.leX, rw.leZ], [rw.heX, rw.heZ]]) {
        const [lx, lz] = worldToLocal(wx, wz);
        if (lx < minX) minX = lx;
        if (lx > maxX) maxX = lx;
        if (lz < minZ) minZ = lz;
        if (lz > maxZ) maxZ = lz;
      }
    }
    const termReach = 640;
    if (side >= 0) maxX = Math.max(maxX, termReach);
    else minX = Math.min(minX, -termReach);

    minX -= 260;
    maxX += 260;
    minZ -= 320;
    maxZ += 320;

    // 2. Poured Concrete Apron & Parallel Taxiways + 30° RETs for EVERY Runway!
    const net = this._createConcreteNetworkBuilder();
    const sgn = side >= 0 ? 1 : -1;

    // Generous poured concrete terminal contact apron on the real terminalSide
    // Guard against landing on top of a parallel secondary runway on multi-runway large hubs!
    const apronW = 420;
    const apronL = Math.max(1120, Math.min(1680, r0.lengthM * 0.48));
    let apronCenterX = sgn * 365;
    const otherRwyXs = [];
    for (let i = 1; i < runwaysLocal.length; i++) {
      const [rx] = worldToLocal(runwaysLocal[i].centerX, runwaysLocal[i].centerZ);
      otherRwyXs.push(rx);
    }
    const hitsAnyRunway = (cx) =>
      Math.abs(cx) < apronW * 0.5 + 115 ||
      otherRwyXs.some((rx) => Math.abs(cx - rx) < apronW * 0.5 + 115);
    if (hitsAnyRunway(apronCenterX)) {
      const sideRwys = otherRwyXs.filter((rx) => rx * sgn > 0).sort((a, b) => Math.abs(a) - Math.abs(b));
      const midCandidate = sideRwys.length > 0 ? sideRwys[0] * 0.5 : null;
      if (midCandidate != null && !hitsAnyRunway(midCandidate)) {
        apronCenterX = midCandidate;
      } else {
        const edgeX = sgn > 0 ? Math.max(0, ...otherRwyXs) : Math.min(0, ...otherRwyXs);
        apronCenterX = edgeX + sgn * (apronW * 0.5 + 180);
      }
    }
    minX = Math.min(minX, apronCenterX - apronW * 0.5 - 240);
    maxX = Math.max(maxX, apronCenterX + apronW * 0.5 + 240);
    net.addRectSlab(apronCenterX, 0, apronW, apronL);

    // Build parallel poured concrete taxiways & angled 30° RETs for each runway
    for (let i = 0; i < runwaysLocal.length; i++) {
      const rw = runwaysLocal[i];
      const [lx0, lz0] = worldToLocal(rw.leX, rw.leZ);
      const [lx1, lz1] = worldToLocal(rw.heX, rw.heZ);
      const dx = lx1 - lx0;
      const dz = lz1 - lz0;
      const len = Math.hypot(dx, dz);
      if (len < 100) continue;
      const ux = dx / len;
      const uz = dz / len;
      let px = -uz;
      let pz = ux;
      if (px * sgn < 0) {
        px = -px;
        pz = -pz;
      }
      const twOff = rw.widthM * 0.5 + 155;
      const p0x = lx0 + px * twOff;
      const p0z = lz0 + pz * twOff;
      const p1x = lx1 + px * twOff;
      const p1z = lz1 + pz * twOff;

      net.addSegment(p0x, p0z, p1x, p1z, 32, { centerLine: true, edgeLines: true, extend: 18 });

      for (const f of [0.02, 0.14, 0.50, 0.86, 0.98]) {
        const rx = lx0 + dx * f;
        const rz = lz0 + dz * f;
        net.addSegment(rx, rz, rx + px * twOff, rz + pz * twOff, 28, { centerLine: true, extend: 14 });
      }
      for (const [fR, fT] of [[0.28, 0.36], [0.64, 0.72], [0.36, 0.28], [0.72, 0.64]]) {
        const rx = lx0 + dx * fR;
        const rz = lz0 + dz * fR;
        const tx = lx0 + dx * fT + px * twOff;
        const tz = lz0 + dz * fT + pz * twOff;
        net.addSegment(rx, rz, tx, tz, 28, { centerLine: true, extend: 14 });
      }
      if (i === 0) {
        for (const zc of [-apronL * 0.38, -apronL * 0.14, apronL * 0.14, apronL * 0.38]) {
          net.addSegment(sgn * twOff, zc, apronCenterX - sgn * (apronW * 0.45), zc, 30, { centerLine: true, extend: 14 });
        }
      }
    }

    // 1. Complete Airfield Grass Turf Base (y = +0.11m, NO raw satellite imagery inside airport boundary!)
    const termHalfW = apronW * 0.5;
    const turfMinX = Math.min(minX, apronCenterX - termHalfW - 240);
    const turfMaxX = Math.max(maxX, apronCenterX + termHalfW + 240);
    this._addAirfieldTurfPolygon(
      airGroup,
      [
        [turfMinX, minZ],
        [turfMinX, maxZ],
        [turfMaxX, maxZ],
        [turfMaxX, minZ],
      ],
      `${airport.icao || 'LARGE'}_AirfieldTurfBase`,
    );

    net.commit(airGroup, airport.icao || 'LARGE');

    // 3. Modern Regional / Coastal Large-Hub Terminal Architecture (NOT ZBAA T3 / NOT ZBAD Phoenix!)
    const isCoastal = airport.archStyle === 'regional_coastal';
    const glassMat = this._makeGlassMat(isCoastal ? 0x56b4e9 : 0x6ba6db, 12, 1);
    const roofMat = new THREE.MeshStandardMaterial({
      map: this.textures.modernRoof,
      color: isCoastal ? 0xe0f2fe : 0xe2e8f0,
      roughness: 0.42,
      metalness: 0.32,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: isCoastal ? 0x0284c7 : 0x475569,
      roughness: 0.45,
      metalness: 0.4,
    });
    const bridgeMat = new THREE.MeshStandardMaterial({ color: 0xdbe3ec, roughness: 0.45, metalness: 0.35 });

    const termX = apronCenterX + sgn * 82;
    const termLen = 520;
    const termWid = 84;
    const termH = 25;

    const mainHall = new THREE.Mesh(new THREE.BoxGeometry(termWid, termH, termLen), glassMat);
    mainHall.position.set(termX, termH * 0.5, 0);
    mainHall.castShadow = true;
    mainHall.receiveShadow = true;
    airGroup.add(mainHall);

    const roofBase = new THREE.Mesh(new THREE.BoxGeometry(termWid + 24, 3.2, termLen + 28), roofMat);
    roofBase.position.set(termX - sgn * 4, termH + 1.6, 0);
    roofBase.castShadow = true;
    airGroup.add(roofBase);

    const vault = new THREE.Mesh(
      new THREE.CylinderGeometry(termWid * 0.44, termWid * 0.5, termLen + 14, 12, 1, false, 0, Math.PI),
      roofMat,
    );
    vault.rotation.x = Math.PI / 2;
    vault.rotation.z = Math.PI / 2;
    vault.scale.set(0.28, 1, 1);
    vault.position.set(termX - sgn * 2, termH + 2.8, 0);
    airGroup.add(vault);

    const fascia = new THREE.Mesh(new THREE.BoxGeometry(termWid + 25, 1.5, termLen + 29), trimMat);
    fascia.position.set(termX - sgn * 4, termH + 0.3, 0);
    airGroup.add(fascia);

    // Boarding jet bridges facing the primary runway (-sgn side of terminal)
    this._addJetBridges(airGroup, 10, termX - sgn * (termWid * 0.5), -termLen * 0.43, termLen * 0.43, -sgn, bridgeMat);

    // Secondary T1 annex concourse + jet bridges
    const annexZ = 395;
    const annex = new THREE.Mesh(new THREE.BoxGeometry(62, 19, 210), glassMat);
    annex.position.set(termX + sgn * 4, 9.5, annexZ);
    annex.castShadow = true;
    airGroup.add(annex);
    const annexRoof = new THREE.Mesh(new THREE.BoxGeometry(76, 2.8, 224), roofMat);
    annexRoof.position.set(termX + sgn * 2, 20.4, annexZ);
    airGroup.add(annexRoof);
    this._addJetBridges(airGroup, 4, termX + sgn * 4 - sgn * 31, annexZ - 82, annexZ + 82, -sgn, bridgeMat);

    // Maintenance hangar flanking north end of apron
    const hangarMat = new THREE.MeshStandardMaterial({
      map: this.textures.hangarWall,
      roughness: 0.6,
      metalness: 0.3,
    });
    const hangarRoofMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.55, metalness: 0.3 });
    const hangarZ = -apronL * 0.42;
    const hangar = new THREE.Mesh(new THREE.BoxGeometry(64, 18, 86), hangarMat);
    hangar.position.set(termX - sgn * 10, 9, hangarZ);
    hangar.castShadow = true;
    airGroup.add(hangar);
    const hRoof = new THREE.Mesh(new THREE.BoxGeometry(68, 2.2, 90), hangarRoofMat);
    hRoof.position.set(termX - sgn * 10, 19.1, hangarZ);
    airGroup.add(hRoof);

    // Sculpted 64m ATC Control Tower overlooking primary runway & terminal apron
    const towerX = apronCenterX - sgn * (apronW * 0.38);
    const towerZ = -355;
    const { cabY, cabR } = this._buildAtcTower(airGroup, towerX, towerZ, 64, {
      shaftColor: 0xf1f5f9,
      cabTint: 0x38bdf8,
      isPrimary: true,
    });

    this.group.add(airGroup);
    airGroup.updateMatrixWorld(true);
    const towerWorld = new THREE.Vector3(towerX - sgn * (cabR + 4), cabY, towerZ);
    airGroup.localToWorld(towerWorld);
    this.towerViewPos.copy(towerWorld);
  }

  // =========================================================================
  // 3. Regional Modern / Coastal / VIP Classic Airports (ZBSJ, ZBZJ, ZBDH, ZBHD,
  //    ZBCD, ZBSN, ZBBB, ZBNY, ZBXT, ZBSH, etc.)
  //    Placed strictly on the REAL-WORLD side (`terminalSide`) of the runway!
  // =========================================================================
  _buildRegionalComplex(airport, rwy, elevM, side) {
    const isLarge = airport.type === 'large_airport'; // e.g., ZBSJ Shijiazhuang Zhengding
    const isVip = airport.archStyle === 'vip_classic';
    const isCoastal = airport.archStyle === 'regional_coastal';

    const sideOffset = rwy.widthM * 0.5 + (isLarge ? 290 : 255);
    const baseX = rwy.centerX + rwy.right.x * sideOffset * side;
    const baseZ = rwy.centerZ + rwy.right.z * sideOffset * side;

    const facGroup = new THREE.Group();
    facGroup.position.set(baseX, elevM, baseZ);
    // Rotate so local -X ALWAYS faces the runway (flipping 180° if terminal is on the left side!)
    facGroup.rotation.y = -rwy.headingDeg * DEG2RAD + (side < 0 ? Math.PI : 0);

    // Concrete apron with stand markings
    const apronW = isLarge ? 300 : 210;
    const apronL = isLarge ? 920 : 480;
    this._addConcreteApron(facGroup, -50, 0, apronW, apronL, 0.22);

    const glassMat = this._makeGlassMat(isCoastal ? 0x56b4e9 : 0x6ba6db, isLarge ? 12 : 7, 1);
    const roofMat = new THREE.MeshStandardMaterial({
      map: this.textures.modernRoof,
      color: isVip ? 0xe5dccb : isCoastal ? 0xe0f2fe : 0xe2e8f0,
      roughness: 0.42,
      metalness: 0.32,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: isVip ? 0xb45309 : isCoastal ? 0x0284c7 : 0x64748b,
      roughness: 0.45,
      metalness: 0.4,
    });
    const bridgeMat = new THREE.MeshStandardMaterial({ color: 0xdbe3ec, roughness: 0.45, metalness: 0.35 });

    const termLen = isLarge ? 480 : 220;
    const termWid = isLarge ? 78 : 48;
    const termH = isLarge ? 24 : 16;

    // Main terminal glass hall
    const mainHall = new THREE.Mesh(new THREE.BoxGeometry(termWid, termH, termLen), glassMat);
    mainHall.position.set(62, termH * 0.5, 0);
    mainHall.castShadow = true;
    mainHall.receiveShadow = true;
    facGroup.add(mainHall);

    // Arched / sweeping overhanging aerodynamic roof
    const roofBase = new THREE.Mesh(new THREE.BoxGeometry(termWid + 22, 3.0, termLen + 26), roofMat);
    roofBase.position.set(58, termH + 1.5, 0);
    roofBase.castShadow = true;
    facGroup.add(roofBase);

    // Sculpted upper vaulted canopy ridge
    const vault = new THREE.Mesh(
      new THREE.CylinderGeometry(termWid * 0.42, termWid * 0.48, termLen + 14, 12, 1, false, 0, Math.PI),
      roofMat,
    );
    vault.rotation.x = Math.PI / 2;
    vault.rotation.z = Math.PI / 2;
    vault.scale.set(0.28, 1, 1);
    vault.position.set(60, termH + 2.6, 0);
    facGroup.add(vault);

    // Fascia accent trim band
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(termWid + 23, 1.4, termLen + 27), trimMat);
    fascia.position.set(58, termH + 0.3, 0);
    facGroup.add(fascia);

    // Boarding jet bridges facing runway (-X side of terminal)
    const gateCount = isLarge ? 9 : isVip ? 2 : 5;
    this._addJetBridges(facGroup, gateCount, 62 - termWid * 0.5, -termLen * 0.42, termLen * 0.42, -1, bridgeMat);

    // Secondary T1 annex for large regional hubs (like Shijiazhuang Zhengding T1 + T2)
    if (isLarge) {
      const annex = new THREE.Mesh(new THREE.BoxGeometry(58, 18, 190), glassMat);
      annex.position.set(64, 9, 365);
      annex.castShadow = true;
      facGroup.add(annex);
      const annexRoof = new THREE.Mesh(new THREE.BoxGeometry(72, 2.8, 206), roofMat);
      annexRoof.position.set(62, 19.4, 365);
      facGroup.add(annexRoof);
      this._addJetBridges(facGroup, 3, 35, 290, 440, -1, bridgeMat);
    }

    // Corrugated steel hangars flanking the apron
    const hangarMat = new THREE.MeshStandardMaterial({
      map: this.textures.hangarWall,
      roughness: 0.6,
      metalness: 0.3,
    });
    const hangarRoofMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.55, metalness: 0.3 });
    const hangarOffsets = isLarge ? [-apronL * 0.44] : [-apronL * 0.42, apronL * 0.42];
    for (const zOff of hangarOffsets) {
      const hangar = new THREE.Mesh(new THREE.BoxGeometry(56, 17, 72), hangarMat);
      hangar.position.set(48, 8.5, zOff);
      hangar.castShadow = true;
      facGroup.add(hangar);
      const hRoof = new THREE.Mesh(new THREE.BoxGeometry(60, 2.2, 76), hangarRoofMat);
      hRoof.position.set(48, 18.1, zOff);
      facGroup.add(hRoof);
    }

    // Sculpted ATC Control Tower with clear sightline along runway
    const towerLocalX = -10;
    const towerLocalZ = isLarge ? -325 : -175;
    const towerH = isLarge ? 62 : 42;
    const { cabY, cabR } = this._buildAtcTower(facGroup, towerLocalX, towerLocalZ, towerH, {
      shaftColor: isVip ? 0xf3eee6 : 0xe8edf3,
      cabTint: 0x38bdf8,
      isPrimary: true,
    });

    this.group.add(facGroup);
    facGroup.updateMatrixWorld(true);

    const towerWorld = new THREE.Vector3(towerLocalX - cabR - 3, cabY, towerLocalZ);
    facGroup.localToWorld(towerWorld);
    this.towerViewPos.copy(towerWorld);
  }

  // =========================================================================
  // 4. General Aviation Airfields (CN-0023 八达岭, CN-0284 密云穆家峪, etc.)
  // =========================================================================
  _buildGaAirfield(airport, rwy, elevM, side) {
    const sideOffset = rwy.widthM * 0.5 + 110;
    const baseX = rwy.centerX + rwy.right.x * sideOffset * side;
    const baseZ = rwy.centerZ + rwy.right.z * sideOffset * side;

    const facGroup = new THREE.Group();
    facGroup.position.set(baseX, elevM, baseZ);
    facGroup.rotation.y = -rwy.headingDeg * DEG2RAD + (side < 0 ? Math.PI : 0);

    // Compact GA apron
    this._addConcreteApron(facGroup, -15, 0, 95, 220, 0.22);

    // Low-profile 2-story FBO / flight club building
    const glassMat = this._makeGlassMat(0x7cc0e8, 4, 1);
    const fboRoofMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.6, metalness: 0.25 });
    const fbo = new THREE.Mesh(new THREE.BoxGeometry(24, 9, 52), glassMat);
    fbo.position.set(22, 4.5, 0);
    fbo.castShadow = true;
    facGroup.add(fbo);
    const fboRoof = new THREE.Mesh(new THREE.BoxGeometry(28, 1.4, 58), fboRoofMat);
    fboRoof.position.set(21, 9.7, 0);
    facGroup.add(fboRoof);

    // Twin GA aircraft hangars
    const hangarMat = new THREE.MeshStandardMaterial({
      map: this.textures.hangarWall,
      roughness: 0.62,
      metalness: 0.3,
    });
    for (const zOff of [-68, 68]) {
      const h = new THREE.Mesh(new THREE.BoxGeometry(30, 10, 38), hangarMat);
      h.position.set(22, 5, zOff);
      h.castShadow = true;
      facGroup.add(h);
    }

    // Compact 18m GA airfield control tower
    const towerLocalX = 6;
    const towerLocalZ = -112;
    const { cabY, cabR } = this._buildAtcTower(facGroup, towerLocalX, towerLocalZ, 18, {
      shaftColor: 0xe2e8f0,
      cabTint: 0x38bdf8,
      isPrimary: true,
    });

    this.group.add(facGroup);
    facGroup.updateMatrixWorld(true);

    const towerWorld = new THREE.Vector3(towerLocalX - cabR - 2, cabY, towerLocalZ);
    facGroup.localToWorld(towerWorld);
    this.towerViewPos.copy(towerWorld);
  }

  /**
   * Patches runway NodeMaterial with grazing-angle Fresnel micro-facet sun sheen via emissiveNode
   * (evaluated before scene.fogNode so aerial perspective attenuates it accurately).
   */
  _patchRunwayGrazingSheen(mat) {
    const u = this._runwaySheenUniforms;
    mat.emissiveNode = Fn(() => {
      const rwyView = normalize(cameraPosition.sub(positionWorld));
      const rwySun = normalize(u.uSunDir);
      const rwySunUp = smoothstep(-0.02, 0.06, rwySun.y);

      const rwyNdotV = clamp(rwyView.y, 0.0, 1.0);
      const oneMinusNdotV = max(float(1.0).sub(rwyNdotV), 0.0001);
      const rwyFresnel = pow(oneMinusNdotV, 3.4);
      const rwyHalf = normalize(rwyView.add(rwySun));
      const rwyNdotH = max(clamp(rwyHalf.y, 0.0, 1.0), 0.0001);
      const rwyRough = clamp(materialRoughness, 0.12, 0.96);
      const rwyExp = mix(140.0, 16.0, rwyRough.mul(rwyRough));
      const rwySpec = pow(rwyNdotH, rwyExp).mul(float(0.55).add(u.uWetFactor.mul(0.85)));
      const rwyBroad = pow(rwyNdotH, 9.0).mul(0.24);
      const rwyLowSun = mix(1.55, 0.82, smoothstep(0.06, 0.55, rwySun.y));
      // Subtle organic pavement roughness sparkle breakup
      const rwyMicro = float(0.82).add(
        sin(positionWorld.x.mul(1.35).add(positionWorld.z.mul(0.37))).mul(0.18),
      );
      const rwySheen = rwySpec
        .add(rwyBroad)
        .mul(rwyFresnel)
        .mul(rwySunUp)
        .mul(rwyLowSun)
        .mul(u.uSheenStrength)
        .mul(rwyMicro);
      const sunContrib = u.uSunColor.mul(rwySheen);

      // Wet-weather patchy puddle grazing sky reflection (even perpendicular to sun or at rainy dusk/night)
      const rwyWetFres = pow(oneMinusNdotV, 3.0);
      const rwyPuddleMask = float(1.0).sub(smoothstep(0.24, 0.68, materialRoughness));
      const rwySkyReflect = mix(
        vec3(0.14, 0.20, 0.32),
        u.uSunColor.mul(0.55).add(vec3(0.12, 0.16, 0.24)),
        clamp(rwySunUp, 0.0, 1.0),
      );
      const wetContrib = rwySkyReflect.mul(rwyWetFres).mul(rwyPuddleMask).mul(u.uWetFactor).mul(0.52);

      return sunContrib.add(wetContrib);
    })();
  }

  /** Update rotating radar, windsock, backlit shoulder grass, PAPI glide lights, and dusk/night lighting. */
  update(dt, playerPos, isNightOrDusk, wind = null) {
    this._elapsed += dt;
    if (this.radarDish) {
      this.radarDish.rotation.y += dt * 1.4;
    }

    updateNearRunwayProps(
      this._nearRunwayProps,
      dt,
      wind,
      this._elapsed,
      isNightOrDusk,
      this._lastAtmosphere,
    );

    // Brighten terminal curtain-wall, skylights, signage & ATC cab warm glow at dusk/night
    const targetEmissive = isNightOrDusk ? 0.92 : 0.16;
    for (const mat of this.nightWindowMats) {
      if (mat.userData?.nightEmissive != null) {
        mat.emissiveIntensity = isNightOrDusk ? mat.userData.nightEmissive : mat.userData.dayEmissive;
      } else {
        mat.emissiveIntensity = targetEmissive;
      }
    }

    for (const l of this.nightLights) {
      l.visible = true;
      l.scale.setScalar(isNightOrDusk ? 1.28 : 0.78);
    }

    // Update PAPI 4-light glide slope indicator relative to player position (HDR colors for Bloom)
    if (this.papiLights.length > 0 && playerPos) {
      const papiGain = isNightOrDusk ? 2.4 : 1.5;
      for (const p of this.papiLights) {
        const dx = playerPos.x - p.touchdownX;
        const dz = playerPos.z - p.touchdownZ;
        const dist = Math.max(10, Math.hypot(dx, dz));
        const dy = Math.max(0, playerPos.y - p.touchdownY);
        const angleDeg = (Math.atan2(dy, dist) * 180) / Math.PI;
        // Above glide angle -> HDR WHITE, below glide angle -> HDR RED
        if (angleDeg >= p.angleDeg) {
          p.mat.color.setRGB(papiGain, papiGain * 0.98, papiGain * 0.92);
        } else {
          p.mat.color.setRGB(papiGain * 1.15, 0.18, 0.22);
        }
      }
    }
  }
}
