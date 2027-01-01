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

// Minimum nose-to-nose separation on the parallel taxiway departure queue (clears two A380s + jet blast gap)
const QUEUE_SPACING_M = 138;
// Standard takeoff lineup point along runway (matches player takeoff position ~135m)
const TAKEOFF_LINEUP_ALONG_M = 125;
// Flagship custom-built hub airports whose midfield taxiways sit toward local (0, 0)
const FLAGSHIP_HUB_ICAOS = new Set([
  'ZBAA', 'ZBAD', 'OMDB', 'VHHH', 'ZUTF', 'RJTT', 'WSSS', 'KSFO', 'KLAX',
]);

/**
 * Manages a live fleet of NPC aircraft concentrated around the active airport:
 * - Active Takeoff NPCs wait OFF the active runway on the parallel taxiway (`taxi_hold`)
 *   and only taxi onto the runway (`lineup` -> `roll` -> `climb`) when both the runway and
 *   final approach corridor are clear of the player and other traffic.
 * - Whenever the player is taking off, rolling out, or on approach/landing for a runway
 *   (from either LE or HE end), that runway is strictly cleared for the player:
 *   departing NPCs hold on the parallel taxiway (or vacate immediately if lining up/slow),
 *   rolling-out arrivals vacate swiftly onto the parallel taxiway, and approaching arrivals
 *   execute an early ATC Go-Around banking clear of the centerline.
 * - Airport traffic pattern / holding circuits & regional enroute traffic.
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
    this.airportIcao = '';
    this.airportType = 'medium_airport';
    this.terminalSide = 1;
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

  /** Computes the matching parallel concrete taxiway side & lateral offset built by AirportBuilder. */
  _getTaxiwayGeometry(rwy) {
    const isFlagshipHub = FLAGSHIP_HUB_ICAOS.has(this.airportIcao);
    const isLarge = this.airportType === 'large_airport' || isFlagshipHub;
    const offset = isLarge
      ? (rwy.widthM || 45) * 0.5 + 155
      : (rwy.widthM || 45) * 0.5 + (rwy.lengthM < 1200 ? 55 : 115);

    let side = this.terminalSide || 1;
    if (isFlagshipHub) {
      const toCenterDot = -rwy.centerX * rwy.right.x - rwy.centerZ * rwy.right.z;
      if (Math.abs(toCenterDot) > 150) {
        side = toCenterDot >= 0 ? 1 : -1;
      }
    }
    return { side, offset };
  }

  /** Sets an NPC's world position from runway-local `(along, across, y)` coordinates. */
  _setNpcRunwayCoords(npc, rwy, along, across, y) {
    npc.distAlong = along;
    npc.across = across;
    npc.position.set(
      rwy.leX + rwy.dir.x * along + rwy.right.x * across,
      y,
      rwy.leZ + rwy.dir.z * along + rwy.right.z * across,
    );
  }

  /** Smoothly rotates heading toward `targetDeg` at up to `maxDegPerSec`. */
  _turnHeadingToward(curDeg, targetDeg, maxDegPerSec, dt) {
    const diff = shortestAngleDiffDeg(targetDeg, curDeg);
    return normalizeHeadingDeg(curDeg + clamp(diff, -maxDegPerSec * dt, maxDegPerSec * dt));
  }

  /** Returns true if a given aircraft position is occupying or hovering low over the runway corridor. */
  _isOnRunwayCorridor(pos, rwy, { minAlong = -160, maxAlongExtra = 450, maxAgl = 55, lateralPad = 58 } = {}) {
    if (!pos || !rwy) return false;
    const { along, across, agl } = this._projectOntoRunway(pos, rwy);
    const halfCorridor = Math.max((rwy.widthM || 45) * 0.95, lateralPad);
    return agl < maxAgl && Math.abs(across) <= halfCorridor && along >= minAlong && along <= rwy.lengthM + maxAlongExtra;
  }

  /**
   * Returns true whenever the player is actively taking off, rolling out, or approaching/landing
   * on `rwy` (from either the LE or opposite HE end), granting full ATC runway clearance.
   */
  _isPlayerUsingRunway(rwy, playerInfo) {
    if (!rwy || !playerInfo?.position) return false;
    const p = this._projectOntoRunway(playerInfo.position, rwy);
    const rwyStripHalf = Math.max((rwy.widthM || 45) * 1.85, 115);

    // 1. Player on the runway / takeoff roll / landing rollout / low initial climb-out
    if (
      (playerInfo.onGround || p.agl < 165) &&
      Math.abs(p.across) <= rwyStripHalf &&
      p.along >= -550 &&
      p.along <= rwy.lengthM + 1650
    ) {
      return true;
    }

    // 2. Player on approach / base-to-final / short final for LE end OR opposite HE end
    const hasHeading = Number.isFinite(playerInfo.headingDeg);
    if (p.agl < 850) {
      // Approaching LE threshold (from along < 0)
      if (p.along >= -11500 && p.along <= 550) {
        const funnelHalf = Math.max(460, Math.abs(Math.min(0, p.along)) * 0.3 + 320);
        const alignedLe = !hasHeading || Math.abs(shortestAngleDiffDeg(playerInfo.headingDeg, rwy.headingDeg)) < 88;
        if (Math.abs(p.across) <= funnelHalf && alignedLe) {
          return true;
        }
      }
      // Approaching opposite HE threshold (from along > rwy.lengthM)
      if (p.along >= rwy.lengthM - 550 && p.along <= rwy.lengthM + 11500) {
        const distBehindHe = Math.max(0, p.along - rwy.lengthM);
        const funnelHalf = Math.max(460, distBehindHe * 0.3 + 320);
        const alignedHe =
          !hasHeading || Math.abs(shortestAngleDiffDeg(playerInfo.headingDeg, rwy.reverseHeadingDeg)) < 88;
        if (Math.abs(p.across) <= funnelHalf && alignedHe) {
          return true;
        }
      }
    }

    // 3. Explicit active scenario / landing guidance targeting this runway while in airport traffic pattern
    const rwyIdx = this.runways.indexOf(rwy);
    const isTargetRwy =
      (playerInfo.guidanceRunwayId && playerInfo.guidanceRunwayId === rwy.id) ||
      (rwyIdx >= 0 && rwyIdx === playerInfo.activeRunwayIndex);
    if (isTargetRwy) {
      const distFromRwyCenter = Math.hypot(
        playerInfo.position.x - rwy.centerX,
        playerInfo.position.z - rwy.centerZ,
      );
      if (playerInfo.scenario === 'approach' && distFromRwyCenter < 15500 && p.agl < 1250) {
        return true;
      }
      if (playerInfo.scenario === 'takeoff' && distFromRwyCenter < 3200 && (playerInfo.onGround || p.agl < 220)) {
        return true;
      }
      if (playerInfo.guidanceRunwayId === rwy.id && distFromRwyCenter < 14000 && p.agl < 1100) {
        return true;
      }
    }

    return false;
  }

  /** Picks a runway not currently protected by the player (if one exists at this airport). */
  _pickClearAlternateRunway(preferredRwy, playerInfo) {
    if (this.runways.length <= 1) return preferredRwy;
    for (const candidate of this.runways) {
      if (candidate !== preferredRwy && !this._isPlayerUsingRunway(candidate, playerInfo)) {
        return candidate;
      }
    }
    return preferredRwy;
  }

  /**
   * Collects all ground/low-altitude aircraft currently occupying `rwy` pavement/corridor (player + other NPCs),
   * excluding NPCs parked safely off-runway on the parallel taxiway.
   */
  _getRunwayOccupants(rwy, playerInfo, selfNpc = null) {
    const list = [];
    const halfCorridor = Math.max((rwy.widthM || 45) * 1.15, 65);

    if (playerInfo?.position) {
      const p = this._projectOntoRunway(playerInfo.position, rwy);
      const isRelevant =
        (playerInfo.onGround || p.agl < 130) &&
        Math.abs(p.across) <= halfCorridor &&
        p.along >= -350 &&
        p.along <= rwy.lengthM + 900;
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
      if (other.stage === 'taxi_hold' || other.stage === 'taxi_clear') continue;
      const p = this._projectOntoRunway(other.position, rwy);
      const isGroundStage =
        other.stage === 'lineup' ||
        other.stage === 'roll' ||
        other.stage === 'rollout' ||
        other.stage === 'vacate' ||
        other.stage === 'vacate_to_hold';
      const isLowAir =
        (other.stage === 'climb' || other.stage === 'go_around') &&
        p.agl < 120 &&
        p.along <= rwy.lengthM + 750;
      if (
        (isGroundStage || isLowAir) &&
        Math.abs(p.across) <= halfCorridor &&
        p.along >= -500 &&
        p.along <= rwy.lengthM + 850
      ) {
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
   * Finds the nearest aircraft directly ahead of `npc` on the same runway pavement (including the player).
   */
  _findNearestAhead(npc, rwy, playerInfo) {
    const occupants = this._getRunwayOccupants(rwy, playerInfo, npc);
    let nearest = null;
    for (const occ of occupants) {
      if (occ.along >= npc.distAlong - 25) {
        if (!nearest || occ.along < nearest.along) {
          nearest = { ...occ, gap: occ.along - npc.distAlong };
        }
      }
    }
    return nearest;
  }

  /**
   * Returns the desired parallel-taxiway `along` slot for `npc` so waiting takeoff aircraft
   * queue cleanly nose-to-tail along the parallel taxiway without ever overlapping.
   */
  _computeTaxiHoldTargetAlong(npc, rwy) {
    const frontAlong = Math.min(TAKEOFF_LINEUP_ALONG_M, rwy.lengthM * 0.14);
    const waiting = this.npcs
      .filter((other) => other.rwy === rwy && other.role === 'takeoff' && other.stage === 'taxi_hold')
      .sort((a, b) => a.distAlong - b.distAlong || a.id - b.id);
    const idx = waiting.indexOf(npc);
    const slot = idx >= 0 ? idx : waiting.length;
    return clamp(frontAlong + slot * QUEUE_SPACING_M, frontAlong, Math.max(frontAlong, rwy.lengthM * 0.84));
  }

  /** Checks whether `rwy` is completely clear for `npc` (at front of taxiway queue) to enter and take off. */
  _isRunwayClearForTakeoff(npc, rwy, playerInfo) {
    // Hard ATC priority: NEVER enter a runway while the player is taking off or landing/approaching!
    if (this._isPlayerUsingRunway(rwy, playerInfo)) {
      return false;
    }

    const occupants = this._getRunwayOccupants(rwy, playerInfo, npc);
    for (const occ of occupants) {
      if (occ.along >= -200 && occ.along <= rwy.lengthM + 700) {
        if (!occ.onGround && occ.agl >= 48 && occ.along >= 1500) {
          continue;
        }
        return false;
      }
    }

    // Hold on taxiway if another takeoff NPC is already lining up for this runway
    for (const other of this.npcs) {
      if (other === npc || other.rwy !== rwy) continue;
      if (other.stage === 'lineup' || other.stage === 'roll' || other.stage === 'rollout' || other.stage === 'vacate') {
        return false;
      }
      if (other.role === 'landing' && other.stage === 'approach') {
        const distToThresh = 320 - other.distAlong;
        if (distToThresh > -200 && distToThresh < 2600) {
          return false;
        }
      }
    }

    return true;
  }

  /** Checks whether `rwy` is occupied or reserved by the player or another NPC (triggers Go-Around). */
  _isRunwayOccupiedForLanding(landingNpc, rwy, playerInfo) {
    if (this._isPlayerUsingRunway(rwy, playerInfo)) {
      return true;
    }
    if (
      playerInfo?.position &&
      this._isOnRunwayCorridor(playerInfo.position, rwy, {
        minAlong: -160,
        maxAlongExtra: 220,
        maxAgl: 65,
        lateralPad: 68,
      })
    ) {
      return true;
    }

    for (const other of this.npcs) {
      if (other === landingNpc || other.rwy !== rwy) continue;
      if (
        other.stage === 'lineup' ||
        other.stage === 'roll' ||
        other.stage === 'rollout' ||
        other.stage === 'vacate' ||
        other.stage === 'vacate_to_hold'
      ) {
        // Only counts as occupying if still within the runway safety strip
        const p = this._projectOntoRunway(other.position, rwy);
        if (Math.abs(p.across) <= Math.max((rwy.widthM || 45) * 1.15, 65)) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Places a takeoff NPC cleanly OFF the active runway on the parallel taxiway (`stage = 'taxi_hold'`)
   * so the runway remains completely clear until ATC grants takeoff clearance.
   */
  _enqueueTakeoffNpc(npc) {
    const rwy = npc.rwy;
    const rwyY = this.baseElevM + 0.35;
    const { side, offset } = this._getTaxiwayGeometry(rwy);
    const frontAlong = Math.min(TAKEOFF_LINEUP_ALONG_M, rwy.lengthM * 0.14);

    // Find the furthest-back aircraft already holding on this runway's parallel taxiway
    let backMostAlong = frontAlong - QUEUE_SPACING_M;
    for (const other of this.npcs) {
      if (other === npc || other.rwy !== rwy || other.role !== 'takeoff') continue;
      if (other.stage === 'taxi_hold') {
        backMostAlong = Math.max(backMostAlong, other.distAlong);
      }
    }

    const spawnAlong = clamp(
      backMostAlong + QUEUE_SPACING_M,
      frontAlong,
      Math.max(frontAlong, rwy.lengthM * 0.84),
    );

    npc.stage = 'taxi_hold';
    npc.speedMs = 0;
    npc.pitchDeg = 0;
    npc.rollDeg = 0;
    // Aligned along the parallel taxiway facing toward the takeoff threshold connector
    npc.headingDeg = rwy.reverseHeadingDeg;
    npc.gearPos = 1;
    npc.holdClearTimer = 0;
    npc.stageTimer = 0;
    npc.rtoBraking = false;
    npc.phaseLabel = '滑行道等待';
    this._setNpcRunwayCoords(npc, rwy, spawnAlong, side * offset, rwyY);
  }

  /**
   * Rebuilds NPC traffic centered around the selected airport & its runways.
   */
  async setupForAirport(airport, runwaysLocal, baseElevM, playerRunwayIndex = 0, playerInfo = null) {
    this.clear();
    this.runways = runwaysLocal;
    this.baseElevM = baseElevM;
    this.airportIcao = airport?.icao || '';
    this.airportType = airport?.type || 'medium_airport';
    this.terminalSide = airport?.terminalSide ?? 1;

    const rwyCount = runwaysLocal.length;
    const isMajor = airport.type === 'large_airport';
    const playerRwyIdx = clamp(playerRunwayIndex || 0, 0, Math.max(0, rwyCount - 1));

    // Alternate runways (not the player's active runway) for parallel operations
    const altRunwayIndices = [];
    for (let i = 0; i < rwyCount; i++) {
      if (i !== playerRwyIdx) altRunwayIndices.push(i);
    }

    const plans = [];

    // 3-4 arriving/landing aircraft at staggered distances on 3° approach glideslope
    const landingCount = isMajor ? 4 : 3;
    for (let i = 0; i < landingCount; i++) {
      const rwyIdx = altRunwayIndices.length > 0 ? altRunwayIndices[i % altRunwayIndices.length] : playerRwyIdx;
      // On single-runway airports, keep arrivals well out (>= 9.5 km) so they never conflict with player spawn
      const baseDist = rwyIdx === playerRwyIdx ? 9600 : 2200;
      plans.push({
        role: 'landing',
        rwyIdx,
        initialDistM: baseDist + i * 3200,
      });
    }

    // 3-4 departing aircraft:
    // Put 1-2 respectfully waiting OFF-RUNWAY on the parallel taxiway (`taxi_hold`) on player's runway,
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
        initialProgress:
          rwyIdx === playerRwyIdx
            ? i === 0
              ? 0 // Starts waiting safely on the parallel taxiway!
              : 0.48 + i * 0.22 // Already well climbed out far downrange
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
              stage: 'init',
              stageTimer: 0,
              holdClearTimer: 0,
              rtoBraking: false,
              distAlong: 0,
              across: 0,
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

    for (const item of created) {
      if (!item) continue;
      this.npcs.push(item.npc);
      this._initNpcRole(item.npc, item.plan, playerInfo);
      this._applyNpcPose(item.npc);
    }

    // Enforce clean separation on initial deploy as well
    if (playerInfo) {
      this.ensureSafeSeparationFromPlayer(playerInfo);
    }
  }

  /**
   * Immediately clears any NPCs off the player's active takeoff/landing runway upon scenario
   * deployment or reset, moving departing aircraft to the parallel taxiway (`taxi_hold`) and
   * clearing arriving traffic away from the runway and final approach path.
   */
  ensureSafeSeparationFromPlayer(playerInfo) {
    if (!playerInfo?.position) return;

    for (const npc of this.npcs) {
      if (npc.role === 'circuit' || npc.role === 'enroute') continue;
      const rwy = npc.rwy;
      if (!rwy || !this._isPlayerUsingRunway(rwy, playerInfo)) continue;

      if (npc.role === 'takeoff') {
        if (npc.stage === 'lineup' || npc.stage === 'roll' || npc.stage === 'vacate_to_hold') {
          this._enqueueTakeoffNpc(npc);
          this._applyNpcPose(npc);
        } else if (npc.stage === 'climb') {
          // Push low departing NPCs well downrange so they never sit in front of the player's nose
          const p = this._projectOntoRunway(npc.position, rwy);
          if (p.along < rwy.lengthM + 4500) {
            const climbDist = 6500;
            const rwyY = this.baseElevM + 0.35;
            npc.distAlong = rwy.lengthM * 0.55 + climbDist;
            npc.across = 0;
            npc.speedMs = 132;
            npc.gearPos = 0;
            npc.position.set(
              rwy.leX + rwy.dir.x * npc.distAlong,
              rwyY + climbDist * Math.tan(7.5 * DEG2RAD),
              rwy.leZ + rwy.dir.z * npc.distAlong,
            );
            this._applyNpcPose(npc);
          }
        }
      } else if (npc.role === 'landing') {
        // Redirect to an alternate runway if available, otherwise reset to distant approach well clear of player
        const altRwy = this._pickClearAlternateRunway(rwy, playerInfo);
        if (altRwy !== rwy) {
          npc.rwy = altRwy;
          this._initNpcRole(npc, { initialDistM: 4500 + Math.random() * 4500 }, playerInfo);
          this._applyNpcPose(npc);
        } else if (
          npc.stage === 'rollout' ||
          npc.stage === 'vacate' ||
          (npc.stage === 'approach' && 320 - npc.distAlong < 11500)
        ) {
          this._initNpcRole(npc, { initialDistM: 12500 + Math.random() * 3500 }, playerInfo);
          this._applyNpcPose(npc);
        }
      }
    }
  }

  _initNpcRole(npc, plan = {}, playerInfo = null) {
    const rwy = npc.rwy;
    const rwyY = this.baseElevM + 0.35;

    if (npc.role === 'landing') {
      const distOut = plan.initialDistM ?? 10500 + Math.random() * 3500;
      const glideTan = Math.tan(3.0 * DEG2RAD);
      const touchdownOffset = 320;
      const along = touchdownOffset - distOut;
      npc.distAlong = along;
      npc.across = 0;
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
      npc.rollDeg = 0;
      npc.rtoBraking = false;
      npc.holdClearTimer = 0;

      if (prog < 0.32) {
        // Always start ground departing aircraft cleanly on the parallel taxiway!
        this._enqueueTakeoffNpc(npc);
      } else {
        npc.stage = 'climb';
        npc.stageTimer = 0;
        npc.headingDeg = rwy.headingDeg;
        const climbDist = (prog - 0.22) * 14000;
        npc.distAlong = rwy.lengthM * 0.55 + climbDist;
        npc.across = 0;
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
      const playerUsingRwy = rwy ? this._isPlayerUsingRunway(rwy, playerInfo) : false;

      if (npc.role === 'landing') {
        if (npc.stage === 'approach') {
          const touchdownOffset = 320;
          const distToTd = touchdownOffset - npc.distAlong;
          npc.speedMs = clamp(66 + distToTd * 0.0025, 65, 84);
          npc.distAlong += npc.speedMs * stepDt;
          const remain = touchdownOffset - npc.distAlong;
          const glideY = rwyY + Math.max(0, remain * Math.tan(3.0 * DEG2RAD));

          // Early ATC Go-Around whenever the player is taking off or approaching/landing on this runway,
          // or standard short-final Go-Around if another NPC occupies the runway.
          const goAroundTrigger =
            (playerUsingRwy && remain < 6800 && remain > 25) ||
            (!playerUsingRwy && remain < 1650 && remain > 120 && this._isRunwayOccupiedForLanding(npc, rwy, playerInfo));

          if (goAroundTrigger) {
            npc.stage = 'go_around';
            npc.stageTimer = 0;
            npc.phaseLabel = playerUsingRwy ? '让行复飞' : '跑道占用·复飞';
          } else {
            const flareBlend = clamp(1 - (glideY - rwyY) / 25, 0, 1);
            npc.pitchDeg = 1.0 + flareBlend * 4.5;
            npc.rollDeg = 0;
            npc.headingDeg = rwy.headingDeg;
            npc.gearPos = 1;
            npc.phaseLabel = remain < 1800 ? '短五边着陆' : '五边进近';
            this._setNpcRunwayCoords(npc, rwy, npc.distAlong, 0, glideY);
            if (npc.distAlong >= touchdownOffset) {
              npc.stage = 'rollout';
              npc.stageTimer = 0;
              npc.phaseLabel = '着陆滑跑';
            }
          }
        } else if (npc.stage === 'go_around') {
          npc.stageTimer += stepDt;
          npc.speedMs = Math.min(138, npc.speedMs + 5.2 * stepDt);
          npc.pitchDeg += (12.0 - npc.pitchDeg) * clamp(stepDt * 3.0, 0, 1);
          if (npc.stageTimer > 3.0) {
            npc.gearPos = Math.max(0, npc.gearPos - 0.35 * stepDt);
          }
          // Sidestep / bank gently away from runway centerline immediately so arriving NPC clears player's corridor
          const { side } = this._getTaxiwayGeometry(rwy);
          let turnRate = 0;
          if (npc.stageTimer > 1.5 && npc.stageTimer < 11) {
            turnRate = side * 2.4;
            npc.rollDeg += (turnRate * 6.5 - npc.rollDeg) * clamp(stepDt * 2.4, 0, 1);
          } else if (npc.stageTimer >= 16 && npc.stageTimer < 42) {
            turnRate = (npc.id % 2 === 0 ? 1 : -1) * 2.6;
            npc.rollDeg += (turnRate * 7 - npc.rollDeg) * clamp(stepDt * 2.2, 0, 1);
          } else {
            npc.rollDeg *= Math.max(0, 1 - 2 * stepDt);
          }
          npc.headingDeg = normalizeHeadingDeg(npc.headingDeg + turnRate * stepDt);
          const hRad = npc.headingDeg * DEG2RAD;
          const climbRad = 9.0 * DEG2RAD;
          npc.position.x += Math.sin(hRad) * Math.cos(climbRad) * npc.speedMs * stepDt;
          npc.position.z += -Math.cos(hRad) * Math.cos(climbRad) * npc.speedMs * stepDt;
          npc.position.y += Math.sin(climbRad) * npc.speedMs * stepDt;

          const distFromAp = Math.hypot(npc.position.x - rwy.centerX, npc.position.z - rwy.centerZ);
          if (distFromAp > 12500) {
            npc.rwy = this._pickClearAlternateRunway(rwy, playerInfo);
            this._initNpcRole(npc, { initialDistM: 11000 + Math.random() * 3500 }, playerInfo);
          }
        } else if (npc.stage === 'rollout') {
          npc.pitchDeg = Math.max(0, npc.pitchDeg - 4 * stepDt);
          npc.rollDeg = 0;
          npc.headingDeg = rwy.headingDeg;

          // If the player is now taking off/approaching this runway, immediately vacate onto parallel taxiway!
          if (playerUsingRwy) {
            npc.stage = 'vacate';
            npc.stageTimer = 0;
            npc.phaseLabel = '让行滑离跑道';
          } else {
            const ahead = this._findNearestAhead(npc, rwy, playerInfo);
            if (ahead && ahead.onGround && ahead.gap < 360) {
              npc.speedMs = Math.max(0, npc.speedMs - 11.5 * stepDt);
              npc.stage = 'vacate';
              npc.stageTimer = 0;
              npc.phaseLabel = '让行滑离跑道';
            } else {
              npc.speedMs = Math.max(14, npc.speedMs - 5.2 * stepDt);
              npc.distAlong += npc.speedMs * stepDt;
              npc.phaseLabel = '着陆滑跑';
              if (npc.distAlong >= rwy.lengthM * 0.6 || npc.speedMs <= 20) {
                npc.stage = 'vacate';
                npc.stageTimer = 0;
                npc.phaseLabel = '滑离跑道';
              }
            }
          }
          this._setNpcRunwayCoords(npc, rwy, npc.distAlong, npc.across || 0, rwyY);
        } else if (npc.stage === 'vacate') {
          const { side, offset } = this._getTaxiwayGeometry(rwy);
          const targetAcross = side * offset;
          const remainAcross = targetAcross - npc.across;
          const latSpeed = playerUsingRwy ? 22.0 : 12.5;
          const stepAcross = clamp(remainAcross, -latSpeed * stepDt, latSpeed * stepDt);
          const fwdSpeed = playerUsingRwy ? 7.0 : 8.5;

          npc.across += stepAcross;
          npc.distAlong = clamp(npc.distAlong + fwdSpeed * stepDt, 0, rwy.lengthM - 80);
          npc.speedMs = Math.hypot(stepAcross / Math.max(stepDt, 1e-4), fwdSpeed);
          npc.pitchDeg = Math.max(0, npc.pitchDeg - 5 * stepDt);
          npc.rollDeg = 0;

          const desiredHdg =
            Math.abs(remainAcross) > 22
              ? normalizeHeadingDeg(rwy.headingDeg + side * 60)
              : rwy.headingDeg;
          npc.headingDeg = this._turnHeadingToward(npc.headingDeg, desiredHdg, 42, stepDt);
          npc.phaseLabel = playerUsingRwy ? '让行滑离跑道' : '滑离跑道';
          this._setNpcRunwayCoords(npc, rwy, npc.distAlong, npc.across, rwyY);

          if (Math.abs(targetAcross - npc.across) < 3.0) {
            npc.across = targetAcross;
            npc.stage = 'taxi_clear';
            npc.stageTimer = 0;
            npc.phaseLabel = '滑行道滑行';
          }
        } else if (npc.stage === 'taxi_clear') {
          const { side, offset } = this._getTaxiwayGeometry(rwy);
          npc.stageTimer += stepDt;
          npc.speedMs = 9.0;
          npc.headingDeg = this._turnHeadingToward(npc.headingDeg, rwy.headingDeg, 35, stepDt);
          npc.distAlong = Math.min(rwy.lengthM - 60, npc.distAlong + npc.speedMs * stepDt);
          npc.phaseLabel = '滑行道滑行';
          this._setNpcRunwayCoords(npc, rwy, npc.distAlong, side * offset, rwyY);

          if (npc.stageTimer > 7.5 || npc.distAlong >= rwy.lengthM - 80) {
            npc.rwy = this._pickClearAlternateRunway(rwy, playerInfo);
            this._initNpcRole(npc, { initialDistM: 11000 + Math.random() * 3500 }, playerInfo);
          }
        }
      } else if (npc.role === 'takeoff') {
        if (npc.stage === 'taxi_hold') {
          const { side, offset } = this._getTaxiwayGeometry(rwy);
          const targetAcross = side * offset;
          const targetAlong = this._computeTaxiHoldTargetAlong(npc, rwy);

          npc.rollDeg = 0;
          npc.pitchDeg = Math.max(0, npc.pitchDeg - 5 * stepDt);
          npc.gearPos = 1;
          npc.rtoBraking = false;

          // Keep securely centered on parallel taxiway & maintain clean nose-to-tail slot spacing
          const alongDiff = npc.distAlong - targetAlong;
          if (Math.abs(alongDiff) > 2.5) {
            const desiredSpd = clamp(Math.abs(alongDiff) * 0.25, 1.8, 10.5);
            npc.speedMs += clamp(desiredSpd - npc.speedMs, -4.5 * stepDt, 2.5 * stepDt);
            const moveDir = alongDiff > 0 ? -1 : 1;
            const nextAlong = npc.distAlong + moveDir * npc.speedMs * stepDt;
            npc.distAlong = alongDiff > 0 ? Math.max(targetAlong, nextAlong) : Math.min(targetAlong, nextAlong);
            const taxiHdg = moveDir < 0 ? rwy.reverseHeadingDeg : rwy.headingDeg;
            npc.headingDeg = this._turnHeadingToward(npc.headingDeg, taxiHdg, 32, stepDt);
            npc.holdClearTimer = 0;
            npc.phaseLabel = '滑行道排队';
          } else {
            npc.speedMs = Math.max(0, npc.speedMs - 6.0 * stepDt);
            npc.distAlong = Math.max(targetAlong, npc.distAlong - npc.speedMs * stepDt);
            // Front waiting aircraft turns slightly / aligns along taxiway ready for connector turn-in
            const frontAlong = Math.min(TAKEOFF_LINEUP_ALONG_M, rwy.lengthM * 0.14);
            const isFrontOfQueue = npc.distAlong <= frontAlong + 8;
            const holdHdg = isFrontOfQueue
              ? normalizeHeadingDeg(rwy.headingDeg - side * 90)
              : rwy.reverseHeadingDeg;
            npc.headingDeg = this._turnHeadingToward(npc.headingDeg, holdHdg, 26, stepDt);

            if (isFrontOfQueue && this._isRunwayClearForTakeoff(npc, rwy, playerInfo)) {
              npc.holdClearTimer += stepDt;
              npc.phaseLabel = '获准进入跑道';
              if (npc.holdClearTimer >= 2.2) {
                npc.stage = 'lineup';
                npc.holdClearTimer = 0;
                npc.phaseLabel = '滑入跑道';
              }
            } else {
              npc.holdClearTimer = 0;
              npc.phaseLabel = playerUsingRwy ? '滑行道等待(让行)' : '滑行道等待';
            }
          }

          const acrossStep = clamp(targetAcross - npc.across, -8 * stepDt, 8 * stepDt);
          this._setNpcRunwayCoords(npc, rwy, npc.distAlong, npc.across + acrossStep, rwyY);
        } else if (npc.stage === 'lineup') {
          const { side } = this._getTaxiwayGeometry(rwy);
          npc.rollDeg = 0;
          npc.pitchDeg = 0;
          npc.gearPos = 1;
          npc.rtoBraking = false;

          // If player enters takeoff or approach/landing protection zone while NPC is taxiing onto runway,
          // abort lineup immediately and return to the parallel taxiway!
          if (playerUsingRwy) {
            npc.stage = 'vacate_to_hold';
            npc.holdClearTimer = 0;
            npc.phaseLabel = '让行退回滑行道';
          } else {
            const taxiSpd = 11.5;
            const stepAcross = clamp(-npc.across, -taxiSpd * stepDt, taxiSpd * stepDt);
            npc.across += stepAcross;
            const alongErr = TAKEOFF_LINEUP_ALONG_M - npc.distAlong;
            npc.distAlong += clamp(alongErr, -4 * stepDt, 4 * stepDt);
            npc.speedMs = Math.abs(stepAcross / Math.max(stepDt, 1e-4));

            const desiredHdg =
              Math.abs(npc.across) > 36
                ? normalizeHeadingDeg(rwy.headingDeg - side * 90)
                : rwy.headingDeg;
            npc.headingDeg = this._turnHeadingToward(npc.headingDeg, desiredHdg, 42, stepDt);
            npc.phaseLabel = '滑入跑道';
            this._setNpcRunwayCoords(npc, rwy, npc.distAlong, npc.across, rwyY);

            const hdgErr = Math.abs(shortestAngleDiffDeg(rwy.headingDeg, npc.headingDeg));
            if (Math.abs(npc.across) < 1.5 && hdgErr < 5) {
              npc.across = 0;
              npc.headingDeg = rwy.headingDeg;
              if (this._isRunwayClearForTakeoff(npc, rwy, playerInfo)) {
                npc.stage = 'roll';
                npc.holdClearTimer = 0;
                npc.phaseLabel = '跑道起飞';
              } else {
                npc.stage = 'vacate_to_hold';
                npc.phaseLabel = '让行退回滑行道';
              }
            }
          }
        } else if (npc.stage === 'vacate_to_hold') {
          const { side, offset } = this._getTaxiwayGeometry(rwy);
          const targetAcross = side * offset;
          const remainAcross = targetAcross - npc.across;
          const clearSpd = 20.0;
          const stepAcross = clamp(remainAcross, -clearSpd * stepDt, clearSpd * stepDt);
          npc.across += stepAcross;
          npc.speedMs = Math.max(0, npc.speedMs - 8.5 * stepDt);
          npc.distAlong = clamp(npc.distAlong + Math.min(npc.speedMs, 8) * stepDt, 0, rwy.lengthM - 120);
          npc.pitchDeg = Math.max(0, npc.pitchDeg - 6 * stepDt);
          npc.rollDeg = 0;
          npc.rtoBraking = npc.speedMs > 18;
          const vacateHdg =
            Math.abs(remainAcross) > 20
              ? normalizeHeadingDeg(rwy.headingDeg + side * 75)
              : rwy.reverseHeadingDeg;
          npc.headingDeg = this._turnHeadingToward(npc.headingDeg, vacateHdg, 48, stepDt);
          npc.phaseLabel = '让行滑离跑道';
          this._setNpcRunwayCoords(npc, rwy, npc.distAlong, npc.across, rwyY);

          if (Math.abs(targetAcross - npc.across) < 3.0) {
            npc.across = targetAcross;
            npc.speedMs = 0;
            npc.rtoBraking = false;
            npc.stage = 'taxi_hold';
            npc.holdClearTimer = 0;
            npc.phaseLabel = '滑行道等待';
          }
        } else if (npc.stage === 'roll') {
          npc.headingDeg = rwy.headingDeg;
          npc.rollDeg = 0;
          npc.gearPos = 1;

          const ahead = this._findNearestAhead(npc, rwy, playerInfo);
          const blockedAhead = (ahead && ahead.onGround && ahead.gap < 620) || playerUsingRwy;

          if (blockedAhead) {
            if (npc.speedMs < 48) {
              // Below V1: abort takeoff and vacate swiftly back onto the parallel taxiway
              npc.rtoBraking = true;
              npc.stage = 'vacate_to_hold';
              npc.phaseLabel = '中断起飞·滑离跑道';
            } else {
              // Past V1: rotate immediately and climb out to clear the runway ASAP
              npc.stage = 'climb';
              npc.stageTimer = 0;
              npc.pitchDeg = 12.5;
              npc.rtoBraking = false;
              npc.phaseLabel = '起飞爬升';
            }
          } else {
            npc.rtoBraking = false;
            npc.speedMs = Math.min(84, npc.speedMs + 3.6 * stepDt);
            npc.distAlong += npc.speedMs * stepDt;
            npc.phaseLabel = '跑道起飞';
            if (npc.speedMs > 68) {
              npc.pitchDeg = Math.min(11, npc.pitchDeg + 4.5 * stepDt);
            }
            if (npc.speedMs >= 78 || npc.distAlong >= rwy.lengthM * 0.62) {
              npc.stage = 'climb';
              npc.stageTimer = 0;
              npc.phaseLabel = '起飞爬升';
            }
          }

          this._setNpcRunwayCoords(npc, rwy, npc.distAlong, 0, rwyY);
        } else if (npc.stage === 'climb') {
          npc.stageTimer += stepDt;
          npc.speedMs = Math.min(155, npc.speedMs + 2.8 * stepDt);
          npc.pitchDeg = 10.5;
          npc.gearPos = Math.max(0, npc.gearPos - 0.3 * stepDt);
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

          // Once climbed far from airport (>18km), cycle cleanly back into the parallel taxiway queue
          const distFromAp = Math.hypot(npc.position.x - rwy.centerX, npc.position.z - rwy.centerZ);
          if (distFromAp > 18000) {
            this._enqueueTakeoffNpc(npc);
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
      const isGroundNpc =
        isRollout ||
        npc.stage === 'vacate' ||
        npc.stage === 'taxi_clear' ||
        npc.stage === 'taxi_hold' ||
        npc.stage === 'lineup' ||
        npc.stage === 'vacate_to_hold' ||
        npc.stage === 'roll';
      AircraftModelLoader.updateVisuals(npc.mesh, this.elapsed, {
        dt: stepDt,
        gearPos: npc.gearPos,
        groundSpeedMs: npc.speedMs,
        onGround: isGroundNpc,
        lightsBoost: isNightOrDusk,
        timeOfDay: envMeta?.timeOfDay ?? (isNightOrDusk ? 'night' : 'day'),
        weather: envMeta?.weather ?? 'clear',
        solarElevationDeg: envMeta?.solarElevationDeg ?? null,
        cockpitLightOn: isGroundNpc,
        flapAngleDeg: isApproach || isRollout ? 30 : isTakeoff && isGroundNpc ? 15 : 0,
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
