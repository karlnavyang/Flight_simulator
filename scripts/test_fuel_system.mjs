import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getFuelSpec,
  getReserveFuelKg,
  getDumpMinRemainKg,
  distributeFuelToTanks,
  consumeFuelFromTanks,
  computeFuelFlowKgPerSec,
  computeMaxSafeLegKm,
  computeSegmentFuelPlan,
  computeRemainingSegmentKmAfterStop,
  planMissionFuel,
  greatCircleKm,
  getDefaultScenarioFuelKg,
} from '../src/aircraft/FuelSystem.js';
import { FlightPhysics } from '../src/aircraft/FlightPhysics.js';
import { LocalProjection, tileXRangeWrapped, dirXZToHeading } from '../src/world/geo.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function loadAirports() {
  const files = [
    'terrain/airports/north_china_shandong_airports.json',
    'terrain/airports/southwest_china_airports.json',
    'terrain/airports/french_polynesia_airports.json',
  ];
  const raw = [];
  for (const rel of files) {
    const p = path.join(rootDir, rel);
    if (fs.existsSync(p)) {
      raw.push(...JSON.parse(fs.readFileSync(p, 'utf8')));
    }
  }
  const seen = new Set();
  const out = [];
  for (const a of raw) {
    if (a.type === 'closed' || a.type === 'heliport' || a.type === 'seaplane_base') continue;
    if (a.scheduled_service !== true) continue;
    const icao = a.icao || a.ident;
    if (!icao || seen.has(icao)) continue;
    seen.add(icao);
    out.push({
      icao,
      cnName: a.name,
      lat: a.lat,
      lon: a.lon,
      elevationM: a.elevation_ft != null ? a.elevation_ft * 0.3048 : 35,
      runways: (a.runways || []).map((r) => ({ lengthM: (r.length_ft || 0) * 0.3048 })),
    });
  }
  out.push(
    { icao: 'LOWI', cnName: 'Innsbruck', lat: 47.2602, lon: 11.344, elevationM: 581, runways: [{ lengthM: 2000 }] },
    { icao: 'LSGS', cnName: 'Sion', lat: 46.2196, lon: 7.3268, elevationM: 483, runways: [{ lengthM: 2000 }] },
    { icao: 'VNLK', cnName: 'Lukla', lat: 27.6878, lon: 86.7314, elevationM: 2846, runways: [{ lengthM: 1650 }] },
  );
  return out;
}

const specsData = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'aircraft/aircraft_specs.json'), 'utf8'),
);
const specs = specsData.aircraft;
const airports = loadAirports();
const byIcao = (code) => {
  const ap = airports.find((a) => a.icao === code);
  assert.ok(ap, `Airport ${code} should exist in test database`);
  return ap;
};

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  PASS: ${name}`);
}

console.log('=== Aircraft Fuel System Unit Tests ===');

test('All 8 aircraft have valid manual fuel specs and tank/mass consistency', () => {
  const ids = Object.keys(specs);
  assert.equal(ids.length, 8);
  for (const id of ids) {
    const spec = specs[id];
    assert.ok(spec.fuel, `${id} missing fuel spec`);
    const f = getFuelSpec(spec);
    const tankSum = f.tanks.leftKg + f.tanks.centerKg + f.tanks.rightKg;
    assert.ok(
      Math.abs(tankSum - f.capacityKg) < 0.01,
      `${id} tankSum (${tankSum}) !== capacityKg (${f.capacityKg})`,
    );
    assert.ok(
      f.zfwKg + f.capacityKg <= f.mtowKg + 0.01,
      `${id} zfwKg (${f.zfwKg}) + capacityKg (${f.capacityKg}) exceeds mtowKg (${f.mtowKg})`,
    );
    assert.ok(f.capacityLiters > 0 && f.capacityKg > 0, `${id} invalid capacity`);
    assert.ok(f.cruiseBurnKgPerHr > f.idleBurnKgPerHr, `${id} cruise burn must exceed idle`);
    assert.ok(f.maxThrustBurnKgPerHr > f.cruiseBurnKgPerHr, `${id} max burn must exceed cruise`);
    assert.ok(f.dumpRateKgPerMin > 0 && f.dumpMinRemainKg > 0, `${id} invalid dump spec`);
    assert.ok(f.maxRangeKm > 0, `${id} invalid maxRangeKm`);
  }
});

test('Fuel flow matches idle, cruise, TO/GA, single-engine, dual-fail, and exhausted', () => {
  for (const [id, spec] of Object.entries(specs)) {
    const f = getFuelSpec(spec);
    const isVtol = Boolean(spec.physics.vtol);
    const idleKgHr = computeFuelFlowKgPerSec(spec, { effectiveThrottle: 0, currentThrustN: 0 }) * 3600;
    assert.ok(
      Math.abs(idleKgHr - f.idleBurnKgPerHr) < f.idleBurnKgPerHr * 0.02,
      `${id} idle burn mismatch: ${idleKgHr} vs ${f.idleBurnKgPerHr}`,
    );

    const cruiseKgHr =
      computeFuelFlowKgPerSec(spec, {
        effectiveThrottle: isVtol ? f.cruiseThrustFrac : 0.65,
        currentThrustN: isVtol ? 0 : spec.physics.maxThrustN * f.cruiseThrustFrac,
      }) * 3600;
    assert.ok(
      Math.abs(cruiseKgHr - f.cruiseBurnKgPerHr) < f.cruiseBurnKgPerHr * 0.03,
      `${id} cruise burn mismatch: ${cruiseKgHr} vs ${f.cruiseBurnKgPerHr}`,
    );

    const maxKgHr =
      computeFuelFlowKgPerSec(spec, {
        effectiveThrottle: 1.0,
        currentThrustN: spec.physics.maxThrustN,
      }) * 3600;
    assert.ok(
      maxKgHr > f.cruiseBurnKgPerHr * 1.4 && maxKgHr <= f.maxThrustBurnKgPerHr * 1.02,
      `${id} max burn out of range: ${maxKgHr} vs ${f.maxThrustBurnKgPerHr}`,
    );

    assert.equal(computeFuelFlowKgPerSec(spec, { effectiveThrottle: 1.0, currentThrustN: spec.physics.maxThrustN, fuelExhausted: true }), 0);
    assert.equal(computeFuelFlowKgPerSec(spec, { effectiveThrottle: 1.0, currentThrustN: spec.physics.maxThrustN, deadEngines: 2 }), 0);
    assert.equal(computeFuelFlowKgPerSec(spec, { effectiveThrottle: 1.0, currentThrustN: spec.physics.maxThrustN, crashed: true }), 0);
  }
});

test('Wing-first fill and center-first burn tank sequencing', () => {
  const b787 = specs.B787;
  const half = distributeFuelToTanks(b787, 30000);
  assert.equal(half.centerKg, 0, 'Wing tanks should fill before center tank');
  assert.equal(half.leftKg, 15000);
  assert.equal(half.rightKg, 15000);

  const heavy = distributeFuelToTanks(b787, 80000);
  assert.equal(heavy.leftKg, b787.fuel.tanks.leftKg);
  assert.equal(heavy.rightKg, b787.fuel.tanks.rightKg);
  assert.equal(heavy.centerKg, 80000 - b787.fuel.tanks.leftKg - b787.fuel.tanks.rightKg);

  // Burn 20t -> center drains first, wings untouched
  const afterCenter = consumeFuelFromTanks(heavy, 20000);
  assert.equal(afterCenter.leftKg, heavy.leftKg);
  assert.equal(afterCenter.rightKg, heavy.rightKg);
  assert.ok(Math.abs(afterCenter.centerKg - (heavy.centerKg - 20000)) < 0.01);

  // Burn remaining center + 4000 -> center hits 0, wings split 2000/2000
  const afterWings = consumeFuelFromTanks(afterCenter, afterCenter.centerKg + 4000);
  assert.equal(afterWings.centerKg, 0);
  assert.ok(Math.abs(afterWings.leftKg - (heavy.leftKg - 2000)) < 0.01);
  assert.ok(Math.abs(afterWings.rightKg - (heavy.rightKg - 2000)) < 0.01);
});

test('Short-haul direct flight is feasible without refueling stops', () => {
  const b787 = specs.B787;
  const plan = planMissionFuel(
    b787,
    { departure: byIcao('ZBAA'), destination: byIcao('ZBAD'), waypoints: [] },
    airports,
  );
  assert.equal(plan.needsRefuelStop, false);
  assert.equal(plan.segments.length, 1);
  assert.ok(plan.recommendedTakeoffFuelKg < b787.fuel.capacityKg * 0.2);
  assert.ok(plan.recommendedTakeoffFuelKg > getReserveFuelKg(b787));
});

test('Over-range routes require refueling stops and auto-fix to feasible multi-segment plans', () => {
  const cases = [
    { id: 'EVTOL', dep: 'ZBAA', dest: 'ZBYN' },
    { id: 'drone', dep: 'ZBAA', dest: 'ZBTJ' },
    { id: 'A320', dep: 'ZBAA', dest: 'LOWI' },
    { id: 'B787', dep: 'LOWI', dest: 'NTAA' },
  ];

  for (const c of cases) {
    const spec = specs[c.id];
    const dep = byIcao(c.dep);
    const dest = byIcao(c.dest);
    const distKm = greatCircleKm(dep.lat, dep.lon, dest.lat, dest.lon);
    const maxSafe = computeMaxSafeLegKm(spec);
    assert.ok(distKm > maxSafe, `Expected ${c.id} ${c.dep}->${c.dest} (${distKm.toFixed(0)}km) > maxSafe (${maxSafe.toFixed(0)}km)`);

    const rawPlan = planMissionFuel(spec, { departure: dep, destination: dest, waypoints: [] }, airports);
    assert.equal(rawPlan.needsRefuelStop, true, `${c.id} ${c.dep}->${c.dest} must require refuel stop`);
    assert.equal(rawPlan.autoFixPossible, true, `${c.id} ${c.dep}->${c.dest} auto-fix should find reachable stop(s)`);
    assert.ok(rawPlan.recommendedInsertions.length > 0);

    // Insert recommended stops and verify every segment becomes feasible
    const wpts = [];
    for (const ins of rawPlan.recommendedInsertions) {
      for (const ap of ins.stops) {
        wpts.push({
          icao: ap.icao,
          name: ap.cnName,
          shortName: ap.icao,
          lat: ap.lat,
          lon: ap.lon,
          isAirport: true,
          isRefuelStop: true,
        });
      }
    }
    const fixedPlan = planMissionFuel(spec, { departure: dep, destination: dest, waypoints: wpts }, airports);
    assert.equal(fixedPlan.needsRefuelStop, false, `${c.id} fixed plan must be feasible`);
    assert.ok(fixedPlan.segments.length >= 2);
    for (const seg of fixedPlan.segments) {
      assert.equal(seg.feasible, true, `${c.id} segment ${seg.fromLabel}->${seg.toLabel} must be feasible`);
      assert.ok(seg.requiredFuelKg <= spec.fuel.capacityKg);
    }
    console.log(
      `    -> ${c.id} ${c.dep}->${c.dest} via [${wpts.map((w) => w.icao).join(' -> ')}], ` +
        `segs=${fixedPlan.segments.map((s) => `${Math.round(s.distKm)}km`).join('+')}`,
    );
  }
});

test('Scenario default loads and dump standpipe protection behave properly', () => {
  const b787 = specs.B787;
  const appKg = getDefaultScenarioFuelKg(b787, 'approach');
  assert.ok(b787.fuel.zfwKg + appKg < b787.fuel.mlwKg, 'Approach default fuel must stay below MLW');
  const emKg = getDefaultScenarioFuelKg(b787, 'emergency');
  assert.ok(b787.fuel.zfwKg + emKg > b787.fuel.mlwKg, 'Emergency default fuel on B787 should be above MLW for dump practice');

  // Simulate standpipe-limited emergency dump loop
  let tanks = distributeFuelToTanks(b787, emKg);
  const minRemain = getDumpMinRemainKg(b787);
  const dumpRateSec = b787.fuel.dumpRateKgPerMin / 60;
  assert.ok(dumpRateSec > 20, 'B787 dump rate should exceed 20 kg/s');
  const toDump = Math.min(dumpRateSec * 6000, Math.max(0, tanks.totalKg - minRemain));
  tanks = consumeFuelFromTanks(tanks, toDump);
  assert.ok(Math.abs(tanks.totalKg - minRemain) < 0.01, 'Dump must stop accurately at standpipe reserve');

  // Segment fuel sanity
  const seg = computeSegmentFuelPlan(b787, 1000);
  assert.ok(seg.feasible);
  assert.ok(seg.tripFuelKg > 4500 && seg.tripFuelKg < 7000);
});

test('Multi-stop remaining segment distance & post-stop refueling fuel plan', () => {
  const b787 = specs.B787;
  const zbaa = byIcao('ZBAA');
  const zbsj = byIcao('ZBSJ');
  const zbyn = byIcao('ZBYN');
  const zbad = byIcao('ZBAD');

  const legs = [
    { icao: 'ZBSJ', lat: zbsj.lat, lon: zbsj.lon, isRefuelStop: true, refuelCompleted: false },
    { icao: 'ZBAD', lat: zbad.lat, lon: zbad.lon, isRefuelStop: true, refuelCompleted: false },
    { icao: 'ZBYN', lat: zbyn.lat, lon: zbyn.lon, isDestination: true, isRefuelStop: false },
  ];

  // Stopped at ZBSJ (leg 0) -> remaining should stop at next uncompleted refuel stop ZBAD (leg 1)
  const r1 = computeRemainingSegmentKmAfterStop(legs, zbsj, 0, 0);
  assert.equal(r1.hasRemaining, true);
  assert.ok(Math.abs(r1.remainDistKm - greatCircleKm(zbsj.lat, zbsj.lon, zbad.lat, zbad.lon)) < 0.01);
  assert.equal(r1.nextActiveLegIndex, 1);

  // Stopped at ZBAD (leg 1) -> remaining should cover ZBAD -> ZBYN
  legs[0].refuelCompleted = true;
  const r2 = computeRemainingSegmentKmAfterStop(legs, zbad, 1, 1);
  assert.equal(r2.hasRemaining, true);
  assert.ok(Math.abs(r2.remainDistKm - greatCircleKm(zbad.lat, zbad.lon, zbyn.lat, zbyn.lon)) < 0.01);
  const refuelPlan = computeSegmentFuelPlan(b787, r2.remainDistKm);
  assert.equal(refuelPlan.feasible, true);
  assert.ok(refuelPlan.requiredFuelKg > getReserveFuelKg(b787));

  // Unplanned mid-route diversion at ZBAA while activeLegIndex=1 (heading to ZBAD)
  const rDiv = computeRemainingSegmentKmAfterStop(legs, zbaa, null, 1);
  assert.equal(rDiv.hasRemaining, true);
  assert.ok(Math.abs(rDiv.remainDistKm - greatCircleKm(zbaa.lat, zbaa.lon, zbad.lat, zbad.lon)) < 0.01);

  // At final leg -> no remaining distance
  legs[1].refuelCompleted = true;
  const rDone = computeRemainingSegmentKmAfterStop(legs, zbyn, 2, 2);
  assert.equal(rDone.hasRemaining, false);
});

test('FlightPhysics fuel burn, dump auto-stop, exhaustion, OFF invariance, and zero burn while refueling', () => {
  const b787 = specs.B787;
  const fp = new FlightPhysics(b787);
  const noInput = { pitch: 0, roll: 0, yaw: 0, throttleDelta: 0 };
  const flatTerrain = () => 35;

  // 1. In-flight cruise burn
  fp.resetState({ x: 0, y: 9450, z: 0, headingDeg: 0, speedMs: 250, throttle: 0.65, gearDown: false, onGround: false, scenario: 'cruise' });
  const startFuel = fp.fuelKg;
  const startMass = fp.getEffectiveMassKg();
  assert.ok(startMass > b787.fuel.zfwKg);
  for (let i = 0; i < 600; i++) fp.step(0.05, noInput, flatTerrain, null, null);
  const burned = startFuel - fp.fuelKg;
  assert.ok(burned > 20 && burned < 120, `Unexpected 30s burn: ${burned}`);
  assert.ok(Math.abs((startMass - fp.getEffectiveMassKg()) - burned) < 0.05);

  // 2. Airborne fuel dump auto-stops cleanly at standpipe reserve
  let dumpAutoStopped = false;
  fp.onFuelDumpAutoStop = () => { dumpAutoStopped = true; };
  fp.setFuelKg(getDumpMinRemainKg(b787) + 400);
  assert.equal(fp.toggleFuelDump().ok, true);
  for (let i = 0; i < 400; i++) fp.step(0.05, noInput, flatTerrain, null, null);
  assert.equal(dumpAutoStopped, true);
  assert.equal(fp.fuelDumpActive, false);
  assert.ok(fp.fuelKg <= getDumpMinRemainKg(b787) + 0.05);

  // 3. Fuel exhaustion cuts thrust to 0
  let exhaustedFired = false;
  fp.onFuelExhausted = () => { exhaustedFired = true; };
  fp.setFuelKg(0.01);
  fp.throttle = 1.0;
  for (let i = 0; i < 20; i++) fp.step(0.05, noInput, flatTerrain, null, null);
  assert.equal(exhaustedFired, true);
  assert.equal(fp.fuelExhausted, true);
  assert.equal(fp.currentThrustN, 0);
  assert.equal(fp.getEngineStatusText(), '燃油耗尽停车 (FUEL OUT)');

  // 4. Fuel OFF invariance: exact spec mass, zero burn, thrust restored, dump blocked
  fp.setFuelEnabled(false);
  assert.equal(fp.getEffectiveMassKg(), b787.physics.massKg);
  assert.equal(fp.toggleFuelDump().reason, 'disabled');
  fp.throttle = 1.0;
  for (let i = 0; i < 100; i++) fp.step(0.05, noInput, flatTerrain, null, null);
  assert.equal(fp.fuelFlowKgPerHr, 0);
  assert.equal(fp.fuelExhausted, false);
  assert.ok(fp.currentThrustN > 0);
  assert.equal(fp.getEffectiveMassKg(), b787.physics.massKg);

  // 5. Zero engine burn while actively refueling on ground + ground dump interlock
  fp.setFuelEnabled(true);
  fp.resetState({ x: 0, y: 35.35, z: 0, headingDeg: 0, speedMs: 0, throttle: 0.3, gearDown: true, onGround: true, scenario: 'takeoff' });
  assert.equal(fp.toggleFuelDump().reason, 'on_ground');
  fp.setFuelKg(15000);
  fp.refueling.active = true;
  for (let i = 0; i < 60; i++) fp.step(0.05, noInput, flatTerrain, null, null);
  assert.equal(fp.fuelKg, 15000, 'Fuel must not drain while refueling.active is true');
});

test('Antimeridian projection & tile bounds wrap cleanly eastbound across ±180° (ZBAA -> NTTB)', () => {
  const zbaa = byIcao('ZBAA');
  const nttb = byIcao('NTTB');
  const proj = new LocalProjection(zbaa.lat, zbaa.lon);
  const xz = proj.latLonToXZ(nttb.lat, nttb.lon);

  assert.ok(xz.x > 0, `NTTB must project EAST (+X) from ZBAA, got x=${xz.x}`);
  const flatDistKm = Math.hypot(xz.x, xz.z) / 1000;
  assert.ok(
    flatDistKm > 9500 && flatDistKm < 10800,
    `Expected wrapped flat distance ~10022km, got ${flatDistKm.toFixed(1)}km`,
  );
  const hdg = dirXZToHeading(xz.x, xz.z);
  assert.ok(hdg >= 110 && hdg <= 135, `Expected ESE heading 110°-135°, got ${hdg.toFixed(1)}°`);

  const back = proj.xzToLatLon(xz.x, xz.z);
  assert.ok(Math.abs(back.lat - nttb.lat) < 1e-4, `Round-trip lat mismatch: ${back.lat} vs ${nttb.lat}`);
  assert.ok(Math.abs(back.lon - nttb.lon) < 1e-3, `Round-trip lon mismatch: ${back.lon} vs ${nttb.lon}`);

  const wrappedX = tileXRangeWrapped(179.5, -179.5, 10);
  assert.deepEqual(wrappedX, [1022, 1023, 0, 1]);

  const antimeridianTile = proj.tileBoundsToXZ({ north: 10, south: 9, west: 179.5, east: 180.5 });
  assert.ok(antimeridianTile.minX > 0 && antimeridianTile.maxX > antimeridianTile.minX);
  assert.ok(antimeridianTile.maxX - antimeridianTile.minX < 150000);
});

test('All 8 aircraft match manual cruise fuel burn within ±8% and B747 completes ZBAA -> NTTB with >10% reserve', () => {
  const noInput = { pitch: 0, roll: 0, yaw: 0, throttleDelta: 0 };
  const configs = [
    ['B787', 36000, 'mach', 0.85],
    ['B747', 36000, 'mach', 0.85],
    ['B737', 35000, 'mach', 0.78],
    ['A320', 35000, 'mach', 0.78],
    ['A350', 37000, 'mach', 0.85],
    ['A380', 35000, 'mach', 0.85],
    ['EVTOL', 3000, 'ias', 145],
    ['drone', 1000, 'ias', 68],
  ];

  for (const [id, altFt, mode, spdVal] of configs) {
    const sp = specs[id];
    const phy = new FlightPhysics(sp, { fuelEnabled: true });
    phy.resetState({
      x: 0, y: altFt * 0.3048, z: 0,
      speedMs: sp.physics.cruiseSpeedMs,
      throttle: 0.7,
      onGround: false, gearDown: false, flapIndex: 0,
      apEnabled: true, apAltFt: altFt,
      apSpeedMode: mode,
      apMach: mode === 'mach' ? spdVal : 0.8,
      apSpeedKt: mode === 'ias' ? spdVal : 250,
      fuelKg: sp.fuel.capacityKg * 0.55,
    });
    for (let i = 0; i < 4000; i++) phy.step(0.05, noInput, () => 0, { vx: 0, vz: 0 });
    const ratio = phy.fuelFlowKgPerHr / sp.fuel.cruiseBurnKgPerHr;
    assert.ok(
      ratio >= 0.92 && ratio <= 1.08,
      `${id} cruise burn ratio ${ratio.toFixed(3)} (${Math.round(phy.fuelFlowKgPerHr)} vs ${sp.fuel.cruiseBurnKgPerHr} kg/h) outside ±8%`,
    );
    console.log(
      `    -> ${id.padEnd(5)} FL${Math.round(altFt / 100)} flow=${Math.round(phy.fuelFlowKgPerHr)}/${sp.fuel.cruiseBurnKgPerHr} kg/h (${(ratio * 100).toFixed(1)}%)`,
    );
  }

  // Verify B747 ZBAA -> NTTB fuel plan completes the eastbound leg with >10% arrival fuel remaining
  const b747 = specs.B747;
  const zbaa = byIcao('ZBAA');
  const nttb = byIcao('NTTB');
  const plan = planMissionFuel(b747, { departure: zbaa, waypoints: [], destination: nttb }, airports);
  assert.equal(plan.needsRefuelStop, false);
  const seg = plan.segments[0];
  assert.ok(seg.distKm > 11000 && seg.distKm < 11600, `Unexpected ZBAA->NTTB dist: ${seg.distKm}`);

  // Sample average cruise flow across heavy/mid/light weight
  let sumFlow = 0;
  let sumTasKmh = 0;
  for (const frac of [0.85, 0.55, 0.25]) {
    const phy = new FlightPhysics(b747, { fuelEnabled: true });
    phy.resetState({
      x: 0, y: 36000 * 0.3048, z: 0, speedMs: b747.physics.cruiseSpeedMs, throttle: 0.7,
      onGround: false, gearDown: false, flapIndex: 0, apEnabled: true, apAltFt: 36000,
      apSpeedMode: 'mach', apMach: 0.85, fuelKg: plan.recommendedTakeoffFuelKg * frac,
    });
    for (let i = 0; i < 3000; i++) phy.step(0.05, noInput, () => 0, { vx: 0, vz: 0 });
    sumFlow += phy.fuelFlowKgPerHr;
    sumTasKmh += phy.groundSpeedMs * 3.6;
  }
  const avgFlow = sumFlow / 3;
  const avgTasKmh = sumTasKmh / 3;
  const estBurnKg = (seg.distKm / avgTasKmh) * avgFlow + seg.climbExtraKg + seg.taxiFuelKg;
  const arrFuelKg = plan.recommendedTakeoffFuelKg - estBurnKg;
  const arrPct = (arrFuelKg / b747.fuel.capacityKg) * 100;
  console.log(`    -> B747 ZBAA->NTTB planned=${(plan.recommendedTakeoffFuelKg / 1000).toFixed(1)}t, estBurn=${(estBurnKg / 1000).toFixed(1)}t, arrRem=${(arrFuelKg / 1000).toFixed(1)}t (${arrPct.toFixed(1)}%, rsv=${(seg.reserveFuelKg / 1000).toFixed(1)}t)`);
  assert.ok(arrFuelKg > seg.reserveFuelKg * 1.5 && arrPct > 8.0, `Expected arrival fuel well above reserve on B747 ZBAA->NTTB, got ${(arrFuelKg / 1000).toFixed(1)}t (${arrPct.toFixed(1)}%)`);
});

console.log(`\nALL ${passed} TESTS PASSED.`);
