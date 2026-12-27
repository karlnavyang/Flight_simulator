import * as THREE from 'three/webgpu';
import airChinaPhoenixUrl from './liveries/air_china_phoenix.jpg';
import airChinaWordmarkUrl from './liveries/air_china_wordmark.png';
import chinaSouthernKapokUrl from './liveries/china_southern_kapok.png';
import chinaSouthernWordmarkUrl from './liveries/china_southern_wordmark.png';
import aaFlightSymbolUrl from './liveries/aa_flight_symbol.jpg';
import emiratesLogoUrl from './liveries/emirates_logo.png';
import anaLogoUrl from './liveries/ana_logo.png';
import chinaAirlinesWordmarkUrl from './liveries/china_airlines_wordmark.png';
import chinaAirlinesSealUrl from './liveries/china_airlines_seal.png';

/**
 * Unified 4K PBR Parametric Airline Livery Engine for all 6 Blender HQ Airliners:
 *   B787, B747, B737, A320, A350, A380
 * paired freely with all 7 Preset Airlines:
 *   1. airchina       — 中国国际航空 (Air China)
 *   2. csn            — 中国南方航空 (China Southern Airlines)
 *   3. american       — 美国航空 (American Airlines)
 *   4. emirates       — 阿联酋航空 (Emirates — 2023 fluttering UAE flag tail & gold wordmark)
 *   5. ana            — 全日空 (ANA · All Nippon Airways)
 *   6. chinaairlines  — 中华航空 (China Airlines — plum blossom tail & seal script)
 *   7. british        — 英国航空 (British Airways — Chatham Dockyard Union Flag tail & Speedmarque)
 *
 * Uses exact world-Y level UV inverse mapping matching Blender `_shared/airframe.py` so every
 * same-deck cabin window row, door sill, and horizontal cheatline stays 100% straight and level
 * across nose taper, upper-deck hump, and upswept tailcone. Generates aligned 4K Albedo,
 * 4K Night Cabin Emissive, 2K Sobel Normal Map, and 2K PBR Roughness Map.
 */

const FUSE_W = 4096;
const FUSE_H = 2048;
const HALF_H = FUSE_H * 0.5; // 1024 px per side (Port: y 0..1024, Starboard: y 1024..2048)

const PBR_W = 2048;
const PBR_H = 1024;
const PBR_SCALE = PBR_W / FUSE_W; // 0.5x crisp Sobel normal + roughness map

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// Caches
const assetCache = new Map();
const texturePackCache = new Map();
const structuralPbrCache = new Map(); // Shared per aircraftId (Normal + Roughness)

// ============================================================================
// 1. EXACT METRIC AIRFRAME BLUEPRINTS (MATCHING BLENDER HULL.PY LEVEL-Y UVs)
// ============================================================================

export const AIRFRAME_BLUEPRINTS = {
  B787: {
    id: 'B787',
    typeLabel: 'BOEING 787-8',
    length: 64.52,
    yMid: 0.013,
    yHalf: 3.020,
    hasWinglet: false,
    isDoubleDeck: false,
    deckLayout: 'single',
    windowStyle: 'b787',
    doorStyle: 'boeing',
    yBelly: -0.82,
    yCheat: -0.34,
    seams: [6.4, 14.2, 23.8, 33.4, 42.0, 51.4, 56.8],
    decks: [
      {
        name: 'main',
        yWin: 0.52,
        winWM: 0.28,
        winHM: 0.46,
        ranges: [
          [8.6, 19.4, 0.57],
          [22.9, 35.3, 0.57],
          [38.9, 51.5, 0.57],
        ],
      },
    ],
    doors: [
      { s: 6.85, yBot: -0.58, yTop: 1.32, wM: 1.08, isMain: true },
      { s: 21.15, yBot: -0.58, yTop: 1.32, wM: 1.08, isMain: true },
      { s: 37.10, yBot: -0.58, yTop: 1.32, wM: 1.08, isMain: true },
      { s: 53.35, yBot: -0.58, yTop: 1.32, wM: 1.08, isMain: true },
    ],
    overwingExits: [],
    cargoDoors: [
      { s: 14.8, yCenter: -1.32, wM: 1.85, hM: 1.38 },
      { s: 44.6, yCenter: -1.32, wM: 1.85, hM: 1.38 },
    ],
    // Flag strictly closest to nose, cleanly ahead of Door 1 & well aft of cockpit windshield!
    flagZone: { s: 4.85, y: 0.62, wM: 1.18, hM: 0.74 },
    typeStencil: { s: 4.55, y: -0.26, sizeM: 0.16 },
    titleZone: { sStart: 8.8, sEnd: 33.0, yCenter: 1.56, maxHM: 1.12 },
    regZone: { s: 49.4, y: 1.34, sizeM: 0.44 },
    anaSweep: { s0: 4.5, y0: -0.95, s1: 36.0, y1: -0.45, s2: 61.5, y2: 0.65, thickM: 0.72 },
    finMetrics: { uScale: 1.468, cx: 682, cy: 278, leRootX: 165, teRootX: 822, leTipX: 775, teTipX: 1012, yRootPy: 468, yTipPy: 8, redJoinFrac: 0.896 },
  },

  B747: {
    id: 'B747',
    typeLabel: 'BOEING 747-8I',
    length: 76.25,
    yMid: 0.815,
    yHalf: 4.080,
    hasWinglet: false,
    isDoubleDeck: true,
    deckLayout: 'hump',
    windowStyle: 'boeing',
    doorStyle: 'boeing',
    yBelly: -0.90,
    yCheat: -0.36,
    seams: [9.5, 19.5, 31.5, 44.5, 58.0, 66.0],
    decks: [
      {
        name: 'main',
        yWin: 0.46,
        winWM: 0.25,
        winHM: 0.38,
        ranges: [
          [4.6, 8.6, 0.57],
          [12.0, 20.1, 0.57],
          [23.3, 32.3, 0.57],
          [35.5, 45.8, 0.57],
          [49.1, 59.6, 0.57],
        ],
      },
      {
        name: 'upper',
        yWin: 3.71,
        winWM: 0.24,
        winHM: 0.36,
        ranges: [
          [10.6, 15.0, 0.56],
          [18.1, 24.1, 0.56],
        ],
      },
    ],
    doors: [
      { s: 10.25, yBot: -0.60, yTop: 1.28, wM: 1.08, isMain: true },
      { s: 21.65, yBot: -0.60, yTop: 1.28, wM: 1.08, isMain: true },
      { s: 33.85, yBot: -0.60, yTop: 1.28, wM: 1.08, isMain: true },
      { s: 47.45, yBot: -0.60, yTop: 1.28, wM: 1.08, isMain: true },
      { s: 61.45, yBot: -0.60, yTop: 1.28, wM: 1.08, isMain: true },
      { s: 16.55, yBot: 2.74, yTop: 4.22, wM: 0.90, isMain: false },
    ],
    overwingExits: [],
    cargoDoors: [
      { s: 15.8, yCenter: -1.45, wM: 2.15, hM: 1.48 },
      { s: 53.5, yCenter: -1.45, wM: 2.15, hM: 1.48 },
    ],
    // Flag placed cleanly on upper-deck panel between cockpit side window & first upper-deck passenger window!
    flagZone: { s: 8.45, y: 3.69, wM: 1.38, hM: 0.68 },
    typeStencil: { s: 6.65, y: -0.34, sizeM: 0.18 },
    titleZone: { sStart: 12.6, sEnd: 42.0, yCenter: 1.84, maxHM: 1.28 },
    regZone: { s: 56.8, y: 1.52, sizeM: 0.48 },
    anaSweep: { s0: 5.5, y0: -1.05, s1: 42.0, y1: -0.52, s2: 72.5, y2: 0.72, thickM: 0.82 },
    finMetrics: { uScale: 1.188, cx: 696, cy: 278, leRootX: 155, teRootX: 788, leTipX: 816, teTipX: 1009, yRootPy: 472, yTipPy: 6, redJoinFrac: 0.863 },
  },

  B737: {
    id: 'B737',
    typeLabel: 'BOEING 737-800',
    length: 39.47,
    yMid: 0.038,
    yHalf: 2.050,
    hasWinglet: true,
    wingletStyle: 'blended',
    isDoubleDeck: false,
    deckLayout: 'single',
    windowStyle: 'boeing',
    doorStyle: 'boeing',
    yBelly: -0.54,
    yCheat: -0.22,
    seams: [5.0, 11.2, 16.6, 22.8, 28.4, 33.5],
    decks: [
      {
        name: 'main',
        yWin: 0.48,
        winWM: 0.24,
        winHM: 0.35,
        ranges: [
          [7.0, 16.2, 0.54],
          [19.8, 29.8, 0.54],
        ],
      },
    ],
    doors: [
      { s: 5.45, yBot: -0.50, yTop: 1.24, wM: 0.88, isMain: true },
      { s: 31.65, yBot: -0.50, yTop: 1.24, wM: 0.88, isMain: true },
    ],
    overwingExits: [
      { s: 17.45, yBot: -0.06, yTop: 0.96, wM: 0.58 },
      { s: 18.65, yBot: -0.06, yTop: 0.96, wM: 0.58 },
    ],
    cargoDoors: [
      { s: 10.4, yCenter: -0.92, wM: 1.22, hM: 0.92 },
      { s: 26.8, yCenter: -0.92, wM: 1.22, hM: 0.92 },
    ],
    flagZone: { s: 3.95, y: 0.54, wM: 0.86, hM: 0.54 },
    typeStencil: { s: 3.75, y: -0.22, sizeM: 0.13 },
    titleZone: { sStart: 7.0, sEnd: 23.8, yCenter: 1.20, maxHM: 0.74 },
    regZone: { s: 28.2, y: 1.06, sizeM: 0.34 },
    anaSweep: { s0: 3.4, y0: -0.62, s1: 21.0, y1: -0.32, s2: 37.8, y2: 0.42, thickM: 0.48 },
    finMetrics: { uScale: 1.220, cx: 740, cy: 278, leRootX: 210, teRootX: 874, leTipX: 785, teTipX: 1007, yRootPy: 468, yTipPy: 6, redJoinFrac: 0.836 },
  },

  A320: {
    id: 'A320',
    typeLabel: 'AIRBUS A320neo',
    length: 37.57,
    yMid: 0.013,
    yHalf: 2.110,
    hasWinglet: true,
    wingletStyle: 'sharklet',
    isDoubleDeck: false,
    deckLayout: 'single',
    windowStyle: 'airbus',
    doorStyle: 'airbus',
    yBelly: -0.56,
    yCheat: -0.24,
    seams: [4.8, 10.6, 15.8, 21.8, 27.2, 32.0],
    decks: [
      {
        name: 'main',
        yWin: 0.46,
        winWM: 0.24,
        winHM: 0.36,
        ranges: [
          [6.8, 15.2, 0.53],
          [18.8, 28.4, 0.53],
        ],
      },
    ],
    doors: [
      { s: 5.25, yBot: -0.54, yTop: 1.24, wM: 0.88, isMain: true },
      { s: 30.15, yBot: -0.54, yTop: 1.24, wM: 0.88, isMain: true },
    ],
    overwingExits: [
      { s: 16.55, yBot: -0.08, yTop: 0.94, wM: 0.58 },
      { s: 17.65, yBot: -0.08, yTop: 0.94, wM: 0.58 },
    ],
    cargoDoors: [
      { s: 9.8, yCenter: -0.94, wM: 1.28, hM: 0.94 },
      { s: 25.4, yCenter: -0.94, wM: 1.28, hM: 0.94 },
    ],
    flagZone: { s: 3.85, y: 0.52, wM: 0.86, hM: 0.54 },
    typeStencil: { s: 3.65, y: -0.24, sizeM: 0.13 },
    titleZone: { sStart: 6.8, sEnd: 22.8, yCenter: 1.20, maxHM: 0.74 },
    regZone: { s: 26.8, y: 1.06, sizeM: 0.34 },
    anaSweep: { s0: 3.2, y0: -0.64, s1: 19.8, y1: -0.34, s2: 35.8, y2: 0.40, thickM: 0.48 },
    finMetrics: { uScale: 1.424, cx: 694, cy: 278, leRootX: 165, teRootX: 832, leTipX: 782, teTipX: 1004, yRootPy: 468, yTipPy: 6, redJoinFrac: 0.871 },
  },

  A350: {
    id: 'A350',
    typeLabel: 'AIRBUS A350-900',
    length: 66.80,
    yMid: 0.003,
    yHalf: 3.090,
    hasWinglet: true,
    wingletStyle: 'scimitar',
    isDoubleDeck: false,
    deckLayout: 'single',
    windowStyle: 'airbus',
    doorStyle: 'airbus',
    yBelly: -0.84,
    yCheat: -0.36,
    seams: [6.2, 14.5, 24.5, 34.5, 44.0, 52.5, 58.2],
    decks: [
      {
        name: 'main',
        yWin: 0.48,
        winWM: 0.27,
        winHM: 0.42,
        ranges: [
          [8.5, 18.8, 0.57],
          [22.4, 35.9, 0.57],
          [39.6, 52.5, 0.57],
        ],
      },
    ],
    doors: [
      { s: 6.65, yBot: -0.62, yTop: 1.28, wM: 1.08, isMain: true },
      { s: 20.65, yBot: -0.62, yTop: 1.28, wM: 1.08, isMain: true },
      { s: 37.80, yBot: -0.62, yTop: 1.28, wM: 1.08, isMain: true },
      { s: 54.35, yBot: -0.62, yTop: 1.28, wM: 1.08, isMain: true },
    ],
    overwingExits: [],
    cargoDoors: [
      { s: 14.5, yCenter: -1.36, wM: 1.88, hM: 1.40 },
      { s: 45.8, yCenter: -1.36, wM: 1.88, hM: 1.40 },
    ],
    flagZone: { s: 8.95, y: 1.54, wM: 1.24, hM: 0.66 },
    typeStencil: { s: 4.55, y: -0.28, sizeM: 0.16 },
    titleZone: { sStart: 10.35, sEnd: 35.0, yCenter: 1.56, maxHM: 1.08 },
    regZone: { s: 50.2, y: 1.32, sizeM: 0.44 },
    anaSweep: { s0: 4.8, y0: -0.96, s1: 37.5, y1: -0.46, s2: 63.5, y2: 0.65, thickM: 0.74 },
    finMetrics: { uScale: 1.403, cx: 660, cy: 278, leRootX: 120, teRootX: 720, leTipX: 792, teTipX: 1015, yRootPy: 478, yTipPy: 6, redJoinFrac: 0.896 },
  },

  A380: {
    id: 'A380',
    typeLabel: 'AIRBUS A380-800',
    length: 72.72,
    yMid: 0.139,
    yHalf: 4.260,
    hasWinglet: true,
    wingletStyle: 'fence',
    isDoubleDeck: true,
    deckLayout: 'full',
    windowStyle: 'airbus',
    doorStyle: 'airbus',
    yBelly: -1.96,
    yCheat: -1.46,
    seams: [7.0, 16.5, 28.0, 39.5, 51.0, 61.5],
    decks: [
      {
        name: 'main',
        yWin: -0.58,
        winWM: 0.27,
        winHM: 0.41,
        ranges: [
          [9.2, 17.0, 0.58],
          [20.6, 30.0, 0.58],
          [33.6, 44.0, 0.58],
          [47.6, 58.0, 0.58],
        ],
      },
      {
        name: 'upper',
        yWin: 2.15,
        winWM: 0.26,
        winHM: 0.39,
        ranges: [
          [13.2, 28.1, 0.58],
          [31.7, 44.2, 0.58],
          [47.4, 57.2, 0.58],
        ],
      },
    ],
    doors: [
      { s: 7.40, yBot: -1.66, yTop: 0.24, wM: 1.08, isMain: true },
      { s: 18.80, yBot: -1.66, yTop: 0.24, wM: 1.08, isMain: true },
      { s: 31.80, yBot: -1.66, yTop: 0.24, wM: 1.08, isMain: true },
      { s: 45.80, yBot: -1.66, yTop: 0.24, wM: 1.08, isMain: true },
      { s: 59.80, yBot: -1.66, yTop: 0.24, wM: 1.08, isMain: true },
      { s: 11.40, yBot: 1.18, yTop: 2.98, wM: 1.00, isMain: false },
      { s: 29.90, yBot: 1.18, yTop: 2.98, wM: 1.00, isMain: false },
      { s: 59.00, yBot: 1.18, yTop: 2.98, wM: 1.00, isMain: false },
    ],
    overwingExits: [],
    cargoDoors: [
      { s: 14.0, yCenter: -2.52, wM: 2.05, hM: 1.48 },
      { s: 48.2, yCenter: -2.52, wM: 2.05, hM: 1.48 },
    ],
    // Flag near nose cleanly ahead of Upper Door 1 & above cockpit windshield!
    flagZone: { s: 8.55, y: 1.98, wM: 1.42, hM: 0.88 },
    typeStencil: { s: 5.15, y: -0.30, sizeM: 0.18 },
    // Huge panoramic billboard band between main-deck and upper-deck windows!
    titleZone: { sStart: 12.6, sEnd: 43.0, yCenter: 0.78, maxHM: 1.82 },
    regZone: { s: 53.6, y: 0.84, sizeM: 0.48 },
    anaSweep: { s0: 6.2, y0: -2.10, s1: 40.5, y1: -1.45, s2: 69.5, y2: 0.55, thickM: 0.92 },
    finMetrics: { uScale: 1.579, cx: 664, cy: 278, leRootX: 80, teRootX: 765, leTipX: 768, teTipX: 1012, yRootPy: 488, yTipPy: 6, redJoinFrac: 0.846 },
  },
};

// ============================================================================
// 2. PRESET AIRLINE CATALOG (6 REQUESTED AIRLINES, COMPATIBLE WITH ALL 6 AIRLINERS)
// ============================================================================

export const AIRLINE_PRESETS = [
  {
    id: 'airchina',
    airlineCn: '中国国际航空',
    airlineEn: 'Air China',
    iata: 'CA',
    country: '中国',
    swatch: ['#ffffff', '#004f9f', '#e60012'],
    registrations: { B787: 'B-7877', B747: 'B-2487', B737: 'B-5498', A320: 'B-328L', A350: 'B-308M', A380: 'B-6188' },
    fuselagePbr: { roughness: 0.25, metalness: 0.14, clearcoat: 0.46, envMapIntensity: 0.54 },
    finPbr: { roughness: 0.24, metalness: 0.14, clearcoat: 0.42, envMapIntensity: 0.52 },
    nacellePbr: { roughness: 0.24, metalness: 0.18, clearcoat: 0.42, envMapIntensity: 0.55 },
    wingletPbr: { roughness: 0.24, metalness: 0.16, clearcoat: 0.42, envMapIntensity: 0.52 },
  },
  {
    id: 'csn',
    airlineCn: '中国南方航空',
    airlineEn: 'China Southern',
    iata: 'CZ',
    country: '中国',
    swatch: ['#ffffff', '#008fd5', '#e51937'],
    registrations: { B787: 'B-2725', B747: 'B-2473', B737: 'B-1781', A320: 'B-30C5', A350: 'B-308T', A380: 'B-6136' },
    fuselagePbr: { roughness: 0.24, metalness: 0.14, clearcoat: 0.46, envMapIntensity: 0.54 },
    finPbr: { roughness: 0.23, metalness: 0.16, clearcoat: 0.44, envMapIntensity: 0.54 },
    nacellePbr: { roughness: 0.24, metalness: 0.18, clearcoat: 0.42, envMapIntensity: 0.55 },
    wingletPbr: { roughness: 0.23, metalness: 0.16, clearcoat: 0.44, envMapIntensity: 0.54 },
  },
  {
    id: 'american',
    airlineCn: '美国航空',
    airlineEn: 'American Airlines',
    iata: 'AA',
    country: '美国',
    swatch: ['#cfd6df', '#0057a8', '#d61834'],
    registrations: { B787: 'N800AN', B747: 'N747AA', B737: 'N908NN', A320: 'N401AN', A350: 'N350AA', A380: 'N380AA' },
    fuselagePbr: { roughness: 0.25, metalness: 0.28, clearcoat: 0.44, envMapIntensity: 0.58 },
    finPbr: { roughness: 0.24, metalness: 0.22, clearcoat: 0.42, envMapIntensity: 0.54 },
    nacellePbr: { roughness: 0.24, metalness: 0.28, clearcoat: 0.42, envMapIntensity: 0.58 },
    wingletPbr: { roughness: 0.24, metalness: 0.22, clearcoat: 0.42, envMapIntensity: 0.54 },
  },
  {
    id: 'emirates',
    airlineCn: '阿联酋航空',
    airlineEn: 'Emirates',
    iata: 'EK',
    country: '阿联酋',
    swatch: ['#faf8f4', '#c59b3c', '#d71920'],
    registrations: { B787: 'A6-EKA', B747: 'A6-EKB', B737: 'A6-EKC', A320: 'A6-EKD', A350: 'A6-EXA', A380: 'A6-EOE' },
    fuselagePbr: { roughness: 0.23, metalness: 0.18, clearcoat: 0.50, envMapIntensity: 0.56 },
    finPbr: { roughness: 0.23, metalness: 0.16, clearcoat: 0.46, envMapIntensity: 0.54 },
    nacellePbr: { roughness: 0.23, metalness: 0.18, clearcoat: 0.44, envMapIntensity: 0.55 },
    wingletPbr: { roughness: 0.22, metalness: 0.16, clearcoat: 0.46, envMapIntensity: 0.54 },
  },
  {
    id: 'ana',
    airlineCn: '全日空 ANA',
    airlineEn: 'All Nippon Airways',
    iata: 'NH',
    country: '日本',
    swatch: ['#ffffff', '#003893', '#0099e5'],
    registrations: { B787: 'JA801A', B747: 'JA8958', B737: 'JA83AN', A320: 'JA211A', A350: 'JA350A', A380: 'JA381A' },
    fuselagePbr: { roughness: 0.24, metalness: 0.16, clearcoat: 0.46, envMapIntensity: 0.54 },
    finPbr: { roughness: 0.23, metalness: 0.18, clearcoat: 0.44, envMapIntensity: 0.54 },
    nacellePbr: { roughness: 0.24, metalness: 0.20, clearcoat: 0.42, envMapIntensity: 0.55 },
    wingletPbr: { roughness: 0.23, metalness: 0.18, clearcoat: 0.44, envMapIntensity: 0.54 },
  },
  {
    id: 'chinaairlines',
    airlineCn: '中华航空',
    airlineEn: 'China Airlines',
    iata: 'CI',
    country: '中国台湾',
    swatch: ['#ffffff', '#e67896', '#162c54'],
    registrations: { B787: 'B-18801', B747: 'B-18215', B737: 'B-18659', A320: 'B-18101', A350: 'B-18901', A380: 'B-18380' },
    fuselagePbr: { roughness: 0.23, metalness: 0.15, clearcoat: 0.48, envMapIntensity: 0.55 },
    finPbr: { roughness: 0.23, metalness: 0.15, clearcoat: 0.46, envMapIntensity: 0.54 },
    nacellePbr: { roughness: 0.24, metalness: 0.18, clearcoat: 0.44, envMapIntensity: 0.55 },
    wingletPbr: { roughness: 0.23, metalness: 0.16, clearcoat: 0.46, envMapIntensity: 0.54 },
  },
  {
    id: 'british',
    airlineCn: '英国航空',
    airlineEn: 'British Airways',
    iata: 'BA',
    country: '英国',
    swatch: ['#ffffff', '#07236b', '#e21922'],
    registrations: { B787: 'G-ZBJA', B747: 'G-CIVB', B737: 'G-DOCB', A320: 'G-TTNA', A350: 'G-XWBA', A380: 'G-XLEA' },
    fuselagePbr: { roughness: 0.22, metalness: 0.16, clearcoat: 0.52, envMapIntensity: 0.56 },
    finPbr: { roughness: 0.21, metalness: 0.16, clearcoat: 0.50, envMapIntensity: 0.56 },
    nacellePbr: { roughness: 0.21, metalness: 0.22, clearcoat: 0.48, envMapIntensity: 0.58 },
    wingletPbr: { roughness: 0.22, metalness: 0.16, clearcoat: 0.48, envMapIntensity: 0.54 },
  },
];

export const AIRLINE_PRESET_MAP = Object.fromEntries(AIRLINE_PRESETS.map((a) => [a.id, a]));

// ============================================================================
// 3. ASSET LOADING & ALPHA EXTRACTION HELPERS
// ============================================================================

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = url;
  });
}

function makeCanvasTexture(canvas, { linear = false, anisotropy = 12 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = linear ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.anisotropy = anisotropy;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

async function getCachedAsset(key, loaderFn) {
  if (assetCache.has(key)) return assetCache.get(key);
  const val = await loaderFn();
  assetCache.set(key, val);
  return val;
}

/** Extracts clean RGBA cutout from JPEG/PNG brand marks and optionally tints them. */
function processImageCanvas(img, mode, tintRgb = null, cropRect = null) {
  const sx = cropRect ? Math.round(cropRect.x * img.width) : 0;
  const sy = cropRect ? Math.round(cropRect.y * img.height) : 0;
  const sw = cropRect ? Math.round(cropRect.w * img.width) : img.width;
  const sh = cropRect ? Math.round(cropRect.h * img.height) : img.height;

  const c = document.createElement('canvas');
  c.width = sw;
  c.height = sh;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

  if (mode === 'raw') return c;

  const imgData = ctx.getImageData(0, 0, sw, sh);
  const d = imgData.data;

  if (mode === 'air_china_red') {
    const [tr, tg, tb] = tintRgb || [230, 0, 18];
    for (let i = 0; i < d.length; i += 4) {
      const nonWhite = 255 - (d[i + 1] + d[i + 2]) * 0.5;
      const alpha = clamp((nonWhite - 24) / 185, 0, 1);
      d[i] = tr;
      d[i + 1] = tg;
      d[i + 2] = tb;
      d[i + 3] = Math.round(alpha * 255);
    }
  } else if (mode === 'aa_symbol') {
    const bgIdx = (8 * sw + 8) * 4;
    const bgR = d[bgIdx], bgG = d[bgIdx + 1], bgB = d[bgIdx + 2];
    for (let i = 0; i < d.length; i += 4) {
      const dist = Math.hypot(d[i] - bgR, d[i + 1] - bgG, d[i + 2] - bgB);
      d[i + 3] = Math.round(clamp((dist - 16) / 24, 0, 1) * 255);
    }
  } else if (mode === 'tint_alpha') {
    const [tr, tg, tb] = tintRgb || [255, 255, 255];
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] > 2) {
        d[i] = tr;
        d[i + 1] = tg;
        d[i + 2] = tb;
      }
    }
  } else if (mode === 'gold_gradient_alpha') {
    for (let y = 0; y < sh; y++) {
      const t = y / Math.max(1, sh - 1);
      // Authentic rich Emirates brushed metallic gold gradient (bright champagne top -> warm antique gold bottom)
      const r = Math.round(218 - t * 44);
      const g = Math.round(176 - t * 46);
      const b = Math.round(82 - t * 40);
      for (let x = 0; x < sw; x++) {
        const i = (y * sw + x) * 4;
        if (d[i + 3] > 2) {
          d[i] = r;
          d[i + 1] = g;
          d[i + 2] = b;
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return c;
}

async function loadBrandAssets(airlineId) {
  if (airlineId === 'airchina') {
    const [phoenixRed, wordmarkNavy] = await Promise.all([
      getCachedAsset('ac_phoenix_red', async () =>
        processImageCanvas(await loadImage(airChinaPhoenixUrl), 'air_china_red', [224, 0, 22]),
      ),
      getCachedAsset('ac_wordmark_navy', async () =>
        processImageCanvas(await loadImage(airChinaWordmarkUrl), 'tint_alpha', [16, 36, 74]),
      ),
    ]);
    return { phoenixRed, wordmarkNavy };
  }
  if (airlineId === 'csn') {
    const [kapok, wordmark] = await Promise.all([
      getCachedAsset('csn_kapok_raw', async () => loadImage(chinaSouthernKapokUrl)),
      getCachedAsset('csn_wordmark_raw', async () => loadImage(chinaSouthernWordmarkUrl)),
    ]);
    return { kapok, wordmark };
  }
  if (airlineId === 'american') {
    const aaSymbol = await getCachedAsset('aa_symbol_cutout', async () =>
      processImageCanvas(await loadImage(aaFlightSymbolUrl), 'aa_symbol'),
    );
    return { aaSymbol };
  }
  if (airlineId === 'emirates') {
    // Official Wikimedia Emirates_logo.svg: top 0..0.715 is Arabic calligraphy, bottom 0.70..1.0 is "Emirates" serif
    const [ekImg] = await Promise.all([getCachedAsset('ek_raw_img', async () => loadImage(emiratesLogoUrl))]);
    const [ekWordGold, ekArabicGold, ekArabicWhite, ekFullWhite] = await Promise.all([
      getCachedAsset('ek_word_gold', async () =>
        processImageCanvas(ekImg, 'gold_gradient_alpha', null, { x: 0.0, y: 0.695, w: 1.0, h: 0.305 }),
      ),
      getCachedAsset('ek_arabic_gold', async () =>
        processImageCanvas(ekImg, 'gold_gradient_alpha', null, { x: 0.25, y: 0.0, w: 0.50, h: 0.72 }),
      ),
      getCachedAsset('ek_arabic_white', async () =>
        processImageCanvas(ekImg, 'tint_alpha', [255, 255, 255], { x: 0.25, y: 0.0, w: 0.50, h: 0.72 }),
      ),
      getCachedAsset('ek_full_white', async () => processImageCanvas(ekImg, 'tint_alpha', [255, 255, 255])),
    ]);
    return { ekWordGold, ekArabicGold, ekArabicWhite, ekFullWhite };
  }
  if (airlineId === 'ana') {
    const [anaBlue, anaWhite] = await Promise.all([
      getCachedAsset('ana_blue_raw', async () => loadImage(anaLogoUrl)),
      getCachedAsset('ana_white', async () =>
        // Crop only the "ANA" letters (x: 0..0.64) in pure white for the Triton Blue vertical tail!
        processImageCanvas(await loadImage(anaLogoUrl), 'tint_alpha', [255, 255, 255], { x: 0.0, y: 0.06, w: 0.645, h: 0.94 }),
      ),
    ]);
    return { anaBlue, anaWhite };
  }
  if (airlineId === 'chinaairlines') {
    const [calWordmark, calSeal] = await Promise.all([
      getCachedAsset('cal_wordmark_raw', async () => loadImage(chinaAirlinesWordmarkUrl)),
      getCachedAsset('cal_seal_raw', async () => loadImage(chinaAirlinesSealUrl)),
    ]);
    return { calWordmark, calSeal };
  }
  return {};
}

// ============================================================================
// 4. LEVEL-Y COORDINATE CONVERSION (EXACT INVERSE OF BLENDER AIRFRAME.PY)
// ============================================================================

function makeSideMapper(bp, yOff, isStarboard, w = FUSE_W, halfH = HALF_H) {
  const sToX = (s) => (isStarboard ? (1.0 - s / bp.length) * w : (s / bp.length) * w);
  const yToFrac = (yM) => 0.5 + Math.asin(clamp((yM - bp.yMid) / bp.yHalf, -0.9999, 0.9999)) / Math.PI;
  const yToY = (yM) => yOff + halfH * (1.0 - yToFrac(yM));
  const dxPerM = w / bp.length;
  const dyPerM = (yM) => {
    const yn = clamp((yM - bp.yMid) / bp.yHalf, -0.96, 0.96);
    return halfH / (Math.PI * bp.yHalf * Math.sqrt(Math.max(0.05, 1.0 - yn * yn)));
  };
  return { sToX, yToFrac, yToY, dxPerM, dyPerM };
}

// ============================================================================
// 5. CRISP NATIONAL FLAGS (PLACED CLEANLY CLOSEST TO NOSE!)
// ============================================================================

function drawPRCFlag(ctx, x, y, w, h) {
  ctx.save();
  ctx.fillStyle = '#de2910';
  ctx.fillRect(x, y, w, h);
  const drawStar = (cx, cy, r, rot = 0) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const a1 = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
      const a2 = a1 + Math.PI / 5;
      if (i === 0) ctx.moveTo(Math.cos(a1) * r, Math.sin(a1) * r);
      else ctx.lineTo(Math.cos(a1) * r, Math.sin(a1) * r);
      ctx.lineTo(Math.cos(a2) * r * 0.382, Math.sin(a2) * r * 0.382);
    }
    ctx.closePath();
    ctx.fillStyle = '#ffde00';
    ctx.fill();
    ctx.restore();
  };
  drawStar(x + w * 0.167, y + h * 0.25, h * 0.155, 0);
  drawStar(x + w * 0.333, y + h * 0.10, h * 0.055, -0.4);
  drawStar(x + w * 0.400, y + h * 0.20, h * 0.055, -0.15);
  drawStar(x + w * 0.400, y + h * 0.35, h * 0.055, 0.2);
  drawStar(x + w * 0.333, y + h * 0.45, h * 0.055, 0.45);
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}

function drawUSFlag(ctx, x, y, w, h, flyRight = true) {
  ctx.save();
  if (!flyRight) {
    ctx.translate(x + w, y);
    ctx.scale(-1, 1);
    x = 0;
    y = 0;
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#b22234';
  for (let i = 0; i < 7; i++) {
    ctx.fillRect(x, y + (i * 2 * h) / 13, w, h / 13);
  }
  ctx.fillStyle = '#1b3668';
  ctx.fillRect(x, y, w * 0.42, (h * 7) / 13);
  ctx.fillStyle = '#ffffff';
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 5; c++) {
      ctx.beginPath();
      ctx.arc(x + w * (0.045 + c * 0.082), y + h * (0.07 + r * 0.125), Math.max(1.0, h * 0.028), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}

function drawUAEFlag(ctx, x, y, w, h, flyRight = true) {
  ctx.save();
  if (!flyRight) {
    ctx.translate(x + w, y);
    ctx.scale(-1, 1);
    x = 0;
    y = 0;
  }
  const hoistW = w * 0.26;
  const bandH = h / 3;
  ctx.fillStyle = '#00732f';
  ctx.fillRect(x + hoistW, y, w - hoistW, bandH);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x + hoistW, y + bandH, w - hoistW, bandH);
  ctx.fillStyle = '#111418';
  ctx.fillRect(x + hoistW, y + bandH * 2, w - hoistW, bandH);
  ctx.fillStyle = '#d71920';
  ctx.fillRect(x, y, hoistW, h);
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}

function drawJapanFlag(ctx, x, y, w, h) {
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#bc002d';
  ctx.beginPath();
  ctx.arc(x + w * 0.5, y + h * 0.5, h * 0.30, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(40,52,68,0.32)';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}

function drawUKFlag(ctx, x, y, w, h) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  // Royal Navy blue field
  ctx.fillStyle = '#012169';
  ctx.fillRect(x, y, w, h);

  // White St Andrew's diagonal saltire
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = h * 0.22;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y + h);
  ctx.moveTo(x + w, y);
  ctx.lineTo(x, y + h);
  ctx.stroke();

  // Red St Patrick's diagonal saltire
  ctx.strokeStyle = '#c8102e';
  ctx.lineWidth = h * 0.095;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y + h);
  ctx.moveTo(x + w, y);
  ctx.lineTo(x, y + h);
  ctx.stroke();

  // White St George's cross fimbriation
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x + w * 0.38, y, w * 0.24, h);
  ctx.fillRect(x, y + h * 0.32, w, h * 0.36);

  // Red St George's cross
  ctx.fillStyle = '#c8102e';
  ctx.fillRect(x + w * 0.43, y, w * 0.14, h);
  ctx.fillRect(x, y + h * 0.40, w, h * 0.20);

  ctx.restore();
  ctx.save();
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.lineWidth = 1.0;
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}

/**
 * Draws the authentic British Airways forward fuselage "Speedmarque" ribbon (verified from G-STBD nose photo!):
 *  - Port side: rounded fold at nose-left, long tapered red upper ribbon sweeping aft-right above windows,
 *    royal navy blue lower curved ribbon tucked neatly underneath sloping aft-down across Door 1.
 *  - Starboard side: clean horizontal mirror so the ribbon sweeps gracefully aft from nose on BOTH sides!
 */
function drawBritishSpeedmarque(ctx, xAnchor, yCenter, lenPx, hPx, isStarboard) {
  ctx.save();
  ctx.translate(xAnchor, yCenter);
  if (isStarboard) ctx.scale(-1, 1);

  const L = lenPx;
  const H = hPx;

  // 1. Subtle soft aerodynamic drop shadow under ribbon tip
  ctx.save();
  ctx.fillStyle = 'rgba(12, 26, 56, 0.10)';
  ctx.beginPath();
  ctx.moveTo(L * 0.10, -H * 0.14);
  ctx.bezierCurveTo(L * 0.42, -H * 0.18, L * 0.72, -H * 0.10, L * 1.02, -H * 0.04);
  ctx.bezierCurveTo(L * 0.70, -H * 0.02, L * 0.38, -H * 0.04, L * 0.10, -H * 0.02);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 2. Lower Royal Blue folded under-ribbon (sleek tapered curve matching real BA G-STBD nose photo!)
  const blueGrad = ctx.createLinearGradient(0, -H * 0.12, L * 0.34, H * 0.50);
  blueGrad.addColorStop(0.00, '#09246c');
  blueGrad.addColorStop(0.38, '#103896');
  blueGrad.addColorStop(0.75, '#1342ae');
  blueGrad.addColorStop(1.00, '#0a2978');
  ctx.fillStyle = blueGrad;
  ctx.beginPath();
  ctx.moveTo(0.0, -H * 0.04);
  ctx.bezierCurveTo(L * 0.02, -H * 0.22, L * 0.12, -H * 0.08, L * 0.20, H * 0.12);
  ctx.bezierCurveTo(L * 0.26, H * 0.25, L * 0.31, H * 0.32, L * 0.36, H * 0.36);
  ctx.bezierCurveTo(L * 0.27, H * 0.43, L * 0.20, H * 0.45, L * 0.13, H * 0.39);
  ctx.bezierCurveTo(L * 0.05, H * 0.29, -L * 0.01, H * 0.13, 0.0, -H * 0.04);
  ctx.closePath();
  ctx.fill();

  // Subtle white silk highlight groove separating the blue fold from the red top fold
  ctx.strokeStyle = 'rgba(235, 244, 255, 0.52)';
  ctx.lineWidth = Math.max(1.4, H * 0.028);
  ctx.beginPath();
  ctx.moveTo(L * 0.015, -H * 0.07);
  ctx.bezierCurveTo(L * 0.08, -H * 0.14, L * 0.17, H * 0.05, L * 0.29, H * 0.29);
  ctx.stroke();

  // 3. Upper Iconic Crimson-Red sweeping Speedmarque ribbon (rounded nose hook -> razor-sleek aft taper!)
  const redGrad = ctx.createLinearGradient(0, -H * 0.35, L, -H * 0.12);
  redGrad.addColorStop(0.00, '#cc141c');
  redGrad.addColorStop(0.09, '#f23238');
  redGrad.addColorStop(0.18, '#f8a2a6'); // Authentic glossy silk fold specular sheen on nose-curve!
  redGrad.addColorStop(0.30, '#e81922');
  redGrad.addColorStop(0.76, '#de161e');
  redGrad.addColorStop(0.95, '#b81219');
  redGrad.addColorStop(1.00, 'rgba(160, 20, 28, 0.25)');
  ctx.fillStyle = redGrad;
  ctx.beginPath();
  ctx.moveTo(0.0, -H * 0.04);
  ctx.bezierCurveTo(-L * 0.01, -H * 0.32, L * 0.08, -H * 0.44, L * 0.22, -H * 0.42);
  ctx.bezierCurveTo(L * 0.46, -H * 0.39, L * 0.76, -H * 0.27, L * 1.00, -H * 0.11);
  ctx.bezierCurveTo(L * 0.72, -H * 0.11, L * 0.46, -H * 0.15, L * 0.22, -H * 0.17);
  ctx.bezierCurveTo(L * 0.12, -H * 0.18, L * 0.04, -H * 0.15, 0.0, -H * 0.04);
  ctx.closePath();
  ctx.fill();

  // Delicate lower silver-grey feathered air-trail under the red ribbon tip
  const trailGrad = ctx.createLinearGradient(L * 0.18, -H * 0.16, L * 0.96, -H * 0.08);
  trailGrad.addColorStop(0.0, 'rgba(130, 142, 160, 0.36)');
  trailGrad.addColorStop(0.65, 'rgba(160, 170, 184, 0.22)');
  trailGrad.addColorStop(1.0, 'rgba(180, 188, 200, 0.0)');
  ctx.fillStyle = trailGrad;
  ctx.beginPath();
  ctx.moveTo(L * 0.18, -H * 0.16);
  ctx.bezierCurveTo(L * 0.48, -H * 0.15, L * 0.75, -H * 0.11, L * 0.98, -H * 0.10);
  ctx.bezierCurveTo(L * 0.72, -H * 0.06, L * 0.44, -H * 0.09, L * 0.22, -H * 0.10);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

/** Draws the refined miniature British Airways Royal Coat of Arms crest positioned aft of the wordmark. */
function drawBritishCoatOfArms(ctx, cx, cy, hPx) {
  ctx.save();
  ctx.translate(cx, cy);
  const s = hPx * 0.5;
  ctx.strokeStyle = 'rgba(72, 82, 98, 0.78)';
  ctx.fillStyle = 'rgba(92, 102, 118, 0.62)';
  ctx.lineWidth = Math.max(1.0, s * 0.055);

  // Central heraldic shield
  ctx.beginPath();
  ctx.moveTo(-s * 0.26, -s * 0.32);
  ctx.lineTo(s * 0.26, -s * 0.32);
  ctx.lineTo(s * 0.26, s * 0.08);
  ctx.quadraticCurveTo(s * 0.22, s * 0.34, 0, s * 0.46);
  ctx.quadraticCurveTo(-s * 0.22, s * 0.34, -s * 0.26, s * 0.08);
  ctx.closePath();
  ctx.stroke();

  // Inner shield quartering & winged chevrons
  ctx.beginPath();
  ctx.moveTo(-s * 0.22, -s * 0.06);
  ctx.lineTo(s * 0.22, -s * 0.06);
  ctx.moveTo(0, -s * 0.30);
  ctx.lineTo(0, s * 0.40);
  ctx.stroke();

  // Crown & winged helm crest atop shield
  ctx.beginPath();
  ctx.moveTo(-s * 0.22, -s * 0.44);
  ctx.lineTo(-s * 0.14, -s * 0.68);
  ctx.lineTo(0, -s * 0.54);
  ctx.lineTo(s * 0.14, -s * 0.68);
  ctx.lineTo(s * 0.22, -s * 0.44);
  ctx.closePath();
  ctx.fill();

  // Left & right heraldic supporters (winged lion & winged Pegasus silhouettes)
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(dir * s * 0.28, s * 0.26);
    ctx.bezierCurveTo(dir * s * 0.54, s * 0.12, dir * s * 0.64, -s * 0.22, dir * s * 0.44, -s * 0.46);
    ctx.bezierCurveTo(dir * s * 0.36, -s * 0.26, dir * s * 0.34, -s * 0.04, dir * s * 0.28, s * 0.08);
    ctx.closePath();
    ctx.fill();
  }

  // Lower motto scroll ribbon ("To Fly. To Serve.")
  ctx.beginPath();
  ctx.moveTo(-s * 0.58, s * 0.52);
  ctx.quadraticCurveTo(0, s * 0.72, s * 0.58, s * 0.52);
  ctx.quadraticCurveTo(0, s * 0.86, -s * 0.58, s * 0.52);
  ctx.fill();

  ctx.restore();
}

// ============================================================================
// 6. HIGH-CRAFT PHOTOREALISTIC CABIN WINDOWS, DOORS & PBR HEIGHT/ROUGHNESS MAPS
// ============================================================================

/** Deterministic pseudo-random in [0, 1) for realistic window blind & cabin lighting diversity */
function winRand(seed) {
  const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Draws a multi-layer photorealistic cabin window onto albedo + night emissive + optional height/roughness:
 *  - Subtle skin cutout highlight/shadow bevel
 *  - Dark matte EPDM weather gasket
 *  - Stepped metallic inner reveal frame with upper recess shadow & lower rim catch-light
 *  - Deep multi-stop polycarbonate glass reflection + subtle seat silhouette + variable window shade
 *  - Pixel-aligned warm cabin interior glow clipped strictly below the pulled blind!
 */
function drawHiResCabinWindow(ctx, eCtx, x, y, w, h, style, seed, hCtx = null, rCtx = null) {
  const rx = w * 0.5;
  const ry = h * 0.5;
  const rad = style === 'b787' ? Math.min(rx * 0.82, ry * 0.48) : Math.min(rx * 0.92, ry * 0.56);

  // Deterministic shade position: ~62% open, ~18% 1/3 down, ~12% 2/3 down, ~8% closed
  const rShade = winRand(seed * 1.37 + 3.1);
  const shadeFrac = rShade < 0.62 ? 0.0 : rShade < 0.80 ? 0.32 : rShade < 0.92 ? 0.64 : 0.94;
  const rTemp = winRand(seed * 2.71 + 11.7);

  ctx.save();

  // 1. Subtle fuselage cutout micro-bevel (top dark recessed lip, bottom subtle paint glint)
  ctx.beginPath();
  ctx.roundRect(x - rx - 2.6, y - ry - 2.6, w + 5.2, h + 5.2, rad + 2.4);
  const bevGrad = ctx.createLinearGradient(x, y - ry - 3, x, y + ry + 3);
  bevGrad.addColorStop(0.0, 'rgba(30, 40, 54, 0.42)');
  bevGrad.addColorStop(0.45, 'rgba(130, 144, 162, 0.28)');
  bevGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.48)');
  ctx.fillStyle = bevGrad;
  ctx.fill();

  // 2. Outer metallic/silver-grey airbus/boeing reveal bezel ring
  ctx.beginPath();
  ctx.roundRect(x - rx - 1.5, y - ry - 1.5, w + 3.0, h + 3.0, rad + 1.4);
  ctx.fillStyle = style === 'airbus' ? 'rgba(154, 166, 180, 0.92)' : 'rgba(134, 146, 160, 0.88)';
  ctx.fill();

  // 3. Recessed dark EPDM silicone weather gasket
  ctx.beginPath();
  ctx.roundRect(x - rx - 0.5, y - ry - 0.5, w + 1.0, h + 1.0, rad + 0.5);
  ctx.fillStyle = '#1f2630';
  ctx.fill();

  // 4. Clip interior glass pane
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x - rx + 1.0, y - ry + 1.0, w - 2.0, h - 2.0, Math.max(2, rad - 1.0));
  ctx.clip();

  // Deep multi-layer tinted polycarbonate glass gradient
  const glassGrad = ctx.createLinearGradient(x, y - ry, x, y + ry);
  if (style === 'b787') {
    // Signature subtle blue-slate electrochromic tint on 787
    glassGrad.addColorStop(0.0, '#091525');
    glassGrad.addColorStop(0.42, '#132740');
    glassGrad.addColorStop(0.76, '#1f3e5f');
    glassGrad.addColorStop(1.0, '#365e85');
  } else {
    glassGrad.addColorStop(0.0, '#0a1420');
    glassGrad.addColorStop(0.46, '#16283d');
    glassGrad.addColorStop(0.78, '#233f5c');
    glassGrad.addColorStop(1.0, '#3a5d7f');
  }
  ctx.fillStyle = glassGrad;
  ctx.fillRect(x - rx, y - ry, w, h);

  // Subtle dark cabin seat headrest silhouette in lower-right corner
  ctx.fillStyle = 'rgba(8, 14, 22, 0.45)';
  ctx.beginPath();
  ctx.ellipse(x + rx * 0.22, y + ry * 0.62, rx * 0.48, ry * 0.46, 0, 0, Math.PI * 2);
  ctx.fill();

  // Realistic pulled cabin window blind/shade (off-white/cream ribbed panel)
  if (shadeFrac > 0.05) {
    const shadeH = (h - 2.0) * shadeFrac;
    const sg = ctx.createLinearGradient(x, y - ry + 1, x, y - ry + 1 + shadeH);
    sg.addColorStop(0.0, '#b9c0c9');
    sg.addColorStop(0.75, '#d6dce3');
    sg.addColorStop(1.0, '#9aa3af');
    ctx.fillStyle = sg;
    ctx.fillRect(x - rx + 1.0, y - ry + 1.0, w - 2.0, shadeH);
    // Shade bottom pull-tab shadow line
    ctx.fillStyle = 'rgba(20, 28, 38, 0.55)';
    ctx.fillRect(x - rx + 1.0, y - ry + 1.0 + shadeH - 1.4, w - 2.0, 2.2);
  }

  // Crisp diagonal specular sky reflection glint across outer pane
  const glintGrad = ctx.createLinearGradient(x - rx, y - ry, x + rx * 0.6, y + ry * 0.2);
  glintGrad.addColorStop(0.0, 'rgba(230, 245, 255, 0.34)');
  glintGrad.addColorStop(0.45, 'rgba(210, 234, 255, 0.14)');
  glintGrad.addColorStop(1.0, 'rgba(210, 234, 255, 0.0)');
  ctx.fillStyle = glintGrad;
  ctx.beginPath();
  ctx.moveTo(x - rx, y - ry);
  ctx.lineTo(x + rx * 0.45, y - ry);
  ctx.lineTo(x - rx * 0.35, y + ry * 0.35);
  ctx.lineTo(x - rx, y + ry * 0.05);
  ctx.closePath();
  ctx.fill();

  // Inner recessed upper rim ambient occlusion shadow
  const aoGrad = ctx.createLinearGradient(x, y - ry + 1, x, y - ry + 7);
  aoGrad.addColorStop(0.0, 'rgba(0, 0, 0, 0.55)');
  aoGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = aoGrad;
  ctx.fillRect(x - rx, y - ry + 1, w, 6.5);

  ctx.restore(); // end interior clip

  // Crisp subtle lower inner metallic catch-light arc
  ctx.beginPath();
  ctx.roundRect(x - rx + 0.8, y - ry + 0.8, w - 1.6, h - 1.6, Math.max(2, rad - 0.8));
  ctx.strokeStyle = 'rgba(210, 224, 240, 0.28)';
  ctx.lineWidth = 0.9;
  ctx.stroke();
  ctx.restore();

  // 5. Pixel-exact Night Cabin Interior Emissive Map (respects window shade position!)
  if (eCtx) {
    const baseGlow = shadeFrac > 0.85 ? 0.06 : 0.72 + rTemp * 0.28;
    const ex = x - rx + 1.6;
    const ey = y - ry + 1.6;
    const ew = Math.max(2, w - 3.2);
    const eh = Math.max(2, h - 3.2);
    eCtx.save();
    eCtx.beginPath();
    eCtx.roundRect(ex, ey, ew, eh, Math.max(1.5, rad - 1.5));
    eCtx.clip();

    const startY = ey + eh * shadeFrac;
    const litH = Math.max(1, eh * (1.0 - shadeFrac));
    const eg = eCtx.createLinearGradient(x, startY, x, ey + eh);
    // Natural warm LED/incandescent cabin tone variation
    if (rTemp < 0.28) {
      eg.addColorStop(0.0, `rgba(255, 246, 226, ${(baseGlow * 0.96).toFixed(3)})`);
      eg.addColorStop(0.55, `rgba(255, 222, 168, ${(baseGlow * 0.88).toFixed(3)})`);
      eg.addColorStop(1.0, `rgba(218, 152, 78, ${(baseGlow * 0.52).toFixed(3)})`);
    } else {
      eg.addColorStop(0.0, `rgba(255, 236, 194, ${(baseGlow * 0.95).toFixed(3)})`);
      eg.addColorStop(0.55, `rgba(255, 206, 134, ${(baseGlow * 0.90).toFixed(3)})`);
      eg.addColorStop(1.0, `rgba(198, 128, 56, ${(baseGlow * 0.48).toFixed(3)})`);
    }
    eCtx.fillStyle = eg;
    eCtx.fillRect(ex, startY, ew, litH);
    // Faint warm bleed through closed/pulled shade
    if (shadeFrac > 0.05) {
      eCtx.fillStyle = `rgba(255, 210, 145, ${(baseGlow * 0.14).toFixed(3)})`;
      eCtx.fillRect(ex, ey, ew, eh * shadeFrac);
    }
    eCtx.restore();
  }

  // 6. Optional PBR Heightmap (recessed window frame) & Roughness map (glossy glass vs matte seal)
  if (hCtx) {
    hCtx.save();
    hCtx.beginPath();
    hCtx.roundRect(x - rx - 1.5, y - ry - 1.5, w + 3.0, h + 3.0, rad + 1.4);
    hCtx.fillStyle = '#929292'; // Raised slight metallic bezel
    hCtx.fill();
    hCtx.beginPath();
    hCtx.roundRect(x - rx + 0.6, y - ry + 0.6, w - 1.2, h - 1.2, Math.max(1.5, rad - 0.6));
    hCtx.fillStyle = '#383838'; // Deep recessed glass pane
    hCtx.fill();
    hCtx.restore();
  }
  if (rCtx) {
    rCtx.save();
    rCtx.beginPath();
    rCtx.roundRect(x - rx - 1.2, y - ry - 1.2, w + 2.4, h + 2.4, rad + 1.2);
    rCtx.fillStyle = '#b4b4b4'; // Matte rubber gasket (~0.70 roughness)
    rCtx.fill();
    rCtx.beginPath();
    rCtx.roundRect(x - rx + 1.0, y - ry + 1.0, w - 2.0, h - 2.0, Math.max(1.5, rad - 1.0));
    rCtx.fillStyle = '#121212'; // Mirror-gloss polycarbonate glass (~0.07 roughness!)
    rCtx.fill();
    rCtx.restore();
  }
}

/**
 * Draws a refined, flush aerospace Type-A / Type-I plug cabin door:
 *  - Subtle, realistic hairline perimeter seam (flush with painted fuselage skin — zero chunky plastic bevel!)
 *  - Whisper-thin rain-gutter drip rail & inner gasket hint
 *  - Flush satin-metallic exterior handle pocket with subtle ARMED indicator
 *  - Multi-layer viewing porthole window with warm galley night glow
 *  - Crisp understated Boeing/Airbus rescue corner marks & flush pressure-relief vent flap
 */
function drawHiResCabinDoor(ctx, eCtx, x, yTop, yBot, w, doorStyle, isDarkHull = false, hCtx = null, rCtx = null) {
  const h = yBot - yTop;
  const x0 = x - w * 0.5;
  const rad = Math.min(w * 0.24, 14);
  const seamCol = isDarkHull ? 'rgba(205, 215, 228, 0.42)' : 'rgba(54, 64, 78, 0.52)';
  const accentCol = doorStyle === 'airbus' ? 'rgba(206, 150, 26, 0.68)' : 'rgba(196, 36, 52, 0.66)';

  ctx.save();

  // 1. Whisper-thin upper rain-gutter drip rail above door
  ctx.beginPath();
  ctx.moveTo(x0 - 3, yTop - 4.5);
  ctx.quadraticCurveTo(x, yTop - 7.5, x0 + w + 3, yTop - 4.5);
  ctx.strokeStyle = 'rgba(64, 76, 90, 0.34)';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // 2. Ultra-faint outer flush doubler-plate seam
  ctx.beginPath();
  ctx.roundRect(x0 - 4.5, yTop - 3.5, w + 9.0, h + 7.0, rad + 3);
  ctx.strokeStyle = isDarkHull ? 'rgba(255,255,255,0.06)' : 'rgba(68, 82, 98, 0.10)';
  ctx.lineWidth = 0.85;
  ctx.stroke();

  // 3. Very subtle flush panel tonal tint (barely perceptible metal-panel reflection difference)
  ctx.beginPath();
  ctx.roundRect(x0, yTop, w, h, rad);
  ctx.fillStyle = isDarkHull ? 'rgba(255, 255, 255, 0.025)' : 'rgba(40, 52, 68, 0.025)';
  ctx.fill();

  // 4. Clean hairline recessed door perimeter gap seam (flush aerospace tolerances!)
  ctx.beginPath();
  ctx.roundRect(x0, yTop, w, h, rad);
  ctx.strokeStyle = seamCol;
  ctx.lineWidth = 1.65;
  ctx.stroke();

  // 5. Delicate inner weather-seal hint
  ctx.beginPath();
  ctx.roundRect(x0 + 4.2, yTop + 4.2, w - 8.4, h - 8.4, Math.max(3, rad - 3.2));
  ctx.strokeStyle = isDarkHull ? 'rgba(255,255,255,0.12)' : 'rgba(82, 96, 114, 0.17)';
  ctx.lineWidth = 0.85;
  ctx.stroke();

  // 6. Refined understated rescue corner alignment brackets (4 corners)
  const drawCornerMark = (cx, cy, dx, dy) => {
    ctx.save();
    ctx.strokeStyle = accentCol;
    ctx.lineWidth = 1.45;
    ctx.beginPath();
    ctx.moveTo(cx + dx * 7, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + dy * 7);
    ctx.stroke();
    ctx.restore();
  };
  drawCornerMark(x0 - 2.2, yTop - 2.2, 1, 1);
  drawCornerMark(x0 + w + 2.2, yTop - 2.2, -1, 1);
  drawCornerMark(x0 - 2.2, yBot + 2.2, 1, -1);
  drawCornerMark(x0 + w + 2.2, yBot + 2.2, -1, -1);

  // 7. High-detail viewing porthole window inside upper third of door
  const portY = yTop + h * 0.27;
  const portW = clamp(w * 0.28, 12, 20);
  const portH = clamp(h * 0.165, 20, 30);
  drawHiResCabinWindow(ctx, eCtx, x, portY, portW, portH, 'airbus', x * 0.31 + yTop * 0.17, hCtx, rCtx);

  // 8. Flush Satin-Aluminum Exterior Operating Handle Pocket + Subtle Armed Strip
  const hdlY = yTop + h * 0.54;
  const pocW = w * 0.48;
  const pocH = Math.max(10, h * 0.092);
  const pocX = x - pocW * 0.5;
  const pocY = hdlY - pocH * 0.5;

  const pocGrad = ctx.createLinearGradient(pocX, pocY, pocX, pocY + pocH);
  pocGrad.addColorStop(0.0, 'rgba(66, 76, 90, 0.62)');
  pocGrad.addColorStop(0.50, 'rgba(120, 132, 146, 0.55)');
  pocGrad.addColorStop(1.0, 'rgba(176, 186, 198, 0.55)');
  ctx.fillStyle = pocGrad;
  ctx.beginPath();
  ctx.roundRect(pocX, pocY, pocW, pocH, 2.5);
  ctx.fill();
  ctx.strokeStyle = 'rgba(54, 66, 80, 0.48)';
  ctx.lineWidth = 0.95;
  ctx.stroke();

  // Brushed stainless handle bar flush inside pocket
  const barGrad = ctx.createLinearGradient(pocX + 2.5, hdlY - 2.5, pocX + 2.5, hdlY + 2.5);
  barGrad.addColorStop(0.0, 'rgba(236, 242, 248, 0.88)');
  barGrad.addColorStop(0.60, 'rgba(176, 186, 198, 0.84)');
  barGrad.addColorStop(1.0, 'rgba(124, 134, 148, 0.80)');
  ctx.fillStyle = barGrad;
  ctx.beginPath();
  ctx.roundRect(pocX + 3.0, hdlY - pocH * 0.22, pocW - 6.0, pocH * 0.44, 1.6);
  ctx.fill();

  // Subtle red slide-armed indicator stencil above handle
  ctx.fillStyle = 'rgba(196, 36, 52, 0.68)';
  ctx.fillRect(x - pocW * 0.22, pocY - 4.2, pocW * 0.44, 2.0);

  // Tiny directional open arrow stencil
  ctx.fillStyle = accentCol;
  ctx.beginPath();
  ctx.moveTo(pocX + pocW + 3.8, hdlY);
  ctx.lineTo(pocX + pocW + 1.0, hdlY - 2.6);
  ctx.lineTo(pocX + pocW + 1.0, hdlY + 2.6);
  ctx.closePath();
  ctx.fill();

  // 9. Flush lower pressure-relief vent flap
  const ventW = w * 0.40;
  const ventH = Math.max(7, h * 0.072);
  const ventY = yBot - h * 0.16;
  ctx.strokeStyle = 'rgba(66, 78, 92, 0.40)';
  ctx.lineWidth = 1.05;
  ctx.strokeRect(x - ventW * 0.5, ventY - ventH * 0.5, ventW, ventH);
  ctx.fillStyle = 'rgba(72, 84, 98, 0.10)';
  ctx.fillRect(x - ventW * 0.5 + 1, ventY - ventH * 0.5 + 1, ventW - 2, ventH - 2);

  // Understated upper EXIT bar stencil
  ctx.fillStyle = accentCol;
  ctx.fillRect(x - w * 0.14, yTop + h * 0.085, w * 0.28, 1.8);

  ctx.restore();

  // 10. Subtle flush aerospace normal-map micro-seam & roughness (zero chunky plastic bevel!)
  if (hCtx) {
    hCtx.save();
    hCtx.beginPath();
    hCtx.roundRect(x0, yTop, w, h, rad);
    hCtx.strokeStyle = '#626262';
    hCtx.lineWidth = 2.0;
    hCtx.stroke();
    hCtx.beginPath();
    hCtx.moveTo(x0 - 3, yTop - 5);
    hCtx.quadraticCurveTo(x, yTop - 8, x0 + w + 3, yTop - 5);
    hCtx.strokeStyle = '#989898';
    hCtx.lineWidth = 1.8;
    hCtx.stroke();
    hCtx.fillStyle = '#686868';
    hCtx.beginPath();
    hCtx.roundRect(pocX, pocY, pocW, pocH, 2.2);
    hCtx.fill();
    hCtx.strokeStyle = '#6e6e6e';
    hCtx.lineWidth = 1.2;
    hCtx.strokeRect(x - ventW * 0.5, ventY - ventH * 0.5, ventW, ventH);
    hCtx.restore();
  }
  if (rCtx) {
    rCtx.save();
    rCtx.beginPath();
    rCtx.roundRect(x0, yTop, w, h, rad);
    rCtx.strokeStyle = '#b4b4b4';
    rCtx.lineWidth = 2.0;
    rCtx.stroke();
    rCtx.fillStyle = '#4a4a4a';
    rCtx.fillRect(pocX + 3, hdlY - pocH * 0.22, pocW - 6, pocH * 0.44);
    rCtx.restore();
  }
}

function drawHiResOverwingExit(ctx, eCtx, x, yTop, yBot, w, yWin, winW, winH, style, seed, hCtx = null, rCtx = null) {
  const h = yBot - yTop;
  const x0 = x - w * 0.5;
  const rad = Math.min(w * 0.22, 10);

  ctx.save();
  // Refined red emergency exit outline band
  ctx.beginPath();
  ctx.roundRect(x0 - 2.0, yTop - 2.0, w + 4.0, h + 4.0, rad + 1.5);
  ctx.strokeStyle = 'rgba(196, 36, 52, 0.55)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Flush hairline exit hatch perimeter seam
  ctx.beginPath();
  ctx.roundRect(x0, yTop, w, h, rad);
  ctx.strokeStyle = 'rgba(54, 64, 78, 0.52)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Flush pull-in release handle
  ctx.fillStyle = 'rgba(84, 96, 110, 0.62)';
  ctx.fillRect(x - w * 0.22, yTop + 8, w * 0.44, 4.2);
  ctx.fillStyle = 'rgba(196, 36, 52, 0.65)';
  ctx.fillRect(x - w * 0.13, yTop + 14.0, w * 0.26, 1.8);
  ctx.restore();

  // Exit hatch window aligned STRICTLY on the EXACT same horizontal window line `yWin`!
  drawHiResCabinWindow(ctx, eCtx, x, yWin, winW, winH, style, seed, hCtx, rCtx);

  if (hCtx) {
    hCtx.save();
    hCtx.beginPath();
    hCtx.roundRect(x0, yTop, w, h, rad);
    hCtx.strokeStyle = '#666666';
    hCtx.lineWidth = 1.8;
    hCtx.stroke();
    hCtx.restore();
  }
}

function drawHiResCargoDoor(ctx, x, yCenter, w, h, hCtx = null) {
  const x0 = x - w * 0.5;
  const y0 = yCenter - h * 0.5;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x0, y0, w, h, 8);
  ctx.strokeStyle = 'rgba(56, 68, 82, 0.45)';
  ctx.lineWidth = 1.55;
  ctx.stroke();
  ctx.beginPath();
  ctx.roundRect(x0 + 3.5, y0 + 3.5, w - 7, h - 7, 5);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 0.85;
  ctx.stroke();
  // Subtle locking latch pockets
  for (const frac of [0.22, 0.50, 0.78]) {
    ctx.fillStyle = 'rgba(72, 84, 98, 0.52)';
    ctx.fillRect(x0 + w * frac - 5, y0 + h - 10, 10, 4.2);
  }
  ctx.fillStyle = 'rgba(206, 156, 32, 0.62)';
  ctx.fillRect(x - 14, yCenter - 2.2, 28, 4.4);
  ctx.restore();

  if (hCtx) {
    hCtx.save();
    hCtx.beginPath();
    hCtx.roundRect(x0, y0, w, h, 8);
    hCtx.strokeStyle = '#666666';
    hCtx.lineWidth = 1.8;
    hCtx.stroke();
    hCtx.restore();
  }
}

/**
 * Draws shared high-detail fuselage surface structure (panel seams, static ports,
 * all level-horizontal cabin windows, all doors, overwing exits, cargo doors) + night emissive!
 */
function drawFuselageAirframeStructure(ctx, eCtx, bp, yOff, isStarboard, isDarkHull = false, hCtx = null, rCtx = null) {
  const m = makeSideMapper(bp, yOff, isStarboard);

  // 1. Subtle circumferential skin panel seams & longitudinal stringer hint
  ctx.save();
  ctx.strokeStyle = isDarkHull ? 'rgba(255,255,255,0.09)' : 'rgba(68, 82, 98, 0.13)';
  ctx.lineWidth = 1.4;
  for (const sSeam of bp.seams) {
    const x = m.sToX(sSeam);
    ctx.beginPath();
    ctx.moveTo(x, yOff + 48);
    ctx.lineTo(x, yOff + HALF_H - 48);
    ctx.stroke();
    if (hCtx) {
      hCtx.strokeStyle = '#6c6c6c';
      hCtx.lineWidth = 1.8;
      hCtx.beginPath();
      hCtx.moveTo(x, yOff + 48);
      hCtx.lineTo(x, yOff + HALF_H - 48);
      hCtx.stroke();
    }
  }
  ctx.restore();

  // 2. Nose static port plates cleanly below lower nose line (zero overlap with Door 1 or type stencil!)
  const sStatic = bp.doors[0].s - 1.55;
  const xStat = m.sToX(sStatic);
  const yStat = m.yToY(bp.decks[0].yWin - 1.12);
  ctx.save();
  ctx.fillStyle = '#9aa6b4';
  ctx.fillRect(xStat - 5, yStat - 3.5, 10, 7);
  ctx.strokeStyle = '#c82032';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(xStat - 8, yStat - 6, 16, 12);
  ctx.restore();

  // 3. ALL Cabin Windows — STRICTLY HORIZONTAL AT EXACT WORLD `deck.yWin`!
  let globalWinIdx = 0;
  for (let dIdx = 0; dIdx < bp.decks.length; dIdx++) {
    const deck = bp.decks[dIdx];
    const winY = m.yToY(deck.yWin);
    const winW = Math.max(10, deck.winWM * m.dxPerM);
    const winH = Math.max(18, deck.winHM * m.dyPerM(deck.yWin));
    for (const [sA, sB, step] of deck.ranges) {
      for (let s = sA; s <= sB + 0.01; s += step) {
        globalWinIdx++;
        const x = m.sToX(s);
        const seed = globalWinIdx * 3.17 + dIdx * 97.3 + (isStarboard ? 53.9 : 17.1);
        drawHiResCabinWindow(ctx, eCtx, x, winY, winW, winH, bp.windowStyle, seed, hCtx, rCtx);
      }
    }
  }

  // 4. Overwing Emergency Exits (with windows strictly locked to exact `deck.yWin`!)
  if (bp.overwingExits.length > 0) {
    const mainDeck = bp.decks[0];
    const winY = m.yToY(mainDeck.yWin);
    const winW = Math.max(10, mainDeck.winWM * m.dxPerM);
    const winH = Math.max(18, mainDeck.winHM * m.dyPerM(mainDeck.yWin));
    for (let i = 0; i < bp.overwingExits.length; i++) {
      const ex = bp.overwingExits[i];
      const x = m.sToX(ex.s);
      const yTop = m.yToY(ex.yTop);
      const yBot = m.yToY(ex.yBot);
      const wPx = Math.max(24, ex.wM * m.dxPerM);
      drawHiResOverwingExit(ctx, eCtx, x, yTop, yBot, wPx, winY, winW, winH, bp.windowStyle, 400 + i * 19 + (isStarboard ? 11 : 0), hCtx, rCtx);
    }
  }

  // 5. All Main & Upper Cabin Passenger Doors
  for (const door of bp.doors) {
    const x = m.sToX(door.s);
    const yTop = m.yToY(door.yTop);
    const yBot = m.yToY(door.yBot);
    const wPx = Math.max(36, door.wM * m.dxPerM);
    drawHiResCabinDoor(ctx, eCtx, x, yTop, yBot, wPx, bp.doorStyle, isDarkHull, hCtx, rCtx);
  }

  // 6. Starboard Lower Cargo Doors
  if (isStarboard && bp.cargoDoors.length > 0) {
    for (const cg of bp.cargoDoors) {
      const x = m.sToX(cg.s);
      const yC = m.yToY(cg.yCenter);
      const wPx = cg.wM * m.dxPerM;
      const hPx = cg.hM * m.dyPerM(cg.yCenter);
      drawHiResCargoDoor(ctx, x, yC, wPx, hPx, hCtx);
    }
  }
}

/** Sobel normal-map baker (2048x1024) + aligned PBR roughness map cached ONCE per aircraftId! */
function getOrBuildStructuralPbrMaps(bp) {
  if (structuralPbrCache.has(bp.id)) return structuralPbrCache.get(bp.id);

  // Render heightmap & roughness at 2048x1024 using 0.5x scale so drawing coordinates match 4096x2048 identically
  const hCanvas = document.createElement('canvas');
  hCanvas.width = PBR_W;
  hCanvas.height = PBR_H;
  const hCtx = hCanvas.getContext('2d', { willReadFrequently: true });
  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, PBR_W, PBR_H);
  hCtx.scale(PBR_SCALE, PBR_SCALE);

  const rCanvas = document.createElement('canvas');
  rCanvas.width = PBR_W;
  rCanvas.height = PBR_H;
  const rCtx = rCanvas.getContext('2d');
  // Base painted fuselage roughness multiplier (~0.92 -> paired with material roughness ~0.26)
  rCtx.fillStyle = '#ebebeb';
  rCtx.fillRect(0, 0, PBR_W, PBR_H);
  rCtx.scale(PBR_SCALE, PBR_SCALE);

  // Dummy tiny offscreen canvas for albedo pass (we only need hCtx & rCtx populated cleanly!)
  const dummy = document.createElement('canvas');
  dummy.width = 4;
  dummy.height = 4;
  const dCtx = dummy.getContext('2d');

  for (const [yOff, isStbd] of [[0, false], [HALF_H, true]]) {
    hCtx.save();
    hCtx.beginPath();
    hCtx.rect(0, yOff, FUSE_W, HALF_H);
    hCtx.clip();
    rCtx.save();
    rCtx.beginPath();
    rCtx.rect(0, yOff, FUSE_W, HALF_H);
    rCtx.clip();
    drawFuselageAirframeStructure(dCtx, null, bp, yOff, isStbd, false, hCtx, rCtx);
    rCtx.restore();
    hCtx.restore();
  }

  // Sobel gradient -> tangent-space Normal Map
  const src = hCtx.getImageData(0, 0, PBR_W, PBR_H).data;
  const nCanvas = document.createElement('canvas');
  nCanvas.width = PBR_W;
  nCanvas.height = PBR_H;
  const nCtx = nCanvas.getContext('2d');
  const outImg = nCtx.createImageData(PBR_W, PBR_H);
  const dst = outImg.data;
  const strength = 0.72;

  const sample = (x, y) => {
    const cx = x < 0 ? 0 : x >= PBR_W ? PBR_W - 1 : x;
    const cy = y < 0 ? 0 : y >= PBR_H ? PBR_H - 1 : y;
    return src[(cy * PBR_W + cx) * 4] / 255;
  };

  for (let y = 0; y < PBR_H; y++) {
    for (let x = 0; x < PBR_W; x++) {
      const tl = sample(x - 1, y - 1), t = sample(x, y - 1), tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y), r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1), b = sample(x, y + 1), br = sample(x + 1, y + 1);
      const dX = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dY = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const nx = -dX, ny = -dY, nz = 1.0;
      const inv = 1.0 / Math.hypot(nx, ny, nz);
      const idx = (y * PBR_W + x) * 4;
      dst[idx] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  nCtx.putImageData(outImg, 0, 0);

  const maps = {
    normalMap: makeCanvasTexture(nCanvas, { linear: true, anisotropy: 8 }),
    roughnessMap: makeCanvasTexture(rCanvas, { linear: true, anisotropy: 8 }),
  };
  structuralPbrCache.set(bp.id, maps);
  return maps;
}

// ============================================================================
// 7. TAIL FIN ARTWORK PAINTERS (PORT: y 0..512 LE=left | STARBOARD: y 512..1024 LE=right)
// ============================================================================

function drawFinRudderSeam(fCtx, yOff, isStbd) {
  fCtx.save();
  fCtx.strokeStyle = 'rgba(28, 38, 52, 0.24)';
  fCtx.lineWidth = 2.6;
  const xBot = isStbd ? 1024 * 0.24 : 1024 * 0.76;
  const xTop = isStbd ? 1024 * 0.14 : 1024 * 0.86;
  fCtx.beginPath();
  fCtx.moveTo(xBot, yOff + 506);
  fCtx.lineTo(xTop, yOff + 8);
  fCtx.stroke();
  fCtx.restore();
}

/**
 * Helper: runs `drawPortSpace(fCtx)` in canonical Port fin space (x=0..1024 LE->TE, y=0..512 top->bottom)
 * and mirrors cleanly for Starboard (yOff=512, LE at right -> TE at left) so directional art ALWAYS
 * sweeps backward from leading edge to trailing edge on BOTH sides!
 */
function paintSymmetricFin(drawPortSpace) {
  const finCanvas = document.createElement('canvas');
  finCanvas.width = 1024;
  finCanvas.height = 1024;
  const fCtx = finCanvas.getContext('2d');
  fCtx.imageSmoothingEnabled = true;
  fCtx.imageSmoothingQuality = 'high';

  // Port (top half: y 0..512, u: 0=LE left -> 1=TE right)
  fCtx.save();
  fCtx.beginPath();
  fCtx.rect(0, 0, 1024, 512);
  fCtx.clip();
  drawPortSpace(fCtx, false);
  drawFinRudderSeam(fCtx, 0, false);
  fCtx.restore();

  // Starboard (bottom half: y 512..1024, u: 0=TE left -> 1=LE right)
  fCtx.save();
  fCtx.beginPath();
  fCtx.rect(0, 512, 1024, 512);
  fCtx.clip();
  fCtx.translate(1024, 512);
  fCtx.scale(-1, 1);
  drawPortSpace(fCtx, true);
  fCtx.restore();

  drawFinRudderSeam(fCtx, 512, true);
  return finCanvas;
}

/**
 * Authentic Emirates 2023 3D Fluttering UAE National Flag Tail Fin (verified from A6-EOE photo!):
 *  - Clean warm pearl-white vertical stabilizer
 *  - Sweeping diagonal UAE flag ribbons rising from lower-leading root to top-trailing tip:
 *    * Crimson Red hoist band along the leading wave front
 *    * Emerald Green upper fluttering ribbon with fine aerodynamic white/green wave lines
 *    * Pearl White middle fluttering ribbon with silver-grey 3D wind-fold lines
 *    * Jet Black lower fluttering ribbon with fine luminous wave pinstripes
 */
function paintEmiratesUAEFlagFin() {
  return paintSymmetricFin((ctx) => {
    // 1. Clean warm Emirates pearl-white fin base
    const bg = ctx.createLinearGradient(0, 0, 0, 512);
    bg.addColorStop(0.0, '#fbfaf7');
    bg.addColorStop(1.0, '#f0eee8');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1024, 512);

    // Parametric fluttering flag wave centerline: sweeps diagonally across fin from root to top trailing tip
    const wavePoint = (t, lateralOffset) => {
      const baseX = 215 + t * 775;
      const baseY = 515 - t * 505;
      // Graceful 3D wind flutter S-wave perpendicular to spine
      const flutter = Math.sin(t * Math.PI * 2.1 - 0.30) * 20.0 + Math.sin(t * Math.PI * 4.0) * 5.0;
      const nx = 0.56;
      const ny = 0.83;
      return [baseX + nx * (lateralOffset + flutter), baseY + ny * (lateralOffset + flutter)];
    };

    const drawRibbon = (latA, latB, tStart, tEnd, fillStyleFn, stripeLines = null) => {
      const steps = 56;
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const t = tStart + ((tEnd - tStart) * i) / steps;
        const [px, py] = wavePoint(t, latA(t));
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      for (let i = steps; i >= 0; i--) {
        const t = tStart + ((tEnd - tStart) * i) / steps;
        const [px, py] = wavePoint(t, latB(t));
        ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = fillStyleFn();
      ctx.fill();

      if (stripeLines) {
        ctx.clip();
        for (const sl of stripeLines) {
          ctx.beginPath();
          for (let i = 0; i <= steps; i++) {
            const t = tStart + ((tEnd - tStart) * i) / steps;
            const lat = latA(t) + (latB(t) - latA(t)) * sl.frac;
            const [px, py] = wavePoint(t, lat);
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.strokeStyle = sl.color;
          ctx.lineWidth = sl.width;
          ctx.stroke();
        }
      }
      ctx.restore();
    };

    // Soft 3D shadow cast by fluttering flag onto pearl-white fin
    drawRibbon(
      (t) => -58 + t * 6,
      (t) => 222 - t * 28,
      -0.06,
      1.06,
      () => 'rgba(18, 24, 34, 0.12)',
    );

    // 1. EMERALD GREEN upper band (continuous full-sweep behind red hoist, flaring cleanly to top trailing tip!)
    drawRibbon(
      (t) => -44 - Math.max(0, t - 0.55) * 26,
      (t) => 38 - Math.max(0, t - 0.55) * 8,
      0.16,
      1.06,
      () => {
        const gg = ctx.createLinearGradient(360, 360, 960, 10);
        gg.addColorStop(0.0, '#005e25');
        gg.addColorStop(0.42, '#008a38');
        gg.addColorStop(0.74, '#006c2b');
        gg.addColorStop(1.0, '#049b42');
        return gg;
      },
      [
        { frac: 0.24, color: 'rgba(220, 255, 232, 0.44)', width: 3.0 },
        { frac: 0.52, color: 'rgba(255, 255, 255, 0.34)', width: 2.2 },
        { frac: 0.78, color: 'rgba(0, 42, 16, 0.32)', width: 2.8 },
      ],
    );

    // 2. PEARL WHITE middle band with crisp silver-grey 3D cloth fold lines
    drawRibbon(
      (t) => 36 - Math.max(0, t - 0.55) * 8,
      (t) => 116 - Math.max(0, t - 0.55) * 16,
      0.08,
      1.06,
      () => {
        const wg = ctx.createLinearGradient(300, 420, 960, 110);
        wg.addColorStop(0.0, '#dfe3e9');
        wg.addColorStop(0.36, '#ffffff');
        wg.addColorStop(0.68, '#cfd5de');
        wg.addColorStop(1.0, '#fafbfc');
        return wg;
      },
      [
        { frac: 0.24, color: 'rgba(122, 134, 150, 0.42)', width: 2.6 },
        { frac: 0.52, color: 'rgba(98, 108, 124, 0.34)', width: 2.4 },
        { frac: 0.78, color: 'rgba(136, 146, 160, 0.38)', width: 2.2 },
      ],
    );

    // 3. JET BLACK lower band with luminous silver-white wind-fold speed lines
    drawRibbon(
      (t) => 114 - Math.max(0, t - 0.55) * 16,
      (t) => 198 - Math.max(0, t - 0.55) * 26,
      0.02,
      1.05,
      () => {
        const kg = ctx.createLinearGradient(260, 460, 950, 175);
        kg.addColorStop(0.0, '#0d1014');
        kg.addColorStop(0.38, '#282e38');
        kg.addColorStop(0.70, '#0e1116');
        kg.addColorStop(1.0, '#2a313c');
        return kg;
      },
      [
        { frac: 0.22, color: 'rgba(235, 240, 248, 0.56)', width: 3.0 },
        { frac: 0.48, color: 'rgba(215, 222, 232, 0.42)', width: 2.4 },
        { frac: 0.74, color: 'rgba(235, 240, 248, 0.48)', width: 2.6 },
      ],
    );

    // 4. Seamless CRIMSON RED hoist ribbon sweeping smoothly along the leading front from root to upper taper!
    drawRibbon(
      (t) => -68 + t * 18,
      (t) => 22 - Math.max(0, t - 0.42) * 145,
      -0.06,
      0.76,
      () => {
        const rg = ctx.createLinearGradient(160, 500, 760, 90);
        rg.addColorStop(0.0, '#b50e15');
        rg.addColorStop(0.38, '#e31b23');
        rg.addColorStop(0.72, '#c8121a');
        rg.addColorStop(1.0, '#e82028');
        return rg;
      },
      [
        { frac: 0.34, color: 'rgba(255, 195, 195, 0.26)', width: 2.8 },
        { frac: 0.68, color: 'rgba(92, 6, 10, 0.24)', width: 2.6 },
      ],
    );
  });
}

/**
 * Authentic China Airlines Plum Blossom (梅花) Tail Fin (verified from real B-18901 photo!):
 *  - Soft periwinkle-lavender diagonal wash at the lower leading root fading into pearl white
 *  - Large painterly 5-petal pink-to-rose plum blossom with layered watercolor gradients,
 *    crisp petal translucency, dark crimson center, and radiating stamens with golden pollen tips!
 */
function paintChinaAirlinesPlumFin(fm = { uScale: 1.4, cx: 682, cy: 278 }) {
  return paintSymmetricFin((ctx) => {
    // Pearl white base + authentic pale periwinkle-lavender lower-left diagonal wash
    ctx.fillStyle = '#f8fafd';
    ctx.fillRect(0, 0, 1024, 512);

    const lavGrad = ctx.createLinearGradient(180, 512, 820, 90);
    lavGrad.addColorStop(0.00, '#9b95d2');
    lavGrad.addColorStop(0.32, '#bab5e2');
    lavGrad.addColorStop(0.58, '#e3e0f4');
    lavGrad.addColorStop(0.76, '#f8fafd');
    lavGrad.addColorStop(1.00, '#f8fafd');
    ctx.fillStyle = lavGrad;
    ctx.fillRect(0, 0, 1024, 512);

    // Center & aspect-compensate the 5-petal Plum Blossom by fm.uScale (= 2*dy/ds) so it is a TRUE 1:1
    // circular blossom in 3D on every vertical stabilizer (zero horizontal squishing, all 5 petals intact!)
    ctx.save();
    ctx.translate(fm.cx, fm.cy);
    ctx.scale(fm.uScale, 1.0);

    const petalDist = 50;
    const petalR = 50;

    // 5 rounded watercolor plum blossom petals (slightly tilted clockwise for natural floral grace)
    const baseAngle = -Math.PI * 0.5 + 0.16;
    for (let i = 0; i < 5; i++) {
      const a = baseAngle + (i * Math.PI * 2) / 5;
      const px = Math.cos(a) * petalDist;
      const py = Math.sin(a) * petalDist;

      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(a + Math.PI * 0.5);

      // Soft outer watercolor rose petal shape (slightly heart/plum-cupped organic contour)
      const pg = ctx.createRadialGradient(0, 18, 6, 0, -4, petalR * 1.15);
      pg.addColorStop(0.00, 'rgba(208, 40, 86, 0.94)');
      pg.addColorStop(0.38, 'rgba(232, 92, 128, 0.90)');
      pg.addColorStop(0.72, 'rgba(244, 152, 176, 0.88)');
      pg.addColorStop(0.94, 'rgba(250, 198, 212, 0.84)');
      pg.addColorStop(1.00, 'rgba(246, 178, 196, 0.65)');

      ctx.beginPath();
      ctx.ellipse(0, 0, petalR * 0.94, petalR * 1.02, 0, 0, Math.PI * 2);
      ctx.fillStyle = pg;
      ctx.fill();

      // Delicate painterly luminous rose highlight near outer rim of each petal
      const hl = ctx.createRadialGradient(-7, -16, 3, -4, -12, petalR * 0.72);
      hl.addColorStop(0.0, 'rgba(255, 240, 245, 0.62)');
      hl.addColorStop(1.0, 'rgba(255, 240, 245, 0.0)');
      ctx.fillStyle = hl;
      ctx.beginPath();
      ctx.ellipse(0, 0, petalR * 0.88, petalR * 0.96, 0, 0, Math.PI * 2);
      ctx.fill();

      // Subtle rose ink rim
      ctx.strokeStyle = 'rgba(216, 72, 108, 0.35)';
      ctx.lineWidth = 2.0;
      ctx.stroke();
      ctx.restore();
    }

    // Deep burgundy-crimson blossom heart (calyx glow)
    const heartGrad = ctx.createRadialGradient(0, 0, 3, 0, 0, 34);
    heartGrad.addColorStop(0.0, '#780b2a');
    heartGrad.addColorStop(0.55, 'rgba(176, 26, 68, 0.82)');
    heartGrad.addColorStop(1.0, 'rgba(220, 68, 108, 0.0)');
    ctx.fillStyle = heartGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 34, 0, Math.PI * 2);
    ctx.fill();

    // 15 delicate radiating plum blossom stamens & golden-cream pollen tips
    for (let i = 0; i < 15; i++) {
      const a = baseAngle + (i * Math.PI * 2) / 15 + 0.08;
      const len = i % 3 === 0 ? 40 : i % 3 === 1 ? 32 : 25;
      const sx = Math.cos(a) * 6;
      const sy = Math.sin(a) * 6;
      const ex = Math.cos(a) * len;
      const ey = Math.sin(a) * len;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(Math.cos(a + 0.14) * len * 0.55, Math.sin(a + 0.14) * len * 0.55, ex, ey);
      ctx.strokeStyle = '#6d0e28';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(ex, ey, 2.8, 0, Math.PI * 2);
      ctx.fillStyle = i % 2 === 0 ? '#fce39c' : '#ffeef2';
      ctx.fill();
      ctx.strokeStyle = '#8b1636';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
    ctx.restore();
  });
}

/** Authentic 2013 FutureBrand American Airlines Tail Fin */
function paintAmericanTailFin() {
  return paintSymmetricFin((ctx) => {
    const numStripes = 11;
    const bandH = 512 / numStripes;
    for (let i = 0; i < numStripes; i++) {
      const yA = i * bandH;
      if (i % 2 === 0) {
        const rg = ctx.createLinearGradient(0, yA, 0, yA + bandH);
        rg.addColorStop(0.0, '#a30c23');
        rg.addColorStop(0.45, '#dd1533');
        rg.addColorStop(0.75, '#e61c3a');
        rg.addColorStop(1.0, '#b00e26');
        ctx.fillStyle = rg;
        ctx.fillRect(0, yA - 0.5, 1024, bandH + 1.2);
      } else {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(0, yA - 0.5, 1024, bandH * 0.52 + 0.6);
        const sg = ctx.createLinearGradient(0, 0, 1024, 0);
        sg.addColorStop(0.0, '#c8d0db');
        sg.addColorStop(0.55, '#dce2ea');
        sg.addColorStop(1.0, '#c2cad6');
        ctx.fillStyle = sg;
        ctx.fillRect(0, yA + bandH * 0.50, 1024, bandH * 0.52 + 0.6);
      }
    }

    // Upper-leading diagonal swept metallic BLUE field
    const blueBotY = bandH * 7.85;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(838, 0);
    ctx.lineTo(548, blueBotY);
    ctx.lineTo(0, blueBotY);
    ctx.closePath();
    ctx.clip();

    const numBlue = 14;
    const bH = blueBotY / numBlue;
    for (let b = 0; b < numBlue; b++) {
      const yA = b * bH;
      const bg = ctx.createLinearGradient(120, 0, 840, 0);
      if (b % 2 === 1) {
        bg.addColorStop(0.0, '#0056a8');
        bg.addColorStop(0.50, '#0c88e2');
        bg.addColorStop(0.85, '#22a2f6');
        bg.addColorStop(1.0, '#0062bd');
      } else {
        bg.addColorStop(0.0, '#002252');
        bg.addColorStop(0.52, '#003b7a');
        bg.addColorStop(0.85, '#0054a2');
        bg.addColorStop(1.0, '#002b63');
      }
      ctx.fillStyle = bg;
      ctx.fillRect(0, yA - 0.5, 1024, bH + 1.2);
    }
    ctx.restore();
  });
}

/**
 * Authentic British Airways "Chatham Dockyard Union Flag" Tail Fin (100% matched to G-STBD reference photo!):
 *  - Parameterized in each airframe's exact swept fin quad `(u: 0=LE..1=TE, v: 0=Root..1=Tip)` so the
 *    fluttering 3D Union Flag silk ribbons fit EVERY aircraft (B787, B747, B737, A320, A350, A380) cleanly!
 *  - Features:
 *    1. Clean pearl-white top cap (~15% at trailing tip) with upright 2-letter fleet tail code (never mirrored!)
 *    2. Upper sweeping crimson-red S-ribbon with silk-fold specular sheen & trailing fold shading
 *    3. Flowing pearl-white upper wave trough with subtle fabric shadow
 *    4. Iconic Royal Navy Blue central wave-ribbon (starts cleanly aft of LE at u~0.15 with a delicate upward
 *       swallowtail tip, widens gracefully and sweeps down to the lower-mid trailing edge with silk sheen)
 *    5. Flowing pearl-white lower wave trough
 *    6. Bold lower crimson-red wave-ribbon with clean white dorsal root triangle on the lower-leading fillet,
 *       flowing continuously into the red tailcone extension on the aft fuselage!
 */
function paintBritishAirwaysFin(bp, preset) {
  const fm = bp.finMetrics || { leRootX: 160, teRootX: 820, leTipX: 775, teTipX: 1012, yRootPy: 468, yTipPy: 8 };
  const leRootX = fm.leRootX ?? 160;
  const teRootX = fm.teRootX ?? 820;
  const leTipX = fm.leTipX ?? 775;
  const teTipX = fm.teTipX ?? 1012;
  const yRootPy = fm.yRootPy ?? 468;
  const yTipPy = fm.yTipPy ?? 8;

  // Map normalized swept fin coordinates (u: 0=LE..1=TE, v: 0=visible root..1=fin tip) -> Port Canvas (1024x512)
  const finPt = (u, v) => {
    const xLE = leRootX + (leTipX - leRootX) * v;
    const xTE = teRootX + (teTipX - teRootX) * v;
    const px = xLE + (xTE - xLE) * u;
    const py = yRootPy + (yTipPy - yRootPy) * v;
    return [px, py];
  };

  // Smooth Catmull-Rom spline sampler in (u, v) space so ribbons flow with true silk-flag curvature
  const sampleSpline = (pts, segs = 14) => {
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(pts.length - 1, i + 2)];
      for (let s = 0; s < segs; s++) {
        const t = s / segs;
        const t2 = t * t;
        const t3 = t2 * t;
        const u =
          0.5 *
          (2 * p1[0] +
            (-p0[0] + p2[0]) * t +
            (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
            (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
        const v =
          0.5 *
          (2 * p1[1] +
            (-p0[1] + p2[1]) * t +
            (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
            (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
        out.push(finPt(u, v));
      }
    }
    out.push(finPt(pts[pts.length - 1][0], pts[pts.length - 1][1]));
    return out;
  };

  const traceClosedBand = (ctx, topPts, botPts) => {
    const topPoly = sampleSpline(topPts, 14);
    const botPoly = sampleSpline(botPts, 14).reverse();
    ctx.beginPath();
    ctx.moveTo(topPoly[0][0], topPoly[0][1]);
    for (let i = 1; i < topPoly.length; i++) ctx.lineTo(topPoly[i][0], topPoly[i][1]);
    for (let i = 0; i < botPoly.length; i++) ctx.lineTo(botPoly[i][0], botPoly[i][1]);
    ctx.closePath();
  };

  // Helper to apply realistic 3D silk-cloth specular sheen & fold shading across a clipped ribbon
  const applySilkSheen = (ctx, vRef, isBlue = false) => {
    const [xA, yA] = finPt(0.0, vRef);
    const [xB, yB] = finPt(1.0, vRef);
    const sg = ctx.createLinearGradient(xA, yA, xB, yB);
    if (isBlue) {
      sg.addColorStop(0.00, 'rgba(205, 224, 255, 0.28)');
      sg.addColorStop(0.24, 'rgba(8, 28, 86, 0.08)');
      sg.addColorStop(0.56, 'rgba(4, 16, 56, 0.24)');
      sg.addColorStop(0.76, 'rgba(175, 208, 255, 0.34)');
      sg.addColorStop(0.87, 'rgba(225, 240, 255, 0.44)');
      sg.addColorStop(0.96, 'rgba(4, 14, 48, 0.32)');
      sg.addColorStop(1.00, 'rgba(4, 14, 48, 0.18)');
    } else {
      sg.addColorStop(0.00, 'rgba(255, 232, 234, 0.42)');
      sg.addColorStop(0.14, 'rgba(255, 210, 212, 0.24)');
      sg.addColorStop(0.32, 'rgba(180, 12, 20, 0.06)');
      sg.addColorStop(0.68, 'rgba(140, 8, 16, 0.14)');
      sg.addColorStop(0.84, 'rgba(255, 228, 230, 0.38)');
      sg.addColorStop(0.94, 'rgba(128, 8, 16, 0.26)');
      sg.addColorStop(1.00, 'rgba(148, 10, 18, 0.16)');
    }
    ctx.fillStyle = sg;
    ctx.fillRect(0, 0, 1024, 512);
  };

  // Paint symmetric silk Union Flag ribbons onto both Port (y:0..512) and Starboard (y:512..1024)
  const finCanvas = paintSymmetricFin((ctx) => {
    // 1. Clean gloss pearl-white fin base
    const bg = ctx.createLinearGradient(0, 0, 0, 512);
    bg.addColorStop(0.0, '#fcfdff');
    bg.addColorStop(0.65, '#f6f8fc');
    bg.addColorStop(1.0, '#edf1f7');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1024, 512);

    // Subtle silk-fold shading in the white fabric troughs so the flag reads as 3D billowing cloth
    const [wx0, wy0] = finPt(0.05, 0.50);
    const [wx1, wy1] = finPt(0.95, 0.42);
    const wg = ctx.createLinearGradient(wx0, wy0, wx1, wy1);
    wg.addColorStop(0.00, 'rgba(160, 176, 202, 0.10)');
    wg.addColorStop(0.45, 'rgba(255, 255, 255, 0.00)');
    wg.addColorStop(0.75, 'rgba(142, 160, 190, 0.14)');
    wg.addColorStop(1.00, 'rgba(255, 255, 255, 0.00)');
    ctx.fillStyle = wg;
    ctx.fillRect(0, 0, 1024, 512);

    // 2. UPPER CRIMSON-RED WAVE RIBBON (leaves ~15% clean white cap at top trailing tip!)
    ctx.save();
    traceClosedBand(
      ctx,
      [
        [-0.14, 0.62],
        [0.00, 0.66],
        [0.24, 0.74],
        [0.54, 0.83],
        [0.82, 0.87],
        [1.00, 0.85],
        [1.16, 0.82],
      ],
      [
        [-0.14, 0.42],
        [0.00, 0.46],
        [0.28, 0.52],
        [0.58, 0.59],
        [0.84, 0.60],
        [1.00, 0.57],
        [1.16, 0.54],
      ],
    );
    const [r1x0, r1y0] = finPt(0.10, 0.50);
    const [r1x1, r1y1] = finPt(0.95, 0.82);
    const r1g = ctx.createLinearGradient(r1x0, r1y0, r1x1, r1y1);
    r1g.addColorStop(0.00, '#c8141c');
    r1g.addColorStop(0.28, '#e61922');
    r1g.addColorStop(0.68, '#ef1e26');
    r1g.addColorStop(1.00, '#d2141c');
    ctx.fillStyle = r1g;
    ctx.fill();
    ctx.clip();
    applySilkSheen(ctx, 0.68, false);
    ctx.restore();

    // 3. CENTRAL ROYAL NAVY BLUE WAVE RIBBON (graceful silky swallowtail tip matching real Chatham Flag!)
    ctx.save();
    traceClosedBand(
      ctx,
      [
        [0.16, 0.398],
        [0.27, 0.388],
        [0.50, 0.415],
        [0.75, 0.464],
        [0.90, 0.472],
        [1.00, 0.454],
        [1.16, 0.434],
      ],
      [
        [0.16, 0.398],
        [0.25, 0.348],
        [0.46, 0.320],
        [0.72, 0.274],
        [0.90, 0.220],
        [1.00, 0.195],
        [1.16, 0.172],
      ],
    );
    const [bx0, by0] = finPt(0.16, 0.38);
    const [bx1, by1] = finPt(1.00, 0.30);
    const bgBlue = ctx.createLinearGradient(bx0, by0, bx1, by1);
    bgBlue.addColorStop(0.00, '#3a5eb2');
    bgBlue.addColorStop(0.14, '#113a9a');
    bgBlue.addColorStop(0.55, '#092878');
    bgBlue.addColorStop(0.84, '#0f3898');
    bgBlue.addColorStop(1.00, '#072064');
    ctx.fillStyle = bgBlue;
    ctx.fill();
    ctx.clip();
    applySilkSheen(ctx, 0.34, true);
    ctx.restore();

    // 4. LOWER CRIMSON-RED WAVE RIBBON (authentic downward-right '\' diagonal cut from LE down to aft root!)
    //    Matches real Chatham Flag photo: wide crisp white dorsal root triangle in front, red ribbon sweeping
    //    downward-right across lower fin and continuing cleanly along the same '\' slope into the red tailcone!
    ctx.save();
    const topPolyLow = sampleSpline(
      [
        [0.00, 0.285],
        [0.18, 0.224],
        [0.44, 0.186],
        [0.68, 0.128],
        [0.88, 0.064],
        [1.00, 0.036],
        [1.16, 0.020],
      ],
      14,
    );
    // Compute exact straight downward-right ('\') diagonal in pixel space from LE (u=0, v=0.285) through root (u=0.56, v=0)
    const [dStartX, dStartY] = finPt(0.00, 0.285);
    const [dMidX, dMidY] = finPt(0.56, 0.00);
    const extFrac = (520 - dStartY) / Math.max(1, dMidY - dStartY);
    const dEndX = dStartX + (dMidX - dStartX) * extFrac;
    const dEndY = 520;
    const [brx, bry] = finPt(1.16, -0.22);
    ctx.beginPath();
    ctx.moveTo(topPolyLow[0][0], topPolyLow[0][1]);
    for (let i = 1; i < topPolyLow.length; i++) ctx.lineTo(topPolyLow[i][0], topPolyLow[i][1]);
    ctx.lineTo(brx, Math.max(520, bry));
    ctx.lineTo(dEndX, dEndY);
    ctx.lineTo(dStartX, dStartY);
    ctx.closePath();

    const [r2x0, r2y0] = finPt(0.04, 0.24);
    const [r2x1, r2y1] = finPt(0.95, 0.02);
    const r2g = ctx.createLinearGradient(r2x0, r2y0, r2x1, r2y1);
    r2g.addColorStop(0.00, '#f29ea2'); // Authentic silk-fold white-red highlight along the leading cut edge!
    r2g.addColorStop(0.16, '#ee222a');
    r2g.addColorStop(0.45, '#e61820');
    r2g.addColorStop(0.80, '#d8141c');
    r2g.addColorStop(1.00, '#b20e16');
    ctx.fillStyle = r2g;
    ctx.fill();
    ctx.clip();
    applySilkSheen(ctx, 0.14, false);
    ctx.restore();
  });

  // 5. Upright 2-letter tail fleet identifier in the clean top white cap (NEVER mirrored on starboard!)
  const reg = preset?.registrations?.[bp.id] || 'G-ZBJA';
  const tailCode = reg.slice(-2);
  const fCtx = finCanvas.getContext('2d');
  const [txPort, tyPort] = finPt(0.56, 0.935);
  fCtx.save();
  fCtx.font = '700 22px "Segoe UI", Arial, sans-serif';
  fCtx.fillStyle = '#072162';
  fCtx.textAlign = 'center';
  fCtx.textBaseline = 'middle';
  // Port side (y: 0..512)
  fCtx.fillText(tailCode, txPort, tyPort);
  // Starboard side (y: 512..1024, x mirrored around 1024)
  fCtx.fillText(tailCode, 1024 - txPort, 512 + tyPort);
  fCtx.restore();

  return finCanvas;
}

function paintAirlineTailFin(airlineId, assets, bp = null, preset = null) {
  const fm = bp?.finMetrics || { uScale: 1.4, cx: 682, cy: 278 };
  if (airlineId === 'british') return paintBritishAirwaysFin(bp || { id: 'B787', finMetrics: fm }, preset);
  if (airlineId === 'emirates') return paintEmiratesUAEFlagFin();
  if (airlineId === 'chinaairlines') return paintChinaAirlinesPlumFin(fm);
  if (airlineId === 'american') return paintAmericanTailFin();

  if (airlineId === 'airchina') {
    return paintSymmetricFin((ctx) => {
      const bg = ctx.createLinearGradient(0, 0, 0, 512);
      bg.addColorStop(0.0, '#fbfdff');
      bg.addColorStop(1.0, '#eef2f7');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 1024, 512);
      if (assets.phoenixRed) {
        ctx.save();
        ctx.translate(fm.cx, fm.cy);
        ctx.scale(fm.uScale, 1.0);
        ctx.rotate(-0.08);
        ctx.drawImage(assets.phoenixRed, -126, -126, 252, 252);
        ctx.restore();
      }
    });
  }

  if (airlineId === 'csn') {
    return paintSymmetricFin((ctx) => {
      const bg = ctx.createLinearGradient(0, 0, 0, 512);
      bg.addColorStop(0.0, '#0096df');
      bg.addColorStop(0.55, '#0088cc');
      bg.addColorStop(1.0, '#0072b2');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 1024, 512);
      if (assets.kapok) {
        ctx.save();
        ctx.translate(fm.cx, fm.cy);
        ctx.scale(fm.uScale, 1.0);
        ctx.rotate(-0.04);
        ctx.drawImage(assets.kapok, -94, -94, 188, 188);
        ctx.restore();
      }
    });
  }

  if (airlineId === 'ana') {
    // ANA has upright "ANA" text on BOTH sides -> paint each side explicitly without mirroring letters!
    const finCanvas = document.createElement('canvas');
    finCanvas.width = 1024;
    finCanvas.height = 1024;
    const fCtx = finCanvas.getContext('2d');
    fCtx.imageSmoothingEnabled = true;
    fCtx.imageSmoothingQuality = 'high';

    const TRITON = '#003893';
    const MOHICAN = '#0099e5';

    for (const [yOff, isStbd] of [[0, false], [512, true]]) {
      fCtx.save();
      fCtx.beginPath();
      fCtx.rect(0, yOff, 1024, 512);
      fCtx.clip();

      // Solid Triton Blue vertical stabilizer
      const tg = fCtx.createLinearGradient(0, yOff, 0, yOff + 512);
      tg.addColorStop(0.0, '#0042a8');
      tg.addColorStop(0.55, TRITON);
      tg.addColorStop(1.0, '#002c78');
      fCtx.fillStyle = tg;
      fCtx.fillRect(0, yOff, 1024, 512);

      // Swept Mohican Sky-Blue trailing/lower accent stripe parallel to fin sweep
      fCtx.fillStyle = MOHICAN;
      fCtx.beginPath();
      if (!isStbd) {
        fCtx.moveTo(860, yOff);
        fCtx.lineTo(1024, yOff);
        fCtx.lineTo(1024, yOff + 512);
        fCtx.lineTo(660, yOff + 512);
      } else {
        fCtx.moveTo(0, yOff);
        fCtx.lineTo(164, yOff);
        fCtx.lineTo(364, yOff + 512);
        fCtx.lineTo(0, yOff + 512);
      }
      fCtx.closePath();
      fCtx.fill();

      // Crisp official white slanted "ANA" wordmark centered on fin (100% readable on both sides!)
      const cx = isStbd ? 1024 * 0.41 : 1024 * 0.59;
      const cy = yOff + 512 * 0.52;
      fCtx.save();
      fCtx.translate(cx, cy);
      fCtx.rotate(isStbd ? 0.42 : -0.42);
      if (assets.anaWhite) {
        const aspect = assets.anaWhite.width / Math.max(1, assets.anaWhite.height);
        const targetH = 128;
        const targetW = targetH * aspect;
        fCtx.drawImage(assets.anaWhite, -targetW * 0.5, -targetH * 0.5, targetW, targetH);
      } else {
        fCtx.font = 'italic 900 156px "Segoe UI", Arial, sans-serif';
        fCtx.fillStyle = '#ffffff';
        fCtx.textAlign = 'center';
        fCtx.textBaseline = 'middle';
        fCtx.fillText('ANA', 0, 0);
      }
      fCtx.restore();

      drawFinRudderSeam(fCtx, yOff, isStbd);
      fCtx.restore();
    }
    return finCanvas;
  }

  return paintSymmetricFin((ctx) => {
    ctx.fillStyle = '#f4f7fb';
    ctx.fillRect(0, 0, 1024, 512);
  });
}

// ============================================================================
// 8. ENGINE NACELLE & WINGLET TEXTURE PAINTERS
// ============================================================================

function paintAirlineNacelle(airlineId, assets) {
  const W = 1024;
  const H = 512;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const baseColors = {
    airchina: ['#fbfdff', '#eef3f8'],
    csn: ['#0092dc', '#0074b4'],
    american: ['#dde3eb', '#bcc5d1'],
    emirates: ['#fbfaf7', '#efede7'],
    ana: ['#fafcff', '#e6edf6'],
    chinaairlines: ['#fafcff', '#edf0f7'],
    british: ['#133c9e', '#092368'],
  };
  const [c0, c1] = baseColors[airlineId] || ['#f6f8fb', '#dce2ea'];
  const ng = ctx.createLinearGradient(0, 0, W, 0);
  ng.addColorStop(0.0, c0);
  ng.addColorStop(0.65, c0);
  ng.addColorStop(1.0, c1);
  ctx.fillStyle = ng;
  ctx.fillRect(0, 0, W, H);

  if (airlineId === 'emirates' && assets.ekArabicGold) {
    // Authentic Emirates Gold Arabic calligraphy upright on BOTH nacelle outer/inner flanks!
    // Nacelle UV wraps ~11m circumference in 512px (V) vs ~5.5m length in 1024px (U) -> compensate U width by ~2.5x!
    const aspect = assets.ekArabicGold.width / Math.max(1, assets.ekArabicGold.height);
    const drawH = 92;
    const drawW = drawH * aspect * 2.55;
    for (const cy of [H * 0.0, H * 0.5, H * 1.0]) {
      ctx.save();
      ctx.translate(495, cy);
      ctx.drawImage(assets.ekArabicGold, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
      ctx.restore();
    }
  }

  // Realistic longitudinal cowling latch seams
  ctx.strokeStyle = airlineId === 'csn' || airlineId === 'british' ? 'rgba(255,255,255,0.22)' : 'rgba(56, 66, 78, 0.22)';
  ctx.lineWidth = 1.6;
  for (const yf of [0.25, 0.5, 0.75]) {
    ctx.beginPath();
    ctx.moveTo(85, H * yf);
    ctx.lineTo(W * 0.88, H * yf);
    ctx.stroke();
  }

  // Authentic red aviation DANGER JET INTAKE triangle markers
  const drawDanger = (cy) => {
    ctx.fillStyle = airlineId === 'csn' ? '#ffdd55' : airlineId === 'british' ? '#ef232b' : '#cc182c';
    ctx.beginPath();
    ctx.moveTo(270, cy);
    ctx.lineTo(304, cy - 9);
    ctx.lineTo(304, cy + 9);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(310, cy - 3, 46, 6);
  };
  drawDanger(H * 0.06);
  drawDanger(H * 0.50);
  drawDanger(H * 0.94);

  return canvas;
}

function paintAirlineWinglet(airlineId, assets) {
  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (airlineId === 'emirates') {
    // 2023 Emirates signature vibrant RED wingtips with crisp reverse-white Arabic calligraphy!
    ctx.fillStyle = '#d71920';
    ctx.fillRect(0, 0, S, S);
    if (assets.ekArabicWhite) {
      const aspect = assets.ekArabicWhite.width / Math.max(1, assets.ekArabicWhite.height);
      const h = 210;
      const w = h * aspect;
      ctx.drawImage(assets.ekArabicWhite, (S - w) * 0.5, (S - h) * 0.5, w, h);
    }
  } else if (airlineId === 'airchina') {
    ctx.fillStyle = '#f8fafd';
    ctx.fillRect(0, 0, S, S);
    ctx.fillStyle = '#004f9f';
    ctx.fillRect(0, S - 54, S, 54);
    if (assets.phoenixRed) {
      ctx.drawImage(assets.phoenixRed, 136, 110, 240, 240);
    }
  } else if (airlineId === 'csn') {
    ctx.fillStyle = '#008fd5';
    ctx.fillRect(0, 0, S, S);
    if (assets.kapok) {
      ctx.drawImage(assets.kapok, 146, 126, 220, 220);
    }
  } else if (airlineId === 'american') {
    const g = ctx.createLinearGradient(0, 0, 0, S);
    g.addColorStop(0.0, '#d8dee6');
    g.addColorStop(0.55, '#c4ccd7');
    g.addColorStop(1.0, '#b0bac7');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    ctx.fillStyle = '#004b96';
    ctx.fillRect(0, 0, S, 76);
    ctx.fillStyle = '#d61834';
    ctx.fillRect(0, 76, S, 46);
  } else if (airlineId === 'ana') {
    ctx.fillStyle = '#003893';
    ctx.fillRect(0, 0, S, S);
    ctx.fillStyle = '#0099e5';
    ctx.fillRect(0, 0, S, 64);
  } else if (airlineId === 'chinaairlines') {
    const g = ctx.createLinearGradient(0, S, 0, 0);
    g.addColorStop(0.0, '#9f99d4');
    g.addColorStop(0.55, '#dcd8f2');
    g.addColorStop(1.0, '#f8fafd');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    // Miniature pink plum accent on winglet
    ctx.fillStyle = '#e67896';
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + (i * Math.PI * 2) / 5;
      ctx.beginPath();
      ctx.arc(256 + Math.cos(a) * 44, 248 + Math.sin(a) * 44, 42, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#8b1636';
    ctx.beginPath();
    ctx.arc(256, 248, 20, 0, Math.PI * 2);
    ctx.fill();
  } else if (airlineId === 'british') {
    // Crisp British Airways pearl-white winglet with deep royal navy lower cuff & miniature Speedmarque accent
    const g = ctx.createLinearGradient(0, 0, 0, S);
    g.addColorStop(0.0, '#fcfdff');
    g.addColorStop(0.80, '#f2f5fa');
    g.addColorStop(1.0, '#e6ecf5');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    ctx.fillStyle = '#072268';
    ctx.fillRect(0, S - 78, S, 78);
    drawBritishSpeedmarque(ctx, 72, S * 0.46, 368, 175, false);
  }
  return canvas;
}

// ============================================================================
// 9. FUSELAGE LIVERY PAINTER (CLEAN NOSE FLAG + UNCROWDED TITLES + LEVEL WINDOWS)
// ============================================================================

/**
 * Helper to draw a left-to-right title block inside `[sStart, sEnd]` cleanly on BOTH port and starboard!
 * Computes the exact bounding box in texture pixels so text/logos NEVER collide with doors or flags.
 */
function getTitleBox(bp, m, isStarboard) {
  const tz = bp.titleZone;
  const xA = m.sToX(tz.sStart);
  const xB = m.sToX(tz.sEnd);
  const xLeft = Math.min(xA, xB);
  const xRight = Math.max(xA, xB);
  const boxW = xRight - xLeft;
  const yCenter = m.yToY(tz.yCenter);
  const maxH = tz.maxHM * m.dyPerM(tz.yCenter);
  return { xLeft, xRight, boxW, yCenter, maxH, isStarboard };
}

function paintAirlineFuselageBase(ctx, bp, m, yOff, airlineId) {
  const yBelly = m.yToY(bp.yBelly);
  const yCheat = m.yToY(bp.yCheat);

  if (airlineId === 'american') {
    // Iconic American Airlines "Silver Mica" pearlescent metallic gradient
    const fg = ctx.createLinearGradient(0, yOff, 0, yOff + HALF_H);
    fg.addColorStop(0.00, '#e1e6ee');
    fg.addColorStop(0.28, '#d5dce5');
    fg.addColorStop(0.54, '#c8d0dc');
    fg.addColorStop(0.78, '#b8c2cf');
    fg.addColorStop(1.00, '#a8b2c0');
    ctx.fillStyle = fg;
    ctx.fillRect(0, yOff, FUSE_W, HALF_H);
    return false;
  }

  if (airlineId === 'airchina') {
    // Gloss Air China white upper hull + soft light-grey belly
    const fg = ctx.createLinearGradient(0, yOff, 0, yOff + HALF_H);
    fg.addColorStop(0.00, '#fcfdff');
    fg.addColorStop(0.52, '#f5f8fc');
    fg.addColorStop(1.00, '#e8edf4');
    ctx.fillStyle = fg;
    ctx.fillRect(0, yOff, FUSE_W, HALF_H);

    // Lower silver-grey belly below lower cheatline
    const bg = ctx.createLinearGradient(0, yBelly, 0, yOff + HALF_H);
    bg.addColorStop(0.0, '#d2d9e3');
    bg.addColorStop(1.0, '#b8c2cf');
    ctx.fillStyle = bg;
    ctx.fillRect(0, yBelly, FUSE_W, yOff + HALF_H - yBelly);

    // Iconic Air China dual horizontal cobalt-blue cheatlines (razor-straight level-Y!)
    const hUpper = Math.max(12, 0.24 * m.dyPerM(bp.yCheat));
    const gap = Math.max(6, 0.11 * m.dyPerM(bp.yCheat));
    const hLower = Math.max(8, 0.14 * m.dyPerM(bp.yCheat));
    const xNoseTip = m.sToX(1.2);
    const xNoseJoin = m.sToX(3.8);
    const xTail = m.sToX(bp.length - 1.2);
    const yTip = yCheat + hUpper * 1.4;

    const drawCheat = (yTop, hBand, col) => {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(xNoseTip, yTip);
      ctx.lineTo(xNoseJoin, yTop);
      ctx.lineTo(xTail, yTop);
      ctx.lineTo(xTail, yTop + hBand);
      ctx.lineTo(xNoseJoin, yTop + hBand);
      ctx.closePath();
      ctx.fill();
    };
    drawCheat(yCheat, hUpper, '#004f9f');
    drawCheat(yCheat + hUpper + gap, hLower, '#1b75d0');
    return false;
  }

  if (airlineId === 'csn') {
    // Classic China Southern white upper + vibrant sky-azure blue lower hull + crimson cheatline!
    ctx.fillStyle = '#fafcff';
    ctx.fillRect(0, yOff, FUSE_W, HALF_H);

    const redH = Math.max(10, 0.16 * m.dyPerM(bp.yCheat));
    const blueTop = yCheat + redH + 4;
    const bg = ctx.createLinearGradient(0, blueTop, 0, yOff + HALF_H);
    bg.addColorStop(0.0, '#0092dc');
    bg.addColorStop(0.55, '#0081c7');
    bg.addColorStop(1.0, '#0067a6');
    ctx.fillStyle = bg;
    ctx.fillRect(0, blueTop, FUSE_W, yOff + HALF_H - blueTop);

    ctx.fillStyle = '#e51937';
    ctx.fillRect(0, yCheat, FUSE_W, redH);
    return false;
  }

  if (airlineId === 'emirates') {
    // Clean warm Emirates pearl-white fuselage + signature vibrant RED lower belly!
    const fg = ctx.createLinearGradient(0, yOff, 0, yOff + HALF_H);
    fg.addColorStop(0.00, '#fcfbf8');
    fg.addColorStop(0.60, '#f7f5f0');
    fg.addColorStop(1.00, '#eae7e0');
    ctx.fillStyle = fg;
    ctx.fillRect(0, yOff, FUSE_W, HALF_H);

    // Authentic Emirates crimson-red ventral belly band (sits cleanly underneath the hull!)
    const yRedBelly = m.yToY(bp.yBelly - (bp.isDoubleDeck ? 0.85 : 0.68));
    const rg = ctx.createLinearGradient(0, yRedBelly, 0, yOff + HALF_H);
    rg.addColorStop(0.0, '#d71920');
    rg.addColorStop(1.0, '#ad1118');
    ctx.fillStyle = rg;
    ctx.fillRect(0, yRedBelly, FUSE_W, yOff + HALF_H - yRedBelly);
    return false;
  }

  if (airlineId === 'ana') {
    // Crisp white upper hull + cool light-grey belly + iconic ANA sweeping Triton & Mohican blue wedges!
    ctx.fillStyle = '#fafcff';
    ctx.fillRect(0, yOff, FUSE_W, HALF_H);

    const bg = ctx.createLinearGradient(0, yBelly, 0, yOff + HALF_H);
    bg.addColorStop(0.0, '#d0d7e1');
    bg.addColorStop(1.0, '#b5bfcc');
    ctx.fillStyle = bg;
    ctx.fillRect(0, yBelly, FUSE_W, yOff + HALF_H - yBelly);

    const sw = bp.anaSweep;
    const x0 = m.sToX(sw.s0), y0 = m.yToY(sw.y0);
    const x1 = m.sToX(sw.s1), y1 = m.yToY(sw.y1);
    const x2 = m.sToX(sw.s2), y2 = m.yToY(sw.y2);
    const tPx = sw.thickM * m.dyPerM(sw.y1);

    // Triton Blue primary dynamic sweep
    ctx.fillStyle = '#003893';
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1 - tPx * 0.42);
    ctx.lineTo(x2, y2 - tPx * 0.95);
    ctx.lineTo(x2, y2 + tPx * 0.15);
    ctx.lineTo(x1, y1 + tPx * 0.12);
    ctx.lineTo(x0, y0 + tPx * 0.14);
    ctx.closePath();
    ctx.fill();

    // Mohican Sky-Blue parallel underside ribbon
    ctx.fillStyle = '#0099e5';
    ctx.beginPath();
    ctx.moveTo(x0, y0 + tPx * 0.14);
    ctx.lineTo(x1, y1 + tPx * 0.12);
    ctx.lineTo(x2, y2 + tPx * 0.15);
    ctx.lineTo(x2, y2 + tPx * 0.56);
    ctx.lineTo(x1, y1 + tPx * 0.36);
    ctx.lineTo(x0, y0 + tPx * 0.22);
    ctx.closePath();
    ctx.fill();
    return false;
  }

  if (airlineId === 'chinaairlines') {
    // Gloss pearl white fuselage + subtle signature China Airlines pale lavender-periwinkle belly sweep
    ctx.fillStyle = '#fafcff';
    ctx.fillRect(0, yOff, FUSE_W, HALF_H);

    const yLav = m.yToY(bp.yBelly - 0.15);
    const lg = ctx.createLinearGradient(0, yLav, 0, yOff + HALF_H);
    lg.addColorStop(0.0, '#d8d4ef');
    lg.addColorStop(0.45, '#bcb6e2');
    lg.addColorStop(1.0, '#9e97cf');
    ctx.fillStyle = lg;
    ctx.fillRect(0, yLav, FUSE_W, yOff + HALF_H - yLav);

    // Crisp slender midnight-navy & rose pinstripe separating white upper hull from lavender belly
    ctx.fillStyle = '#e586a2';
    ctx.fillRect(0, yLav - 5, FUSE_W, 5);
    return false;
  }

  if (airlineId === 'british') {
    // Authentic British Airways Chatham Dockyard Livery:
    // Gloss pure pearl-white upper hull + crisp Midnight Royal Navy belly + crimson tailcone extension!
    const fg = ctx.createLinearGradient(0, yOff, 0, yOff + HALF_H);
    fg.addColorStop(0.00, '#ffffff');
    fg.addColorStop(0.58, '#f7f9fc');
    fg.addColorStop(1.00, '#edf1f7');
    ctx.fillStyle = fg;
    ctx.fillRect(0, yOff, FUSE_W, HALF_H);

    // Signature British Airways Royal Navy Blue belly (razor-sharp horizontal line, tapering gently under white radome!)
    const yNavyM = bp.isDoubleDeck ? bp.yBelly + 0.16 : bp.yBelly + 0.12;
    const yNavy = m.yToY(yNavyM);
    const yBot = yOff + HALF_H;
    const xNoseTip = m.sToX(bp.length * 0.018);
    const xNoseBlend = m.sToX(bp.length * 0.075);
    const xTailFade = m.sToX(bp.length * 0.855);
    const xTailEnd = m.sToX(bp.length * 0.96);

    const navyGrad = ctx.createLinearGradient(0, yNavy, 0, yBot);
    navyGrad.addColorStop(0.00, '#123a98');
    navyGrad.addColorStop(0.18, '#0c2d7c');
    navyGrad.addColorStop(0.60, '#082162');
    navyGrad.addColorStop(1.00, '#051646');
    ctx.fillStyle = navyGrad;
    ctx.beginPath();
    ctx.moveTo(xNoseTip, m.yToY(yNavyM - 0.55));
    ctx.quadraticCurveTo(xNoseBlend * 0.5 + xNoseTip * 0.5, yNavy, xNoseBlend, yNavy);
    ctx.lineTo(xTailFade, yNavy);
    ctx.quadraticCurveTo(xTailEnd, yNavy + (yBot - yNavy) * 0.18, xTailEnd, yBot);
    ctx.lineTo(xNoseTip, yBot);
    ctx.closePath();
    ctx.fill();

    // Authentic crimson-red tailcone extension seamlessly continuing the lower red Union Flag '\' diagonal!
    const joinFrac = bp.finMetrics?.redJoinFrac ?? 0.88;
    const botFrac = Math.min(0.985, joinFrac + 0.058);
    const xRedTopFront = m.sToX(bp.length * joinFrac);
    const xRedBotFront = m.sToX(bp.length * botFrac);
    const xRedEdge = m.sToX(bp.length * 1.01);
    const yRedTop = yOff;
    const yRedBot = yBot;
    const redConeGrad = ctx.createLinearGradient(xRedTopFront, yRedTop, xRedEdge, yRedBot);
    redConeGrad.addColorStop(0.00, '#e61a22');
    redConeGrad.addColorStop(0.60, '#d6141c');
    redConeGrad.addColorStop(1.00, '#ad0e16');
    ctx.fillStyle = redConeGrad;
    ctx.beginPath();
    ctx.moveTo(xRedTopFront, yRedTop);
    ctx.lineTo(xRedEdge, yRedTop);
    ctx.lineTo(xRedEdge, yRedBot);
    ctx.lineTo(xRedBotFront, yRedBot);
    ctx.lineTo(xRedTopFront, yRedTop);
    ctx.closePath();
    ctx.fill();

    return false;
  }

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, yOff, FUSE_W, HALF_H);
  return false;
}

/**
 * Draws the airline's nose flag (cleanly closest to nose!), wordmark/logo (generously spaced above/between
 * windows, NEVER crowded or overlapping doors!), registration aft, and aircraft model stencil.
 */
function paintAirlineMarkings(ctx, bp, m, isStarboard, airlineId, preset, assets) {
  const fz = bp.flagZone;
  const flagXCenter = m.sToX(fz.s);
  const flagYCenter = m.yToY(fz.y);
  const flagW = fz.wM * m.dxPerM;
  const flagH = fz.hM * m.dyPerM(fz.y);
  const flagX = flagXCenter - flagW * 0.5;
  const flagY = flagYCenter - flagH * 0.5;

  // 1. NATIONAL FLAG — ONLY FOR AIRLINES THAT CARRY A NOSE FLAG (Air China, American, ANA; no nose flag on CSN, Emirates, China Airlines!)
  if (airlineId === 'airchina') {
    drawPRCFlag(ctx, flagX, flagY, flagW, flagH);
  } else if (airlineId === 'american') {
    drawUSFlag(ctx, flagX, flagY, flagW, flagH, !isStarboard);
  } else if (airlineId === 'ana') {
    drawJapanFlag(ctx, flagX, flagY, flagW, flagH);
  }

  // 2. AIRCRAFT MODEL STENCIL (subtle, cleanly below flag zone!)
  const ts = bp.typeStencil;
  ctx.save();
  ctx.font = `600 ${Math.round(ts.sizeM * m.dyPerM(ts.y))}px "Segoe UI", Arial, sans-serif`;
  ctx.fillStyle = airlineId === 'csn' ? 'rgba(20, 42, 74, 0.72)' : 'rgba(56, 68, 84, 0.72)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(bp.typeLabel, m.sToX(ts.s), m.yToY(ts.y));
  ctx.restore();

  // 3. MAIN AIRLINE WORDMARK / TITLE — GENEROUSLY SPACED, ZERO CLUTTER, ZERO OVERLAP!
  const tb = getTitleBox(bp, m, isStarboard);
  ctx.save();

  if (airlineId === 'airchina') {
    // Clean layout: [Red Phoenix Crest] + [中国国际航空公司] + [AIR CHINA] neatly aligned & balanced
    const hPx = clamp(tb.maxH, 64, 185);
    const crestSize = hPx * 0.72;
    const cnSize = Math.round(hPx * 0.46);
    const enH = hPx * 0.28;
    const enAspect = assets.wordmarkNavy ? assets.wordmarkNavy.width / assets.wordmarkNavy.height : 6.5;
    const enW = enH * enAspect;

    ctx.font = `700 ${cnSize}px "Microsoft YaHei", "PingFang SC", "SimHei", sans-serif`;
    const cnText = '中国国际航空公司';
    const cnW = ctx.measureText(cnText).width;
    const textColW = Math.max(cnW, enW);
    const gap = 22;
    const totalW = crestSize + gap + textColW;
    const scaleFit = Math.min(1.0, (tb.boxW * 0.88) / totalW);

    const drawW = totalW * scaleFit;
    // Anchor slightly forward in title zone (near nose-side edge with clean margin)
    const startX = isStarboard ? tb.xRight - drawW - tb.boxW * 0.05 : tb.xLeft + tb.boxW * 0.05;

    ctx.translate(startX, tb.yCenter);
    ctx.scale(scaleFit, scaleFit);

    if (assets.phoenixRed) {
      ctx.drawImage(assets.phoenixRed, 0, -crestSize * 0.50, crestSize, crestSize);
    }
    ctx.fillStyle = '#0d234a';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(cnText, crestSize + gap, -hPx * 0.16);

    if (assets.wordmarkNavy) {
      ctx.drawImage(assets.wordmarkNavy, crestSize + gap + 2, hPx * 0.14, enW, enH);
    } else {
      ctx.font = `italic 900 ${Math.round(enH)}px "Segoe UI", Arial, sans-serif`;
      ctx.fillText('AIR CHINA', crestSize + gap, hPx * 0.28);
    }
  } else if (airlineId === 'csn') {
    // Official stacked high-res "中国南方航空 / CHINA SOUTHERN" wordmark PNG!
    if (assets.wordmark) {
      const aspect = assets.wordmark.width / Math.max(1, assets.wordmark.height);
      let drawH = clamp(tb.maxH * 0.86, 56, 134);
      let drawW = drawH * aspect;
      if (drawW > tb.boxW * 0.86) {
        drawW = tb.boxW * 0.86;
        drawH = drawW / aspect;
      }
      const startX = isStarboard ? tb.xRight - drawW - tb.boxW * 0.06 : tb.xLeft + tb.boxW * 0.06;
      ctx.drawImage(assets.wordmark, startX, tb.yCenter - drawH * 0.5, drawW, drawH);
    }
  } else if (airlineId === 'american') {
    // Clean modern "American" wordmark + official Red/White/Blue Flight Symbol eagle!
    const fontSize = Math.round(clamp(tb.maxH * 0.78, 56, 136));
    ctx.font = `600 ${fontSize}px "Segoe UI", "Helvetica Neue", Arial, sans-serif`;
    const word = 'American';
    const textW = ctx.measureText(word).width;
    const symSize = fontSize * 1.48;
    const gap = Math.round(fontSize * 0.14);
    const totalW = textW + gap + symSize;
    const scaleFit = Math.min(1.0, (tb.boxW * 0.86) / totalW);
    const drawW = totalW * scaleFit;
    const startX = isStarboard ? tb.xRight - drawW - tb.boxW * 0.05 : tb.xLeft + tb.boxW * 0.05;

    ctx.translate(startX, tb.yCenter);
    ctx.scale(scaleFit, scaleFit);
    ctx.fillStyle = '#3c4450';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(word, 0, 4);
    if (assets.aaSymbol) {
      ctx.drawImage(assets.aaSymbol, textW + gap, -symSize * 0.56, symSize, symSize);
    }
  } else if (airlineId === 'emirates') {
    // 2023 Emirates Refreshed Livery: BOLD large Metallic Gold "Emirates" serif wordmark!
    if (assets.ekWordGold) {
      const aspect = assets.ekWordGold.width / Math.max(1, assets.ekWordGold.height);
      let drawH = clamp(tb.maxH * 0.98, 72, 212);
      let drawW = drawH * aspect;
      if (drawW > tb.boxW * 0.90) {
        drawW = tb.boxW * 0.90;
        drawH = drawW / aspect;
      }
      const startX = isStarboard ? tb.xRight - drawW - tb.boxW * 0.04 : tb.xLeft + tb.boxW * 0.04;
      ctx.drawImage(assets.ekWordGold, startX, tb.yCenter - drawH * 0.5, drawW, drawH);
    }
  } else if (airlineId === 'ana') {
    // Official Triton/Mohican Blue slanted "ANA" logo + crisp "Inspiration of JAPAN" tagline!
    const logoH = clamp(tb.maxH * 0.72, 48, 118);
    const logoAspect = assets.anaBlue ? assets.anaBlue.width / Math.max(1, assets.anaBlue.height) : 3.85;
    const logoW = logoH * logoAspect;
    const tagSize = Math.round(logoH * 0.38);
    ctx.font = `600 ${tagSize}px "Segoe UI", "Helvetica Neue", Arial, sans-serif`;
    const tagText = 'Inspiration of JAPAN';
    const tagW = ctx.measureText(tagText).width;
    const gap = Math.round(logoH * 0.42);
    const totalW = logoW + gap + tagW;
    const scaleFit = Math.min(1.0, (tb.boxW * 0.88) / totalW);
    const drawW = totalW * scaleFit;
    const startX = isStarboard ? tb.xRight - drawW - tb.boxW * 0.05 : tb.xLeft + tb.boxW * 0.05;

    ctx.translate(startX, tb.yCenter);
    ctx.scale(scaleFit, scaleFit);
    if (assets.anaBlue) {
      ctx.drawImage(assets.anaBlue, 0, -logoH * 0.5, logoW, logoH);
    }
    ctx.fillStyle = '#003893';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(tagText, logoW + gap, logoH * 0.08);
  } else if (airlineId === 'chinaairlines') {
    // Authentic China Airlines: Deep Navy "CHINA AIRLINES" + Crimson Oval "華航" Seal Script + subtle "中華航空"!
    const enH = clamp(tb.maxH * 0.50, 38, 86);
    const enAspect = assets.calWordmark ? assets.calWordmark.width / Math.max(1, assets.calWordmark.height) : 9.35;
    const enW = enH * enAspect;
    const sealH = enH * 1.18;
    const sealAspect = assets.calSeal ? assets.calSeal.width / Math.max(1, assets.calSeal.height) : 0.49;
    const sealW = sealH * sealAspect;
    const gap = Math.round(enH * 0.34);
    const totalW = enW + gap + sealW;
    const scaleFit = Math.min(1.0, (tb.boxW * 0.88) / totalW);
    const drawW = totalW * scaleFit;
    const startX = isStarboard ? tb.xRight - drawW - tb.boxW * 0.05 : tb.xLeft + tb.boxW * 0.05;

    ctx.translate(startX, tb.yCenter);
    ctx.scale(scaleFit, scaleFit);
    if (assets.calWordmark) {
      ctx.drawImage(assets.calWordmark, 0, -enH * 0.5, enW, enH);
    } else {
      ctx.font = `700 ${Math.round(enH)}px "Georgia", serif`;
      ctx.fillStyle = '#122b52';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('CHINA AIRLINES', 0, 0);
    }
    if (assets.calSeal) {
      ctx.drawImage(assets.calSeal, enW + gap, -sealH * 0.5, sealW, sealH);
    }
  } else if (airlineId === 'british') {
    // Authentic British Airways Livery (verified from real G-STBD & B747-400/8I photos!):
    // 1. Forward Speedmarque red-and-blue sweeping ribbon
    const door1 = bp.doors[0];
    const mainDeck = bp.decks[0];
    const isFullDouble = bp.deckLayout === 'full';
    const isHumpDouble = bp.deckLayout === 'hump'; // Boeing 747 upper-deck hump!
    const smAnchorS = isHumpDouble
      ? 6.1
      : isFullDouble
        ? door1.s + 0.6
        : Math.max(bp.length * 0.072, door1.s - 1.55);
    const smLenM = isHumpDouble ? 9.2 : bp.length < 45 ? 5.6 : isFullDouble ? 9.8 : 8.4;
    const smHM = isHumpDouble ? 1.18 : bp.length < 45 ? 0.92 : isFullDouble ? 1.50 : 1.28;
    const smYM = isHumpDouble
      ? 2.28 // Cleanly in the spacious white band between Main Deck Door 1 (yTop 1.28) & Upper Deck Door (yBot 2.74)!
      : isFullDouble
        ? (bp.decks[0].yWin + bp.decks[1].yWin) * 0.5 + 0.55
        : mainDeck.yWin + mainDeck.winHM * 0.48;
    drawBritishSpeedmarque(
      ctx,
      m.sToX(smAnchorS),
      m.yToY(smYM),
      smLenM * m.dxPerM,
      smHM * m.dyPerM(smYM),
      isStarboard,
    );

    // 2. Classic Royal Navy Serif "BRITISH AIRWAYS" + Royal Coat of Arms Crest!
    //    - B747 (hump) & A380 (full): placed cleanly in the panoramic white band BETWEEN Deck 1 and Deck 2!
    //    - Single-deck airliners: placed cleanly BELOW forward passenger windows & ABOVE the navy belly!
    let titleStartS, titleEndS, titleYM, titleMaxHM;
    if (isFullDouble) {
      titleStartS = 13.0;
      titleEndS = 38.0;
      titleYM = 0.72;
      titleMaxHM = 1.16;
    } else if (isHumpDouble) {
      titleStartS = 11.4;
      titleEndS = 35.8;
      titleYM = 1.92;
      titleMaxHM = 0.92;
    } else {
      const door2S = bp.doors.length > 1 && bp.doors[1].s < bp.length * 0.5 ? bp.doors[1].s : bp.length * 0.42;
      titleStartS = door1.s + door1.wM * 0.95;
      titleEndS = Math.min(door2S - 1.1, titleStartS + (bp.length < 45 ? 11.2 : 14.2));
      const yNavyM = bp.isDoubleDeck ? bp.yBelly + 0.16 : bp.yBelly + 0.12;
      const winBotM = mainDeck.yWin - mainDeck.winHM * 0.52;
      titleYM = (winBotM + yNavyM) * 0.5 + 0.02;
      titleMaxHM = Math.max(0.36, (winBotM - yNavyM) * 0.68);
    }

    const txA = m.sToX(titleStartS);
    const txB = m.sToX(titleEndS);
    const txLeft = Math.min(txA, txB);
    const txRight = Math.max(txA, txB);
    const tBoxW = txRight - txLeft;
    const tyCenter = m.yToY(titleYM);
    // Compensate fuselage UV horizontal-vs-vertical pixel density so serif typography & royal crest render 1:1 true-to-life!
    const aspectX = m.dxPerM / Math.max(1e-3, m.dyPerM(titleYM));
    const fontPx = Math.round(clamp(titleMaxHM * m.dyPerM(titleYM) * 1.12, 38, 128));

    ctx.font = `600 ${fontPx}px "Georgia", "Palatino Linotype", "Times New Roman", serif`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${Math.round(fontPx * 0.04)}px`;
    const word = 'BRITISH AIRWAYS';
    const textW = ctx.measureText(word).width;
    const crestSize = fontPx * 0.96;
    const crestGap = fontPx * 0.44;
    const totalWUnscaled = textW + crestGap + crestSize;
    const totalWProjected = totalWUnscaled * aspectX;
    const scaleFit = Math.min(1.0, (tBoxW * 0.94) / totalWProjected);
    const drawW = totalWProjected * scaleFit;
    const startX = isStarboard ? txRight - drawW - tBoxW * 0.02 : txLeft + tBoxW * 0.02;

    ctx.save();
    ctx.translate(startX, tyCenter);
    ctx.scale(aspectX * scaleFit, scaleFit);
    ctx.fillStyle = '#092670';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(word, 0, 2);
    drawBritishCoatOfArms(ctx, textW + crestGap + crestSize * 0.5, 0, crestSize);
    ctx.restore();
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  }

  ctx.restore();

  // 4. REGISTRATION CODE (cleanly aft, well clear of doors & titles!)
  const reg = preset.registrations[bp.id] || preset.registrations.B787;
  const rz = bp.regZone;
  ctx.save();
  if (airlineId === 'british') {
    // British Airways places the crisp small navy registration + miniature Union Jack neatly below rear cabin windows!
    const lastDoor = bp.doors.filter((d) => d.isMain).slice(-1)[0];
    const regS = lastDoor ? lastDoor.s - 2.6 : rz.s;
    const yNavyM = bp.isDoubleDeck ? bp.yBelly + 0.16 : bp.yBelly + 0.12;
    const regYM = bp.deckLayout === 'full' ? bp.decks[0].yWin - 0.62 : yNavyM + 0.36;
    const regAspectX = m.dxPerM / Math.max(1e-3, m.dyPerM(regYM));
    const regFontPx = Math.round(clamp(0.32 * m.dyPerM(regYM), 20, 46));
    const regX = m.sToX(regS);
    const regY = m.yToY(regYM);

    ctx.save();
    ctx.translate(regX, regY);
    ctx.scale(regAspectX, 1.0);
    ctx.font = `700 ${regFontPx}px "Segoe UI", Arial, sans-serif`;
    ctx.fillStyle = '#092670';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(reg, 0, 0);

    // Miniature UK Union Jack emblem right beside the aft registration (exact 1:1 real BA aspect ratio!)
    const ukW = regFontPx * 1.45;
    const ukH = ukW * 0.56;
    const textHalfW = ctx.measureText(reg).width * 0.5;
    const ukX = isStarboard ? textHalfW + 10 : -textHalfW - ukW - 10;
    drawUKFlag(ctx, ukX, -ukH * 0.5, ukW, ukH);
    ctx.restore();
  } else {
    ctx.font = `700 ${Math.round(rz.sizeM * m.dyPerM(rz.y))}px "Segoe UI", Arial, sans-serif`;
    ctx.fillStyle = airlineId === 'american' ? '#3d4652' : '#1b2638';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(reg, m.sToX(rz.s), m.yToY(rz.y));
  }
  ctx.restore();
}

// ============================================================================
// 10. COMPLETE TEXTURE PACK GENERATOR & MATERIAL HOT-SWAPPER
// ============================================================================

export async function buildUnifiedLiveryPack(aircraftId, airlineId) {
  const bp = AIRFRAME_BLUEPRINTS[aircraftId];
  const preset = AIRLINE_PRESET_MAP[airlineId] || AIRLINE_PRESETS[0];
  if (!bp || !preset) return null;

  const cacheKey = `${bp.id}::${preset.id}`;
  if (texturePackCache.has(cacheKey)) return texturePackCache.get(cacheKey);

  const assets = await loadBrandAssets(preset.id);

  // 1. 4K Albedo + Pixel-Aligned 4K Night Emissive Fuselage Canvases
  const canvas = document.createElement('canvas');
  canvas.width = FUSE_W;
  canvas.height = FUSE_H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const emisCanvas = document.createElement('canvas');
  emisCanvas.width = FUSE_W;
  emisCanvas.height = FUSE_H;
  const eCtx = emisCanvas.getContext('2d');
  eCtx.imageSmoothingEnabled = true;
  eCtx.imageSmoothingQuality = 'high';
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, FUSE_W, FUSE_H);

  for (const [yOff, isStbd] of [[0, false], [HALF_H, true]]) {
    const m = makeSideMapper(bp, yOff, isStbd);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yOff, FUSE_W, HALF_H);
    ctx.clip();

    eCtx.save();
    eCtx.beginPath();
    eCtx.rect(0, yOff, FUSE_W, HALF_H);
    eCtx.clip();

    const isDarkHull = paintAirlineFuselageBase(ctx, bp, m, yOff, preset.id);
    // Draw crisp nose flag, uncrowded airline wordmark, and registration BEFORE structural doors/windows
    // so doors and windows ALWAYS sit cleanly on top of any cheatline/base paint!
    paintAirlineMarkings(ctx, bp, m, isStbd, preset.id, preset, assets);
    drawFuselageAirframeStructure(ctx, eCtx, bp, yOff, isStbd, isDarkHull);

    eCtx.restore();
    ctx.restore();
  }

  // 2. Shared Structural PBR Normal & Roughness Maps (cached once per aircraft model!)
  const pbrMaps = getOrBuildStructuralPbrMaps(bp);

  // 3. Tail Fin, Engine Nacelle, and Winglet Textures
  const finCanvas = paintAirlineTailFin(preset.id, assets, bp, preset);
  const nacCanvas = paintAirlineNacelle(preset.id, assets);
  const wlCanvas = bp.hasWinglet ? paintAirlineWinglet(preset.id, assets) : null;

  const pack = {
    preset,
    Fuselage: makeCanvasTexture(canvas, { linear: false, anisotropy: 16 }),
    FuselageEmissive: makeCanvasTexture(emisCanvas, { linear: false, anisotropy: 16 }),
    FuselageNormal: pbrMaps.normalMap,
    FuselageRoughness: pbrMaps.roughnessMap,
    Fin: makeCanvasTexture(finCanvas, { linear: false, anisotropy: 12 }),
    Nacelle: makeCanvasTexture(nacCanvas, { linear: false, anisotropy: 8 }),
    Winglet: wlCanvas ? makeCanvasTexture(wlCanvas, { linear: false, anisotropy: 8 }) : null,
  };

  texturePackCache.set(cacheKey, pack);
  return pack;
}

export function getPresetAirlines() {
  return AIRLINE_PRESETS;
}

export function getPresetAirlineById(liveryId) {
  return AIRLINE_PRESET_MAP[liveryId] || null;
}

export function isAirlinerWithLiveries(aircraftId) {
  return Boolean(AIRFRAME_BLUEPRINTS[aircraftId]);
}
