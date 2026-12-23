import * as THREE from 'three/webgpu';
import { AircraftModelLoader } from '../aircraft/ModelLoader.js';
import { DEG2RAD, M_TO_FT, MS_TO_KT, clamp, normalizeHeadingDeg, shortestAngleDiffDeg } from '../world/geo.js';

const AIRLINE_CALLSIGNS = [
  'CCA1501', 'CCA1832', 'CCA981', 'CSN3102', 'CSN6108',
  'CES5108', 'CES5126', 'CHH7120', 'CHH7805', 'CBJ5512',
  'CUA5910', 'CSC8851', 'CXA8112', 'HXA2740', 'DKH1105',
  'BJA4210',
];

const NPC_MODEL_POOL = ['A320', 'B737', 'B787', 'A350', 'A380'];

/**
 * Manages a live fleet of NPC aircraft concentrated around the active airport:
 * - Active Takeoff NPCs rolling down runways, rotating, climbing out, and turning onto airway
 * - Active Landing NPCs flying 3° final approach glideslopes, flaring, touching down, and rolling out
 * - Airport traffic pattern / holding circuits
 * - Regional enroute traffic across Beijing & Hebei airspace
 */
export class NpcTrafficManager {
  constructor(scene, modelLoader) {
    this.scene = scene;
    this.modelLoader = modelLoader;
    this.group = new THREE.Group();
    this.group.name = 'NpcTrafficGroup';
    this.scene.add(this.group);

    this.npcs = [];
    this.runways = [];
    this.baseElevM = 35;
    this.elapsed = 0;
  }

  clear() {
    for (const npc of this.npcs) {
      if (npc.mesh) this.group.remove(npc.mesh);
    }
    this.npcs = [];
  }

  /**
   * Rebuilds NPC traffic centered around the selected airport & its runways.
   */
  async setupForAirport(airport, runwaysLocal, baseElevM) {
    this.clear();
    this.runways = runwaysLocal;
    this.baseElevM = baseElevM;

    const rwyCount = runwaysLocal.length;
    const isMajor = airport.type === 'large_airport';

    // Decide traffic composition: dense around airport, lots of visible takeoffs & landings!
    // If airport has multiple runways (ZBAA=3, ZBAD=4), dedicate parallel runways to heavy takeoff/landing ops
    // while also putting traffic on primary runway at safe spacing so the player sees live arrivals & departures!
    const plans = [];

    // 3 arriving/landing aircraft at staggered distances on 3° approach glideslope
    for (let i = 0; i < (isMajor ? 4 : 3); i++) {
      const rwyIdx = rwyCount > 1 ? (i % (rwyCount - 1)) + 1 : 0;
      plans.push({
        role: 'landing',
        rwyIdx,
        initialDistM: 1800 + i * 3200, // 1.8km, 5.0km, 8.2km, 11.4km out
      });
    }

    // 3 departing/taking-off aircraft at staggered phases (rolling, climbing, initial turn)
    for (let i = 0; i < (isMajor ? 4 : 3); i++) {
      const rwyIdx = rwyCount > 1 ? (i % (rwyCount - 1)) + 1 : 0;
      plans.push({
        role: 'takeoff',
        rwyIdx,
        initialProgress: i * 0.28, // 0 = starting roll, 0.28 = liftoff, 0.56 = climbing, 0.84 = climb turn
      });
    }

    // 4 airport circuit / pattern aircraft orbiting 5-14 km around airport
    for (let i = 0; i < 4; i++) {
      plans.push({
        role: 'circuit',
        orbitRadiusM: 4800 + i * 2400,
        orbitAltM: baseElevM + 750 + i * 380,
        orbitAngle: (i / 4) * Math.PI * 2 + 0.4,
        orbitDir: i % 2 === 0 ? 1 : -1,
      });
    }

    // 3 high-altitude enroute regional jets crossing Beijing/Hebei sky
    for (let i = 0; i < 3; i++) {
      plans.push({
        role: 'enroute',
        altM: 4200 + i * 2200,
        headingDeg: (i * 115 + 35) % 360,
        offsetX: (i - 1) * 14000,
        offsetZ: (i - 1) * 9000,
      });
    }

    // Spawn all NPCs concurrently (cached templates load super fast)
    await Promise.all(
      plans.map(async (plan, idx) => {
        const modelId = NPC_MODEL_POOL[idx % NPC_MODEL_POOL.length];
        const callsign = AIRLINE_CALLSIGNS[idx % AIRLINE_CALLSIGNS.length];
        try {
          const mesh = await this.modelLoader.createInstance(modelId, {
            isNpc: true,
            useNoLogo: idx % 3 === 1,
          });
          this.group.add(mesh);

          const npc = {
            id: idx,
            callsign,
            modelId,
            mesh,
            role: plan.role,
            rwy: runwaysLocal[plan.rwyIdx ?? 0] || runwaysLocal[0],
            position: new THREE.Vector3(),
            headingDeg: 0,
            pitchDeg: 0,
            rollDeg: 0,
            speedMs: 75,
            gearPos: 1,
            phaseLabel: '巡航',
            // Role-specific state
            stage: 'init',
            stageTimer: 0,
            distAlong: 0,
            orbitRadiusM: plan.orbitRadiusM || 7000,
            orbitAltM: plan.orbitAltM || baseElevM + 1000,
            orbitAngle: plan.orbitAngle || 0,
            orbitDir: plan.orbitDir || 1,
            enrouteAltM: plan.altM || 6500,
            enrouteHdg: plan.headingDeg || 90,
          };

          this._initNpcRole(npc, plan);
          this._applyNpcPose(npc);
          this.npcs.push(npc);
        } catch (err) {
          console.warn(`Failed to spawn NPC ${modelId}:`, err);
        }
      }),
    );
  }

  _initNpcRole(npc, plan = {}) {
    const rwy = npc.rwy;
    const rwyY = this.baseElevM + 0.35;

    if (npc.role === 'landing') {
      const distOut = plan.initialDistM ?? 9500 + Math.random() * 3500;
      const glideTan = Math.tan(3.0 * DEG2RAD);
      const touchdownOffset = 320;
      const along = touchdownOffset - distOut; // negative = behind LE threshold
      npc.distAlong = along;
      npc.stage = 'approach';
      npc.speedMs = 74;
      npc.gearPos = 1;
      npc.headingDeg = rwy.headingDeg;
      npc.pitchDeg = 1.5;
      npc.rollDeg = 0;
      npc.phaseLabel = '五边进近';
      npc.position.set(
        rwy.leX + rwy.dir.x * along,
        rwyY + Math.max(0, (touchdownOffset - along) * glideTan),
        rwy.leZ + rwy.dir.z * along,
      );
    } else if (npc.role === 'takeoff') {
      const prog = plan.initialProgress ?? 0;
      npc.headingDeg = rwy.headingDeg;
      npc.rollDeg = 0;
      if (prog < 0.22) {
        npc.stage = 'roll';
        npc.distAlong = 120 + prog * 1800;
        npc.speedMs = 18 + prog * 240;
        npc.pitchDeg = 0;
        npc.gearPos = 1;
        npc.phaseLabel = '跑道起飞';
        npc.position.set(
          rwy.leX + rwy.dir.x * npc.distAlong,
          rwyY,
          rwy.leZ + rwy.dir.z * npc.distAlong,
        );
      } else {
        npc.stage = 'climb';
        const climbDist = (prog - 0.22) * 14000;
        npc.distAlong = rwy.lengthM * 0.55 + climbDist;
        npc.speedMs = 95 + prog * 55;
        npc.pitchDeg = 11;
        npc.gearPos = climbDist > 1200 ? 0 : 1;
        npc.phaseLabel = '起飞爬升';
        npc.position.set(
          rwy.leX + rwy.dir.x * npc.distAlong,
          rwyY + climbDist * Math.tan(7.5 * DEG2RAD),
          rwy.leZ + rwy.dir.z * npc.distAlong,
        );
      }
    } else if (npc.role === 'circuit') {
      npc.stage = 'orbit';
      npc.speedMs = 112;
      npc.gearPos = 0;
      npc.phaseLabel = '空域盘旋';
      this._updateOrbitPos(npc, 0);
    } else {
      npc.stage = 'enroute';
      npc.speedMs = 215;
      npc.gearPos = 0;
      npc.headingDeg = npc.enrouteHdg;
      npc.pitchDeg = 0;
      npc.rollDeg = 0;
      npc.phaseLabel = '高空过境';
      npc.position.set(
        (plan.offsetX ?? 0) + (Math.random() - 0.5) * 6000,
        npc.enrouteAltM,
        (plan.offsetZ ?? 0) + (Math.random() - 0.5) * 6000,
      );
    }
  }

  _updateOrbitPos(npc, dt) {
    const rwy = npc.rwy;
    const angularVel = (npc.speedMs / npc.orbitRadiusM) * npc.orbitDir;
    npc.orbitAngle += angularVel * dt;
    const x = rwy.centerX + Math.cos(npc.orbitAngle) * npc.orbitRadiusM;
    const z = rwy.centerZ + Math.sin(npc.orbitAngle) * npc.orbitRadiusM;
    const dx = -Math.sin(npc.orbitAngle) * npc.orbitDir;
    const dz = Math.cos(npc.orbitAngle) * npc.orbitDir;
    npc.headingDeg = normalizeHeadingDeg((Math.atan2(dx, -dz) * 180) / Math.PI);
    npc.pitchDeg = 1.0;
    npc.rollDeg = npc.orbitDir * 14;
    npc.position.set(x, npc.orbitAltM, z);
  }

  update(dt, isNightOrDusk) {
    const stepDt = Math.min(dt, 0.05);
    this.elapsed += stepDt;
    const rwyY = this.baseElevM + 0.35;

    for (const npc of this.npcs) {
      const rwy = npc.rwy;

      if (npc.role === 'landing') {
        if (npc.stage === 'approach') {
          const touchdownOffset = 320;
          const distToTd = touchdownOffset - npc.distAlong;
          npc.speedMs = clamp(66 + distToTd * 0.0025, 65, 84);
          npc.distAlong += npc.speedMs * stepDt;
          const remain = touchdownOffset - npc.distAlong;
          const glideY = rwyY + Math.max(0, remain * Math.tan(3.0 * DEG2RAD));
          // Gentle flare below 25m AGL
          const flareBlend = clamp(1 - (glideY - rwyY) / 25, 0, 1);
          npc.pitchDeg = 1.0 + flareBlend * 4.5;
          npc.rollDeg = 0;
          npc.headingDeg = rwy.headingDeg;
          npc.gearPos = 1;
          npc.phaseLabel = remain < 1800 ? '短五边着陆' : '五边进近';
          npc.position.set(
            rwy.leX + rwy.dir.x * npc.distAlong,
            glideY,
            rwy.leZ + rwy.dir.z * npc.distAlong,
          );
          if (npc.distAlong >= touchdownOffset) {
            npc.stage = 'rollout';
            npc.phaseLabel = '着陆滑跑';
          }
        } else if (npc.stage === 'rollout') {
          npc.speedMs = Math.max(8, npc.speedMs - 5.2 * stepDt);
          npc.distAlong += npc.speedMs * stepDt;
          npc.pitchDeg = Math.max(0, npc.pitchDeg - 4 * stepDt);
          npc.position.set(
            rwy.leX + rwy.dir.x * npc.distAlong,
            rwyY,
            rwy.leZ + rwy.dir.z * npc.distAlong,
          );
          if (npc.distAlong >= rwy.lengthM - 250 || npc.speedMs <= 9) {
            // Recycle into a fresh incoming arrival!
            this._initNpcRole(npc, { initialDistM: 10500 + Math.random() * 3500 });
          }
        }
      } else if (npc.role === 'takeoff') {
        if (npc.stage === 'roll') {
          npc.speedMs = Math.min(84, npc.speedMs + 3.6 * stepDt);
          npc.distAlong += npc.speedMs * stepDt;
          npc.headingDeg = rwy.headingDeg;
          npc.rollDeg = 0;
          npc.gearPos = 1;
          // Rotate at 70 m/s
          if (npc.speedMs > 68) {
            npc.pitchDeg = Math.min(11, npc.pitchDeg + 4.5 * stepDt);
          }
          npc.position.set(
            rwy.leX + rwy.dir.x * npc.distAlong,
            rwyY,
            rwy.leZ + rwy.dir.z * npc.distAlong,
          );
          if (npc.speedMs >= 78 || npc.distAlong >= rwy.lengthM * 0.62) {
            npc.stage = 'climb';
            npc.stageTimer = 0;
            npc.phaseLabel = '起飞爬升';
          }
        } else if (npc.stage === 'climb') {
          npc.stageTimer += stepDt;
          npc.speedMs = Math.min(155, npc.speedMs + 2.8 * stepDt);
          npc.pitchDeg = 10.5;
          npc.gearPos = Math.max(0, npc.gearPos - 0.3 * stepDt);
          // After 45 seconds of climb, execute a smooth departure turn
          let turnRate = 0;
          if (npc.stageTimer > 30 && npc.stageTimer < 65) {
            turnRate = npc.id % 2 === 0 ? 2.5 : -2.5;
            npc.rollDeg += (turnRate * 7 - npc.rollDeg) * clamp(stepDt * 2, 0, 1);
          } else {
            npc.rollDeg *= Math.max(0, 1 - 2 * stepDt);
          }
          npc.headingDeg = normalizeHeadingDeg(npc.headingDeg + turnRate * stepDt);
          const hRad = npc.headingDeg * DEG2RAD;
          const climbRad = 7.2 * DEG2RAD;
          npc.position.x += Math.sin(hRad) * Math.cos(climbRad) * npc.speedMs * stepDt;
          npc.position.z += -Math.cos(hRad) * Math.cos(climbRad) * npc.speedMs * stepDt;
          npc.position.y += Math.sin(climbRad) * npc.speedMs * stepDt;

          // Once climbed far from airport (>18km), cycle a new takeoff from threshold
          const distFromAp = Math.hypot(npc.position.x - rwy.centerX, npc.position.z - rwy.centerZ);
          if (distFromAp > 18000) {
            this._initNpcRole(npc, { initialProgress: 0 });
          }
        }
      } else if (npc.role === 'circuit') {
        this._updateOrbitPos(npc, stepDt);
      } else if (npc.role === 'enroute') {
        const hRad = npc.headingDeg * DEG2RAD;
        npc.position.x += Math.sin(hRad) * npc.speedMs * stepDt;
        npc.position.z += -Math.cos(hRad) * npc.speedMs * stepDt;
        const dist = Math.hypot(npc.position.x, npc.position.z);
        if (dist > 45000) {
          // Turn back across region smoothly
          const backHdg = normalizeHeadingDeg(Math.atan2(-npc.position.x, npc.position.z) * (180 / Math.PI));
          const diff = shortestAngleDiffDeg(backHdg, npc.headingDeg);
          npc.headingDeg = normalizeHeadingDeg(npc.headingDeg + clamp(diff, -25 * stepDt, 25 * stepDt));
          npc.rollDeg = clamp(diff * 0.4, -22, 22);
        } else {
          npc.rollDeg *= Math.max(0, 1 - 2 * stepDt);
        }
      }

      this._applyNpcPose(npc);
      const isApproach = npc.role === 'landing' && npc.stage === 'approach';
      const isRollout = npc.role === 'landing' && npc.stage === 'rollout';
      const isTakeoff = npc.role === 'takeoff';
      AircraftModelLoader.updateVisuals(npc.mesh, this.elapsed, {
        dt: stepDt,
        gearPos: npc.gearPos,
        groundSpeedMs: npc.speedMs,
        onGround: isRollout || (isTakeoff && npc.stage === 'roll'),
        lightsBoost: isNightOrDusk,
        flapAngleDeg: isApproach || isRollout ? 30 : isTakeoff && npc.stage === 'roll' ? 15 : 0,
        speedbrakePos: isRollout ? 1 : 0,
        reversePos: isRollout ? 1 : 0,
        ctrlPitch: isTakeoff && npc.stage === 'roll' && npc.speedMs > 68 ? 0.5 : isApproach && npc.pitchDeg > 2 ? 0.35 : 0,
        ctrlRoll: clamp(npc.rollDeg / 25, -0.8, 0.8),
        ctrlYaw: 0,
      });
    }
  }

  _applyNpcPose(npc) {
    npc.mesh.position.copy(npc.position);
    npc.mesh.rotation.order = 'YXZ';
    npc.mesh.rotation.y = -npc.headingDeg * DEG2RAD;
    npc.mesh.rotation.x = npc.pitchDeg * DEG2RAD;
    npc.mesh.rotation.z = -npc.rollDeg * DEG2RAD;
  }

  /** Telemetry snapshot for the Airborne Navigation Display (ND) and 3D labels. */
  getTrafficSnapshots() {
    return this.npcs.map((n) => ({
      id: n.id,
      callsign: n.callsign,
      modelId: n.modelId,
      x: n.position.x,
      y: n.position.y,
      z: n.position.z,
      altFt: Math.round(n.position.y * M_TO_FT),
      speedKt: Math.round(n.speedMs * MS_TO_KT),
      headingDeg: n.headingDeg,
      phaseLabel: n.phaseLabel,
      role: n.role,
    }));
  }
}
