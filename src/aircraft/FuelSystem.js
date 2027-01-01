/**
 * Pure ESM Aircraft Fuel System core module (zero DOM / Three.js imports).
 * Handles manual-accurate tank capacities, center-first burn logic, thrust- &
 * throttle-coupled fuel flow, mission fuel planning, optimal refueling-stop
 * Dijkstra routing, scenario default loads, and UI formatting helpers.
 */

const DEG2RAD = Math.PI / 180;
const EARTH_RADIUS_KM = 6371.0;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Great-circle Haversine distance in kilometers between two lat/lon coordinates.
 */
export function greatCircleKm(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * DEG2RAD;
  const p2 = lat2 * DEG2RAD;
  const dp = (lat2 - lat1) * DEG2RAD;
  const dl = (lon2 - lon1) * DEG2RAD;
  const sinDp = Math.sin(dp * 0.5);
  const sinDl = Math.sin(dl * 0.5);
  const a = sinDp * sinDp + Math.cos(p1) * Math.cos(p2) * sinDl * sinDl;
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

/**
 * Returns normalized fuel specification for any aircraft spec with safe fallbacks.
 */
export function getFuelSpec(spec) {
  const f = spec?.fuel;
  const p = spec?.physics || {};
  const massKg = p.massKg || 50000;
  if (f && f.capacityKg > 0) {
    const capacityKg = f.capacityKg;
    const densityKgPerL = f.densityKgPerL || 0.803;
    const capacityLiters = f.capacityLiters || Math.round(capacityKg / densityKgPerL);
    const tanks = f.tanks || { leftKg: 0, centerKg: capacityKg, rightKg: 0 };
    return {
      manualSource: f.manualSource || 'Aircraft Flight Manual',
      fuelType: f.fuelType || 'Jet-A1',
      densityKgPerL,
      capacityLiters,
      capacityKg,
      oewKg: f.oewKg ?? Math.round(massKg * 0.58),
      zfwKg: f.zfwKg ?? Math.round(massKg - capacityKg * 0.45),
      mtowKg: f.mtowKg ?? Math.round(massKg * 1.15),
      mlwKg: f.mlwKg ?? Math.round(massKg * 0.9),
      cruiseBurnKgPerHr: f.cruiseBurnKgPerHr ?? 2500,
      idleBurnKgPerHr: f.idleBurnKgPerHr ?? 350,
      maxThrustBurnKgPerHr: f.maxThrustBurnKgPerHr ?? 6500,
      cruiseThrustFrac: f.cruiseThrustFrac ?? (p.vtol ? 0.58 : 0.21),
      reserveMinutes: f.reserveMinutes ?? (p.vtol ? 15 : 45),
      contingencyPct: f.contingencyPct ?? 0.05,
      taxiFuelKg: f.taxiFuelKg ?? (p.vtol ? 1 : 200),
      climbExtraKg: f.climbExtraKg ?? (p.vtol ? 4 : 800),
      maxRangeKm: f.maxRangeKm ?? 3000,
      dumpCapable: f.dumpCapable !== false,
      dumpSystemLabel: f.dumpSystemLabel || '应急放油系统',
      dumpRateKgPerMin: f.dumpRateKgPerMin ?? Math.max(1, capacityKg * 0.015),
      dumpMinRemainKg: f.dumpMinRemainKg ?? capacityKg * 0.08,
      tanks: {
        leftKg: tanks.leftKg ?? 0,
        centerKg: tanks.centerKg ?? capacityKg,
        rightKg: tanks.rightKg ?? 0,
      },
    };
  }

  // Fallback for hypothetical aircraft lacking an explicit fuel block
  const capKg = Math.max(4, Math.round(massKg * 0.28));
  return {
    manualSource: 'Estimated Flight Manual',
    fuelType: p.vtol ? 'SAF 混动航煤' : 'Jet-A1',
    densityKgPerL: 0.8,
    capacityLiters: Math.round(capKg / 0.8),
    capacityKg: capKg,
    oewKg: Math.round(massKg * 0.62),
    zfwKg: Math.round(massKg * 0.72),
    mtowKg: Math.round(massKg * 1.1),
    mlwKg: Math.round(massKg * 0.9),
    cruiseBurnKgPerHr: Math.max(2, capKg * 0.14),
    idleBurnKgPerHr: Math.max(0.3, capKg * 0.02),
    maxThrustBurnKgPerHr: Math.max(4, capKg * 0.34),
    cruiseThrustFrac: p.vtol ? 0.58 : 0.21,
    reserveMinutes: p.vtol ? 15 : 45,
    contingencyPct: 0.05,
    taxiFuelKg: capKg * 0.006,
    climbExtraKg: capKg * 0.022,
    maxRangeKm: p.vtol ? 220 : 4000,
    dumpCapable: true,
    dumpSystemLabel: '应急放油系统',
    dumpRateKgPerMin: Math.max(1, capKg * 0.015),
    dumpMinRemainKg: capKg * 0.08,
    tanks: { leftKg: 0, centerKg: capKg, rightKg: 0 },
  };
}

/** Mandatory final holding reserve fuel mass (kg). */
export function getReserveFuelKg(spec) {
  const fuel = getFuelSpec(spec);
  return (fuel.reserveMinutes / 60) * fuel.cruiseBurnKgPerHr;
}

/** Standpipe minimum fuel remaining (kg) where emergency jettison auto-stops. */
export function getDumpMinRemainKg(spec) {
  const fuel = getFuelSpec(spec);
  return Math.min(fuel.dumpMinRemainKg, fuel.capacityKg * 0.25);
}

/**
 * Default scenario fuel mass (kg):
 * - takeoff: 65%
 * - low_cruise / cruise: 55%
 * - approach / pattern: 22% (always below MLW)
 * - emergency: 78% (heavy post-takeoff load for authentic dump demo)
 */
export function getDefaultScenarioFuelKg(spec, scenario = 'takeoff') {
  const fuel = getFuelSpec(spec);
  let frac = 0.65;
  if (scenario === 'cruise' || scenario === 'low_cruise') frac = 0.55;
  else if (scenario === 'approach' || scenario === 'pattern') frac = 0.22;
  else if (scenario === 'emergency') frac = 0.78;
  return fuel.capacityKg * frac;
}

/**
 * Distributes total fuel (kg) across wing & center tanks:
 * - Multi-tank airliners fill Left & Right wing tanks equally first, then Center tank.
 * - Single-tank VTOL/drone fill Center tank only.
 */
export function distributeFuelToTanks(spec, totalKg) {
  const fuel = getFuelSpec(spec);
  const clamped = clamp(Number(totalKg) || 0, 0, fuel.capacityKg);
  const hasWingTanks = fuel.tanks.leftKg > 0 && fuel.tanks.rightKg > 0;

  if (!hasWingTanks) {
    return {
      totalKg: clamped,
      leftKg: 0,
      centerKg: clamped,
      rightKg: 0,
    };
  }

  const maxWingEach = Math.min(fuel.tanks.leftKg, fuel.tanks.rightKg);
  const wingPairCap = fuel.tanks.leftKg + fuel.tanks.rightKg;
  if (clamped <= wingPairCap) {
    const each = clamp(clamped * 0.5, 0, maxWingEach);
    const leftKg = Math.min(fuel.tanks.leftKg, each);
    const rightKg = Math.min(fuel.tanks.rightKg, clamped - leftKg);
    return {
      totalKg: leftKg + rightKg,
      leftKg,
      centerKg: 0,
      rightKg,
    };
  }

  const leftKg = fuel.tanks.leftKg;
  const rightKg = fuel.tanks.rightKg;
  const centerKg = clamp(clamped - wingPairCap, 0, fuel.tanks.centerKg);
  return {
    totalKg: leftKg + centerKg + rightKg,
    leftKg,
    centerKg,
    rightKg,
  };
}

/**
 * Consumes `drainKg` from tanks following real airliner sequence:
 * Center tank drains first to 0, then Left & Right wing tanks split 50/50.
 */
export function consumeFuelFromTanks(tanks, drainKg) {
  let leftKg = Math.max(0, tanks?.leftKg || 0);
  let centerKg = Math.max(0, tanks?.centerKg || 0);
  let rightKg = Math.max(0, tanks?.rightKg || 0);
  const beforeTotal = leftKg + centerKg + rightKg;

  let rem = Math.max(0, Number(drainKg) || 0);
  if (rem <= 0 || beforeTotal <= 0) {
    return { totalKg: beforeTotal, leftKg, centerKg, rightKg, actualDrainedKg: 0 };
  }

  // 1. Drain center tank first
  if (centerKg > 0) {
    const takeC = Math.min(centerKg, rem);
    centerKg -= takeC;
    rem -= takeC;
  }

  // 2. Split remaining draw evenly across left & right wing tanks
  if (rem > 0 && (leftKg > 0 || rightKg > 0)) {
    const half = rem * 0.5;
    let takeL = Math.min(leftKg, half);
    let takeR = Math.min(rightKg, half);
    leftKg -= takeL;
    rightKg -= takeR;
    rem -= takeL + takeR;

    // Handle any imbalance if one wing tank emptied first
    if (rem > 0 && leftKg > 0) {
      const extraL = Math.min(leftKg, rem);
      leftKg -= extraL;
      rem -= extraL;
    }
    if (rem > 0 && rightKg > 0) {
      const extraR = Math.min(rightKg, rem);
      rightKg -= extraR;
      rem -= extraR;
    }
  }

  const totalKg = leftKg + centerKg + rightKg;
  return {
    totalKg,
    leftKg,
    centerKg,
    rightKg,
    actualDrainedKg: Math.max(0, beforeTotal - totalKg),
  };
}

/**
 * Computes instantaneous fuel flow in kg/s coupled to live thrust/throttle and engine health.
 */
export function computeFuelFlowKgPerSec(spec, state = {}) {
  const {
    effectiveThrottle = 0,
    currentThrustN = 0,
    deadEngines = 0,
    crashed = false,
    fuelExhausted = false,
  } = state;

  if (crashed || fuelExhausted || deadEngines >= 2) return 0;

  const fuel = getFuelSpec(spec);
  const p = spec?.physics || {};
  const engRatio = deadEngines === 1 ? 0.52 : 1.0;
  const idle = fuel.idleBurnKgPerHr;
  const cruise = fuel.cruiseBurnKgPerHr;
  const maxBurn = fuel.maxThrustBurnKgPerHr;

  let kgHr = 0;

  if (p.vtol) {
    const t = clamp(effectiveThrottle, 0, 1);
    const cruiseThr = fuel.cruiseThrustFrac || 0.58;
    if (t <= cruiseThr) {
      kgHr = lerp(idle, cruise, Math.pow(t / Math.max(0.05, cruiseThr), 1.15));
    } else {
      kgHr = lerp(cruise, maxBurn, Math.pow((t - cruiseThr) / Math.max(0.05, 1 - cruiseThr), 1.2));
    }
    kgHr *= engRatio;
  } else {
    const cruiseFrac = fuel.cruiseThrustFrac || 0.21;
    const maxThrustN = Math.max(1, p.maxThrustN || 100000);
    const refCruiseThrustN = Math.max(1, maxThrustN * cruiseFrac);
    const absThrust = Math.abs(currentThrustN || 0);
    const ratio = absThrust / refCruiseThrustN;

    const idlePart = idle * engRatio;
    let thrustPart = 0;
    if (ratio <= 1.0) {
      thrustPart = (cruise - idle) * Math.pow(Math.max(0, ratio), 0.92);
    } else {
      const hiSpan = Math.max(0.5, 1.0 / cruiseFrac - 1.0);
      const hiFrac = clamp((ratio - 1.0) / hiSpan, 0, 1);
      thrustPart = (cruise - idle) + (maxBurn - cruise) * Math.pow(hiFrac, 0.95);
    }
    kgHr = clamp(idlePart + thrustPart, 0, maxBurn * engRatio);
  }

  return Math.max(0, kgHr / 3600);
}

/**
 * Maximum safe single-leg range (km) with full tank minus reserve, taxi, climb & contingency.
 */
export function computeMaxSafeLegKm(spec) {
  const fuel = getFuelSpec(spec);
  const cruiseSpeedKmh = Math.max(1, (spec?.physics?.cruiseSpeedMs || 200) * 3.6);
  const burnPerKm = fuel.cruiseBurnKgPerHr / cruiseSpeedKmh;
  if (burnPerKm <= 0) return fuel.maxRangeKm || 0;

  const reserveKg = getReserveFuelKg(spec);
  const usableTripKg = Math.max(0, fuel.capacityKg - reserveKg - fuel.taxiFuelKg - fuel.climbExtraKg);
  const calcKm = usableTripKg / (burnPerKm * (1 + fuel.contingencyPct));
  const capped = fuel.maxRangeKm ? Math.min(fuel.maxRangeKm, calcKm) : calcKm;
  return Math.max(1, Math.round(capped * 10) / 10);
}

/**
 * Computes required fuel breakdown for a single flight segment of `distKm`.
 */
export function computeSegmentFuelPlan(spec, distKm) {
  const fuel = getFuelSpec(spec);
  const d = Math.max(0, Number(distKm) || 0);
  const cruiseSpeedKmh = Math.max(1, (spec?.physics?.cruiseSpeedMs || 200) * 3.6);
  const burnPerKm = fuel.cruiseBurnKgPerHr / cruiseSpeedKmh;

  const tripFuelKg = d * burnPerKm;
  const climbExtraKg = d > 0.5 ? fuel.climbExtraKg * clamp(d / 250, 0.25, 1.0) : 0;
  const taxiFuelKg = d > 0.5 ? fuel.taxiFuelKg : 0;
  const contingencyFuelKg = tripFuelKg * fuel.contingencyPct;
  const reserveFuelKg = getReserveFuelKg(spec);
  const rawTotal = taxiFuelKg + climbExtraKg + tripFuelKg + contingencyFuelKg + reserveFuelKg;

  const requiredFuelKg =
    fuel.capacityKg >= 100
      ? Math.ceil(rawTotal)
      : Math.ceil(rawTotal * 100) / 100;

  const feasible = requiredFuelKg <= fuel.capacityKg + 1e-6;
  const maxSafeLegKm = computeMaxSafeLegKm(spec);

  return {
    distKm: d,
    tripFuelKg,
    climbExtraKg,
    taxiFuelKg,
    contingencyFuelKg,
    reserveFuelKg,
    requiredFuelKg,
    capacityKg: fuel.capacityKg,
    feasible,
    maxSafeLegKm,
    deficitKg: Math.max(0, requiredFuelKg - fuel.capacityKg),
  };
}

function getLongestRunwayM(airport) {
  if (!airport?.runways?.length) return 0;
  let best = 0;
  for (const r of airport.runways) {
    const len = r.lengthM ?? (r.length_ft ? r.length_ft * 0.3048 : 0);
    if (len > best) best = len;
  }
  return best;
}

function runRefuelDijkstra(startNode, endNode, candidates, maxHopKm) {
  const nodes = [startNode, ...candidates, endNode];
  const n = nodes.length;
  const dist = new Float64Array(n).fill(Infinity);
  const rawDist = new Float64Array(n).fill(0);
  const prev = new Int32Array(n).fill(-1);
  const visited = new Uint8Array(n);

  dist[0] = 0;
  const endIdx = n - 1;
  const STOP_PENALTY_KM = 120;

  for (let step = 0; step < n; step++) {
    let u = -1;
    let bestCost = Infinity;
    for (let i = 0; i < n; i++) {
      if (!visited[i] && dist[i] < bestCost) {
        bestCost = dist[i];
        u = i;
      }
    }
    if (u === -1 || u === endIdx) break;
    visited[u] = 1;

    const nu = nodes[u];
    for (let v = 1; v < n; v++) {
      if (visited[v] || v === u) continue;
      const nv = nodes[v];
      const hopKm = greatCircleKm(nu.lat, nu.lon, nv.lat, nv.lon);
      if (hopKm > maxHopKm) continue;
      const penalty = v === endIdx ? 0 : STOP_PENALTY_KM;
      const altCost = dist[u] + hopKm + penalty;
      if (altCost < dist[v]) {
        dist[v] = altCost;
        rawDist[v] = rawDist[u] + hopKm;
        prev[v] = u;
      }
    }
  }

  if (!Number.isFinite(dist[endIdx])) {
    return { possible: false, stops: [], totalDistKm: Infinity };
  }

  const stops = [];
  let cur = prev[endIdx];
  while (cur > 0) {
    stops.push(nodes[cur]);
    cur = prev[cur];
  }
  stops.reverse();

  return {
    possible: true,
    stops,
    totalDistKm: rawDist[endIdx],
  };
}

/**
 * Finds shortest-total-distance chain of intermediate refueling airports from
 * `startNode` to `endNode` where every hop <= maxSafeLegKm * 0.94.
 */
export function findOptimalRefuelStops(spec, startNode, endNode, airports = [], excludeIcaos = new Set()) {
  if (!startNode || !endNode) {
    return { possible: false, stops: [], totalDistKm: Infinity };
  }

  const maxSafeLegKm = computeMaxSafeLegKm(spec);
  const maxHopKm = maxSafeLegKm * 0.94;
  const directKm = greatCircleKm(startNode.lat, startNode.lon, endNode.lat, endNode.lon);
  if (directKm <= maxSafeLegKm) {
    return { possible: true, stops: [], totalDistKm: directKm };
  }

  const excluded = new Set(excludeIcaos);
  if (startNode.icao) excluded.add(startNode.icao);
  if (endNode.icao) excluded.add(endNode.icao);

  const validAll = [];
  const seen = new Set();
  for (const ap of airports || []) {
    if (!ap || ap.lat == null || ap.lon == null) continue;
    const code = ap.icao || ap.id;
    if (!code || excluded.has(code) || seen.has(code)) continue;
    seen.add(code);
    validAll.push(ap);
  }

  const isVtol = Boolean(spec?.physics?.vtol);
  if (!isVtol) {
    // First pass: prefer airports with runway >= 1800 m suitable for airliners
    const longRwyCandidates = validAll.filter((ap) => getLongestRunwayM(ap) >= 1800);
    if (longRwyCandidates.length > 0) {
      const res = runRefuelDijkstra(startNode, endNode, longRwyCandidates, maxHopKm);
      if (res.possible) return res;
    }
  }

  // Fallback: consider all available airports
  return runRefuelDijkstra(startNode, endNode, validAll, maxHopKm);
}

/**
 * Plans segment-by-segment fuel for an entire mission route, splitting at every
 * intermediate waypoint marked `isRefuelStop === true`.
 */
export function planMissionFuel(spec, { departure, waypoints = [], destination = null } = {}, airports = []) {
  const fuel = getFuelSpec(spec);
  const maxSafeLegKm = computeMaxSafeLegKm(spec);

  const routeNodes = [];
  if (departure && departure.lat != null && departure.lon != null) {
    routeNodes.push({
      ...departure,
      nodeKind: 'dep',
      waypointIndex: -1,
      isRefuelStop: false,
    });
  }
  waypoints.forEach((w, idx) => {
    if (w && w.lat != null && w.lon != null) {
      routeNodes.push({
        ...w,
        nodeKind: 'wpt',
        waypointIndex: idx,
        isRefuelStop: Boolean(w.isRefuelStop),
      });
    }
  });
  if (destination && destination.lat != null && destination.lon != null) {
    routeNodes.push({
      ...destination,
      nodeKind: 'dest',
      waypointIndex: -1,
      isRefuelStop: false,
    });
  }

  if (routeNodes.length < 2) {
    const defaultFuelKg = getDefaultScenarioFuelKg(spec, 'takeoff');
    return {
      totalDistKm: 0,
      maxSafeLegKm,
      capacityKg: fuel.capacityKg,
      capacityLiters: fuel.capacityLiters,
      segments: [],
      needsRefuelStop: false,
      autoFixPossible: true,
      recommendedInsertions: [],
      recommendedTakeoffFuelKg: defaultFuelKg,
      refuelStopCount: 0,
    };
  }

  // Group legs into fuel segments split at every intermediate isRefuelStop waypoint
  const segments = [];
  let segStartNode = routeNodes[0];
  let segDistKm = 0;
  let totalDistKm = 0;
  let segLegCount = 0;
  let segEndInsertAt = 0;

  for (let i = 1; i < routeNodes.length; i++) {
    const prevNode = routeNodes[i - 1];
    const curNode = routeNodes[i];
    const hopKm = greatCircleKm(prevNode.lat, prevNode.lon, curNode.lat, curNode.lon);
    segDistKm += hopKm;
    totalDistKm += hopKm;
    segLegCount++;

    const isEndOfRoute = i === routeNodes.length - 1;
    if (curNode.isRefuelStop || isEndOfRoute) {
      const segPlan = computeSegmentFuelPlan(spec, segDistKm);
      // Index in `waypoints` array right before `curNode` (where new stop(s) can be inserted)
      segEndInsertAt = curNode.waypointIndex >= 0 ? curNode.waypointIndex : waypoints.length;
      segments.push({
        segmentIndex: segments.length,
        fromNode: segStartNode,
        toNode: curNode,
        fromLabel: segStartNode.icao || segStartNode.shortName || segStartNode.name || '起点',
        toLabel: curNode.icao || curNode.shortName || curNode.name || '终点',
        legCount: segLegCount,
        insertBeforeWaypointIndex: segEndInsertAt,
        ...segPlan,
      });
      segStartNode = curNode;
      segDistKm = 0;
      segLegCount = 0;
    }
  }

  const refuelStopCount = waypoints.filter((w) => w && w.isRefuelStop).length;
  const needsRefuelStop = segments.some((s) => !s.feasible);
  const recommendedInsertions = [];
  let autoFixPossible = true;

  if (needsRefuelStop) {
    const existingIcaos = new Set(routeNodes.map((n) => n.icao).filter(Boolean));
    for (const seg of segments) {
      if (seg.feasible) continue;
      const res = findOptimalRefuelStops(spec, seg.fromNode, seg.toNode, airports, existingIcaos);
      if (!res.possible || res.stops.length === 0) {
        autoFixPossible = false;
      } else {
        for (const ap of res.stops) {
          if (ap.icao) existingIcaos.add(ap.icao);
        }
        recommendedInsertions.push({
          segmentIndex: seg.segmentIndex,
          insertBeforeWaypointIndex: seg.insertBeforeWaypointIndex,
          fromLabel: seg.fromLabel,
          toLabel: seg.toLabel,
          stops: res.stops,
          totalDistKm: res.totalDistKm,
        });
      }
    }
  }

  const firstSeg = segments[0];
  const recommendedTakeoffFuelKg = firstSeg
    ? Math.min(fuel.capacityKg, firstSeg.requiredFuelKg)
    : getDefaultScenarioFuelKg(spec, 'takeoff');

  return {
    totalDistKm,
    maxSafeLegKm,
    capacityKg: fuel.capacityKg,
    capacityLiters: fuel.capacityLiters,
    segments,
    needsRefuelStop,
    autoFixPossible,
    recommendedInsertions,
    recommendedTakeoffFuelKg,
    refuelStopCount,
  };
}

/**
 * Computes remaining flight-segment distance (km) from a stopped airport to the next
 * uncompleted refueling stop or final destination, for automatic refueling after stop.
 */
export function computeRemainingSegmentKmAfterStop(legs = [], stopLatLon, matchedLegIndex = null, activeLegIndex = 0) {
  if (!legs || legs.length === 0 || !stopLatLon) {
    return { hasRemaining: false, remainDistKm: 0, nextActiveLegIndex: 0 };
  }
  const startIdx =
    matchedLegIndex != null
      ? matchedLegIndex + 1
      : clamp(activeLegIndex || 0, 0, legs.length);
  if (startIdx >= legs.length) {
    return { hasRemaining: false, remainDistKm: 0, nextActiveLegIndex: legs.length - 1 };
  }

  let remainDistKm = 0;
  let prevLL = { lat: stopLatLon.lat, lon: stopLatLon.lon };
  for (let i = startIdx; i < legs.length; i++) {
    const lg = legs[i];
    if (lg && lg.lat != null && lg.lon != null) {
      remainDistKm += greatCircleKm(prevLL.lat, prevLL.lon, lg.lat, lg.lon);
      prevLL = { lat: lg.lat, lon: lg.lon };
    }
    if (lg?.isRefuelStop && !lg?.refuelCompleted) break;
  }

  return {
    hasRemaining: remainDistKm > 8,
    remainDistKm,
    nextActiveLegIndex: Math.min(startIdx, legs.length - 1),
  };
}

/**
 * Formats fuel mass cleanly based on aircraft capacity scale.
 */
export function formatFuelWeight(kg, capacityKg = 50000) {
  const val = Math.max(0, Number(kg) || 0);
  if (capacityKg >= 5000) {
    return `${(val / 1000).toFixed(1)} t`;
  }
  if (capacityKg >= 50) {
    return `${val >= 100 ? Math.round(val) : val.toFixed(1)} kg`;
  }
  return `${val.toFixed(2)} kg`;
}

/**
 * Formats fuel volume cleanly based on aircraft tank volume.
 */
export function formatFuelVolume(liters, capacityLiters = 50000) {
  const val = Math.max(0, Number(liters) || 0);
  if (capacityLiters >= 50) {
    return `${Math.round(val).toLocaleString()} L`;
  }
  return `${val.toFixed(1)} L`;
}

/**
 * Formats remaining fuel endurance seconds into a compact display string.
 */
export function formatEndurance(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '--';
  if (sec > 360000) return '>99h';
  const totalMin = Math.round(sec / 60);
  if (totalMin < 60) {
    const mins = Math.floor(sec / 60);
    const secs = Math.floor(sec % 60);
    return mins > 0 ? `${mins}m${String(secs).padStart(2, '0')}s` : `${secs}s`;
  }
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${h}h${String(m).padStart(2, '0')}m`;
}
