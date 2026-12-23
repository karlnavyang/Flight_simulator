import * as THREE from 'three';
import { createRunwayCanvasTexture, createRunwayPbrCanvases } from '../../environment/runwayTextureGenerator.js';
import { DEG2RAD } from './geo.js';
import { applyAerialPerspective, chainOnBeforeCompile } from '../rendering/AerialPerspective.js';
import { buildNearRunwayProps, updateNearRunwayProps } from './AirportPropsBuilder.js';

/**
 * Returns local-XZ rectangular exclusion / terrain-flattening zones for the active
 * airport's real-world terminal & apron complex so terrain stays flat under terminals
 * and auto-generated city buildings/roads never overlap airport facilities.
 */
export function getAirportFacilityZones(airport, runwaysLocal, projection) {
  const zones = [];
  if (!airport || !runwaysLocal?.length) return zones;

  if (airport.archStyle === 'zbaa_hub' && projection) {
    // T3 corridor (between 18L/36R and 01/19)
    const t3 = projection.latLonToXZ(40.067, 116.6075);
    const hRad = 353 * DEG2RAD;
    zones.push({
      cx: t3.x,
      cz: t3.z,
      halfL: 1900,
      halfW: 520,
      dirX: Math.sin(hRad),
      dirZ: -Math.cos(hRad),
      rightX: Math.cos(hRad),
      rightZ: Math.sin(hRad),
    });
    // T1/T2 corridor (between 18R/36L and 18L/36R)
    const t2 = projection.latLonToXZ(40.080, 116.5855);
    zones.push({
      cx: t2.x,
      cz: t2.z,
      halfL: 1450,
      halfW: 620,
      dirX: Math.sin(hRad),
      dirZ: -Math.cos(hRad),
      rightX: Math.cos(hRad),
      rightZ: Math.sin(hRad),
    });
    return zones;
  }

  if (airport.archStyle === 'zbad_hub' && projection) {
    // ZBAD Starfish terminal & central apron core
    const hub = projection.latLonToXZ(39.5092, 116.4105);
    zones.push({
      cx: hub.x,
      cz: hub.z,
      halfL: 1150,
      halfW: 1150,
      dirX: 0,
      dirZ: -1,
      rightX: 1,
      rightZ: 0,
    });
    return zones;
  }

  // Regional / VIP / GA airports: exclude real terminalSide of primary runway
  const r = runwaysLocal[0];
  const side = airport.terminalSide ?? 1;
  const isGa = airport.archStyle === 'ga_airfield';
  const offset = r.widthM * 0.5 + (isGa ? 120 : 280);
  const hRad = r.headingDeg * DEG2RAD;
  const dirX = Math.sin(hRad);
  const dirZ = -Math.cos(hRad);
  const rightX = Math.cos(hRad);
  const rightZ = Math.sin(hRad);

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

  // 5. Concrete Apron with slab joints & painted yellow stand lead-in markings
  const concreteApron = makeTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#b4b9bf';
    ctx.fillRect(0, 0, w, h);
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const s = ((r * 37 + c * 17) % 9) - 4;
        const v = 178 + s * 2;
        ctx.fillStyle = `rgb(${v}, ${v + 1}, ${v + 2})`;
        ctx.fillRect(c * 32, r * 32, 32, 32);
      }
    }
    ctx.strokeStyle = 'rgba(71, 85, 105, 0.28)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 256; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 256);
      ctx.moveTo(0, i);
      ctx.lineTo(256, i);
      ctx.stroke();
    }
    // Yellow aircraft stand lead-in line & red clearance box edge
    ctx.fillStyle = '#eab308';
    ctx.fillRect(126, 20, 4, 216);
    ctx.fillRect(108, 64, 40, 4);
    ctx.strokeStyle = 'rgba(220, 38, 38, 0.55)';
    ctx.lineWidth = 2;
    ctx.strokeRect(24, 18, 208, 220);
  });

  // 6. Taxiway surface with yellow ICAO centerline + edge stripes
  const taxiway = makeTex(128, 256, (ctx, w, h) => {
    ctx.fillStyle = '#6c727a';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(40, 46, 54, 0.25)';
    ctx.lineWidth = 1;
    for (let y = 0; y < h; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    // Double yellow edge lines
    ctx.fillStyle = '#eab308';
    ctx.fillRect(10, 0, 3, h);
    ctx.fillRect(w - 13, 0, 3, h);
    // Bold yellow centerline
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
    // Upper blue aviation accent stripe
    ctx.fillStyle = '#1e40af';
    ctx.fillRect(0, 8, w, 14);
    // Recessed sliding hangar doors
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

  return {
    glassCurtain,
    zbaaDragonRoof,
    zbadPhoenixRoof,
    modernRoof,
    concreteApron,
    taxiway,
    hangarWall,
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

    // Shared grazing-angle runway sun-sheen uniforms (creates shimmering low-sun reflection ribbon down the tarmac)
    this._runwaySheenUniforms = {
      uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.5).normalize() },
      uSunColor: { value: new THREE.Color('#fff5e0') },
      uSheenStrength: { value: 0.48 },
      uWetFactor: { value: 0.0 },
    };
  }

  setAerialUniforms(uniforms) {
    this._aerialUniforms = uniforms;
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
    while (this.group.children.length > 0) {
      const child = this.group.children[0];
      this.group.remove(child);
      child.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => {
            if (m.map && !sharedTexSet.has(m.map)) m.map.dispose();
            if (m.normalMap && !sharedTexSet.has(m.normalMap)) m.normalMap.dispose();
            if (m.roughnessMap && !sharedTexSet.has(m.roughnessMap)) m.roughnessMap.dispose();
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

    // 1. Build every runway with accurate concrete/asphalt surface, upright ICAO markings & near-runway 3D props
    for (let i = 0; i < runwaysLocal.length; i++) {
      const rwy = runwaysLocal[i];
      const buildTaxiway = i === 0 && airport.archStyle !== 'zbaa_hub' && airport.archStyle !== 'zbad_hub';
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

    // 2. Build real-world-aligned terminal architecture, aprons, taxiways & ATC tower
    if (airport.archStyle === 'zbaa_hub' && projection) {
      this._buildZbaaComplex(runwaysLocal, elevM, projection);
    } else if (airport.archStyle === 'zbad_hub' && projection) {
      this._buildZbadComplex(runwaysLocal, elevM, projection);
    } else if (airport.archStyle === 'ga_airfield') {
      this._buildGaAirfield(airport, primaryRwy, elevM, terminalSide);
    } else {
      this._buildRegionalComplex(airport, primaryRwy, elevM, terminalSide);
    }

    // Apply current sky PMREM, wet/snow weather state & aerial perspective to newly built meshes
    if (this._aerialUniforms) {
      this.group.traverse((obj) => {
        if (!obj.isMesh || !obj.material) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m.isMeshStandardMaterial || m.isMeshPhysicalMaterial || m.isMeshLambertMaterial) {
            applyAerialPerspective(m, this._aerialUniforms);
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
    }
    if (this._envMap) this.setEnvironmentMap(this._envMap);
    this.setWeather(this._weather);
  }

  clearDestination() {
    const sharedTexSet = new Set(this.textures ? Object.values(this.textures) : []);
    while (this.destGroup.children.length > 0) {
      const child = this.destGroup.children[0];
      this.destGroup.remove(child);
      child.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => {
            if (m.map && !sharedTexSet.has(m.map)) m.map.dispose();
            m.dispose();
          });
        }
      });
    }
  }

  /** Builds 3D paved runways & edge lights for the Transfer destination airport. */
  async buildDestinationAirport(destAirport, destRunwaysLocal, destElevM) {
    await this.loadBaseTextures();
    this.clearDestination();
    if (!destAirport || !destRunwaysLocal?.length) return;

    const rwyY = destElevM + 0.45;
    for (const rwy of destRunwaysLocal) {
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

      // High-visibility threshold & edge markers so destination runway stands out from miles away
      const lightGroup = new THREE.Group();
      lightGroup.position.set(rwy.centerX, rwyY + 0.5, rwy.centerZ);
      lightGroup.rotation.y = -rwy.headingDeg * DEG2RAD;
      const halfL = rwy.lengthM / 2;
      const halfW = rwy.widthM / 2 + 2.5;
      const bulbGeo = new THREE.SphereGeometry(1.1, 6, 6);
      const greenMat = new THREE.MeshBasicMaterial({ color: 0x4ade80 });
      const amberMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
      const count = 8;
      const gInst = new THREE.InstancedMesh(bulbGeo, greenMat, count);
      const aInst = new THREE.InstancedMesh(bulbGeo, amberMat, 16);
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
    const mat = new THREE.MeshStandardMaterial({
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

  /** Helper: creates a concrete apron slab with tiled stand markings. */
  _addConcreteApron(parent, x, z, w, l, y = 0.22) {
    const tex = this.textures.concreteApron.clone();
    tex.needsUpdate = true;
    tex.repeat.set(Math.max(1, Math.round(w / 90)), Math.max(1, Math.round(l / 90)));
    const geo = new THREE.PlaneGeometry(w, l);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.9,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.receiveShadow = true;
    parent.add(mesh);
  }

  // =========================================================================
  // 1. ZBAA — 北京首都国际机场 (T3C + T3D + T3E 龙形航站楼 + T1/T2 + 98.3m 东塔台)
  //    Aligned directly to real satellite coordinates between runways 18R / 18L / 01
  // =========================================================================
  _buildZbaaComplex(runwaysLocal, elevM, projection) {
    const hRad = 353 * DEG2RAD; // Aligned with ZBAA's 353°/173° parallel runways

    // --- A. Terminal 3 Complex (between 18L/36R and 01/19) ---
    const t3Mid = projection.latLonToXZ(40.0665, 116.6072);
    const t3Group = new THREE.Group();
    t3Group.position.set(t3Mid.x, elevM, t3Mid.z);
    t3Group.rotation.y = -hRad;

    // Vast concrete apron spanning T3C -> T3D -> T3E between 18L and 01
    this._addConcreteApron(t3Group, 0, 0, 760, 3150, 0.22);

    const dragonRoofTex = this.textures.zbaaDragonRoof.clone();
    dragonRoofTex.needsUpdate = true;
    dragonRoofTex.repeat.set(1, 3);
    const dragonRoofMat = new THREE.MeshStandardMaterial({
      map: dragonRoofTex,
      roughness: 0.38,
      metalness: 0.35,
    });
    const wallGlassMat = this._makeGlassMat(0x88b8de, 14, 1);
    const frameMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.4, metalness: 0.3 });
    const bridgeMat = new THREE.MeshStandardMaterial({ color: 0xdbe3ec, roughness: 0.45, metalness: 0.35 });

    // Helper for a ZBAA dragon concourse wing (glass hull + vaulted golden-crimson overhanging roof)
    const addDragonHall = (x, z, w, l, h, rotY = 0) => {
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), wallGlassMat);
      body.position.y = h * 0.5;
      body.castShadow = true;
      body.receiveShadow = true;
      g.add(body);

      // Sweeping overhanging cantilevered dragon roof
      const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 26, 4.2, l + 28), dragonRoofMat);
      roof.position.y = h + 2.0;
      roof.castShadow = true;
      g.add(roof);

      // Subtle raised central ridge
      const ridge = new THREE.Mesh(new THREE.BoxGeometry(w * 0.52, 3.6, l + 16), dragonRoofMat);
      ridge.position.y = h + 5.2;
      g.add(ridge);

      t3Group.add(g);
    };

    // T3C (South domestic main hall + iconic flared V-wings + GTC oval dome)
    addDragonHall(0, 1180, 120, 480, 29);
    addDragonHall(-125, 1340, 82, 270, 25, 0.52);
    addDragonHall(125, 1340, 82, 270, 25, -0.52);
    // GTC elliptical glazed transportation center south of T3C
    const gtc = new THREE.Mesh(new THREE.CylinderGeometry(115, 122, 16, 24), wallGlassMat);
    gtc.scale.set(1.2, 1, 0.65);
    gtc.position.set(0, 8, 1520);
    t3Group.add(gtc);
    const gtcRoof = new THREE.Mesh(new THREE.CylinderGeometry(118, 124, 3.2, 24), dragonRoofMat);
    gtcRoof.scale.set(1.2, 1, 0.65);
    gtcRoof.position.set(0, 17.5, 1520);
    t3Group.add(gtcRoof);
    this._addJetBridges(t3Group, 7, -60, 960, 1320, -1, bridgeMat);
    this._addJetBridges(t3Group, 7, 60, 960, 1320, 1, bridgeMat);

    // T3D (Central satellite concourse)
    addDragonHall(0, 180, 92, 540, 24);
    this._addJetBridges(t3Group, 6, -46, -60, 420, -1, bridgeMat);
    this._addJetBridges(t3Group, 6, 46, -60, 420, 1, bridgeMat);

    // T3E (North International Y-shaped Dragon Head concourse!)
    addDragonHall(0, -900, 96, 560, 26);
    addDragonHall(-135, -1180, 78, 300, 24, -0.58);
    addDragonHall(135, -1180, 78, 300, 24, 0.58);
    this._addJetBridges(t3Group, 7, -48, -1120, -660, -1, bridgeMat);
    this._addJetBridges(t3Group, 7, 48, -1120, -660, 1, bridgeMat);

    // Elevated APM people-mover spine connecting T3C <-> T3D <-> T3E
    const apmSpine = new THREE.Mesh(new THREE.BoxGeometry(26, 9, 2100), frameMat);
    apmSpine.position.set(0, 5.5, 120);
    t3Group.add(apmSpine);

    this.group.add(t3Group);

    // --- B. Terminal 1 & Terminal 2 Complex (between 18R/36L and 18L/36R) ---
    const t2Pos = projection.latLonToXZ(40.0789, 116.5886);
    const t12Group = new THREE.Group();
    t12Group.position.set(t2Pos.x, elevM, t2Pos.z);
    t12Group.rotation.y = -hRad;

    this._addConcreteApron(t12Group, -140, 0, 820, 1200, 0.22);

    const modRoofMat = new THREE.MeshStandardMaterial({
      map: this.textures.modernRoof,
      roughness: 0.42,
      metalness: 0.32,
    });
    const t2GlassMat = this._makeGlassMat(0x6fa8dc, 10, 1);

    // T2 Iconic H-shaped terminal (two N-S parallel concourses + central bridge hall)
    const addT2Block = (x, z, w, l, h) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), t2GlassMat);
      m.position.set(x, h * 0.5, z);
      m.castShadow = true;
      t12Group.add(m);
      const r = new THREE.Mesh(new THREE.BoxGeometry(w + 10, 2.8, l + 10), modRoofMat);
      r.position.set(x, h + 1.4, z);
      t12Group.add(r);
    };
    addT2Block(40, 0, 52, 520, 22); // East concourse of T2
    addT2Block(-90, 0, 52, 460, 22); // West concourse of T2
    addT2Block(-25, 0, 140, 110, 24); // Central connecting hall
    this._addJetBridges(t12Group, 6, 66, -220, 220, 1, bridgeMat);
    this._addJetBridges(t12Group, 5, -116, -190, 190, -1, bridgeMat);

    // T1 (west of T2)
    addT2Block(-420, 20, 130, 190, 18);
    addT2Block(-420, -110, 240, 48, 16);

    // Maintenance hangars north of T2 (Ameco mega-hangar!)
    const hangarMat = new THREE.MeshStandardMaterial({
      map: this.textures.hangarWall,
      roughness: 0.58,
      metalness: 0.3,
    });
    const ameco = new THREE.Mesh(new THREE.BoxGeometry(240, 32, 120), hangarMat);
    ameco.position.set(-40, 16, -680);
    ameco.castShadow = true;
    t12Group.add(ameco);

    this.group.add(t12Group);

    // --- C. ZBAA 98.3m East ATC Control Tower (between T3D and 18L/36R with wide runway clearance) ---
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

  // =========================================================================
  // 2. ZBAD — 北京大兴国际机场 (5+1指廊金色凤凰“海星”航站楼 + 70m 西塔台)
  //    Aligned directly to real satellite tile 12/3372/1557.jpg (39.5092°N, 116.4105°E)
  // =========================================================================
  _buildZbadComplex(runwaysLocal, elevM, projection) {
    const hubXZ = projection.latLonToXZ(39.5092, 116.4105);
    const hubGroup = new THREE.Group();
    hubGroup.position.set(hubXZ.x, elevM, hubXZ.z);

    // Circular/polygonal concrete apron surrounding the Starfish terminal
    const apronTex = this.textures.concreteApron.clone();
    apronTex.needsUpdate = true;
    apronTex.repeat.set(14, 14);
    const apronGeo = new THREE.CircleGeometry(780, 36);
    apronGeo.rotateX(-Math.PI / 2);
    const apronMesh = new THREE.Mesh(
      apronGeo,
      new THREE.MeshStandardMaterial({
        map: apronTex,
        roughness: 0.9,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      }),
    );
    apronMesh.position.y = 0.22;
    apronMesh.receiveShadow = true;
    hubGroup.add(apronMesh);

    const phoenixRoofMat = new THREE.MeshStandardMaterial({
      map: this.textures.zbadPhoenixRoof,
      roughness: 0.32,
      metalness: 0.48,
    });
    const glassMat = this._makeGlassMat(0x7cc0e8, 12, 1);
    const bridgeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.45, metalness: 0.3 });

    // Central Sculpted Phoenix Core Hall (6-sided softly rounded glass atrium + sweeping golden-bronze dome)
    const coreWall = new THREE.Mesh(new THREE.CylinderGeometry(148, 162, 32, 12), glassMat);
    coreWall.position.y = 16;
    coreWall.castShadow = true;
    coreWall.receiveShadow = true;
    hubGroup.add(coreWall);

    const coreDome = new THREE.Mesh(
      new THREE.SphereGeometry(168, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.42),
      phoenixRoofMat,
    );
    coreDome.scale.set(1, 0.26, 1);
    coreDome.position.y = 26;
    coreDome.castShadow = true;
    hubGroup.add(coreDome);

    // Central luminous roof skylight oculus
    const oculus = new THREE.Mesh(new THREE.CylinderGeometry(36, 42, 3.5, 18), glassMat);
    oculus.position.y = 43.5;
    hubGroup.add(oculus);

    // 5 Radiating Passenger Concourse Piers + 1 Northern Entrance Concourse matching satellite image azimuths
    // Azimuth: 0° = North (-Z), 90° = East (+X), 180° = South (+Z), 270° = West (-X)
    const piers = [
      { azDeg: 180, len: 420, w: 68, h: 24, gates: 6 }, // South pier
      { azDeg: 232, len: 405, w: 64, h: 24, gates: 6 }, // Southwest pier
      { azDeg: 284, len: 390, w: 64, h: 24, gates: 5 }, // West-Northwest pier
      { azDeg: 64, len: 405, w: 64, h: 24, gates: 5 }, // East-Northeast pier
      { azDeg: 128, len: 410, w: 64, h: 24, gates: 6 }, // Southeast pier
      { azDeg: 0, len: 250, w: 92, h: 22, gates: 0 }, // North main entrance & parking complex
    ];

    for (const pr of piers) {
      const pGroup = new THREE.Group();
      pGroup.rotation.y = -pr.azDeg * DEG2RAD; // local -Z points outward along azDeg

      // Tapered concourse hall extending from core edge outward
      const body = new THREE.Mesh(new THREE.BoxGeometry(pr.w, pr.h, pr.len), glassMat);
      body.position.set(0, pr.h * 0.5, -(110 + pr.len * 0.5));
      body.castShadow = true;
      body.receiveShadow = true;
      pGroup.add(body);

      // Sweeping cantilevered golden-bronze phoenix wing roof
      const roof = new THREE.Mesh(new THREE.BoxGeometry(pr.w + 24, 4.0, pr.len + 26), phoenixRoofMat);
      roof.position.set(0, pr.h + 2.0, -(110 + pr.len * 0.5));
      roof.castShadow = true;
      pGroup.add(roof);

      // Tapered tip nose of pier
      const tip = new THREE.Mesh(new THREE.CylinderGeometry(pr.w * 0.42, pr.w * 0.48, pr.h, 12), glassMat);
      tip.position.set(0, pr.h * 0.5, -(110 + pr.len));
      pGroup.add(tip);
      const tipRoof = new THREE.Mesh(new THREE.CylinderGeometry(pr.w * 0.52, pr.w * 0.55, 4.0, 12), phoenixRoofMat);
      tipRoof.position.set(0, pr.h + 2.0, -(110 + pr.len));
      pGroup.add(tipRoof);

      if (pr.gates > 0) {
        this._addJetBridges(pGroup, pr.gates, pr.w * 0.5, -160, -(95 + pr.len), 1, bridgeMat);
        this._addJetBridges(pGroup, pr.gates, -pr.w * 0.5, -160, -(95 + pr.len), -1, bridgeMat);
      }

      hubGroup.add(pGroup);
    }

    this.group.add(hubGroup);

    // ZBAD 70m Sculpted West ATC Tower (west of Starfish overlooking 17L/35R & 17R/35L)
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
   * Patches runway material with grazing-angle Fresnel micro-facet sun sheen so looking down a
   * dry or dusk runway toward a low sun creates a realistic shimmering golden specular path.
   */
  _patchRunwayGrazingSheen(mat) {
    const u = this._runwaySheenUniforms;
    chainOnBeforeCompile(mat, 'runway_grazing_sheen_v1', (shader) => {
      shader.uniforms.uRwySunDir = u.uSunDir;
      shader.uniforms.uRwySunColor = u.uSunColor;
      shader.uniforms.uRwySheenStrength = u.uSheenStrength;
      shader.uniforms.uRwyWetFactor = u.uWetFactor;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vWorldPosRwy;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vWorldPosRwy = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform vec3 uRwySunDir;
uniform vec3 uRwySunColor;
uniform float uRwySheenStrength;
uniform float uRwyWetFactor;
varying vec3 vWorldPosRwy;`,
        )
        .replace(
          '#include <fog_fragment>',
          `{
  vec3 rwyView = normalize(cameraPosition - vWorldPosRwy);
  vec3 rwySun = normalize(uRwySunDir);
  float rwySunUp = smoothstep(-0.02, 0.06, rwySun.y);
  if (rwySunUp > 0.001 && uRwySheenStrength > 0.001) {
    float rwyNdotV = clamp(rwyView.y, 0.0, 1.0);
    float rwyFresnel = pow(1.0 - rwyNdotV, 3.4);
    vec3 rwyHalf = normalize(rwyView + rwySun);
    float rwyNdotH = clamp(rwyHalf.y, 0.0, 1.0);
    float rwyRough = clamp(roughnessFactor, 0.12, 0.96);
    float rwyExp = mix(140.0, 16.0, rwyRough * rwyRough);
    float rwySpec = pow(rwyNdotH, rwyExp) * (0.55 + 0.85 * uRwyWetFactor);
    float rwyBroad = pow(rwyNdotH, 9.0) * 0.24;
    float rwyLowSun = mix(1.55, 0.82, smoothstep(0.06, 0.55, rwySun.y));
    // Subtle organic pavement roughness sparkle breakup
    float rwyMicro = 0.82 + 0.18 * sin(vWorldPosRwy.x * 1.35 + vWorldPosRwy.z * 0.37);
    float rwySheen = (rwySpec + rwyBroad) * rwyFresnel * rwySunUp * rwyLowSun * uRwySheenStrength * rwyMicro;
    gl_FragColor.rgb += uRwySunColor * rwySheen;
  }
  // Wet-weather patchy puddle grazing sky reflection (even perpendicular to sun or at rainy dusk/night)
  if (uRwyWetFactor > 0.01) {
    float rwyWetNdotV = clamp(rwyView.y, 0.0, 1.0);
    float rwyWetFres = pow(1.0 - rwyWetNdotV, 3.0);
    float rwyPuddleMask = smoothstep(0.68, 0.24, roughnessFactor);
    vec3 rwySkyReflect = mix(vec3(0.14, 0.20, 0.32), uRwySunColor * 0.55 + vec3(0.12, 0.16, 0.24), clamp(rwySunUp, 0.0, 1.0));
    gl_FragColor.rgb += rwySkyReflect * rwyWetFres * rwyPuddleMask * uRwyWetFactor * 0.52;
  }
}
#include <fog_fragment>`,
        );
    });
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

    // Brighten terminal curtain-wall & ATC cab warm glow at dusk/night
    const targetEmissive = isNightOrDusk ? 0.92 : 0.16;
    for (const mat of this.nightWindowMats) {
      mat.emissiveIntensity = targetEmissive;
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
