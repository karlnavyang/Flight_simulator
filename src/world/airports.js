import { FT_TO_M, headingToDirXZ, dirXZToHeading, normalizeHeadingDeg } from './geo.js';

const PROVINCE_BY_REGION = {
  'CN-11': '北京',
  'CN-12': '天津',
  'CN-13': '河北',
  'CN-14': '山西',
  'CN-37': '山东',
};

/**
 * Bilingual Chinese names, priority ordering, real-world terminal side/style,
 * and verified real-world runway fallbacks/corrections for Beijing, Tianjin, Hebei, Shanxi & Shandong airports.
 *
 * terminalSide: +1 = right of primary runway (looking LE->HE), -1 = left of primary runway.
 * archStyle: 'zbaa_hub' | 'zbad_hub' | 'regional_modern' | 'regional_coastal' | 'vip_classic' | 'ga_airfield'
 */
const AIRPORT_CN_META = {
  ZBAA: {
    cnName: '北京首都国际机场',
    province: '北京',
    priority: 1,
    featured: true,
    archStyle: 'zbaa_hub',
    terminalSide: -1, // T3 sits WEST (left) of runway 01/19; T1/T2 sit between 18R and 18L
  },
  ZBAD: {
    cnName: '北京大兴国际机场',
    province: '北京',
    priority: 2,
    featured: true,
    archStyle: 'zbad_hub',
    terminalSide: -1, // Starfish terminal sits WEST-NORTHWEST (center of 4 runways) of 01L/19R
  },
  ZBTJ: {
    cnName: '天津滨海国际机场',
    province: '天津',
    priority: 3,
    featured: true,
    archStyle: 'regional_modern',
    terminalSide: 1,
  },
  ZBSJ: {
    cnName: '石家庄正定国际机场',
    province: '河北',
    priority: 4,
    featured: true,
    archStyle: 'regional_modern',
    terminalSide: -1, // T1/T2 sit NORTHEAST (left) of runway 15/33 (heading 147°)
  },
  ZBYN: {
    cnName: '太原武宿国际机场',
    province: '山西',
    priority: 5,
    featured: true,
    archStyle: 'regional_modern',
    terminalSide: -1,
  },
  ZSJN: {
    cnName: '济南遥墙国际机场',
    province: '山东',
    priority: 6,
    featured: true,
    archStyle: 'regional_modern',
    terminalSide: -1,
  },
  ZSQD: {
    cnName: '青岛胶东国际机场',
    province: '山东',
    priority: 7,
    featured: true,
    archStyle: 'regional_coastal',
    terminalSide: 1,
  },
  ZSYT: {
    cnName: '烟台蓬莱国际机场',
    province: '山东',
    priority: 8,
    featured: true,
    archStyle: 'regional_coastal',
    terminalSide: 1,
  },
  ZBDT: {
    cnName: '大同云冈国际机场',
    province: '山西',
    priority: 9,
    featured: true,
    archStyle: 'regional_modern',
    terminalSide: 1,
  },
  ZBYC: {
    cnName: '运城盐湖国际机场',
    province: '山西',
    priority: 10,
    featured: true,
    archStyle: 'regional_modern',
    terminalSide: 1,
  },
  ZBZJ: {
    cnName: '张家口宁远机场',
    province: '河北',
    priority: 11,
    featured: true,
    archStyle: 'regional_modern',
    terminalSide: 1, // Terminal sits SOUTHWEST (right) of runway 12/30
    runwayOverride: { leIdent: '12', heIdent: '30', headingDeg: 114, lengthM: 2500, widthM: 45, surface: 'CON' },
  },
  ZBDH: {
    cnName: '秦皇岛北戴河机场',
    province: '河北',
    priority: 12,
    featured: true,
    archStyle: 'regional_coastal',
    terminalSide: 1, // Terminal sits SOUTH (right) of runway 08/26
    runwayOverride: { leIdent: '08', heIdent: '26', headingDeg: 75, lengthM: 2600, widthM: 45, surface: 'CON' },
  },
  ZBHD: {
    cnName: '邯郸机场',
    province: '河北',
    priority: 13,
    featured: true,
    archStyle: 'regional_modern',
    terminalSide: 1, // Terminal sits SOUTHEAST (right) of runway 05/23
    runwayOverride: { leIdent: '05', heIdent: '23', headingDeg: 48, lengthM: 2600, widthM: 45, surface: 'CON' },
  },
  ZBCD: {
    cnName: '承德普宁机场',
    province: '河北',
    priority: 14,
    featured: true,
    archStyle: 'regional_modern',
    terminalSide: 1, // Terminal sits SOUTHWEST (right) of runway 12/30
    runwayOverride: { leIdent: '12', heIdent: '30', headingDeg: 114, lengthM: 2800, widthM: 45, surface: 'CON' },
  },
  ZBSN: {
    cnName: '唐山三女河机场',
    province: '河北',
    priority: 15,
    featured: true,
    typeOverride: 'medium_airport',
    archStyle: 'regional_modern',
    terminalSide: 1, // Civil terminal sits SOUTH (right) of runway 10/28
    runwayOverride: { leIdent: '10', heIdent: '28', headingDeg: 94, lengthM: 2700, widthM: 45, surface: 'CON' },
  },
  ZSWH: { cnName: '威海大水泊机场', province: '山东', priority: 16, featured: true, archStyle: 'regional_coastal', terminalSide: 1 },
  ZSLY: { cnName: '临沂启阳机场', province: '山东', priority: 17, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZSJG: { cnName: '济宁大安机场', province: '山东', priority: 18, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZSDY: { cnName: '东营胜利机场', province: '山东', priority: 19, featured: true, archStyle: 'regional_coastal', terminalSide: 1 },
  ZSWF: { cnName: '潍坊南苑机场', province: '山东', priority: 20, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZSRZ: { cnName: '日照山字河机场', province: '山东', priority: 21, featured: true, archStyle: 'regional_coastal', terminalSide: 1 },
  ZSHZ: { cnName: '菏泽牡丹机场', province: '山东', priority: 22, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZSZF: { cnName: '枣庄翼云机场', province: '山东', priority: 23, featured: true, typeOverride: 'medium_airport', archStyle: 'regional_modern', terminalSide: 1 },
  ZBLF: { cnName: '临汾尧都机场', province: '山西', priority: 24, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZBLL: { cnName: '吕梁大武机场', province: '山西', priority: 25, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZBCZ: { cnName: '长治王村机场', province: '山西', priority: 26, featured: true, typeOverride: 'medium_airport', archStyle: 'regional_modern', terminalSide: 1 },
  ZBXZ: { cnName: '忻州五台山机场', province: '山西', priority: 27, featured: true, typeOverride: 'medium_airport', archStyle: 'regional_modern', terminalSide: 1 },
  ZBSG: { cnName: '朔州滋润机场', province: '山西', priority: 28, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZBBB: {
    cnName: '北京西郊机场',
    province: '北京',
    priority: 29,
    featured: true,
    archStyle: 'vip_classic',
    terminalSide: 1, // VIP apron & terminal sit WEST (right of 18/36 heading 174°), matching satellite tile
    runwayOverride: { leIdent: '18', heIdent: '36', headingDeg: 174, lengthM: 2200, widthM: 45, surface: 'CON' },
  },
  ZBNJ: { cnName: '北京南郊机场', province: '北京', priority: 30, featured: false, archStyle: 'vip_classic', terminalSide: 1 },
  'CN-0090': { cnName: '沧州沧县机场', province: '河北', priority: 31, featured: false, archStyle: 'vip_classic', terminalSide: 1 },
  'CN-0006': { cnName: '北京沙河镇机场', province: '北京', priority: 32, featured: false, archStyle: 'vip_classic', terminalSide: 1 },
  'CN-0007': { cnName: '北京通县机场', province: '北京', priority: 33, featured: false, archStyle: 'vip_classic', terminalSide: 1 },
  ZBLX: { cnName: '北京良乡镇机场', province: '北京', priority: 34, featured: false, archStyle: 'vip_classic', terminalSide: 1 },
  'CN-0022': { cnName: '北京永宁机场', province: '北京', priority: 35, featured: false, archStyle: 'vip_classic', terminalSide: 1 },
  'CN-0018': { cnName: '天津唐官屯机场', province: '天津', priority: 36, featured: false, archStyle: 'vip_classic', terminalSide: 1 },
  'CN-0021': { cnName: '天津杨村机场', province: '天津', priority: 37, featured: false, archStyle: 'vip_classic', terminalSide: 1 },
  'CN-0013': { cnName: '河北丰宁机场', province: '河北', priority: 38, featured: false, archStyle: 'vip_classic', terminalSide: 1 },
  'CN-0025': { cnName: '唐山遵化机场', province: '河北', priority: 39, featured: false, archStyle: 'vip_classic', terminalSide: 1 },
  'CN-0094': { cnName: '衡水故城机场', province: '河北', priority: 40, featured: false, archStyle: 'vip_classic', terminalSide: 1 },
  'CN-0201': { cnName: '承德平泉机场', province: '河北', priority: 41, featured: false, archStyle: 'vip_classic', terminalSide: 1 },
  'CN-0015': { cnName: '朔州怀仁机场', province: '山西', priority: 42, featured: false, archStyle: 'vip_classic', terminalSide: 1 },
  'CN-0020': { cnName: '吕梁文水机场', province: '山西', priority: 43, featured: false, archStyle: 'vip_classic', terminalSide: 1 },
  'CN-0083': { cnName: '泰安果都机场', province: '山东', priority: 44, featured: false, archStyle: 'vip_classic', terminalSide: 1 },
  'CN-0092': { cnName: '青岛胶城机场', province: '山东', priority: 45, featured: false, archStyle: 'vip_classic', terminalSide: 1 },
  'CN-0096': { cnName: '烟台莱阳机场', province: '山东', priority: 46, featured: false, archStyle: 'vip_classic', terminalSide: 1 },
  'CN-0111': { cnName: '潍坊诸城机场', province: '山东', priority: 47, featured: false, archStyle: 'vip_classic', terminalSide: 1 },
};

function normalizeSurface(surfStr, fallback = 'CON') {
  const s = String(surfStr || '').toUpperCase();
  if (!s) return fallback;
  if (s.includes('CON') || s.includes('CEM')) return 'CON';
  if (s.includes('ASP') || s.includes('BIT') || s.includes('PEM') || s.includes('TAR')) return 'ASP';
  return fallback;
}

function parseHeadingFromIdent(ident) {
  if (!ident) return null;
  const m = String(ident).match(/^(\d{1,2})/);
  if (!m) return null;
  const num = parseInt(m[1], 10);
  if (Number.isNaN(num) || num < 1 || num > 36) return null;
  return normalizeHeadingDeg(num * 10);
}

/**
 * Loads Beijing, Tianjin, Hebei, Shanxi & Shandong airports from
 * terrain/airports/north_china_shandong_airports.json (small GA airfields excluded)
 * and guarantees every selectable airport has clean normalized runway geometry.
 */
export async function loadBeijingHebeiAirports() {
  const res = await fetch('./terrain/airports/north_china_shandong_airports.json');
  if (!res.ok) throw new Error(`Failed to load airport database: ${res.status}`);
  const raw = await res.json();

  const filtered = raw.filter((a) => {
    if (!PROVINCE_BY_REGION[a.iso_region]) return false;
    if (a.type === 'closed' || a.type === 'heliport' || a.type === 'seaplane_base') return false;
    if (a.type === 'small_airport' && !a.scheduled_service) return false;
    if (String(a.name || '').startsWith('[Duplicate]')) return false;
    return true;
  });

  const airports = filtered.map((a) => {
    const code = a.icao || a.ident;
    const meta = AIRPORT_CN_META[code] || {};
    const province = meta.province || PROVINCE_BY_REGION[a.iso_region] || '华北';
    const cnName = meta.cnName || a.name;
    const airportType = meta.typeOverride || a.type;
    const archStyle =
      meta.archStyle ||
      (airportType === 'large_airport'
        ? 'regional_modern'
        : airportType === 'small_airport'
          ? 'ga_airfield'
          : 'regional_modern');
    const terminalSide = meta.terminalSide ?? 1;
    const elevationM = a.elevation_ft != null ? a.elevation_ft * FT_TO_M : null;

    // Normalize runways (apply verified real-world overrides when database lacks endpoints/dimensions)
    let runways = (a.runways || []).filter((r) => r && (r.length_ft || 0) >= 2000);
    if (meta.runwayOverride && runways.length <= 1) {
      const ov = meta.runwayOverride;
      runways = [
        {
          id: runways[0]?.id || `${code}-RWY1`,
          length_ft: ov.lengthM / FT_TO_M,
          width_ft: ov.widthM / FT_TO_M,
          surface: ov.surface,
          lighted: true,
          closed: false,
          le_ident: ov.leIdent,
          he_ident: ov.heIdent,
          le_heading_deg: ov.headingDeg,
          he_heading_deg: normalizeHeadingDeg(ov.headingDeg + 180),
          le_lat: null,
          le_lon: null,
          he_lat: null,
          he_lon: null,
        },
      ];
    } else if (runways.length === 0) {
      runways = [
        {
          id: `${code}-SYN1`,
          length_ft: airportType === 'large_airport' ? 10500 : airportType === 'small_airport' ? 3200 : 7800,
          width_ft: airportType === 'small_airport' ? 100 : 148,
          surface: airportType === 'small_airport' ? 'ASP' : 'CON',
          lighted: true,
          closed: false,
          le_ident: '18',
          he_ident: '36',
          le_heading_deg: 175,
          he_heading_deg: 355,
          le_lat: null,
          le_lon: null,
          he_lat: null,
          he_lon: null,
        },
      ];
    }

    const normalizedRunways = runways.map((r, idx) => {
      const isGa = archStyle === 'ga_airfield';
      const lengthM = Math.max(isGa ? 750 : 1400, (r.length_ft || (isGa ? 2800 : 8500)) * FT_TO_M);
      const widthM = Math.max(isGa ? 28 : 42, (r.width_ft || (isGa ? 100 : 148)) * FT_TO_M);
      const leIdent = r.le_ident || '18';
      const heIdent = r.he_ident || '36';
      const surface = normalizeSurface(r.surface, isGa ? 'ASP' : 'CON');

      let headingDeg =
        r.le_heading_deg != null
          ? normalizeHeadingDeg(r.le_heading_deg)
          : parseHeadingFromIdent(leIdent) ?? 180;

      const hasEndpoints =
        r.le_lat != null && r.le_lon != null && r.he_lat != null && r.he_lon != null;

      return {
        id: r.id || `${code}-R${idx}`,
        leIdent,
        heIdent,
        label: `${leIdent} / ${heIdent}`,
        lengthM,
        widthM,
        surface,
        headingDeg,
        lighted: r.lighted !== false,
        hasEndpoints,
        leLat: hasEndpoints ? r.le_lat : null,
        leLon: hasEndpoints ? r.le_lon : null,
        heLat: hasEndpoints ? r.he_lat : null,
        heLon: hasEndpoints ? r.he_lon : null,
      };
    });

    return {
      icao: code,
      iata: a.iata || '',
      name: a.name,
      cnName,
      province,
      region: a.iso_region,
      type: airportType,
      archStyle,
      terminalSide,
      lat: a.lat,
      lon: a.lon,
      elevationM,
      priority: meta.priority ?? (airportType === 'large_airport' ? 25 : airportType === 'medium_airport' ? 50 : 80),
      featured: Boolean(meta.featured),
      runways: normalizedRunways,
    };
  });

  airports.sort((a, b) => a.priority - b.priority || a.icao.localeCompare(b.icao));
  return airports;
}

/**
 * Projects an airport's runways into Three.js local XZ meters using the active LocalProjection.
 */
export function resolveAirportRunwaysLocal(airport, projection) {
  const apCenter = projection.latLonToXZ(airport.lat, airport.lon);
  return airport.runways.map((r) => {
    let leX, leZ, heX, heZ, headingDeg, lengthM;
    if (r.hasEndpoints) {
      const le = projection.latLonToXZ(r.leLat, r.leLon);
      const he = projection.latLonToXZ(r.heLat, r.heLon);
      leX = le.x;
      leZ = le.z;
      heX = he.x;
      heZ = he.z;
      const dx = heX - leX;
      const dz = heZ - leZ;
      lengthM = Math.hypot(dx, dz);
      headingDeg = dirXZToHeading(dx, dz);
    } else {
      lengthM = r.lengthM;
      headingDeg = r.headingDeg;
      const dir = headingToDirXZ(headingDeg);
      const half = lengthM / 2;
      leX = apCenter.x - dir.x * half;
      leZ = apCenter.z - dir.z * half;
      heX = apCenter.x + dir.x * half;
      heZ = apCenter.z + dir.z * half;
    }

    const centerX = (leX + heX) / 2;
    const centerZ = (leZ + heZ) / 2;
    const dir = headingToDirXZ(headingDeg);
    const right = { x: -dir.z, z: dir.x }; // right-hand perpendicular in XZ

    return {
      ...r,
      leX,
      leZ,
      heX,
      heZ,
      centerX,
      centerZ,
      lengthM,
      headingDeg,
      reverseHeadingDeg: normalizeHeadingDeg(headingDeg + 180),
      dir,
      right,
    };
  });
}
