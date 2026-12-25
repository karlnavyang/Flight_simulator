import * as THREE from 'three/webgpu';

/**
 * GPU Geometry Clipmap Mesh Builder (Losasso & Hoppe / CDLOD continuous morphing).
 *
 * Constructs 6 tiny static grid geometries (shared across all nested clipmap rings):
 *  - innerBlock : solid N x N grid for Ring 0
 *  - hollowRing : outer N x N ring minus (N/2 + 1) x (N/2 + 1) central hole for Rings 1..L_max
 *  - trims[0..3]: 4 exact 1-cell-wide L-shaped filler strips matching (remX, remZ) in {0,1}^2
 *
 * Mathematical guarantees:
 *  - Every ring L snaps its origin to multiples of 2 * cellSize(L) = cellSize(L + 1).
 *  - k_L = floor(focus / cellSize(L + 1)), rem_L = k_L - 2 * k_{L + 1} is strictly 0 or 1.
 *  - Every quad uses consistent SW -> NE diagonal triangulation (+Y up winding).
 *  - Each vertex carries integer grid coords in `position` (ix, 0, iz) and coarse-grid parity
 *    in `aMorph` (ix & 1, iz & 1). As morph -> 1.0 near a ring's outer border, odd vertices
 *    slide monotonically to (ix - oddX, iz - oddZ), collapsing 3 of every 4 fine quads to zero
 *    area and expanding the 4th to the exact coarse parent quad -> ZERO cracks, ZERO T-junctions,
 *    ZERO flipped triangles, ZERO popping.
 */

function buildQuadGridGeometry(quadList) {
  const vertIndexMap = new Map();
  const positions = [];
  const normals = [];
  const morphs = [];
  const indices = [];

  const getOrAddVertex = (ix, iz) => {
    const key = `${ix},${iz}`;
    let idx = vertIndexMap.get(key);
    if (idx !== undefined) return idx;

    idx = positions.length / 3;
    vertIndexMap.set(key, idx);
    positions.push(ix, 0, iz);
    normals.push(0, 1, 0);
    // Two's complement bit-0 parity works identically for positive and negative integers:
    // e.g. (-3 & 1) === 1 -> morphs to -4 (even); (+3 & 1) === 1 -> morphs to +2 (even).
    morphs.push(ix & 1, iz & 1);
    return idx;
  };

  for (let i = 0; i < quadList.length; i++) {
    const cx = quadList[i][0];
    const cz = quadList[i][1];
    const v00 = getOrAddVertex(cx, cz);
    const v10 = getOrAddVertex(cx + 1, cz);
    const v01 = getOrAddVertex(cx, cz + 1);
    const v11 = getOrAddVertex(cx + 1, cz + 1);

    // Consistent SW->NE diagonal with +Y upward winding:
    // Tri 1: (v00, v01, v11), Tri 2: (v00, v11, v10)
    indices.push(v00, v01, v11, v00, v11, v10);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('aMorph', new THREE.Float32BufferAttribute(morphs, 2));
  geo.setIndex(indices);
  // Generous static bounding sphere (frustumCulled is disabled on clipmap rings since GPU displaces vertices)
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e6);
  return geo;
}

/**
 * Builds the 6 static shared clipmap BufferGeometries for a given gridSize (must be a multiple of 4, e.g. 64/96/128).
 */
export function createClipmapGeometries(gridSize = 128) {
  const N = Math.max(16, Math.round(gridSize / 4) * 4);
  const H = N / 2; // Half-cells: grid spans [-H, +H]
  const Q = N / 4; // Quarter-cells: inner hole spans cells [-Q, +Q] (2Q+1 cells wide)

  // 1. Inner solid block (Ring 0): all cells cx, cz in [-H, H - 1]
  const innerQuads = [];
  for (let cz = -H; cz < H; cz++) {
    for (let cx = -H; cx < H; cx++) {
      innerQuads.push([cx, cz]);
    }
  }
  const innerBlock = buildQuadGridGeometry(innerQuads);

  // 2. Outer hollow ring (Rings 1..L_max): all cells [-H, H-1]^2 EXCEPT hole [-Q, Q]^2
  const hollowQuads = [];
  for (let cz = -H; cz < H; cz++) {
    for (let cx = -H; cx < H; cx++) {
      if (cx >= -Q && cx <= Q && cz >= -Q && cz <= Q) continue;
      hollowQuads.push([cx, cz]);
    }
  }
  const hollowRing = buildQuadGridGeometry(hollowQuads);

  // 3. Four exact 1-cell L-shaped trim strips inside [-Q, Q]^2 for (remX, remZ) in {0,1}^2
  // Index = remX + remZ * 2
  const trims = [];
  for (let remZ = 0; remZ <= 1; remZ++) {
    for (let remX = 0; remX <= 1; remX++) {
      const trimQuads = [];
      // X-column strip: full length cz in [-Q, Q]
      const colX = remX === 0 ? Q : -Q;
      for (let cz = -Q; cz <= Q; cz++) {
        trimQuads.push([colX, cz]);
      }
      // Z-row strip: length 2Q covering cx in [-Q + remX, Q - 1 + remX] (no corner overlap!)
      const rowZ = remZ === 0 ? Q : -Q;
      const xStart = -Q + remX;
      const xEnd = Q - 1 + remX;
      for (let cx = xStart; cx <= xEnd; cx++) {
        trimQuads.push([cx, rowZ]);
      }
      trims.push(buildQuadGridGeometry(trimQuads));
    }
  }

  return {
    gridSize: N,
    halfCells: H,
    quarterCells: Q,
    innerBlock,
    hollowRing,
    trims,
    dispose() {
      innerBlock.dispose();
      hollowRing.dispose();
      for (const t of trims) t.dispose();
    },
  };
}

/**
 * Computes exact snapped world-space origin, cell size, morph band, and active L-trim index
 * for every ring L = 0 .. ringCount - 1 around continuous (focusX, focusZ).
 */
export function computeClipmapRingStates(focusX, focusZ, ringCount, baseCellM, gridSize) {
  const H = gridSize / 2;
  const states = new Array(ringCount);
  const kxList = new Array(ringCount);
  const kzList = new Array(ringCount);

  for (let L = 0; L < ringCount; L++) {
    const cellSize = baseCellM * Math.pow(2, L);
    const snapStep = cellSize * 2.0; // = cellSize(L + 1)
    const kx = Math.floor(focusX / snapStep);
    const kz = Math.floor(focusZ / snapStep);
    kxList[L] = kx;
    kzList[L] = kz;

    const originX = kx * snapStep;
    const originZ = kz * snapStep;
    const halfSpanM = H * cellSize;

    // Guaranteed: inner hole max dist <= (H/2 + 2) * cellSize (< 0.60 * halfSpanM),
    // outer edge min dist >= (H - 2) * cellSize (> morphEnd * halfSpanM).
    const morphStart = 0.68;
    const morphEnd = (H - 2.25) / H;

    states[L] = {
      level: L,
      cellSize,
      originX,
      originZ,
      halfSpanM,
      morphStart,
      morphEnd,
      morphEnable: L < ringCount - 1 ? 1.0 : 0.0,
      trimIndex: 0,
    };
  }

  // For each outer ring L >= 1, choose the exact L-trim strip matching inner ring (L - 1)'s parity
  for (let L = 1; L < ringCount; L++) {
    const remX = kxList[L - 1] - 2 * kxList[L]; // strictly 0 or 1
    const remZ = kzList[L - 1] - 2 * kzList[L]; // strictly 0 or 1
    states[L].trimIndex = (remX & 1) + ((remZ & 1) << 1);
  }

  return states;
}
