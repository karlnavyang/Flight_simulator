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

// Minimum nose-to-nose separation on the runway queue (clears even two A380s + jet blast gap)
const QUEUE_SPACING_M = 128;
// Standard takeoff lineup point along runway (matches player takeoff position ~135m)
const TAKEOFF_LINEUP_ALONG_M = 120;

/**
 * Manages a live fleet of NPC aircraft concentrated around the active airport:
 * - Active Takeoff NPCs with realistic runway queueing (hold -> taxi lineup -> takeoff roll -> climb)
 *   that strictly yield to the player and preceding NPCs on the same runway (never clipping through!)
 * - Active Landing NPCs flying 3° final approach glideslopes with automatic Go-Around (复飞)
 *   if the runway is occupied by the player or a departing aircraft
 * - Airport traffic pattern / holding circuits
 * - Regional enroute traffic across airspace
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

  /** Projects any world position (x, y, z) into a runway's local frame (along, across, agl). */
  _projectOntoRunway(pos, rwy) {
    const dx = pos.x - rwy.leX;
    const dz = pos.z - rwy.leZ;
    const along = dx * rwy.dir.x + dz * rwy.dir.z;
    const across = dx * rwy.right.x + dz * rwy.right.z;
    const agl = pos.y - (this.baseElevM + 0.35);
    return { along, across, agl };
  }

  /** Returns true if a given aircraft position is occupying or hovering low over the runway corridor. */
  _isOnRunwayCorridor(pos, rwy, { minAlong = -160, maxAlongExtra = 450, maxAgl = 55, lateralPad = 58 } = {}) {
    if (!pos || !rwy) return false;
    const { along, across, agl } = this._projectOntoRunway(pos, rwy);
    const halfCorridor = Math.max((rwy.widthM || 45) * 0.95, lateralPad);
    return agl < maxAgl && Math.abs(across) <= halfCorridor && along >= minAlong && along <= rwy.lengthM + maxAlongExtra;
  }

  /**
   * Collects all ground/low-altitude aircraft currently occupying `rwy` (player + other NPCs),
   * excluding `selfNpc`. Returns array of `{ along, across, agl, isPlayer, stage, speedMs, npc }`.
   */
  _getRunwayOccupants(rwy, playerInfo, selfNpc = null) {
    const list = [];
    const halfCorridor = Math.max((rwy.widthM || 45) * 1.15, 65);

    if (playerInfo?.position) {
      const p = this._projectOntoRunway(playerInfo.position, rwy);
      const isRelevant =
        (playerInfo.onGround || p.agl < 115) &&
        Math.abs(p.across) <= halfCorridor &&
        p.along >= -320 &&
        p.along <= rwy.lengthM + 850;
      if (isRelevant) {
        list.push({
          along: p.along,
          across: p.across,
          agl: p.agl,
          isPlayer: true,
          onGround: Boolean(playerInfo.onGround) || p.agl < 12,
          speedMs: playerInfo.groundSpeedMs || 0,
          stage: playerInfo.onGround ? 'player_ground' : 'player_air',
          npc: null,
        });
      }
    }

    for (const other of this.npcs) {
      if (other === selfNpc || other.rwy !== rwy) continue;
      if (other.role === 'circuit' || other.role === 'enroute') continue;
      const p = this._projectOntoRunway(other.position, rwy);
      const isGroundStage = other.stage === 'hold' || other.stage === 'roll' || other.stage === 'rollout';
      const isLowAir = (other.stage === 'climb' || other.stage === 'go_around') && p.agl < 115 && p.along <= rwy.lengthM + 750;
      if ((isGroundStage || isLowAir) && Math.abs(p.across) <= halfCorridor && p.along >= -500 && p.along <= rwy.lengthM + 850) {
        list.push({
          along: p.along,
          across: p.across,
          agl: p.agl,
          isPlayer: false,
          onGround: isGroundStage,
          speedMs: other.speedMs || 0,
          stage: other.stage,
          npc: other,
        });
      }
    }

    return list;
  }

  /**
   * Finds the nearest aircraft directly ahead of `npc` on the same runway queue (including the player).
   * Returns `{ along, gap, isPlayer, onGround, stage } | null`.
   */
  _findNearestAhead(npc, rwy, playerInfo) {
    const occupants = this._getRunwayOccupants(rwy, playerInfo, npc);
    let nearest = null;
    for (const occ of occupants) {
      // Consider any aircraft ahead of us (or overlapping slightly behind within 25m so we never pass through)
      if (occ.along >= npc.distAlong - 25) {
        if (!nearest || occ.along < nearest.along) {
          nearest = { ...occ, gap: occ.along - npc.distAlong };
        }
      }
    }
    return nearest;
  }

  /** Checks whether `rwy` is completely clear for `npc` (at the front of the queue) to start its takeoff roll. */
  _isRunwayClearForTakeoff(npc, rwy, playerInfo) {
    const occupants = this._getRunwayOccupants(rwy, playerInfo, npc);
    for (const occ of occupants) {
      // Any aircraft ahead on the runway or still climbing low (<110m AGL) over the runway blocks takeoff
      if (occ.along >= npc.distAlong - 25 && occ.along <= rwy.lengthM + 700) {
        // If player/NPC already lifted off and is >1450m downrange AND >48m AGL, runway is clear for next departure
        if (!occ.onGround && occ.agl >= 48 && occ.along - npc.distAlong >= 1450) {
          continue;
        }
        return false;
      }
    }

    // Also hold short if a landing NPC is on short final (< 1900m from threshold) for this exact runway
    for (const other of this.npcs) {
      if (other === npc || other.rwy !== rwy) continue;
      if (other.role === 'landing' && other.stage === 'approach') {
        const distToThresh = 320 - other.distAlong;
        if (distToThresh > -200 && distToThresh < 1900) {
          return false;
        }
      }
    }

    return true;
  }

  /** Checks whether `rwy` is occupied by the player or a ground/rolling NPC (triggers Go-Around for arriving NPCs). */
  _isRunwayOccupiedForLanding(landingNpc, rwy, playerInfo) {
    if (
      playerInfo?.position &&
      this._isOnRunwayCorridor(playerInfo.position, rwy, {
        minAlong: -120,
        maxAlongExtra: 180,
        maxAgl: 55,
        lateralPad: 62,
      })
    ) {
      return true;
    }

    for (const other of this.npcs) {
      if (other === landingNpc || other.rwy !== rwy) continue;
      if (other.stage === 'roll' || other.stage === 'rollout') return true;
      // A holding aircraft sitting on the runway pavement itself (>= -20m) also occupies the threshold
      if (other.stage === 'hold' && other.distAlong >= -20) return true;
    }
    return false;
  }

  /**
   * Places a takeoff NPC cleanly at the back of the runway queue in `stage = 'hold'`
   * so it NEVER spawns inside or behind-clipping the player or another waiting NPC.
   */
  _enqueueTakeoffNpc(npc, playerInfo = null) {
    const rwy = npc.rwy;
    const rwyY = this.baseElevM + 0.35;
    const occupants = this._getRunwayOccupants(rwy, playerInfo, npc);

    // Find the furthest-back ground aircraft near the takeoff queue/threshold
    let backMostAlong = Infinity;
    for (const occ of occupants) {
      if (occ.onGround && occ.along < rwy.lengthM * 0.55) {
        backMostAlong = Math.min(backMostAlong, occ.along);
      }
    }

    let spawnAlong = TAKEOFF_LINEUP_ALONG_M;
    if (backMostAlong < Infinity) {
      spawnAlong = Math.min(TAKEOFF_LINEUP_ALONG_M, backMostAlong - QUEUE_SPACING_M);
    }

    npc.stage = 'hold';
    npc.distAlong = spawnAlong;
    npc.speedMs = 0;
    npc.pitchDeg = 0;
    npc.rollDeg = 0;
    npc.headingDeg = rwy.headingDeg;
    npc.gearPos = 1;
    npc.holdClearTimer = 0;
    npc.rtoBraking = false;
    npc.phaseLabel = '排队等待起飞';
    npc.position.set(
      rwy.leX + rwy.dir.x * npc.distAlong,
      rwyY,
      rwy.leZ + rwy.dir.z * npc.distAlong,
    );
  }

  /**
   * Rebuilds NPC traffic centered around the selected airport & its runways.
   */
  async setupForAirport(airport, runwaysLocal, baseElevM, playerRunwayIndex = 0, playerInfo = null) {
    this.clear();
    this.runways = runwaysLocal;
    this.baseElevM = baseElevM;

    const rwyCount = runwaysLocal.length;
    const isMajor = airport.type === 'large_airport';
    const playerRwyIdx = clamp(playerRunwayIndex || 0, 0, Math.max(0, rwyCount - 1));

    // Build list of alternate runways (not the player's active runway) for parallel ops
    const altRunwayIndices = [];
    for (let i = 0; i < rwyCount; i++) {
      if (i !== playerRwyIdx) altRunwayIndices.push(i);
    }

    const plans = [];

    // 3-4 arriving/landing aircraft at staggered distances on 3° approach glideslope
    const landingCount = isMajor ? 4 : 3;
    for (let i = 0; i < landingCount; i++) {
      const rwyIdx = altRunwayIndices.length > 0 ? altRunwayIndices[i % altRunwayIndices.length] : playerRwyIdx;
      // On single-runway airports, keep arrivals further out initially so they cleanly go-around if player holds
      const baseDist = rwyIdx === playerRwyIdx ? 3600 : 1800;
      plans.push({
        role: 'landing',
        rwyIdx,
        initialDistM: baseDist + i * 3200,
      });
    }

    // 3-4 departing/taking-off aircraft:
    // Put 1 queued respectfully behind the player on the player's runway (when on ground) or climbing ahead,
    // and stagger remaining departures across parallel runways!
    const takeoffCount = isMajor ? 4 : 3;
    for (let i = 0; i < takeoffCount; i++) {
      const usePlayerRwy = rwyCount === 1 || i === 0;
      const rwyIdx = usePlayerRwy
        ? playerRwyIdx
        : altRunwayIndices[(i - 1) % altRunwayIndices.length];
      plans.push({
        role: 'takeoff',
        rwyIdx,
        // On player's runway: first NPC queues in `hold` behind player, subsequent ones start already climbing out!
        initialProgress:
          rwyIdx === playerRwyIdx
            ? i === 0
              ? 0
              : 0.34 + i * 0.24
            : i * 0.28,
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

    // 3 high-altitude enroute regional jets crossing airspace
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
    const created = await Promise.all(
      plans.map(async (plan, idx) => {
        const modelId = NPC_MODEL_POOL[idx % NPC_MODEL_POOL.length];
        const callsign = AIRLINE_CALLSIGNS[idx % AIRLINE_CALLSIGNS.length];
        try {
          const mesh = await this.modelLoader.createInstance(modelId, {
            isNpc: true,
            useNoLogo: idx % 3 === 1,
          });
          this.group.add(mesh);

          return {
            plan,
            npc: {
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
              holdClearTimer: 0,
              rtoBraking: false,
              distAlong: 0,
              orbitRadiusM: plan.orbitRadiusM || 7000,
              orbitAltM: plan.orbitAltM || baseElevM + 1000,
              orbitAngle: plan.orbitAngle || 0,
              orbitDir: plan.orbitDir || 1,
              enrouteAltM: plan.altM || 6500,
              enrouteHdg: plan.headingDeg || 90,
            },
          };
        } catch (err) {
          console.warn(`Failed to spawn NPC ${modelId}:`, err);
          return null;
        }
      }),
    );

    // Initialize sequentially so queue positions account for previously placed NPCs and the player!
    for (const item of created) {
      if (!item) continue;
      this.npcs.push(item.npc);
      this._initNpcRole(item.npc, item.plan, playerInfo);
      this._applyNpcPose(item.npc);
    }
  }

  /**
   * Called after deploying/resetting the player onto a runway at the same airport so no NPC
   * spawns overlapping or bearing down directly behind the player.
   */
  ensureSafeSeparationFromPlayer(playerInfo) {
    if (!playerInfo?.position) return;
    for (const npc of this.npcs) {
      if (npc.role === 'takeoff' && (npc.stage === 'hold' || npc.stage === 'roll')) {
        const p = this._projectOntoRunway(playerInfo.position, npc.rwy);
        const onSameRwy =
          (playerInfo.onGround || p.agl < 55) &&
          Math.abs(p.across) <= Math.max((npc.rwy.widthM || 45) * 1.15, 65) &&
          p.along >= -250 &&
          p.along <= npc.rwy.lengthM + 200;
        if (onSameRwy && Math.abs(npc.distAlong - p.along) < QUEUE_SPACING_M + 40) {
          this._enqueueTakeoffNpc(npc, playerInfo);
          this._applyNpcPose(npc);
        }
      } else if (npc.role === 'landing' && (npc.stage === 'rollout' || (npc.stage === 'approach' && 320 - npc.distAlong < 2200))) {
        if (this._isRunwayOccupiedForLanding(npc, npc.rwy, playerInfo)) {
          this._initNpcRole(npc, { initialDistM: 8800 + Math.random() * 3000 }, playerInfo);
          this._applyNpcPose(npc);
        }
      }
    }
  }

  _initNpcRole(npc, plan = {}, playerInfo = null) {
    const rwy = npc.rwy;
    const rwyY = this.baseElevM + 0.35;

    if (npc.role === 'landing') {
      const distOut = plan.initialDistM ?? 9500 + Math.random() * 3500;
      const glideTan = Math.tan(3.0 * DEG2RAD);
      const touchdownOffset = 320;
      const along = touchdownOffset - distOut; // negative = behind LE threshold
      npc.distAlong = along;
      npc.stage = 'approach';
      npc.stageTimer = 0;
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
      npc.rtoBraking = false;
      npc.holdClearTimer = 0;

      if (prog < 0.22) {
        // Queue respectfully behind the player / existing queue (never teleport into a rolling takeoff behind player!)
        this._enqueueTakeoffNpc(npc, playerInfo);
      } else {
        npc.stage = 'climb';
        npc.stageTimer = 0;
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

  update(dt, isNightOrDusk, playerInfo = null, envMeta = null) {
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

          // ATC Go-Around check: if the runway is occupied by the player or a departing NPC,
          // execute a realistic Go-Around cleanly overhead instead of flying through them!
          if (remain < 1550 && remain > 160 && this._isRunwayOccupiedForLanding(npc, rwy, playerInfo)) {
            npc.stage = 'go_around';
            npc.stageTimer = 0;
            npc.phaseLabel = '跑道占用·复飞';
          } else {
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
              npc.stageTimer = 0;
              npc.phaseLabel = '着陆滑跑';
            }
          }
        } else if (npc.stage === 'go_around') {
          npc.stageTimer += stepDt;
          npc.speedMs = Math.min(135, npc.speedMs + 4.8 * stepDt);
          npc.pitchDeg += (11.5 - npc.pitchDeg) * clamp(stepDt * 3.0, 0, 1);
          if (npc.stageTimer > 3.5) {
            npc.gearPos = Math.max(0, npc.gearPos - 0.35 * stepDt);
          }
          let turnRate = 0;
          if (npc.stageTimer > 16 && npc.stageTimer < 42) {
            turnRate = npc.id % 2 === 0 ? 2.6 : -2.6;
            npc.rollDeg += (turnRate * 7 - npc.rollDeg) * clamp(stepDt * 2.2, 0, 1);
          } else {
            npc.rollDeg *= Math.max(0, 1 - 2 * stepDt);
          }
          npc.headingDeg = normalizeHeadingDeg(npc.headingDeg + turnRate * stepDt);
          const hRad = npc.headingDeg * DEG2RAD;
          const climbRad = 8.2 * DEG2RAD;
          npc.position.x += Math.sin(hRad) * Math.cos(climbRad) * npc.speedMs * stepDt;
          npc.position.z += -Math.cos(hRad) * Math.cos(climbRad) * npc.speedMs * stepDt;
          npc.position.y += Math.sin(climbRad) * npc.speedMs * stepDt;

          const distFromAp = Math.hypot(npc.position.x - rwy.centerX, npc.position.z - rwy.centerZ);
          if (distFromAp > 12500) {
            this._initNpcRole(npc, { initialDistM: 10500 + Math.random() * 3500 }, playerInfo);
          }
        } else if (npc.stage === 'rollout') {
          // Stop safely if an aircraft (e.g. player) is ahead on the runway
          const ahead = this._findNearestAhead(npc, rwy, playerInfo);
          if (ahead && ahead.onGround && ahead.gap < 360) {
            npc.speedMs = Math.max(0, npc.speedMs - 11.5 * stepDt);
            const maxAllowedAlong = ahead.along - QUEUE_SPACING_M;
            npc.distAlong = Math.min(npc.distAlong + npc.speedMs * stepDt, maxAllowedAlong);
            npc.phaseLabel = '跑道让行';
            if (npc.speedMs <= 0.5) {
              npc.stageTimer += stepDt;
              if (npc.stageTimer > 4.0) {
                this._initNpcRole(npc, { initialDistM: 10500 + Math.random() * 3500 }, playerInfo);
              }
            }
          } else {
            npc.speedMs = Math.max(8, npc.speedMs - 5.2 * stepDt);
            npc.distAlong += npc.speedMs * stepDt;
            npc.phaseLabel = '着陆滑跑';
          }
          npc.pitchDeg = Math.max(0, npc.pitchDeg - 4 * stepDt);
          npc.position.set(
            rwy.leX + rwy.dir.x * npc.distAlong,
            rwyY,
            rwy.leZ + rwy.dir.z * npc.distAlong,
          );
          if (npc.distAlong >= rwy.lengthM - 250 || (npc.speedMs <= 9 && npc.phaseLabel === '着陆滑跑')) {
            // Recycle into a fresh incoming arrival!
            this._initNpcRole(npc, { initialDistM: 10500 + Math.random() * 3500 }, playerInfo);
          }
        }
      } else if (npc.role === 'takeoff') {
        if (npc.stage === 'hold') {
          npc.headingDeg = rwy.headingDeg;
          npc.rollDeg = 0;
          npc.pitchDeg = Math.max(0, npc.pitchDeg - 5 * stepDt);
          npc.gearPos = 1;
          npc.rtoBraking = false;

          const ahead = this._findNearestAhead(npc, rwy, playerInfo);
          // Target along position: either standard lineup point OR strictly QUEUE_SPACING_M behind the aircraft ahead
          const maxQueueAlong =
            ahead && ahead.onGround
              ? Math.min(TAKEOFF_LINEUP_ALONG_M, ahead.along - QUEUE_SPACING_M)
              : TAKEOFF_LINEUP_ALONG_M;

          const distToTarget = maxQueueAlong - npc.distAlong;
          if (distToTarget > 2.5) {
            // Smoothly taxi forward in the departure queue to close up spacing
            const desiredTaxiSpd = clamp(distToTarget * 0.28, 1.5, 11.0);
            npc.speedMs += clamp(desiredTaxiSpd - npc.speedMs, -4.5 * stepDt, 2.6 * stepDt);
            npc.distAlong = Math.min(maxQueueAlong, npc.distAlong + npc.speedMs * stepDt);
            npc.holdClearTimer = 0;
            npc.phaseLabel = '排队滑行';
          } else {
            // Hold position firmly behind aircraft ahead (or at lineup threshold)
            npc.speedMs = Math.max(0, npc.speedMs - 6.0 * stepDt);
            npc.distAlong = Math.min(npc.distAlong + npc.speedMs * stepDt, maxQueueAlong);

            const isFrontOfQueue =
              npc.distAlong >= TAKEOFF_LINEUP_ALONG_M - 8 &&
              (!ahead || !ahead.onGround || ahead.gap > 1350);

            if (isFrontOfQueue && this._isRunwayClearForTakeoff(npc, rwy, playerInfo)) {
              npc.holdClearTimer += stepDt;
              npc.phaseLabel = '获准起飞';
              if (npc.holdClearTimer >= 2.0) {
                npc.stage = 'roll';
                npc.holdClearTimer = 0;
                npc.phaseLabel = '跑道起飞';
              }
            } else {
              npc.holdClearTimer = 0;
              npc.phaseLabel = '排队等待起飞';
            }
          }

          npc.position.set(
            rwy.leX + rwy.dir.x * npc.distAlong,
            rwyY,
            rwy.leZ + rwy.dir.z * npc.distAlong,
          );
        } else if (npc.stage === 'roll') {
          npc.headingDeg = rwy.headingDeg;
          npc.rollDeg = 0;
          npc.gearPos = 1;

          // Hard real-time safety check: NEVER accelerate through a player or NPC ahead on the runway!
          const ahead = this._findNearestAhead(npc, rwy, playerInfo);
          const blockedAhead = ahead && ahead.onGround && ahead.gap < 620;

          if (blockedAhead) {
            if (npc.speedMs < 56) {
              // Rejected Takeoff (RTO): hard braking back into runway queue
              npc.rtoBraking = true;
              npc.speedMs = Math.max(0, npc.speedMs - 11.0 * stepDt);
              const maxAllowed = ahead.along - QUEUE_SPACING_M;
              npc.distAlong = Math.min(npc.distAlong + npc.speedMs * stepDt, maxAllowed);
              npc.pitchDeg = Math.max(0, npc.pitchDeg - 6 * stepDt);
              npc.phaseLabel = '中断起飞·排队';
              if (npc.speedMs <= 6) {
                npc.stage = 'hold';
                npc.holdClearTimer = 0;
                npc.rtoBraking = false;
                npc.phaseLabel = '排队等待起飞';
              }
            } else if (ahead.gap < 420) {
              // Already above V1 speed: rotate early to clear overhead safely
              npc.stage = 'climb';
              npc.stageTimer = 0;
              npc.pitchDeg = 12;
              npc.rtoBraking = false;
              npc.phaseLabel = '起飞爬升';
            } else {
              npc.rtoBraking = false;
              npc.speedMs = Math.min(84, npc.speedMs + 3.6 * stepDt);
              npc.distAlong += npc.speedMs * stepDt;
            }
          } else {
            npc.rtoBraking = false;
            npc.speedMs = Math.min(84, npc.speedMs + 3.6 * stepDt);
            npc.distAlong += npc.speedMs * stepDt;
            npc.phaseLabel = '跑道起飞';
            // Rotate at 68 m/s
            if (npc.speedMs > 68) {
              npc.pitchDeg = Math.min(11, npc.pitchDeg + 4.5 * stepDt);
            }
            if (npc.speedMs >= 78 || npc.distAlong >= rwy.lengthM * 0.62) {
              npc.stage = 'climb';
              npc.stageTimer = 0;
              npc.phaseLabel = '起飞爬升';
            }
          }

          npc.position.set(
            rwy.leX + rwy.dir.x * npc.distAlong,
            rwyY,
            rwy.leZ + rwy.dir.z * npc.distAlong,
          );
        } else if (npc.stage === 'climb') {
          npc.stageTimer += stepDt;
          npc.speedMs = Math.min(155, npc.speedMs + 2.8 * stepDt);
          npc.pitchDeg = 10.5;
          npc.gearPos = Math.max(0, npc.gearPos - 0.3 * stepDt);
          // After 30 seconds of climb, execute a smooth departure turn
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

          // Once climbed far from airport (>18km), cycle into the runway takeoff queue (never clipping!)
          const distFromAp = Math.hypot(npc.position.x - rwy.centerX, npc.position.z - rwy.centerZ);
          if (distFromAp > 18000) {
            this._enqueueTakeoffNpc(npc, playerInfo);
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
      const isGroundTakeoff = isTakeoff && (npc.stage === 'hold' || npc.stage === 'roll');
      AircraftModelLoader.updateVisuals(npc.mesh, this.elapsed, {
        dt: stepDt,
        gearPos: npc.gearPos,
        groundSpeedMs: npc.speedMs,
        onGround: isRollout || isGroundTakeoff,
        lightsBoost: isNightOrDusk,
        timeOfDay: envMeta?.timeOfDay ?? (isNightOrDusk ? 'night' : 'day'),
        weather: envMeta?.weather ?? 'clear',
        solarElevationDeg: envMeta?.solarElevationDeg ?? null,
        cockpitLightOn: isRollout || isGroundTakeoff,
        flapAngleDeg: isApproach || isRollout ? 30 : isGroundTakeoff ? 15 : 0,
        speedbrakePos: isRollout || npc.rtoBraking ? 1 : 0,
        reversePos: isRollout || npc.rtoBraking ? 1 : 0,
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
