import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DEG2RAD, clamp } from '../world/geo.js';
import { CockpitAvionicsRenderer } from './CockpitAvionicsRenderer.js';

/**
 * Per-aircraft 3D cockpit registry.
 * To add a new aircraft cockpit (e.g. A350, B737, A320), follow COCKPIT_PIPELINE.md
 * and add an entry here mapping glTF seat viewpoints & control pivot sensitivities.
 */
export const COCKPIT_PROFILES = {
  B787: {
    modelPath: 'model/B787_cockpit.glb',
    // Seat viewpoints in glTF cockpit local space (+X right, +Y up, -Z forward)
    seats: {
      captain: {
        label: '机长左座',
        pos: [-0.495, 1.24, 0.04],
        pitchDeg: -5.5,
        fov: 66,
      },
      panoramic: {
        label: '中央全景',
        pos: [0.0, 1.36, 0.84],
        pitchDeg: -12.5,
        fov: 58,
      },
    },
    defaultSeat: 'captain',
    // Animation ranges (radians)
    yokePitchRad: 14 * DEG2RAD,
    yokeRollRad: 48 * DEG2RAD,
    thrustTravelRad: 36 * DEG2RAD,
    speedbrakeTravelRad: 32 * DEG2RAD,
    flapsTravelRad: 34 * DEG2RAD,
    tillerTravelRad: 38 * DEG2RAD,
  },
};

/**
 * Manages the 3D WebGPU cockpit model, dynamic live avionics CanvasTextures,
 * animated mechanical flight controls (yokes, thrust levers, speedbrake, flaps, tiller),
 * cockpit interior lighting, and Captain / Panoramic seat viewpoints.
 */
export class Cockpit3DManager {
  constructor(scene) {
    this.scene = scene;
    this.loader = new GLTFLoader();
    this.avionics = new CockpitAvionicsRenderer();

    this.root = new THREE.Group();
    this.root.name = 'Cockpit3D_Root';
    this.root.visible = false;
    this.scene.add(this.root);

    this.activeAircraftId = null;
    this.activeProfile = null;
    this.seatMode = 'captain'; // 'captain' | 'panoramic'
    this._cache = new Map();   // aircraftId -> { model, pivots, screenMats, hudMats }
    this._loading = new Map();
    this._envMap = null;
    this._lights = [];
    this._initInteriorLights();
  }

  _initInteriorLights() {
    // Soft ambient cockpit sky-bounce fill (prevents crushed blacks inside cabin without washing out shadows)
    const hemi = new THREE.HemisphereLight(0xdceaff, 0x262930, 0.85);
    hemi.position.set(0, 2.2, 0);
    this.root.add(hemi);

    // Soft warm-white glareshield & overhead indirect floodlight
    const flood = new THREE.PointLight(0xffe6c4, 1.4, 4.5, 1.6);
    flood.position.set(0, 1.22, -0.78);
    this.root.add(flood);

    // Gentle side window bounce illumination for seats, sheepskin & pedestal clarity
    const fillL = new THREE.PointLight(0xfff0d8, 1.1, 5.0, 1.5);
    fillL.position.set(-1.05, 1.25, -0.15);
    this.root.add(fillL);

    const fillR = new THREE.PointLight(0xffe4bc, 1.3, 5.0, 1.5);
    fillR.position.set(1.05, 1.25, -0.15);
    this.root.add(fillR);

    this._lights = [hemi, flood, fillL, fillR];
  }

  hasCockpit(aircraftId) {
    return Boolean(COCKPIT_PROFILES[aircraftId]);
  }

  getActiveSeatLabel() {
    const prof = this.activeProfile || COCKPIT_PROFILES.B787;
    return prof?.seats?.[this.seatMode]?.label || '机长左座';
  }

  toggleSeatMode() {
    this.seatMode = this.seatMode === 'captain' ? 'panoramic' : 'captain';
    return this.seatMode;
  }

  setEnvironmentMap(envMap) {
    this._envMap = envMap;
    for (const entry of this._cache.values()) {
      entry.model.traverse((child) => {
        if (child.isMesh && child.material && !child.material._isDynamicScreen) {
          child.material.envMap = envMap;
          child.material.envMapIntensity = 0.75;
          child.material.needsUpdate = true;
        }
      });
    }
  }

  async ensureLoaded(aircraftId) {
    const profile = COCKPIT_PROFILES[aircraftId];
    if (!profile) return null;
    if (this._cache.has(aircraftId)) return this._cache.get(aircraftId);
    if (this._loading.has(aircraftId)) return this._loading.get(aircraftId);

    const promise = new Promise((resolve, reject) => {
      this.loader.load(
        profile.modelPath,
        (gltf) => {
          const model = gltf.scene;
          model.name = `CockpitModel_${aircraftId}`;
          const entry = this._wireCockpitModel(model, profile);
          this._cache.set(aircraftId, entry);
          this._loading.delete(aircraftId);
          resolve(entry);
        },
        undefined,
        (err) => {
          console.error(`[Cockpit3D] Failed to load ${profile.modelPath}:`, err);
          this._loading.delete(aircraftId);
          reject(err);
        },
      );
    });
    this._loading.set(aircraftId, promise);
    return promise;
  }

  _wireCockpitModel(model, profile) {
    const pivots = {};
    const screenMats = [];
    const hudMats = [];

    const makeDynamicScreenMat = (texture, emissiveIntensity = 1.35) => {
      const mat = new THREE.MeshStandardMaterial({
        map: texture,
        emissiveMap: texture,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity,
        roughness: 0.14,
        metalness: 0.05,
      });
      mat._isDynamicScreen = true;
      screenMats.push(mat);
      return mat;
    };

    const makeHudGlassMat = (texture) => {
      // Translucent rose-tinted dichroic glass + luminous green HUD vector symbology!
      const mat = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: 0.96,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      mat._isDynamicScreen = true;
      hudMats.push(mat);
      return mat;
    };

    const screenPrefixMap = [
      ['MFD_Capt_Outer_Screen', () => makeDynamicScreenMat(this.avionics.surfaces.pfdCapt.texture, 1.35)],
      ['MFD_Capt_Inner_Screen', () => makeDynamicScreenMat(this.avionics.surfaces.ndEicas.texture, 1.35)],
      ['MFD_FO_Inner_Screen',   () => makeDynamicScreenMat(this.avionics.surfaces.ndMap.texture,   1.35)],
      ['MFD_FO_Outer_Screen',   () => makeDynamicScreenMat(this.avionics.surfaces.pfdFO.texture,   1.35)],
      ['ISFD_Standby_Screen',   () => makeDynamicScreenMat(this.avionics.surfaces.isfd.texture,    1.40)],
      ['Lower_MFD_Screen',      () => makeDynamicScreenMat(this.avionics.surfaces.cdu.texture,     1.30)],
      ['MCP_Faceplate',         () => makeDynamicScreenMat(this.avionics.surfaces.mcp.texture,     1.05)],
      ['HUD_Combiner_Glass_',   () => makeHudGlassMat(this.avionics.surfaces.hud.texture)],
    ];

    model.traverse((obj) => {
      const nm = obj.name || '';
      if (nm.startsWith('Pivot_')) {
        // Store initial base quaternion/rotation so we animate cleanly relative to rest pose!
        pivots[nm] = {
          node: obj,
          baseRotX: obj.rotation.x,
          baseRotY: obj.rotation.y,
          baseRotZ: obj.rotation.z,
        };
      }

      if (obj.isMesh) {
        obj.frustumCulled = false;
        obj.castShadow = false;
        obj.receiveShadow = true;

        let matched = false;
        for (const [prefix, factory] of screenPrefixMap) {
          if (nm.startsWith(prefix)) {
            obj.material = factory();
            if (prefix === 'HUD_Combiner_Glass_') {
              obj.renderOrder = 10;
            }
            matched = true;
            break;
          }
        }

        if (!matched && obj.material) {
          if (this._envMap) {
            obj.material.envMap = this._envMap;
            obj.material.envMapIntensity = 0.75;
          }
          // Subtle warm backlit boost on overhead/pedestal silkscreen plates
          if (nm.startsWith('Overhead_Faceplate') || nm.startsWith('Pedestal_Aft_Faceplate')) {
            obj.material.emissiveIntensity = 0.55;
          }
        }
      }
    });

    return { model, profile, pivots, screenMats, hudMats };
  }

  /**
   * Activates or deactivates the 3D cockpit for the given aircraft & camera mode.
   * Returns true if a 3D cockpit is currently active and visible.
   */
  setActive(aircraftId, isCockpitMode) {
    if (!isCockpitMode || !this.hasCockpit(aircraftId)) {
      this.root.visible = false;
      return false;
    }

    const entry = this._cache.get(aircraftId);
    if (!entry) {
      this.ensureLoaded(aircraftId).then((loaded) => {
        if (loaded && this.activeAircraftId === aircraftId) {
          this._mountEntry(aircraftId, loaded);
        }
      });
      this.activeAircraftId = aircraftId;
      this.activeProfile = COCKPIT_PROFILES[aircraftId];
      this.root.visible = false;
      return false;
    }

    if (this.activeAircraftId !== aircraftId || !entry.model.parent) {
      this._mountEntry(aircraftId, entry);
    }
    this.root.visible = true;
    return true;
  }

  _mountEntry(aircraftId, entry) {
    // Detach any other mounted cockpit models
    for (const ch of [...this.root.children]) {
      if (ch.name.startsWith('CockpitModel_')) {
        this.root.remove(ch);
      }
    }
    this.root.add(entry.model);
    this.activeAircraftId = aircraftId;
    this.activeProfile = entry.profile;
    this.seatMode = this.seatMode || entry.profile.defaultSeat || 'captain';
  }

  /**
   * Returns the world-space camera position & base pitch offset for the active seat
   * so CameraController aligns eyes seamlessly inside the 3D cockpit.
   */
  getSeatCameraConfig(aircraftMesh, spec) {
    if (!this.root.visible || !this.activeProfile || !aircraftMesh) return null;
    const seat = this.activeProfile.seats[this.seatMode] || this.activeProfile.seats.captain;
    const off = spec?.geometry?.cockpitOffset || [0, 3.8, -27.7];
    // Mount cockpit origin directly at aircraft's cockpitOffset!
    const localEye = new THREE.Vector3(
      off[0] + seat.pos[0],
      off[1] + seat.pos[1],
      off[2] + seat.pos[2],
    );
    return {
      localEye,
      pitchOffsetRad: (seat.pitchDeg || 0) * DEG2RAD,
      fov: seat.fov || 64,
    };
  }

  /**
   * Syncs 3D cockpit transform, animates all mechanical flight controls, adjusts interior lighting
   * for day/dusk/night and cockpit dome light ON/OFF mode, and refreshes live CanvasTexture avionics.
   */
  update(dt, { aircraftMesh, spec, physics, guidance, activeAirport, destAirport, flightPlanLocal, allAirportsLocal, wind, isNightOrDusk, cockpitLightOn = true }) {
    if (!this.root.visible || !aircraftMesh || !physics) return;
    const entry = this._cache.get(this.activeAircraftId);
    if (!entry) return;

    // 1. Lock 3D cockpit root cleanly to aircraft nose (at cockpitOffset in aircraft local frame!)
    const off = spec?.geometry?.cockpitOffset || [0, 3.8, -27.7];
    const worldOffset = new THREE.Vector3(off[0], off[1], off[2]).applyQuaternion(aircraftMesh.quaternion);
    this.root.position.copy(aircraftMesh.position).add(worldOffset);
    this.root.quaternion.copy(aircraftMesh.quaternion);

    // 2. Tune cockpit interior lighting for Day/Night × Cockpit Dome Light ON/OFF!
    const [hemi, flood, fillL, fillR] = this._lights;
    if (isNightOrDusk) {
      if (cockpitLightOn) {
        hemi.intensity = 0.28;
        flood.intensity = 2.05; // Warm cozy backlit cockpit night dome glow!
        fillL.intensity = 0.34;
        fillR.intensity = 0.38;
      } else {
        hemi.intensity = 0.07;
        flood.intensity = 0.16; // Dark-cockpit night ops: backlit instruments stand out crisply
        fillL.intensity = 0.05;
        fillR.intensity = 0.06;
      }
    } else {
      hemi.intensity = cockpitLightOn ? 1.02 : 0.78;
      flood.intensity = cockpitLightOn ? 1.45 : 0.32;
      fillL.intensity = cockpitLightOn ? 1.22 : 0.92;
      fillR.intensity = cockpitLightOn ? 1.40 : 1.05;
    }

    // 3. Animate mechanical flight controls from live FlightPhysics!
    const p = entry.pivots;
    const prof = entry.profile;
    const pitchCmd = clamp(physics.ctrlPitch || 0, -1, 1); // +1 pull back (nose up), -1 push fwd
    const rollCmd = clamp(physics.ctrlRoll || 0, -1, 1);   // +1 roll right, -1 roll left
    const yawCmd = clamp(physics.ctrlYaw || 0, -1, 1);

    // Dual Yokes: Pitch (X-axis in glTF: +rotX pulls column aft toward pilot!) & Roll (Z-axis in glTF: -rotZ banks clockwise/right!)
    for (const side of ['Capt', 'FO']) {
      const pp = p[`Pivot_Yoke_Pitch_${side}`];
      if (pp) pp.node.rotation.x = pp.baseRotX + pitchCmd * prof.yokePitchRad;
      const pr = p[`Pivot_Yoke_Roll_${side}`];
      if (pr) pr.node.rotation.z = pr.baseRotZ - rollCmd * prof.yokeRollRad;
    }

    // Dual Thrust Levers (0 = idle aft, 1 = full thrust forward -> negative rotX in glTF!)
    const thrFrac = clamp(physics.throttle || 0, 0, 1);
    const thrAngle = -(thrFrac - 0.45) * prof.thrustTravelRad;
    if (p.Pivot_Thrust_1) p.Pivot_Thrust_1.node.rotation.x = p.Pivot_Thrust_1.baseRotX + thrAngle;
    if (p.Pivot_Thrust_2) p.Pivot_Thrust_2.node.rotation.x = p.Pivot_Thrust_2.baseRotX + thrAngle;

    // Speedbrake Lever (deploys aft = positive rotX)
    if (p.Pivot_Speedbrake) {
      p.Pivot_Speedbrake.node.rotation.x = p.Pivot_Speedbrake.baseRotX + (physics.speedbrakePos || 0) * prof.speedbrakeTravelRad;
    }

    // Flap Lever (steps cleanly across 0..40 deg detents)
    if (p.Pivot_Flaps) {
      const flapFrac = clamp((physics.flapAngleDeg || 0) / 40, 0, 1);
      p.Pivot_Flaps.node.rotation.x = p.Pivot_Flaps.baseRotX + flapFrac * prof.flapsTravelRad;
    }

    // Nosewheel Steering Tillers (active primarily on ground / taxi)
    const tillerAng = (physics.onGround ? yawCmd : yawCmd * 0.15) * prof.tillerTravelRad;
    if (p.Pivot_Tiller_Capt) p.Pivot_Tiller_Capt.node.rotation.y = p.Pivot_Tiller_Capt.baseRotY - tillerAng;
    if (p.Pivot_Tiller_FO)   p.Pivot_Tiller_FO.node.rotation.y   = p.Pivot_Tiller_FO.baseRotY - tillerAng;

    // 4. Refresh live CanvasTexture avionics (PFD, ND, EICAS, Map, ISFD, CDU, MCP, Dual HUDs)
    this.avionics.update(dt, {
      physics,
      guidance,
      activeAirport,
      destAirport,
      flightPlanLocal,
      allAirportsLocal,
      wind,
      spec,
    });
  }

  dispose() {
    this.avionics.dispose();
  }
}
