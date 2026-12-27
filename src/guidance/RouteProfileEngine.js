import tileIndexData from '../data/tile_index.json';
import {
  DEG2RAD,
  M_TO_FT,
  MS_TO_KT,
  clamp,
  latLonToTile,
  lerp,
} from '../world/geo.js';
import { haversineKmAndBearing } from '../ui/MissionPlannerUI.js';

const KM_PER_NM = 1.852;
const MAX_CACHED_ELEV_TILES = 48;

/**
 * Computes along-route offline terrain elevation profiles, Minimum Safe Altitudes (MSA),
 * Top of Descent (TOD) markers (3:1 glidepath rule + deceleration margin),
 * and live vertical profile polylines for Map, ND, AP/LNAV, and the Vertical Profile Strip.
 */
export class RouteProfileEngine {
  constructor() {
    this.availableTiles = new Map();
    for (const [zStr, list] of Object.entries(tileIndexData)) {
      this.availableTiles.set(Number(zStr), new Set(list));
    }
    this._tilePixelCache = new Map(); // "z/x/y" -> Uint8ClampedArray | null
    this._tileLoadPromises = new Map();
    this._canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    if (this._canvas) {
      this._canvas.width = 256;
      this._canvas.height = 256;
      this._ctx = this._canvas.getContext('2d', { willReadFrequently: true });
    }
    this._buildSeq = 0;
  }

  _hasOfflineTile(z, x, y) {
    const set = this.availableTiles.get(z);
    return Boolean(set && set.has(`${x}/${y}`));
  }

  _decodeTerrariumPixel(rgba, px, py) {
    const idx = (py * 256 + px) * 4;
    const r = rgba[idx];
    const g = rgba[idx + 1];
    const b = rgba[idx + 2];
    const elev = r * 256 + g + b / 256 - 32768;
    return Number.isFinite(elev) && elev > -150 && elev < 9000 ? elev : null;
  }

  async _getTilePixels(z, x, y, allowOnline = false) {
    const key = `${z}/${x}/${y}`;
    if (this._tilePixelCache.has(key)) {
      const val = this._tilePixelCache.get(key);
      // Touch LRU order
      this._tilePixelCache.delete(key);
      this._tilePixelCache.set(key, val);
      return val;
    }
    if (this._tileLoadPromises.has(key)) {
      return this._tileLoadPromises.get(key);
    }

    const hasOffline = this._hasOfflineTile(z, x, y);
    const canStream = allowOnline && (typeof navigator === 'undefined' || navigator.onLine !== false);
    if (!hasOffline && !canStream) {
      return null;
    }

    const url = hasOffline
      ? `./terrain/elevation/${z}/${x}/${y}.png`
      : `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;

    const promise = new Promise((resolve) => {
      if (!this._ctx) {
        resolve(null);
        return;
      }
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          this._ctx.clearRect(0, 0, 256, 256);
          this._ctx.drawImage(img, 0, 0, 256, 256);
          const data = this._ctx.getImageData(0, 0, 256, 256).data;
          const copy = new Uint8ClampedArray(data);
          this._tilePixelCache.set(key, copy);
          if (this._tilePixelCache.size > MAX_CACHED_ELEV_TILES) {
            const oldestKey = this._tilePixelCache.keys().next().value;
            this._tilePixelCache.delete(oldestKey);
          }
          resolve(copy);
        } catch (_) {
          resolve(null);
        }
      };
      img.onerror = () => {
        resolve(null);
      };
      img.src = url;
    }).finally(() => {
      this._tileLoadPromises.delete(key);
    });

    this._tileLoadPromises.set(key, promise);
    return promise;
  }

  /** Fast Terrarium elevation lookup at (lat, lon) preferring regional offline tiles (z=10..6). */
  async sampleElevationM(lat, lon) {
    const preferredZooms = [10, 9, 8, 11, 12, 7, 6];
    for (const z of preferredZooms) {
      const t = latLonToTile(lat, lon, z);
      if (!this._hasOfflineTile(z, t.x, t.y)) continue;
      const pixels = await this._getTilePixels(z, t.x, t.y, false);
      if (!pixels) continue;
      const px = clamp(Math.floor((t.fx - t.x) * 255), 0, 255);
      const py = clamp(Math.floor((t.fy - t.y) * 255), 0, 255);
      const elev = this._decodeTerrariumPixel(pixels, px, py);
      if (elev != null) return elev;
    }
    // Online fallback at z=9 for areas outside the local offline tile pack
    const t9 = latLonToTile(lat, lon, 9);
    const pixels = await this._getTilePixels(9, t9.x, t9.y, true);
    if (pixels) {
      const px = clamp(Math.floor((t9.fx - t9.x) * 255), 0, 255);
      const py = clamp(Math.floor((t9.fy - t9.y) * 255), 0, 255);
      const elev = this._decodeTerrariumPixel(pixels, px, py);
      if (elev != null) return elev;
    }
    return null;
  }

  /**
   * Samples center + ±1.5 km lateral corridor envelope so steep valley walls or ridges
   * immediately adjacent to the route are never missed in safety altitude calculations.
   */
  async _sampleCorridorMaxM(lat, lon, bearingDeg) {
    const perpRad = (bearingDeg + 90) * DEG2RAD;
    const offsetKm = 1.5;
    const dLat = (Math.cos(perpRad) * offsetKm) / 111.13;
    const cosLat = Math.max(0.2, Math.cos(lat * DEG2RAD));
    const dLon = (Math.sin(perpRad) * offsetKm) / (111.32 * cosLat);

    const [c, l, r] = await Promise.all([
      this.sampleElevationM(lat, lon),
      this.sampleElevationM(lat + dLat, lon + dLon),
      this.sampleElevationM(lat - dLat, lon - dLon),
    ]);
    let best = null;
    for (const v of [c, l, r]) {
      if (v != null && (best == null || v > best)) best = v;
    }
    return { centerM: c ?? best, maxM: best };
  }

  /** Standard ICAO-inspired Minimum Safe Altitude: +1000 ft lowland / +2000 ft mountainous, rounded up to 500 ft. */
  static computeSafeAltFt(maxTerrainFt) {
    const terrainFt = Math.max(0, maxTerrainFt || 0);
    const bufferFt = terrainFt >= 5000 ? 2000 : 1000;
    return Math.ceil((terrainFt + bufferFt) / 500) * 500;
  }

  /**
   * Builds the static route geometry & sampled terrain profile for a flight plan.
   * Safe to call whenever the user creates/modifies/drags waypoints.
   */
  async buildStaticProfile(flightPlanLocal, departureAirport, depBaseElevM = 35, destBaseElevM = null) {
    const seq = ++this._buildSeq;
    if (!flightPlanLocal?.legs?.length) return null;

    const depAp = flightPlanLocal.departure || departureAirport;
    const depLat = depAp?.lat ?? flightPlanLocal.legs[0].lat;
    const depLon = depAp?.lon ?? flightPlanLocal.legs[0].lon;
    const depElevM = Number.isFinite(depBaseElevM)
      ? depBaseElevM
      : (depAp?.elevationM ?? 35);

    // Construct ordered route nodes: [Departure, leg[0], leg[1], ..., leg[n-1]]
    const nodes = [
      {
        kind: 'dep',
        legIndex: -1,
        name: depAp?.icao || '起飞点',
        shortName: depAp?.icao || 'DEP',
        lat: depLat,
        lon: depLon,
        elevM: depElevM,
        cumDistKm: 0,
        targetAltFt: null,
        maxSpeedKt: null,
        isDestination: false,
      },
    ];

    let totalDistKm = 0;
    let prevLat = depLat;
    let prevLon = depLon;
    const legSegments = [];

    for (let i = 0; i < flightPlanLocal.legs.length; i++) {
      const lg = flightPlanLocal.legs[i];
      const seg = haversineKmAndBearing(prevLat, prevLon, lg.lat, lg.lon);
      const startDistKm = totalDistKm;
      totalDistKm += seg.distKm;
      const nodeElevM = lg.isDestination && Number.isFinite(destBaseElevM)
        ? destBaseElevM
        : Number.isFinite(lg.elevM)
          ? lg.elevM
          : depElevM;

      nodes.push({
        kind: lg.isDestination ? 'dest' : 'wpt',
        legIndex: i,
        name: lg.name,
        shortName: lg.shortName || lg.name,
        lat: lg.lat,
        lon: lg.lon,
        x: lg.x,
        z: lg.z,
        elevM: nodeElevM,
        cumDistKm: totalDistKm,
        targetAltFt: Number.isFinite(lg.targetAltFt) && lg.targetAltFt > 0 ? lg.targetAltFt : null,
        maxSpeedKt: Number.isFinite(lg.maxSpeedKt) && lg.maxSpeedKt > 0 ? lg.maxSpeedKt : null,
        isDestination: Boolean(lg.isDestination),
      });

      legSegments.push({
        legIndex: i,
        fromLat: prevLat,
        fromLon: prevLon,
        toLat: lg.lat,
        toLon: lg.lon,
        startDistKm,
        endDistKm: totalDistKm,
        distKm: seg.distKm,
        bearingDeg: seg.bearingDeg,
        maxTerrainM: Math.max(depElevM, nodeElevM),
        maxTerrainFt: Math.max(depElevM, nodeElevM) * M_TO_FT,
        safeAltFt: 2500,
        peakDistKm: startDistKm + seg.distKm * 0.5,
      });

      prevLat = lg.lat;
      prevLon = lg.lon;
    }

    // Sample terrain along route (adaptive 48..108 points)
    const sampleCount = totalDistKm < 1 ? 2 : clamp(Math.round(totalDistKm * 0.75) + 28, 44, 104);
    const sampleRequests = [];

    for (let s = 0; s < sampleCount; s++) {
      const distKm = sampleCount === 1 ? 0 : (s / (sampleCount - 1)) * totalDistKm;
      const loc = this._interpolateAlongSegments(legSegments, nodes, distKm);
      sampleRequests.push({ distKm, ...loc });
    }

    // Run terrain sampling in small batches to keep UI silky-smooth
    const terrainSamples = [];
    const batchSize = 16;
    for (let b = 0; b < sampleRequests.length; b += batchSize) {
      if (seq !== this._buildSeq) return null; // Superseded by a newer flight plan edit
      const slice = sampleRequests.slice(b, b + batchSize);
      const results = await Promise.all(
        slice.map((req) => this._sampleCorridorMaxM(req.lat, req.lon, req.bearingDeg)),
      );
      for (let j = 0; j < slice.length; j++) {
        const req = slice[j];
        const res = results[j];
        const fallbackM = lerp(depElevM, nodes[nodes.length - 1].elevM, totalDistKm > 0.1 ? req.distKm / totalDistKm : 0);
        const centerM = res.centerM != null ? res.centerM : fallbackM;
        const maxM = res.maxM != null ? Math.max(res.maxM, centerM) : centerM;
        terrainSamples.push({
          distKm: req.distKm,
          lat: req.lat,
          lon: req.lon,
          legIndex: req.legIndex,
          elevM: centerM,
          corridorMaxM: maxM,
          elevFt: centerM * M_TO_FT,
          corridorMaxFt: maxM * M_TO_FT,
        });
      }
    }

    if (seq !== this._buildSeq) return null;

    // Pin exact known airport runway elevations at start & destination
    if (terrainSamples.length > 0) {
      terrainSamples[0].elevM = depElevM;
      terrainSamples[0].elevFt = depElevM * M_TO_FT;
      terrainSamples[0].corridorMaxM = Math.max(terrainSamples[0].corridorMaxM, depElevM);
      terrainSamples[0].corridorMaxFt = terrainSamples[0].corridorMaxM * M_TO_FT;
      const lastNode = nodes[nodes.length - 1];
      if (lastNode.isDestination) {
        const lastS = terrainSamples[terrainSamples.length - 1];
        lastS.elevM = lastNode.elevM;
        lastS.elevFt = lastNode.elevM * M_TO_FT;
      }
    }

    // Aggregate per-leg & route-wide peak terrain and safe altitudes
    for (const seg of legSegments) {
      seg.maxTerrainM = -Infinity;
      seg.peakDistKm = seg.startDistKm;
    }

    let routeMaxTerrainM = depElevM;
    let peakDistKm = 0;

    for (const smp of terrainSamples) {
      const hM = smp.corridorMaxM;
      if (hM > routeMaxTerrainM) {
        routeMaxTerrainM = hM;
        peakDistKm = smp.distKm;
      }
      const seg = legSegments[smp.legIndex];
      if (seg && hM > seg.maxTerrainM) {
        seg.maxTerrainM = hM;
        seg.peakDistKm = smp.distKm;
      }
    }

    for (const seg of legSegments) {
      if (!Number.isFinite(seg.maxTerrainM)) seg.maxTerrainM = depElevM;
      seg.maxTerrainFt = Math.round(seg.maxTerrainM * M_TO_FT);
      seg.safeAltFt = RouteProfileEngine.computeSafeAltFt(seg.maxTerrainFt);
    }

    const routeMaxTerrainFt = Math.round(routeMaxTerrainM * M_TO_FT);
    const routeMinSafeAltFt = RouteProfileEngine.computeSafeAltFt(routeMaxTerrainFt);
    const lastNode = nodes[nodes.length - 1];
    const depElevFt = Math.round(depElevM * M_TO_FT);
    const destElevFt = Math.round(lastNode.elevM * M_TO_FT);

    return {
      nodes,
      legSegments,
      terrainSamples,
      totalDistKm,
      depElevM,
      depElevFt,
      destElevM: lastNode.elevM,
      destElevFt,
      hasDestination: Boolean(lastNode.isDestination),
      routeMaxTerrainM: Math.round(routeMaxTerrainM),
      routeMaxTerrainFt,
      routeMinSafeAltFt,
      peakDistKm,
    };
  }

  _interpolateAlongSegments(legSegments, nodes, distKm) {
    if (!legSegments.length) {
      return { lat: nodes[0].lat, lon: nodes[0].lon, bearingDeg: 0, legIndex: 0 };
    }
    const clampedD = clamp(distKm, 0, legSegments[legSegments.length - 1].endDistKm);
    for (let i = 0; i < legSegments.length; i++) {
      const seg = legSegments[i];
      if (clampedD <= seg.endDistKm || i === legSegments.length - 1) {
        const t = seg.distKm > 1e-4 ? clamp((clampedD - seg.startDistKm) / seg.distKm, 0, 1) : 0;
        return {
          lat: lerp(seg.fromLat, seg.toLat, t),
          lon: lerp(seg.fromLon, seg.toLon, t),
          bearingDeg: seg.bearingDeg,
          legIndex: seg.legIndex,
        };
      }
    }
    const last = legSegments[legSegments.length - 1];
    return { lat: last.toLat, lon: last.toLon, bearingDeg: last.bearingDeg, legIndex: last.legIndex };
  }

  /**
   * Synchronously evaluates live aircraft position on the vertical profile,
   * dynamic TOD position (3:1 rule + decel margin), recommended descent rate,
   * terrain clearance warning, and planned vertical polyline points.
   */
  evaluateDynamic({ staticProfile, flightPlanLocal, physics, projection, spec }) {
    if (!staticProfile || !flightPlanLocal?.legs?.length || !physics || !projection) return null;

    const { nodes, legSegments, totalDistKm, depElevFt, destElevFt, hasDestination } = staticProfile;
    const activeIdx = clamp(flightPlanLocal.activeLegIndex || 0, 0, flightPlanLocal.legs.length - 1);
    const activeSeg = legSegments[activeIdx];
    const pLL = projection.xzToLatLon(physics.position.x, physics.position.z);
    const playerAltFt = physics.altitudeM * M_TO_FT;
    const gsKt = Math.max(physics.groundSpeedMs * MS_TO_KT, 0);
    const isVtol = Boolean(spec?.physics?.vtol);

    // 1. Estimate aircraft along-track distance cleanly from active leg
    let playerDistKm = 0;
    if (activeSeg) {
      const toEnd = haversineKmAndBearing(pLL.lat, pLL.lon, activeSeg.toLat, activeSeg.toLon).distKm;
      playerDistKm = clamp(activeSeg.endDistKm - toEnd, 0, totalDistKm);
    }
    const remainDistKm = Math.max(0, totalDistKm - playerDistKm);

    // 2. Determine target arrival altitude & reference cruise altitude
    const lastNode = nodes[nodes.length - 1];
    const lastExplicitAltFt = lastNode.targetAltFt;
    const targetArrivalAltFt = hasDestination
      ? Math.round((destElevFt + (isVtol ? 800 : 1500)) / 100) * 100
      : lastExplicitAltFt != null
        ? lastExplicitAltFt
        : null;

    // Max explicit waypoint altitude ahead
    let maxUpcomingWptAltFt = 0;
    for (let i = activeIdx + 1; i < nodes.length; i++) {
      if (nodes[i].targetAltFt != null && nodes[i].targetAltFt > maxUpcomingWptAltFt) {
        maxUpcomingWptAltFt = nodes[i].targetAltFt;
      }
    }

    const apAltFt = physics.ap?.targetAltitudeFt || 0;
    const defaultPlanCruiseFt = isVtol
      ? Math.max(staticProfile.routeMinSafeAltFt + 800, depElevFt + 1500, 3000)
      : Math.max(staticProfile.routeMinSafeAltFt + 2000, destElevFt + 4500, 10000);
    const maxCeilFt = (spec?.physics?.serviceCeilingM || 12500) * M_TO_FT;

    let refCruiseAltFt;
    if (physics.onGround) {
      refCruiseAltFt = clamp(
        Math.max(apAltFt, maxUpcomingWptAltFt, defaultPlanCruiseFt),
        depElevFt + 1000,
        maxCeilFt,
      );
    } else if (physics.ap?.enabled) {
      refCruiseAltFt = Math.max(playerAltFt, apAltFt, maxUpcomingWptAltFt);
    } else {
      refCruiseAltFt = Math.max(playerAltFt, maxUpcomingWptAltFt);
    }

    // 3. Compute Top of Descent (TOD) using 3:1 descent rule (+ decel margin for jets)
    let tod = null;
    if (targetArrivalAltFt != null && totalDistKm > 2.5) {
      const altToLoseFt = Math.max(0, refCruiseAltFt - targetArrivalAltFt);
      const descentEndDistKm = hasDestination
        ? Math.max(0, totalDistKm - (isVtol ? 1.5 : 5.0))
        : totalDistKm;

      if (altToLoseFt >= 600 && descentEndDistKm > 0.5) {
        const slopeNmPer1000 = isVtol ? 1.6 : 3.0;
        const decelMarginNm = isVtol ? 0.5 : altToLoseFt > 3500 ? 4.0 : 1.5;
        const descentNm = (altToLoseFt / 1000) * slopeNmPer1000 + decelMarginNm;
        const descentKm = descentNm * KM_PER_NM;
        const rawTodDistKm = descentEndDistKm - descentKm;
        const todDistKm = clamp(rawTodDistKm, 0, descentEndDistKm);
        const loc = this._interpolateAlongSegments(legSegments, nodes, todDistKm);
        const xz = projection.latLonToXZ(loc.lat, loc.lon);
        const distToTodKm = todDistKm - playerDistKm;

        const planGsKt = Math.max(gsKt, isVtol ? 90 : 280);
        const recVsFpm = -Math.max(500, Math.round((planGsKt * (isVtol ? 4.5 : 5.2)) / 100) * 100);

        let status = 'upcoming';
        if (physics.onGround) {
          status = 'planned';
        } else if (playerAltFt <= targetArrivalAltFt + 650) {
          status = 'on_target';
        } else if (distToTodKm <= 0) {
          status = 'descend_now';
        } else if (distToTodKm <= 12) {
          status = 'approaching';
        }

        tod = {
          distKm: todDistKm,
          distToTodKm,
          descentKm,
          lat: loc.lat,
          lon: loc.lon,
          x: xz.x,
          z: xz.z,
          fromAltFt: Math.round(refCruiseAltFt),
          targetAltFt: Math.round(targetArrivalAltFt),
          recVsFpm,
          status,
          legIndex: loc.legIndex,
        };
      }
    }

    // 4. Compute Upcoming Safe Altitude & Terrain Clearance Status
    let upcomingMaxTerrainFt = 0;
    let upcomingSafeAltFt = staticProfile.routeMinSafeAltFt;
    for (let i = activeIdx; i < legSegments.length; i++) {
      if (legSegments[i].maxTerrainFt > upcomingMaxTerrainFt) {
        upcomingMaxTerrainFt = legSegments[i].maxTerrainFt;
      }
    }
    upcomingSafeAltFt = RouteProfileEngine.computeSafeAltFt(upcomingMaxTerrainFt);
    const inTerminalArrival = hasDestination && remainDistKm < 16;
    const effectiveAltFt = physics.ap?.enabled ? Math.max(playerAltFt, apAltFt) : playerAltFt;
    const belowSafeAlt =
      !physics.onGround &&
      !inTerminalArrival &&
      effectiveAltFt < upcomingSafeAltFt - 250;

    // 5. Build Planned Vertical Profile Polyline [{ distKm, altFt, kind, label }]
    const profilePts = [];
    profilePts.push({ distKm: 0, altFt: depElevFt, kind: 'dep', label: nodes[0].shortName });

    // Climb knee point (typical jet climb ~1800-2200 ft/min -> ~2.0 NM per 1000 ft)
    const firstLegTargetFt = nodes[1]?.targetAltFt || refCruiseAltFt;
    const climbAltFt = Math.max(0, firstLegTargetFt - depElevFt);
    const climbDistKm = Math.min(
      totalDistKm * 0.35,
      Math.max(2.0, (climbAltFt / 1000) * (isVtol ? 1.0 : 2.1) * KM_PER_NM),
    );
    if (climbAltFt > 600 && nodes.length > 1 && climbDistKm < (nodes[1].cumDistKm || totalDistKm) - 1.5) {
      profilePts.push({ distKm: climbDistKm, altFt: firstLegTargetFt, kind: 'toc', label: 'T/C' });
    }

    let todInserted = false;
    for (let i = 1; i < nodes.length; i++) {
      const nd = nodes[i];
      // Insert TOD right before the first node past tod.distKm
      if (tod && !todInserted && nd.cumDistKm >= tod.distKm) {
        const prevDist = profilePts[profilePts.length - 1].distKm;
        if (tod.distKm > prevDist + 0.3) {
          profilePts.push({ distKm: tod.distKm, altFt: tod.fromAltFt, kind: 'tod', label: 'T/D' });
        }
        todInserted = true;
      }

      let nodeAltFt;
      if (nd.isDestination) {
        // Insert final approach intercept elbow before runway touchdown
        const appDistKm = Math.max(profilePts[profilePts.length - 1].distKm, nd.cumDistKm - (isVtol ? 1.5 : 5.0));
        if (targetArrivalAltFt != null && appDistKm < nd.cumDistKm - 0.5) {
          profilePts.push({ distKm: appDistKm, altFt: targetArrivalAltFt, kind: 'faf', label: 'FAF' });
        }
        nodeAltFt = destElevFt;
      } else if (nd.targetAltFt != null) {
        nodeAltFt = nd.targetAltFt;
      } else if (tod && nd.cumDistKm > tod.distKm && targetArrivalAltFt != null) {
        // Waypoint sits on the descent ramp: interpolate along glidepath
        const descentEnd = hasDestination ? Math.max(tod.distKm + 0.5, totalDistKm - (isVtol ? 1.5 : 5.0)) : totalDistKm;
        const frac = clamp((nd.cumDistKm - tod.distKm) / Math.max(0.5, descentEnd - tod.distKm), 0, 1);
        nodeAltFt = lerp(tod.fromAltFt, targetArrivalAltFt, frac);
      } else {
        nodeAltFt = refCruiseAltFt;
      }

      profilePts.push({
        distKm: nd.cumDistKm,
        altFt: Math.round(nodeAltFt),
        kind: nd.kind,
        label: nd.shortName,
        legIndex: nd.legIndex,
        hasConstraint: nd.targetAltFt != null || nd.maxSpeedKt != null,
        targetAltFt: nd.targetAltFt,
        maxSpeedKt: nd.maxSpeedKt,
      });
    }

    return {
      playerDistKm,
      playerAltFt,
      remainDistKm,
      refCruiseAltFt: Math.round(refCruiseAltFt),
      targetArrivalAltFt,
      tod,
      upcomingMaxTerrainFt,
      upcomingSafeAltFt,
      belowSafeAlt,
      profilePts,
    };
  }
}
