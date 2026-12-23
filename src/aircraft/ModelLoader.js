import * as THREE from 'three/webgpu';
import {
  uniform,
  attribute,
  vec3,
  max,
  dot,
  mix,
  smoothstep,
  diffuseColor,
} from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DEG2RAD, clamp } from '../world/geo.js';
import { buildDetailedLandingGear, updateDetailedLandingGear } from './LandingGearBuilder.js';
import { applyAirlineLivery } from './LiveryPainter.js';
import { smoothAircraftNormals, attachA350PrecisionDetails, updateA350PrecisionDetails } from './A350DetailBuilder.js';

/**
 * Custom PhysicalLightingModel that injects a gentle, irradiance-aware vertical-stabilizer
 * floodlight / sky-bounce lift on vertices carrying `aFinMask` before clearcoat attenuation.
 * Safely guarded by `builder.hasGeometryAttribute('aFinMask')` for strict WGSL validation.
 */
class TailLitPhysicalLightingModel extends THREE.PhysicalLightingModel {
  constructor(
    tailLightUniforms,
    clearcoat = false,
    sheen = false,
    iridescence = false,
    anisotropy = false,
    transmission = false,
    dispersion = false,
  ) {
    super(clearcoat, sheen, iridescence, anisotropy, transmission, dispersion);
    this.tailLightUniforms = tailLightUniforms;
  }

  finish(context, stack, builder) {
    if (this.tailLightUniforms && builder?.hasGeometryAttribute?.('aFinMask')) {
      const finMask = attribute('aFinMask', 'float');
      const tailCurDiff = context.reflectedLight.directDiffuse.add(context.reflectedLight.indirectDiffuse);
      const lumaW = vec3(0.2126, 0.7152, 0.0722);
      const tailAlbedoLum = max(dot(diffuseColor.rgb, lumaW), 0.04);
      const tailApproxIrrad = dot(tailCurDiff, lumaW).div(tailAlbedoLum);
      const tailLiftWeight = mix(1.0, 0.35, smoothstep(0.20, 0.85, tailApproxIrrad));
      const lift = diffuseColor.rgb
        .mul(this.tailLightUniforms.uTailLightColor)
        .mul(finMask.mul(this.tailLightUniforms.uTailLightStrength).mul(tailLiftWeight));
      context.outgoingLight.addAssign(lift);
    }
    super.finish(context, stack, builder);
  }
}

class TailLitPhysicalNodeMaterial extends THREE.MeshPhysicalNodeMaterial {
  constructor(parameters, tailLightUniforms = null) {
    super(parameters);
    this._tailLightUniforms = tailLightUniforms;
  }

  setupLightingModel() {
    return new TailLitPhysicalLightingModel(
      this._tailLightUniforms,
      this.useClearcoat,
      this.useSheen,
      this.useIridescence,
      this.useAnisotropy,
      this.useTransmission,
      this.useDispersion,
    );
  }

  copy(source) {
    super.copy(source);
    this._tailLightUniforms = source._tailLightUniforms || null;
    return this;
  }
}

class TailLitStandardNodeMaterial extends THREE.MeshStandardNodeMaterial {
  constructor(parameters, tailLightUniforms = null) {
    super(parameters);
    this._tailLightUniforms = tailLightUniforms;
  }

  setupLightingModel() {
    return new TailLitPhysicalLightingModel(this._tailLightUniforms);
  }

  copy(source) {
    super.copy(source);
    this._tailLightUniforms = source._tailLightUniforms || null;
    return this;
  }
}

/**
 * Generates a soft procedural radial optical flare sprite texture (bright hot core
 * + smooth colored halo + subtle horizontal aviation glint).
 */
function createLightFlareTexture(coreColor = '#ffffff', glowColor = '#ff3344', streak = true) {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const c = size / 2;

  const grad = ctx.createRadialGradient(c, c, 0, c, c, c);
  grad.addColorStop(0.0, coreColor);
  grad.addColorStop(0.14, coreColor);
  grad.addColorStop(0.32, glowColor);
  grad.addColorStop(0.68, 'rgba(0,0,0,0)');
  grad.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  if (streak) {
    ctx.save();
    ctx.translate(c, c);
    ctx.scale(1.0, 0.14);
    const sGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, c * 0.95);
    sGrad.addColorStop(0.0, coreColor);
    sGrad.addColorStop(0.35, glowColor);
    sGrad.addColorStop(1.0, 'rgba(0,0,0,0)');
    ctx.fillStyle = sGrad;
    ctx.beginPath();
    ctx.arc(0, 0, c * 0.95, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates a soft fading volumetric beam texture for night/dusk landing lights.
 */
function createBeamGradientTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0.0, 'rgba(255, 248, 224, 0.42)');
  grad.addColorStop(0.35, 'rgba(255, 244, 210, 0.14)');
  grad.addColorStop(1.0, 'rgba(255, 244, 210, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates a soft procedural Contact AO ground shadow texture tailored to an aircraft silhouette
 * (fuselage belly core, swept wings, tailplane, twin engine pockets & crisp landing-gear tire pools).
 */
function createContactShadowTexture(isAirliner = true) {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const drawSoftEllipse = (cx, cy, rx, ry, alpha, rotRad = 0) => {
    ctx.save();
    ctx.translate(cx, cy);
    if (rotRad) ctx.rotate(rotRad);
    ctx.scale(rx, ry);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0.0, `rgba(7, 11, 18, ${alpha})`);
    g.addColorStop(0.42, `rgba(7, 11, 18, ${alpha * 0.62})`);
    g.addColorStop(0.78, `rgba(7, 11, 18, ${alpha * 0.16})`);
    g.addColorStop(1.0, 'rgba(7, 11, 18, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  const mid = size * 0.5;
  if (isAirliner) {
    // Broad soft ambient-occlusion under-belly & wing-root pool
    drawSoftEllipse(mid, mid + 6, size * 0.24, size * 0.34, 0.30);
    // Fuselage core shadow along centerline (-Z = top of canvas, +Z = bottom of canvas)
    drawSoftEllipse(mid, mid - 2, size * 0.072, size * 0.41, 0.56);
    // Swept left & right main wings
    drawSoftEllipse(mid - size * 0.21, mid + size * 0.03, size * 0.25, size * 0.078, 0.38, -0.36);
    drawSoftEllipse(mid + size * 0.21, mid + size * 0.03, size * 0.25, size * 0.078, 0.38, 0.36);
    // Horizontal stabilizer shadow
    drawSoftEllipse(mid, mid + size * 0.35, size * 0.17, size * 0.052, 0.28);
    // Under-wing engine nacelle pockets
    drawSoftEllipse(mid - size * 0.155, mid - size * 0.05, size * 0.055, size * 0.088, 0.44);
    drawSoftEllipse(mid + size * 0.155, mid - size * 0.05, size * 0.055, size * 0.088, 0.44);
    // Crisp dark contact pools right under nose gear & twin main landing gear bogies
    drawSoftEllipse(mid, mid - size * 0.31, size * 0.036, size * 0.046, 0.65);
    drawSoftEllipse(mid - size * 0.088, mid + size * 0.045, size * 0.048, size * 0.068, 0.72);
    drawSoftEllipse(mid + size * 0.088, mid + size * 0.045, size * 0.048, size * 0.068, 0.72);
  } else {
    drawSoftEllipse(mid, mid, size * 0.34, size * 0.34, 0.45);
    drawSoftEllipse(mid, mid, size * 0.16, size * 0.24, 0.58);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Reusable scratch math objects for zero-GC ground Contact AO projection
const _csFwd = new THREE.Vector3();
const _csUp = new THREE.Vector3(0, 1, 0);
const _csYawQuat = new THREE.Quaternion();
const _csInvParentQuat = new THREE.Quaternion();

/**
 * Helper to sample exact sRGB colors from a Three.js Texture's image at given UV coordinates.
 */
class TextureColorSampler {
  constructor() {
    this.cache = new Map();
  }

  _getCanvasData(tex) {
    if (!tex || !tex.image) return null;
    if (this.cache.has(tex)) return this.cache.get(tex);
    const img = tex.image;
    const w = img.width || img.naturalWidth;
    const h = img.height || img.naturalHeight;
    if (!w || !h) return null;
    try {
      const c = document.createElement('canvas');
      c.width = Math.min(w, 1024);
      c.height = Math.min(h, 1024);
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const data = ctx.getImageData(0, 0, c.width, c.height);
      this.cache.set(tex, data);
      return data;
    } catch (_) {
      return null;
    }
  }

  sampleColor(material, uvs) {
    const out = new THREE.Color(0xd8dfe8);
    if (!material) return out;
    if (material.color) out.copy(material.color);

    const tex = material.map;
    const imgData = this._getCanvasData(tex);
    if (!imgData || !uvs || uvs.length === 0) return out;

    const { width, height, data } = imgData;
    const flipY = tex.flipY !== false; // glTF textures usually have flipY = false
    let rSum = 0, gSum = 0, bSum = 0, cnt = 0;

    for (const [uRaw, vRaw] of uvs) {
      const u = ((uRaw % 1) + 1) % 1;
      const v = ((vRaw % 1) + 1) % 1;
      const px = clamp(Math.floor(u * (width - 1)), 0, width - 1);
      const py = clamp(Math.floor((flipY ? 1 - v : v) * (height - 1)), 0, height - 1);
      const idx = (py * width + px) * 4;
      rSum += data[idx];
      gSum += data[idx + 1];
      bSum += data[idx + 2];
      cnt++;
    }

    if (cnt > 0) {
      const sampled = new THREE.Color();
      sampled.setRGB(rSum / cnt / 255, gSum / cnt / 255, bSum / cnt / 255, THREE.SRGBColorSpace);
      if (material.color) sampled.multiply(material.color);
      return sampled;
    }
    return out;
  }
}

/**
 * Extracts world-space triangles along with their UVs and source material from a normalized Object3D.
 */
function extractTriangles(root) {
  root.updateMatrixWorld(true);
  const tris = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  let primaryMaterial = null;

  root.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
    const pos = obj.geometry.attributes.position;
    const uvAttr = obj.geometry.attributes.uv;
    const idx = obj.geometry.index;
    const matWorld = obj.matrixWorld;
    const meshMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (!primaryMaterial && meshMat) primaryMaterial = meshMat;

    const readUV = (vi) => (uvAttr ? [uvAttr.getX(vi), uvAttr.getY(vi)] : [0.5, 0.5]);

    if (idx) {
      for (let i = 0; i < idx.count; i += 3) {
        const i0 = idx.getX(i), i1 = idx.getX(i + 1), i2 = idx.getX(i + 2);
        a.fromBufferAttribute(pos, i0).applyMatrix4(matWorld);
        b.fromBufferAttribute(pos, i1).applyMatrix4(matWorld);
        c.fromBufferAttribute(pos, i2).applyMatrix4(matWorld);
        tris.push({
          pts: [[a.x, a.y, a.z], [b.x, b.y, b.z], [c.x, c.y, c.z]],
          uvs: [readUV(i0), readUV(i1), readUV(i2)],
          mat: meshMat,
        });
      }
    } else {
      for (let i = 0; i < pos.count; i += 3) {
        a.fromBufferAttribute(pos, i).applyMatrix4(matWorld);
        b.fromBufferAttribute(pos, i + 1).applyMatrix4(matWorld);
        c.fromBufferAttribute(pos, i + 2).applyMatrix4(matWorld);
        tris.push({
          pts: [[a.x, a.y, a.z], [b.x, b.y, b.z], [c.x, c.y, c.z]],
          uvs: [readUV(i), readUV(i + 1), readUV(i + 2)],
          mat: meshMat,
        });
      }
    }
  });
  return { tris, primaryMaterial };
}

/**
 * Intersects all mesh triangles with vertical plane x = x0 within [zMin, zMax].
 * Also collects interpolated UVs so we can match the exact surface skin color.
 */
function slicePlaneX(tris, x0, zMin = -1e9, zMax = 1e9, yMin = -1e9) {
  const hits = [];
  for (let i = 0; i < tris.length; i++) {
    const tri = tris[i];
    const pts = tri.pts;
    const uvs = tri.uvs;
    for (let e = 0; e < 3; e++) {
      const n = (e + 1) % 3;
      const p = pts[e];
      const q = pts[n];
      if ((p[0] <= x0 && q[0] >= x0) || (q[0] <= x0 && p[0] >= x0)) {
        const dx = q[0] - p[0];
        if (Math.abs(dx) < 1e-6) continue;
        const t = (x0 - p[0]) / dx;
        if (t < 0 || t > 1) continue;
        const y = p[1] + (q[1] - p[1]) * t;
        const z = p[2] + (q[2] - p[2]) * t;
        if (z >= zMin && z <= zMax && y >= yMin) {
          const u = uvs[e][0] + (uvs[n][0] - uvs[e][0]) * t;
          const v = uvs[e][1] + (uvs[n][1] - uvs[e][1]) * t;
          hits.push({ x: x0, y, z, uv: [u, v], mat: tri.mat });
        }
      }
    }
  }
  if (!hits.length) return null;

  let minZ = 1e9, maxZ = -1e9, maxY = -1e9, minY = 1e9;
  for (const h of hits) {
    if (h.z < minZ) minZ = h.z;
    if (h.z > maxZ) maxZ = h.z;
    if (h.y > maxY) maxY = h.y;
    if (h.y < minY) minY = h.y;
  }
  let teY = 0, teCnt = 0;
  let leY = 0, leCnt = 0;
  const chord = Math.max(0.5, maxZ - minZ);
  const tol = Math.min(0.6, chord * 0.12);

  let spTopY = -1e9;
  const zSpMin = minZ + chord * 0.48;
  const zSpMax = minZ + chord * 0.76;
  const sampleUvs = [];
  let sampleMat = hits[0].mat;

  for (const h of hits) {
    if (h.z >= maxZ - tol) {
      teY += h.y;
      teCnt++;
    }
    if (h.z <= minZ + tol) {
      leY += h.y;
      leCnt++;
    }
    if (h.z >= zSpMin && h.z <= zSpMax && h.y > spTopY) {
      spTopY = h.y;
    }
    // Collect UVs from clean upper/mid-aft wing skin (avoiding thin dark painted TE outline) for exact color match
    if (h.z >= minZ + chord * 0.35 && h.z <= maxZ - chord * 0.06 && h.y >= (minY + maxY) * 0.45) {
      sampleUvs.push(h.uv);
      sampleMat = h.mat;
    }
  }

  return {
    x: x0,
    zLE: minZ,
    zTE: maxZ,
    chord,
    yLE: leCnt ? leY / leCnt : (maxY + minY) * 0.5,
    yTE: teCnt ? teY / teCnt : (maxY + minY) * 0.5,
    yTop: maxY,
    yBot: minY,
    ySpoilerTop: spTopY > -1e8 ? spTopY : maxY,
    sampleUvs,
    sampleMat,
  };
}

/**
 * Intersects mesh triangles with horizontal plane y = y0 near centerline (|x| <= xLim, z >= zMin)
 * to extract exact vertical stabilizer (fin/rudder) trailing edge geometry & skin UVs.
 */
function sliceFinAtY(tris, y0, xLim, zMin) {
  let maxZ = -1e9;
  let minZ = 1e9;
  let found = false;
  const hits = [];

  for (let i = 0; i < tris.length; i++) {
    const tri = tris[i];
    const pts = tri.pts;
    const uvs = tri.uvs;
    for (let e = 0; e < 3; e++) {
      const n = (e + 1) % 3;
      const p = pts[e];
      const q = pts[n];
      if ((p[1] <= y0 && q[1] >= y0) || (q[1] <= y0 && p[1] >= y0)) {
        const dy = q[1] - p[1];
        if (Math.abs(dy) < 1e-6) continue;
        const t = (y0 - p[1]) / dy;
        if (t < 0 || t > 1) continue;
        const x = p[0] + (q[0] - p[0]) * t;
        const z = p[2] + (q[2] - p[2]) * t;
        if (Math.abs(x) <= xLim && z >= zMin) {
          if (z > maxZ) maxZ = z;
          if (z < minZ) minZ = z;
          found = true;
          const u = uvs[e][0] + (uvs[n][0] - uvs[e][0]) * t;
          const v = uvs[e][1] + (uvs[n][1] - uvs[e][1]) * t;
          hits.push({ z, uv: [u, v], mat: tri.mat });
        }
      }
    }
  }
  if (!found) return null;
  const chord = Math.max(0.4, maxZ - minZ);
  const sampleUvs = hits.filter((h) => h.z >= maxZ - chord * 0.45).map((h) => h.uv);
  return {
    y: y0,
    zLE: minZ,
    zTE: maxZ,
    chord,
    sampleUvs,
    sampleMat: hits[0]?.mat || null,
  };
}

/**
 * Computes exact surface anchor points, control-surface hinge coordinates,
 * and exact GLB skin materials (sampled from baseColorTexture UVs + roughness/metalness).
 */
function analyzeAirframeGeometry(wrapper, size, isAirliner, colorSampler, fairingData = null, tailLightUniforms = null) {
  const { tris, primaryMaterial } = extractTriangles(wrapper);
  const halfSpan = size.x * 0.5;
  const halfLen = size.z * 0.5;

  const midFuselage = slicePlaneX(tris, 0, -halfLen * 0.28, halfLen * 0.25);
  const dorsalY = midFuselage ? midFuselage.yTop : size.y * 0.55;
  const ventralY = midFuselage ? midFuselage.yBot : size.y * 0.14;

  // Tail cone rear tip
  let tailConeZ = halfLen * 0.96;
  let tailConeY = dorsalY * 0.72;
  let bestZ = -1e9;
  for (const tri of tris) {
    for (const p of tri.pts) {
      if (Math.abs(p[0]) < size.x * 0.03 && p[1] < dorsalY * 1.15 && p[1] > ventralY && p[2] > bestZ) {
        bestZ = p[2];
        tailConeY = p[1];
      }
    }
  }
  if (bestZ > 0) tailConeZ = bestZ;

  // Exact wingtip points
  const rTipSlice = slicePlaneX(tris, halfSpan * 0.985, -halfLen, halfLen * 0.75);
  const lTipSlice = slicePlaneX(tris, -halfSpan * 0.985, -halfLen, halfLen * 0.75);

  const rightTipPos = rTipSlice
    ? new THREE.Vector3(halfSpan * 0.992, rTipSlice.yLE, rTipSlice.zLE + rTipSlice.chord * 0.18)
    : new THREE.Vector3(halfSpan * 0.98, size.y * 0.38, 0);
  const leftTipPos = lTipSlice
    ? new THREE.Vector3(-halfSpan * 0.992, lTipSlice.yLE, lTipSlice.zLE + lTipSlice.chord * 0.18)
    : new THREE.Vector3(-halfSpan * 0.98, size.y * 0.38, 0);

  const rightStrobePos = rTipSlice
    ? new THREE.Vector3(halfSpan * 0.994, rTipSlice.yTE, rTipSlice.zTE - rTipSlice.chord * 0.12)
    : rightTipPos.clone().add(new THREE.Vector3(0, 0, 0.5));
  const leftStrobePos = lTipSlice
    ? new THREE.Vector3(-halfSpan * 0.994, lTipSlice.yTE, lTipSlice.zTE - lTipSlice.chord * 0.12)
    : leftTipPos.clone().add(new THREE.Vector3(0, 0, 0.5));

  // Wing-root landing lights
  const rootR = slicePlaneX(tris, halfSpan * 0.14, -halfLen, halfLen * 0.35);
  const rootL = slicePlaneX(tris, -halfSpan * 0.14, -halfLen, halfLen * 0.35);
  const landingLightR = rootR
    ? new THREE.Vector3(halfSpan * 0.14, rootR.yLE, rootR.zLE - 0.08)
    : new THREE.Vector3(halfSpan * 0.12, size.y * 0.22, -halfLen * 0.2);
  const landingLightL = rootL
    ? new THREE.Vector3(-halfSpan * 0.14, rootL.yLE, rootL.zLE - 0.08)
    : new THREE.Vector3(-halfSpan * 0.12, size.y * 0.22, -halfLen * 0.2);

  const lights = {
    leftNav: leftTipPos,
    rightNav: rightTipPos,
    leftStrobe: leftStrobePos,
    rightStrobe: rightStrobePos,
    tailWhite: new THREE.Vector3(0, tailConeY, tailConeZ + 0.05),
    beaconTop: new THREE.Vector3(0, dorsalY + 0.06, -halfLen * 0.08),
    beaconBot: new THREE.Vector3(0, Math.max(0.25, ventralY - 0.04), halfLen * 0.04),
    landingL: landingLightL,
    landingR: landingLightR,
  };

  if (!isAirliner) {
    return { lights, dorsalY, surfaces: null };
  }

  const wingZLim = halfLen * 0.58;
  // Dynamically cover outermost real flap-track fairing (e.g. B787 @ 65.2%, A320 @ 72.1%) so flaps match real span
  // and no fairing ever intersects an aileron!
  const maxFairingFrac = fairingData?.maxFairingFrac || 0;
  const flapOutFrac = clamp(Math.max(0.55, maxFairingFrac > 0.52 ? maxFairingFrac + 0.025 : 0.55), 0.55, 0.75);
  const ailInFrac = clamp(Math.max(0.60, flapOutFrac + 0.025), 0.60, 0.78);
  const ailOutFrac = clamp(Math.max(0.89, ailInFrac + 0.16), 0.89, 0.935);

  const flapRoot = slicePlaneX(tris, halfSpan * 0.118, -halfLen, wingZLim);
  const flapIn = slicePlaneX(tris, halfSpan * 0.17, -halfLen, wingZLim) || flapRoot;
  const flapOut = slicePlaneX(tris, halfSpan * flapOutFrac, -halfLen, wingZLim);
  const ailIn = slicePlaneX(tris, halfSpan * ailInFrac, -halfLen, wingZLim);
  const ailOut = slicePlaneX(tris, halfSpan * ailOutFrac, -halfLen, wingZLim);

  // Automatically detect wing trailing-edge yehudi kink (e.g. B737 @ 28%, B787 @ 38%, A320 @ 33%, A350 @ 31%)
  // so flaps split into seamless Inboard (straight/root) + Outboard (swept) segments hugging the exact wing contour!
  let flapSegments = [];
  if (flapRoot && flapOut) {
    const xStart = flapRoot.x;
    const xEnd = flapOut.x;
    const spanW = Math.max(0.5, xEnd - xStart);
    const makeCleanSliceAt = (frac) => {
      const xPos = halfSpan * frac;
      const t = clamp((xPos - xStart) / spanW, 0, 1);
      const expectedY = THREE.MathUtils.lerp(flapRoot.yTE, flapOut.yTE, t);
      const cleanZLe = THREE.MathUtils.lerp(flapRoot.zLE, flapOut.zLE, t);
      // Exclude under-wing engine nacelle/pylon below the wing plane
      const s = slicePlaneX(tris, xPos, cleanZLe - 0.6, wingZLim, expectedY - 0.35);
      if (!s) return null;
      return {
        ...s,
        zLE: cleanZLe,
        chord: Math.max(1.2, s.zTE - cleanZLe),
      };
    };

    let bestKinkFrac = 0.34;
    let bestKinkSlice = null;
    let bestInwardDev = -1e9;
    for (const frac of [0.26, 0.28, 0.30, 0.32, 0.34, 0.36, 0.38, 0.40]) {
      const s = makeCleanSliceAt(frac);
      if (!s) continue;
      const t = clamp((s.x - xStart) / spanW, 0, 1);
      const linZTe = THREE.MathUtils.lerp(flapRoot.zTE, flapOut.zTE, t);
      // Guard against any aft-extending pod/fairing glitch by ignoring slices protruding far behind the line
      if (s.zTE > linZTe + 0.55) continue;
      const inwardDev = linZTe - s.zTE;
      if (inwardDev > bestInwardDev) {
        bestInwardDev = inwardDev;
        bestKinkFrac = frac;
        bestKinkSlice = s;
      }
    }

    if (bestKinkSlice && bestInwardDev > 0.14) {
      // Distinct trailing-edge kink: split cleanly at the exact kink
      const gapFrac = 0.004;
      const inEnd = makeCleanSliceAt(bestKinkFrac - gapFrac) || bestKinkSlice;
      const outStart = makeCleanSliceAt(bestKinkFrac + gapFrac) || bestKinkSlice;
      flapSegments = [
        { inSlice: flapRoot, outSlice: inEnd },
        { inSlice: outStart, outSlice: flapOut },
      ];
    } else {
      // Smooth continuous trailing edge (e.g. A380): split naturally into inner + outer flap panels
      const midIn = makeCleanSliceAt(0.335);
      const midOut = makeCleanSliceAt(0.345);
      if (midIn && midOut) {
        flapSegments = [
          { inSlice: flapRoot, outSlice: midIn },
          { inSlice: midOut, outSlice: flapOut },
        ];
      } else {
        flapSegments = [{ inSlice: flapRoot, outSlice: flapOut }];
      }
    }

    // Open authentic engine-pylon thrust gates around any under-wing engine pylon extending into the flap zone
    // (fixes B787 @ 32.9%, A350 @ 31.5%, B737 @ 28.1% so pylons stay 100% intact with zero floating tip or poke-through!)
    for (const py of fairingData?.rightPylons || []) {
      const gateMinX = py.minX - 0.04;
      const gateMaxX = py.maxX + 0.04;
      const nextSegments = [];
      for (const seg of flapSegments) {
        const s0 = seg.inSlice;
        const s1 = seg.outSlice;
        if (!s0 || !s1) continue;
        // Skip if pylon does not overlap this segment span
        if (gateMaxX <= s0.x + 0.05 || gateMinX >= s1.x - 0.05) {
          nextSegments.push(seg);
          continue;
        }
        // Check whether this pylon actually reaches aft into the flap chord
        const tMid = clamp((py.cx - s0.x) / Math.max(0.1, s1.x - s0.x), 0, 1);
        const zTEAtPy = THREE.MathUtils.lerp(s0.zTE, s1.zTE, tMid);
        const chordAtPy = THREE.MathUtils.lerp(s0.chord, s1.chord, tMid);
        const zHingeAtPy = zTEAtPy - clamp(chordAtPy * 0.24, 0.45, 2.65);
        if (py.maxZ < zHingeAtPy - 0.10) {
          nextSegments.push(seg);
          continue;
        }
        // Split / trim segment cleanly outside [gateMinX, gateMaxX]
        if (gateMinX - s0.x >= 0.55) {
          const leftEnd = makeCleanSliceAt(gateMinX / halfSpan);
          if (leftEnd) nextSegments.push({ inSlice: s0, outSlice: leftEnd });
        }
        if (s1.x - gateMaxX >= 0.55) {
          const rightStart = makeCleanSliceAt(gateMaxX / halfSpan);
          if (rightStart) nextSegments.push({ inSlice: rightStart, outSlice: s1 });
        }
      }
      if (nextSegments.length > 0) flapSegments = nextSegments;
    }
  }

  // Horizontal stabilizer span detection
  let hMaxX = halfSpan * 0.28;
  for (const tri of tris) {
    for (const p of tri.pts) {
      if (p[2] > halfLen * 0.58 && p[0] > 1.5 && p[0] < halfSpan * 0.45 && p[0] > hMaxX) {
        hMaxX = p[0];
      }
    }
  }
  const elevIn = slicePlaneX(tris, Math.max(1.4, hMaxX * 0.22), halfLen * 0.55, halfLen + 1);
  const elevOut = slicePlaneX(tris, hMaxX * 0.90, halfLen * 0.55, halfLen + 1);

  // Vertical stabilizer / Rudder stations
  const finBotY = dorsalY + 0.35;
  const finTopY = size.y * 0.93;
  const rudderBot = sliceFinAtY(tris, finBotY, Math.max(1.2, size.x * 0.03), halfLen * 0.35);
  const rudderTop = sliceFinAtY(tris, finTopY, Math.max(1.2, size.x * 0.03), halfLen * 0.35);

  // Sample exact GLB livery colors & PBR roughness/metalness for each aerodynamic zone!
  const buildMatchedSkinMat = (uvLists, srcMat, withTailLight = false) => {
    const mat = srcMat || primaryMaterial;
    const mergedUvs = uvLists.flat().filter(Boolean);
    const col = colorSampler.sampleColor(mat, mergedUvs);
    const baseRough = mat?.roughnessMap ? 0.42 : (mat && typeof mat.roughness === 'number' ? mat.roughness : 0.40);
    const baseMetal = mat?.metalnessMap ? 0.10 : (mat && typeof mat.metalness === 'number' ? mat.metalness : 0.08);
    const params = {
      color: col,
      roughness: baseRough,
      metalness: baseMetal,
      envMap: mat?.envMap || null,
      envMapIntensity: typeof mat?.envMapIntensity === 'number' ? mat.envMapIntensity : 0.44,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    };
    return withTailLight
      ? new TailLitStandardNodeMaterial(params, tailLightUniforms)
      : new THREE.MeshStandardMaterial(params);
  };

  const flapSampleUvs = flapSegments.flatMap((seg) => [seg.inSlice?.sampleUvs, seg.outSlice?.sampleUvs]);
  const wingSkinMat = buildMatchedSkinMat(
    [flapIn?.sampleUvs, flapOut?.sampleUvs, ...flapSampleUvs, ailIn?.sampleUvs, ailOut?.sampleUvs],
    flapOut?.sampleMat || primaryMaterial,
  );
  const hStabSkinMat = buildMatchedSkinMat(
    [elevIn?.sampleUvs, elevOut?.sampleUvs],
    elevIn?.sampleMat || primaryMaterial,
  );
  const vFinSkinMat = buildMatchedSkinMat(
    [rudderBot?.sampleUvs, rudderTop?.sampleUvs],
    rudderBot?.sampleMat || primaryMaterial,
    true,
  );

  // Under-wing engine nacelle position
  let engX = halfSpan * 0.32;
  let engY = flapIn ? flapIn.yBot - 0.8 : size.y * 0.16;
  let engZ = flapIn ? flapIn.zLE + 0.8 : -halfLen * 0.12;
  let lowestEngY = 1e9;
  for (const tri of tris) {
    for (const p of tri.pts) {
      if (p[0] > halfSpan * 0.20 && p[0] < halfSpan * 0.44 && p[2] < halfLen * 0.25 && p[1] < lowestEngY) {
        lowestEngY = p[1];
        engX = p[0];
        engY = p[1];
        engZ = p[2];
      }
    }
  }
  if (lowestEngY < 1e8) {
    engY += Math.max(0.7, size.y * 0.065);
  }

  // Sample exact belly/wing-root heights & rear-spar Z where nose gear & main gear attach
  // Keep main gear strictly forward of the inboard flap hinge line so struts/doors never pierce deployed flaps!
  const noseBellySlice = slicePlaneX(tris, 0, -halfLen * 0.82, -halfLen * 0.56);
  const mainGearX = size.x * 0.088;
  const mainAttachSlice = slicePlaneX(
    tris,
    mainGearX,
    -halfLen * 0.65,
    wingZLim,
    (flapRoot ? flapRoot.yBot : size.y * 0.16) - 0.5,
  );
  const noseAttachY = noseBellySlice ? noseBellySlice.yBot + 0.12 : size.y * 0.22;
  const mainAttachY = mainAttachSlice ? mainAttachSlice.yBot - 0.02 : size.y * 0.22;
  let mainAttachZ = size.z * 0.035;
  if (mainAttachSlice) {
    const fChordAtGear = clamp(mainAttachSlice.chord * 0.24, 0.55, 2.65);
    const zHingeAtGear = mainAttachSlice.zTE - fChordAtGear;
    mainAttachZ = Math.min(
      mainAttachSlice.zLE + mainAttachSlice.chord * 0.58,
      zHingeAtGear - clamp(mainAttachSlice.chord * 0.14, 0.70, 1.55),
    );
  }

  return {
    lights,
    dorsalY,
    gearMounts: {
      noseAttachY,
      mainAttachY,
      mainAttachZ,
    },
    surfaces: {
      flapIn,
      flapOut,
      flapSegments,
      ailIn,
      ailOut,
      elevIn,
      elevOut,
      rudderBot,
      rudderTop,
      enginePosR: new THREE.Vector3(engX, engY, engZ),
      enginePosL: new THREE.Vector3(-engX, engY, engZ),
      materials: {
        wingSkinMat,
        hStabSkinMat,
        vFinSkinMat,
      },
    },
  };
}

/**
 * Creates a flush, tapered 3D airfoil-wedge control surface mesh aligned to a 3D hinge line (hIn -> hOut).
 * Uses the exact matched GLB skin material so it blends seamlessly when neutral (0°).
 */
function createHingedSurface({
  hIn,
  hOut,
  chordIn,
  chordOut,
  thickIn,
  thickOut,
  material,
}) {
  const pivot = new THREE.Group();
  const spanVec = hOut.clone().sub(hIn);
  const spanLen = Math.max(0.2, spanVec.length());

  const xAxis = spanVec.clone().normalize();
  let pStart = hIn.clone();
  let c0 = chordIn;
  let c1 = chordOut;
  let t0 = thickIn;
  let t1 = thickOut;
  if (xAxis.x < 0) {
    xAxis.negate();
    pStart = hOut.clone();
    c0 = chordOut;
    c1 = chordIn;
    t0 = thickOut;
    t1 = thickIn;
  }

  const approxUp = new THREE.Vector3(0, 1, 0);
  const zAxis = new THREE.Vector3().crossVectors(xAxis, approxUp).normalize();
  if (zAxis.z < 0) zAxis.negate();
  const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();

  const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
  pivot.position.copy(pStart);
  pivot.quaternion.setFromRotationMatrix(basis);

  const geo = new THREE.BufferGeometry();
  const ht0 = t0 * 0.5;
  const ht1 = t1 * 0.5;
  const teT = 0.025;

  const verts = new Float32Array([
    0, ht0, 0,
    0, -ht0, 0,
    0, teT, c0,
    0, -teT, c0,
    spanLen, ht1, 0,
    spanLen, -ht1, 0,
    spanLen, teT, c1,
    spanLen, -teT, c1,
  ]);

  const indices = [
    0, 2, 6,  0, 6, 4,
    1, 5, 7,  1, 7, 3,
    0, 4, 5,  0, 5, 1,
    2, 3, 7,  2, 7, 6,
    0, 1, 3,  0, 3, 2,
    4, 6, 7,  4, 7, 5,
  ];
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  pivot.add(mesh);

  return { pivot, mesh, basePos: pStart.clone(), baseQuat: pivot.quaternion.clone(), zAxis, yAxis };
}

/**
 * Builds a sleek, cambered Fowler-flap airfoil mesh with rounded leading edge tucked cleanly
 * inside the wing trailing-edge shroud, smooth upper-camber normals, and crisp flat end-caps
 * (no blocky box shading). Returns chord-proportional Fowler extension distances.
 */
function createCamberedFlapSurface({
  hIn,
  hOut,
  chordIn,
  chordOut,
  thickIn,
  thickOut,
  material,
}) {
  const pivot = new THREE.Group();
  const spanVec = hOut.clone().sub(hIn);
  const spanLen = Math.max(0.2, spanVec.length());

  const xAxis = spanVec.clone().normalize();
  let pStart = hIn.clone();
  let c0 = chordIn;
  let c1 = chordOut;
  let t0 = thickIn;
  let t1 = thickOut;
  if (xAxis.x < 0) {
    xAxis.negate();
    pStart = hOut.clone();
    c0 = chordOut;
    c1 = chordIn;
    t0 = thickOut;
    t1 = thickIn;
  }

  const approxUp = new THREE.Vector3(0, 1, 0);
  const zAxis = new THREE.Vector3().crossVectors(xAxis, approxUp).normalize();
  if (zAxis.z < 0) zAxis.negate();
  const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();

  const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
  pivot.position.copy(pStart);
  pivot.quaternion.setFromRotationMatrix(basis);

  // Cambered airfoil profile around loop: LE -> upper camber -> TE -> lower surface -> LE
  // Each point: [uChordFrac, yThickFrac]
  const profile = [
    [0.00,  0.00],
    [0.06,  0.34],
    [0.18,  0.54],
    [0.38,  0.56],
    [0.62,  0.40],
    [0.84,  0.20],
    [1.00,  0.04],
    [1.00, -0.04],
    [0.75, -0.14],
    [0.42, -0.26],
    [0.16, -0.34],
    [0.05, -0.24],
  ];
  const N = profile.length;

  const positions = [];
  const indices = [];

  // 1. Smooth airfoil skin wrap (separate vertices from end-caps so top/bottom camber shades smoothly!)
  for (let i = 0; i < N; i++) {
    const [u, yf] = profile[i];
    positions.push(0, yf * t0, u * c0);
  }
  for (let i = 0; i < N; i++) {
    const [u, yf] = profile[i];
    positions.push(spanLen, yf * t1, u * c1);
  }
  for (let i = 0; i < N; i++) {
    const next = (i + 1) % N;
    const a = i;
    const b = next;
    const c = N + next;
    const d = N + i;
    // Outward winding for right-handed (X=span, Y=up, Z=aft): (a -> b -> c) & (a -> c -> d)
    indices.push(a, b, c, a, c, d);
  }

  // 2. Crisp flat-normal end-cap at x = 0 (normal -X)
  const cap0Start = positions.length / 3;
  positions.push(0, 0.08 * t0, 0.38 * c0); // center fan vertex
  for (let i = 0; i < N; i++) {
    const [u, yf] = profile[i];
    positions.push(0, yf * t0, u * c0);
  }
  for (let i = 0; i < N; i++) {
    const next = (i + 1) % N;
    indices.push(cap0Start, cap0Start + 1 + next, cap0Start + 1 + i);
  }

  // 3. Crisp flat-normal end-cap at x = spanLen (normal +X)
  const cap1Start = positions.length / 3;
  positions.push(spanLen, 0.08 * t1, 0.38 * c1);
  for (let i = 0; i < N; i++) {
    const [u, yf] = profile[i];
    positions.push(spanLen, yf * t1, u * c1);
  }
  for (let i = 0; i < N; i++) {
    const next = (i + 1) % N;
    indices.push(cap1Start, cap1Start + 1 + i, cap1Start + 1 + next);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  pivot.add(mesh);

  // Chord-proportional Fowler extension so narrowbody (B737/A320) & widebody (B787/A380) flaps stay seamlessly tucked!
  const avgChord = (c0 + c1) * 0.5;
  const slideBack = clamp(avgChord * 0.34, 0.24, 0.88);
  const dropDown = clamp(avgChord * 0.068, 0.05, 0.17);

  return {
    pivot,
    mesh,
    basePos: pStart.clone(),
    baseQuat: pivot.quaternion.clone(),
    zAxis,
    yAxis,
    slideBack,
    dropDown,
  };
}

/**
 * Builds a flush vertical hinged rudder mesh aligned to the swept vertical fin trailing edge.
 */
function createRudderSurface({ hBot, hTop, chordBot, chordTop, thickBot, thickTop, material }) {
  const pivot = new THREE.Group();
  const yAxis = hTop.clone().sub(hBot).normalize();
  const len = Math.max(0.5, hTop.distanceTo(hBot));
  const xAxis = new THREE.Vector3(1, 0, 0);
  const zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis).normalize();
  if (zAxis.z < 0) zAxis.negate();
  const orthoX = new THREE.Vector3().crossVectors(yAxis, zAxis).normalize();

  const basis = new THREE.Matrix4().makeBasis(orthoX, yAxis, zAxis);
  pivot.position.copy(hBot);
  pivot.quaternion.setFromRotationMatrix(basis);

  const ht0 = thickBot * 0.5;
  const ht1 = thickTop * 0.5;
  const teT = 0.025;

  const verts = new Float32Array([
    -ht0, 0, 0,
     ht0, 0, 0,
    -teT, 0, chordBot,
     teT, 0, chordBot,
    -ht1, len, 0,
     ht1, len, 0,
    -teT, len, chordTop,
     teT, len, chordTop,
  ]);
  const indices = [
    0, 4, 6,  0, 6, 2,
    1, 3, 7,  1, 7, 5,
    0, 1, 5,  0, 5, 4,
    2, 6, 7,  2, 7, 3,
    0, 2, 3,  0, 3, 1,
    4, 5, 7,  4, 7, 6,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setAttribute('aFinMask', new THREE.BufferAttribute(new Float32Array(8).fill(1.0), 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  pivot.add(mesh);

  return { pivot, mesh, baseQuat: pivot.quaternion.clone() };
}

/**
 * Surgically detaches the narrow elongated flap-track fairings ("齿轮盒" / canoe fairings)
 * from airliner GLB meshes BEFORE wing slicing & flap carving, while identifying engine pylons
 * so pylons are never detached or sliced into slivers.
 * Returns { rawFairings, maxFairingFrac, rightPylons } for exact 2-piece hinge-plane splitting!
 */
function detachFlapTrackFairings(wrapper, size) {
  wrapper.updateMatrixWorld(true);
  const halfSpan = size.x * 0.5;
  const halfLen = size.z * 0.5;
  const rawFairings = [];
  const rightPylons = [];
  let maxFairingFrac = 0;

  wrapper.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
    const geom = obj.geometry;
    const posAttr = geom.attributes.position;
    const normAttr = geom.attributes.normal;
    const uvAttr = geom.attributes.uv;
    const idxAttr = geom.index;
    const matWorld = obj.matrixWorld;
    const normalMat = new THREE.Matrix3().getNormalMatrix(matWorld);
    const flipWinding = matWorld.determinant() < 0;
    const meshMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;

    const vCount = posAttr.count;
    const worldPts = new Float32Array(vCount * 3);
    const tmp = new THREE.Vector3();
    for (let i = 0; i < vCount; i++) {
      tmp.fromBufferAttribute(posAttr, i).applyMatrix4(matWorld);
      worldPts[i * 3] = tmp.x;
      worldPts[i * 3 + 1] = tmp.y;
      worldPts[i * 3 + 2] = tmp.z;
    }

    const triCount = idxAttr ? idxAttr.count / 3 : vCount / 3;
    const getIdx = idxAttr ? (k) => idxAttr.getX(k) : (k) => k;

    // Union-find by tight 5mm spatial weld (UV seams only) + shared triangle edges
    const parent = new Int32Array(vCount);
    for (let i = 0; i < vCount; i++) parent[i] = i;
    const find = (x) => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const union = (a, b) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[ra] = rb;
    };

    // Union-find by tight 1mm spatial weld (UV seams only — prevents fairings ever welding to wing skin!)
    const spatialMap = new Map();
    for (let i = 0; i < vCount; i++) {
      const kx = Math.round(worldPts[i * 3] * 1000);
      const ky = Math.round(worldPts[i * 3 + 1] * 1000);
      const kz = Math.round(worldPts[i * 3 + 2] * 1000);
      const key = `${kx},${ky},${kz}`;
      const prev = spatialMap.get(key);
      if (prev !== undefined) union(i, prev);
      else spatialMap.set(key, i);
    }

    for (let t = 0; t < triCount; t++) {
      const a = getIdx(t * 3);
      const b = getIdx(t * 3 + 1);
      const c = getIdx(t * 3 + 2);
      union(a, b);
      union(b, c);
    }

    // Measure bounding box of each connected island in normalized wrapper space
    const islands = new Map();
    for (let i = 0; i < vCount; i++) {
      const root = find(i);
      let is = islands.get(root);
      if (!is) {
        is = {
          minX: 1e9, maxX: -1e9,
          minY: 1e9, maxY: -1e9,
          minZ: 1e9, maxZ: -1e9,
          tris: [],
        };
        islands.set(root, is);
      }
      const x = worldPts[i * 3];
      const y = worldPts[i * 3 + 1];
      const z = worldPts[i * 3 + 2];
      if (x < is.minX) is.minX = x;
      if (x > is.maxX) is.maxX = x;
      if (y < is.minY) is.minY = y;
      if (y > is.maxY) is.maxY = y;
      if (z < is.minZ) is.minZ = z;
      if (z > is.maxZ) is.maxZ = z;
    }

    // 1. Detect engine nacelles (bounded in width/height so wings never match!)
    const nacelles = [];
    for (const is of islands.values()) {
      const sx = is.maxX - is.minX;
      const sy = is.maxY - is.minY;
      const sz = is.maxZ - is.minZ;
      const cx = (is.minX + is.maxX) * 0.5;
      if (
        sx >= 1.4 && sx <= 5.5 &&
        sy >= 1.4 && sy <= 5.5 &&
        sz >= 2.5 && sz <= 14.0 &&
        Math.abs(cx) > halfSpan * 0.16 && Math.abs(cx) < halfSpan * 0.72
      ) {
        nacelles.push({ cx, minZ: is.minZ, maxZ: is.maxZ });
      }
    }

    // 2. Classify engine pylons vs true flap-track fairings (narrow elongated pods under wing trailing edge)
    const fairingRoots = new Set();
    for (const [root, is] of islands.entries()) {
      const sx = is.maxX - is.minX;
      const sy = is.maxY - is.minY;
      const sz = is.maxZ - is.minZ;
      const cx = (is.minX + is.maxX) * 0.5;
      const cz = (is.minZ + is.maxZ) * 0.5;

      const overEngine = nacelles.some(
        (n) => Math.abs(cx - n.cx) < 0.75 && is.minZ < n.maxZ + 0.25,
      );
      if (overEngine && sx < 1.2 && sy >= 0.75 && sy < 2.8 && sz >= 4.2 && sz <= 16.0) {
        if (cx > 0) {
          rightPylons.push({ cx, minX: is.minX, maxX: is.maxX, minZ: is.minZ, maxZ: is.maxZ });
        }
        continue; // Keep engine pylon attached to wing!
      }

      if (
        sx > 0.12 && sx < 0.90 &&
        sy > 0.15 && sy < 1.25 &&
        sz >= 1.6 && sz <= 6.2 &&
        Math.abs(cx) > halfSpan * 0.14 && Math.abs(cx) < halfSpan * 0.76 &&
        cz > -halfLen * 0.22 && cz < halfLen * 0.55
      ) {
        fairingRoots.add(root);
        const frac = Math.abs(cx) / halfSpan;
        if (frac > maxFairingFrac) maxFairingFrac = frac;
      }
    }

    if (fairingRoots.size === 0) return;

    // Partition triangles into kept static airframe triangles vs detached fairing island triangles
    const keptIndices = [];
    for (let t = 0; t < triCount; t++) {
      const a = getIdx(t * 3);
      const b = getIdx(t * 3 + 1);
      const c = getIdx(t * 3 + 2);
      const r = find(a);
      if (fairingRoots.has(r)) {
        islands.get(r).tris.push(a, b, c);
      } else {
        keptIndices.push(a, b, c);
      }
    }

    // Remove fairing triangles from static airframe mesh
    geom.setIndex(keptIndices);

    // Extract full world-space clip-triangles for each detached fairing so we can split it
    // cleanly at the exact flap hinge plane (fixed front under wing + movable aft bolted to flap)!
    const tmpN = new THREE.Vector3();
    for (const root of fairingRoots) {
      const is = islands.get(root);
      if (is.tris.length === 0) continue;

      const makeClipVert = (vi) => {
        const lx = posAttr.getX(vi), ly = posAttr.getY(vi), lz = posAttr.getZ(vi);
        let lnx = 0, lny = 1, lnz = 0;
        let wnx = 0, wny = 1, wnz = 0;
        if (normAttr) {
          lnx = normAttr.getX(vi); lny = normAttr.getY(vi); lnz = normAttr.getZ(vi);
          tmpN.set(lnx, lny, lnz).applyMatrix3(normalMat).normalize();
          wnx = tmpN.x; wny = tmpN.y; wnz = tmpN.z;
        }
        return {
          wp: [worldPts[vi * 3], worldPts[vi * 3 + 1], worldPts[vi * 3 + 2]],
          lp: [lx, ly, lz],
          wn: [wnx, wny, wnz],
          ln: [lnx, lny, lnz],
          uv: uvAttr ? [uvAttr.getX(vi), uvAttr.getY(vi)] : [0.5, 0.5],
          fm: 0,
        };
      };

      const clipTris = [];
      for (let k = 0; k < is.tris.length; k += 3) {
        clipTris.push([
          makeClipVert(is.tris[k]),
          makeClipVert(is.tris[k + 1]),
          makeClipVert(is.tris[k + 2]),
        ]);
      }

      rawFairings.push({
        cx: (is.minX + is.maxX) * 0.5,
        minX: is.minX,
        maxX: is.maxX,
        minY: is.minY,
        maxY: is.maxY,
        minZ: is.minZ,
        maxZ: is.maxZ,
        tris: clipTris,
        material: meshMat,
        hasNormal: !!normAttr,
        hasUv: !!uvAttr,
        flipWinding,
      });
    }
  });

  return { rawFairings, maxFairingFrac, rightPylons };
}

/**
 * Computes the exact right-handed hinge coordinate frame for a horizontal/swept control surface
 * (flap, aileron, elevator) with xAxis along hinge (+X), zAxis aft (+Z), yAxis up (+Y).
 */
function buildHorizontalHingeFrame(hIn, hOut) {
  const spanVec = hOut.clone().sub(hIn);
  const spanLen = Math.max(0.2, spanVec.length());
  const xAxis = spanVec.clone().normalize();
  let pStart = hIn.clone();
  let pEnd = hOut.clone();
  if (xAxis.x < 0) {
    xAxis.negate();
    pStart = hOut.clone();
    pEnd = hIn.clone();
  }
  const approxUp = new THREE.Vector3(0, 1, 0);
  const zAxis = new THREE.Vector3().crossVectors(xAxis, approxUp).normalize();
  if (zAxis.z < 0) zAxis.negate();
  const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();
  const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
  const baseQuat = new THREE.Quaternion().setFromRotationMatrix(basis);
  const pivotMat = new THREE.Matrix4().compose(pStart, baseQuat, new THREE.Vector3(1, 1, 1));
  const invPivotMat = pivotMat.clone().invert();
  return { basePos: pStart, endPos: pEnd, baseQuat, xAxis, yAxis, zAxis, spanLen, invPivotMat };
}

/**
 * Computes the exact right-handed hinge coordinate frame for a swept vertical rudder.
 */
function buildVerticalHingeFrame(hBot, hTop) {
  const yAxis = hTop.clone().sub(hBot).normalize();
  const spanLen = Math.max(0.5, hTop.distanceTo(hBot));
  const xAxis = new THREE.Vector3(1, 0, 0);
  const zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis).normalize();
  if (zAxis.z < 0) zAxis.negate();
  const orthoX = new THREE.Vector3().crossVectors(yAxis, zAxis).normalize();
  const basis = new THREE.Matrix4().makeBasis(orthoX, yAxis, zAxis);
  const baseQuat = new THREE.Quaternion().setFromRotationMatrix(basis);
  const pivotMat = new THREE.Matrix4().compose(hBot, baseQuat, new THREE.Vector3(1, 1, 1));
  const invPivotMat = pivotMat.clone().invert();
  return { basePos: hBot.clone(), endPos: hTop.clone(), baseQuat, xAxis: orthoX, yAxis, zAxis, spanLen, invPivotMat };
}

function lerpClipVertex(a, b, t) {
  const wnx = a.wn[0] + (b.wn[0] - a.wn[0]) * t;
  const wny = a.wn[1] + (b.wn[1] - a.wn[1]) * t;
  const wnz = a.wn[2] + (b.wn[2] - a.wn[2]) * t;
  const wnLen = Math.hypot(wnx, wny, wnz) || 1;

  const lnx = a.ln[0] + (b.ln[0] - a.ln[0]) * t;
  const lny = a.ln[1] + (b.ln[1] - a.ln[1]) * t;
  const lnz = a.ln[2] + (b.ln[2] - a.ln[2]) * t;
  const lnLen = Math.hypot(lnx, lny, lnz) || 1;

  return {
    wp: [
      a.wp[0] + (b.wp[0] - a.wp[0]) * t,
      a.wp[1] + (b.wp[1] - a.wp[1]) * t,
      a.wp[2] + (b.wp[2] - a.wp[2]) * t,
    ],
    lp: [
      a.lp[0] + (b.lp[0] - a.lp[0]) * t,
      a.lp[1] + (b.lp[1] - a.lp[1]) * t,
      a.lp[2] + (b.lp[2] - a.lp[2]) * t,
    ],
    wn: [wnx / wnLen, wny / wnLen, wnz / wnLen],
    ln: [lnx / lnLen, lny / lnLen, lnz / lnLen],
    uv: [a.uv[0] + (b.uv[0] - a.uv[0]) * t, a.uv[1] + (b.uv[1] - a.uv[1]) * t],
    fm: a.fm + (b.fm - a.fm) * t,
  };
}

function splitPolygonByPlane(poly, plane) {
  const EPS = 1e-5;
  const n = poly.length;
  const dists = new Float64Array(n);
  let hasFront = false;
  let hasBack = false;
  const nx = plane.normal.x;
  const ny = plane.normal.y;
  const nz = plane.normal.z;
  const pc = plane.constant;

  for (let i = 0; i < n; i++) {
    const p = poly[i].wp;
    const d = nx * p[0] + ny * p[1] + nz * p[2] + pc;
    dists[i] = d;
    if (d > EPS) hasFront = true;
    else if (d < -EPS) hasBack = true;
  }

  if (!hasBack) return { front: poly, back: null };
  if (!hasFront) return { front: null, back: poly };

  const front = [];
  const back = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const vi = poly[i];
    const vj = poly[j];
    const di = dists[i];
    const dj = dists[j];

    if (di >= -EPS) front.push(vi);
    if (di <= EPS) back.push(vi);

    if ((di > EPS && dj < -EPS) || (di < -EPS && dj > EPS)) {
      const t = di / (di - dj);
      const mid = lerpClipVertex(vi, vj, t);
      front.push(mid);
      back.push(mid);
    }
  }
  return {
    front: front.length >= 3 ? front : null,
    back: back.length >= 3 ? back : null,
  };
}

function triangulateClipPoly(poly, outArr) {
  if (!poly || poly.length < 3) return;
  const p0 = poly[0];
  for (let k = 1; k + 1 < poly.length; k++) {
    const p1 = poly[k];
    const p2 = poly[k + 1];
    // Reject degenerate micro-slivers
    const ax = p1.wp[0] - p0.wp[0], ay = p1.wp[1] - p0.wp[1], az = p1.wp[2] - p0.wp[2];
    const bx = p2.wp[0] - p0.wp[0], by = p2.wp[1] - p0.wp[1], bz = p2.wp[2] - p0.wp[2];
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
    if (cx * cx + cy * cy + cz * cz > 1e-12) {
      outArr.push([p0, p1, p2]);
    }
  }
}

function buildGeometryFromClipTris(tris, { localSpace = true, invPivotMat = null, flipWinding = false, hasNormal = true, hasUv = true, hasFinMask = true } = {}) {
  const nVerts = tris.length * 3;
  const posArr = new Float32Array(nVerts * 3);
  const normArr = hasNormal ? new Float32Array(nVerts * 3) : null;
  const uvArr = hasUv ? new Float32Array(nVerts * 2) : null;
  const fmArr = hasFinMask ? new Float32Array(nVerts) : null;

  const tmpP = new THREE.Vector3();
  const tmpN = new THREE.Vector3();
  const invNormMat = !localSpace && invPivotMat ? new THREE.Matrix3().getNormalMatrix(invPivotMat) : null;

  let k = 0;
  for (let t = 0; t < tris.length; t++) {
    const tri = tris[t];
    const order = flipWinding ? [tri[0], tri[2], tri[1]] : [tri[0], tri[1], tri[2]];
    for (let c = 0; c < 3; c++) {
      const v = order[c];
      if (localSpace) {
        posArr[k * 3] = v.lp[0];
        posArr[k * 3 + 1] = v.lp[1];
        posArr[k * 3 + 2] = v.lp[2];
        if (normArr) {
          normArr[k * 3] = v.ln[0];
          normArr[k * 3 + 1] = v.ln[1];
          normArr[k * 3 + 2] = v.ln[2];
        }
      } else {
        tmpP.set(v.wp[0], v.wp[1], v.wp[2]);
        if (invPivotMat) tmpP.applyMatrix4(invPivotMat);
        posArr[k * 3] = tmpP.x;
        posArr[k * 3 + 1] = tmpP.y;
        posArr[k * 3 + 2] = tmpP.z;
        if (normArr) {
          tmpN.set(v.wn[0], v.wn[1], v.wn[2]);
          if (invNormMat) tmpN.applyMatrix3(invNormMat).normalize();
          normArr[k * 3] = tmpN.x;
          normArr[k * 3 + 1] = tmpN.y;
          normArr[k * 3 + 2] = tmpN.z;
        }
      }
      if (uvArr) {
        uvArr[k * 2] = v.uv[0];
        uvArr[k * 2 + 1] = v.uv[1];
      }
      if (fmArr) {
        fmArr[k] = v.fm;
      }
      k++;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  if (normArr) geo.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  else geo.computeVertexNormals();
  if (uvArr) geo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  if (fmArr) geo.setAttribute('aFinMask', new THREE.BufferAttribute(fmArr, 1));
  return geo;
}

/**
 * Surgically carves all movable trailing-edge control surfaces (flaps, ailerons, elevators, rudder)
 * directly out of the GLB airframe meshes via exact 3D Sutherland-Hodgman plane clipping.
 * Removes the carved triangles from the static airframe so deflecting any control surface leaves
 * ZERO duplicate/ghost static geometry behind at the original position, while preserving exact
 * GLB airfoil geometry, UVs, airline livery textures, and vertical-tail lighting masks!
 */
function carveControlSurfaces(wrapper, size, S) {
  wrapper.updateMatrixWorld(true);
  const halfLen = size.z * 0.5;
  const wingZLim = halfLen * 0.58;
  const mirrorX = (v) => new THREE.Vector3(-v.x, v.y, v.z);

  const regions = [];

  const addHorizontalRegion = ({ key, kind, side, hIn, hOut, xMin, xMax, yMin, yMax, zMax, avgChord, thickIn, thickOut }) => {
    const frame = buildHorizontalHingeFrame(hIn, hOut);
    const planeHinge = new THREE.Plane().setFromNormalAndCoplanarPoint(frame.zAxis, frame.basePos);
    const planes = [
      planeHinge,
      new THREE.Plane(new THREE.Vector3(1, 0, 0), -xMin),
      new THREE.Plane(new THREE.Vector3(-1, 0, 0), xMax),
      new THREE.Plane(new THREE.Vector3(0, 1, 0), -yMin),
      new THREE.Plane(new THREE.Vector3(0, -1, 0), yMax),
      new THREE.Plane(new THREE.Vector3(0, 0, -1), zMax),
    ];
    const zMin = Math.min(hIn.z, hOut.z) - 0.5;
    const box = new THREE.Box3(
      new THREE.Vector3(xMin - 0.05, yMin - 0.05, zMin),
      new THREE.Vector3(xMax + 0.05, yMax + 0.05, zMax + 0.05),
    );
    const slideBack = kind === 'flap' ? clamp(avgChord * 0.24, 0.18, 0.58) : 0;
    const dropDown = kind === 'flap' ? clamp(avgChord * 0.055, 0.04, 0.12) : 0;
    regions.push({
      key,
      kind,
      side,
      frame,
      planeHinge,
      xMin,
      xMax,
      planes,
      box,
      thickIn,
      thickOut,
      slideBack,
      dropDown,
      buckets: new Map(), // material -> { tris: [], hasNormal, hasUv, hasFinMask, flipWinding }
    });
  };

  // 1. Flaps (Inboard & Outboard segments, Right & Left)
  const flapSegList =
    S.flapSegments && S.flapSegments.length > 0
      ? S.flapSegments
      : S.flapIn && S.flapOut
        ? [{ inSlice: S.flapIn, outSlice: S.flapOut }]
        : [];

  flapSegList.forEach((seg, idx) => {
    const sIn = seg.inSlice;
    const sOut = seg.outSlice;
    if (!sIn || !sOut) return;
    const fChordIn = clamp(sIn.chord * 0.24, 0.55, 2.65);
    const fChordOut = clamp(sOut.chord * 0.24, 0.45, 1.95);
    const fThickIn = clamp(fChordIn * 0.115, 0.10, 0.30);
    const fThickOut = clamp(fChordOut * 0.115, 0.08, 0.22);
    const avgChord = (fChordIn + fChordOut) * 0.5;
    const hInR = new THREE.Vector3(sIn.x, sIn.yTE, sIn.zTE - fChordIn);
    const hOutR = new THREE.Vector3(sOut.x, sOut.yTE, sOut.zTE - fChordOut);
    const yMin = Math.min(sIn.yBot, sOut.yBot) - 0.45;
    const yMax = Math.max(sIn.yTop, sOut.yTop) + 0.45;
    const zMax = Math.min(wingZLim, Math.max(sIn.zTE, sOut.zTE) + 2.0);

    addHorizontalRegion({
      key: `flap_${idx}_R`,
      kind: 'flap',
      side: 'R',
      hIn: hInR,
      hOut: hOutR,
      xMin: Math.min(sIn.x, sOut.x),
      xMax: Math.max(sIn.x, sOut.x),
      yMin,
      yMax,
      zMax,
      avgChord,
      thickIn: fThickIn,
      thickOut: fThickOut,
    });
    addHorizontalRegion({
      key: `flap_${idx}_L`,
      kind: 'flap',
      side: 'L',
      hIn: mirrorX(hInR),
      hOut: mirrorX(hOutR),
      xMin: -Math.max(sIn.x, sOut.x),
      xMax: -Math.min(sIn.x, sOut.x),
      yMin,
      yMax,
      zMax,
      avgChord,
      thickIn: fThickIn,
      thickOut: fThickOut,
    });
  });

  // 2. Ailerons (Right & Left)
  if (S.ailIn && S.ailOut) {
    const aChordIn = clamp(S.ailIn.chord * 0.27, 0.45, 1.65);
    const aChordOut = clamp(S.ailOut.chord * 0.27, 0.36, 1.15);
    const aThick = clamp(size.x * 0.0042, 0.09, 0.20);
    const hInR = new THREE.Vector3(S.ailIn.x, S.ailIn.yTE, S.ailIn.zTE - aChordIn);
    const hOutR = new THREE.Vector3(S.ailOut.x, S.ailOut.yTE, S.ailOut.zTE - aChordOut);
    const yMin = Math.min(S.ailIn.yBot, S.ailOut.yBot) - 0.45;
    const yMax = Math.max(S.ailIn.yTop, S.ailOut.yTop) + 0.45;
    const zMax = Math.min(wingZLim, Math.max(S.ailIn.zTE, S.ailOut.zTE) + 0.65);

    addHorizontalRegion({
      key: 'ail_R',
      kind: 'aileron',
      side: 'R',
      hIn: hInR,
      hOut: hOutR,
      xMin: Math.min(S.ailIn.x, S.ailOut.x),
      xMax: Math.max(S.ailIn.x, S.ailOut.x),
      yMin,
      yMax,
      zMax,
      avgChord: (aChordIn + aChordOut) * 0.5,
      thickIn: aThick,
      thickOut: aThick * 0.72,
    });
    addHorizontalRegion({
      key: 'ail_L',
      kind: 'aileron',
      side: 'L',
      hIn: mirrorX(hInR),
      hOut: mirrorX(hOutR),
      xMin: -Math.max(S.ailIn.x, S.ailOut.x),
      xMax: -Math.min(S.ailIn.x, S.ailOut.x),
      yMin,
      yMax,
      zMax,
      avgChord: (aChordIn + aChordOut) * 0.5,
      thickIn: aThick,
      thickOut: aThick * 0.72,
    });
  }

  // 3. Elevators (Right & Left)
  if (S.elevIn && S.elevOut) {
    const eChordIn = clamp(S.elevIn.chord * 0.29, 0.55, 1.80);
    const eChordOut = clamp(S.elevOut.chord * 0.29, 0.38, 1.10);
    const eThick = clamp(size.x * 0.0042, 0.09, 0.20);
    const hInR = new THREE.Vector3(S.elevIn.x, S.elevIn.yTE, S.elevIn.zTE - eChordIn);
    const hOutR = new THREE.Vector3(S.elevOut.x, S.elevOut.yTE, S.elevOut.zTE - eChordOut);
    const yMin = Math.min(S.elevIn.yBot, S.elevOut.yBot) - 0.55;
    const yMax = Math.max(S.elevIn.yTop, S.elevOut.yTop) + 0.55;
    const zMax = halfLen + 2.0;

    addHorizontalRegion({
      key: 'elev_R',
      kind: 'elevator',
      side: 'R',
      hIn: hInR,
      hOut: hOutR,
      xMin: Math.min(S.elevIn.x, S.elevOut.x),
      xMax: Math.max(S.elevIn.x, S.elevOut.x),
      yMin,
      yMax,
      zMax,
      avgChord: (eChordIn + eChordOut) * 0.5,
      thickIn: eThick,
      thickOut: eThick * 0.7,
    });
    addHorizontalRegion({
      key: 'elev_L',
      kind: 'elevator',
      side: 'L',
      hIn: mirrorX(hInR),
      hOut: mirrorX(hOutR),
      xMin: -Math.max(S.elevIn.x, S.elevOut.x),
      xMax: -Math.min(S.elevIn.x, S.elevOut.x),
      yMin,
      yMax,
      zMax,
      avgChord: (eChordIn + eChordOut) * 0.5,
      thickIn: eThick,
      thickOut: eThick * 0.7,
    });
  }

  // 4. Rudder (Vertical Stabilizer trailing edge)
  if (S.rudderBot && S.rudderTop) {
    const rChordBot = clamp(S.rudderBot.chord * 0.30, 0.80, 2.35);
    const rChordTop = clamp(S.rudderTop.chord * 0.30, 0.48, 1.35);
    const rThickBot = clamp(size.x * 0.0052, 0.13, 0.30);
    const hBot = new THREE.Vector3(0, S.rudderBot.y, S.rudderBot.zTE - rChordBot);
    const hTop = new THREE.Vector3(0, S.rudderTop.y, S.rudderTop.zTE - rChordTop);
    const frame = buildVerticalHingeFrame(hBot, hTop);
    const xLim = Math.max(1.1, size.x * 0.032);
    const yMin = S.rudderBot.y;
    const yMax = Math.max(S.rudderTop.y + 0.35, size.y * 0.96);
    const zMax = halfLen + 2.5;
    const planeHinge = new THREE.Plane().setFromNormalAndCoplanarPoint(frame.zAxis, frame.basePos);
    const planes = [
      planeHinge,
      new THREE.Plane(new THREE.Vector3(1, 0, 0), xLim),
      new THREE.Plane(new THREE.Vector3(-1, 0, 0), xLim),
      new THREE.Plane(new THREE.Vector3(0, 1, 0), -yMin),
      new THREE.Plane(new THREE.Vector3(0, -1, 0), yMax),
      new THREE.Plane(new THREE.Vector3(0, 0, -1), zMax),
    ];
    const zMin = Math.min(hBot.z, hTop.z) - 0.5;
    const box = new THREE.Box3(
      new THREE.Vector3(-xLim, yMin - 0.05, zMin),
      new THREE.Vector3(xLim, yMax + 0.05, zMax),
    );
    regions.push({
      key: 'rudder',
      kind: 'rudder',
      side: 'C',
      frame,
      planes,
      box,
      thickIn: rThickBot,
      thickOut: rThickBot * 0.65,
      slideBack: 0,
      dropDown: 0,
      buckets: new Map(),
    });
  }

  if (regions.length === 0) return null;

  // Traverse all airframe meshes and surgically clip triangles against every control-surface region
  const meshes = [];
  wrapper.traverse((obj) => {
    if (obj.isMesh && obj.geometry?.attributes?.position) meshes.push(obj);
  });

  const tmpP = new THREE.Vector3();
  const tmpN = new THREE.Vector3();
  const triBox = new THREE.Box3();
  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();
  const pC = new THREE.Vector3();

  for (const mesh of meshes) {
    const geom = mesh.geometry;
    const posAttr = geom.attributes.position;
    const normAttr = geom.attributes.normal || null;
    const uvAttr = geom.attributes.uv || null;
    const fmAttr = geom.attributes.aFinMask || null;
    const idxAttr = geom.index;
    const matWorld = mesh.matrixWorld;
    const normalMat = new THREE.Matrix3().getNormalMatrix(matWorld);
    const flipWinding = matWorld.determinant() < 0;
    const meshMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;

    const vCount = posAttr.count;
    const verts = new Array(vCount);
    const meshBox = new THREE.Box3();
    for (let i = 0; i < vCount; i++) {
      const lx = posAttr.getX(i), ly = posAttr.getY(i), lz = posAttr.getZ(i);
      tmpP.set(lx, ly, lz).applyMatrix4(matWorld);
      meshBox.expandByPoint(tmpP);
      let lnx = 0, lny = 1, lnz = 0;
      let wnx = 0, wny = 1, wnz = 0;
      if (normAttr) {
        lnx = normAttr.getX(i); lny = normAttr.getY(i); lnz = normAttr.getZ(i);
        tmpN.set(lnx, lny, lnz).applyMatrix3(normalMat).normalize();
        wnx = tmpN.x; wny = tmpN.y; wnz = tmpN.z;
      }
      verts[i] = {
        wp: [tmpP.x, tmpP.y, tmpP.z],
        lp: [lx, ly, lz],
        wn: [wnx, wny, wnz],
        ln: [lnx, lny, lnz],
        uv: uvAttr ? [uvAttr.getX(i), uvAttr.getY(i)] : [0.5, 0.5],
        fm: fmAttr ? fmAttr.getX(i) : 0,
      };
    }

    // Check which regions overlap this mesh's bounding box
    const activeRegions = regions.filter((r) => meshBox.intersectsBox(r.box));
    if (activeRegions.length === 0) continue;

    const triCount = idxAttr ? idxAttr.count / 3 : vCount / 3;
    const getIdx = idxAttr ? (k) => idxAttr.getX(k) : (k) => k;

    let meshTris = new Array(triCount);
    for (let t = 0; t < triCount; t++) {
      meshTris[t] = [verts[getIdx(t * 3)], verts[getIdx(t * 3 + 1)], verts[getIdx(t * 3 + 2)]];
    }

    let meshModified = false;
    for (const reg of activeRegions) {
      const nextMeshTris = [];
      let bucket = reg.buckets.get(meshMat);

      for (let t = 0; t < meshTris.length; t++) {
        const tri = meshTris[t];
        pA.set(tri[0].wp[0], tri[0].wp[1], tri[0].wp[2]);
        pB.set(tri[1].wp[0], tri[1].wp[1], tri[1].wp[2]);
        pC.set(tri[2].wp[0], tri[2].wp[1], tri[2].wp[2]);
        triBox.makeEmpty().expandByPoint(pA).expandByPoint(pB).expandByPoint(pC);
        if (!triBox.intersectsBox(reg.box)) {
          nextMeshTris.push(tri);
          continue;
        }

        let insidePolys = [tri];
        const outsideTris = [];
        for (let pi = 0; pi < reg.planes.length; pi++) {
          const plane = reg.planes[pi];
          const nextInside = [];
          for (let j = 0; j < insidePolys.length; j++) {
            const { front, back } = splitPolygonByPlane(insidePolys[j], plane);
            if (back) triangulateClipPoly(back, outsideTris);
            if (front) nextInside.push(front);
          }
          insidePolys = nextInside;
          if (insidePolys.length === 0) break;
        }

        if (insidePolys.length === 0) {
          nextMeshTris.push(tri);
        } else {
          meshModified = true;
          if (!bucket) {
            bucket = {
              material: meshMat,
              tris: [],
              hasNormal: !!normAttr,
              hasUv: !!uvAttr,
              hasFinMask: !!fmAttr,
              flipWinding,
            };
            reg.buckets.set(meshMat, bucket);
          }
          for (let j = 0; j < insidePolys.length; j++) {
            triangulateClipPoly(insidePolys[j], bucket.tris);
          }
          for (let j = 0; j < outsideTris.length; j++) {
            nextMeshTris.push(outsideTris[j]);
          }
        }
      }
      meshTris = nextMeshTris;
    }

    if (meshModified) {
      const rebuilt = buildGeometryFromClipTris(meshTris, {
        localSpace: true,
        hasNormal: !!normAttr,
        hasUv: !!uvAttr,
        hasFinMask: !!fmAttr,
      });
      geom.dispose();
      mesh.geometry = rebuilt;
    }
  }

  // Finalize carved BufferGeometries in each control surface's hinge pivot space
  const result = { flaps: [], aileronR: null, aileronL: null, elevators: [], rudder: null };
  for (const reg of regions) {
    const parts = [];
    for (const bucket of reg.buckets.values()) {
      if (bucket.tris.length === 0) continue;
      const geo = buildGeometryFromClipTris(bucket.tris, {
        localSpace: false,
        invPivotMat: reg.frame.invPivotMat,
        flipWinding: bucket.flipWinding,
        hasNormal: bucket.hasNormal,
        hasUv: bucket.hasUv,
        hasFinMask: bucket.hasFinMask,
      });
      parts.push({ geometry: geo, material: bucket.material });
    }
    if (parts.length === 0) continue;

    const entry = {
      key: reg.key,
      kind: reg.kind,
      side: reg.side,
      frame: reg.frame,
      planeHinge: reg.planeHinge || null,
      xMin: reg.xMin ?? 0,
      xMax: reg.xMax ?? 0,
      thickIn: reg.thickIn,
      thickOut: reg.thickOut,
      slideBack: reg.slideBack,
      dropDown: reg.dropDown,
      parts,
      attachedFairings: [],
      fairingCaps: [],
    };
    if (reg.kind === 'flap') result.flaps.push(entry);
    else if (reg.kind === 'aileron' && reg.side === 'R') result.aileronR = entry;
    else if (reg.kind === 'aileron' && reg.side === 'L') result.aileronL = entry;
    else if (reg.kind === 'elevator') result.elevators.push(entry);
    else if (reg.kind === 'rudder') result.rudder = entry;
  }

  return result;
}

/**
 * Binds every detached flap-track fairing ("铰链整流罩" / canoe fairing) as ONE UNBROKEN,
 * continuous solid body (never split into two disconnected pieces!) so it articulates smoothly
 * downward with its matching flap while mathematically guaranteeing ZERO poke-through at any angle:
 *  - Fairings situated completely aft of the flap hinge (e.g. B787 inboard) mount directly inside
 *    `flap.pivot` as one intact piece;
 *  - Fairings extending forward under the fixed wing hinge right at their top-leading tip
 *    `(cx, frontTopY, minZ)` glued flush against the wing underside, with an exact per-fairing
 *    `droopFactor` solved by 3D vertex clearance search against the deflected flap across 8°..42°!
 */
function bindContinuousFairingsToFlaps(rawFairings, carvedFlaps) {
  const fixedFairings = [];
  const hingedFairings = [];

  const axisX = new THREE.Vector3(1, 0, 0);
  const rotXQuat = new THREE.Quaternion();
  const invFlapQuat = new THREE.Quaternion();
  const flapOrigin = new THREE.Vector3();
  const tmpP = new THREE.Vector3();

  for (const f of rawFairings) {
    // Match to the carved flap segment on the same wing side covering (or closest to) f.cx
    const fSide = f.cx >= 0 ? 'R' : 'L';
    let bestFlap = null;
    let bestDist = Infinity;
    for (const fl of carvedFlaps || []) {
      if (fl.side !== fSide || !fl.planeHinge) continue;
      let dist = 0;
      if (f.cx < fl.xMin) dist = fl.xMin - f.cx;
      else if (f.cx > fl.xMax) dist = f.cx - fl.xMax;
      if (dist < bestDist) {
        bestDist = dist;
        bestFlap = fl;
      }
    }

    if (!bestFlap || bestDist > 1.5) {
      // Unmatched fairing (fallback): keep rigidly attached to wing in wrapper space
      const geo = buildGeometryFromClipTris(f.tris, {
        localSpace: false,
        invPivotMat: null,
        flipWinding: f.flipWinding,
        hasNormal: f.hasNormal,
        hasUv: f.hasUv,
        hasFinMask: true,
      });
      fixedFairings.push({ geometry: geo, material: f.material });
      continue;
    }

    // Collect unique world vertices of this unbroken fairing & measure distance ahead of flap hinge
    const verts = [];
    const seen = new Set();
    let minHingeDist = Infinity;
    let frontTopY = -Infinity;
    const frontZCut = f.minZ + (f.maxZ - f.minZ) * 0.14;
    const { nx, ny, nz, pc } = {
      nx: bestFlap.planeHinge.normal.x,
      ny: bestFlap.planeHinge.normal.y,
      nz: bestFlap.planeHinge.normal.z,
      pc: bestFlap.planeHinge.constant,
    };

    for (const tri of f.tris) {
      for (let c = 0; c < 3; c++) {
        const wp = tri[c].wp;
        const key = `${Math.round(wp[0] * 200)},${Math.round(wp[1] * 200)},${Math.round(wp[2] * 200)}`;
        if (!seen.has(key)) {
          seen.add(key);
          const d = nx * wp[0] + ny * wp[1] + nz * wp[2] + pc;
          if (d < minHingeDist) minHingeDist = d;
          if (wp[2] <= frontZCut && wp[1] > frontTopY) frontTopY = wp[1];
          // Precompute each vertex's initial 0° coordinates in the flap's hinge frame
          tmpP.set(wp[0], wp[1], wp[2]).applyMatrix4(bestFlap.frame.invPivotMat);
          verts.push({
            wx: wp[0],
            wy: wp[1],
            wz: wp[2],
            y0: tmpP.y,
            z0: tmpP.z,
          });
        }
      }
    }

    // Case A: Entire fairing starts at/behind the flap hinge (e.g. B787 inboard fairing) ->
    // mount the whole unbroken fairing directly inside flap.pivot (1:1 rigid lockstep, zero break!)
    if (minHingeDist >= -0.20) {
      const intactGeo = buildGeometryFromClipTris(f.tris, {
        localSpace: false,
        invPivotMat: bestFlap.frame.invPivotMat,
        flipWinding: f.flipWinding,
        hasNormal: f.hasNormal,
        hasUv: f.hasUv,
        hasFinMask: true,
      });
      bestFlap.attachedFairings.push({ geometry: intactGeo, material: f.material });
      continue;
    }

    // Case B: Fairing extends forward under the fixed wing -> keep 100% ONE UNBROKEN PIECE
    // hinged right at its top-leading tip glued flush to the wing underside!
    const pivotY = frontTopY > -1e6 ? frontTopY : f.maxY;
    const pivotPos = new THREE.Vector3(f.cx, pivotY, f.minZ);
    const invPivotMat = new THREE.Matrix4().makeTranslation(-pivotPos.x, -pivotPos.y, -pivotPos.z);

    // Solve exact tightest droopFactor via 3D vertex clearance binary search against deflected flap
    const { basePos, baseQuat, zAxis, yAxis } = bestFlap.frame;
    const { slideBack, dropDown } = bestFlap;
    const testAnglesDeg = [8, 15, 25, 35, 42];

    let lo = 0.22;
    let hi = 1.15;
    for (let iter = 0; iter < 22; iter++) {
      const mid = (lo + hi) * 0.5;
      let clear = true;

      for (let ai = 0; ai < testAnglesDeg.length; ai++) {
        const deg = testAnglesDeg[ai];
        const alpha = deg * DEG2RAD;
        const frac = clamp(deg / 40, 0, 1);
        const theta = alpha * mid;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);

        // Exact deflected flap transform (matches AircraftModelLoader.updateVisuals verbatim)
        flapOrigin
          .copy(basePos)
          .addScaledVector(zAxis, frac * slideBack)
          .addScaledVector(yAxis, -frac * dropDown);
        rotXQuat.setFromAxisAngle(axisX, alpha);
        invFlapQuat.copy(baseQuat).multiply(rotXQuat).invert();

        for (let vi = 0; vi < verts.length; vi++) {
          const v = verts[vi];
          const dy0 = v.wy - pivotPos.y;
          const dz0 = v.wz - pivotPos.z;
          // Rotate unbroken fairing downward (+rotation.x) around its leading tip pivotPos
          const ry = pivotPos.y + dy0 * cosT - dz0 * sinT;
          const rz = pivotPos.z + dy0 * sinT + dz0 * cosT;

          // Transform rotated fairing vertex into the deflected flap's own local frame
          tmpP.set(v.wx, ry, rz).sub(flapOrigin).applyQuaternion(invFlapQuat);

          // Any fairing vertex lying beneath the deflected flap must stay strictly below the flap!
          if (tmpP.z >= -0.04) {
            const limitY = v.z0 > 0.25 ? Math.min(-0.05, v.y0 - 0.01) : v.y0 - 0.015;
            if (tmpP.y > limitY) {
              clear = false;
              break;
            }
          }
        }
        if (!clear) break;
      }

      if (clear) hi = mid;
      else lo = mid;
    }

    const intactGeo = buildGeometryFromClipTris(f.tris, {
      localSpace: false,
      invPivotMat,
      flipWinding: f.flipWinding,
      hasNormal: f.hasNormal,
      hasUv: f.hasUv,
      hasFinMask: true,
    });

    hingedFairings.push({
      geometry: intactGeo,
      material: f.material,
      pivotPos,
      droopFactor: hi,
    });
  }

  return { fixedFairings, hingedFairings };
}

/**
 * Reshapes the Airbus A380-800 wing into its iconic real-world gull-wing upward arch
 * with a silky-smooth C2-continuous wing-to-belly fairing transition:
 *  - Uses a clamped C2 natural cubic spline with zero plunge and zero slope discontinuity
 *    at the fuselage wall (|x| = 3.50m) so the wing emerges organically out of the belly fairing;
 *  - Finely subdivides the coarse wing-root & spanwise panels so both the root fillet
 *    and outer arch curve smoothly without flat polygonal kinks;
 *  - Recomputes area-weighted smooth normals across the wing-to-belly junction while
 *    keeping sharp trailing edges & fuselage windows crisp;
 *  - Shifts all 4 engine nacelles & wingtip fences rigidly so circular intakes stay 100% round!
 */
function applyA380WingArch(wrapper, size) {
  wrapper.updateMatrixWorld(true);
  const halfSpan = size.x * 0.5;
  const wingZLim = 18.5; // strictly forward of horizontal stabilizer (z > 20m)

  // Clamped C2 cubic spline solver (dy'(x0) = 0 at fuselage wall, natural at wingtip)
  const buildClampedCubicSpline = (knots, startSlope = 0) => {
    const n = knots.length - 1;
    const xs = knots.map((k) => k[0]);
    const ys = knots.map((k) => k[1]);
    const h = new Array(n);
    for (let i = 0; i < n; i++) h[i] = xs[i + 1] - xs[i];

    const a = new Array(n + 1).fill(0);
    const b = new Array(n + 1).fill(0);
    const c = new Array(n + 1).fill(0);
    const d = new Array(n + 1).fill(0);
    b[0] = 2 * h[0];
    c[0] = h[0];
    d[0] = 6 * ((ys[1] - ys[0]) / h[0] - startSlope);
    for (let i = 1; i < n; i++) {
      a[i] = h[i - 1];
      b[i] = 2 * (h[i - 1] + h[i]);
      c[i] = h[i];
      d[i] = 6 * ((ys[i + 1] - ys[i]) / h[i] - (ys[i] - ys[i - 1]) / h[i - 1]);
    }
    b[n] = 1;
    d[n] = 0;

    for (let i = 1; i <= n; i++) {
      const w = a[i] / b[i - 1];
      b[i] -= w * c[i - 1];
      d[i] -= w * d[i - 1];
    }
    const M = new Array(n + 1).fill(0);
    M[n] = d[n] / b[n];
    for (let i = n - 1; i >= 0; i--) {
      M[i] = (d[i] - c[i] * M[i + 1]) / b[i];
    }

    return (ax) => {
      if (ax <= xs[0]) return { dy: ys[0], slope: 0 };
      if (ax >= xs[n]) return { dy: ys[n], slope: 0 };
      let i = 0;
      while (i < n - 1 && ax > xs[i + 1]) i++;
      const hi = h[i];
      const t0 = xs[i + 1] - ax;
      const t1 = ax - xs[i];
      const dy =
        (M[i] * t0 * t0 * t0 + M[i + 1] * t1 * t1 * t1) / (6 * hi) +
        (ys[i] / hi - (M[i] * hi) / 6) * t0 +
        (ys[i + 1] / hi - (M[i + 1] * hi) / 6) * t1;
      const slope =
        (-M[i] * t0 * t0 + M[i + 1] * t1 * t1) / (2 * hi) +
        (ys[i + 1] - ys[i]) / hi -
        ((M[i + 1] - M[i]) * hi) / 6;
      return { dy, slope };
    };
  };

  // Smooth C2 gull-wing arch profile deltaY(|x|):
  //  - Zero plunge at wing root (3.50..6.20m) so wing flows smoothly out of belly fairing;
  //  - Accelerates smoothly past inboard & outboard engines, then arches gently flatter to tips.
  const evalArch = buildClampedCubicSpline(
    [
      [3.50, 0.00],
      [6.20, 0.14],
      [11.00, 0.58],
      [16.25, 1.12],
      [21.50, 1.58],
      [26.25, 1.80],
      [33.00, 1.58],
      [39.20, 1.22],
    ],
    0.0
  );

  const dyInboardEng = evalArch(16.25).dy;
  const dyOutboardEng = evalArch(26.25).dy;
  const dyTip = evalArch(39.2).dy;

  // Dense spanwise subdivision planes right through the belly-to-wing fillet (3.72..6.2m)
  // and across the full gull-wing arch (intentionally skipping 6.75..7.05m fairing pod!)
  const cutXs = [];
  for (const xAbs of [
    3.72, 4.05, 4.45, 4.95, 5.55, 6.20,
    7.60, 9.20, 11.0, 13.0, 14.8, 16.5,
    18.5, 20.5, 22.8, 25.0, 27.5, 30.2, 33.0, 36.0,
  ]) {
    if (xAbs < halfSpan - 1.2) {
      cutXs.push(xAbs, -xAbs);
    }
  }
  const cutPlanes = cutXs.map((cx) => new THREE.Plane(new THREE.Vector3(1, 0, 0), -cx));

  const meshes = [];
  wrapper.traverse((obj) => {
    if (obj.isMesh && obj.geometry?.attributes?.position) meshes.push(obj);
  });

  const tmpP = new THREE.Vector3();
  const tmpN = new THREE.Vector3();
  const rotAxis = new THREE.Vector3(0, 0, 1);

  for (const mesh of meshes) {
    const geom = mesh.geometry;
    const posAttr = geom.attributes.position;
    const normAttr = geom.attributes.normal || null;
    const uvAttr = geom.attributes.uv || null;
    const idxAttr = geom.index;
    const matWorld = mesh.matrixWorld;
    const invMatWorld = matWorld.clone().invert();
    const normalMat = new THREE.Matrix3().getNormalMatrix(matWorld);
    const invNormalMat = new THREE.Matrix3().getNormalMatrix(invMatWorld);

    const vCount = posAttr.count;
    const verts = new Array(vCount);
    for (let i = 0; i < vCount; i++) {
      const lx = posAttr.getX(i), ly = posAttr.getY(i), lz = posAttr.getZ(i);
      tmpP.set(lx, ly, lz).applyMatrix4(matWorld);
      let lnx = 0, lny = 1, lnz = 0;
      let wnx = 0, wny = 1, wnz = 0;
      if (normAttr) {
        lnx = normAttr.getX(i); lny = normAttr.getY(i); lnz = normAttr.getZ(i);
        tmpN.set(lnx, lny, lnz).applyMatrix3(normalMat).normalize();
        wnx = tmpN.x; wny = tmpN.y; wnz = tmpN.z;
      }
      verts[i] = {
        wp: [tmpP.x, tmpP.y, tmpP.z],
        lp: [lx, ly, lz],
        wn: [wnx, wny, wnz],
        ln: [lnx, lny, lnz],
        uv: uvAttr ? [uvAttr.getX(i), uvAttr.getY(i)] : [0.5, 0.5],
        fm: 0,
      };
    }

    // Stage 1 (BEFORE subdivision): blend hard 35°-65° split-normal creases at the wing-body fillet
    // so spanwise subdivision smoothly Phong-interpolates continuous normals (zero flat-shaded Mach bands!),
    // while the same-hemisphere dot guard keeps the sharp trailing-edge upper/lower split crisp.
    if (normAttr) {
      const weldKey = (wp) =>
        `${Math.round(wp[0] * 500)},${Math.round(wp[1] * 500)},${Math.round(wp[2] * 500)}`;
      const isFilletCorner = (v) => {
        const ax = Math.abs(v.wp[0]);
        return ax >= 3.45 && ax <= 6.20 && v.wp[1] < 7.15 && v.wp[2] > -18.5 && v.wp[2] < 6.5;
      };
      const buckets = new Map();
      for (let i = 0; i < vCount; i++) {
        const v = verts[i];
        if (!isFilletCorner(v)) continue;
        const key = weldKey(v.wp);
        let list = buckets.get(key);
        if (!list) {
          list = [];
          buckets.set(key, list);
        }
        list.push(v);
      }
      for (const list of buckets.values()) {
        if (list.length < 2) continue;
        const origNormals = list.map((v) => v.wn);
        for (let i = 0; i < list.length; i++) {
          const ox = origNormals[i][0], oy = origNormals[i][1], oz = origNormals[i][2];
          let sx = 0, sy = 0, sz = 0;
          for (let j = 0; j < list.length; j++) {
            const nx = origNormals[j][0], ny = origNormals[j][1], nz = origNormals[j][2];
            if (nx * ox + ny * oy + nz * oz > 0.12) {
              sx += nx; sy += ny; sz += nz;
            }
          }
          const len = Math.hypot(sx, sy, sz);
          if (len > 1e-6) {
            tmpN.set(sx / len, sy / len, sz / len);
            list[i].wn = [tmpN.x, tmpN.y, tmpN.z];
            tmpN.applyMatrix3(invNormalMat).normalize();
            list[i].ln = [tmpN.x, tmpN.y, tmpN.z];
          }
        }
      }
    }

    const triCount = idxAttr ? idxAttr.count / 3 : vCount / 3;
    const getIdx = idxAttr ? (k) => idxAttr.getX(k) : (k) => k;

    let workTris = [];
    const untouchedTris = [];

    for (let t = 0; t < triCount; t++) {
      const tri = [verts[getIdx(t * 3)], verts[getIdx(t * 3 + 1)], verts[getIdx(t * 3 + 2)]];
      const maxAbsX = Math.max(Math.abs(tri[0].wp[0]), Math.abs(tri[1].wp[0]), Math.abs(tri[2].wp[0]));
      const minZ = Math.min(tri[0].wp[2], tri[1].wp[2], tri[2].wp[2]);
      const maxY = Math.max(tri[0].wp[1], tri[1].wp[1], tri[2].wp[1]);
      const avgY = (tri[0].wp[1] + tri[1].wp[1] + tri[2].wp[1]) / 3;
      const avgAbsX = (Math.abs(tri[0].wp[0]) + Math.abs(tri[1].wp[0]) + Math.abs(tri[2].wp[0])) / 3;

      const isInboardEng = avgAbsX > 14.1 && avgAbsX < 18.4 && avgY < 5.25 && minZ < -0.5;
      const isOutboardEng = avgAbsX > 23.8 && avgAbsX < 28.4 && avgY < 5.95 && minZ < 3.0;
      const isFlapFairing = avgAbsX > 6.55 && avgAbsX < 7.25 && maxY < 5.05 && minZ > -2.0;
      // Include wing-body fairing fillet (x > 3.55, y < 7.15) & full main wing span, never fuselage window wall
      const isRootOrWing =
        minZ < wingZLim &&
        !isInboardEng &&
        !isOutboardEng &&
        !isFlapFairing &&
        (maxAbsX > 4.4 || (maxAbsX > 3.55 && maxY < 7.15));

      if (isRootOrWing) workTris.push(tri);
      else untouchedTris.push(tri);
    }

    // Stage 2: Subdivide wing-root fillet & main-wing triangles cleanly along spanwise X planes
    for (const plane of cutPlanes) {
      const nextWork = [];
      for (let t = 0; t < workTris.length; t++) {
        const { front, back } = splitPolygonByPlane(workTris[t], plane);
        if (front) triangulateClipPoly(front, nextWork);
        if (back) triangulateClipPoly(back, nextWork);
      }
      workTris = nextWork;
    }

    const allTris = untouchedTris.concat(workTris);

    // Stage 3: Apply smooth C2 gull-wing arch + subtle Karman fillet fill across the root dip
    const deformVert = (v) => {
      const wx = v.wp[0], wy = v.wp[1], wz = v.wp[2];
      const ax = Math.abs(wx);
      if (ax <= 3.50 || wz >= wingZLim) return v;
      // Keep vertical fuselage cabin wall above the belly fairing 100% untouched
      if (ax < 3.85 && wy > 7.10) return v;

      let dy = 0;
      let slope = 0;

      // Rigid vertical shift for all 4 engine nacelles & wingtip fences so circular intakes stay 100% round
      if (ax > 14.1 && ax < 18.4 && wy < 5.35 && wz < -0.5) {
        dy = dyInboardEng;
      } else if (ax > 23.8 && ax < 28.4 && wy < 6.0 && wz < 3.0) {
        dy = dyOutboardEng;
      } else if (ax >= 38.6) {
        dy = dyTip;
      } else {
        const res = evalArch(ax);
        dy = res.dy;
        let dArch = res.slope;

        // Gentle C1 Karman upper-root fillet fill across ax in [3.55, 6.20] to soften the raw -0.30m V-dip at (3.87, 6.14)
        if (ax > 3.55 && ax < 6.20 && wy > 5.25 && wz < 3.2) {
          const u = (ax - 3.55) / (6.20 - 3.55);
          const s = Math.sin(u * Math.PI);
          const bell = s * s; // C1 smooth: 0 value & 0 slope at both boundaries!
          const dBellDx = (2 * s * Math.cos(u * Math.PI) * Math.PI) / (6.20 - 3.55);
          const upperW = clamp((wy - 5.25) / 0.85, 0, 1);
          const zFade = wz > 0.6 ? clamp((3.2 - wz) / 2.6, 0, 1) : 1;
          const amp = 0.14 * upperW * zFade;
          dy += amp * bell;
          dArch += amp * dBellDx;
        }
        slope = wx >= 0 ? dArch : -dArch;
      }

      if (Math.abs(dy) < 1e-6 && Math.abs(slope) < 1e-6) return v;

      tmpP.set(wx, wy + dy, wz).applyMatrix4(invMatWorld);
      let lnx = v.ln[0], lny = v.ln[1], lnz = v.ln[2];
      let wnx = v.wn[0], wny = v.wn[1], wnz = v.wn[2];
      if (normAttr && Math.abs(slope) > 1e-4) {
        const tiltRad = Math.atan(slope);
        tmpN.set(wnx, wny, wnz).applyAxisAngle(rotAxis, tiltRad).normalize();
        wnx = tmpN.x; wny = tmpN.y; wnz = tmpN.z;
        tmpN.applyMatrix3(invNormalMat).normalize();
        lnx = tmpN.x; lny = tmpN.y; lnz = tmpN.z;
      }

      return {
        wp: [wx, wy + dy, wz],
        lp: [tmpP.x, tmpP.y, tmpP.z],
        wn: [wnx, wny, wnz],
        ln: [lnx, lny, lnz],
        uv: v.uv,
        fm: v.fm,
      };
    };

    const deformedTris = new Array(allTris.length);
    for (let t = 0; t < allTris.length; t++) {
      const tr = allTris[t];
      deformedTris[t] = [deformVert(tr[0]), deformVert(tr[1]), deformVert(tr[2])];
    }

    const rebuilt = buildGeometryFromClipTris(deformedTris, {
      localSpace: true,
      hasNormal: !!normAttr,
      hasUv: !!uvAttr,
      hasFinMask: false,
    });
    geom.dispose();
    mesh.geometry = rebuilt;
  }
  wrapper.updateMatrixWorld(true);
}

/**
 * Loads & caches aircraft .glb models, normalizes scale to meters, computes exact
 * surface coordinates & livery-matched skin materials via triangle+UV slicing,
 * mounts flush optical-flare aviation lights, and builds seamless 3D animated
 * aerodynamic control surfaces.
 */
export class AircraftModelLoader {
  constructor() {
    this.loader = new GLTFLoader();
    this.specs = null;
    this.defaultAircraftId = 'B787';
    this.cache = new Map();
    this.colorSampler = new TextureColorSampler();
    this.envMap = null;
    this.tailLightUniforms = {
      uTailLightColor: uniform(new THREE.Color(0xf4f8ff)),
      uTailLightStrength: uniform(0.26),
    };

    this.flareTextures = {
      red: createLightFlareTexture('#fff0f2', 'rgba(255, 32, 48, 0.92)', true),
      green: createLightFlareTexture('#f0fff4', 'rgba(30, 255, 110, 0.92)', true),
      white: createLightFlareTexture('#ffffff', 'rgba(210, 235, 255, 0.88)', true),
      strobe: createLightFlareTexture('#ffffff', 'rgba(220, 245, 255, 0.96)', true),
      warm: createLightFlareTexture('#fffdf5', 'rgba(255, 230, 170, 0.92)', true),
      beam: createBeamGradientTexture(),
    };
  }

  async loadSpecs() {
    if (this.specs) return this.specs;
    const res = await fetch('./aircraft/aircraft_specs.json');
    if (!res.ok) throw new Error(`Failed to load aircraft specs: ${res.status}`);
    const data = await res.json();
    this.specs = data.aircraft;
    this.defaultAircraftId = data.defaultAircraft || 'B787';
    return this.specs;
  }

  getSpec(id) {
    return this.specs?.[id] || this.specs?.[this.defaultAircraftId];
  }

  /** Applies the soft LDR aircraft-only sky reflection map to all loaded aircraft materials. */
  setEnvironmentMap(envMap, rootObjects = []) {
    this.envMap = envMap;
    const applyTo = (obj) => {
      if (!obj) return;
      obj.traverse((child) => {
        if (!child.isMesh || !child.material) return;
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          if (
            m.isMeshStandardMaterial ||
            m.isMeshStandardNodeMaterial ||
            m.isMeshPhysicalMaterial ||
            m.isMeshPhysicalNodeMaterial
          ) {
            m.envMap = envMap;
            m.needsUpdate = true;
          }
        }
      });
    };
    for (const r of rootObjects) applyTo(r);
  }

  /** Updates subtle vertical-stabilizer sky-bounce & night logo-light illumination for all airliners. */
  setTailLighting(colorHexOrColor, strength = 0.26) {
    this.tailLightUniforms.uTailLightColor.value.set(colorHexOrColor);
    this.tailLightUniforms.uTailLightStrength.value = strength;
  }

  _patchTailFinMaterial(material) {
    if (!material) return;
    if (material instanceof TailLitPhysicalNodeMaterial || material instanceof TailLitStandardNodeMaterial) {
      material._tailLightUniforms = this.tailLightUniforms;
    }
  }

  /**
   * Computes a smooth per-vertex vertical-stabilizer mask (0 on fuselage/wings -> 1 on fin)
   * and patches airliner materials with a gentle, irradiance-aware tail lighting lift.
   */
  _applyTailFinLighting(wrapper, size, dorsalY, vFinSkinMat) {
    wrapper.updateMatrixWorld(true);
    const halfLen = size.z * 0.5;
    const finH = Math.max(1.5, size.y - dorsalY);
    const yStart = dorsalY - 0.15;
    const yEnd = dorsalY + Math.max(1.1, finH * 0.18);
    const zStart = halfLen * 0.25;
    const zEnd = halfLen * 0.48;
    const xInner = size.x * 0.04;
    const xOuter = size.x * 0.08;

    const smoothstep = (e0, e1, x) => {
      const t = clamp((x - e0) / Math.max(1e-5, e1 - e0), 0, 1);
      return t * t * (3 - 2 * t);
    };

    const tmp = new THREE.Vector3();
    wrapper.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
      const geom = obj.geometry;
      const pos = geom.attributes.position;
      const mask = new Float32Array(pos.count);
      const matWorld = obj.matrixWorld;
      for (let i = 0; i < pos.count; i++) {
        tmp.fromBufferAttribute(pos, i).applyMatrix4(matWorld);
        const yF = smoothstep(yStart, yEnd, tmp.y);
        if (yF <= 0) continue;
        const zF = smoothstep(zStart, zEnd, tmp.z);
        if (zF <= 0) continue;
        const xF = 1.0 - smoothstep(xInner, xOuter, Math.abs(tmp.x));
        mask[i] = yF * zF * xF;
      }
      geom.setAttribute('aFinMask', new THREE.BufferAttribute(mask, 1));
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        this._patchTailFinMaterial(m);
      }
    });

    if (vFinSkinMat) {
      this._patchTailFinMaterial(vFinSkinMat);
    }
  }

  getAllSpecs() {
    return Object.values(this.specs || {});
  }

  async _loadTemplate(id, useNoLogo = false) {
    const key = `${id}_${useNoLogo ? 'nologo' : 'std'}`;
    if (this.cache.has(key)) return this.cache.get(key);

    const spec = this.getSpec(id);
    const url = './' + (useNoLogo && spec.nologoModelPath ? spec.nologoModelPath : spec.modelPath);

    const promise = (async () => {
      const gltf = await this.loader.loadAsync(url);
      const raw = gltf.scene;

      raw.traverse((obj) => {
        if (obj.isMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
          if (obj.material) {
            const upgradeToClearCoat = (m) => {
              if (!m) return m;
              // Upgrade standard airliner skin to TailLitPhysicalNodeMaterial with authentic aviation ClearCoat lacquer
              let target = m;
              if ((m.isMeshStandardMaterial || m.isMeshPhysicalMaterial) && !m.isNodeMaterial) {
                const phys = new TailLitPhysicalNodeMaterial(
                  {
                    name: m.name,
                    color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
                    map: m.map || null,
                    normalMap: m.normalMap || null,
                    normalScale: m.normalScale ? m.normalScale.clone() : new THREE.Vector2(1, 1),
                    roughnessMap: m.roughnessMap || null,
                    metalnessMap: m.metalnessMap || null,
                    aoMap: m.aoMap || null,
                    aoMapIntensity: m.aoMapIntensity ?? 1,
                    emissive: m.emissive ? m.emissive.clone() : new THREE.Color(0x000000),
                    emissiveMap: m.emissiveMap || null,
                    emissiveIntensity: m.emissiveIntensity ?? 1,
                    transparent: m.transparent,
                    opacity: m.opacity,
                    alphaTest: m.alphaTest,
                    side: m.side,
                    vertexColors: m.vertexColors,
                    roughness: clamp(typeof m.roughness === 'number' ? m.roughness : 0.42, 0.34, 0.56),
                    metalness: clamp(Math.max(typeof m.metalness === 'number' ? m.metalness : 0.08, 0.08), 0.08, 0.22),
                    clearcoat: 0.36,
                    clearcoatRoughness: 0.24,
                    ior: 1.52,
                  },
                  this.tailLightUniforms,
                );
                phys.userData = { ...m.userData };
                m.dispose();
                target = phys;
              } else {
                if (typeof target.roughness === 'number') {
                  target.roughness = clamp(target.roughness, 0.34, 0.56);
                }
                if (typeof target.metalness === 'number') {
                  target.metalness = clamp(Math.max(target.metalness, 0.08), 0.08, 0.22);
                }
              }
              target.envMap = this.envMap;
              target.envMapIntensity = 0.40;
              // Cast shadows from back faces only so curved double-sided fuselages (e.g. A380) never self-shadow ring bands
              target.shadowSide = THREE.BackSide;
              target.needsUpdate = true;
              return target;
            };

            if (Array.isArray(obj.material)) {
              obj.material = obj.material.map(upgradeToClearCoat);
            } else {
              obj.material = upgradeToClearCoat(obj.material);
            }
          }
        }
      });

      const wrapper = new THREE.Group();
      const alignGroup = new THREE.Group();
      const isAirliner = id !== 'EVTOL' && id !== 'drone';
      if (isAirliner) {
        alignGroup.rotation.y = Math.PI / 2;
      }
      alignGroup.add(raw);
      wrapper.add(alignGroup);

      wrapper.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(wrapper);
      const size = new THREE.Vector3();
      box.getSize(size);

      const currentSpan = Math.max(size.x, 0.001);
      const scale = spec.geometry.targetWingspanMeters / currentSpan;
      alignGroup.scale.setScalar(scale);
      wrapper.updateMatrixWorld(true);

      const scaledBox = new THREE.Box3().setFromObject(wrapper);
      const scaledCenter = new THREE.Vector3();
      const scaledSize = new THREE.Vector3();
      scaledBox.getCenter(scaledCenter);
      scaledBox.getSize(scaledSize);

      // Lift airliner body by realistic engine-to-runway ground clearance so y = 0 is the exact tire contact plane
      const groundClearance = isAirliner ? clamp(scaledSize.y * 0.088, 1.0, 1.85) : 0;
      alignGroup.position.set(-scaledCenter.x, -scaledBox.min.y + groundClearance, -scaledCenter.z);
      wrapper.updateMatrixWorld(true);

      // Apply smooth angle-weighted normals across UV seams on A350 (eliminates 467 faceted rib creases!)
      if (id === 'A350') {
        smoothAircraftNormals(wrapper, 44);
      }

      // Apply iconic Airbus A380-800 gull-wing upward arch (steep belly-to-engine rise curving gently to wingtips)
      if (id === 'A380') {
        applyA380WingArch(wrapper, scaledSize);
      }

      // Apply high-resolution real-world airline liveries before UV skin sampling so control surfaces & gear doors match!
      await applyAirlineLivery(wrapper, id, scaledSize, { useNoLogo, envMap: this.envMap });
      wrapper.updateMatrixWorld(true);

      // Detach under-wing flap track fairings ("齿轮盒") FIRST so wing trailing-edge slicing & kink detection
      // measure the pure airfoil cleanly (fixes A350/B787 fairing interference during flap carving!)
      const fairingData = isAirliner
        ? detachFlapTrackFairings(wrapper, scaledSize)
        : { rawFairings: [], maxFairingFrac: 0, rightPylons: [] };

      // Extract exact surface anchors + UV-matched skin materials directly from this clean airframe!
      const geometryData = analyzeAirframeGeometry(
        wrapper,
        scaledSize,
        isAirliner,
        this.colorSampler,
        fairingData,
        this.tailLightUniforms,
      );

      // Apply subtle, smoothly-feathered vertical stabilizer lighting lift across all airliners
      if (isAirliner) {
        this._applyTailFinLighting(wrapper, scaledSize, geometryData.dorsalY, geometryData.surfaces?.materials?.vFinSkinMat);
      }

      // Surgically carve flaps, ailerons, elevators & rudder directly out of GLB meshes (zero ghost duplicate when deflected!)
      const carvedSurfaces =
        isAirliner && geometryData.surfaces
          ? carveControlSurfaces(wrapper, scaledSize, geometryData.surfaces)
          : null;

      // Bind every detached flap-track fairing as ONE unbroken solid body hinged at its leading tip
      // (or mounted directly to flap.pivot if entirely aft of hinge) — zero break, zero poke-through!
      const fairingTemplates =
        isAirliner && fairingData.rawFairings.length > 0
          ? bindContinuousFairingsToFlaps(fairingData.rawFairings, carvedSurfaces?.flaps || [])
          : { fixedFairings: [], hingedFairings: [] };

      return { template: wrapper, size: scaledSize, geometryData, fairingTemplates, carvedSurfaces, isAirliner };
    })();

    this.cache.set(key, promise);
    return promise;
  }

  _createAviationLamp({ position, colorHex, flareTex, lensRadius = 0.14, flareScale = 2.4 }) {
    const group = new THREE.Group();
    group.position.copy(position);

    const bezel = new THREE.Mesh(
      new THREE.CylinderGeometry(lensRadius * 1.25, lensRadius * 1.4, lensRadius * 0.5, 10),
      new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.8, roughness: 0.35 }),
    );
    bezel.rotation.x = Math.PI / 2;
    group.add(bezel);

    const lensMat = new THREE.MeshBasicMaterial({ color: colorHex });
    const lens = new THREE.Mesh(new THREE.SphereGeometry(lensRadius, 10, 8), lensMat);
    group.add(lens);

    const flareMat = new THREE.SpriteMaterial({
      map: flareTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
    });
    const flare = new THREE.Sprite(flareMat);
    flare.scale.set(flareScale, flareScale, 1);
    group.add(flare);

    return { group, lens, flare, flareMat, baseFlareScale: flareScale };
  }

  async createInstance(id, { isNpc = false, useNoLogo = false } = {}) {
    await this.loadSpecs();
    const { template, size, geometryData, fairingTemplates, carvedSurfaces, isAirliner } = await this._loadTemplate(id, useNoLogo);

    const root = new THREE.Group();
    root.name = `Aircraft_${id}${isNpc ? '_NPC' : '_Player'}`;
    root.add(template.clone(true));

    const L = geometryData.lights;
    const lensR = clamp(size.x * 0.0028, 0.06, 0.18);
    const flareS = clamp(size.x * 0.048, 0.85, 3.2);

    // 1. Flush Surface-Anchored Aviation Lights
    const navLeft = this._createAviationLamp({
      position: L.leftNav,
      colorHex: 0xff3040,
      flareTex: this.flareTextures.red,
      lensRadius: lensR,
      flareScale: flareS * 0.95,
    });
    const navRight = this._createAviationLamp({
      position: L.rightNav,
      colorHex: 0x22ff66,
      flareTex: this.flareTextures.green,
      lensRadius: lensR,
      flareScale: flareS * 0.95,
    });
    const tailWhite = this._createAviationLamp({
      position: L.tailWhite,
      colorHex: 0xf8fafc,
      flareTex: this.flareTextures.white,
      lensRadius: lensR * 0.9,
      flareScale: flareS * 0.85,
    });
    const beaconTop = this._createAviationLamp({
      position: L.beaconTop,
      colorHex: 0xff1e2d,
      flareTex: this.flareTextures.red,
      lensRadius: lensR * 1.05,
      flareScale: flareS * 1.35,
    });
    const beaconBot = this._createAviationLamp({
      position: L.beaconBot,
      colorHex: 0xff1e2d,
      flareTex: this.flareTextures.red,
      lensRadius: lensR * 0.95,
      flareScale: flareS * 1.15,
    });
    const strobeL = this._createAviationLamp({
      position: L.leftStrobe,
      colorHex: 0xffffff,
      flareTex: this.flareTextures.strobe,
      lensRadius: lensR * 0.85,
      flareScale: flareS * 1.75,
    });
    const strobeR = this._createAviationLamp({
      position: L.rightStrobe,
      colorHex: 0xffffff,
      flareTex: this.flareTextures.strobe,
      lensRadius: lensR * 0.85,
      flareScale: flareS * 1.75,
    });
    const landL = this._createAviationLamp({
      position: L.landingL,
      colorHex: 0xfff8dc,
      flareTex: this.flareTextures.warm,
      lensRadius: lensR * 1.1,
      flareScale: flareS * 1.3,
    });
    const landR = this._createAviationLamp({
      position: L.landingR,
      colorHex: 0xfff8dc,
      flareTex: this.flareTextures.warm,
      lensRadius: lensR * 1.1,
      flareScale: flareS * 1.3,
    });

    const beamLen = clamp(size.z * 0.85, 16, 48);
    const beamGeo = new THREE.ConeGeometry(beamLen * 0.14, beamLen, 14, 1, true);
    beamGeo.translate(0, -beamLen * 0.5, 0);
    beamGeo.rotateX(Math.PI / 2 + 0.08);
    const beamMat = new THREE.MeshBasicMaterial({
      map: this.flareTextures.beam,
      color: 0xfff6d8,
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const beamL = new THREE.Mesh(beamGeo, beamMat);
    const beamR = new THREE.Mesh(beamGeo, beamMat);
    landL.group.add(beamL);
    landR.group.add(beamR);

    // Real forward runway-illuminating landing SpotLight for player aircraft (active at dusk/night with gear down)
    let landingSpot = null;
    if (!isNpc) {
      landingSpot = new THREE.SpotLight(0xfff5dc, 0, 320, 0.44, 0.65, 1.15);
      landingSpot.position.set(0, Math.max(1.8, size.y * 0.14), -size.z * 0.32);
      landingSpot.target.position.set(0, -4.5, -size.z * 0.32 - 115);
      landingSpot.castShadow = false;
      landingSpot.visible = false;
      root.add(landingSpot);
      root.add(landingSpot.target);
    }

    root.add(
      navLeft.group,
      navRight.group,
      tailWhite.group,
      beaconTop.group,
      beaconBot.group,
      strobeL.group,
      strobeR.group,
      landL.group,
      landR.group,
    );

    // 2. Detailed Multi-Part Retractable Landing Gear (tires, alloy rims, chrome oleo struts, torque links, bogie trucks & doors)
    let gearRig = null;
    if (isAirliner && geometryData.gearMounts) {
      gearRig = buildDetailedLandingGear({
        aircraftId: id,
        size,
        noseAttachY: geometryData.gearMounts.noseAttachY,
        mainAttachY: geometryData.gearMounts.mainAttachY,
        mainAttachZ: geometryData.gearMounts.mainAttachZ,
        skinMaterial: geometryData.surfaces?.materials?.wingSkinMat,
        warmFlareTex: this.flareTextures.warm,
      });
      root.add(gearRig.root);
    }

    // 3. Seamless Skin-Matched 3D Animated Aerodynamic Control Surfaces + Articulating Flap Track Fairings
    let controlRig = null;
    if (isAirliner && geometryData.surfaces) {
      controlRig = this._buildControlSurfaces(root, size, geometryData.surfaces, fairingTemplates, carvedSurfaces);
    }

    // 3b. High-precision 3D exterior hardware & spinning Rolls-Royce Trent XWB turbofans for A350-900
    let a350Details = null;
    if (id === 'A350' && !isNpc) {
      a350Details = attachA350PrecisionDetails(root, size, this.envMap);
    }

    // 4. Soft Ground-Hugging Contact AO Shadow (grounds tires, engines & belly onto the runway)
    let contactShadow = null;
    if (!isNpc) {
      if (!this._contactShadowTexAirliner) {
        this._contactShadowTexAirliner = createContactShadowTexture(true);
        this._contactShadowTexCompact = createContactShadowTexture(false);
      }
      const csTex = isAirliner ? this._contactShadowTexAirliner : this._contactShadowTexCompact;
      const csW = size.x * 1.12;
      const csL = size.z * 1.14;
      const csGeo = new THREE.PlaneGeometry(csW, csL);
      csGeo.rotateX(-Math.PI / 2);
      const csMat = new THREE.MeshBasicMaterial({
        map: csTex,
        transparent: true,
        opacity: 0.68,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      });
      const csMesh = new THREE.Mesh(csGeo, csMat);
      csMesh.position.set(0, 0.05, 0);
      csMesh.renderOrder = 1;
      root.add(csMesh);
      contactShadow = { mesh: csMesh, mat: csMat };
    }

    root.userData.aircraftLights = {
      navLeft,
      navRight,
      tailWhite,
      beaconTop,
      beaconBot,
      strobeL,
      strobeR,
      landL,
      landR,
      beamL,
      beamR,
      landingSpot,
      phaseOffset: Math.random() * 6.28,
    };
    root.userData.gearRig = gearRig;
    root.userData.controlRig = controlRig;
    root.userData.a350Details = a350Details;
    root.userData.contactShadow = contactShadow;
    root.userData.size = size;

    // Bind current aircraft-only reflection map to newly created instance (including landing gear & control surfaces)
    if (this.envMap) {
      this.setEnvironmentMap(this.envMap, [root]);
    }

    return root;
  }

  _buildControlSurfaces(root, size, S, fairingTemplates = [], carvedSurfaces = null) {
    const surfaceGroup = new THREE.Group();
    surfaceGroup.name = 'AeroControlSurfaces';

    // Exact skin materials sampled from the aircraft's own GLB baseColorTexture + roughness/metalness!
    const { wingSkinMat, hStabSkinMat, vFinSkinMat } = S.materials;

    // Subtle shadowed recess well only revealed when spoilers actually lift open (also used for hinge spar coves)
    const spoilerWellMat = new THREE.MeshStandardMaterial({
      color: wingSkinMat.color.clone().multiplyScalar(0.28),
      roughness: 0.82,
      metalness: 0.10,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });

    /**
     * Instantiates a surgically carved GLB control surface inside its exact hinge pivot,
     * paired with a hidden-at-neutral rounded leading-edge nose fairing + recessed spar cove wall
     * so deflecting the surface reveals realistic sealed structure with zero see-through slit.
     */
    const instantiateCarvedSurface = (entry, noseMat, isVertical = false) => {
      const { frame, parts, thickIn, thickOut, slideBack, dropDown } = entry;
      const pivot = new THREE.Group();
      pivot.position.copy(frame.basePos);
      pivot.quaternion.copy(frame.baseQuat);

      for (const pt of parts) {
        const m = new THREE.Mesh(pt.geometry, pt.material);
        m.castShadow = true;
        m.receiveShadow = true;
        pivot.add(m);
      }

      // Mount flap-slaved movable aft canoe fairing ("beaver tail") directly inside flap.pivot
      // so it translates aft and pitches down in 100% rigid lockstep with the flap (zero poke-through!)
      for (const af of entry.attachedFairings || []) {
        const fm = new THREE.Mesh(af.geometry, af.material);
        fm.castShadow = true;
        fm.receiveShadow = true;
        pivot.add(fm);
      }
      const aftFairingCapMeshes = [];
      for (const capGeo of entry.fairingCaps || []) {
        const cm = new THREE.Mesh(capGeo, spoilerWellMat);
        cm.visible = false;
        pivot.add(cm);
        aftFairingCapMeshes.push(cm);
      }

      // Subtle rounded leading-edge cylinder tucked along the hinge line (only visible when deflected)
      const r0 = Math.max(0.03, thickIn * 0.42);
      const r1 = Math.max(0.025, thickOut * 0.42);
      const noseLen = Math.max(0.15, frame.spanLen - 0.04);
      const noseGeo = new THREE.CylinderGeometry(r1, r0, noseLen, 8, 1);
      if (isVertical) {
        noseGeo.translate(0, frame.spanLen * 0.5, 0.01);
        const nVerts = noseGeo.attributes.position.count;
        noseGeo.setAttribute('aFinMask', new THREE.BufferAttribute(new Float32Array(nVerts).fill(1.0), 1));
      } else {
        noseGeo.rotateZ(-Math.PI / 2);
        noseGeo.translate(frame.spanLen * 0.5, 0, 0.01);
      }
      const noseMesh = new THREE.Mesh(noseGeo, noseMat);
      noseMesh.visible = false;
      pivot.add(noseMesh);

      // Recessed dark fixed spar cove wall right behind the cut edge (only visible when deflected)
      const covePivot = new THREE.Group();
      covePivot.position.copy(frame.basePos);
      covePivot.quaternion.copy(frame.baseQuat);
      const coveThick = Math.max(0.04, (thickIn + thickOut) * 0.38);
      const coveGeo = isVertical
        ? new THREE.BoxGeometry(coveThick, noseLen, 0.03)
        : new THREE.BoxGeometry(noseLen, coveThick, 0.03);
      if (isVertical) coveGeo.translate(0, frame.spanLen * 0.5, -0.025);
      else coveGeo.translate(frame.spanLen * 0.5, 0, -0.025);
      const coveMesh = new THREE.Mesh(coveGeo, spoilerWellMat);
      coveMesh.visible = false;
      covePivot.add(coveMesh);
      surfaceGroup.add(covePivot);

      surfaceGroup.add(pivot);
      return {
        pivot,
        basePos: frame.basePos.clone(),
        baseQuat: frame.baseQuat.clone(),
        zAxis: frame.zAxis.clone(),
        yAxis: frame.yAxis.clone(),
        slideBack,
        dropDown,
        carved: true,
        noseMesh,
        coveMesh,
        aftFairingCapMeshes,
      };
    };

    const rig = {
      flaps: [],
      fairings: [],
      spoilersL: [],
      spoilersR: [],
      spoilerWellsL: [],
      spoilerWellsR: [],
      aileronL: null,
      aileronR: null,
      elevators: [],
      rudder: null,
      reversers: [],
    };

    // Mount any unmatched fallback fairings rigidly to the wing
    for (const ff of fairingTemplates?.fixedFairings || []) {
      const fMesh = new THREE.Mesh(ff.geometry, ff.material);
      fMesh.castShadow = true;
      fMesh.receiveShadow = true;
      surfaceGroup.add(fMesh);
    }
    // Mount continuous 1-piece front-pivoted flap-track fairings (leading tip stays glued to wing underside!)
    for (const hf of fairingTemplates?.hingedFairings || []) {
      const fPivot = new THREE.Group();
      fPivot.position.copy(hf.pivotPos);
      const fMesh = new THREE.Mesh(hf.geometry, hf.material);
      fMesh.castShadow = true;
      fMesh.receiveShadow = true;
      fPivot.add(fMesh);
      surfaceGroup.add(fPivot);
      rig.fairings.push({ pivot: fPivot, droopFactor: hf.droopFactor });
    }

    const mirrorX = (v) => new THREE.Vector3(-v.x, v.y, v.z);

    // --- A. FLAPS (carved directly from GLB wing trailing edge; fallback to cambered airfoil if empty) ---
    if (carvedSurfaces?.flaps?.length > 0) {
      for (const flEntry of carvedSurfaces.flaps) {
        rig.flaps.push(instantiateCarvedSurface(flEntry, wingSkinMat, false));
      }
    } else {
      const flapSegList =
        S.flapSegments && S.flapSegments.length > 0
          ? S.flapSegments
          : S.flapIn && S.flapOut
            ? [{ inSlice: S.flapIn, outSlice: S.flapOut }]
            : [];

      for (const seg of flapSegList) {
        const sIn = seg.inSlice;
        const sOut = seg.outSlice;
        if (!sIn || !sOut) continue;

        const fChordIn = clamp(sIn.chord * 0.25, 0.65, 2.85);
        const fChordOut = clamp(sOut.chord * 0.25, 0.52, 2.05);
        const fThickIn = clamp(fChordIn * 0.115, 0.11, 0.32);
        const fThickOut = clamp(fChordOut * 0.115, 0.085, 0.24);

        const hInR = new THREE.Vector3(sIn.x, sIn.yTE - fThickIn * 0.16, sIn.zTE - fChordIn * 0.92);
        const hOutR = new THREE.Vector3(sOut.x, sOut.yTE - fThickOut * 0.16, sOut.zTE - fChordOut * 0.92);

        const flapR = createCamberedFlapSurface({
          hIn: hInR,
          hOut: hOutR,
          chordIn: fChordIn,
          chordOut: fChordOut,
          thickIn: fThickIn,
          thickOut: fThickOut,
          material: wingSkinMat,
        });
        const flapL = createCamberedFlapSurface({
          hIn: mirrorX(hInR),
          hOut: mirrorX(hOutR),
          chordIn: fChordIn,
          chordOut: fChordOut,
          thickIn: fThickIn,
          thickOut: fThickOut,
          material: wingSkinMat,
        });
        flapR.pivot.visible = false;
        flapL.pivot.visible = false;
        surfaceGroup.add(flapR.pivot, flapL.pivot);
        rig.flaps.push(flapR, flapL);
      }
    }

    if (S.flapIn && S.flapOut) {
      // --- B. SPOILERS / SPEEDBRAKES (exact wingSkinMat, recessed flush & invisible well when closed) ---
      const spSegments = [
        [0.08, 0.48],
        [0.54, 0.94],
      ];
      for (const [t0, t1] of spSegments) {
        const x0 = THREE.MathUtils.lerp(S.flapIn.x, S.flapOut.x, t0);
        const x1 = THREE.MathUtils.lerp(S.flapIn.x, S.flapOut.x, t1);
        const zH0 = THREE.MathUtils.lerp(S.flapIn.zLE + S.flapIn.chord * 0.56, S.flapOut.zLE + S.flapOut.chord * 0.56, t0);
        const zH1 = THREE.MathUtils.lerp(S.flapIn.zLE + S.flapIn.chord * 0.56, S.flapOut.zLE + S.flapOut.chord * 0.56, t1);
        const y0 = THREE.MathUtils.lerp(S.flapIn.ySpoilerTop, S.flapOut.ySpoilerTop, t0) - 0.01;
        const y1 = THREE.MathUtils.lerp(S.flapIn.ySpoilerTop, S.flapOut.ySpoilerTop, t1) - 0.01;
        const c0 = THREE.MathUtils.lerp(S.flapIn.chord, S.flapOut.chord, t0) * 0.19;
        const c1 = THREE.MathUtils.lerp(S.flapIn.chord, S.flapOut.chord, t1) * 0.19;

        const spInR = new THREE.Vector3(x0, y0, zH0);
        const spOutR = new THREE.Vector3(x1, y1, zH1);

        const wellR = createHingedSurface({
          hIn: spInR.clone().add(new THREE.Vector3(0, 0.015, 0)),
          hOut: spOutR.clone().add(new THREE.Vector3(0, 0.015, 0)),
          chordIn: c0 * 0.94,
          chordOut: c1 * 0.94,
          thickIn: 0.02,
          thickOut: 0.02,
          material: spoilerWellMat,
        });
        const wellL = createHingedSurface({
          hIn: mirrorX(spInR).add(new THREE.Vector3(0, 0.015, 0)),
          hOut: mirrorX(spOutR).add(new THREE.Vector3(0, 0.015, 0)),
          chordIn: c0 * 0.94,
          chordOut: c1 * 0.94,
          thickIn: 0.02,
          thickOut: 0.02,
          material: spoilerWellMat,
        });
        wellR.pivot.visible = false;
        wellL.pivot.visible = false;
        surfaceGroup.add(wellR.pivot, wellL.pivot);
        rig.spoilerWellsR.push(wellR.pivot);
        rig.spoilerWellsL.push(wellL.pivot);

        const spR = createHingedSurface({
          hIn: spInR,
          hOut: spOutR,
          chordIn: c0,
          chordOut: c1,
          thickIn: 0.06,
          thickOut: 0.05,
          material: wingSkinMat,
        });
        const spL = createHingedSurface({
          hIn: mirrorX(spInR),
          hOut: mirrorX(spOutR),
          chordIn: c0,
          chordOut: c1,
          thickIn: 0.06,
          thickOut: 0.05,
          material: wingSkinMat,
        });
        spR.pivot.visible = false;
        spL.pivot.visible = false;
        surfaceGroup.add(spR.pivot, spL.pivot);
        rig.spoilersR.push(spR);
        rig.spoilersL.push(spL);
      }
    }

    // --- C. AILERONS (carved directly from GLB outer wing TE) ---
    if (carvedSurfaces?.aileronR && carvedSurfaces?.aileronL) {
      rig.aileronR = instantiateCarvedSurface(carvedSurfaces.aileronR, wingSkinMat, false);
      rig.aileronL = instantiateCarvedSurface(carvedSurfaces.aileronL, wingSkinMat, false);
    } else if (S.ailIn && S.ailOut) {
      const aChordIn = clamp(S.ailIn.chord * 0.27, 0.5, 1.75);
      const aChordOut = clamp(S.ailOut.chord * 0.27, 0.4, 1.2);
      const aThick = clamp(size.x * 0.0045, 0.1, 0.22);

      const hInR = new THREE.Vector3(S.ailIn.x, S.ailIn.yTE, S.ailIn.zTE - aChordIn * 0.92);
      const hOutR = new THREE.Vector3(S.ailOut.x, S.ailOut.yTE, S.ailOut.zTE - aChordOut * 0.92);

      rig.aileronR = createHingedSurface({
        hIn: hInR,
        hOut: hOutR,
        chordIn: aChordIn,
        chordOut: aChordOut,
        thickIn: aThick,
        thickOut: aThick * 0.72,
        material: wingSkinMat,
      });
      rig.aileronL = createHingedSurface({
        hIn: mirrorX(hInR),
        hOut: mirrorX(hOutR),
        chordIn: aChordIn,
        chordOut: aChordOut,
        thickIn: aThick,
        thickOut: aThick * 0.72,
        material: wingSkinMat,
      });
      rig.aileronR.pivot.visible = false;
      rig.aileronL.pivot.visible = false;
      surfaceGroup.add(rig.aileronR.pivot, rig.aileronL.pivot);
    }

    // --- D. ELEVATORS (carved directly from GLB horizontal stabilizer TE) ---
    if (carvedSurfaces?.elevators?.length > 0) {
      for (const elEntry of carvedSurfaces.elevators) {
        rig.elevators.push(instantiateCarvedSurface(elEntry, hStabSkinMat, false));
      }
    } else if (S.elevIn && S.elevOut) {
      const eChordIn = clamp(S.elevIn.chord * 0.29, 0.6, 1.85);
      const eChordOut = clamp(S.elevOut.chord * 0.29, 0.42, 1.15);
      const eThick = clamp(size.x * 0.0045, 0.1, 0.22);

      const hInR = new THREE.Vector3(S.elevIn.x, S.elevIn.yTE, S.elevIn.zTE - eChordIn * 0.92);
      const hOutR = new THREE.Vector3(S.elevOut.x, S.elevOut.yTE, S.elevOut.zTE - eChordOut * 0.92);

      const elevR = createHingedSurface({
        hIn: hInR,
        hOut: hOutR,
        chordIn: eChordIn,
        chordOut: eChordOut,
        thickIn: eThick,
        thickOut: eThick * 0.7,
        material: hStabSkinMat,
      });
      const elevL = createHingedSurface({
        hIn: mirrorX(hInR),
        hOut: mirrorX(hOutR),
        chordIn: eChordIn,
        chordOut: eChordOut,
        thickIn: eThick,
        thickOut: eThick * 0.7,
        material: hStabSkinMat,
      });
      elevR.pivot.visible = false;
      elevL.pivot.visible = false;
      surfaceGroup.add(elevR.pivot, elevL.pivot);
      rig.elevators.push(elevR, elevL);
    }

    // --- E. RUDDER (carved directly from GLB vertical stabilizer TE, preserving exact tail livery!) ---
    if (carvedSurfaces?.rudder) {
      rig.rudder = instantiateCarvedSurface(carvedSurfaces.rudder, vFinSkinMat, true);
    } else if (S.rudderBot && S.rudderTop) {
      const rChordBot = clamp(S.rudderBot.chord * 0.30, 0.85, 2.4);
      const rChordTop = clamp(S.rudderTop.chord * 0.30, 0.5, 1.4);
      const rThickBot = clamp(size.x * 0.0055, 0.14, 0.32);

      const hBot = new THREE.Vector3(0, S.rudderBot.y, S.rudderBot.zTE - rChordBot * 0.90);
      const hTop = new THREE.Vector3(0, S.rudderTop.y, S.rudderTop.zTE - rChordTop * 0.90);

      rig.rudder = createRudderSurface({
        hBot,
        hTop,
        chordBot: rChordBot,
        chordTop: rChordTop,
        thickBot: rThickBot,
        thickTop: rThickBot * 0.65,
        material: vFinSkinMat,
      });
      rig.rudder.pivot.visible = false;
      surfaceGroup.add(rig.rudder.pivot);
    }

    // --- F. ENGINE THRUST REVERSER SLEEVES ---
    if (S.enginePosL && S.enginePosR) {
      const engR = clamp(size.x * 0.028, 0.85, 2.0);
      const sleeveLen = engR * 1.15;
      const sleeveGeo = new THREE.CylinderGeometry(engR * 1.03, engR * 0.91, sleeveLen, 16, 1, true);
      sleeveGeo.rotateX(Math.PI / 2);
      const sleeveMat = new THREE.MeshStandardMaterial({
        color: wingSkinMat.color.clone(),
        roughness: wingSkinMat.roughness,
        metalness: wingSkinMat.metalness,
        side: THREE.DoubleSide,
      });
      const cascadeGeo = new THREE.CylinderGeometry(engR * 0.93, engR * 0.93, sleeveLen * 0.6, 16, 1, true);
      cascadeGeo.rotateX(Math.PI / 2);
      const cascadeMat = new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        emissive: 0x7c2d12,
        emissiveIntensity: 0.35,
        roughness: 0.72,
        side: THREE.DoubleSide,
      });

      for (const pos of [S.enginePosL, S.enginePosR]) {
        const revWrap = new THREE.Group();
        revWrap.position.copy(pos);
        const cascade = new THREE.Mesh(cascadeGeo, cascadeMat);
        cascade.position.z = sleeveLen * 0.35;
        cascade.visible = false;
        const sleeve = new THREE.Mesh(sleeveGeo, sleeveMat);
        sleeve.position.z = sleeveLen * 0.35;
        sleeve.visible = false;
        revWrap.add(cascade, sleeve);
        surfaceGroup.add(revWrap);
        rig.reversers.push({ wrap: revWrap, cascade, sleeve, baseZ: sleeveLen * 0.35, slideDist: sleeveLen * 0.68 });
      }
    }

    root.add(surfaceGroup);
    return rig;
  }

  /**
   * Animates flush optical aviation lights, landing gear, and all 3D aerodynamic control surfaces.
   * Surfaces seamlessly tuck into the original wing/tail skin at neutral (0°) and reveal cleanly when deflected.
   */
  static updateVisuals(
    mesh,
    elapsedSec,
    {
      dt = 0.016,
      gearPos = 1,
      groundSpeedMs = 0,
      onGround = true,
      lightsBoost = false,
      flapAngleDeg = 0,
      speedbrakePos = 0,
      ctrlPitch = 0,
      ctrlRoll = 0,
      ctrlYaw = 0,
      reversePos = 0,
      aglM = 0,
      enableLandingSpot = true,
      n1Pct = 22,
    } = {},
  ) {
    // 1. Flush optical lights & beacons
    const info = mesh?.userData?.aircraftLights;
    if (info) {
      const t = elapsedSec + info.phaseOffset;
      const beaconCycle = t % 1.25;
      const beaconFlash = beaconCycle < 0.14 ? Math.sin((beaconCycle / 0.14) * Math.PI) : 0;

      const strobeCycle = t % 1.45;
      const strobeOn =
        (strobeCycle > 0.0 && strobeCycle < 0.065) ||
        (strobeCycle > 0.14 && strobeCycle < 0.205);

      const envBoost = lightsBoost ? 1.35 : 0.72;

      info.navLeft.flareMat.opacity = 0.75 * envBoost;
      info.navRight.flareMat.opacity = 0.75 * envBoost;
      info.tailWhite.flareMat.opacity = 0.68 * envBoost;

      info.beaconTop.flare.visible = beaconFlash > 0.05;
      info.beaconBot.flare.visible = beaconFlash > 0.05;
      info.beaconTop.flareMat.opacity = beaconFlash * 0.95;
      info.beaconBot.flareMat.opacity = beaconFlash * 0.85;
      const bScale = info.beaconTop.baseFlareScale * (0.65 + beaconFlash * 0.6);
      info.beaconTop.flare.scale.set(bScale, bScale, 1);
      info.beaconBot.flare.scale.set(bScale * 0.85, bScale * 0.85, 1);

      info.strobeL.flare.visible = strobeOn;
      info.strobeR.flare.visible = strobeOn;
      info.strobeL.lens.visible = true;
      info.strobeR.lens.visible = true;

      const showLanding = gearPos > 0.55;
      info.landL.flare.visible = showLanding;
      info.landR.flare.visible = showLanding;
      info.landL.flareMat.opacity = showLanding ? (lightsBoost ? 0.95 : 0.45) : 0;
      info.landR.flareMat.opacity = showLanding ? (lightsBoost ? 0.95 : 0.45) : 0;
      info.beamL.visible = showLanding && lightsBoost;
      info.beamR.visible = showLanding && lightsBoost;
      if (info.landingSpot) {
        const spotOn = showLanding && lightsBoost && enableLandingSpot && aglM < 130;
        info.landingSpot.visible = spotOn;
        if (spotOn) {
          const altAtten = clamp(1 - aglM / 130, 0.15, 1.0);
          info.landingSpot.intensity = 120 * altAtten;
        }
      }
    }

    // 1b. Update detailed retractable landing gear (doors, folding legs, nose steering, bogie tilt, wheel spin)
    if (mesh?.userData?.gearRig) {
      updateDetailedLandingGear(mesh.userData.gearRig, dt, {
        gearPos,
        groundSpeedMs,
        onGround,
        ctrlYaw,
        lightsBoost,
      });
    }

    // 1c. Animate spinning 3D Rolls-Royce Trent XWB fan blades on A350
    if (mesh?.userData?.a350Details) {
      updateA350PrecisionDetails(mesh.userData.a350Details, dt, n1Pct);
    }

    // 1d. Keep soft ground-hugging Contact AO shadow flush on the tarmac (even during takeoff pitch/bank) & fade smoothly with AGL
    const cs = mesh?.userData?.contactShadow;
    if (cs) {
      const safeAgl = Math.max(0, aglM);
      if (safeAgl > 24) {
        cs.mesh.visible = false;
      } else {
        cs.mesh.visible = true;
        const heightFade = Math.pow(clamp(1 - safeAgl / 22, 0, 1), 1.55);
        const maxOp = lightsBoost ? 0.46 : 0.68;
        cs.mat.opacity = maxOp * heightFade;
        const spread = 1.0 + clamp(safeAgl / 22, 0, 1) * 0.42;
        cs.mesh.scale.set(spread, 1, spread);

        // Counter-rotate pitch & roll so decal remains 100% level on the ground aligned with aircraft heading
        _csFwd.set(0, 0, -1).applyQuaternion(mesh.quaternion);
        const yaw = Math.atan2(-_csFwd.x, -_csFwd.z);
        _csYawQuat.setFromAxisAngle(_csUp, yaw);
        _csInvParentQuat.copy(mesh.quaternion).invert();
        cs.mesh.quaternion.copy(_csInvParentQuat).multiply(_csYawQuat);
        cs.mesh.position.set(0, -safeAgl + 0.055, 0).applyQuaternion(_csInvParentQuat);
      }
    }

    // 2. Seamless skin-matched 3D aerodynamic control surfaces
    const rig = mesh?.userData?.controlRig;
    if (!rig) return;

    const rotXQuat = new THREE.Quaternion();
    const rotYQuat = new THREE.Quaternion();
    const axisX = new THREE.Vector3(1, 0, 0);
    const axisY = new THREE.Vector3(0, 1, 0);

    // Flaps: carved surfaces stay permanently visible (0° fits seamlessly into wing; >0.5° slides aft & droops!)
    const flapActive = flapAngleDeg > 0.5;
    const flapFrac = clamp(flapAngleDeg / 40, 0, 1);
    const flapRad = clamp(flapAngleDeg, 0, 42) * DEG2RAD;
    for (const fl of rig.flaps) {
      fl.pivot.visible = fl.carved ? true : flapActive;
      if (fl.noseMesh) fl.noseMesh.visible = flapActive;
      if (fl.coveMesh) fl.coveMesh.visible = flapActive;
      if (fl.aftFairingCapMeshes) {
        for (const cm of fl.aftFairingCapMeshes) cm.visible = flapActive;
      }
      if (flapActive) {
        rotXQuat.setFromAxisAngle(axisX, flapRad);
        fl.pivot.quaternion.copy(fl.baseQuat).multiply(rotXQuat);
        const slideBack = typeof fl.slideBack === 'number' ? fl.slideBack : 0.92;
        const dropDown = typeof fl.dropDown === 'number' ? fl.dropDown : 0.18;
        fl.pivot.position
          .copy(fl.basePos)
          .addScaledVector(fl.zAxis, flapFrac * slideBack)
          .addScaledVector(fl.yAxis, -flapFrac * dropDown);
      } else if (fl.carved) {
        fl.pivot.quaternion.copy(fl.baseQuat);
        fl.pivot.position.copy(fl.basePos);
      }
    }

    // Continuous 1-piece front-pivoted flap-track fairings: leading tip stays glued flush to wing
    // underside while the entire unbroken fairing swings downward with exact clearance below the flap!
    for (const fa of rig.fairings || []) {
      fa.pivot.rotation.x = flapRad * fa.droopFactor;
    }

    // Spoilers / Speedbrakes: completely flush/hidden when closed, lift cleanly when deployed or roll-assisted
    const baseSpDeg = clamp(speedbrakePos, 0, 1) * 52;
    const spDegR = Math.min(58, baseSpDeg + Math.max(0, ctrlRoll) * 18);
    const spDegL = Math.min(58, baseSpDeg + Math.max(0, -ctrlRoll) * 18);
    const spRadR = -spDegR * DEG2RAD;
    const spRadL = -spDegL * DEG2RAD;

    for (let i = 0; i < rig.spoilersR.length; i++) {
      const openR = spDegR > 1.0;
      rig.spoilersR[i].pivot.visible = openR;
      rig.spoilerWellsR[i].visible = openR;
      if (openR) {
        rotXQuat.setFromAxisAngle(axisX, spRadR);
        rig.spoilersR[i].pivot.quaternion.copy(rig.spoilersR[i].baseQuat).multiply(rotXQuat);
      }
    }
    for (let i = 0; i < rig.spoilersL.length; i++) {
      const openL = spDegL > 1.0;
      rig.spoilersL[i].pivot.visible = openL;
      rig.spoilerWellsL[i].visible = openL;
      if (openL) {
        rotXQuat.setFromAxisAngle(axisX, spRadL);
        rig.spoilersL[i].pivot.quaternion.copy(rig.spoilersL[i].baseQuat).multiply(rotXQuat);
      }
    }

    // Ailerons: carved surfaces stay permanently visible & deflect cleanly with zero static ghost behind them
    const ailActive = Math.abs(ctrlRoll) > 0.03;
    const ailAngle = clamp(ctrlRoll, -1, 1) * 28 * DEG2RAD;
    if (rig.aileronR) {
      rig.aileronR.pivot.visible = rig.aileronR.carved ? true : ailActive;
      if (rig.aileronR.noseMesh) rig.aileronR.noseMesh.visible = ailActive;
      if (rig.aileronR.coveMesh) rig.aileronR.coveMesh.visible = ailActive;
      if (ailActive) {
        rotXQuat.setFromAxisAngle(axisX, -ailAngle);
        rig.aileronR.pivot.quaternion.copy(rig.aileronR.baseQuat).multiply(rotXQuat);
      } else if (rig.aileronR.carved) {
        rig.aileronR.pivot.quaternion.copy(rig.aileronR.baseQuat);
      }
    }
    if (rig.aileronL) {
      rig.aileronL.pivot.visible = rig.aileronL.carved ? true : ailActive;
      if (rig.aileronL.noseMesh) rig.aileronL.noseMesh.visible = ailActive;
      if (rig.aileronL.coveMesh) rig.aileronL.coveMesh.visible = ailActive;
      if (ailActive) {
        rotXQuat.setFromAxisAngle(axisX, ailAngle);
        rig.aileronL.pivot.quaternion.copy(rig.aileronL.baseQuat).multiply(rotXQuat);
      } else if (rig.aileronL.carved) {
        rig.aileronL.pivot.quaternion.copy(rig.aileronL.baseQuat);
      }
    }

    // Elevators: carved surfaces stay permanently visible & pitch cleanly with zero static ghost behind them
    const elevActive = Math.abs(ctrlPitch) > 0.03;
    const elevAngle = -clamp(ctrlPitch, -1, 1) * 26 * DEG2RAD;
    for (const el of rig.elevators) {
      el.pivot.visible = el.carved ? true : elevActive;
      if (el.noseMesh) el.noseMesh.visible = elevActive;
      if (el.coveMesh) el.coveMesh.visible = elevActive;
      if (elevActive) {
        rotXQuat.setFromAxisAngle(axisX, elevAngle);
        el.pivot.quaternion.copy(el.baseQuat).multiply(rotXQuat);
      } else if (el.carved) {
        el.pivot.quaternion.copy(el.baseQuat);
      }
    }

    // Rudder: carved surface stays permanently visible & swings cleanly with exact tail livery & zero static ghost
    if (rig.rudder) {
      const rudActive = Math.abs(ctrlYaw) > 0.03;
      rig.rudder.pivot.visible = rig.rudder.carved ? true : rudActive;
      if (rig.rudder.noseMesh) rig.rudder.noseMesh.visible = rudActive;
      if (rig.rudder.coveMesh) rig.rudder.coveMesh.visible = rudActive;
      if (rudActive) {
        const rudderAngle = clamp(ctrlYaw, -1, 1) * 28 * DEG2RAD;
        rotYQuat.setFromAxisAngle(axisY, rudderAngle);
        rig.rudder.pivot.quaternion.copy(rig.rudder.baseQuat).multiply(rotYQuat);
      } else if (rig.rudder.carved) {
        rig.rudder.pivot.quaternion.copy(rig.rudder.baseQuat);
      }
    }

    // Engine Thrust Reverser translating cowls
    const revFrac = clamp(reversePos, 0, 1);
    for (const rv of rig.reversers) {
      const active = revFrac > 0.03;
      rv.cascade.visible = active;
      rv.sleeve.visible = active;
      if (active) {
        rv.sleeve.position.z = rv.baseZ + revFrac * rv.slideDist;
      }
    }
  }
}
