import * as THREE from 'three/webgpu';
import HUB_GATES from '../data/hub_gates.json';

/**
 * Ultra-Lightweight GPU-Instanced Low-Poly Parked NPC Aircraft Builder.
 *
 * Renders 20 authentic real-world airline liveries across 2 sleek low-poly airliner classes:
 *   - `narrow` (A320 / B737 class: 38.5m length, 35.8m wingspan, ~490 tris)
 *   - `wide`   (B787 / A350 class: 63.5m length, 61.0m wingspan, ~530 tris)
 *
 * All parts of an airframe (lathe fuselage, swept wings, winglets, turbofan engines, pylons,
 * vertical & horizontal tailplanes, tricycle landing gear) are merged into ONE single
 * BufferGeometry per class, mapped onto a crisp 512x512 procedural CanvasTexture atlas per
 * airline (+ matching 512x512 warm cabin night-emissive map).
 *
 * GPU cost at a 60-aircraft mega-hub (ZBAA / ZBAD / LFPG / OMDB / ZPPP):
 *   ~10–14 InstancedMesh draw calls, ~28K total triangles (< 0.1 ms on WebGPU).
 */

// ============================================================================
// 1. 20 REAL-WORLD AIRLINE LIVERY DEFINITIONS & REGIONAL HUB MIXES
// ============================================================================

const AIRLINE_LIVERIES = {
  airchina: {
    name: 'AIR CHINA',
    cn: '中国国际航空',
    fuseTop: '#f6f7f9',
    fuseBelly: '#cfd6de',
    cheat1: '#1d4ed8',
    cheat2: '#dc2626',
    engine: '#f1f3f6',
    winglet: '#dc2626',
    titleColor: '#111827',
    tailStyle: 'airchina',
  },
  csn: {
    name: 'CHINA SOUTHERN',
    cn: '中国南方航空',
    fuseTop: '#f6f8fa',
    fuseBelly: '#1a8ad3',
    cheat1: '#e11d48',
    cheat2: '#0284c7',
    engine: '#1a8ad3',
    winglet: '#e11d48',
    titleColor: '#0369a1',
    tailStyle: 'csn',
  },
  ces: {
    name: 'CHINA EASTERN',
    cn: '中国东方航空',
    fuseTop: '#f8fafc',
    fuseBelly: '#e2e8f0',
    cheat1: '#dc2626',
    cheat2: '#1e3a8a',
    engine: '#f4f6f8',
    winglet: '#dc2626',
    titleColor: '#1e3a8a',
    tailStyle: 'ces',
  },
  hainan: {
    name: 'HAINAN AIRLINES',
    cn: '海南航空',
    fuseTop: '#f8f7f4',
    fuseBelly: '#e5e2dc',
    cheat1: '#d97706',
    cheat2: '#dc2626',
    engine: '#b91c1c',
    winglet: '#dc2626',
    titleColor: '#b91c1c',
    tailStyle: 'hainan',
  },
  sichuan: {
    name: 'SICHUAN AIRLINES',
    cn: '四川航空',
    fuseTop: '#f8f8f9',
    fuseBelly: '#d4d8df',
    cheat1: '#dc2626',
    cheat2: '#f59e0b',
    engine: '#dc2626',
    winglet: '#dc2626',
    titleColor: '#b91c1c',
    tailStyle: 'sichuan',
  },
  shenzhen: {
    name: 'SHENZHEN AIRLINES',
    cn: '深圳航空',
    fuseTop: '#f8f8f9',
    fuseBelly: '#c81e1e',
    cheat1: '#f59e0b',
    cheat2: '#b91c1c',
    engine: '#c81e1e',
    winglet: '#c81e1e',
    titleColor: '#b91c1c',
    tailStyle: 'shenzhen',
  },
  xiamen: {
    name: 'XIAMENAIR',
    cn: '厦门航空',
    fuseTop: '#f7fafc',
    fuseBelly: '#0369a1',
    cheat1: '#38bdf8',
    cheat2: '#0284c7',
    engine: '#0284c7',
    winglet: '#0284c7',
    titleColor: '#0369a1',
    tailStyle: 'xiamen',
  },
  cathay: {
    name: 'CATHAY PACIFIC',
    cn: '国泰航空',
    fuseTop: '#f5f6f7',
    fuseBelly: '#d1d5db',
    cheat1: '#006564',
    cheat2: '#0f766e',
    engine: '#006564',
    winglet: '#006564',
    titleColor: '#006564',
    tailStyle: 'cathay',
  },
  emirates: {
    name: 'Emirates',
    cn: '',
    fuseTop: '#faf9f6',
    fuseBelly: '#e6e2da',
    cheat1: '#c59b38',
    cheat2: '#dc2626',
    engine: '#f5f3ee',
    winglet: '#dc2626',
    titleColor: '#b48a28',
    tailStyle: 'emirates',
  },
  qatar: {
    name: 'QATAR',
    cn: '',
    fuseTop: '#e3e5e8',
    fuseBelly: '#c9cdd4',
    cheat1: '#5c0632',
    cheat2: '#7a1144',
    engine: '#5c0632',
    winglet: '#5c0632',
    titleColor: '#5c0632',
    tailStyle: 'qatar',
  },
  singapore: {
    name: 'SINGAPORE AIRLINES',
    cn: '',
    fuseTop: '#f7f8fa',
    fuseBelly: '#d9dfe6',
    cheat1: '#d97706',
    cheat2: '#172554',
    engine: '#1e3a8a',
    winglet: '#172554',
    titleColor: '#172554',
    tailStyle: 'singapore',
  },
  ana: {
    name: 'ANA',
    cn: '',
    fuseTop: '#f8fafc',
    fuseBelly: '#cbd5e1',
    cheat1: '#1d4ed8',
    cheat2: '#0ea5e9',
    engine: '#1e3a8a',
    winglet: '#1d4ed8',
    titleColor: '#1e3a8a',
    tailStyle: 'ana',
  },
  jal: {
    name: 'JAPAN AIRLINES',
    cn: '',
    fuseTop: '#fbfcfd',
    fuseBelly: '#e2e8f0',
    cheat1: '#dc2626',
    cheat2: '#e2e8f0',
    engine: '#f8fafc',
    winglet: '#dc2626',
    titleColor: '#111827',
    tailStyle: 'jal',
  },
  chinaairlines: {
    name: 'CHINA AIRLINES',
    cn: '中华航空',
    fuseTop: '#f7f8fb',
    fuseBelly: '#cbd5e1',
    cheat1: '#db2777',
    cheat2: '#3b82f6',
    engine: '#e2e8f0',
    winglet: '#db2777',
    titleColor: '#1e3a8a',
    tailStyle: 'chinaairlines',
  },
  airfrance: {
    name: 'AIR FRANCE',
    cn: '',
    fuseTop: '#f9fafb',
    fuseBelly: '#e5e7eb',
    cheat1: '#1e3a8a',
    cheat2: '#dc2626',
    engine: '#f3f4f6',
    winglet: '#1e3a8a',
    titleColor: '#1e3a8a',
    tailStyle: 'airfrance',
  },
  lufthansa: {
    name: 'Lufthansa',
    cn: '',
    fuseTop: '#f7f8fa',
    fuseBelly: '#d4dae2',
    cheat1: '#0f172a',
    cheat2: '#eab308',
    engine: '#f1f5f9',
    winglet: '#0f172a',
    titleColor: '#0f172a',
    tailStyle: 'lufthansa',
  },
  british: {
    name: 'BRITISH AIRWAYS',
    cn: '',
    fuseTop: '#f8fafc',
    fuseBelly: '#1e3a8a',
    cheat1: '#dc2626',
    cheat2: '#1e3a8a',
    engine: '#1e3a8a',
    winglet: '#dc2626',
    titleColor: '#1e3a8a',
    tailStyle: 'british',
  },
  united: {
    name: 'UNITED',
    cn: '',
    fuseTop: '#f8fafc',
    fuseBelly: '#cbd5e1',
    cheat1: '#2563eb',
    cheat2: '#1d4ed8',
    engine: '#1d4ed8',
    winglet: '#2563eb',
    titleColor: '#1e3a8a',
    tailStyle: 'united',
  },
  delta: {
    name: 'DELTA',
    cn: '',
    fuseTop: '#f8fafc',
    fuseBelly: '#1e3a8a',
    cheat1: '#dc2626',
    cheat2: '#1e3a8a',
    engine: '#1e3a8a',
    winglet: '#dc2626',
    titleColor: '#1e3a8a',
    tailStyle: 'delta',
  },
  american: {
    name: 'American',
    cn: '',
    fuseTop: '#dfe3e8',
    fuseBelly: '#c5cbd4',
    cheat1: '#dc2626',
    cheat2: '#1d4ed8',
    engine: '#cfd5dd',
    winglet: '#dc2626',
    titleColor: '#1f2937',
    tailStyle: 'american',
  },
};

// Authentic hub-specific weighted airline fleets (home carriers appear most frequently!)
const HUB_AIRLINE_MIX = {
  ZBAA: ['airchina', 'airchina', 'airchina', 'hainan', 'csn', 'ces', 'sichuan', 'lufthansa', 'airfrance', 'emirates', 'ana', 'united', 'british'],
  ZBAD: ['csn', 'csn', 'csn', 'ces', 'ces', 'xiamen', 'airchina', 'hainan', 'british', 'qatar', 'emirates', 'airfrance'],
  OMDB: ['emirates', 'emirates', 'emirates', 'emirates', 'emirates', 'qatar', 'british', 'lufthansa', 'airfrance', 'singapore', 'airchina', 'csn'],
  VHHH: ['cathay', 'cathay', 'cathay', 'cathay', 'airchina', 'csn', 'ces', 'singapore', 'ana', 'jal', 'emirates', 'british', 'united', 'chinaairlines'],
  ZUTF: ['airchina', 'airchina', 'sichuan', 'sichuan', 'sichuan', 'ces', 'csn', 'hainan', 'shenzhen', 'xiamen', 'qatar', 'singapore'],
  RJTT: ['ana', 'ana', 'ana', 'jal', 'jal', 'jal', 'airchina', 'ces', 'csn', 'cathay', 'singapore', 'united', 'delta', 'airfrance'],
  WSSS: ['singapore', 'singapore', 'singapore', 'singapore', 'cathay', 'emirates', 'ana', 'jal', 'british', 'lufthansa', 'airfrance', 'csn', 'ces', 'qatar'],
  VRMM: ['emirates', 'emirates', 'qatar', 'singapore', 'ces', 'csn', 'sichuan', 'british', 'airfrance'],
  KSFO: ['united', 'united', 'united', 'united', 'delta', 'american', 'ana', 'jal', 'airchina', 'ces', 'cathay', 'singapore', 'lufthansa', 'british', 'airfrance'],
  KLAX: ['american', 'american', 'delta', 'delta', 'united', 'united', 'ana', 'jal', 'airchina', 'csn', 'ces', 'cathay', 'singapore', 'emirates', 'british', 'airfrance', 'qatar'],
  RJBB: ['ana', 'ana', 'jal', 'jal', 'ces', 'csn', 'airchina', 'cathay', 'chinaairlines', 'singapore', 'emirates', 'airfrance'],
  ZGSZ: ['shenzhen', 'shenzhen', 'shenzhen', 'csn', 'csn', 'hainan', 'airchina', 'ces', 'xiamen', 'sichuan', 'singapore'],
  LFPG: ['airfrance', 'airfrance', 'airfrance', 'airfrance', 'airfrance', 'delta', 'united', 'american', 'lufthansa', 'british', 'emirates', 'qatar', 'airchina', 'ces', 'csn', 'ana', 'singapore'],
  ZPPP: ['ces', 'ces', 'ces', 'sichuan', 'csn', 'csn', 'airchina', 'shenzhen', 'hainan', 'xiamen', 'singapore'],
};

const DEFAULT_CHINA_MIX = ['airchina', 'csn', 'ces', 'hainan', 'sichuan', 'shenzhen', 'xiamen'];
const DEFAULT_INTL_MIX = ['emirates', 'singapore', 'airfrance', 'lufthansa', 'british', 'ana', 'jal', 'united', 'delta', 'american', 'cathay', 'qatar'];

function getAirlineMixForAirport(icao = '') {
  if (HUB_AIRLINE_MIX[icao]) return HUB_AIRLINE_MIX[icao];
  if (icao.startsWith('Z')) return DEFAULT_CHINA_MIX;
  if (icao.startsWith('RJ')) return ['ana', 'ana', 'jal', 'jal', 'ces', 'csn', 'cathay', 'united'];
  if (icao.startsWith('K')) return ['united', 'delta', 'american', 'british', 'airfrance', 'lufthansa', 'ana'];
  if (icao.startsWith('LF') || icao.startsWith('EG') || icao.startsWith('ED')) {
    return ['airfrance', 'lufthansa', 'british', 'delta', 'united', 'emirates', 'qatar'];
  }
  return DEFAULT_INTL_MIX;
}

// ============================================================================
// 2. LIGHTWEIGHT 512x512 AIRLINE TEXTURE ATLAS & NIGHT EMISSIVE GENERATOR
// ============================================================================

const materialCache = new Map(); // airlineId -> { mat, dayEmissive, nightEmissive }

function _drawTailArt(ctx, style, x0, y0, w, h) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, y0, w, h);
  ctx.clip();

  const cx = x0 + w * 0.52;
  const cy = y0 + h * 0.52;

  switch (style) {
    case 'airchina': {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(x0, y0, w, h);
      // Iconic stylized sweeping red Phoenix emblem
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.moveTo(x0 + w * 0.16, y0 + h * 0.80);
      ctx.bezierCurveTo(x0 + w * 0.25, y0 + h * 0.18, x0 + w * 0.78, y0 + h * 0.14, x0 + w * 0.88, y0 + h * 0.34);
      ctx.bezierCurveTo(x0 + w * 0.72, y0 + h * 0.34, x0 + w * 0.48, y0 + h * 0.48, x0 + w * 0.56, y0 + h * 0.78);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.arc(x0 + w * 0.52, y0 + h * 0.46, w * 0.11, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.arc(x0 + w * 0.56, y0 + h * 0.46, w * 0.06, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'csn': {
      const grad = ctx.createLinearGradient(x0, y0, x0, y0 + h);
      grad.addColorStop(0, '#0284c7');
      grad.addColorStop(1, '#1d4ed8');
      ctx.fillStyle = grad;
      ctx.fillRect(x0, y0, w, h);
      // Vivid red Kapok blossom
      ctx.fillStyle = '#e11d48';
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI * 0.5 + (i * Math.PI * 2) / 5;
        ctx.beginPath();
        ctx.ellipse(cx + Math.cos(a) * w * 0.16, cy + Math.sin(a) * h * 0.16, w * 0.13, h * 0.08, a, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(cx, cy, w * 0.05, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'ces': {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(x0, y0, w, h);
      // Iconic stylized red + navy Swallow
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.moveTo(x0 + w * 0.15, y0 + h * 0.56);
      ctx.quadraticCurveTo(cx, y0 + h * 0.14, x0 + w * 0.88, y0 + h * 0.30);
      ctx.quadraticCurveTo(x0 + w * 0.55, y0 + h * 0.44, x0 + w * 0.36, y0 + h * 0.62);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#1e3a8a';
      ctx.beginPath();
      ctx.moveTo(x0 + w * 0.24, y0 + h * 0.78);
      ctx.quadraticCurveTo(x0 + w * 0.54, y0 + h * 0.46, x0 + w * 0.88, y0 + h * 0.56);
      ctx.quadraticCurveTo(x0 + w * 0.62, y0 + h * 0.72, x0 + w * 0.42, y0 + h * 0.84);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'hainan': {
      ctx.fillStyle = '#b91c1c';
      ctx.fillRect(x0, y0, w, h);
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(cx, cy - h * 0.06, w * 0.22, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.arc(cx, cy - h * 0.06, w * 0.12, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(x0, y0 + h * 0.76, w, h * 0.12);
      break;
    }
    case 'sichuan': {
      ctx.fillStyle = '#dc2626';
      ctx.fillRect(x0, y0, w, h);
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 10;
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(x0 + w * 0.10, y0 + h * (0.28 + i * 0.14));
        ctx.quadraticCurveTo(cx, y0 + h * (0.12 + i * 0.14), x0 + w * 0.90, y0 + h * (0.34 + i * 0.14));
        ctx.stroke();
      }
      break;
    }
    case 'shenzhen': {
      ctx.fillStyle = '#c81e1e';
      ctx.fillRect(x0, y0, w, h);
      ctx.strokeStyle = '#fef3c7';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.arc(x0 + w * 0.75, y0 + h * 0.78, w * 0.56, Math.PI * 1.05, Math.PI * 1.55);
      ctx.stroke();
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(x0 + w * 0.75, y0 + h * 0.78, w * 0.42, Math.PI * 1.05, Math.PI * 1.55);
      ctx.stroke();
      break;
    }
    case 'xiamen': {
      const grad = ctx.createLinearGradient(x0, y0, x0, y0 + h);
      grad.addColorStop(0, '#0284c7');
      grad.addColorStop(1, '#0369a1');
      ctx.fillStyle = grad;
      ctx.fillRect(x0, y0, w, h);
      // White soaring egret
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(x0 + w * 0.16, y0 + h * 0.62);
      ctx.quadraticCurveTo(cx, y0 + h * 0.18, x0 + w * 0.88, y0 + h * 0.36);
      ctx.quadraticCurveTo(cx + w * 0.06, y0 + h * 0.50, x0 + w * 0.68, y0 + h * 0.78);
      ctx.quadraticCurveTo(cx - w * 0.05, y0 + h * 0.58, x0 + w * 0.16, y0 + h * 0.62);
      ctx.fill();
      break;
    }
    case 'cathay': {
      ctx.fillStyle = '#006564';
      ctx.fillRect(x0, y0, w, h);
      // Iconic white brushwing
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(x0 + w * 0.16, y0 + h * 0.74);
      ctx.bezierCurveTo(x0 + w * 0.32, y0 + h * 0.24, x0 + w * 0.64, y0 + h * 0.20, x0 + w * 0.88, y0 + h * 0.22);
      ctx.bezierCurveTo(x0 + w * 0.66, y0 + h * 0.38, x0 + w * 0.44, y0 + h * 0.56, x0 + w * 0.34, y0 + h * 0.78);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'emirates': {
      // Fluttering UAE flag: red vertical hoist + green/white/black horizontal bands
      ctx.fillStyle = '#dc2626';
      ctx.fillRect(x0, y0, w, h);
      ctx.fillStyle = '#15803d';
      ctx.fillRect(x0 + w * 0.28, y0, w * 0.72, h * 0.34);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x0 + w * 0.28, y0 + h * 0.34, w * 0.72, h * 0.32);
      ctx.fillStyle = '#111827';
      ctx.fillRect(x0 + w * 0.28, y0 + h * 0.66, w * 0.72, h * 0.34);
      // Subtle golden wave highlight
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(x0 + w * 0.52, y0, w * 0.14, h);
      break;
    }
    case 'qatar': {
      ctx.fillStyle = '#5c0632';
      ctx.fillRect(x0, y0, w, h);
      // Stylized white Arabian Oryx head + sweeping horns
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(x0 + w * 0.48, y0 + h * 0.52);
      ctx.quadraticCurveTo(x0 + w * 0.62, y0 + h * 0.22, x0 + w * 0.84, y0 + h * 0.14);
      ctx.moveTo(x0 + w * 0.42, y0 + h * 0.52);
      ctx.quadraticCurveTo(x0 + w * 0.54, y0 + h * 0.26, x0 + w * 0.74, y0 + h * 0.16);
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.ellipse(x0 + w * 0.42, y0 + h * 0.64, w * 0.18, h * 0.12, -0.35, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'singapore': {
      ctx.fillStyle = '#172554';
      ctx.fillRect(x0, y0, w, h);
      // Golden stylized Kris bird silhouette
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.moveTo(x0 + w * 0.16, y0 + h * 0.74);
      ctx.lineTo(x0 + w * 0.54, y0 + h * 0.18);
      ctx.lineTo(x0 + w * 0.86, y0 + h * 0.36);
      ctx.lineTo(x0 + w * 0.60, y0 + h * 0.52);
      ctx.lineTo(x0 + w * 0.74, y0 + h * 0.80);
      ctx.lineTo(x0 + w * 0.38, y0 + h * 0.66);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'ana': {
      ctx.fillStyle = '#1e3a8a';
      ctx.fillRect(x0, y0, w, h);
      // Sweeping lighter Mohican blue stripe
      ctx.fillStyle = '#0ea5e9';
      ctx.beginPath();
      ctx.moveTo(x0, y0 + h * 0.88);
      ctx.lineTo(x0 + w * 0.56, y0);
      ctx.lineTo(x0 + w * 0.74, y0);
      ctx.lineTo(x0 + w * 0.18, y0 + h);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 54px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('ANA', cx + 10, cy + 18);
      break;
    }
    case 'jal': {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x0, y0, w, h);
      // Iconic crimson Tsurumaru Red Crane circle
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.arc(cx, cy, w * 0.28, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(cx, cy + h * 0.03, w * 0.16, 0.25, Math.PI * 1.1);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 34px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('JAL', cx, cy + 10);
      break;
    }
    case 'chinaairlines': {
      const grad = ctx.createLinearGradient(x0, y0, x0, y0 + h);
      grad.addColorStop(0, '#f8fafc');
      grad.addColorStop(1, '#e0e7ff');
      ctx.fillStyle = grad;
      ctx.fillRect(x0, y0, w, h);
      // Signature magenta-pink Plum Blossom
      ctx.fillStyle = '#db2777';
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI * 0.5 + (i * Math.PI * 2) / 5;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(a) * w * 0.14, cy + Math.sin(a) * h * 0.14, w * 0.10, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#fbcfe8';
      ctx.beginPath();
      ctx.arc(cx, cy, w * 0.06, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'airfrance': {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x0, y0, w, h);
      // Iconic angled navy bars + crimson red bar
      ctx.fillStyle = '#1e3a8a';
      for (let i = 0; i < 3; i++) {
        const ox = x0 + w * (0.22 + i * 0.16);
        ctx.beginPath();
        ctx.moveTo(ox, y0 + h);
        ctx.lineTo(ox + w * 0.22, y0);
        ctx.lineTo(ox + w * 0.32, y0);
        ctx.lineTo(ox + w * 0.10, y0 + h);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = '#dc2626';
      const rx = x0 + w * 0.72;
      ctx.beginPath();
      ctx.moveTo(rx, y0 + h);
      ctx.lineTo(rx + w * 0.22, y0);
      ctx.lineTo(rx + w * 0.34, y0);
      ctx.lineTo(rx + w * 0.12, y0 + h);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'lufthansa': {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(x0, y0, w, h);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(cx, cy, w * 0.24, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(cx - w * 0.16, cy + h * 0.04);
      ctx.lineTo(cx + w * 0.18, cy - h * 0.06);
      ctx.lineTo(cx + w * 0.02, cy + h * 0.10);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'british': {
      // Chatham Dockyard stylized Union Flag ribbons
      ctx.fillStyle = '#1e3a8a';
      ctx.fillRect(x0, y0, w, h);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 28;
      ctx.beginPath();
      ctx.moveTo(x0, y0 + h * 0.85);
      ctx.lineTo(x0 + w, y0 + h * 0.15);
      ctx.moveTo(x0, y0 + h * 0.20);
      ctx.lineTo(x0 + w, y0 + h * 0.80);
      ctx.stroke();
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(x0, y0 + h * 0.85);
      ctx.lineTo(x0 + w, y0 + h * 0.15);
      ctx.moveTo(x0, y0 + h * 0.50);
      ctx.lineTo(x0 + w, y0 + h * 0.50);
      ctx.stroke();
      break;
    }
    case 'united': {
      const grad = ctx.createLinearGradient(x0, y0, x0 + w, y0 + h);
      grad.addColorStop(0, '#1d4ed8');
      grad.addColorStop(1, '#1e3a8a');
      ctx.fillStyle = grad;
      ctx.fillRect(x0, y0, w, h);
      // Iconic wireframe Globe lines
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 4;
      for (let i = 1; i <= 5; i++) {
        ctx.beginPath();
        ctx.arc(x0 + w * 0.32, y0 + h * 0.78, w * 0.13 * i, Math.PI * 1.15, Math.PI * 1.98);
        ctx.stroke();
      }
      break;
    }
    case 'delta': {
      ctx.fillStyle = '#172554';
      ctx.fillRect(x0, y0, w, h);
      // Crimson red Delta Widget triangle
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.moveTo(cx, y0 + h * 0.22);
      ctx.lineTo(x0 + w * 0.84, y0 + h * 0.82);
      ctx.lineTo(x0 + w * 0.18, y0 + h * 0.82);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#991b1b';
      ctx.beginPath();
      ctx.moveTo(cx, y0 + h * 0.22);
      ctx.lineTo(x0 + w * 0.84, y0 + h * 0.82);
      ctx.lineTo(cx, y0 + h * 0.68);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'american': {
      ctx.fillStyle = '#e5e7eb';
      ctx.fillRect(x0, y0, w, h);
      // Diagonal red, white & blue tail stripes
      const stripes = ['#dc2626', '#ffffff', '#1d4ed8', '#dc2626', '#1e3a8a'];
      for (let i = 0; i < stripes.length; i++) {
        ctx.fillStyle = stripes[i];
        ctx.beginPath();
        ctx.moveTo(x0, y0 + h * (0.05 + i * 0.19));
        ctx.lineTo(x0 + w, y0 + h * (0.0 + i * 0.19));
        ctx.lineTo(x0 + w, y0 + h * (0.19 + i * 0.19));
        ctx.lineTo(x0, y0 + h * (0.24 + i * 0.19));
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    default: {
      ctx.fillStyle = '#1d4ed8';
      ctx.fillRect(x0, y0, w, h);
    }
  }
  ctx.restore();
}

function getAirlineMaterial(airlineId) {
  if (materialCache.has(airlineId)) return materialCache.get(airlineId);
  const liv = AIRLINE_LIVERIES[airlineId] || AIRLINE_LIVERIES.airchina;

  const S = 512;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');

  // Matching lightweight night-emissive canvas (warm glowing cabin windows + tiny cockpit ambient)
  const ec = document.createElement('canvas');
  ec.width = S;
  ec.height = S;
  const ectx = ec.getContext('2d');
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, S, S);

  // =========================================================================
  // ZONE 1: FUSELAGE SIDE MAP (Canvas y = 0..256 -> UV v = 0.50..1.00)
  //   y = 0   -> crown (top of fuselage)
  //   y = 128 -> waterline (mid side)
  //   y = 256 -> belly (bottom of fuselage)
  //   x = 0   -> nose tip, x = 512 -> tail tip
  // =========================================================================
  ctx.fillStyle = liv.fuseTop;
  ctx.fillRect(0, 0, S, 162);
  ctx.fillStyle = liv.fuseBelly;
  ctx.fillRect(0, 162, S, 94);

  // Subtle fuselage crown sheen + lower shading for crisp 3D read
  const fuseGrad = ctx.createLinearGradient(0, 0, 0, 256);
  fuseGrad.addColorStop(0.0, 'rgba(255,255,255,0.16)');
  fuseGrad.addColorStop(0.55, 'rgba(0,0,0,0.0)');
  fuseGrad.addColorStop(1.0, 'rgba(0,0,0,0.18)');
  ctx.fillStyle = fuseGrad;
  ctx.fillRect(0, 0, S, 256);

  // Airline cheatlines / belly wave accent
  ctx.fillStyle = liv.cheat1;
  ctx.fillRect(24, 152, 468, 7);
  ctx.fillStyle = liv.cheat2;
  ctx.fillRect(24, 159, 468, 5);

  // Cockpit wraparound windshield (x = 24..54, y = 92..114)
  ctx.fillStyle = '#111827';
  ctx.beginPath();
  ctx.moveTo(22, 108);
  ctx.lineTo(36, 94);
  ctx.lineTo(54, 96);
  ctx.lineTo(52, 112);
  ctx.lineTo(26, 112);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(36, 98, 12, 3);
  ectx.fillStyle = '#fde68a';
  ectx.fillRect(32, 99, 16, 8);

  // Passenger cabin window line (x = 76..420, y = 116..126) + doors
  ctx.fillStyle = '#1f2937';
  ectx.fillStyle = '#ffdf9e';
  for (let wx = 78; wx <= 416; wx += 8) {
    // Leave clean gaps for L1, L2, L3, L4 cabin doors
    if (Math.abs(wx - 70) < 6 || Math.abs(wx - 196) < 6 || Math.abs(wx - 310) < 6 || Math.abs(wx - 422) < 6) {
      continue;
    }
    ctx.fillRect(wx, 117, 4.5, 8);
    ectx.fillRect(wx, 118, 4.5, 6.5);
  }

  // Cabin door frames (L1/L2/L4)
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 1.5;
  for (const dx of [67, 193, 307, 419]) {
    ctx.strokeRect(dx, 108, 7, 26);
  }

  // Crisp Airline Billboard Title above forward cabin windows (x = 84..290, y = 84..108)
  ctx.fillStyle = liv.titleColor;
  ctx.font = 'bold 20px Arial, Helvetica, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(liv.name, 82, 94);
  if (liv.cn) {
    ctx.font = 'bold 14px "Microsoft YaHei", SimHei, sans-serif';
    ctx.fillText(liv.cn, 82, 74);
  }

  // =========================================================================
  // ZONE 2: VERTICAL TAIL FIN (Canvas x = 0..246, y = 266..512 -> UV u=0..0.48, v=0..0.48)
  // =========================================================================
  _drawTailArt(ctx, liv.tailStyle, 0, 266, 246, 246);

  // =========================================================================
  // ZONE 3: WINGS / ENGINES / WINGLETS / DARK GEAR (Canvas x = 266..512, y = 266..512)
  // =========================================================================
  // 3A. Metallic grey wings & horizontal stabilizer (x = 266..390, y = 266..390)
  ctx.fillStyle = '#d3d9e0';
  ctx.fillRect(266, 266, 124, 124);
  ctx.fillStyle = '#b4bdc7';
  ctx.fillRect(266, 336, 124, 24); // Flap / spoiler track coroguard band
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 2;
  for (let gx = 282; gx < 390; gx += 18) {
    ctx.beginPath();
    ctx.moveTo(gx, 266);
    ctx.lineTo(gx, 390);
    ctx.stroke();
  }

  // 3B. Engine cowling (x = 394..512, y = 266..390) with bright chrome intake lip!
  ctx.fillStyle = liv.engine;
  ctx.fillRect(394, 266, 118, 124);
  ctx.fillStyle = '#e2e8f0'; // Metallic intake lip band
  ctx.fillRect(394, 266, 22, 124);
  ctx.fillStyle = '#475569'; // Exhaust core tail
  ctx.fillRect(490, 266, 22, 124);

  // 3C. Winglet signature accent (x = 266..390, y = 394..512)
  ctx.fillStyle = liv.winglet;
  ctx.fillRect(266, 394, 124, 118);
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(266, 394, 124, 24);

  // 3D. Dark mechanical parts: fan faces, tires, gear struts (x = 394..512, y = 394..512)
  ctx.fillStyle = '#1e242b';
  ctx.fillRect(394, 394, 118, 118);
  ctx.fillStyle = '#64748b';
  ctx.fillRect(454, 394, 58, 118); // Landing gear aluminum struts

  const albedoTex = new THREE.CanvasTexture(c);
  albedoTex.colorSpace = THREE.SRGBColorSpace;
  albedoTex.anisotropy = 4;
  albedoTex.needsUpdate = true;

  const emissiveTex = new THREE.CanvasTexture(ec);
  emissiveTex.colorSpace = THREE.SRGBColorSpace;
  emissiveTex.needsUpdate = true;

  const mat = new THREE.MeshStandardMaterial({
    map: albedoTex,
    emissive: new THREE.Color(0xfff1cc),
    emissiveMap: emissiveTex,
    emissiveIntensity: 0.08,
    roughness: 0.34,
    metalness: 0.22,
  });
  mat.userData.sharedCached = true;
  mat.userData.dayEmissive = 0.08;
  mat.userData.nightEmissive = 1.45;
  mat.envMapIntensity = 0.95;

  const entry = { mat, dayEmissive: 0.08, nightEmissive: 1.45, envIntensity: 0.95 };
  materialCache.set(airlineId, entry);
  return entry;
}

// ============================================================================
// 3. LOW-POLY COMMERCIAL AIRLINER MERGED GEOMETRY BUILDER (~500 TRIS / PLANE!)
// ============================================================================

const geometryCache = new Map(); // 'narrow' | 'wide' -> THREE.BufferGeometry

class MiniMeshBuilder {
  constructor() {
    this.pos = [];
    this.uv = [];
    this.idx = [];
  }

  addVert(x, y, z, u, v) {
    const id = this.pos.length / 3;
    this.pos.push(x, y, z);
    this.uv.push(u, v);
    return id;
  }

  addQuad(a, b, c, d) {
    this.idx.push(a, b, c, a, c, d);
  }

  addTri(a, b, c) {
    this.idx.push(a, b, c);
  }

  /** Adds a sleek axis-aligned or swept 3D prism/box mapped to a uniform UV tile. */
  addBox(cx, cy, cz, sx, sy, sz, u0, v0, u1, v1) {
    const hx = sx * 0.5;
    const hy = sy * 0.5;
    const hz = sz * 0.5;
    const faces = [
      // +X
      [[cx + hx, cy - hy, cz + hz], [cx + hx, cy - hy, cz - hz], [cx + hx, cy + hy, cz - hz], [cx + hx, cy + hy, cz + hz]],
      // -X
      [[cx - hx, cy - hy, cz - hz], [cx - hx, cy - hy, cz + hz], [cx - hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz - hz]],
      // +Y
      [[cx - hx, cy + hy, cz + hz], [cx + hx, cy + hy, cz + hz], [cx + hx, cy + hy, cz - hz], [cx - hx, cy + hy, cz - hz]],
      // -Y
      [[cx - hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz + hz], [cx - hx, cy - hy, cz + hz]],
      // +Z
      [[cx - hx, cy - hy, cz + hz], [cx + hx, cy - hy, cz + hz], [cx + hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz + hz]],
      // -Z
      [[cx + hx, cy - hy, cz - hz], [cx - hx, cy - hy, cz - hz], [cx - hx, cy + hy, cz - hz], [cx + hx, cy + hy, cz - hz]],
    ];
    for (const f of faces) {
      const a = this.addVert(f[0][0], f[0][1], f[0][2], u0, v0);
      const b = this.addVert(f[1][0], f[1][1], f[1][2], u1, v0);
      const c = this.addVert(f[2][0], f[2][1], f[2][2], u1, v1);
      const d = this.addVert(f[3][0], f[3][1], f[3][2], u0, v1);
      this.addQuad(a, b, c, d);
    }
  }

  /** Adds a swept tapered wing / horizontal stabilizer / tail fin slab with clean UVs. */
  addAirfoilPanel(rootLE, rootTE, tipLE, tipTE, rootThick, tipThick, u0, v0, u1, v1) {
    const rH = rootThick * 0.5;
    const tH = tipThick * 0.5;
    // Upper surface (4 verts) & lower surface (4 verts)
    const rlu = this.addVert(rootLE[0], rootLE[1] + rH, rootLE[2], u0, v1);
    const rtu = this.addVert(rootTE[0], rootTE[1] + rH * 0.45, rootTE[2], u0, v0);
    const ttu = this.addVert(tipTE[0], tipTE[1] + tH * 0.45, tipTE[2], u1, v0);
    const tlu = this.addVert(tipLE[0], tipLE[1] + tH, tipLE[2], u1, v1);

    const rll = this.addVert(rootLE[0], rootLE[1] - rH * 0.7, rootLE[2], u0, v1);
    const rtl = this.addVert(rootTE[0], rootTE[1] - rH * 0.35, rootTE[2], u0, v0);
    const ttl = this.addVert(tipTE[0], tipTE[1] - tH * 0.35, tipTE[2], u1, v0);
    const tll = this.addVert(tipLE[0], tipLE[1] - tH * 0.7, tipLE[2], u1, v1);

    // Ensure consistent outward normals regardless of port/starboard mirroring
    const vx1 = rootTE[0] - rootLE[0], vy1 = rootTE[1] - rootLE[1], vz1 = rootTE[2] - rootLE[2];
    const vx2 = tipLE[0] - rootLE[0], vy2 = tipLE[1] - rootLE[1], vz2 = tipLE[2] - rootLE[2];
    // Cross(rootTE - rootLE, tipLE - rootLE).y > 0 means CCW from top
    const ny = vz1 * vx2 - vx1 * vz2;
    if (ny >= 0) {
      this.addQuad(rlu, rtu, ttu, tlu);
      this.addQuad(rll, tll, ttl, rtl);
      this.addQuad(rlu, tlu, tll, rll); // Leading edge
      this.addQuad(rtu, rtl, ttl, ttu); // Trailing edge
      this.addQuad(tlu, ttu, ttl, tll); // Tip cap
    } else {
      this.addQuad(rlu, tlu, ttu, rtu);
      this.addQuad(rll, rtl, ttl, tll);
      this.addQuad(rlu, rll, tll, tlu);
      this.addQuad(rtu, ttu, ttl, rtl);
      this.addQuad(tlu, tll, ttl, ttu);
    }
  }

  /** Adds a smooth vertical tail fin with UV-mapped authentic airline tail art! */
  addVerticalTail(rootZ0, rootZ1, tipZ0, tipZ1, yBase, yTop, halfThickBase, halfThickTip) {
    // Port (+u = nose->tail) & Starboard faces both read cleanly upright!
    const u0 = 0.01, u1 = 0.47, v0 = 0.01, v1 = 0.47;
    // Port (-X) face: outward normal -X
    const p0 = this.addVert(-halfThickBase, yBase, rootZ0, u0, v0);
    const p1 = this.addVert(-halfThickBase * 0.45, yBase, rootZ1, u1, v0);
    const p2 = this.addVert(-halfThickTip * 0.45, yTop, tipZ1, u1, v1);
    const p3 = this.addVert(-halfThickTip, yTop, tipZ0, u0, v1);
    this.addQuad(p0, p1, p2, p3);

    // Starboard (+X) face: outward normal +X
    const s0 = this.addVert(halfThickBase, yBase, rootZ0, u0, v0);
    const s1 = this.addVert(halfThickBase * 0.45, yBase, rootZ1, u1, v0);
    const s2 = this.addVert(halfThickTip * 0.45, yTop, tipZ1, u1, v1);
    const s3 = this.addVert(halfThickTip, yTop, tipZ0, u0, v1);
    this.addQuad(s0, s3, s2, s1);

    // Leading edge (-Z), trailing edge (+Z) & top cap (+Y)
    this.addQuad(p0, p3, s3, s0);
    this.addQuad(s1, s2, p2, p1);
    this.addQuad(p3, p2, s2, s3);
  }

  /** Adds a sleek low-poly turbofan engine nacelle aligned along Z (-Z intake, +Z exhaust). */
  addEngineNacelle(cx, cy, cz, radius, length, segs = 10) {
    const z0 = cz - length * 0.5;
    const z1 = cz + length * 0.5;
    const rFront = radius * 0.94;
    const rMid = radius;
    const rBack = radius * 0.78;
    const zMid = cz - length * 0.12;

    // Cowling UV region: u in [0.78, 0.98], v in [0.25, 0.47]
    const rings = [
      { z: z0, r: rFront, u: 0.78 },
      { z: zMid, r: rMid, u: 0.86 },
      { z: z1, r: rBack, u: 0.98 },
    ];
    const rVerts = rings.map((rg) => {
      const arr = [];
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const v = 0.25 + (i / segs) * 0.22;
        arr.push(this.addVert(cx + Math.cos(a) * rg.r, cy + Math.sin(a) * rg.r, rg.z, rg.u, v));
      }
      return arr;
    });
    for (let r = 0; r < rings.length - 1; r++) {
      for (let i = 0; i < segs; i++) {
        this.addQuad(rVerts[r][i], rVerts[r][i + 1], rVerts[r + 1][i + 1], rVerts[r + 1][i]);
      }
    }

    // Dark recessed fan face at intake & dark core nozzle at exhaust (UV dark patch u=0.80, v=0.10)
    const cFront = this.addVert(cx, cy, z0 + 0.35, 0.80, 0.10);
    const cBack = this.addVert(cx, cy, z1 + 0.30, 0.80, 0.10);
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const f0 = this.addVert(cx + Math.cos(a0) * rFront * 0.88, cy + Math.sin(a0) * rFront * 0.88, z0 + 0.15, 0.80, 0.10);
      const f1 = this.addVert(cx + Math.cos(a1) * rFront * 0.88, cy + Math.sin(a1) * rFront * 0.88, z0 + 0.15, 0.80, 0.10);
      this.addTri(cFront, f1, f0);
      const b0 = this.addVert(cx + Math.cos(a0) * rBack * 0.85, cy + Math.sin(a0) * rBack * 0.85, z1, 0.80, 0.10);
      const b1 = this.addVert(cx + Math.cos(a1) * rBack * 0.85, cy + Math.sin(a1) * rBack * 0.85, z1, 0.80, 0.10);
      this.addTri(cBack, b0, b1);
    }
  }

  toGeometry() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setIndex(this.idx);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }
}

function buildLowPolyAirlinerGeometry(sizeClass) {
  if (geometryCache.has(sizeClass)) return geometryCache.get(sizeClass);
  const isWide = sizeClass === 'wide';

  const len = isWide ? 63.5 : 38.5;
  const halfL = len * 0.5;
  const rx = isWide ? 2.88 : 1.98;
  const ry = isWide ? 3.05 : 2.08;
  const yFuse = isWide ? 5.05 : 3.65;
  const halfSpan = isWide ? 30.5 : 17.9;

  const mb = new MiniMeshBuilder();

  // 1. Sleek Lathe-Profiled Fuselage (12 radial segs x 10 stations -> crisp radome nose & upswept tail!)
  // Stations: [uFrac (0=nose .. 1=tail), scaleX, scaleY, yOffset]
  const stations = [
    [0.000, 0.04, 0.04, -0.34],
    [0.025, 0.36, 0.34, -0.26],
    [0.068, 0.72, 0.68, -0.14],
    [0.120, 0.96, 0.95, -0.02],
    [0.175, 1.00, 1.00, 0.00],
    [0.680, 1.00, 1.00, 0.00],
    [0.780, 0.92, 0.92, 0.08],
    [0.880, 0.66, 0.68, 0.24],
    [0.955, 0.34, 0.38, 0.42],
    [1.000, 0.10, 0.12, 0.54],
  ];

  // Build Port (-X) and Starboard (+X) halves separately so UV side text reads cleanly left-to-right on BOTH sides!
  const halfSegs = 6; // 6 vertical strips per side (crown -> belly)
  for (const side of [-1, 1]) {
    const grid = [];
    for (let si = 0; si < stations.length; si++) {
      const [uf, sx, sy, yo] = stations[si];
      const z = -halfL + uf * len;
      const row = [];
      for (let j = 0; j <= halfSegs; j++) {
        // ang = 0 (top crown) .. PI (bottom belly)
        const frac = j / halfSegs;
        const ang = frac * Math.PI;
        const x = side * Math.sin(ang) * rx * sx;
        const y = yFuse + yo * ry + Math.cos(ang) * ry * sy;
        // UV: u = uf (nose->tail), v = 1.0 (crown) down to 0.50 (belly)
        const v = 1.0 - frac * 0.49;
        row.push(mb.addVert(x, y, z, uf, v));
      }
      grid.push(row);
    }
    for (let si = 0; si < stations.length - 1; si++) {
      for (let j = 0; j < halfSegs; j++) {
        const a = grid[si][j];
        const b = grid[si + 1][j];
        const c = grid[si + 1][j + 1];
        const d = grid[si][j + 1];
        if (side > 0) {
          mb.addQuad(a, b, c, d);
        } else {
          mb.addQuad(a, d, c, b);
        }
      }
    }
  }

  // 2. Swept Main Wings + Canted Airline-Painted Winglets (both sides)
  const wingYRoot = yFuse - ry * 0.42;
  const wingYTip = wingYRoot + (isWide ? 2.6 : 1.55);
  const rootLEZ = isWide ? -6.5 : -4.2;
  const rootTEZ = isWide ? 5.8 : 3.2;
  const tipLEZ = isWide ? 11.2 : 4.8;
  const tipTEZ = isWide ? 13.6 : 6.4;
  const wlH = isWide ? 3.2 : 2.3;

  for (const s of [-1, 1]) {
    // Main wing panel (UV metallic grey wing patch: u=0.53..0.75, v=0.25..0.47)
    mb.addAirfoilPanel(
      [s * rx * 0.80, wingYRoot, rootLEZ],
      [s * rx * 0.80, wingYRoot, rootTEZ],
      [s * halfSpan, wingYTip, tipLEZ],
      [s * halfSpan, wingYTip, tipTEZ],
      isWide ? 1.45 : 0.95,
      isWide ? 0.36 : 0.25,
      0.53, 0.25, 0.75, 0.47,
    );
    // Upturned canted winglet (UV airline winglet accent: u=0.53..0.75, v=0.02..0.22)
    mb.addAirfoilPanel(
      [s * halfSpan, wingYTip, tipLEZ],
      [s * halfSpan, wingYTip, tipTEZ],
      [s * (halfSpan + (isWide ? 1.2 : 0.75)), wingYTip + wlH, tipLEZ + 1.4],
      [s * (halfSpan + (isWide ? 1.2 : 0.75)), wingYTip + wlH, tipTEZ + 0.8],
      isWide ? 0.28 : 0.20,
      0.10,
      0.53, 0.02, 0.75, 0.22,
    );
  }

  // 3. Two High-Bypass Underwing Turbofan Engines + Pylons
  const engX = isWide ? 9.8 : 5.85;
  const engY = isWide ? 2.75 : 2.05;
  const engZ = isWide ? -3.4 : -2.6;
  const engR = isWide ? 1.68 : 1.04;
  const engL = isWide ? 5.3 : 3.55;
  for (const s of [-1, 1]) {
    mb.addEngineNacelle(s * engX, engY, engZ, engR, engL, 10);
    // Structural pylon linking engine up to wing underside
    mb.addBox(s * engX, engY + engR * 0.85, engZ + engL * 0.22, isWide ? 0.52 : 0.36, isWide ? 1.65 : 1.15, engL * 0.72, 0.54, 0.28, 0.62, 0.36);
  }

  // 4. Swept Vertical Tail Fin (Airline Tail Art!) & Horizontal Stabilizers
  const tailBaseY = yFuse + ry * 0.58;
  const tailTopY = isWide ? 17.2 : 11.8;
  mb.addVerticalTail(
    halfL - (isWide ? 12.6 : 7.8),
    halfL - (isWide ? 1.8 : 1.1),
    halfL - (isWide ? 4.4 : 2.6),
    halfL - (isWide ? 0.4 : 0.25),
    tailBaseY,
    tailTopY,
    isWide ? 0.62 : 0.42,
    isWide ? 0.22 : 0.16,
  );

  const hSpan = isWide ? 10.4 : 6.35;
  const hYRoot = yFuse + ry * 0.34;
  const hYTip = hYRoot + (isWide ? 0.85 : 0.55);
  for (const s of [-1, 1]) {
    mb.addAirfoilPanel(
      [s * rx * 0.38, hYRoot, halfL - (isWide ? 9.5 : 5.9)],
      [s * rx * 0.38, hYRoot, halfL - (isWide ? 3.2 : 2.0)],
      [s * hSpan, hYTip, halfL - (isWide ? 3.4 : 2.1)],
      [s * hSpan, hYTip, halfL - (isWide ? 1.0 : 0.65)],
      isWide ? 0.55 : 0.36,
      0.16,
      0.53, 0.25, 0.75, 0.47,
    );
  }

  // 5. Tricycle Landing Gear (grounded strictly at y = 0.0!)
  const gearY = yFuse - ry * 0.75;
  const tireH = isWide ? 1.15 : 0.88;
  const noseZ = -halfL * (isWide ? 0.74 : 0.72);
  // Nose strut + twin nose tires
  mb.addBox(0, (gearY + tireH * 0.5) * 0.5, noseZ, 0.32, gearY - tireH * 0.3, 0.32, 0.90, 0.08, 0.96, 0.16);
  mb.addBox(0, tireH * 0.5, noseZ, isWide ? 0.95 : 0.72, tireH, tireH, 0.78, 0.04, 0.86, 0.16);
  // Left & Right Main Gear struts + bogies
  const mainX = isWide ? 5.4 : 3.65;
  const mainZ = isWide ? 2.4 : 1.5;
  for (const s of [-1, 1]) {
    mb.addBox(s * mainX, (gearY + tireH * 0.5) * 0.5, mainZ, 0.42, gearY - tireH * 0.3, 0.42, 0.90, 0.08, 0.96, 0.16);
    mb.addBox(s * mainX, tireH * 0.5, mainZ, isWide ? 1.45 : 1.05, tireH, isWide ? 2.4 : 1.25, 0.78, 0.04, 0.86, 0.16);
  }

  const geo = mb.toGeometry();
  geo.userData.sharedCached = true;
  geometryCache.set(sizeClass, geo);
  return geo;
}

// ============================================================================
// 4. DETERMINISTIC GATE POPULATION & WINGSPAN CLEARANCE MANAGER
// ============================================================================

function _hashStr(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 1;
}

function _mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const AIRCRAFT_DIMS = {
  narrow: { halfLen: 19.25, span: 35.8 },
  wide: { halfLen: 31.75, span: 61.0 },
};

/**
 * Returns the exact calibrated hub gate list for any of our 10 handcrafted Blender hubs
 * (`ZBAA`, `ZBAD`, `OMDB`, `VHHH`, `ZUTF`, `WSSS`, `RJBB`, `ZGSZ`, `LFPG`, `ZPPP`).
 * Each entry: `{ x, z, dx, dz, jbLen, wideOk }` in the hubGroup's local Three.js coordinates.
 */
export function getFlagshipHubGates(icao) {
  const raw = HUB_GATES[icao];
  if (!raw || !raw.length) return [];
  return raw.map(([x, z, dx, dz, jbLen, wideFlag]) => ({
    x,
    z,
    dx,
    dz,
    jbLen,
    wideOk: wideFlag === 1,
  }));
}

/**
 * Builds GPU-instanced low-poly parked NPC aircraft with diverse airline liveries docked
 * nose-in at the supplied jetbridge gate descriptors inside `parentGroup`.
 *
 * @param {THREE.Object3D} parentGroup - Local airport group (y = 0 at apron base; planes placed at `apronY`)
 * @param {Array<{x:number, z:number, dx:number, dz:number, jbLen?:number, wideOk?:boolean}>} gates
 * @param {object} opts
 * @param {string} opts.icao - Airport ICAO code (drives authentic regional airline mix & deterministic seed)
 * @param {number} [opts.apronY=0.22] - Concrete apron elevation in `parentGroup` local Y
 * @param {number} [opts.occupancy=0.64] - Target fraction of gates occupied (realistic mix of busy & open gates)
 * @param {number} [opts.maxAircraft=58] - Soft cap per airport to guarantee low hardware overhead
 * @param {number} [opts.wideRatio=0.32] - Probability of widebody at wide-capable or well-spaced gates
 * @param {Array}  [opts.emissiveHookList] - Optional AirportBuilder `_terminalEmissiveMats` array for night cabin glow!
 * @returns {number} Number of parked aircraft placed
 */
export function buildParkedAircraftAtGates(
  parentGroup,
  gates,
  {
    icao = 'ZPPP',
    apronY = 0.22,
    occupancy = 0.64,
    maxAircraft = 58,
    wideRatio = 0.34,
    nightWindowMats = null,
    reflectiveMats = null,
  } = {},
) {
  if (!parentGroup || !gates || gates.length === 0) return 0;

  const rng = _mulberry32(_hashStr(`${icao}_PARKED_FLEET_V1`));
  const airlineMix = getAirlineMixForAirport(icao);

  // Shuffle gate indices deterministically so occupancy distributes naturally across all piers
  const order = gates.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = order[i];
    order[i] = order[j];
    order[j] = tmp;
  }

  // Track placed aircraft centers & wingspans to guarantee ZERO wingtip collisions!
  const placed = []; // { cx, cz, span, halfLen, rotY, sizeClass, airlineId }

  // Estimate nearest-neighbor gate spacing so tight narrowbody piers never spawn oversized widebodies
  const gateSpacing = gates.map((g, idx) => {
    let best = 999;
    for (let j = 0; j < gates.length; j++) {
      if (j === idx) continue;
      const o = gates[j];
      // Only consider same-facing adjacent gates on the same pier side
      if (g.dx * o.dx + g.dz * o.dz < 0.65) continue;
      const d = Math.hypot(g.x - o.x, g.z - o.z);
      if (d < best) best = d;
    }
    return best;
  });

  const targetCount = Math.min(maxAircraft, Math.max(1, Math.round(gates.length * occupancy)));

  for (const gi of order) {
    if (placed.length >= targetCount) break;
    const g = gates[gi];
    const lenDir = Math.hypot(g.dx, g.dz) || 1;
    const dx = g.dx / lenDir;
    const dz = g.dz / lenDir;
    const jbLen = g.jbLen ?? 30.0;

    // Decide widebody vs narrowbody based on gate capability, spacing, and hub wideRatio
    const canTryWide = (g.wideOk || gateSpacing[gi] >= 56) && rng() < (g.wideOk ? Math.max(0.55, wideRatio) : wideRatio);
    const tryOrder = canTryWide ? ['wide', 'narrow'] : ['narrow'];

    for (const sizeClass of tryOrder) {
      const dims = AIRCRAFT_DIMS[sizeClass];
      // Nose tip sits cleanly at the jetbridge cab tip (jbLen - 2.0m from concourse wall),
      // with a small starboard shift (+2.6m) so the jetbridge cab docks directly onto the Port L1 door!
      const noseDist = Math.max(14.0, jbLen - 1.5);
      const centerDist = noseDist + dims.halfLen;
      // Right vector when aircraft faces nose-in (-dx, -dz) is (+dz, -dx)
      const portDoorShift = sizeClass === 'wide' ? 2.8 : 2.1;
      const cx = g.x + dx * centerDist + dz * portDoorShift;
      const cz = g.z + dz * centerDist - dx * portDoorShift;

      // Verify zero wingtip/fuselage overlap with all already-placed aircraft
      let clear = true;
      for (const p of placed) {
        const minSep = 0.5 * (dims.span + p.span) + 7.5;
        const ddx = cx - p.cx;
        const ddz = cz - p.cz;
        if (ddx * ddx + ddz * ddz < minSep * minSep) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;

      // Rotate local -Z (nose) to face (-dx, -dz) -> rotY = atan2(dx, dz)
      const rotY = Math.atan2(dx, dz);
      const airlineId = airlineMix[Math.floor(rng() * airlineMix.length)];
      placed.push({ cx, cz, span: dims.span, halfLen: dims.halfLen, rotY, sizeClass, airlineId });
      break;
    }
  }

  if (placed.length === 0) return 0;

  // Group placed aircraft by `${sizeClass}|${airlineId}` -> 1 InstancedMesh per group!
  const buckets = new Map();
  for (const p of placed) {
    const key = `${p.sizeClass}|${p.airlineId}`;
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(p);
  }

  const fleetGroup = new THREE.Group();
  fleetGroup.name = `ParkedAircraftFleet_${icao}`;
  const dummy = new THREE.Object3D();
  const hookedMats = new Set();

  for (const [key, list] of buckets.entries()) {
    const [sizeClass, airlineId] = key.split('|');
    const geo = buildLowPolyAirlinerGeometry(sizeClass);
    const matEntry = getAirlineMaterial(airlineId);

    const inst = new THREE.InstancedMesh(geo, matEntry.mat, list.length);
    inst.name = `Parked_${sizeClass}_${airlineId}`;
    inst.castShadow = true;
    inst.receiveShadow = true;
    inst.frustumCulled = false; // Spread across multi-kilometer airport terminals

    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      dummy.position.set(p.cx, apronY, p.cz);
      dummy.rotation.set(0, p.rotY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    fleetGroup.add(inst);

    if (nightWindowMats && !hookedMats.has(matEntry.mat)) {
      hookedMats.add(matEntry.mat);
      if (!nightWindowMats.includes(matEntry.mat)) nightWindowMats.push(matEntry.mat);
      if (reflectiveMats && !reflectiveMats.includes(matEntry.mat)) reflectiveMats.push(matEntry.mat);
    }
  }

  parentGroup.add(fleetGroup);
  return placed.length;
}
