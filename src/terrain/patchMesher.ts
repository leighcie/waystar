import { detailOctavesFor, elevation, TerrainParams } from './heightfield';

/**
 * Builds one triangular terrain patch: an (N+1)(N+2)/2 barycentric grid over the
 * spherical triangle (a, b, c), displaced by the heightfield, plus skirts along
 * all three edges to hide cracks against neighbors at other LOD levels.
 *
 * Positions are stored relative to the patch's own center (computed in float64),
 * so float32 vertex data stays precise at any planet scale.
 */

export interface PatchJob {
  id: number;
  a: [number, number, number];
  b: [number, number, number];
  c: [number, number, number];
  level: number;
  N: number;
  terrain: TerrainParams;
}

export interface PatchResult {
  id: number;
  center: [number, number, number];
  bound: number;
  minElev: number;
  maxElev: number;
  positions: Float32Array;
  normals: Float32Array;
  dirs: Float32Array;
  elev: Float32Array;
  /** Sea-level surface for patches that dip below sea level (same layout/index). */
  water: Float32Array | null;
}

export const gridCount = (N: number) => ((N + 1) * (N + 2)) / 2;
export const vertexCount = (N: number) => gridCount(N) + 3 * (N + 1);
export const gridIndex = (N: number, i: number, j: number) => j * (N + 1) - (j * (j - 1)) / 2 + i;

/** Vertex indices along the three edges: AB (j=0), BC (i+j=N), CA (i=0, from C back to A). */
export function edgeIndices(N: number): number[][] {
  const ab: number[] = [], bc: number[] = [], ca: number[] = [];
  for (let k = 0; k <= N; k++) {
    ab.push(gridIndex(N, k, 0));
    bc.push(gridIndex(N, N - k, k));
    ca.push(gridIndex(N, 0, N - k));
  }
  return [ab, bc, ca];
}

const indexCache = new Map<number, Uint16Array>();

/** Shared triangle index for every patch with this N (grid + double-sided skirts). */
export function patchIndex(N: number): Uint16Array {
  const cached = indexCache.get(N);
  if (cached) return cached;
  const out: number[] = [];
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N - j; i++) {
      out.push(gridIndex(N, i, j), gridIndex(N, i + 1, j), gridIndex(N, i, j + 1));
      if (i < N - 1 - j) out.push(gridIndex(N, i + 1, j), gridIndex(N, i + 1, j + 1), gridIndex(N, i, j + 1));
    }
  }
  let s = gridCount(N);
  for (const edge of edgeIndices(N)) {
    for (let k = 0; k < N; k++) {
      const e0 = edge[k], e1 = edge[k + 1], s0 = s + k, s1 = s + k + 1;
      out.push(e0, s0, e1, e1, s0, s1); // one side
      out.push(e0, e1, s0, e1, s1, s0); // other side
    }
    s += N + 1;
  }
  const arr = new Uint16Array(out);
  indexCache.set(N, arr);
  return arr;
}

function normalize3(v: number[]): number[] {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** Chord length of the patch's first edge in meters. */
export function patchEdgeLength(a: number[], b: number[], radius: number): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * radius;
}

export function buildPatch(job: PatchJob): PatchResult {
  const { a, b, c, N, terrain: tp } = job;
  const R = tp.radius;
  const nGrid = gridCount(N);
  const nAll = vertexCount(N);
  const spacing = patchEdgeLength(a, b, R) / N;
  const oct = detailOctavesFor(spacing, R);

  const pos = new Float64Array(nAll * 3);
  const dirs = new Float32Array(nAll * 3);
  const normals = new Float32Array(nAll * 3);
  const elev = new Float32Array(nAll);
  let minE = Infinity, maxE = -Infinity;

  // Pass 1: positions on the grid (float64).
  const dirAt = (i: number, j: number): number[] => {
    const u = i / N, v = j / N;
    return normalize3([
      a[0] + (b[0] - a[0]) * u + (c[0] - a[0]) * v,
      a[1] + (b[1] - a[1]) * u + (c[1] - a[1]) * v,
      a[2] + (b[2] - a[2]) * u + (c[2] - a[2]) * v,
    ]);
  };
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N - j; i++) {
      const d = dirAt(i, j);
      const e = elevation(d[0], d[1], d[2], tp, oct);
      const k = gridIndex(N, i, j);
      const r = R + e;
      pos[k * 3] = d[0] * r; pos[k * 3 + 1] = d[1] * r; pos[k * 3 + 2] = d[2] * r;
      dirs[k * 3] = d[0]; dirs[k * 3 + 1] = d[1]; dirs[k * 3 + 2] = d[2];
      elev[k] = e;
      if (e < minE) minE = e;
      if (e > maxE) maxE = e;
    }
  }

  // Pass 2: normals by central differences over the grid. Neighbors outside the
  // patch ("ghost" points on the extended lattice) are evaluated on demand, so
  // only the border costs extra heightfield samples.
  const ghost = new Map<number, number[]>();
  const pointAt = (i: number, j: number): number[] => {
    if (i >= 0 && j >= 0 && i + j <= N) {
      const k = gridIndex(N, i, j);
      return [pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]];
    }
    const key = (i + 2) * 1000 + (j + 2);
    let p = ghost.get(key);
    if (!p) {
      const d = dirAt(i, j);
      const r = R + elevation(d[0], d[1], d[2], tp, oct);
      p = [d[0] * r, d[1] * r, d[2] * r];
      ghost.set(key, p);
    }
    return p;
  };
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N - j; i++) {
      const k = gridIndex(N, i, j);
      const px = pointAt(i + 1, j), mx = pointAt(i - 1, j);
      const py = pointAt(i, j + 1), my = pointAt(i, j - 1);
      const ax = px[0] - mx[0], ay = px[1] - mx[1], az = px[2] - mx[2];
      const bx = py[0] - my[0], by = py[1] - my[1], bz = py[2] - my[2];
      let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      if (nx * dirs[k * 3] + ny * dirs[k * 3 + 1] + nz * dirs[k * 3 + 2] < 0) { nx = -nx; ny = -ny; nz = -nz; }
      normals[k * 3] = nx; normals[k * 3 + 1] = ny; normals[k * 3 + 2] = nz;
    }
  }

  // Skirts: copies of the edge vertices, pushed down toward the core.
  const skirt = spacing * 2 + 2;
  let s = nGrid;
  for (const edge of edgeIndices(N)) {
    for (const k of edge) {
      const dx = dirs[k * 3], dy = dirs[k * 3 + 1], dz = dirs[k * 3 + 2];
      const r = R + elev[k] - skirt;
      pos[s * 3] = dx * r; pos[s * 3 + 1] = dy * r; pos[s * 3 + 2] = dz * r;
      dirs.set([dx, dy, dz], s * 3);
      normals.set([normals[k * 3], normals[k * 3 + 1], normals[k * 3 + 2]], s * 3);
      elev[s] = elev[k];
      s++;
    }
  }

  // Center + bound, then make positions relative.
  let cx = 0, cy = 0, cz = 0;
  for (let k = 0; k < nGrid; k++) { cx += pos[k * 3]; cy += pos[k * 3 + 1]; cz += pos[k * 3 + 2]; }
  cx /= nGrid; cy /= nGrid; cz /= nGrid;
  const positions = new Float32Array(nAll * 3);
  let bound = 0;
  for (let k = 0; k < nAll; k++) {
    const x = pos[k * 3] - cx, y = pos[k * 3 + 1] - cy, z = pos[k * 3 + 2] - cz;
    positions[k * 3] = x; positions[k * 3 + 1] = y; positions[k * 3 + 2] = z;
    bound = Math.max(bound, Math.hypot(x, y, z));
  }

  let water: Float32Array | null = null;
  // Patches that come close to sea level also carry water: a coarse patch can sit a
  // little above the sea where its finer children would dip below it.
  if (minE < spacing * 0.5 + 1) {
    water = new Float32Array(nAll * 3);
    for (let k = 0; k < nAll; k++) {
      const r = k < nGrid ? R : R - spacing * 0.1 - 0.5;
      water[k * 3] = dirs[k * 3] * r - cx;
      water[k * 3 + 1] = dirs[k * 3 + 1] * r - cy;
      water[k * 3 + 2] = dirs[k * 3 + 2] * r - cz;
    }
  }

  return { id: job.id, center: [cx, cy, cz], bound, minElev: minE, maxElev: maxE, positions, normals, dirs, elev, water };
}
