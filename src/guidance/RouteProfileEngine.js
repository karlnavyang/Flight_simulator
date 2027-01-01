import tileIndexData from '../data/tile_index.json';
import {
  DEG2RAD,
  M_TO_FT,
  MS_TO_KT,
  clamp,
  latLonToTile,
  lerp,
  shortestDeltaLonDeg,
  wrapLonDeg,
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
  async sampleElevationM(lat, lon, onlineZoom = 8) {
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
    // Adaptive online Terrarium fallback for areas outside local offline tile pack
    const zFallback = clamp(Math.round(onlineZoom), 6, 9);
    const tf = latLonToTile(lat, lon, zFallback);
    const pixels = await this._getTilePixels(zFallback, tf.x, tf.y, true);
    if (pixels) {
      const px = clamp(Math.floor((tf.fx - tf.x) * 255), 0, 255);
      const py = clamp(Math.floor((tf.fy - tf.y) * 255), 0, 255);
      const elev = this._decodeTerrariumPixel(pixels, px, py);
      if (elev != null) return elev;
    }
    return null;
  }

  /**
   * Samples center + ±1.5 km lateral corridor envelope so steep valley walls or ridges
   * immediately adjacent to the route are never missed in safety altitude calculations.
   */
  async _sampleCorridorMaxM(lat, lon, bearingDeg, onlineZoom = 8) {
    const perpRad = (bearingDeg + 90) * DEG2RAD;
    const offsetKm = 1.5;
    const dLat = (Math.cos(perpRad) * offsetKm) / 111.13;
    const cosLat = Math.max(0.2, Math.cos(lat * DEG2RAD));
    const dLon = (Math.sin(perpRad) * offsetKm) / (111.32 * cosLat);

    const [c, l, r] = await Promise.all([
      this.sampleElevationM(lat, lon, onlineZoom),
      this.sampleElevationM(lat + dLat, lon + dLon, onlineZoom),
      this.sampleElevationM(lat - dLat, lon - dLon, onlineZoom),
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
    const onlineZoom = totalDistKm > 1800 ? 6 : totalDistKm > 550 ? 7 : 8;
    const terrainSamples = [];
    const batchSize = 16;
    for (let b = 0; b < sampleRequests.length; b += batchSize) {
      if (seq !== this._buildSeq) return null; // Superseded by a newer flight plan edit
      const slice = sampleRequests.slice(b, b + batchSize);
      const results = await Promise.all(
        slice.map((req) => this._sampleCorridorMaxM(req.lat, req.lon, req.bearingDeg, onlineZoom)),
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
        const dLon = shortestDeltaLonDeg(seg.fromLon, seg.toLon);
        return {
          lat: lerp(seg.fromLat, seg.toLat, t),
          lon: wrapLonDeg(seg.fromLon + dLon * t),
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

  /**
   * Computes ISA density ratio sqrt(sigma) and speed of sound (m/s) at altitudeFt.
   */
  static _isaAtFt(altFt) {
    const h = clamp(altFt * 0.3048, 0, 18000);
    const T0 = 288.15;
    let T, rhoRatio;
    if (h <= 11000) {
      T = T0 - 0.0065 * h;
      rhoRatio = Math.pow(T / T0, 4.2561);
    } else {
      T = 216.65;
      rhoRatio = 0.297076 * Math.exp(-(h - 11000) / 6341.62);
    }
    const aMs = Math.sqrt(1.4 * 287.05 * T);
    return { sqrtSigma: Math.sqrt(Math.max(0.05, rhoRatio)), speedOfSoundMs: aMs };
  }

  /**
   * Builds a fast synchronous approximate static profile (before async Terrarium tiles finish)
   * so Mission Planner chart and AP VNAV have immediate valid targets on frame 1.
   */
  buildQuickStaticProfile(flightPlan, departureAirport, depBaseElevM = null, destBaseElevM = null) {
    if (!flightPlan?.legs?.length) return null;
    const depAp = flightPlan.departure || departureAirport;
    const depLat = depAp?.lat ?? flightPlan.legs[0].lat;
    const depLon = depAp?.lon ?? flightPlan.legs[0].lon;
    const depElevM = Number.isFinite(depBaseElevM) ? depBaseElevM : (depAp?.elevationM ?? 35);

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

    for (let i = 0; i < flightPlan.legs.length; i++) {
      const lg = flightPlan.legs[i];
      const seg = haversineKmAndBearing(prevLat, prevLon, lg.lat, lg.lon);
      const startDistKm = totalDistKm;
      totalDistKm += seg.distKm;
      const nodeElevM =
        lg.isDestination && Number.isFinite(destBaseElevM)
          ? destBaseElevM
          : lg.isDestination && Number.isFinite(flightPlan.destination?.elevationM)
            ? flightPlan.destination.elevationM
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

      const maxM = Math.max(depElevM, nodeElevM);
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
        maxTerrainM: maxM,
        maxTerrainFt: Math.round(maxM * M_TO_FT),
        safeAltFt: RouteProfileEngine.computeSafeAltFt(maxM * M_TO_FT),
        peakDistKm: startDistKm + seg.distKm * 0.5,
      });

      prevLat = lg.lat;
      prevLon = lg.lon;
    }

    const lastNode = nodes[nodes.length - 1];
    const sampleCount = 44;
    const terrainSamples = [];
    for (let s = 0; s < sampleCount; s++) {
      const distKm = (s / (sampleCount - 1)) * totalDistKm;
      const loc = this._interpolateAlongSegments(legSegments, nodes, distKm);
      const frac = totalDistKm > 0.1 ? distKm / totalDistKm : 0;
      const elevM = lerp(depElevM, lastNode.elevM, frac);
      terrainSamples.push({
        distKm,
        lat: loc.lat,
        lon: loc.lon,
        legIndex: loc.legIndex,
        elevM,
        corridorMaxM: elevM,
        elevFt: elevM * M_TO_FT,
        corridorMaxFt: elevM * M_TO_FT,
      });
    }

    const routeMaxTerrainM = Math.max(depElevM, lastNode.elevM);
    const routeMaxTerrainFt = Math.round(routeMaxTerrainM * M_TO_FT);
    return {
      nodes,
      legSegments,
      terrainSamples,
      totalDistKm,
      depElevM,
      depElevFt: Math.round(depElevM * M_TO_FT),
      destElevM: lastNode.elevM,
      destElevFt: Math.round(lastNode.elevM * M_TO_FT),
      hasDestination: Boolean(lastNode.isDestination),
      routeMaxTerrainM: Math.round(routeMaxTerrainM),
      routeMaxTerrainFt,
      routeMinSafeAltFt: RouteProfileEngine.computeSafeAltFt(routeMaxTerrainFt),
      peakDistKm: totalDistKm * 0.5,
      isApproximate: true,
    };
  }

  /**
   * Automatically plans an authentic vertical altitude & speed schedule along the static terrain profile
   * for both Mission Planner visualization and AP (LNAV + VNAV + Speed) execution.
   */
  buildAutoFlightProfile(staticProfile, spec = null) {
    if (!staticProfile || !staticProfile.nodes || staticProfile.nodes.length < 2) return null;

    const p = spec?.physics || {};
    const isVtol = Boolean(p.vtol);
    const {
      nodes,
      legSegments,
      terrainSamples,
      totalDistKm,
      depElevFt,
      destElevFt,
      hasDestination,
      routeMinSafeAltFt,
    } = staticProfile;

    const maxCeilFt = clamp(Math.round(((p.serviceCeilingM ?? (isVtol ? 2200 : 12500)) * M_TO_FT) / 500) * 500, 2500, 41000);
    const vmoKt = isVtol
      ? Math.max(45, Math.round(((p.cruiseSpeedMs || 38) * 1.1 * MS_TO_KT) / 5) * 5)
      : Math.round(p.vmoKt || 335);
    const mmo = isVtol ? 0.3 : (p.mmo || 0.84);
    const cruiseMach = isVtol ? 0.15 : clamp(Math.round((mmo - 0.05) * 100) / 100, 0.74, 0.83);
    const stallKt = Math.round((p.stallSpeedMs || 62) * MS_TO_KT);
    const vrefKt = isVtol ? 25 : clamp(Math.round((stallKt * 1.28) / 5) * 5, 135, 160);
    const fafSpeedKt = isVtol ? 45 : clamp(Math.round((stallKt * 1.52) / 5) * 5, 175, 200);
    const lowClimbSpeedKt = isVtol ? Math.round(vmoKt * 0.72) : Math.min(250, vmoKt - 30);
    const highClimbSpeedKt = isVtol ? Math.round(vmoKt * 0.85) : clamp(Math.min(290, vmoKt - 25), 255, 305);
    const highDescSpeedKt = isVtol ? Math.round(vmoKt * 0.78) : clamp(Math.min(280, vmoKt - 30), 250, 295);

    // 1. Optimal Cruise Altitude based on route length, terrain MSA & aircraft ceiling
    let desiredCruiseFt;
    if (isVtol) {
      desiredCruiseFt = Math.max(depElevFt + 1200, destElevFt + 1200, routeMinSafeAltFt + 500, 2500);
    } else {
      let distCruiseFt;
      if (totalDistKm < 45) distCruiseFt = 7000;
      else if (totalDistKm < 90) distCruiseFt = 10000;
      else if (totalDistKm < 180) distCruiseFt = 16000;
      else if (totalDistKm < 320) distCruiseFt = 22000;
      else if (totalDistKm < 600) distCruiseFt = 28000;
      else if (totalDistKm < 1200) distCruiseFt = 33000;
      else distCruiseFt = 36000;

      desiredCruiseFt = Math.max(
        distCruiseFt,
        routeMinSafeAltFt + 1500,
        depElevFt + 2500,
        destElevFt + 2500,
      );
      desiredCruiseFt = Math.round(desiredCruiseFt / 1000) * 1000;
    }

    const minCruiseFt = Math.min(maxCeilFt, Math.max(depElevFt + (isVtol ? 800 : 2000), routeMinSafeAltFt + (isVtol ? 400 : 1000)));
    let cruiseAltFt = clamp(desiredCruiseFt, minCruiseFt, maxCeilFt);

    // 2. Climb (T/C), Descent (T/D) and Final Approach Fix (FAF) geometry
    const fafOffsetKm = hasDestination ? Math.min(totalDistKm * 0.28, isVtol ? 1.8 : 7.0) : 0;
    const fafDistKm = Math.max(0, totalDistKm - fafOffsetKm);
    const targetArrivalAltFt = hasDestination
      ? Math.round((destElevFt + (isVtol ? 700 : 1600)) / 100) * 100
      : cruiseAltFt;

    const climbKmPer1000Ft = isVtol ? 1.6 : 3.8; // ~2.05 NM / 1000 ft jet climb
    const descKmPer1000Ft = isVtol ? 2.2 : 5.6;  // ~3.0 NM / 1000 ft 3:1 descent
    const decelMarginKm = hasDestination ? (isVtol ? 1.0 : 6.0) : 0;

    // Ensure T/C never crosses T/D on very short hops
    const rawClimbKm = Math.max(0, (cruiseAltFt - depElevFt) / 1000) * climbKmPer1000Ft;
    const rawDescKm = hasDestination
      ? Math.max(0, (cruiseAltFt - targetArrivalAltFt) / 1000) * descKmPer1000Ft + decelMarginKm
      : 0;

    if (hasDestination && rawClimbKm + rawDescKm > fafDistKm * 0.92 && fafDistKm > 2) {
      const availForClimbDesc = Math.max(1.0, fafDistKm * 0.92 - decelMarginKm * 0.5);
      // Solve: (H - dep)/1000 * cSlope + (H - arr)/1000 * dSlope = availForClimbDesc
      const solvedH =
        (availForClimbDesc * 1000 + depElevFt * climbKmPer1000Ft + targetArrivalAltFt * descKmPer1000Ft) /
        (climbKmPer1000Ft + descKmPer1000Ft);
      const minSafePeak = Math.max(routeMinSafeAltFt, depElevFt + 1500, targetArrivalAltFt + 1000);
      cruiseAltFt = clamp(Math.round(Math.max(solvedH, minSafePeak) / 500) * 500, minSafePeak, maxCeilFt);
    }

    const tocDistKm = clamp(
      Math.max(1.5, ((cruiseAltFt - depElevFt) / 1000) * climbKmPer1000Ft),
      0.5,
      hasDestination ? Math.max(1.0, fafDistKm * 0.52) : Math.max(1.0, totalDistKm * 0.78),
    );
    const todDistKm = hasDestination
      ? clamp(
          fafDistKm - (Math.max(0, (cruiseAltFt - targetArrivalAltFt) / 1000) * descKmPer1000Ft + decelMarginKm),
          tocDistKm,
          fafDistKm,
        )
      : totalDistKm;

    // Helper: planned altitude & phase at any distance along route
    const getSafeAltAt = (dKm) => {
      for (let i = 0; i < legSegments.length; i++) {
        if (dKm <= legSegments[i].endDistKm + 1e-4 || i === legSegments.length - 1) {
          return legSegments[i].safeAltFt;
        }
      }
      return routeMinSafeAltFt;
    };

    const evalAltAndPhase = (dKm) => {
      const d = clamp(dKm, 0, totalDistKm);
      const segSafeFt = getSafeAltAt(d);
      if (d <= 0.05) {
        return { altFt: depElevFt, phase: 'CLB', safeAltFt: segSafeFt };
      }
      if (hasDestination && d >= totalDistKm - 0.05) {
        return { altFt: destElevFt, phase: 'APP', safeAltFt: segSafeFt };
      }
      if (d < tocDistKm) {
        const t = clamp(d / Math.max(0.5, tocDistKm), 0, 1);
        // Slightly convex jet climb profile (faster climb rate at low altitude, gentler near T/C)
        const curved = 1 - Math.pow(1 - t, 1.28);
        let altFt = lerp(depElevFt, cruiseAltFt, curved);
        // Never dip below local terrain clearance once past departure initial climb (5 km)
        if (d > 5.0) altFt = Math.max(altFt, Math.min(cruiseAltFt, segSafeFt));
        return { altFt, phase: 'CLB', safeAltFt: segSafeFt };
      }
      if (!hasDestination || d <= todDistKm) {
        return { altFt: Math.max(cruiseAltFt, segSafeFt), phase: 'CRZ', safeAltFt: segSafeFt };
      }
      if (d <= fafDistKm) {
        const span = Math.max(0.5, fafDistKm - todDistKm);
        const t = clamp((d - todDistKm) / span, 0, 1);
        let altFt = lerp(cruiseAltFt, targetArrivalAltFt, t);
        if (fafDistKm - d > 8.0) altFt = Math.max(altFt, Math.min(cruiseAltFt, segSafeFt));
        return { altFt, phase: 'DES', safeAltFt: segSafeFt };
      }
      // Final Approach (FAF -> Runway)
      const fSpan = Math.max(0.4, totalDistKm - fafDistKm);
      const ft = clamp((d - fafDistKm) / fSpan, 0, 1);
      const altFt = lerp(targetArrivalAltFt, destElevFt, ft);
      return { altFt, phase: 'APP', safeAltFt: segSafeFt };
    };

    // Helper: planned speed (IAS kt + Mach + useMach flag) at distance & planned altitude
    const evalSpeed = (dKm, altFt, phase) => {
      if (isVtol) {
        const crzKt = Math.round(vmoKt * 0.82);
        if (dKm < 1.2) {
          return { speedKt: Math.round(lerp(30, crzKt, clamp(dKm / 1.2, 0, 1))), mach: 0.1, useMach: false };
        }
        if (hasDestination && totalDistKm - dKm < 2.2) {
          const t = clamp((totalDistKm - dKm) / 2.2, 0, 1);
          return { speedKt: Math.round(lerp(vrefKt, crzKt, t)), mach: 0.08, useMach: false };
        }
        return { speedKt: crzKt, mach: 0.12, useMach: false };
      }

      const isa = RouteProfileEngine._isaAtFt(altFt);
      const machToIasKt = (m) => (m * isa.speedOfSoundMs * isa.sqrtSigma) * MS_TO_KT;
      const machIasKt = machToIasKt(cruiseMach);
      const lowAltCeilingFt = Math.max(10000, depElevFt + 2800);
      const destLowAltFt = Math.max(10000, destElevFt + 2800);

      let speedKt;
      let useMach = false;

      if (phase === 'CLB') {
        if (dKm < 5.0) {
          speedKt = lerp(vrefKt + 25, lowClimbSpeedKt, clamp(dKm / 5.0, 0, 1));
        } else if (altFt < lowAltCeilingFt) {
          speedKt = lowClimbSpeedKt;
        } else {
          const ramp = clamp((altFt - lowAltCeilingFt) / 2200, 0, 1);
          speedKt = lerp(lowClimbSpeedKt, highClimbSpeedKt, ramp);
        }
        if (altFt >= 25000 && machIasKt < speedKt) {
          speedKt = machIasKt;
          useMach = true;
        }
      } else if (phase === 'CRZ') {
        if (altFt >= 25000) {
          speedKt = Math.min(highClimbSpeedKt + 10, machIasKt);
          useMach = true;
        } else if (altFt >= lowAltCeilingFt) {
          speedKt = Math.min(highClimbSpeedKt, machIasKt);
        } else {
          speedKt = lowClimbSpeedKt;
        }
      } else if (phase === 'DES') {
        const remainToFaf = Math.max(0, fafDistKm - dKm);
        let baseDesKt = altFt >= destLowAltFt ? Math.min(highDescSpeedKt, machIasKt) : Math.min(245, lowClimbSpeedKt);
        if (altFt >= 26000 && machIasKt < highDescSpeedKt) {
          baseDesKt = machIasKt;
          useMach = true;
        }
        if (remainToFaf < 14.0) {
          const decelT = clamp(remainToFaf / 14.0, 0, 1);
          speedKt = lerp(fafSpeedKt, Math.min(baseDesKt, 245), decelT);
          useMach = false;
        } else {
          speedKt = baseDesKt;
        }
      } else {
        // APP (FAF -> Runway)
        const fSpan = Math.max(0.5, totalDistKm - fafDistKm);
        const ft = clamp((dKm - fafDistKm) / fSpan, 0, 1);
        speedKt = lerp(fafSpeedKt, vrefKt, ft);
        useMach = false;
      }

      speedKt = clamp(Math.round(speedKt / 5) * 5, vrefKt, vmoKt - 12);
      const effMach = clamp((speedKt / MS_TO_KT) / Math.max(isa.sqrtSigma, 0.35) / isa.speedOfSoundMs, 0.2, mmo - 0.01);
      return {
        speedKt,
        mach: useMach ? cruiseMach : Math.round(effMach * 100) / 100,
        useMach,
      };
    };

    // 3. Build dense sampled curve (terrain + planned alt + planned speed)
    const samples = terrainSamples.map((ts) => {
      const a = evalAltAndPhase(ts.distKm);
      const s = evalSpeed(ts.distKm, a.altFt, a.phase);
      return {
        distKm: ts.distKm,
        lat: ts.lat,
        lon: ts.lon,
        legIndex: ts.legIndex,
        terrainM: ts.elevM,
        terrainFt: ts.elevFt,
        corridorMaxM: ts.corridorMaxM,
        corridorMaxFt: ts.corridorMaxFt,
        safeAltFt: a.safeAltFt,
        planAltFt: Math.round(a.altFt),
        planSpeedKt: s.speedKt,
        planMach: s.mach,
        useMach: s.useMach,
        phase: a.phase,
      };
    });

    // 4. Compute exact planned hold targets for each route node (Departure, Waypoints, Destination)
    //    Guaranteed to be inside AP alt/speed bounds and above local terrain so Mission Planner & AP match 1-to-1.
    const apMinAltFt = 500;
    const apMinSpdKt = isVtol ? 20 : 135;
    const apMaxSpdKt = Math.max(apMinSpdKt + 20, vmoKt - 12);

    const sampleTerrainAtDist = (dKm) => {
      if (!samples.length) return depElevFt;
      let nearest = samples[0];
      let best = Math.abs(samples[0].distKm - dKm);
      for (let i = 1; i < samples.length; i++) {
        const err = Math.abs(samples[i].distKm - dKm);
        if (err < best) {
          best = err;
          nearest = samples[i];
        }
      }
      return Math.max(nearest.terrainFt, nearest.corridorMaxFt);
    };

    const plannedNodes = nodes.map((nd) => {
      const a = evalAltAndPhase(nd.cumDistKm);
      let plannedAltFt;
      if (nd.kind === 'dep') {
        plannedAltFt = Math.round(depElevFt);
      } else if (nd.kind === 'dest') {
        plannedAltFt = clamp(Math.round(targetArrivalAltFt / 100) * 100, apMinAltFt, maxCeilFt);
      } else {
        const localTerrFt = sampleTerrainAtDist(nd.cumDistKm);
        const minWptClearFt = Math.ceil((localTerrFt + (isVtol ? 400 : 1000)) / 100) * 100;
        const rawAltFt = Math.round(a.altFt / 100) * 100;
        plannedAltFt = clamp(Math.max(rawAltFt, minWptClearFt), apMinAltFt, maxCeilFt);
      }
      const s = evalSpeed(nd.cumDistKm, plannedAltFt, a.phase);
      const plannedSpeedKt = nd.kind === 'dest'
        ? clamp(fafSpeedKt, apMinSpdKt, apMaxSpdKt)
        : clamp(s.speedKt, apMinSpdKt, apMaxSpdKt);
      const useMach = !isVtol && nd.kind === 'wpt' && plannedAltFt >= 25000 && Boolean(s.useMach);
      return {
        ...nd,
        plannedAltFt,
        plannedSpeedKt,
        plannedMach: s.mach,
        useMach,
        phase: a.phase,
        safeAltFt: a.safeAltFt,
      };
    });

    // 5. Key vertical landmarks for chart annotation (DEP, T/C, WPTs, T/D, FAF, DEST)
    const markers = [];
    for (const pn of plannedNodes) {
      markers.push({
        distKm: pn.cumDistKm,
        altFt: pn.kind === 'dest' ? Math.round(destElevFt) : pn.plannedAltFt,
        speedKt: pn.plannedSpeedKt,
        mach: pn.plannedMach,
        useMach: pn.useMach,
        kind: pn.kind,
        label: pn.shortName,
        phase: pn.phase,
        legIndex: pn.legIndex,
      });
    }
    if (tocDistKm > 1.2 && tocDistKm < totalDistKm - 1.5) {
      const sToc = evalSpeed(tocDistKm, cruiseAltFt, 'CRZ');
      markers.push({
        distKm: tocDistKm,
        altFt: Math.round(cruiseAltFt),
        speedKt: sToc.speedKt,
        mach: sToc.mach,
        useMach: sToc.useMach,
        kind: 'toc',
        label: 'T/C',
        phase: 'CRZ',
        legIndex: -1,
      });
    }
    if (hasDestination && todDistKm > tocDistKm + 1.5 && todDistKm < fafDistKm - 1.0) {
      const sTod = evalSpeed(todDistKm, cruiseAltFt, 'DES');
      markers.push({
        distKm: todDistKm,
        altFt: Math.round(cruiseAltFt),
        speedKt: sTod.speedKt,
        mach: sTod.mach,
        useMach: sTod.useMach,
        kind: 'tod',
        label: 'T/D',
        phase: 'DES',
        legIndex: -1,
      });
    }
    if (hasDestination && fafDistKm > 1.0 && fafDistKm < totalDistKm - 0.8) {
      markers.push({
        distKm: fafDistKm,
        altFt: Math.round(targetArrivalAltFt),
        speedKt: fafSpeedKt,
        mach: 0.28,
        useMach: false,
        kind: 'faf',
        label: 'FAF',
        phase: 'APP',
        legIndex: -1,
      });
    }
    markers.sort((a, b) => a.distKm - b.distKm);

    const crzSpd = evalSpeed((tocDistKm + todDistKm) * 0.5, cruiseAltFt, 'CRZ');

    return {
      staticProfile,
      isVtol,
      totalDistKm,
      depElevFt,
      destElevFt,
      hasDestination,
      routeMaxTerrainM: staticProfile.routeMaxTerrainM,
      routeMaxTerrainFt: staticProfile.routeMaxTerrainFt,
      routeMinSafeAltFt,
      cruiseAltFt: Math.round(cruiseAltFt),
      cruiseSpeedKt: crzSpd.speedKt,
      cruiseMach: crzSpd.mach,
      cruiseUseMach: crzSpd.useMach,
      tocDistKm,
      todDistKm,
      fafDistKm,
      targetArrivalAltFt: Math.round(targetArrivalAltFt),
      vrefKt,
      fafSpeedKt,
      samples,
      plannedNodes,
      markers,
      isApproximate: Boolean(staticProfile.isApproximate),
    };
  }

  /**
   * Real-time 60 FPS AP VNAV + Speed guidance evaluator strictly synchronized with the active waypoint leg.
   * - Intermediate waypoints (WPT1, WPT2, ...): AP target altitude & speed match that exact waypoint's
   *   planned altitude and speed, switching immediately to the next waypoint upon sequencing.
   * - Destination leg (DEST): Holds planned cruise altitude/speed until T/D, then targets FAF arrival
   *   altitude and descent/approach speed.
   */
  static evaluateApGuidanceAtDistance(autoPlan, distKm, activeLegIndex = 0, currentAltFt = 0) {
    if (!autoPlan || !autoPlan.plannedNodes?.length) return null;
    const d = clamp(distKm, 0, autoPlan.totalDistKm);

    // Active waypoint node (plannedNodes[0] is DEP, plannedNodes[legIndex + 1] is legs[legIndex])
    const activeNode = autoPlan.plannedNodes[clamp(activeLegIndex + 1, 1, autoPlan.plannedNodes.length - 1)];
    if (!activeNode) return null;

    let targetAltFt;
    let targetSpeedKt;
    let targetMach = activeNode.plannedMach || autoPlan.cruiseMach;
    let useMach = false;

    if (!activeNode.isDestination) {
      // STRICT WAYPOINT TARGETING: match active waypoint's exact planned altitude & speed!
      targetAltFt = activeNode.plannedAltFt;
      targetSpeedKt = activeNode.plannedSpeedKt;
      targetMach = activeNode.plannedMach || autoPlan.cruiseMach;
      // Switch IAS -> Mach automatically once climbing into high-altitude Mach regime (>= 24,500 ft)
      useMach = !autoPlan.isVtol && Boolean(activeNode.useMach) && currentAltFt >= 24500;
    } else {
      // DESTINATION LEG: climb/cruise until T/D, then descend to destination FAF altitude & approach speed
      const hasCruiseBeforeTod =
        autoPlan.todDistKm > autoPlan.tocDistKm + 2.0 &&
        d < autoPlan.todDistKm - 1.0;

      if (hasCruiseBeforeTod) {
        targetAltFt = autoPlan.cruiseAltFt;
        targetSpeedKt = autoPlan.cruiseSpeedKt;
        targetMach = autoPlan.cruiseMach;
        useMach = !autoPlan.isVtol && Boolean(autoPlan.cruiseUseMach) && currentAltFt >= 24500;
      } else {
        targetAltFt = autoPlan.targetArrivalAltFt;
        const remainToFafKm = Math.max(0, autoPlan.fafDistKm - d);
        if (autoPlan.isVtol) {
          targetSpeedKt = remainToFafKm < 3.0 ? autoPlan.fafSpeedKt : autoPlan.cruiseSpeedKt;
          useMach = false;
        } else if (remainToFafKm <= 10.0) {
          targetSpeedKt = autoPlan.fafSpeedKt;
          useMach = false;
        } else {
          const destLowAltFt = Math.max(10000, autoPlan.destElevFt + 2800);
          targetSpeedKt = currentAltFt >= destLowAltFt ? Math.min(280, autoPlan.cruiseSpeedKt) : 245;
          useMach = Boolean(autoPlan.cruiseUseMach && currentAltFt >= 25500);
          targetMach = autoPlan.cruiseMach;
        }
      }
    }

    // Live vertical phase label reflecting the aircraft's actual relation to targetAltFt
    let phase;
    if (targetAltFt > currentAltFt + 400) {
      phase = 'CLB';
    } else if (targetAltFt < currentAltFt - 400) {
      phase = activeNode.isDestination && autoPlan.totalDistKm - d < 18 ? 'APP' : 'DES';
    } else {
      phase = activeNode.isDestination && autoPlan.totalDistKm - d < 18 ? 'APP' : 'CRZ';
    }

    return {
      phase,
      phaseLabel: phase === 'CLB' ? '爬升' : phase === 'CRZ' ? '巡航' : phase === 'DES' ? '下降' : '进近',
      targetAltFt: Math.round(targetAltFt / 100) * 100,
      targetSpeedKt: Math.round(targetSpeedKt / 5) * 5,
      targetMach: Math.round(targetMach * 100) / 100,
      speedMode: useMach ? 'mach' : 'ias',
      safeAltFt: activeNode.safeAltFt || autoPlan.routeMinSafeAltFt,
      curveAltFt: targetAltFt,
      activeNodeName: activeNode.shortName || activeNode.name || '',
    };
  }
}
