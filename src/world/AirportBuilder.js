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
import { buildParkedAircraftAtGates, getFlagshipHubGates } from './ParkedAircraftBuilder.js';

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

  if (airport.icao === 'OMDB' && projection) {
    // Full OMDB Dubai International Airport dual-runway (12L/30R & 12R/30L) + Concourses A/B/C/D + T1/T2/T3 flattening & exclusion zone
    const hRwy = 121.513 * DEG2RAD;
    const dRwy = {
      dirX: Math.sin(hRwy),
      dirZ: -Math.cos(hRwy),
      rightX: Math.cos(hRwy),
      rightZ: Math.sin(hRwy),
    };
    // Center shifted +420m ESE along runway axis & -110m NNE to enclose full 6.4 km x 2.3 km airfield box
    const anc = projection.latLonToXZ(25.2500, 55.3650);
    zones.push({
      cx: anc.x + dRwy.dirX * 420 + dRwy.rightX * (-110),
      cz: anc.z + dRwy.dirZ * 420 + dRwy.rightZ * (-110),
      halfL: 3280,
      halfW: 1180,
      ...dRwy,
    });
    return zones;
  }

  if (airport.icao === 'VHHH' && projection) {
    // Full VHHH Hong Kong International Airport (Chek Lap Kok 3-Runway Island: 07L/25R, 07C/25C, 07R/25L + T1/T2/Midfield/3RS)
    const hRwy = 70.84 * DEG2RAD;
    const dRwy = {
      dirX: Math.sin(hRwy),
      dirZ: -Math.cos(hRwy),
      rightX: Math.cos(hRwy),
      rightZ: Math.sin(hRwy),
    };
    const anc = projection.latLonToXZ(22.3130, 113.9220);
    // Main Chek Lap Kok Island (07C/25C, 07R/25L, T1, T2, Midfield, HAECO, HACTL)
    zones.push({
      cx: anc.x + dRwy.dirX * (-760) + dRwy.rightX * 260,
      cz: anc.z + dRwy.dirZ * (-760) + dRwy.rightZ * 260,
      halfL: 2820,
      halfW: 1360,
      ...dRwy,
    });
    // North Reclaimed 3RS Island (07L/25R + 3RS T2 Concourse)
    zones.push({
      cx: anc.x + dRwy.dirX * (-1780) + dRwy.rightX * (-1720),
      cz: anc.z + dRwy.dirZ * (-1780) + dRwy.rightZ * (-1720),
      halfL: 2440,
      halfW: 780,
      ...dRwy,
    });
    return zones;
  }

  if (airport.icao === 'ZUTF' && projection) {
    // Full ZUTF Chengdu Tianfu International Airport 3-runway (01/19, 02/20, 11/29) + Twin Sunbird T1/T2 flattening & exclusion zones
    const hNne = 22.07 * DEG2RAD;
    const dNne = {
      dirX: Math.sin(hNne),
      dirZ: -Math.cos(hNne),
      rightX: Math.cos(hNne),
      rightZ: Math.sin(hNne),
    };
    const anc = projection.latLonToXZ(30.3085, 104.4430);
    // Main North-South Airfield Box (01/19, 02/20, Twin Sunbirds T1/T2, GTC, North Maintenance Apron)
    zones.push({
      cx: anc.x + dNne.dirX * (-360) + dNne.rightX * (-240),
      cz: anc.z + dNne.dirZ * (-360) + dNne.rightZ * (-240),
      halfL: 3250,
      halfW: 1620,
      ...dNne,
    });
    // East Crosswind Runway 11/29 Box (exact 90 deg perpendicular to 01/19!)
    const hEse = 112.07 * DEG2RAD;
    const dEse = {
      dirX: Math.sin(hEse),
      dirZ: -Math.cos(hEse),
      rightX: Math.cos(hEse),
      rightZ: Math.sin(hEse),
    };
    zones.push({
      cx: anc.x + dNne.dirX * 1286 + dNne.rightX * 3140,
      cz: anc.z + dNne.dirZ * 1286 + dNne.rightZ * 3140,
      halfL: 2150,
      halfW: 460,
      ...dEse,
    });
    return zones;
  }

  if (airport.icao === 'RJTT' && projection) {
    // Full RJTT Tokyo Haneda 4-runway (16L/34R, 16R/34L, 04/22, and Tokyo Bay reclaimed Runway D 05/23)
    const hNnw = 330.0 * DEG2RAD;
    const dNnw = {
      dirX: Math.sin(hNnw),
      dirZ: -Math.cos(hNnw),
      rightX: Math.cos(hNnw),
      rightZ: Math.sin(hNnw),
    };
    const anc = projection.latLonToXZ(35.5500, 139.7800);
    // Main Haneda Island (16L/34R, 16R/34L, 04/22 + Terminals 1, 2 & 3)
    zones.push({
      cx: anc.x + dNnw.dirX * (-120) + dNnw.rightX * (-80),
      cz: anc.z + dNnw.dirZ * (-120) + dNnw.rightZ * (-80),
      halfL: 2420,
      halfW: 1860,
      ...dNnw,
    });
    // Reclaimed Runway D (05/23) Ocean Pier Island
    const hD = 45.23 * DEG2RAD;
    const dD = {
      dirX: Math.sin(hD),
      dirZ: -Math.cos(hD),
      rightX: Math.cos(hD),
      rightZ: Math.sin(hD),
    };
    const rwyD = projection.latLonToXZ(35.53445, 139.81266);
    zones.push({
      cx: rwyD.x,
      cz: rwyD.z,
      halfL: 1460,
      halfW: 360,
      ...dD,
    });
    return zones;
  }

  if (airport.icao === 'WSSS' && projection) {
    // Full WSSS Singapore Changi 3-Runway (02L/20R, 02C/20C, 02R/20L) + Jewel & T1/T2/T3/T4 flattening & exclusion zones
    const hNne = 23.0 * DEG2RAD;
    const dNne = {
      dirX: Math.sin(hNne),
      dirZ: -Math.cos(hNne),
      rightX: Math.cos(hNne),
      rightZ: Math.sin(hNne),
    };
    const anc = projection.latLonToXZ(1.3602, 103.9897);
    // West & Central Changi (02L/20R, Jewel, T1-T4, 02C/20C, North Cargo)
    zones.push({
      cx: anc.x + dNne.dirX * (-520) + dNne.rightX * 140,
      cz: anc.z + dNne.dirZ * (-520) + dNne.rightZ * 140,
      halfL: 3250,
      halfW: 1180,
      ...dNne,
    });
    // East Changi 3RS Runway 02R/20L Corridor
    zones.push({
      cx: anc.x + dNne.dirX * (-1180) + dNne.rightX * 2120,
      cz: anc.z + dNne.dirZ * (-1180) + dNne.rightZ * 2120,
      halfL: 2820,
      halfW: 960,
      ...dNne,
    });
    return zones;
  }

  if (airport.icao === 'VRMM' && projection) {
    // Full VRMM Velana International Airport (Hulhulé Island, Malé: Code 4F Runway 18/36 + West/East Aprons + Seaplane Base)
    const anc = projection.latLonToXZ(4.1918, 73.5291);
    zones.push({
      cx: anc.x + 120,
      cz: anc.z - 420,
      halfL: 2250,
      halfW: 660,
      dirX: 0,
      dirZ: -1,
      rightX: 1,
      rightZ: 0,
    });
    return zones;
  }

  if (airport.icao === 'KSFO' && projection) {
    // Full KSFO San Francisco International Airport 4-runway intersecting X-layout (28R/10L, 28L/10R, 01R/19L, 01L/19R)
    const hNne = 28.0 * DEG2RAD;
    const dNne = {
      dirX: Math.sin(hNne),
      dirZ: -Math.cos(hNne),
      rightX: Math.cos(hNne),
      rightZ: Math.sin(hNne),
    };
    const anc = projection.latLonToXZ(37.6190, -122.3750);
    // Main Airfield & Terminal Aprons (covers 28R/28L + 01R/01L + West/Central Aprons)
    zones.push({
      cx: anc.x + dNne.dirX * (-160) + dNne.rightX * (-120),
      cz: anc.z + dNne.dirZ * (-160) + dNne.rightZ * (-120),
      halfL: 1850,
      halfW: 2050,
      ...dNne,
    });
    return zones;
  }

  if (airport.icao === 'KLAX' && projection) {
    // Full KLAX Los Angeles International Airport 4-runway dual-parallel complex (24R/06L, 24L/06R, 25R/07L, 25L/07R)
    const hNnw = 353.0 * DEG2RAD;
    const dNnw = {
      dirX: Math.sin(hNnw),
      dirZ: -Math.cos(hNnw),
      rightX: Math.cos(hNnw),
      rightZ: Math.sin(hNnw),
    };
    const anc = projection.latLonToXZ(33.9425, -118.4080);
    zones.push({
      cx: anc.x + dNnw.dirX * 40 + dNnw.rightX * 90,
      cz: anc.z + dNnw.dirZ * 40 + dNnw.rightZ * 90,
      halfL: 1220,
      halfW: 2740,
      ...dNnw,
    });
    return zones;
  }

  if (airport.icao === 'RJBB' && projection) {
    // Full RJBB Kansai International Airport Two Osaka Bay Artificial Islands (06R/24L Island 1 + 06L/24R Island 2)
    const hNe = 51.094 * DEG2RAD;
    const dNe = {
      dirX: Math.sin(hNe),
      dirZ: -Math.cos(hNe),
      rightX: Math.cos(hNe),
      rightZ: Math.sin(hNe),
    };
    const anc = projection.latLonToXZ(34.4347, 135.2442);
    // Island 1 (T1 1.7km Aerofoil Wing + Runway 06R/24L + Aeroplaza + ATC + South Cargo)
    zones.push({
      cx: anc.x + dNe.dirX * (-520) + dNe.rightX * 260,
      cz: anc.z + dNe.dirZ * (-520) + dNe.rightZ * 260,
      halfL: 2040,
      halfW: 660,
      ...dNe,
    });
    // Island 2 (Runway 06L/24R + T2 LCC + Solar Farm)
    zones.push({
      cx: anc.x + dNe.dirX * (-1140) + dNe.rightX * (-1220),
      cz: anc.z + dNe.dirZ * (-1140) + dNe.rightZ * (-1220),
      halfL: 2300,
      halfW: 760,
      ...dNe,
    });
    return zones;
  }

  if (airport.icao === 'ZGSZ' && projection) {
    // Full ZGSZ Shenzhen Bao'an International Airport 3-Runway Coastal Hub (15/33, 16L/34R, 16R/34L + T3 Manta + X-Satellite)
    const hNnw = 333.117 * DEG2RAD;
    const dNnw = {
      dirX: Math.sin(hNnw),
      dirZ: -Math.cos(hNnw),
      rightX: Math.cos(hNnw),
      rightZ: Math.sin(hNnw),
    };
    const anc = projection.latLonToXZ(22.62778, 113.81085);
    zones.push({
      cx: anc.x + dNnw.dirX * 2080 + dNnw.rightX * (-460),
      cz: anc.z + dNnw.dirZ * 2080 + dNnw.rightZ * (-460),
      halfL: 2950,
      halfW: 1380,
      ...dNnw,
    });
    return zones;
  }

  if (airport.icao === 'LFPG' && projection) {
    // Full LFPG Paris Charles de Gaulle 4-Runway Staggered Hub (09L/27R, 09R/27L, 08L/26R, 08R/26L + T1 Octopus + T3 + T2A-2G)
    const hNnw = 355.3 * DEG2RAD;
    const dNnw = {
      dirX: Math.sin(hNnw),
      dirZ: -Math.cos(hNnw),
      rightX: Math.cos(hNnw),
      rightZ: Math.sin(hNnw),
    };
    const anc = projection.latLonToXZ(49.0046, 2.5712);
    // North Complex (09L/27R, 09R/27L, T1 Octopus, T3, North Cargo)
    zones.push({
      cx: anc.x + dNnw.dirX * 1680 + dNnw.rightX * (-1920),
      cz: anc.z + dNnw.dirZ * 1680 + dNnw.rightZ * (-1920),
      halfL: 1120,
      halfW: 2420,
      ...dNnw,
    });
    // South & Central T2 Complex (08L/26R, 08R/26L, T2A-2G, Hall L/M, Air France Hangars)
    zones.push({
      cx: anc.x + dNnw.dirX * (-220) + dNnw.rightX * 480,
      cz: anc.z + dNnw.dirZ * (-220) + dNnw.rightZ * 480,
      halfL: 1340,
      halfW: 2620,
      ...dNnw,
    });
    return zones;
  }

  if (airport.icao === 'ZPPP' && projection) {
    // Full ZPPP Kunming Changshui International Airport 2-Runway Plateau Hub (03/21, 04/22 + T1 "七彩云南" + S1 Satellite + 99.5m ATC)
    const hNe = 38.232 * DEG2RAD;
    const dNe = {
      dirX: Math.sin(hNe),
      dirZ: -Math.cos(hNe),
      rightX: Math.cos(hNe),
      rightZ: Math.sin(hNe),
    };
    const anc = projection.latLonToXZ(25.099294, 102.926850);
    zones.push({
      cx: anc.x + dNe.dirX * 1620 + dNe.rightX * (-6),
      cz: anc.z + dNe.dirZ * 1620 + dNe.rightZ * (-6),
      halfL: 2600,
      halfW: 1280,
      ...dNe,
    });
    return zones;
  }

  // Large / Regional / VIP / GA airports: exclude real terminalSide & full airfield perimeter
  const r = runwaysLocal[0];
  const side = airport.terminalSide ?? 1;
  const isGa = airport.archStyle === 'ga_airfield';
  const isLarge =
    airport.type === 'large_airport' ||
    airport.archStyle === 'zbaa_hub' ||
    airport.archStyle === 'zbad_hub' ||
    airport.archStyle === 'omdb_hub' ||
    airport.archStyle === 'vhhh_hub' ||
    airport.archStyle === 'zutf_hub' ||
    airport.archStyle === 'rjtt_hub' ||
    airport.archStyle === 'wsss_hub' ||
    airport.archStyle === 'vrmm_hub' ||
    airport.archStyle === 'ksfo_hub' ||
    airport.archStyle === 'klax_hub' ||
    airport.archStyle === 'rjbb_hub' ||
    airport.archStyle === 'zgsz_hub' ||
    airport.archStyle === 'lfpg_hub' ||
    airport.archStyle === 'zppp_hub';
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

  // 9. Seamless Graded Arabian Desert Airfield Sand / Compacted Gravel (for OMDB infield between runways & taxiways)
  const desertAirfield = makeTex(512, 512, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    const data = img.data;
    const hash2 = (x, y, seed = 8821) => {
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
        const macro = (tileNoise(u, v, 4, 43) - 0.5) * 20.0;
        const mid = (tileNoise(u, v, 16, 151) - 0.5) * 14.0;
        const fine = (tileNoise(u, v, 64, 419) - 0.5) * 10.0;
        const grain = (hash2(x, y, 733) - 0.5) * 14.0;
        const gradeLines = Math.sin(u * Math.PI * 10.0) * 3.0;
        const r = Math.max(138, Math.min(220, Math.round(184 + macro + mid + fine * 0.8 + grain * 0.55 + gradeLines)));
        const g = Math.max(126, Math.min(206, Math.round(168 + macro * 0.92 + mid * 0.9 + fine * 0.75 + grain * 0.5 + gradeLines * 0.9)));
        const b = Math.max(102, Math.min(176, Math.round(138 + macro * 0.8 + mid * 0.78 + fine * 0.65 + grain * 0.45 + gradeLines * 0.8)));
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
    desertAirfield,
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
        if (obj.geometry && !obj.geometry.userData?.sharedCached && !disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => {
            if (m.userData?.sharedCached || disposedMats.has(m)) return;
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
      airport.archStyle === 'zbad_hub' ||
      airport.archStyle === 'omdb_hub' ||
      airport.archStyle === 'vhhh_hub' ||
      airport.archStyle === 'zutf_hub' ||
      airport.archStyle === 'rjtt_hub' ||
      airport.archStyle === 'wsss_hub' ||
      airport.archStyle === 'zppp_hub';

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
    } else if (airport.icao === 'OMDB' && projection) {
      await this._buildOmdbComplex(airport, runwaysLocal, elevM, projection);
    } else if (airport.icao === 'VHHH' && projection) {
      await this._buildVhhhComplex(airport, runwaysLocal, elevM, projection);
    } else if (airport.icao === 'ZUTF' && projection) {
      await this._buildZutfComplex(airport, runwaysLocal, elevM, projection);
    } else if (airport.icao === 'RJTT' && projection) {
      this._buildRjttComplex(airport, runwaysLocal, elevM, projection);
    } else if (airport.icao === 'WSSS' && projection) {
      await this._buildWsssComplex(airport, runwaysLocal, elevM, projection);
    } else if (airport.icao === 'VRMM' && projection) {
      this._buildVrmmComplex(airport, runwaysLocal, elevM, projection);
    } else if (airport.icao === 'KSFO' && projection) {
      this._buildKsfoComplex(airport, runwaysLocal, elevM, projection);
    } else if (airport.icao === 'KLAX' && projection) {
      this._buildKlaxComplex(airport, runwaysLocal, elevM, projection);
    } else if (airport.icao === 'RJBB' && projection) {
      await this._buildRjbbComplex(airport, runwaysLocal, elevM, projection);
    } else if (airport.icao === 'ZGSZ' && projection) {
      await this._buildZgszComplex(airport, runwaysLocal, elevM, projection);
    } else if (airport.icao === 'LFPG' && projection) {
      await this._buildLfpgComplex(airport, runwaysLocal, elevM, projection);
    } else if (airport.icao === 'ZPPP' && projection) {
      await this._buildZpppComplex(airport, runwaysLocal, elevM, projection);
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

  /** Helper: builds rows of 3D boarding jet bridges along a concourse wall and returns gate descriptors. */
  _addJetBridges(parent, count, xEdge, zStart, zEnd, dirXSign = 1, mat) {
    const bridgeGeo = new THREE.BoxGeometry(24, 4.2, 4.4);
    const headGeo = new THREE.BoxGeometry(6, 4.6, 6.2);
    const gates = [];
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      const z = zStart + (zEnd - zStart) * t;
      const b = new THREE.Mesh(bridgeGeo, mat);
      b.position.set(xEdge + dirXSign * 12, 5.2, z);
      parent.add(b);
      const h = new THREE.Mesh(headGeo, mat);
      h.position.set(xEdge + dirXSign * 24, 5.2, z);
      parent.add(h);
      gates.push({ x: xEdge, z, dx: dirXSign, dz: 0, jbLen: 27, wideOk: false });
    }
    return gates;
  }

  /** Helper: populates lightweight GPU-instanced low-poly parked airline aircraft at terminal jet bridges. */
  _populateParkedAircraft(parentGroup, gates, icao, opts = {}) {
    if (!gates || gates.length === 0) return 0;
    return buildParkedAircraftAtGates(parentGroup, gates, {
      icao,
      apronY: 0.22,
      nightWindowMats: this.nightWindowMats,
      reflectiveMats: this.reflectiveMats,
      ...opts,
    });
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

  /** Helper: builds a world-space dual-scale graded Arabian desert sand/gravel infield material for OMDB. */
  _makeDesertAirfieldMaterial() {
    const sandTex = this.textures.desertAirfield;
    sandTex.anisotropy = this._maxAnisotropy;

    const mat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.96,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: 0,
    });

    const wp = positionWorld.xz;
    const uvDetail = wp.mul(float(1.0 / 64.0));
    const uvMacro = vec2(
      wp.x.mul(0.866).sub(wp.y.mul(0.5)),
      wp.x.mul(0.5).add(wp.y.mul(0.866)),
    ).mul(float(1.0 / 280.0));

    const sDetail = texture(sandTex, uvDetail).rgb;
    const sMacro = texture(sandTex, uvMacro).rgb;
    const w1 = sin(wp.x.mul(0.0041).add(wp.y.mul(0.0027))).mul(cos(wp.y.mul(0.0049).sub(wp.x.mul(0.0023))));
    const w2 = sin(wp.x.mul(0.013).sub(wp.y.mul(0.009)));
    const sandMod = float(0.965).add(w1.mul(0.055)).add(w2.mul(0.025));

    const camDist = cameraPosition.sub(positionWorld).length();
    const farBlend = smoothstep(320.0, 1800.0, camDist);
    const sandColor = mix(sDetail, mix(sDetail, sMacro, float(0.56)), farBlend).mul(sandMod);

    mat.colorNode = vec4(sandColor, float(1.0));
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

  /** Helper: builds a closed polygonal airfield ground base mesh (grass turf or desert graded infield — NO raw satellite imagery!). */
  _addAirfieldTurfPolygon(parent, perimPts, name, customMat = null) {
    const turfShape = new THREE.Shape();
    for (let i = perimPts.length - 1; i >= 0; i--) {
      const [lx, lz] = perimPts[i];
      if (i === perimPts.length - 1) turfShape.moveTo(lx, -lz);
      else turfShape.lineTo(lx, -lz);
    }
    turfShape.closePath();
    const turfGeo = new THREE.ShapeGeometry(turfShape);
    turfGeo.rotateX(-Math.PI / 2);
    const turfMesh = new THREE.Mesh(turfGeo, customMat || this._makeAirfieldTurfMaterial());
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

    this._populateParkedAircraft(t3Group, getFlagshipHubGates('ZBAA'), 'ZBAA', { wideRatio: 0.42, maxAircraft: 52 });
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
    const t12Gates = [
      ...this._addJetBridges(t12Group, 6, 66, -220, 220, 1, bridgeMat),
      ...this._addJetBridges(t12Group, 5, -116, -190, 190, -1, bridgeMat),
    ];
    this._populateParkedAircraft(t12Group, t12Gates, 'ZBAA', { occupancy: 0.65, wideRatio: 0.25, maxAircraft: 10 });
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

    this._populateParkedAircraft(hubGroup, getFlagshipHubGates('ZBAD'), 'ZBAD', { wideRatio: 0.40, maxAircraft: 52 });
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
  // 2.2 OMDB — 迪拜国际机场 (Dubai International Airport / DXB)
  //     - Calibrated 1:1 to Z=15/Z=16 Esri satellite imagery (25.2500°N, 55.3650°E, heading 31.513°)
  //     - Local +X = ESE along runways 12->30 (121.513°), Local -Z = NNE (towards 12L/30R & T2)
  //     - Full graded Arabian desert airfield infield (NO raw satellite photo inside airport perimeter!)
  //     - Complete poured cement concrete aprons + dual-runway parallel taxiways & braided RETs
  //     - Exclusive Blender GLB: ./model/OMDB_DXB_hq.glb (Concourses A/B/C/D + 87m ATC Tower + T1/T2/T3 + Emirates Hangars)
  // =========================================================================
  _buildOmdbConcreteAirfield(omdbGroup) {
    // 1. Full Graded Desert Sand / Compacted Gravel Airfield Base (y = +0.11m, zero satellite imagery inside DXB!)
    const desertPerim = [
      [-2700, -1240],
      [1960, -1240],
      [2260, -760],
      [3620, -760],
      [3620, 140],
      [2700, 560],
      [1620, 620],
      [420, 980],
      [-2700, 980],
    ];
    this._addAirfieldTurfPolygon(omdbGroup, desertPerim, 'OMDB_DesertAirfieldBase', this._makeDesertAirfieldMaterial());

    // 2. Poured Cement Concrete Aprons & Full Dual-Runway Braided Taxiway Network (y = +0.19m)
    const net = this._createConcreteNetworkBuilder();

    // South Concourse Contact Aprons (Concourse D, C, B, A + East Remote A380 Apron)
    // Concourse D West Satellite Apron (X=-2680..-1840, Z=+110..+560)
    net.addRectSlab(-2260, 335, 840, 450);
    // Concourses C & B Colossal 1.8km Emirates Contact Apron (X=-1660..+440, Z=+110..+570)
    net.addRectSlab(-610, 340, 2100, 460);
    // Concourse A Dedicated A380 Satellite Apron (X=+580..+1480, Z=+85..+495)
    net.addRectSlab(1030, 290, 900, 410);
    // East Remote Widebody & Cargo Stands (X=+1520..+2480, Z=+85..+420)
    net.addRectSlab(2000, 252, 960, 335);
    // Terminal 1 & Terminal 3 Landside Service Apron Transition
    net.addRectSlab(-1200, 600, 880, 140);
    net.addRectSlab(-140, 595, 760, 130);

    // North Side Concrete Aprons (Cargo Mega Terminal, Terminal 2 flydubai, Emirates Engineering 8-Bay Hangars)
    net.addRectSlab(-2025, -1010, 640, 210); // West Cargo Mega Terminal Apron
    net.addRectSlab(-770, -1005, 820, 215);  // Terminal 2 Apron
    net.addRectSlab(1085, -1010, 840, 225);  // Emirates Engineering Hangar Apron

    // Parallel Longitudinal Concrete Taxiways (calibrated to Esri Z=15 rectified plan!)
    // North outer parallel taxiways (Z=-915 & Z=-825) serving T2 & Emirates Engineering
    net.addSegment(-2580, -915, 1820, -915, 34, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-2550, -825, 1800, -825, 34, { centerLine: true, edgeLines: true, extend: 18 });
    // Central spine taxiway (Z=-428) right between Runways 12L/30R (Z=-621) and 12R/30L (Z=-234)!
    net.addSegment(-2560, -428, 3520, -428, 36, { centerLine: true, edgeLines: true, extend: 18 });
    // South twin apron taxiways (Z=-56 & Z=+48) between Runway 12R/30L and Concourses A/B/C/D!
    net.addSegment(-2600, -56, 3520, -56, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-2600, 48, 2550, 48, 34, { centerLine: true, edgeLines: true, extend: 18 });
    // South concourse bypass taxiway (Z=+535) running south of Concourses B/C (right over subterranean T3!)
    net.addSegment(-1640, 535, 1460, 535, 32, { centerLine: true, edgeLines: true, extend: 18 });

    // Cross-Apron North-South Connecting Taxiways (between Concourses D/C, B/A, and East of A)
    for (const xc of [-2620, -1740, -1620, 490, 575, 1510, 2480]) {
      net.addSegment(xc, -56, xc, 535, 34, { centerLine: true, extend: 18 });
    }
    // North-South Connectors linking Runway 12L/30R (-621), Mid Taxiway (-428), and North Aprons (-915)
    for (const xc of [-2550, -2100, -1650, -1100, -600, 0, 550, 1100, 1520, 1800]) {
      net.addSegment(xc, -915, xc, -428, 32, { centerLine: true, extend: 16 });
    }
    // North-South Connectors linking Mid Taxiway (-428), Runway 12R/30L (-234), and South Apron Taxiway (-56)
    for (const xc of [-925, -450, 0, 550, 1100, 1520, 2050, 2600, 3150, 3520]) {
      net.addSegment(xc, -428, xc, -56, 32, { centerLine: true, extend: 16 });
    }

    // Iconic Dubai Braided High-Speed Rapid Exit Taxiways (30° RETs off both 12L/30R & 12R/30L!)
    for (const [xR, xT] of [
      [-1800, -1480], [-1150, -830], [-420, -100], [320, 640], [950, 1270],
      [-1400, -1720], [-720, -1040], [180, -140], [820, 500],
    ]) {
      net.addSegment(xR, -621, xT, -428, 30, { centerLine: true, extend: 16 });
      net.addSegment(xR, -621, xT, -825, 30, { centerLine: true, extend: 16 });
    }
    for (const [xR, xT] of [
      [-180, 160], [520, 860], [1220, 1560], [1980, 2320], [2680, 3020],
      [420, 80], [1120, 780], [1860, 1520], [2540, 2200],
    ]) {
      net.addSegment(xR, -234, xT, -56, 30, { centerLine: true, extend: 16 });
      net.addSegment(xR, -234, xT, -428, 30, { centerLine: true, extend: 16 });
    }

    // East diagonal perimeter link connecting 30R end (+1800, -915) down to 30L east end (+2480, -428)
    net.addPolyline(
      [
        [1800, -915],
        [2160, -640],
        [2480, -428],
        [2980, -640],
        [3520, -640],
        [3520, -234],
      ],
      34,
      { centerLine: true, edgeLines: true, extend: 18 },
    );

    net.commit(omdbGroup, 'OMDB');
  }

  async _buildOmdbComplex(airport, runwaysLocal, elevM, projection) {
    const hRad = 31.513 * DEG2RAD;
    const hubXZ = projection.latLonToXZ(25.2500, 55.3650);
    const hubGroup = new THREE.Group();
    hubGroup.name = 'OMDB_DXB_Complex';
    hubGroup.position.set(hubXZ.x, elevM, hubXZ.z);
    // Local +X = ESE (121.513° along runways), Local -Z = NNE (31.513°), matching Blender +X/+Y export!
    hubGroup.rotation.y = -hRad;

    this._buildOmdbConcreteAirfield(hubGroup);

    // Load handcrafted Blender OMDB Dubai International Draco GLB (strictly exclusive to OMDB!)
    let loadedHqOmdb = false;
    try {
      const gltf = await this.gltfLoader.loadAsync('./model/OMDB_DXB_hq.glb');
      const dxbRoot = gltf.scene;
      dxbRoot.name = 'OMDB_DXB_HQ_Model';
      dxbRoot.position.y = 0.24;
      this._hookGlbTerminalMaterials(
        dxbRoot,
        {
          DXB_CurtainGlass: { day: 0.08, night: 1.15, env: 1.15 },
          DXB_SkylightGlass: { day: 0.14, night: 0.98, env: 1.10 },
          DXB_BridgeGlass: { day: 0.12, night: 0.92, env: 0.95 },
          DXB_WarmLight: { day: 0.55, night: 3.10, env: 0.20 },
        },
        new Set(['DXB_TitaniumRoof', 'DXB_ConcourseCRoof', 'DXB_GoldTrim', 'DXB_WhiteFascia']),
      );
      hubGroup.add(dxbRoot);
      loadedHqOmdb = true;
    } catch (err) {
      console.warn('[AirportBuilder] Failed to load OMDB_DXB_hq.glb, falling back to procedural terminal:', err);
    }

    if (!loadedHqOmdb) {
      const roofMat = new THREE.MeshStandardMaterial({ color: 0xd8dee6, roughness: 0.34, metalness: 0.62 });
      const glassMat = this._makeGlassMat(0x5299cc, 18, 1);
      const fallbackHall = new THREE.Mesh(new THREE.BoxGeometry(960, 32, 92), glassMat);
      fallbackHall.position.set(-190, 16, 320);
      hubGroup.add(fallbackHall);
      const fallbackRoof = new THREE.Mesh(new THREE.BoxGeometry(980, 4, 102), roofMat);
      fallbackRoof.position.set(-190, 34, 320);
      hubGroup.add(fallbackRoof);
    }

    this._populateParkedAircraft(hubGroup, getFlagshipHubGates('OMDB'), 'OMDB', { wideRatio: 0.72, maxAircraft: 56 });
    this.group.add(hubGroup);
    hubGroup.updateMatrixWorld(true);

    // Place Tower View Camera directly inside the panoramic 87m DXB ATC Control Tower cab!
    const towerWorld = new THREE.Vector3(-645, 81.5, 222);
    hubGroup.localToWorld(towerWorld);
    this.towerViewPos.copy(towerWorld);
  }

  // =========================================================================
  // 2.3 VHHH — 香港国际机场 (Hong Kong International Airport / HKG, Chek Lap Kok 3RS)
  //     - Calibrated 1:1 to Z=15/Z=16 Esri satellite imagery (22.3130°N, 113.9220°E, true heading 70.84°)
  //     - Local +X = ENE along runways 07->25 (70.84°), Local -Z = NNW (340.84°), matching Blender +X/+Y export!
  //     - Full manicured coastal airfield grass turf tracing Chek Lap Kok's exact reclaimed seawall (NO raw satellite photo!)
  //     - Complete 3-runway poured cement concrete aprons, parallel taxiways & braided 30° RETs
  //     - Exclusive Blender GLB: ./model/VHHH_HKG_hq.glb (Foster T1 + 200m Sky Bridge + NSC + T2 + Midfield + Dual ATC + 3RS T2 Concourse)
  // =========================================================================
  _buildVhhhConcreteAirfield(vhhhGroup) {
    // 1. Exact Chek Lap Kok 3RS Reclaimed Island Grass Turf Perimeter (y = +0.11m, stays strictly inside seawall!)
    const islandPerim = [
      [1950, -420],
      [1960, 390],
      [1520, 960],
      [1040, 1590],
      [-1420, 1590],
      [-1680, 1320],
      [-3440, 1210],
      [-3540, 915],
      [-2920, 420],
      [-2920, -290],
      [-3450, -470],
      [-3470, -760],
      [-2780, -1010],
      [-2080, -1030],
      [-2060, -1890],
      [-4120, -1910],
      [-4140, -2420],
      [420, -2450],
      [510, -2060],
      [620, -1680],
      [1480, -930],
      [1720, -560],
    ];
    this._addAirfieldTurfPolygon(vhhhGroup, islandPerim, 'VHHH_AirfieldTurfBase');

    // 2. Full 3-Runway Poured Cement Concrete Aprons & Braided Taxiway Network (y = +0.19m)
    const net = this._createConcreteNetworkBuilder();

    // Terminal 1 & T2 Contact Aprons (wrapping East Hall, Central Concourse, NW/SW Y-Wings & NSC)
    net.addRectSlab(880, 175, 1180, 740);    // T1 East Hall, Central Concourse & East Piers Apron
    net.addRectSlab(340, 175, 620, 790);     // T1 West Hall & NW/SW Y-Wings Widebody Apron
    net.addRectSlab(1650, 185, 520, 620);    // T2, GTC & Regal Hotel Landside Plaza Apron
    net.addRectSlab(965, -205, 290, 210);    // North Satellite Concourse (NSC) Apron

    // Midfield Concourse (MFC) & West Apron Widebody Stands (calibrated to Esri Z=15!)
    net.addRectSlab(-510, 180, 340, 860);    // Midfield Concourse 20-Gate Contact Apron
    net.addRectSlab(-1520, 190, 1520, 830);  // West Remote Widebody Cargo & Passenger Bays
    net.addRectSlab(-2460, 220, 660, 690);   // HAECO Widebody Maintenance Hangar Apron

    // 3RS New T2 Concourse Apron (North Reclaimed Island!)
    net.addRectSlab(-140, -1410, 1460, 840); // 3RS North Island T2 Concourse & Remote Aprons

    // South Cargo SuperTerminal 1 (HACTL / Cathay Cargo) Concrete Apron
    net.addRectSlab(-60, 1410, 1920, 340);

    // Parallel Longitudinal Concrete Taxiways for ALL THREE RUNWAYS!
    // --- North Runway 07L/25R (Z = -2258) parallel taxiways (Z = -2055 & Z = -1945) ---
    net.addSegment(-3940, -2055, 380, -2055, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-3940, -1945, 380, -1945, 34, { centerLine: true, edgeLines: true, extend: 18 });

    // --- Centre Runway 07C/25C (Z = -607) north & south parallel taxiways ---
    net.addSegment(-2920, -830, 1450, -830, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-2920, -735, 1450, -735, 34, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-2920, -405, 1450, -405, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-2920, -315, 1340, -315, 34, { centerLine: true, edgeLines: true, extend: 18 });

    // --- Live A380 Apron Taxiway passing directly beneath the 200m Sky Bridge (Z = +15) ---
    net.addSegment(620, 15, 1260, 15, 34, { centerLine: true, edgeLines: true, extend: 16 });

    // --- South Runway 07R/25L (Z = +916) north & south parallel taxiways ---
    net.addSegment(-3180, 665, 1240, 665, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-3180, 745, 1240, 745, 34, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-3180, 1135, 1080, 1135, 34, { centerLine: true, edgeLines: true, extend: 18 });

    // Major Cross-Field North-South Taxiway Corridors linking all 3 runways & aprons!
    // West & East Dual Cross-Field Corridors linking 07L/25R (-2258) <-> 07C/25C (-607)
    for (const xc of [-1520, -1425, 420, 515]) {
      net.addSegment(xc, -2055, xc, -405, 36, { centerLine: true, edgeLines: true, extend: 18 });
    }
    // Cross-Apron Corridors linking 07C/25C (-405) <-> Midfield/West/T1 <-> 07R/25L (+665)
    for (const xc of [-2780, -2060, -1470, -820, -30, 1220]) {
      net.addSegment(xc, -405, xc, 745, 34, { centerLine: true, extend: 18 });
    }
    // Runway End Loop Taxiways (West & East wrap-arounds on all 3 runways!)
    net.addSegment(-3940, -2258, -3940, -1945, 34, { centerLine: true, extend: 16 });
    net.addSegment(-120, -2258, -120, -1945, 34, { centerLine: true, extend: 16 });
    net.addSegment(-2550, -830, -2550, -405, 34, { centerLine: true, extend: 16 });
    net.addSegment(1255, -830, 1255, -405, 34, { centerLine: true, extend: 16 });
    net.addSegment(-3030, 665, -3030, 1135, 34, { centerLine: true, extend: 16 });
    net.addSegment(775, 665, 775, 1135, 34, { centerLine: true, extend: 16 });

    // South Cargo HACTL Connectors off 07R/25L
    for (const xc of [-1150, -420, 260, 775]) {
      net.addSegment(xc, 916, xc, 1340, 32, { centerLine: true, extend: 16 });
    }

    // Iconic HKIA High-Speed 30° Rapid Exit Taxiways (RETs) off ALL THREE RUNWAYS!
    // 07L/25R RETs
    for (const [xR, xT] of [
      [-3100, -2780], [-2520, -2200], [-1920, -1600], [-1080, -760],
      [-2380, -2700], [-1740, -2060], [-880, -1200],
    ]) {
      net.addSegment(xR, -2258, xT, -2055, 30, { centerLine: true, extend: 16 });
    }
    // 07C/25C RETs (both North & South sides!)
    for (const [xR, xT] of [
      [-1780, -1460], [-1120, -800], [-420, -100], [340, 660],
      [-1320, -1640], [-640, -960], [180, -140], [820, 500],
    ]) {
      net.addSegment(xR, -607, xT, -405, 30, { centerLine: true, extend: 16 });
      net.addSegment(xR, -607, xT, -830, 30, { centerLine: true, extend: 16 });
    }
    // 07R/25L RETs (both North & South sides!)
    for (const [xR, xT] of [
      [-2200, -1880], [-1520, -1200], [-780, -460], [-60, 260],
      [-1780, -2100], [-1040, -1360], [-240, -560], [420, 100],
    ]) {
      net.addSegment(xR, 916, xT, 665, 30, { centerLine: true, extend: 16 });
      net.addSegment(xR, 916, xT, 1135, 30, { centerLine: true, extend: 16 });
    }

    net.commit(vhhhGroup, 'VHHH');
  }

  async _buildVhhhComplex(airport, runwaysLocal, elevM, projection) {
    // True runway heading = 70.84° -> local +X points ENE (70.84°), local -Z (= Blender +Y) points NNW (340.84°)
    const rotYRad = (90.0 - 70.84) * DEG2RAD;
    const hubXZ = projection.latLonToXZ(22.3130, 113.9220);
    const hubGroup = new THREE.Group();
    hubGroup.name = 'VHHH_HKG_Complex';
    hubGroup.position.set(hubXZ.x, elevM, hubXZ.z);
    hubGroup.rotation.y = rotYRad;

    this._buildVhhhConcreteAirfield(hubGroup);

    // Load handcrafted Blender VHHH Hong Kong International Draco GLB (strictly exclusive to VHHH!)
    let loadedHqVhhh = false;
    try {
      const gltf = await this.gltfLoader.loadAsync('./model/VHHH_HKG_hq.glb');
      const hkgRoot = gltf.scene;
      hkgRoot.name = 'VHHH_HKG_HQ_Model';
      hkgRoot.position.y = 0.24;
      this._hookGlbTerminalMaterials(
        hkgRoot,
        {
          HKG_CurtainGlass: { day: 0.08, night: 1.15, env: 1.15 },
          HKG_SkylightGlass: { day: 0.14, night: 0.98, env: 1.12 },
          HKG_SkyBridgeGlass: { day: 0.12, night: 1.05, env: 1.05 },
          HKG_WarmLight: { day: 0.58, night: 3.10, env: 0.20 },
          HKG_RedBeacon: { day: 2.20, night: 4.50, env: 0.10 },
        },
        new Set(['HKG_T1VaultRoof', 'HKG_WaveRoof', 'HKG_NSCRoof', 'HKG_WhiteFascia', 'HKG_SteelTruss']),
      );
      hubGroup.add(hkgRoot);
      loadedHqVhhh = true;
    } catch (err) {
      console.warn('[AirportBuilder] Failed to load VHHH_HKG_hq.glb, falling back to procedural terminal:', err);
    }

    if (!loadedHqVhhh) {
      const roofMat = new THREE.MeshStandardMaterial({ color: 0xd6dce2, roughness: 0.34, metalness: 0.56 });
      const glassMat = this._makeGlassMat(0x4c8fb8, 18, 1);
      const fallbackHall = new THREE.Mesh(new THREE.BoxGeometry(220, 30, 370), glassMat);
      fallbackHall.position.set(1380, 15, 172);
      hubGroup.add(fallbackHall);
      const fallbackRoof = new THREE.Mesh(new THREE.BoxGeometry(235, 4, 385), roofMat);
      fallbackRoof.position.set(1380, 32, 172);
      hubGroup.add(fallbackRoof);
    }

    this._populateParkedAircraft(hubGroup, getFlagshipHubGates('VHHH'), 'VHHH', { wideRatio: 0.48, maxAircraft: 56 });
    this.group.add(hubGroup);
    hubGroup.updateMatrixWorld(true);

    // Place Tower View Camera directly inside the panoramic 82m HKIA New ATC Control Tower cab!
    const towerWorld = new THREE.Vector3(-154, 73.5, 254);
    hubGroup.localToWorld(towerWorld);
    this.towerViewPos.copy(towerWorld);
  }

  // =========================================================================
  // 2.4 ZUTF — 成都天府国际机场 (Chengdu Tianfu International Airport / TFU)
  //     - Calibrated 1:1 to Z=14/Z=16 Esri satellite imagery (30.3085°N, 104.4430°E, true 01/19 heading 22.07°)
  //     - Local -Z (= Blender +Y) = NNE (22.07° along 01/19 & 02/20), Local +X = ESE (112.07° along 11/29)
  //     - Complete manicured Sichuan airfield grass turf (eliminating raw satellite photo & cloud cover inside ZUTF!)
  //     - Complete 3-runway poured cement concrete aprons, parallel taxiways & braided 30° RETs
  //     - Exclusive Blender GLB: ./model/ZUTF_TFU_hq.glb (Twin Golden Sunbird T1/T2 + Circular Courtyard + GTC + 99.9m ATC Tower)
  // =========================================================================
  _buildZutfConcreteAirfield(zutfGroup) {
    // 1. Exact ZUTF 3-Runway Perimeter Airfield Grass Turf Polygon (y = +0.11m, zero satellite imagery / clouds inside airport!)
    const airfieldPerim = [
      [-1780, 2980],
      [-1780, -2380],
      [1340, -2380],
      [1340, -1620],
      [5220, -1620],
      [5220, -960],
      [1260, -960],
      [1260, 3540],
      [560, 3540],
      [560, 760],
      [-980, 760],
      [-980, 2980],
    ];
    this._addAirfieldTurfPolygon(zutfGroup, airfieldPerim, 'ZUTF_AirfieldTurfBase');

    // 2. Complete 3-Runway Poured Cement Concrete Aprons & Braided Taxiway Network (y = +0.19m)
    const net = this._createConcreteNetworkBuilder();

    // Twin Golden Sunbird Terminal Contact Aprons (calibrated 1:1 to Z=16 satellite plan!)
    net.addRectSlab(-830, -510, 650, 1520);   // T1 West Sunbird Apron (X=-1155..-505, Z=-1270..+250)
    net.addRectSlab(165, -510, 680, 1520);    // T2 East Sunbird Apron (X=-175..+505, Z=-1270..+250)
    net.addRectSlab(-336, 30, 370, 440);      // Hand-in-Hand Central South Contact Apron between T1 & T2
    net.addRectSlab(-336, -680, 360, 920);    // Central GTC / Courtyard Paved Plaza & Service Apron
    net.addRectSlab(880, -1900, 620, 660);    // North-East Maintenance Hangar & Cargo Apron
    net.addRectSlab(-1040, -1560, 360, 560);  // North-West Remote Widebody Apron

    // --- West Runway 01/19 (X = -1512, Z = -1229..+2785) Dual Parallel Concrete Taxiways ---
    net.addSegment(-1285, -1485, -1285, 2785, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-1185, -1485, -1185, 2785, 34, { centerLine: true, edgeLines: true, extend: 18 });
    // Runway 01/19 End & Mid Connectors
    for (const zc of [-1229, -620, 0, 560, 1280, 2020, 2785]) {
      net.addSegment(-1512, zc, -1185, zc, 32, { centerLine: true, extend: 16 });
    }
    // Runway 01/19 High-Speed 30° RETs
    for (const [zR, zT] of [
      [-650, -330], [180, 500], [980, 1300], [1820, 2140],
      [-180, -500], [640, 320], [1480, 1160], [2280, 1960],
    ]) {
      net.addSegment(-1512, zR, -1285, zT, 30, { centerLine: true, extend: 16 });
    }

    // --- East Runway 02/20 (X = +886, Z = +137..+3348) Dual Parallel Concrete Taxiways ---
    net.addSegment(660, -1485, 660, 3348, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(560, -1485, 560, 3348, 34, { centerLine: true, edgeLines: true, extend: 18 });
    // Runway 02/20 End & Mid Connectors
    for (const zc of [137, 740, 1420, 2120, 2760, 3348]) {
      net.addSegment(560, zc, 886, zc, 32, { centerLine: true, extend: 16 });
    }
    // Runway 02/20 High-Speed 30° RETs
    for (const [zR, zT] of [
      [820, 1140], [1560, 1880], [2340, 2660],
      [1260, 940], [2020, 1700], [2820, 2500],
    ]) {
      net.addSegment(886, zR, 660, zT, 30, { centerLine: true, extend: 16 });
    }

    // --- North Crosswind Runway 11/29 (Z = -1286, X = +1229..+5028) Parallel Concrete Taxiways ---
    net.addSegment(-1285, -1485, 5028, -1485, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(560, -1085, 5028, -1085, 34, { centerLine: true, edgeLines: true, extend: 18 });
    // Runway 11/29 End & Mid Connectors
    for (const xc of [1229, 2150, 3100, 4050, 5028]) {
      net.addSegment(xc, -1485, xc, -1085, 32, { centerLine: true, extend: 16 });
    }
    // Runway 11/29 High-Speed 30° RETs
    for (const [xR, xT] of [
      [1960, 2280], [2860, 3180], [3780, 4100],
      [2520, 2200], [3440, 3120], [4340, 4020],
    ]) {
      net.addSegment(xR, -1286, xT, -1485, 30, { centerLine: true, extend: 16 });
      net.addSegment(xR, -1286, xT, -1085, 30, { centerLine: true, extend: 16 });
    }

    // --- South & North Cross-Field Dual Taxiway Spines linking 01/19 <-> T1/T2 <-> 02/20 ---
    net.addSegment(-1285, 455, 660, 455, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-1285, 555, 660, 555, 34, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-1285, -1385, 1229, -1385, 34, { centerLine: true, edgeLines: true, extend: 18 });

    // South Cross-Field Apron Entry Connectors (into T1, Central Hand-in-Hand Apron & T2)
    for (const xc of [-860, -336, 180]) {
      net.addSegment(xc, 210, xc, 555, 34, { centerLine: true, extend: 16 });
    }

    net.commit(zutfGroup, 'ZUTF');
  }

  async _buildZutfComplex(airport, runwaysLocal, elevM, projection) {
    // True 01/19 heading = 22.07° -> local -Z (= Blender +Y) points NNE (22.07°), local +X points ESE (112.07°)
    const hRad = 22.07 * DEG2RAD;
    const hubXZ = projection.latLonToXZ(30.3085, 104.4430);
    const hubGroup = new THREE.Group();
    hubGroup.name = 'ZUTF_TFU_Complex';
    hubGroup.position.set(hubXZ.x, elevM, hubXZ.z);
    hubGroup.rotation.y = -hRad;

    this._buildZutfConcreteAirfield(hubGroup);

    // Load handcrafted Blender ZUTF Chengdu Tianfu Twin Sunbird Draco GLB (strictly exclusive to ZUTF!)
    let loadedHqZutf = false;
    try {
      const gltf = await this.gltfLoader.loadAsync('./model/ZUTF_TFU_hq.glb');
      const tfuRoot = gltf.scene;
      tfuRoot.name = 'ZUTF_TFU_HQ_Model';
      tfuRoot.position.y = 0.24;
      this._hookGlbTerminalMaterials(
        tfuRoot,
        {
          TFU_CurtainGlass: { day: 0.08, night: 1.15, env: 1.15 },
          TFU_SkylightGlass: { day: 0.14, night: 0.98, env: 1.12 },
          TFU_RoofSoffit: { day: 0.10, night: 0.52, env: 0.50 },
          TFU_WarmLight: { day: 0.65, night: 3.20, env: 0.20 },
          TFU_RedBeacon: { day: 2.20, night: 4.50, env: 0.10 },
        },
        new Set(['TFU_SunbirdRoof', 'TFU_WarmGold', 'TFU_WhiteFascia', 'TFU_HangarRoof']),
      );
      hubGroup.add(tfuRoot);
      loadedHqZutf = true;
    } catch (err) {
      console.warn('[AirportBuilder] Failed to load ZUTF_TFU_hq.glb, falling back to procedural terminal:', err);
    }

    if (!loadedHqZutf) {
      const roofMat = new THREE.MeshStandardMaterial({ color: 0xe2dfd8, roughness: 0.30, metalness: 0.54 });
      const glassMat = this._makeGlassMat(0x5299c2, 18, 1);
      for (const sx of [-570, -100]) {
        const hall = new THREE.Mesh(new THREE.BoxGeometry(150, 34, 980), glassMat);
        hall.position.set(sx, 17, -510);
        hubGroup.add(hall);
        const roof = new THREE.Mesh(new THREE.BoxGeometry(165, 4, 1000), roofMat);
        roof.position.set(sx, 36, -510);
        hubGroup.add(roof);
      }
    }

    this._populateParkedAircraft(hubGroup, getFlagshipHubGates('ZUTF'), 'ZUTF', { wideRatio: 0.36, maxAircraft: 54 });
    this.group.add(hubGroup);
    hubGroup.updateMatrixWorld(true);

    // Place Tower View Camera directly inside the panoramic 99.9m ZUTF No.1 Lotus/Sunbird ATC Tower cab!
    const towerWorld = new THREE.Vector3(-336, 91.5, -1155);
    hubGroup.localToWorld(towerWorld);
    this.towerViewPos.copy(towerWorld);
  }

  // =========================================================================
  // 2.5 RJTT — 东京羽田国际机场 (Tokyo Haneda International Airport / HND)
  //     - Calibrated 1:1 to Z=14 Esri satellite imagery (35.5500°N, 139.7800°E, true 34L/16R heading 330.0°)
  //     - Two shoreline-accurate airfield turf polygons (Main Haneda Island + Reclaimed Runway D 05/23 Ocean Island)
  //     - Full poured cement concrete aprons, 4-runway taxiways, 30° RETs & iconic 800m Runway D Bay Bridge
  //     - Sleek procedural Terminals 1 (West/JAL), 2 (East/ANA), 3 (International) & 116m Haneda ATC Tower
  // =========================================================================
  _buildRjttConcreteAirfield(rjttGroup) {
    // 1. Main Haneda Island Shoreline-Accurate Turf Polygon (y = +0.11m, strictly inside Tokyo Bay seawall!)
    const mainIslandPerim = [
      [-1820, -820],
      [-1220, -1820],
      [-550, -2120],
      [680, -2160],
      [1680, -1520],
      [1660, 2320],
      [480, 2340],
      [-320, 1480],
      [-1280, 420],
      [-1720, -320],
    ];
    this._addAirfieldTurfPolygon(rjttGroup, mainIslandPerim, 'RJTT_MainIslandTurf');

    // 2. Iconic Reclaimed Runway D (05/23) Tokyo Bay Island Turf Polygon (keeps bay water 100% open!)
    const rwyDIslandPerim = [
      [340, 3140],
      [2940, 2440],
      [3090, 2940],
      [490, 3640],
    ];
    this._addAirfieldTurfPolygon(rjttGroup, rwyDIslandPerim, 'RJTT_RunwayDIslandTurf');

    // 3. Complete 4-Runway Poured Cement Concrete Aprons, Taxiways & Over-Water Runway D Bridge (y = +0.19m)
    const net = this._createConcreteNetworkBuilder();

    // Terminal 1 (West) & Terminal 2 (East) Massive Central Contact Aprons (between 16R/34L and 16L/34R)
    net.addRectSlab(165, -40, 320, 1520);     // T1 West Apron (facing Runway 16R/34L)
    net.addRectSlab(885, 20, 340, 1620);      // T2 East Apron (facing Runway 16L/34R)
    net.addRectSlab(520, -30, 440, 1440);     // Central T1-T2 Landside & Parking Plaza
    net.addRectSlab(520, 1440, 960, 820);     // South Cargo / Maintenance & Remote Widebody Apron

    // Terminal 3 (International) & West Maintenance Hangar Apron (west of Runway 16R/34L)
    net.addRectSlab(-960, -80, 560, 1020);    // T3 International Widebody Contact Apron
    net.addRectSlab(-1260, -1420, 520, 460);  // North-West Hangar & VIP Business Aviation Apron

    // Runway A (16R/34L, X = -339) Parallel Concrete Taxiways (West & East sides)
    net.addSegment(-580, -1620, -580, 1180, 34, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-105, -1840, -105, 1180, 36, { centerLine: true, edgeLines: true, extend: 18 });
    for (const zc of [-1835, -1200, -580, 60, 680, 1164]) {
      net.addSegment(-580, zc, -105, zc, 32, { centerLine: true, extend: 16 });
    }
    for (const [zR, zT] of [[-1280, -960], [-620, -300], [180, 500], [-740, -1060], [20, -300], [660, 340]]) {
      net.addSegment(-339, zR, -105, zT, 30, { centerLine: true, extend: 16 });
    }

    // Runway C (16L/34R, X = +1405) Parallel Concrete Taxiways (West side facing T2)
    net.addSegment(1155, -1240, 1155, 2240, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(1065, -1240, 1065, 2240, 34, { centerLine: true, edgeLines: true, extend: 18 });
    for (const zc of [-1234, -560, 120, 820, 1480, 2126]) {
      net.addSegment(1065, zc, 1405, zc, 32, { centerLine: true, extend: 16 });
    }
    for (const [zR, zT] of [[-580, -260], [160, 480], [920, 1240], [-140, -460], [620, 300], [1420, 1100]]) {
      net.addSegment(1405, zR, 1155, zT, 30, { centerLine: true, extend: 16 });
    }

    // Runway B (04/22) Parallel South Taxiway & Cross-Field Connectors
    net.addSegment(-1500, -720, 740, -1700, 34, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-1621, -919, -1500, -720, 32, { centerLine: true, extend: 16 });
    net.addSegment(667, -1922, 740, -1700, 32, { centerLine: true, extend: 16 });

    // North & South Cross-Field Dual Taxiways linking T1, T2, T3, 16R/34L & 16L/34R
    net.addSegment(-580, -1080, 1155, -1080, 34, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-580, 980, 1155, 980, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-580, 1080, 1155, 1080, 34, { centerLine: true, edgeLines: true, extend: 18 });

    // Iconic 800m Runway D Over-Water Concrete Connecting Bridge (Dual Taxiway Bridge across Tokyo Bay!)
    net.addSegment(865, 2120, 875, 3160, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(945, 2120, 955, 3140, 36, { centerLine: true, edgeLines: true, extend: 18 });
    // Runway D (05/23) Parallel Taxiway on the Reclaimed Ocean Island
    net.addSegment(440, 3130, 2850, 2495, 34, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(490, 3297, 440, 3130, 32, { centerLine: true, extend: 16 });
    net.addSegment(2902, 2661, 2850, 2495, 32, { centerLine: true, extend: 16 });
    net.addSegment(1680, 2980, 1630, 2815, 32, { centerLine: true, extend: 16 });

    net.commit(rjttGroup, 'RJTT');
  }

  _buildRjttComplex(airport, runwaysLocal, elevM, projection) {
    // True 34L->16R heading = 330.0° (-30° from North) -> local -Z = 330.0° (NNW), local +X = 60.0° (ENE)
    const hRad = 330.0 * DEG2RAD;
    const hubXZ = projection.latLonToXZ(35.5500, 139.7800);
    const hubGroup = new THREE.Group();
    hubGroup.name = 'RJTT_HND_Complex';
    hubGroup.position.set(hubXZ.x, elevM, hubXZ.z);
    hubGroup.rotation.y = -hRad;

    this._buildRjttConcreteAirfield(hubGroup);

    const roofMat = new THREE.MeshStandardMaterial({ color: 0xdce2e8, roughness: 0.34, metalness: 0.52 });
    const darkRoofMat = new THREE.MeshStandardMaterial({ color: 0x4b5663, roughness: 0.42, metalness: 0.45 });
    const concMat = new THREE.MeshStandardMaterial({ color: 0xbec3c9, roughness: 0.82 });
    const jbMat = new THREE.MeshStandardMaterial({ color: 0xd0d6dc, roughness: 0.42, metalness: 0.34 });
    const glassMat = this._makeGlassMat(0x4c94c4, 22, 2);

    const addWingHall = (cx, cz, sx, sz, h, matRoof = roofMat) => {
      const body = new THREE.Mesh(new THREE.BoxGeometry(sx, h, sz), glassMat);
      body.position.set(cx, h * 0.5, cz);
      hubGroup.add(body);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(sx + 8, 3.2, sz + 8), matRoof);
      roof.position.set(cx, h + 1.6, cz);
      hubGroup.add(roof);
    };

    const rjttGates = [];
    const addGateRow = (xEdge, zStart, zEnd, count, dirX, wideOk = false) => {
      for (let i = 0; i < count; i++) {
        const z = zStart + ((i + 0.5) / count) * (zEnd - zStart);
        const bridge = new THREE.Mesh(new THREE.BoxGeometry(32, 3.2, 3.6), jbMat);
        bridge.position.set(xEdge + dirX * 16, 6.2, z);
        hubGroup.add(bridge);
        const cab = new THREE.Mesh(new THREE.BoxGeometry(5.0, 3.8, 4.4), darkRoofMat);
        cab.position.set(xEdge + dirX * 32, 5.4, z);
        hubGroup.add(cab);
        rjttGates.push({ x: xEdge, z, dx: dirX, dz: 0, jbLen: 34, wideOk });
      }
    };

    // 1. Terminal 1 (West / JAL Wing, X=+290, Z=-520..+380)
    addWingHall(295, -70, 84, 860, 24);
    addWingHall(345, -70, 62, 320, 30); // Central Marketplace Atrium
    addGateRow(253, -470, 330, 14, -1);

    // 2. Terminal 2 (East / ANA Wing, X=+705, Z=-540..+460)
    addWingHall(705, -40, 86, 940, 25);
    addWingHall(655, -40, 64, 340, 31); // ANA Skylight Departure Hall
    addGateRow(748, -480, 400, 16, +1);

    // Central Multi-Story Parking Decks P1-P4 between T1 & T2
    for (const pz of [-360, -140, 140, 360]) {
      const deck = new THREE.Mesh(new THREE.BoxGeometry(220, 18, 130), concMat);
      deck.position.set(500, 9, pz);
      hubGroup.add(deck);
    }

    // 3. Terminal 3 (International Terminal West of Runway 16R/34L, X=-1110)
    addWingHall(-1115, -145, 92, 620, 26);
    addWingHall(-955, -145, 240, 56, 20); // Iconic East-Extending International Satellite Pier
    addGateRow(-1069, -430, -210, 4, +1);
    addGateRow(-1069, -75, 145, 4, +1);

    // 4. Japan's Tallest 116m Haneda New ATC Control Tower (between T1 & T2 at X=+471, Z=-67!)
    const tx = 471;
    const tz = -67;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 8.2, 98, 12), roofMat);
    shaft.position.set(tx, 49, tz);
    hubGroup.add(shaft);
    const cab = new THREE.Mesh(new THREE.CylinderGeometry(13.8, 10.6, 8.2, 12), glassMat);
    cab.position.set(tx, 102, tz);
    hubGroup.add(cab);
    const cabRoof = new THREE.Mesh(new THREE.CylinderGeometry(11.0, 15.2, 3.2, 12), roofMat);
    cabRoof.position.set(tx, 107.6, tz);
    hubGroup.add(cabRoof);
    const radome = new THREE.Mesh(new THREE.SphereGeometry(3.6, 12, 8), roofMat);
    radome.position.set(tx, 112.5, tz);
    hubGroup.add(radome);

    this._populateParkedAircraft(hubGroup, rjttGates, 'RJTT', { occupancy: 0.68, wideRatio: 0.45, maxAircraft: 34 });
    this.group.add(hubGroup);
    hubGroup.updateMatrixWorld(true);

    // Place Tower View Camera directly inside the panoramic 116m Haneda ATC Control Tower cab!
    const towerWorld = new THREE.Vector3(tx, 103.0, tz);
    hubGroup.localToWorld(towerWorld);
    this.towerViewPos.copy(towerWorld);
  }

  // =========================================================================
  // 2.6 WSSS — 新加坡樟宜国际机场 (Singapore Changi International Airport / SIN)
  //     - Calibrated 1:1 to Z=14/Z=16 Esri satellite imagery (Anchor Jewel 1.3602°N, 103.9897°E, true heading 23.0°)
  //     - Local -Z (= Blender +Y) = 23.0° along Runways 02L/20R, 02C/20C & 02R/20L
  //     - Full manicured tropical airfield turf (NO raw satellite imagery inside Changi!)
  //     - Complete 3-runway poured cement concrete aprons, parallel taxiways, crossfield links & 30° RETs
  //     - Exclusive Blender GLB: ./model/WSSS_SIN_hq.glb (Jewel Changi Rain Vortex Dome + 78m Twin-Saucer ATC + T1/T2/T3/T4)
  // =========================================================================
  _buildWsssConcreteAirfield(wsssGroup) {
    // 1. Full Changi 3-Runway Perimeter Airfield Grass Turf Polygon (y = +0.11m, respects Straits of Johor coastline!)
    const airfieldPerim = [
      [-980, 1780],
      [-980, -2580],
      [480, -2580],
      [820, -1720],
      [3040, -1680],
      [3040, 3820],
      [520, 3820],
      [480, 2780],
      [-480, 2780],
      [-620, 1780],
    ];
    this._addAirfieldTurfPolygon(wsssGroup, airfieldPerim, 'WSSS_AirfieldTurfBase');

    // 2. Complete 3-Runway Poured Cement Concrete Aprons & Braided Taxiway Network (y = +0.19m)
    const net = this._createConcreteNetworkBuilder();

    // Terminal 1, T2, T3, Jewel & T4 Widebody Contact Aprons (calibrated 1:1 to Z=16!)
    net.addRectSlab(-315, 340, 390, 2320);    // T1 West C-Pier & T3 Full A/B Apron (facing 02L/20R)
    net.addRectSlab(340, 320, 480, 2340);     // T1 East D-Pier & T2 Full E/F Apron (facing 02C/20C)
    net.addRectSlab(0, -340, 680, 920);       // T1 North & Jewel Central Plaza Apron
    net.addRectSlab(0, 620, 420, 1780);       // Airport Boulevard & Central Terminal Plaza Base
    net.addRectSlab(160, 2390, 560, 680);     // Terminal 4 South Contact Apron
    net.addRectSlab(40, -1820, 680, 1080);    // North SIA Engineering Hangars & Changi Airfreight Apron

    // --- Runway 02L/20R (X = -762, Z = -2420..+1580) Parallel Concrete Taxiways ---
    net.addSegment(-545, -2420, -545, 1660, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-455, -2420, -455, 1660, 34, { centerLine: true, edgeLines: true, extend: 18 });
    for (const zc of [-2420, -1620, -820, -60, 740, 1580]) {
      net.addSegment(-762, zc, -455, zc, 32, { centerLine: true, extend: 16 });
    }
    for (const [zR, zT] of [
      [-1720, -1400], [-920, -600], [-120, 200], [720, 1040],
      [-1280, -1600], [-480, -800], [320, 0], [1120, 800],
    ]) {
      net.addSegment(-762, zR, -545, zT, 30, { centerLine: true, extend: 16 });
    }

    // --- Runway 02C/20C (X = +878, Z = -390..+3610) Dual Parallel Concrete Taxiways (West & East sides!) ---
    net.addSegment(655, -1580, 655, 3610, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(1105, -1580, 1105, 3610, 36, { centerLine: true, edgeLines: true, extend: 18 });
    for (const zc of [-390, 420, 1220, 2020, 2820, 3610]) {
      net.addSegment(655, zc, 1105, zc, 32, { centerLine: true, extend: 16 });
    }
    for (const [zR, zT] of [
      [260, 580], [1080, 1400], [1920, 2240], [2760, 3080],
      [740, 420], [1560, 1240], [2400, 2080], [3180, 2860],
    ]) {
      net.addSegment(878, zR, 655, zT, 30, { centerLine: true, extend: 16 });
      net.addSegment(878, zR, 1105, zT, 30, { centerLine: true, extend: 16 });
    }

    // --- Runway 02R/20L (X = +2762, Z = -390..+3610) Parallel Concrete Taxiways (3RS East Runway!) ---
    net.addSegment(2535, -1580, 2535, 3610, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(2440, -1580, 2440, 3610, 34, { centerLine: true, edgeLines: true, extend: 18 });
    for (const zc of [-390, 420, 1220, 2020, 2820, 3610]) {
      net.addSegment(2440, zc, 2762, zc, 32, { centerLine: true, extend: 16 });
    }
    for (const [zR, zT] of [
      [260, 580], [1080, 1400], [1920, 2240], [2760, 3080],
      [740, 420], [1560, 1240], [2400, 2080], [3180, 2860],
    ]) {
      net.addSegment(2762, zR, 2535, zT, 30, { centerLine: true, extend: 16 });
    }

    // --- Iconic Changi East-West Cross-Field Dual Taxiways (linking 02L/20R <-> Terminals <-> 02C/20C <-> 02R/20L!) ---
    // North Crossfield Corridor (Z = -1020 & -1540)
    net.addSegment(-545, -1020, 655, -1020, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-545, -1540, 2535, -1540, 36, { centerLine: true, edgeLines: true, extend: 18 });
    // Central East Crossfield Corridor linking 02C/20C <-> 02R/20L (Z = +480)
    net.addSegment(1105, 480, 2535, 480, 36, { centerLine: true, edgeLines: true, extend: 18 });
    // South Crossfield Corridor passing over Airport Blvd tunnels between T2/T3 & T4 (Z = +1660 & +1760)
    net.addSegment(-545, 1660, 655, 1660, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-545, 1760, 655, 1760, 34, { centerLine: true, edgeLines: true, extend: 18 });
    // Far-South Crossfield Corridor linking 02C/20C <-> 02R/20L (Z = +3610)
    net.addSegment(1105, 3610, 2535, 3610, 36, { centerLine: true, edgeLines: true, extend: 18 });

    net.commit(wsssGroup, 'WSSS');
  }

  async _buildWsssComplex(airport, runwaysLocal, elevM, projection) {
    // True runway heading = 23.0° -> local -Z (= Blender +Y) points 23.0° NNE along 02L/02C/02R!
    const hRad = 23.0 * DEG2RAD;
    const hubXZ = projection.latLonToXZ(1.3602, 103.9897);
    const hubGroup = new THREE.Group();
    hubGroup.name = 'WSSS_SIN_Complex';
    hubGroup.position.set(hubXZ.x, elevM, hubXZ.z);
    hubGroup.rotation.y = -hRad;

    this._buildWsssConcreteAirfield(hubGroup);

    // Load handcrafted Blender WSSS Singapore Changi Jewel + T1-T4 Draco GLB (strictly exclusive to WSSS!)
    let loadedHqWsss = false;
    try {
      const gltf = await this.gltfLoader.loadAsync('./model/WSSS_SIN_hq.glb');
      const sinRoot = gltf.scene;
      sinRoot.name = 'WSSS_SIN_HQ_Model';
      sinRoot.position.y = 0.24;
      this._hookGlbTerminalMaterials(
        sinRoot,
        {
          SIN_JewelDiagrid: { day: 0.14, night: 1.25, env: 1.25 },
          SIN_RainVortex: { day: 0.85, night: 2.20, env: 0.65 },
          SIN_CurtainGlass: { day: 0.08, night: 1.15, env: 1.15 },
          SIN_SkylightGlass: { day: 0.14, night: 0.98, env: 1.12 },
          SIN_TowerGreen: { day: 0.12, night: 1.05, env: 1.15 },
          SIN_WarmLight: { day: 0.62, night: 3.10, env: 0.20 },
          SIN_RedBeacon: { day: 2.20, night: 4.50, env: 0.10 },
        },
        new Set(['SIN_T3LouverRoof', 'SIN_TerminalRoof', 'SIN_WhiteFascia', 'SIN_HangarRoof']),
      );
      hubGroup.add(sinRoot);
      loadedHqWsss = true;
    } catch (err) {
      console.warn('[AirportBuilder] Failed to load WSSS_SIN_hq.glb, falling back to procedural terminal:', err);
    }

    if (!loadedHqWsss) {
      const jewelMat = new THREE.MeshStandardMaterial({ color: 0x387898, roughness: 0.22, metalness: 0.45 });
      const dome = new THREE.Mesh(new THREE.CylinderGeometry(92, 106, 36, 24), jewelMat);
      dome.position.set(0, 18, 0);
      hubGroup.add(dome);
    }

    this._populateParkedAircraft(hubGroup, getFlagshipHubGates('WSSS'), 'WSSS', { wideRatio: 0.52, maxAircraft: 56 });
    this.group.add(hubGroup);
    hubGroup.updateMatrixWorld(true);

    // Place Tower View Camera directly inside the panoramic 78m Changi Twin-Saucer ATC Control Tower cab!
    const towerWorld = new THREE.Vector3(0, 59.5, 218);
    hubGroup.localToWorld(towerWorld);
    this.towerViewPos.copy(towerWorld);
  }

  // =========================================================================
  // 2.7 VRMM — 马尔代夫马累维拉纳国际机场 (Velana International Airport / MLE)
  //     - Calibrated 1:1 to Z=16/Z=17 Esri satellite imagery (Anchor Hulhulé 4.1918°N, 73.5291°E, true N-S 180°/360°)
  //     - Shoreline-accurate Hulhulé coral-island turf polygon (preserves turquoise Indian Ocean & seaplane lagoon!)
  //     - Poured cement concrete West/East aprons, parallel Taxiway A (former runway) & 7 runway connectors
  //     - New Wave-Roof International Terminal + 6 aerobridges, Existing Terminals, Noovilu Seaplane Terminal & floating
  //       lagoon docks, NW Jet Fuel Farm, 54m ATC Tower & Sinamalé (China-Maldives Friendship) Over-Water Bridge
  // =========================================================================
  _buildVrmmConcreteAirfield(vrmmGroup) {
    // 1. Shoreline-Accurate Hulhulé Coral Island Turf Polygon (y = +0.11m, keeps turquoise ocean & lagoon 100% open!)
    const hulhuleIslandPerim = [
      [120, -2480],
      [285, -2410],
      [325, -1800],
      [325, -600],
      [325, 310],
      [615, 310],
      [645, 940],
      [380, 1380],
      [65, 1655],
      [-45, 1655],
      [-210, 1480],
      [-355, 920],
      [-355, 240],
      [-285, 100],
      [-285, -250],
      [-325, -680],
      [-255, -1250],
      [-115, -1720],
      [45, -2200],
    ];
    this._addAirfieldTurfPolygon(vrmmGroup, hulhuleIslandPerim, 'VRMM_HulhuleIslandTurf');

    // 2. Poured Cement Concrete Aprons, Parallel Taxiway A (Former Runway) & Connectors (y = +0.19m)
    const net = this._createConcreteNetworkBuilder();

    // West Main Widebody Passenger Apron (X = -225..-45, Z = +120..+1450)
    net.addRectSlab(-135, 785, 180, 1330);
    // South Private Jet / Business Aviation Apron
    net.addRectSlab(0, 1535, 135, 150);
    // North-West Cargo & Maintenance Apron
    net.addRectSlab(-90, -700, 115, 760);
    // East Widebody Apron (south of Noovilu Seaplane Lagoon, X = +365..+585, Z = +405..+915)
    net.addRectSlab(475, 660, 220, 510);

    // Full-Length Parallel Main Taxiway A (former runway centerline along X = +16, Z = -2300..+1540)
    net.addSegment(16, -2300, 16, 1540, 38, { centerLine: true, edgeLines: true, extend: 18 });

    // 7 Transverse Connectors between Parallel Taxiway A (X = +16) and Code 4F Runway 18/36 (X = +211)
    for (const zc of [-2290, -1950, -1390, -600, 80, 610, 1070]) {
      net.addSegment(16, zc, 211, zc, 32, { centerLine: true, extend: 16 });
    }
    // East Apron Cross-Runway Link at Z = +610
    net.addSegment(211, 610, 410, 610, 32, { centerLine: true, extend: 16 });
    // West Apron Lead-In Connectors from Taxiway A
    for (const zw of [220, 520, 820, 1120, 1380]) {
      net.addSegment(-60, zw, 16, zw, 30, { centerLine: true, extend: 14 });
    }
    // NW Cargo Apron Connectors
    for (const zn of [-980, -600, -340]) {
      net.addSegment(-50, zn, 16, zn, 28, { centerLine: true, extend: 14 });
    }

    net.commit(vrmmGroup, 'VRMM');
  }

  _buildVrmmComplex(airport, runwaysLocal, elevM, projection) {
    // True N-S axis (heading 180°/360°) -> rotation.y = 0 (Local +X = East, Local -Z = North, Local +Z = South)
    const hubXZ = projection.latLonToXZ(4.1918, 73.5291);
    const hubGroup = new THREE.Group();
    hubGroup.name = 'VRMM_MLE_Complex';
    hubGroup.position.set(hubXZ.x, elevM, hubXZ.z);

    this._buildVrmmConcreteAirfield(hubGroup);

    const roofMat = new THREE.MeshStandardMaterial({
      map: this.textures.modernRoof,
      color: 0xe6f0f5,
      roughness: 0.34,
      metalness: 0.42,
    });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf4f7fa, roughness: 0.45, metalness: 0.14 });
    const tealTrimMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.38, metalness: 0.35 });
    const dockMat = new THREE.MeshStandardMaterial({ color: 0xd6cfc2, roughness: 0.85, metalness: 0.05 });
    const bridgeDeckMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.78, metalness: 0.12 });
    const bridgePylonMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.5, metalness: 0.15 });
    const jbMat = new THREE.MeshStandardMaterial({ color: 0xdbe3ec, roughness: 0.42, metalness: 0.34 });
    const glassMat = this._makeGlassMat(0x38bdf8, 16, 2);

    // 1. New Velana International Terminal (wave-roof coastal terminal, X = -278, Z = +455..+1015)
    const newTerm = new THREE.Mesh(new THREE.BoxGeometry(88, 22, 540), glassMat);
    newTerm.position.set(-278, 11, 735);
    newTerm.castShadow = true;
    newTerm.receiveShadow = true;
    hubGroup.add(newTerm);

    const newRoof = new THREE.Mesh(new THREE.BoxGeometry(106, 3.2, 562), roofMat);
    newRoof.position.set(-274, 23.4, 735);
    newRoof.castShadow = true;
    hubGroup.add(newRoof);

    // Sweeping oceanic wave canopy ridge over New International Terminal
    const waveCanopy = new THREE.Mesh(
      new THREE.CylinderGeometry(36, 44, 550, 14, 1, false, 0, Math.PI),
      roofMat,
    );
    waveCanopy.rotation.x = Math.PI / 2;
    waveCanopy.rotation.z = Math.PI / 2;
    waveCanopy.scale.set(0.24, 1, 1);
    waveCanopy.position.set(-276, 24.8, 735);
    hubGroup.add(waveCanopy);

    const newFascia = new THREE.Mesh(new THREE.BoxGeometry(108, 1.4, 564), tealTrimMat);
    newFascia.position.set(-274, 21.8, 735);
    hubGroup.add(newFascia);

    // 6 Boarding Aerobridges extending east (+X) from New Terminal onto Main West Apron
    const vrmmGates = this._addJetBridges(hubGroup, 6, -234, 520, 950, +1, jbMat);
    vrmmGates.forEach((g) => {
      g.wideOk = true;
    });
    this._populateParkedAircraft(hubGroup, vrmmGates, 'VRMM', { occupancy: 0.72, wideRatio: 0.65, maxAircraft: 6 });

    // 2. Existing International & Domestic Terminals + Lagoon Ferry Arrival Pier (X = -258, Z = +110..+410)
    const oldTerm = new THREE.Mesh(new THREE.BoxGeometry(66, 15, 295), glassMat);
    oldTerm.position.set(-258, 7.5, 260);
    hubGroup.add(oldTerm);
    const oldRoof = new THREE.Mesh(new THREE.BoxGeometry(78, 2.4, 308), whiteMat);
    oldRoof.position.set(-258, 16.0, 260);
    hubGroup.add(oldRoof);
    // Lagoon speedboat ferry terminal jetty on west waterfront
    const ferryPier = new THREE.Mesh(new THREE.BoxGeometry(44, 2.2, 160), dockMat);
    ferryPier.position.set(-325, 1.2, 260);
    hubGroup.add(ferryPier);

    // 3. Iconic Noovilu Seaplane Terminal (Trans Maldivian Airways — World's Largest Seaplane Hub, East Lagoon!)
    const spMain = new THREE.Mesh(new THREE.BoxGeometry(106, 18, 110), whiteMat);
    spMain.position.set(590, 9, 80);
    spMain.castShadow = true;
    hubGroup.add(spMain);
    const spGlass = new THREE.Mesh(new THREE.BoxGeometry(109, 10, 104), glassMat);
    spGlass.position.set(590, 10, 80);
    hubGroup.add(spGlass);
    const spRoof = new THREE.Mesh(new THREE.BoxGeometry(116, 2.8, 120), roofMat);
    spRoof.position.set(590, 19.2, 80);
    hubGroup.add(spRoof);
    // 4 Floating Seaplane Finger Docks stretching north into the turquoise eastern lagoon
    for (const dx of [475, 560, 645, 730]) {
      const finger = new THREE.Mesh(new THREE.BoxGeometry(10, 1.2, 210), dockMat);
      finger.position.set(dx, 0.7, -110);
      hubGroup.add(finger);
      for (const fz of [-195, -135, -75]) {
        const spur = new THREE.Mesh(new THREE.BoxGeometry(34, 1.0, 6), dockMat);
        spur.position.set(dx, 0.65, fz);
        hubGroup.add(spur);
      }
    }

    // 4. North-West Jet Fuel Farm (iconic cluster of white cylindrical fuel tanks)
    const tankGeo = new THREE.CylinderGeometry(16, 16, 14, 18);
    for (const [tx, tz] of [[-210, -1080], [-162, -1080], [-210, -1010], [-162, -1010], [-210, -940], [-162, -940]]) {
      const tank = new THREE.Mesh(tankGeo, whiteMat);
      tank.position.set(tx, 7, tz);
      hubGroup.add(tank);
    }

    // 5. Sinamalé Bridge (China-Maldives Friendship Bridge connecting Hulhulé South Tip <-> Malé Capital!)
    const bStart = new THREE.Vector2(10, 1665);
    const bEnd = new THREE.Vector2(-1190, 2245);
    const bVec = bEnd.clone().sub(bStart);
    const bLen = bVec.length();
    const bAngle = Math.atan2(bVec.x, bVec.y);
    const spanCount = 14;
    const spanLen = bLen / spanCount;
    for (let i = 0; i < spanCount; i++) {
      const t0 = i / spanCount;
      const t1 = (i + 1) / spanCount;
      const tm = (t0 + t1) * 0.5;
      // Smooth maritime clearance arch peaking at +16m over the Malé shipping channel
      const deckY = 3.5 + 13.0 * Math.sin(tm * Math.PI);
      const px = bStart.x + bVec.x * tm;
      const pz = bStart.y + bVec.y * tm;
      const seg = new THREE.Mesh(new THREE.BoxGeometry(20.5, 2.6, spanLen + 2), bridgeDeckMat);
      seg.position.set(px, deckY, pz);
      seg.rotation.y = bAngle;
      hubGroup.add(seg);
      // Tapered concrete bridge piers into the Indian Ocean channel
      if (i > 0) {
        const pierX = bStart.x + bVec.x * t0;
        const pierZ = bStart.y + bVec.y * t0;
        const pierH = 3.5 + 13.0 * Math.sin(t0 * Math.PI) + 4;
        const pier = new THREE.Mesh(new THREE.BoxGeometry(12, pierH, 4.2), bridgePylonMat);
        pier.position.set(pierX, pierH * 0.5 - 4, pierZ);
        pier.rotation.y = bAngle;
        hubGroup.add(pier);
      }
    }

    // 6. 54m Velana ATC Control Tower overlooking Main Apron, Runway 18/36, Seaplane Lagoon & Malé Skyline
    const towerX = -218;
    const towerZ = 215;
    const { cabY, cabR } = this._buildAtcTower(hubGroup, towerX, towerZ, 54, {
      shaftColor: 0xf8fafc,
      cabTint: 0x0ea5e9,
      isPrimary: true,
    });

    this.group.add(hubGroup);
    hubGroup.updateMatrixWorld(true);

    const towerWorld = new THREE.Vector3(towerX + cabR + 4, cabY, towerZ);
    hubGroup.localToWorld(towerWorld);
    this.towerViewPos.copy(towerWorld);
  }

  // =========================================================================
  // 2.8 KSFO — 旧金山国际机场 (San Francisco International Airport / SFO)
  //     - Calibrated 1:1 to Z=14 Esri satellite imagery (37.6190°N, -122.3750°W, rot -28.0°)
  //     - Local -Z = 028° along 01R/01L, Local +X = 118° along 10L/28R (exact 90° X-intersection!)
  //     - Shoreline-accurate San Francisco Bay reclaimed peninsula turf (keeps SF Bay water 100% open!)
  //     - Full poured cement concrete terminal/cargo aprons, parallel taxiways A/B/C/E/F/M/Z & 30° RETs
  //     - Pure airfield + minimal ATC tower (no custom 3D terminal buildings as requested)
  // =========================================================================
  _buildKsfoConcreteAirfield(sfoGroup) {
    // 1. Shoreline-Accurate SF Bay Reclaimed Peninsula Turf Polygon (y = +0.11m, strictly inside bay seawalls!)
    const sfoPeninsulaPerim = [
      [-2080, -560],
      [-1880, -780],
      [-1280, -960],
      [-450, -960],
      [-240, -1080],
      [-180, -1260],
      [360, -1260],
      [360, -340],
      [1840, -340],
      [1840, 210],
      [360, 210],
      [360, 1660],
      [-180, 1660],
      [-780, 1480],
      [-1360, 1120],
      [-1680, 560],
      [-2080, -240],
    ];
    this._addAirfieldTurfPolygon(sfoGroup, sfoPeninsulaPerim, 'KSFO_PeninsulaTurf');

    // 2. Full 4-Runway Poured Cement Concrete Aprons, Parallel Taxiways & High-Speed RETs (y = +0.19m)
    const net = this._createConcreteNetworkBuilder();

    // Central Terminal & International A-G Contact Apron (SW quadrant, X=-1260..-260, Z=+240..+1260)
    net.addPolygonSlab([
      [-1260, 240],
      [-260, 240],
      [-260, 1260],
      [-780, 1260],
      [-1260, 880],
    ]);
    // South-West Cargo & Remote Widebody Ramp
    net.addRectSlab(-520, 1370, 480, 260);
    // North-West United Maintenance Base & North Cargo Mega-Apron (north of 28R/10L)
    net.addRectSlab(-1040, -600, 1320, 420);
    net.addRectSlab(-1580, -520, 380, 280);

    // --- Parallel Taxiways along 28R/10L (Z=-198) & 28L/10R (Z=+30) ---
    // South dual parallel taxiways A (Z=+195) & B (Z=+285)
    net.addSegment(-1790, 195, 1675, 195, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-1560, 285, 1675, 285, 34, { centerLine: true, edgeLines: true, extend: 18 });
    // North parallel taxiway C (Z=-355)
    net.addSegment(-1940, -355, 1675, -355, 36, { centerLine: true, edgeLines: true, extend: 18 });
    // Transverse connectors across 28R/28L (Z=-355..+285)
    for (const xc of [-1935, -1785, -1340, -880, -440, 460, 860, 1280, 1670]) {
      const zMin = xc < -1800 ? -355 : -355;
      const zMax = xc < -1800 ? -198 : 285;
      net.addSegment(xc, zMin, xc, zMax, 32, { centerLine: true, extend: 16 });
    }
    // High-speed 30° RETs off 28R & 28L into Taxiways A & C
    for (const [xR, xT] of [[-1160, -860], [-680, -380], [640, 940], [1080, 1380]]) {
      net.addSegment(xR, 30, xT, 195, 30, { centerLine: true, extend: 16 });
      net.addSegment(xR, -198, xT, -355, 30, { centerLine: true, extend: 16 });
    }

    // --- Parallel Taxiways along 01L/19R (X=-45) & 01R/19L (X=+183) ---
    // West parallel taxiways F (X=-215) & E (X=-305)
    net.addSegment(-215, -915, -215, 1495, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-305, 195, -305, 1495, 34, { centerLine: true, edgeLines: true, extend: 18 });
    // East parallel taxiway M/Z (X=+315)
    net.addSegment(315, -1145, 315, 1495, 36, { centerLine: true, edgeLines: true, extend: 18 });
    // Transverse connectors across 01L/01R (X=-305..+315)
    for (const zc of [-1140, -910, -640, 560, 920, 1240, 1490]) {
      const xMin = zc < -920 ? 183 : zc < 195 ? -215 : -305;
      net.addSegment(xMin, zc, 315, zc, 32, { centerLine: true, extend: 16 });
    }
    // High-speed 30° RETs off 01L/01R into Taxiways F & M
    for (const [zR, zT] of [[720, 440], [1120, 840], [-520, -800]]) {
      net.addSegment(-45, zR, -215, zT, 30, { centerLine: true, extend: 16 });
      net.addSegment(183, zR, 315, zT, 30, { centerLine: true, extend: 16 });
    }

    net.commit(sfoGroup, 'KSFO');
  }

  _buildKsfoComplex(airport, runwaysLocal, elevM, projection) {
    // Anchor 37.6190°N, -122.3750°W, rot -28.0° -> local -Z = 01R/01L (028°), local +X = 10L/28R (118°)
    const hRad = 28.0 * DEG2RAD;
    const hubXZ = projection.latLonToXZ(37.6190, -122.3750);
    const hubGroup = new THREE.Group();
    hubGroup.name = 'KSFO_Airfield_Complex';
    hubGroup.position.set(hubXZ.x, elevM, hubXZ.z);
    hubGroup.rotation.y = -hRad;

    this._buildKsfoConcreteAirfield(hubGroup);

    // Minimal ATC Control Tower for panoramic Tower View camera (no custom 3D terminal buildings as requested)
    const tx = -680;
    const tz = 680;
    const { cabY, cabR } = this._buildAtcTower(hubGroup, tx, tz, 67, {
      shaftColor: 0xf1f5f9,
      cabTint: 0x38bdf8,
      isPrimary: true,
    });

    this.group.add(hubGroup);
    hubGroup.updateMatrixWorld(true);

    const towerWorld = new THREE.Vector3(tx + cabR + 4, cabY, tz);
    hubGroup.localToWorld(towerWorld);
    this.towerViewPos.copy(towerWorld);
  }

  // =========================================================================
  // 2.9 KLAX — 洛杉矶国际机场 (Los Angeles International Airport / LAX)
  //     - Calibrated 1:1 to Z=14 Esri satellite imagery (33.9425°N, -118.4080°W, rot -353.0°)
  //     - Local +X = 083° ENE along all 4 parallel runways (24R/06L, 24L/06R, 25R/07L, 25L/07R)
  //     - Full perimeter airfield turf (respecting Pershing Dr / Dockweiler Beach coast on the west!)
  //     - Full poured cement concrete central/MSC/cargo aprons, parallel taxiways A/B/C/D/E,
  //       dual N-S crossfield taxiways Q/R & AA, perimeter loops & 30° RETs
  //     - Pure airfield + minimal ATC tower (no custom 3D terminal buildings as requested)
  // =========================================================================
  _buildKlaxConcreteAirfield(laxGroup) {
    // 1. Full LAX Perimeter Airfield Turf Polygon (y = +0.11m, stays inside Pershing Dr / Imperial Hwy / Aviation Blvd)
    const klaxPerim = [
      [-2540, -1160],
      [1080, -1160],
      [1220, -480],
      [1820, -420],
      [2720, 420],
      [2720, 1060],
      [-1620, 1060],
      [-2120, 680],
      [-2540, -460],
    ];
    this._addAirfieldTurfPolygon(laxGroup, klaxPerim, 'KLAX_AirfieldTurf');

    // 2. Complete 4-Runway Poured Cement Concrete Aprons & Braided Taxiway Network (y = +0.19m)
    const net = this._createConcreteNetworkBuilder();

    // Central Terminal Horseshoe Contact Apron (T1-T8 + Tom Bradley International Terminal)
    net.addRectSlab(120, -70, 1780, 770);
    // Midfield Satellite Concourse (MSC West Gates) Widebody Apron (west of crossfield Q/R)
    net.addRectSlab(-1220, -80, 600, 720);
    // West Remote Widebody, Cargo & Maintenance Apron (west of crossfield AA)
    net.addRectSlab(-1920, -40, 580, 740);
    // East Century Cargo & Maintenance Aprons (between 25R & Aviation Blvd)
    net.addRectSlab(1660, 150, 1080, 420);
    // South Imperial Cargo Apron (south of Runway 25L/07R)
    net.addRectSlab(1120, 990, 1460, 110);

    // --- North Runway Complex: 24R/06L (Z=-992, X=-2036..+684) & 24L/06R (Z=-778, X=-2388..+927) ---
    // Parallel Taxiways E (Z=-585) & D (Z=-495) south of 24L/06R
    net.addSegment(-2388, -585, 1020, -585, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-2300, -495, 1020, -495, 34, { centerLine: true, edgeLines: true, extend: 18 });
    // Centerline Taxiway Z between 24R (-992) & 24L (-778)
    net.addSegment(-2036, -885, 684, -885, 32, { centerLine: true, edgeLines: true, extend: 16 });
    // North Transverse Connectors
    for (const xc of [-2385, -2035, -1620, -1180, -780, -340, 120, 540, 684, 925]) {
      const zTop = xc >= -2036 && xc <= 684 ? -992 : -778;
      net.addSegment(xc, zTop, xc, -495, 32, { centerLine: true, extend: 16 });
    }
    // North High-Speed 30° RETs off 24R & 24L
    for (const [xR, xT] of [[-1440, -1720], [-920, -1200], [-420, -700], [180, -100]]) {
      net.addSegment(xR, -778, xT, -585, 30, { centerLine: true, extend: 16 });
      net.addSegment(xR, -992, xT, -885, 28, { centerLine: true, extend: 16 });
    }

    // --- South Runway Complex: 25R/07L (Z=+607, X=-1386..+2550) & 25L/07R (Z=+851, X=-1135..+2250) ---
    // Parallel Taxiways B (Z=+415) & C (Z=+325) north of 25R/07L
    net.addSegment(-1580, 415, 2550, 415, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-1580, 325, 2320, 325, 34, { centerLine: true, edgeLines: true, extend: 18 });
    // Centerline Taxiway A (Z=+729) between 25R (+607) & 25L (+851)
    net.addSegment(-1135, 729, 2250, 729, 34, { centerLine: true, edgeLines: true, extend: 16 });
    // South Transverse Connectors
    for (const xc of [-1385, -1135, -780, -340, 140, 620, 1120, 1620, 2080, 2250, 2545]) {
      const zBot = xc >= -1135 && xc <= 2250 ? 851 : 607;
      net.addSegment(xc, 325, xc, zBot, 32, { centerLine: true, extend: 16 });
    }
    // South High-Speed 30° RETs off 25R & 25L
    for (const [xR, xT] of [[-520, -820], [-20, -320], [520, 220], [1080, 780], [1640, 1340]]) {
      net.addSegment(xR, 607, xT, 415, 30, { centerLine: true, extend: 16 });
      net.addSegment(xR, 851, xT, 729, 30, { centerLine: true, extend: 16 });
    }

    // --- Iconic LAX North-South Crossfield Taxiway Corridors (Q, R, AA, West & East Loops!) ---
    // Central Dual Crossfield Taxiways Q & R (between TBIT & Midfield Satellite Concourse)
    net.addSegment(-860, -585, -860, 415, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-780, -585, -780, 415, 36, { centerLine: true, edgeLines: true, extend: 18 });
    // West Crossfield Taxiway AA (west of MSC)
    net.addSegment(-1580, -585, -1580, 415, 36, { centerLine: true, edgeLines: true, extend: 18 });
    // Far-West Perimeter Connector Loop (from 06R threshold down to 07L)
    net.addPolyline(
      [
        [-2385, -585],
        [-2385, 180],
        [-2080, 415],
        [-1580, 415],
      ],
      34,
      { centerLine: true, edgeLines: true, extend: 18 },
    );
    // East Crossfield Loop (linking 24L east end down to 25R & Century Cargo!)
    net.addSegment(1020, -585, 1020, 415, 36, { centerLine: true, edgeLines: true, extend: 18 });

    net.commit(laxGroup, 'KLAX');
  }

  _buildKlaxComplex(airport, runwaysLocal, elevM, projection) {
    // Anchor 33.9425°N, -118.4080°W, rot -353.0° -> local +X = 083° ENE along all 4 parallel runways
    const hRad = 353.0 * DEG2RAD;
    const hubXZ = projection.latLonToXZ(33.9425, -118.4080);
    const hubGroup = new THREE.Group();
    hubGroup.name = 'KLAX_Airfield_Complex';
    hubGroup.position.set(hubXZ.x, elevM, hubXZ.z);
    hubGroup.rotation.y = -hRad;

    this._buildKlaxConcreteAirfield(hubGroup);

    // Minimal 84m LAX ATC Control Tower for panoramic Tower View camera (no custom 3D terminal buildings as requested)
    const tx = 140;
    const tz = -60;
    const { cabY, cabR } = this._buildAtcTower(hubGroup, tx, tz, 84, {
      shaftColor: 0xf1f5f9,
      cabTint: 0x38bdf8,
      isPrimary: true,
    });

    this.group.add(hubGroup);
    hubGroup.updateMatrixWorld(true);

    const towerWorld = new THREE.Vector3(tx + cabR + 4, cabY, tz);
    hubGroup.localToWorld(towerWorld);
    this.towerViewPos.copy(towerWorld);
  }

  // =========================================================================
  // 2.10 RJBB — 大阪关西国际机场 (Kansai International Airport / KIX)
  //      - Calibrated 1:1 to Z=14/Z=16 Esri satellite imagery (34.4347°N, 135.2442°E, true heading 51.094°)
  //      - TWO separate seawall-accurate Osaka Bay Artificial Island turf polygons (keeps 200m sea channel open!)
  //      - Complete poured cement concrete aprons, parallel taxiways, 30° RETs & over-water inter-island bridges
  //      - Exclusive Blender GLB: ./model/RJBB_KIX_hq.glb (Renzo Piano 1.7km Aerofoil T1 + Sky Gate Bridge R + Island 2)
  // =========================================================================
  _buildRjbbConcreteAirfield(kixGroup) {
    // 1. Island 1 Seawall-Accurate Turf Polygon (y = +0.11m, keeps Osaka Bay & inter-island channel 100% open!)
    const island1Perim = [
      [-325, -1420],
      [870, -1420],
      [870, 2460],
      [-325, 2460],
    ];
    this._addAirfieldTurfPolygon(kixGroup, island1Perim, 'RJBB_Island1Turf');

    // 2. Island 2 Seawall-Accurate Turf Polygon (Runway 06L/24R + Terminal 2 LCC + Solar Farm)
    const island2Perim = [
      [-1940, -1080],
      [-510, -1080],
      [-510, 1460],
      [-1180, 1460],
      [-1180, 3340],
      [-1940, 3340],
    ];
    this._addAirfieldTurfPolygon(kixGroup, island2Perim, 'RJBB_Island2Turf');

    // 3. Complete Dual-Island Poured Cement Concrete Aprons, Parallel Taxiways & Inter-Island Bridges (y = +0.19m)
    const net = this._createConcreteNetworkBuilder();

    // Island 1: 1.7 km Terminal 1 Airside Contact Apron + South Cargo & Hangar Aprons
    net.addRectSlab(165, 0, 240, 1840);       // T1 Main Hall, North & South Wing Widebody Apron
    net.addRectSlab(145, 1340, 310, 820);     // South International Cargo & JAL/ANA Hangar Apron
    net.addRectSlab(-140, 0, 240, 960);       // Aeroplaza, Station & Landside Plaza Concrete Base

    // Island 1 Runway A (06R/24L at X = +638, Three.js Z = -1232..+2275) Dual Parallel Concrete Taxiways
    net.addSegment(415, -1232, 415, 2275, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(325, -1232, 325, 2275, 34, { centerLine: true, edgeLines: true, extend: 18 });
    for (const zc of [-1230, -760, -180, 420, 1020, 1620, 2270]) {
      net.addSegment(325, zc, 638, zc, 32, { centerLine: true, extend: 16 });
    }
    for (const [zR, zT] of [[-460, -180], [180, 460], [820, 1100], [1480, 1760], [120, -160], [740, 460], [1380, 1100]]) {
      net.addSegment(638, zR, 415, zT, 30, { centerLine: true, extend: 16 });
    }

    // Island 2: Terminal 2 (LCC) Contact Apron (X = -1140..-740, Z = +120..+680)
    net.addRectSlab(-960, 380, 380, 720);

    // Island 2 Runway B (06L/24R at X = -1668, Three.js Z = -861..+3150) Dual Parallel Concrete Taxiways
    net.addSegment(-1435, -861, -1435, 3150, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-1345, -861, -1345, 3150, 34, { centerLine: true, edgeLines: true, extend: 18 });
    for (const zc of [-860, -240, 380, 1020, 1680, 2380, 3145]) {
      net.addSegment(-1668, zc, -1345, zc, 32, { centerLine: true, extend: 16 });
    }
    for (const [zR, zT] of [[-120, 160], [580, 860], [1280, 1560], [1980, 2260], [420, 140], [1120, 840], [1820, 1540]]) {
      net.addSegment(-1668, zR, -1435, zT, 30, { centerLine: true, extend: 16 });
    }

    // Iconic Dual Over-Water Inter-Island Taxiway Connecting Bridges (spanning Osaka Bay channel X = -510..-325!)
    net.addSegment(-1345, 1140, 325, 1140, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-1345, 1260, 325, 1260, 36, { centerLine: true, edgeLines: true, extend: 18 });

    net.commit(kixGroup, 'RJBB');
  }

  async _buildRjbbComplex(airport, runwaysLocal, elevM, projection) {
    // True 06R->24L heading = 51.094° -> local -Z (= Blender +Y) points 51.094° NE along both runways!
    const hRad = 51.094 * DEG2RAD;
    const hubXZ = projection.latLonToXZ(34.4347, 135.2442);
    const hubGroup = new THREE.Group();
    hubGroup.name = 'RJBB_KIX_Complex';
    hubGroup.position.set(hubXZ.x, elevM, hubXZ.z);
    hubGroup.rotation.y = -hRad;

    this._buildRjbbConcreteAirfield(hubGroup);

    // Load handcrafted Blender RJBB Kansai 1.7km Aerofoil T1 + Sky Gate Bridge R Draco GLB (strictly exclusive to RJBB!)
    let loadedHqKix = false;
    try {
      const gltf = await this.gltfLoader.loadAsync('./model/RJBB_KIX_hq.glb');
      const kixRoot = gltf.scene;
      kixRoot.name = 'RJBB_KIX_HQ_Model';
      kixRoot.position.y = 0.24;
      this._hookGlbTerminalMaterials(
        kixRoot,
        {
          KIX_CurtainGlass: { day: 0.12, night: 1.15, env: 1.15 },
          KIX_SkylightGlass: { day: 0.18, night: 1.05, env: 1.12 },
          KIX_WarmLight: { day: 0.65, night: 3.10, env: 0.20 },
          KIX_RedBeacon: { day: 2.20, night: 4.50, env: 0.10 },
        },
        new Set(['KIX_AerofoilRoof', 'KIX_WhiteCladding', 'KIX_SteelTruss', 'KIX_HangarRoof']),
      );
      hubGroup.add(kixRoot);
      loadedHqKix = true;
    } catch (err) {
      console.warn('[AirportBuilder] Failed to load RJBB_KIX_hq.glb, falling back to procedural terminal:', err);
    }

    if (!loadedHqKix) {
      const mat = new THREE.MeshStandardMaterial({ color: 0xd8e0e8, roughness: 0.35, metalness: 0.55 });
      const hall = new THREE.Mesh(new THREE.BoxGeometry(140, 28, 1700), mat);
      hall.position.set(15, 14, 0);
      hubGroup.add(hall);
    }

    this._populateParkedAircraft(hubGroup, getFlagshipHubGates('RJBB'), 'RJBB', { wideRatio: 0.42, maxAircraft: 36 });
    this.group.add(hubGroup);
    hubGroup.updateMatrixWorld(true);

    // Place Tower View Camera directly inside the panoramic 86m Kansai ATC Control Tower cab!
    const towerWorld = new THREE.Vector3(-255, 77.0, 490);
    hubGroup.localToWorld(towerWorld);
    this.towerViewPos.copy(towerWorld);
  }

  // =========================================================================
  // 2.11 ZGSZ — 深圳宝安国际机场 (Shenzhen Bao'an International Airport / SZX)
  //      - Calibrated 1:1 to Z=14/Z=16 Esri satellite imagery (22.62778°N, 113.81085°E, true heading 333.117°)
  //      - Shoreline-accurate Pearl River Estuary coastal airfield turf (keeps estuary water 100% open!)
  //      - Complete 3-runway poured cement concrete aprons, parallel taxiways & 30° RETs (15/33, 16L/34R, 16R/34L)
  //      - Exclusive Blender GLB: ./model/ZGSZ_SZX_hq.glb (Fuksas Honeycomb "大飞鱼" T3 + X-Satellite + 85m ATC)
  // =========================================================================
  _buildZgszConcreteAirfield(szxGroup) {
    // 1. Shoreline-Accurate Pearl River Estuary Coastal Airfield Turf Polygon (y = +0.11m, strictly inside seawall!)
    const szxPerim = [
      [880, 620],
      [880, -3240],
      [-580, -4180],
      [-1220, -4980],
      [-1760, -4980],
      [-1760, -1040],
      [-1180, -1040],
      [-1180, 360],
      [-320, 620],
    ];
    this._addAirfieldTurfPolygon(szxGroup, szxPerim, 'ZGSZ_CoastalAirfieldTurf');

    // 2. Complete 3-Runway Poured Cement Concrete Aprons & Braided Taxiway Network (y = +0.19m)
    const net = this._createConcreteNetworkBuilder();

    // T3 "大飞鱼" Massive Central Widebody Contact Apron (Three.js Z = -1120..+180)
    net.addRectSlab(-15, -470, 820, 1280);
    // Iconic X-Shaped Satellite Concourse Full 360° Apron (Three.js Z = -2460..-1580)
    net.addRectSlab(-15, -2028, 920, 860);
    // Mid-Field Remote Widebody & Maintenance Apron between T3 & X-Satellite
    net.addRectSlab(-15, -1340, 780, 480);
    // South-East Hangars & GTC Plaza Concrete Base
    net.addRectSlab(80, 360, 760, 420);

    // --- East Runway 15/33 (X = +611, Three.js Z = -2979..+434) Parallel Concrete Taxiways ---
    net.addSegment(425, -2980, 425, 440, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(335, -2980, 335, 440, 34, { centerLine: true, edgeLines: true, extend: 18 });
    for (const zc of [-2975, -2260, -1540, -820, -120, 430]) {
      net.addSegment(335, zc, 611, zc, 32, { centerLine: true, extend: 16 });
    }
    for (const [zR, zT] of [[-2440, -2140], [-1720, -1420], [-1000, -700], [-300, 0], [-1920, -2220], [-1200, -1500], [-480, -780]]) {
      net.addSegment(611, zR, 425, zT, 30, { centerLine: true, extend: 16 });
    }

    // --- Center-West Runway 16L/34R (X = -978, Three.js Z = -3967..+157) Dual Parallel Taxiways ---
    net.addSegment(-755, -3965, -755, 160, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-665, -3965, -665, 160, 34, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-1185, -3965, -1185, -1180, 34, { centerLine: true, edgeLines: true, extend: 18 });
    for (const zc of [-3965, -3220, -2480, -1740, -1000, -260, 155]) {
      net.addSegment(-978, zc, -665, zc, 32, { centerLine: true, extend: 16 });
    }
    for (const [zR, zT] of [[-3380, -3080], [-2640, -2340], [-1900, -1600], [-1160, -860], [-420, -120], [-2860, -3160], [-2120, -2420], [-1380, -1680]]) {
      net.addSegment(-978, zR, -755, zT, 30, { centerLine: true, extend: 16 });
    }

    // --- West Coastal 3rd Runway 16R/34L (X = -1528, Three.js Z = -4818..-1208) Parallel Taxiway ---
    net.addSegment(-1310, -4815, -1310, -1210, 36, { centerLine: true, edgeLines: true, extend: 18 });
    for (const zc of [-4815, -4080, -3340, -2600, -1860, -1210]) {
      net.addSegment(-1528, zc, -1310, zc, 32, { centerLine: true, extend: 16 });
    }
    for (const zc of [-3965, -2980, -2028, -1210]) {
      net.addSegment(-1310, zc, -1185, zc, 32, { centerLine: true, extend: 16 });
    }

    // --- Dual East-West Cross-Field Taxiways linking 16R/34L <-> 16L/34R <-> Satellite/T3 <-> 15/33 ---
    for (const zcf of [-2880, -2620, -1480, -1360, 140]) {
      net.addSegment(-755, zcf, 425, zcf, 36, { centerLine: true, edgeLines: true, extend: 18 });
    }

    net.commit(szxGroup, 'ZGSZ');
  }

  async _buildZgszComplex(airport, runwaysLocal, elevM, projection) {
    // True 34R->16L heading = 333.117° -> local -Z (= Blender +Y) points 333.117° NNW along T3 Manta -> X-Satellite!
    const hRad = 333.117 * DEG2RAD;
    const hubXZ = projection.latLonToXZ(22.62778, 113.81085);
    const hubGroup = new THREE.Group();
    hubGroup.name = 'ZGSZ_SZX_Complex';
    hubGroup.position.set(hubXZ.x, elevM, hubXZ.z);
    hubGroup.rotation.y = -hRad;

    this._buildZgszConcreteAirfield(hubGroup);

    // Load handcrafted Blender ZGSZ Shenzhen Fuksas Honeycomb "大飞鱼" T3 + X-Satellite Draco GLB (strictly exclusive to ZGSZ!)
    let loadedHqSzx = false;
    try {
      const gltf = await this.gltfLoader.loadAsync('./model/ZGSZ_SZX_hq.glb');
      const szxRoot = gltf.scene;
      szxRoot.name = 'ZGSZ_SZX_HQ_Model';
      szxRoot.position.y = 0.24;
      this._hookGlbTerminalMaterials(
        szxRoot,
        {
          SZX_HoneycombRoof: { day: 0.08, night: 0.62, env: 1.05 },
          SZX_CurtainGlass: { day: 0.14, night: 1.18, env: 1.18 },
          SZX_SkylightGlass: { day: 0.22, night: 1.12, env: 1.15 },
          SZX_WarmLight: { day: 0.68, night: 3.20, env: 0.20 },
          SZX_RedBeacon: { day: 2.20, night: 4.50, env: 0.10 },
        },
        new Set(['SZX_SatelliteRoof', 'SZX_WhiteCladding', 'SZX_HangarRoof']),
      );
      hubGroup.add(szxRoot);
      loadedHqSzx = true;
    } catch (err) {
      console.warn('[AirportBuilder] Failed to load ZGSZ_SZX_hq.glb, falling back to procedural terminal:', err);
    }

    if (!loadedHqSzx) {
      const mat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35, metalness: 0.4 });
      const body = new THREE.Mesh(new THREE.BoxGeometry(120, 26, 1060), mat);
      body.position.set(0, 13, -410);
      hubGroup.add(body);
    }

    this._populateParkedAircraft(hubGroup, getFlagshipHubGates('ZGSZ'), 'ZGSZ', { wideRatio: 0.34, maxAircraft: 56 });
    this.group.add(hubGroup);
    hubGroup.updateMatrixWorld(true);

    // Place Tower View Camera directly inside the panoramic 85m Shenzhen ATC Control Tower cab!
    const towerWorld = new THREE.Vector3(-185, 76.0, -1065);
    hubGroup.localToWorld(towerWorld);
    this.towerViewPos.copy(towerWorld);
  }

  // =========================================================================
  // 2.12 LFPG — 巴黎戴高乐国际机场 (Paris Charles de Gaulle International Airport / CDG)
  //      - Calibrated 1:1 to Z=14/Z=15/Z=16 Esri satellite imagery (Anchor TGV/T2 49.0046°N, 2.5712°E, rot -355.3°)
  //      - Full 4-runway staggered parallelogram airfield turf (NO raw satellite imagery inside CDG!)
  //      - Complete poured cement concrete aprons for T1 Octopus ring, T3, T2A-2G, Hall L/M, SW Hangars,
  //        plus 4-runway parallel taxiways, dual N-S crossfield bridges & 30° RETs
  //      - Exclusive Blender GLB: ./model/LFPG_CDG_hq.glb (Paul Andreu T1 Octopus + T3 + T2A-2G + TGV/Sheraton + Hall L/M + 4 ATC Towers)
  // =========================================================================
  _buildLfpgConcreteAirfield(cdgGroup) {
    // 1. Full CDG 4-Runway Staggered Airfield Grass Turf Polygon (y = +0.11m, zero satellite mosaic inside CDG!)
    const cdgPerim = [
      [-4280, -2340],
      [-3360, -2720],
      [-280, -2720],
      [340, -2280],
      [580, -1240],
      [2520, -960],
      [2980, 620],
      [2980, 1140],
      [2420, 1480],
      [-740, 1480],
      [-1640, 1100],
      [-2320, 680],
      [-2720, -720],
      [-4280, -1840],
    ];
    this._addAirfieldTurfPolygon(cdgGroup, cdgPerim, 'LFPG_AirfieldTurf');

    // 2. Complete 4-Runway Poured Cement Concrete Aprons & Braided Taxiway Network (y = +0.19m)
    const net = this._createConcreteNetworkBuilder();

    // T1 Circular Octopus Apron Ring (18-gon slab, R=395m centered at Three.js (-2046, -1228)!)
    const t1Pts = [];
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      t1Pts.push([-2046 + Math.cos(a) * 395, -1228 + Math.sin(a) * 395]);
    }
    net.addPolygonSlab(t1Pts);

    // T3 & Roissypôle North Apron
    net.addRectSlab(-780, -840, 560, 460);
    // Colossal Terminal 2 Mega-Complex Contact Apron (T2A, T2B, T2C, T2D, TGV, T2E Hall K, T2F, Hall L, Hall M!)
    net.addRectSlab(380, 0, 2760, 920);
    // Terminal 2G East Regional Apron
    net.addRectSlab(2240, 40, 480, 440);
    // Air France Industries SW Maintenance Hangars & Cargo Mega-Apron
    net.addRectSlab(-1680, 320, 780, 560);

    // --- South Runway Pair: 08L/26R (Z = +876, X = -1425..+2784) & 08R/26L (Z = +1262, X = -510..+2185) ---
    net.addSegment(-1580, 645, 2785, 645, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-1580, 555, 2785, 555, 34, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-510, 1068, 2185, 1068, 34, { centerLine: true, edgeLines: true, extend: 18 });
    for (const xc of [-1420, -960, -505, 60, 640, 1220, 1800, 2180, 2780]) {
      const zBot = xc >= -510 && xc <= 2185 ? 1262 : 876;
      net.addSegment(xc, 555, xc, zBot, 32, { centerLine: true, extend: 16 });
    }
    for (const [xR, xT] of [[-780, -480], [-180, 120], [420, 720], [1020, 1320], [1620, 1920], [220, -80], [820, 520], [1420, 1120]]) {
      net.addSegment(xR, 876, xT, 645, 30, { centerLine: true, extend: 16 });
    }

    // --- North Runway Pair: 09R/27L (Z = -2120, X = -4086..+108) & 09L/27R (Z = -2504, X = -3187..-491) ---
    net.addSegment(-4086, -1870, 260, -1870, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-3900, -1780, 260, -1780, 34, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-3187, -2312, -491, -2312, 34, { centerLine: true, edgeLines: true, extend: 18 });
    for (const xc of [-4080, -3580, -3185, -2520, -1840, -1180, -495, 105]) {
      const zTop = xc >= -3187 && xc <= -491 ? -2504 : -2120;
      net.addSegment(xc, zTop, xc, -1780, 32, { centerLine: true, extend: 16 });
    }
    for (const [xR, xT] of [[-3340, -3040], [-2680, -2380], [-2020, -1720], [-1360, -1060], [-700, -400]]) {
      net.addSegment(xR, -2120, xT, -1870, 30, { centerLine: true, extend: 16 });
    }

    // --- Iconic CDG North-South Dual Cross-Field Taxiway Corridors (linking North 09/27 <-> T1/T2 <-> South 08/26!) ---
    // West Crossfield Dual Bridges (between T1 Octopus & T2A/2B, X = -1480 & -1380)
    net.addSegment(-1480, -1870, -1480, 645, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-1380, -1870, -1380, 645, 36, { centerLine: true, edgeLines: true, extend: 18 });
    // Central-East Crossfield Dual Bridges (east of T3 & north of T2F, X = +180 & +260)
    net.addSegment(180, -1870, 180, -460, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(260, -1870, 260, -460, 36, { centerLine: true, edgeLines: true, extend: 18 });
    // East Crossfield Loop around Hall M & T2G (X = +1840 & +1940)
    net.addSegment(1840, -560, 1840, 645, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(1940, -560, 1940, 645, 34, { centerLine: true, edgeLines: true, extend: 18 });
    // North T2 Spine Perimeter Taxiway (Z = -560, linking West Crossfield -> T2B/2D/2F -> Hall L/M -> T2G)
    net.addSegment(-1480, -560, 2460, -560, 36, { centerLine: true, edgeLines: true, extend: 18 });

    net.commit(cdgGroup, 'LFPG');
  }

  async _buildLfpgComplex(airport, runwaysLocal, elevM, projection) {
    // True runway heading = 85.3° -> rot -355.3° so local +X = 85.3° ENE along all 4 runways, -Z (= Blender +Y) = 355.3° NNW!
    const hRad = 355.3 * DEG2RAD;
    const hubXZ = projection.latLonToXZ(49.0046, 2.5712);
    const hubGroup = new THREE.Group();
    hubGroup.name = 'LFPG_CDG_Complex';
    hubGroup.position.set(hubXZ.x, elevM, hubXZ.z);
    hubGroup.rotation.y = -hRad;

    this._buildLfpgConcreteAirfield(hubGroup);

    // Load handcrafted Blender LFPG Paris CDG Draco GLB (strictly exclusive to LFPG!)
    let loadedHqCdg = false;
    try {
      const gltf = await this.gltfLoader.loadAsync('./model/LFPG_CDG_hq.glb');
      const cdgRoot = gltf.scene;
      cdgRoot.name = 'LFPG_CDG_HQ_Model';
      cdgRoot.position.y = 0.24;
      this._hookGlbTerminalMaterials(
        cdgRoot,
        {
          CDG_CurtainGlass: { day: 0.14, night: 1.18, env: 1.15 },
          CDG_AcrylicTube: { day: 0.35, night: 1.65, env: 1.05 },
          CDG_WarmLight: { day: 0.68, night: 3.20, env: 0.20 },
          CDG_RedBeacon: { day: 2.20, night: 4.50, env: 0.10 },
        },
        new Set(['CDG_T2CurvedRoof', 'CDG_WhiteCladding', 'CDG_SteelFrame', 'CDG_HangarRoof']),
      );
      hubGroup.add(cdgRoot);
      loadedHqCdg = true;
    } catch (err) {
      console.warn('[AirportBuilder] Failed to load LFPG_CDG_hq.glb, falling back to procedural terminal:', err);
    }

    if (!loadedHqCdg) {
      const mat = new THREE.MeshStandardMaterial({ color: 0xc8c4bc, roughness: 0.65 });
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(96, 96, 36, 24), mat);
      cyl.position.set(-2046, 18, -1228);
      hubGroup.add(cyl);
    }

    this._populateParkedAircraft(hubGroup, getFlagshipHubGates('LFPG'), 'LFPG', { wideRatio: 0.46, maxAircraft: 58 });
    this.group.add(hubGroup);
    hubGroup.updateMatrixWorld(true);

    // Place Tower View Camera directly inside the panoramic 78m Central T2 Control Tower (Tour Centrale)!
    const towerWorld = new THREE.Vector3(78, 70.0, 15);
    hubGroup.localToWorld(towerWorld);
    this.towerViewPos.copy(towerWorld);
  }

  // =========================================================================
  // 2.13 ZPPP — 昆明长水国际机场 (Kunming Changshui International Airport / KMG)
  //      - Full manicured Yunnan plateau airfield grass turf base (NO satellite imagery inside fence!)
  //      - Full 2-runway (03/21 West 4,000m, 04/22 East 4,500m) poured-concrete aprons, dual parallel taxiways,
  //        high-speed RETs, midfield crossfield corridors & S1 Satellite remote aprons
  //      - Exclusive Blender GLB: ./model/ZPPP_KMG_hq.glb ("七彩云南" T1 + 7 Arch Ribbons + 4 Piers + 1,030m S1 + 99.5m ATC Tower)
  // =========================================================================
  _buildZpppConcreteAirfield(kmgGroup) {
    // Anchor: (25.099294°N, 102.926850°E) on exact T1/ATC/S1 symmetry axis, rot -38.232° -> local -Z (= Blender +Y) = 038.232° NE
    // West Runway 03/21: X = -982, Z = +355..-3647; East Runway 04/22: X = +970, Z = +597..-3909
    const airfieldPerim = [
      [-1165, 520],
      [-555, 520],
      [-555, 880],
      [505, 880],
      [585, 770],
      [1160, 770],
      [1160, -4100],
      [-1165, -3840],
    ];
    this._addAirfieldTurfPolygon(kmgGroup, airfieldPerim, 'ZPPP_AirfieldTurfBase');

    const net = this._createTaxiwayNetwork();

    // --- Massive Poured Concrete Apron Slabs (Symmetric T1 4-Pier Apron, S1 North/South Aprons, North Cargo, Landside Plaza) ---
    net.addApronRect(-705, -1010, 680, 115, { stands: 18, standFacing: 'N' });
    net.addApronRect(-705, -2220, 680, -1540, { stands: 18, standFacing: 'S' });
    net.addApronRect(-695, -2860, 665, -2220, { stands: 14, standFacing: 'N' });
    net.addApronRect(-705, -1540, -135, -1010, { stands: 8, standFacing: 'E' });
    net.addApronRect(145, -1540, 680, -1010, { stands: 8, standFacing: 'W' });
    net.addApronRect(-580, 85, 450, 760);

    // --- West Dual Parallel Taxiways (serving West Runway 03/21 at X = -982, Z = +355..-3647) ---
    net.addSegment(-788, 355, -788, -3645, 36, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(-694, 355, -694, -3645, 34, { centerLine: true, edgeLines: true, extend: 18 });
    for (const zc of [345, -45, -620, -1245, -1980, -2820, -3560, -3640]) {
      net.addSegment(-982, zc, -694, zc, 32, { centerLine: true, extend: 16 });
    }
    for (const [zR, zT] of [[-960, -1190], [-1520, -1750], [-2380, -2150], [-3060, -2830]]) {
      net.addSegment(-982, zR, -788, zT, 30, { centerLine: true, extend: 16 });
    }

    // --- East Dual Parallel Taxiways (serving East Runway 04/22 at X = +970, Z = +597..-3909) ---
    net.addSegment(772, 595, 772, -3905, 38, { centerLine: true, edgeLines: true, extend: 18 });
    net.addSegment(672, 595, 672, -3905, 36, { centerLine: true, edgeLines: true, extend: 18 });
    for (const zc of [585, 160, -420, -1035, -1680, -2380, -3140, -3820, -3900]) {
      net.addSegment(672, zc, 970, zc, 34, { centerLine: true, extend: 16 });
    }
    for (const [zR, zT] of [[-780, -1010], [-1360, -1590], [-2650, -2420], [-3440, -3210]]) {
      net.addSegment(970, zR, 772, zT, 32, { centerLine: true, extend: 16 });
    }

    // --- Dual East-West Midfield Crossfield Taxiways (between T1, ATC Tower, S1 Satellite & North End!) ---
    for (const zcf of [-1035, -1245, -1345, -1520, -2205, -2820, -3560]) {
      net.addSegment(-788, zcf, 772, zcf, 34, { centerLine: true, edgeLines: true, extend: 18 });
    }

    net.commit(kmgGroup, 'ZPPP');
  }

  async _buildZpppComplex(airport, runwaysLocal, elevM, projection) {
    // True runway heading = 38.232° NE -> rot -38.232° so local -Z (= Blender +Y) = 38.232° NE along Runways 03/21 & 04/22!
    const hRad = 38.232 * DEG2RAD;
    const hubXZ = projection.latLonToXZ(25.099294, 102.926850);
    const hubGroup = new THREE.Group();
    hubGroup.name = 'ZPPP_KMG_Complex';
    hubGroup.position.set(hubXZ.x, elevM, hubXZ.z);
    hubGroup.rotation.y = -hRad;

    this._buildZpppConcreteAirfield(hubGroup);

    // Load handcrafted Blender ZPPP Kunming Changshui Draco GLB (strictly exclusive to ZPPP!)
    let loadedHqKmg = false;
    try {
      const gltf = await this.gltfLoader.loadAsync('./model/ZPPP_KMG_hq.glb');
      const kmgRoot = gltf.scene;
      kmgRoot.name = 'ZPPP_KMG_HQ_Model';
      kmgRoot.position.y = 0.24;
      this._hookGlbTerminalMaterials(
        kmgRoot,
        {
          ZPPP_CurtainGlass: { day: 0.14, night: 1.18, env: 1.15 },
          ZPPP_SkylightGlass: { day: 0.22, night: 1.45, env: 1.10 },
          ZPPP_RibbonGold: { day: 0.08, night: 0.42, env: 1.25 },
          ZPPP_WarmLight: { day: 0.72, night: 3.40, env: 0.20 },
          ZPPP_RedBeacon: { day: 2.20, night: 4.50, env: 0.10 },
        },
        new Set(['ZPPP_GoldenRoof', 'ZPPP_RibbonGold', 'ZPPP_WhiteCladding', 'ZPPP_DarkBronze']),
      );
      hubGroup.add(kmgRoot);
      loadedHqKmg = true;
    } catch (err) {
      console.warn('[AirportBuilder] Failed to load ZPPP_KMG_hq.glb, falling back to procedural terminal:', err);
    }

    if (!loadedHqKmg) {
      const mat = new THREE.MeshStandardMaterial({ color: 0xd6b476, roughness: 0.45, metalness: 0.4 });
      const hall = new THREE.Mesh(new THREE.BoxGeometry(380, 34, 240), mat);
      hall.position.set(0, 17, 0);
      hubGroup.add(hall);
    }

    this._populateParkedAircraft(hubGroup, getFlagshipHubGates('ZPPP'), 'ZPPP', { wideRatio: 0.32, maxAircraft: 56 });
    this.group.add(hubGroup);
    hubGroup.updateMatrixWorld(true);

    // Place Tower View Camera directly inside the panoramic 99.5m Kunming Changshui Main ATC Tower cab!
    const towerWorld = new THREE.Vector3(12, 89.5, -1125);
    hubGroup.localToWorld(towerWorld);
    this.towerViewPos.copy(towerWorld);
  }

  // =========================================================================
  // 2.5 All Other Large Airports (ZUUU, ZWWW, ZBTJ, ZBSJ, ZBYN, ZSJN, ZSQD, ZSYT, ZULS, etc.)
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
    const largeGates = this._addJetBridges(airGroup, 10, termX - sgn * (termWid * 0.5), -termLen * 0.43, termLen * 0.43, -sgn, bridgeMat);

    // Secondary T1 annex concourse + jet bridges
    const annexZ = 395;
    const annex = new THREE.Mesh(new THREE.BoxGeometry(62, 19, 210), glassMat);
    annex.position.set(termX + sgn * 4, 9.5, annexZ);
    annex.castShadow = true;
    airGroup.add(annex);
    const annexRoof = new THREE.Mesh(new THREE.BoxGeometry(76, 2.8, 224), roofMat);
    annexRoof.position.set(termX + sgn * 2, 20.4, annexZ);
    airGroup.add(annexRoof);
    largeGates.push(...this._addJetBridges(airGroup, 4, termX + sgn * 4 - sgn * 31, annexZ - 82, annexZ + 82, -sgn, bridgeMat));
    this._populateParkedAircraft(airGroup, largeGates, airport.icao, { occupancy: 0.65, wideRatio: 0.28, maxAircraft: 12 });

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
    const regGates = this._addJetBridges(facGroup, gateCount, 62 - termWid * 0.5, -termLen * 0.42, termLen * 0.42, -1, bridgeMat);

    // Secondary T1 annex for large regional hubs (like Shijiazhuang Zhengding T1 + T2)
    if (isLarge) {
      const annex = new THREE.Mesh(new THREE.BoxGeometry(58, 18, 190), glassMat);
      annex.position.set(64, 9, 365);
      annex.castShadow = true;
      facGroup.add(annex);
      const annexRoof = new THREE.Mesh(new THREE.BoxGeometry(72, 2.8, 206), roofMat);
      annexRoof.position.set(62, 19.4, 365);
      facGroup.add(annexRoof);
      regGates.push(...this._addJetBridges(facGroup, 3, 35, 290, 440, -1, bridgeMat));
    }
    this._populateParkedAircraft(facGroup, regGates, airport.icao, {
      occupancy: 0.62,
      wideRatio: isLarge ? 0.18 : 0.0,
      maxAircraft: isLarge ? 10 : 4,
    });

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
