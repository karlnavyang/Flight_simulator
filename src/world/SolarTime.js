import { DEG2RAD, RAD2DEG } from './geo.js';

const MS_PER_DAY = 86400000;

/**
 * Computes accurate astronomical solar elevation, azimuth, and Three.js world-space
 * sun direction vector (+X = East, -Z = North, +Y = Up) from UTC timestamp & lat/lon.
 * Based on the NOAA / Meeus low-precision solar coordinates algorithm (~0.01° accuracy).
 */
export function computeSolarPosition(utcMs, latDeg, lonDeg) {
  const safeLat = Math.max(-89.9, Math.min(89.9, Number.isFinite(latDeg) ? latDeg : 40.08));
  const safeLon = Number.isFinite(lonDeg) ? lonDeg : 116.6;

  // Julian Day & Julian Century from J2000.0
  const jd = utcMs / MS_PER_DAY + 2440587.5;
  const T = (jd - 2451545.0) / 36525.0;

  // Geometric mean longitude & mean anomaly of the Sun (degrees)
  const L0 = (280.46646 + T * (36000.76983 + 0.0003032 * T)) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const Mrad = M * DEG2RAD;

  // Eccentricity of Earth's orbit
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);

  // Sun equation of center & true longitude
  const C =
    Math.sin(Mrad) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    Math.sin(2 * Mrad) * (0.019993 - 0.000101 * T) +
    Math.sin(3 * Mrad) * 0.000289;
  const trueLong = L0 + C;

  // Apparent longitude & mean obliquity of the ecliptic
  const omega = 125.04 - 1934.136 * T;
  const lambda = trueLong - 0.00569 - 0.00478 * Math.sin(omega * DEG2RAD);
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(omega * DEG2RAD);

  const epsRad = eps * DEG2RAD;
  const lambdaRad = lambda * DEG2RAD;

  // Solar declination
  const sinDecl = Math.sin(epsRad) * Math.sin(lambdaRad);
  const declRad = Math.asin(Math.max(-1, Math.min(1, sinDecl)));

  // Equation of time (minutes)
  const y = Math.tan(epsRad * 0.5) ** 2;
  const L0rad = L0 * DEG2RAD;
  const eqTimeMin =
    4 *
    RAD2DEG *
    (y * Math.sin(2 * L0rad) -
      2 * e * Math.sin(Mrad) +
      4 * e * y * Math.sin(Mrad) * Math.cos(2 * L0rad) -
      0.5 * y * y * Math.sin(4 * L0rad) -
      1.25 * e * e * Math.sin(2 * Mrad));

  // UTC minutes since 00:00 UTC
  const d = new Date(utcMs);
  const utcMinutes =
    d.getUTCHours() * 60 +
    d.getUTCMinutes() +
    d.getUTCSeconds() / 60 +
    d.getUTCMilliseconds() / 60000;

  // True solar time (minutes, wrapped to [0, 1440)) & hour angle (degrees, -180..+180)
  const tst = (((utcMinutes + eqTimeMin + 4 * safeLon) % 1440) + 1440) % 1440;
  const haDeg = tst / 4 < 0 ? tst / 4 + 180 : tst / 4 - 180;
  const haRad = haDeg * DEG2RAD;
  const latRad = safeLat * DEG2RAD;

  // Solar zenith & true elevation
  const cosZenith = Math.max(
    -1,
    Math.min(1, Math.sin(latRad) * Math.sin(declRad) + Math.cos(latRad) * Math.cos(declRad) * Math.cos(haRad)),
  );
  const zenithRad = Math.acos(cosZenith);
  const trueElevDeg = 90 - zenithRad * RAD2DEG;

  // Atmospheric refraction correction (NOAA formula, keeps sunrise/sunset exact at horizon)
  let refractionDeg = 0;
  if (trueElevDeg > 85) {
    refractionDeg = 0;
  } else if (trueElevDeg > 5) {
    const te = Math.tan(trueElevDeg * DEG2RAD);
    refractionDeg = (58.1 / te - 0.07 / (te ** 3) + 0.000086 / (te ** 5)) / 3600;
  } else if (trueElevDeg > -0.575) {
    refractionDeg =
      (1735 + trueElevDeg * (-518.2 + trueElevDeg * (103.4 + trueElevDeg * (-12.79 + trueElevDeg * 0.711)))) / 3600;
  } else {
    refractionDeg = (-20.774 / Math.tan(trueElevDeg * DEG2RAD)) / 3600;
  }
  const elevationDeg = Math.max(-90, Math.min(90, trueElevDeg + refractionDeg));

  // Solar azimuth (degrees clockwise from True North: 0=N, 90=E, 180=S, 270=W)
  const sinZenith = Math.sin(zenithRad);
  let azimuthDeg = 180;
  if (sinZenith > 1e-6) {
    const cosAz = Math.max(
      -1,
      Math.min(1, (Math.sin(latRad) * cosZenith - Math.sin(declRad)) / (Math.cos(latRad) * sinZenith)),
    );
    const azAngle = Math.acos(cosAz) * RAD2DEG;
    azimuthDeg = haDeg > 0 ? (azAngle + 180) % 360 : (540 - azAngle) % 360;
  }

  // Convert (elevationDeg, azimuthDeg) to simulator world vector (+X=East, -Z=North, +Y=Up)
  const elRad = elevationDeg * DEG2RAD;
  const azRad = azimuthDeg * DEG2RAD;
  const cosEl = Math.cos(elRad);
  const sunDir = {
    x: Math.sin(azRad) * cosEl,
    y: Math.sin(elRad),
    z: -Math.cos(azRad) * cosEl,
  };

  // Semantic phase for cockpit/airport lights & UI chips
  const isMorning = haDeg <= 0;
  let phase = 'day';
  if (elevationDeg < -5.5) {
    phase = 'night';
  } else if (elevationDeg < 10.5) {
    phase = isMorning ? 'dawn' : 'dusk';
  } else {
    phase = 'day';
  }

  return {
    elevationDeg,
    azimuthDeg,
    declinationDeg: declRad * RAD2DEG,
    hourAngleDeg: haDeg,
    isMorning,
    phase,
    sunDir,
  };
}

/**
 * Resolves the civil timezone offset (in minutes from UTC) for the aircraft's current coordinates.
 * Mainland China uses unified China Standard Time (UTC+8); elsewhere uses standard 15° longitude zones.
 */
export function getTimeZoneOffsetMinutes(latDeg, lonDeg, countryHint = '') {
  const safeLat = Number.isFinite(latDeg) ? latDeg : 40.08;
  const safeLon = Number.isFinite(lonDeg) ? lonDeg : 116.6;

  if (
    countryHint === '中国' ||
    (safeLat >= 18.0 && safeLat <= 53.8 && safeLon >= 73.4 && safeLon <= 135.2)
  ) {
    return 480; // UTC+8
  }

  const hours = Math.max(-12, Math.min(14, Math.round(safeLon / 15)));
  return hours * 60;
}

/** Formats UTC offset minutes into compact label like "UTC+8", "UTC-5", "UTC+0". */
export function formatUtcOffsetLabel(offsetMinutes) {
  const totalMin = Math.round(offsetMinutes);
  const sign = totalMin >= 0 ? '+' : '-';
  const absMin = Math.abs(totalMin);
  const h = Math.floor(absMin / 60);
  const m = absMin % 60;
  return m === 0 ? `UTC${sign}${h}` : `UTC${sign}${h}:${String(m).padStart(2, '0')}`;
}

/** Formats a UTC timestamp shifted by `offsetMinutes` as "YYYY-MM-DD HH:mm:ss". */
export function formatDateTimeWithOffset(utcMs, offsetMinutes = 0) {
  const shifted = new Date(utcMs + offsetMinutes * 60000);
  const y = shifted.getUTCFullYear();
  const mo = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const da = String(shifted.getUTCDate()).padStart(2, '0');
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  const ss = String(shifted.getUTCSeconds()).padStart(2, '0');
  return `${y}-${mo}-${da} ${hh}:${mm}:${ss}`;
}

/**
 * Computes a UTC timestamp on the same local calendar day at (latDeg, lonDeg) that places
 * the sun accurately at the requested quick-preset phase ('dawn' | 'day' | 'dusk' | 'night' | 'realtime').
 */
export function computePresetUtcMs(baseUtcMs, presetId, latDeg, lonDeg, countryHint = '') {
  if (presetId === 'realtime') {
    return Date.now();
  }

  const tzMin = getTimeZoneOffsetMinutes(latDeg, lonDeg, countryHint);
  const localRef = new Date((baseUtcMs || Date.now()) + tzMin * 60000);
  const localMidnightUtcMs =
    Date.UTC(localRef.getUTCFullYear(), localRef.getUTCMonth(), localRef.getUTCDate(), 0, 0, 0) -
    tzMin * 60000;

  // Evaluate solar declination & equation of time near local noon of this date
  const noonProbeMs = localMidnightUtcMs + 12 * 3600000;
  const probe = computeSolarPosition(noonProbeMs, latDeg, lonDeg);

  // Approximate UTC solar noon for this longitude (minutes from 00:00 UTC)
  const jd = noonProbeMs / MS_PER_DAY + 2440587.5;
  const T = (jd - 2451545.0) / 36525.0;
  const L0 = (280.46646 + T * (36000.76983 + 0.0003032 * T)) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const Mrad = M * DEG2RAD;
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const eps = 23.4393 - 0.013 * T;
  const y = Math.tan((eps * DEG2RAD) * 0.5) ** 2;
  const L0rad = L0 * DEG2RAD;
  const eqTimeMin =
    4 *
    RAD2DEG *
    (y * Math.sin(2 * L0rad) -
      2 * e * Math.sin(Mrad) +
      4 * e * y * Math.sin(Mrad) * Math.cos(2 * L0rad) -
      0.5 * y * y * Math.sin(4 * L0rad) -
      1.25 * e * e * Math.sin(2 * Mrad));

  const solarNoonLocalMinutes = 720 - 4 * lonDeg - eqTimeMin + tzMin;

  // Compute hour angle for target elevation (dawn ~ +5.5°, dusk ~ +4.0°)
  const latRad = Math.max(-85, Math.min(85, latDeg)) * DEG2RAD;
  const declRad = probe.declinationDeg * DEG2RAD;
  const solveHaMinutes = (targetElevDeg, fallbackMin) => {
    const sinEl = Math.sin(targetElevDeg * DEG2RAD);
    const denom = Math.cos(latRad) * Math.cos(declRad);
    if (Math.abs(denom) < 1e-5) return fallbackMin;
    const cosH = (sinEl - Math.sin(latRad) * Math.sin(declRad)) / denom;
    if (cosH < -1 || cosH > 1) return fallbackMin; // polar day/night fallback
    return Math.acos(cosH) * RAD2DEG * 4;
  };

  let targetLocalMin = solarNoonLocalMinutes;
  if (presetId === 'dawn') {
    const haMin = solveHaMinutes(5.5, 345);
    targetLocalMin = solarNoonLocalMinutes - haMin;
  } else if (presetId === 'day') {
    // Slightly after solar noon (~12:30 solar time) for crisp sunlit 3D relief shadows
    targetLocalMin = solarNoonLocalMinutes + 25;
  } else if (presetId === 'dusk') {
    const haMin = solveHaMinutes(4.0, 355);
    targetLocalMin = solarNoonLocalMinutes + haMin;
  } else if (presetId === 'night') {
    // Local astronomical night (~22:30 local solar time)
    targetLocalMin = solarNoonLocalMinutes + 630;
  }

  // Keep within the chosen local calendar date [0, 1440)
  const wrappedLocalMin = ((targetLocalMin % 1440) + 1440) % 1440;
  return Math.round(localMidnightUtcMs + wrappedLocalMin * 60000);
}
