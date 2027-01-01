/**
 * Geographic coordinate projection & Web Mercator tile utilities.
 * World convention (ENU in Three.js):
 *   +X = East (meters)
 *   +Y = Up / Elevation MSL (meters)
 *   -Z = North (meters)
 * Heading convention:
 *   0° = North (-Z), 90° = East (+X), 180° = South (+Z), 270° = West (-X)
 */

export const EARTH_RADIUS_M = 6378137;
export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;
export const FT_TO_M = 0.3048;
export const M_TO_FT = 3.28084;
export const MS_TO_KT = 1.943844;
export const KT_TO_MS = 0.514444;

export function wrapLonDeg(lon) {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

export function shortestDeltaLonDeg(fromLon, toLon) {
  let d = ((((toLon - fromLon) % 360) + 540) % 360) - 180;
  if (d <= -180) d += 360;
  return d;
}

export function tileXRangeWrapped(westLon, eastLon, z) {
  const n = 1 << z;
  const maxCoord = n - 1;
  const tW = clamp(latLonToTile(0, wrapLonDeg(westLon), z).x, 0, maxCoord);
  const tE = clamp(latLonToTile(0, wrapLonDeg(eastLon), z).x, 0, maxCoord);
  const out = [];
  if (tW <= tE) {
    for (let tx = tW; tx <= tE; tx++) out.push(tx);
  } else {
    for (let tx = tW; tx <= maxCoord; tx++) out.push(tx);
    for (let tx = 0; tx <= tE; tx++) out.push(tx);
  }
  return out;
}

export class LocalProjection {
  constructor(originLat = 40.077349, originLon = 116.596702) {
    this.setOrigin(originLat, originLon);
  }

  setOrigin(lat, lon) {
    this.originLat = lat;
    this.originLon = lon;
    this.cosLat = Math.cos(lat * DEG2RAD);
    this.metersPerDegLat = 111132.92 - 559.82 * Math.cos(2 * lat * DEG2RAD);
    this.metersPerDegLon = 111412.84 * this.cosLat;
  }

  /** Convert (lat, lon) to Three.js world (x, z) in meters (antimeridian-safe shortest east/west delta). */
  latLonToXZ(lat, lon) {
    const dLon = shortestDeltaLonDeg(this.originLon, lon);
    const x = dLon * this.metersPerDegLon;
    const z = -(lat - this.originLat) * this.metersPerDegLat;
    return { x, z };
  }

  /** Convert Three.js world (x, z) in meters back to (lat, lon). */
  xzToLatLon(x, z) {
    const lon = wrapLonDeg(this.originLon + x / this.metersPerDegLon);
    const lat = clamp(this.originLat - z / this.metersPerDegLat, -85.0511, 85.0511);
    return { lat, lon };
  }

  /** Convert Web Mercator tile bounds to local XZ bounds safely across the ±180° antimeridian. */
  tileBoundsToXZ(bounds) {
    const midLon = (bounds.west + bounds.east) * 0.5;
    const halfSpanLon = (bounds.east - bounds.west) * 0.5;
    const cx = shortestDeltaLonDeg(this.originLon, midLon) * this.metersPerDegLon;
    const halfW = halfSpanLon * this.metersPerDegLon;
    const zNorth = -(bounds.north - this.originLat) * this.metersPerDegLat;
    const zSouth = -(bounds.south - this.originLat) * this.metersPerDegLat;
    return {
      minX: cx - halfW,
      maxX: cx + halfW,
      minZ: Math.min(zNorth, zSouth),
      maxZ: Math.max(zNorth, zSouth),
      cx,
      cz: (zNorth + zSouth) * 0.5,
    };
  }
}

/** Web Mercator fractional tile coordinates for a given lat/lon/zoom. */
export function latLonToTileFloat(lat, lon, z) {
  const n = Math.pow(2, z);
  const clampedLat = clamp(lat, -85.0511, 85.0511);
  const wrappedLon = wrapLonDeg(lon);
  const latRad = clampedLat * DEG2RAD;
  const x = ((wrappedLon + 180) / 360) * n;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { x, y };
}

export function latLonToTile(lat, lon, z) {
  const f = latLonToTileFloat(lat, lon, z);
  return { x: Math.floor(f.x), y: Math.floor(f.y), fx: f.x, fy: f.y };
}

export function tileToLatLon(x, y, z) {
  const n = Math.pow(2, z);
  const lon = (x / n) * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n)));
  const lat = latRad * RAD2DEG;
  return { lat, lon };
}

export function tileBounds(x, y, z) {
  const nw = tileToLatLon(x, y, z);
  const se = tileToLatLon(x + 1, y + 1, z);
  return {
    north: nw.lat,
    west: nw.lon,
    south: se.lat,
    east: se.lon,
  };
}

export function normalizeHeadingDeg(deg) {
  return ((deg % 360) + 360) % 360;
}

export function shortestAngleDiffDeg(targetDeg, currentDeg) {
  let diff = ((targetDeg - currentDeg + 540) % 360) - 180;
  return diff;
}

/** Heading in degrees (0=N, 90=E) to unit horizontal vector (dx, dz). */
export function headingToDirXZ(headingDeg) {
  const rad = headingDeg * DEG2RAD;
  return {
    x: Math.sin(rad),
    z: -Math.cos(rad),
  };
}

/** Horizontal vector (dx, dz) to heading in degrees (0=N, 90=E). */
export function dirXZToHeading(dx, dz) {
  return normalizeHeadingDeg(Math.atan2(dx, -dz) * RAD2DEG);
}

export function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}
