import { describe, expect, it } from 'vitest';
import { snoise, fbm } from '../src/terrain/noise';
import { detailOctavesFor, elevation, TerrainParams } from '../src/terrain/heightfield';
import { buildPatch, gridIndex, patchIndex, vertexCount, edgeIndices } from '../src/terrain/patchMesher';

const TP: TerrainParams = { offset: [12.5, -3.25, 40.75], sea: 0.02, geo: 0.6, radius: 30_000, heightScale: 1800 };

describe('CPU simplex noise', () => {
  it('is deterministic, bounded and continuous', () => {
    let maxAbs = 0;
    for (let i = 0; i < 2000; i++) {
      // (Exact lattice points are a degenerate tie case in the reference algorithm; avoid them.)
      const x = Math.sin(i) * 50 + 0.123, y = Math.cos(i * 1.3) * 50 + 0.371, z = i * 0.017 + 0.0513;
      const n = snoise(x, y, z);
      expect(n).toBe(snoise(x, y, z));
      maxAbs = Math.max(maxAbs, Math.abs(n));
      expect(Math.abs(snoise(x + 1e-4, y, z) - n)).toBeLessThan(0.01);
    }
    expect(maxAbs).toBeLessThanOrEqual(1.05);
    expect(maxAbs).toBeGreaterThan(0.5);
  });

  it('fbm stays in a sensible range', () => {
    for (let i = 0; i < 500; i++) {
      const v = fbm(i * 0.37 + 0.13, i * 0.11 + 0.29, -i * 0.23 + 0.41, 6);
      expect(Math.abs(v)).toBeLessThan(1);
    }
  });
});

describe('heightfield', () => {
  it('uses more detail octaves for finer spacing, with a fixed floor', () => {
    expect(detailOctavesFor(1000, 30_000)).toBe(detailOctavesFor(5000, 30_000));
    expect(detailOctavesFor(1, 30_000)).toBeGreaterThan(detailOctavesFor(1000, 30_000));
  });

  it('LOD levels agree on height (no metre-scale steps between rings)', () => {
    let worst = 0;
    for (let i = 0; i < 400; i++) {
      const z = 1 - (2 * (i + 0.5)) / 400, r = Math.sqrt(1 - z * z), phi = i * 2.39996;
      const x = r * Math.cos(phi), y = z, w = r * Math.sin(phi);
      const coarse = elevation(x, y, w, TP, detailOctavesFor(1000, TP.radius));
      const fine = elevation(x, y, w, TP, detailOctavesFor(1, TP.radius));
      worst = Math.max(worst, Math.abs(fine - coarse));
    }
    expect(worst).toBeLessThan(2.5);
  });

  it('produces both land and sea and plausible heights', () => {
    let land = 0, sea = 0, max = -Infinity, min = Infinity;
    for (let i = 0; i < 800; i++) {
      const z = 1 - (2 * (i + 0.5)) / 800, r = Math.sqrt(1 - z * z), phi = i * 2.39996;
      const e = elevation(r * Math.cos(phi), z, r * Math.sin(phi), TP, 4);
      if (e >= 0) land++; else sea++;
      max = Math.max(max, e); min = Math.min(min, e);
    }
    expect(land).toBeGreaterThan(50);
    expect(sea).toBeGreaterThan(50);
    expect(max).toBeLessThan(TP.heightScale * 2);
    expect(min).toBeGreaterThan(-TP.heightScale);
  });
});

describe('patch mesher', () => {
  const N = 16;
  const A: [number, number, number] = [0, 1, 0];
  const B: [number, number, number] = [1, 0, 0];
  const C: [number, number, number] = [0, 0, 1];
  const D: [number, number, number] = [0, 0, -1];

  it('builds a consistent index buffer', () => {
    const idx = patchIndex(N);
    expect(idx.length % 3).toBe(0);
    expect(Math.max(...idx)).toBeLessThan(vertexCount(N));
    // grid triangles = N^2, skirts = 3 edges * N segments * 4 (two-sided quads)
    expect(idx.length / 3).toBe(N * N + 3 * N * 4);
  });

  it('matches neighbors exactly along shared edges (same level)', () => {
    // Two patches sharing edge A-B: (A, B, C) and (B, A, D).
    const p1 = buildPatch({ id: 1, a: A, b: B, c: C, level: 3, N, terrain: TP });
    const p2 = buildPatch({ id: 2, a: B, b: A, c: D, level: 3, N, terrain: TP });
    const [ab1] = edgeIndices(N);
    const [ab2] = edgeIndices(N);
    for (let k = 0; k <= N; k++) {
      const i1 = ab1[k], i2 = ab2[N - k]; // reversed direction on the neighbor
      for (let c = 0; c < 3; c++) {
        const w1 = p1.positions[i1 * 3 + c] + p1.center[c];
        const w2 = p2.positions[i2 * 3 + c] + p2.center[c];
        expect(Math.abs(w1 - w2)).toBeLessThan(0.02);
      }
    }
  });

  it('has unit, outward normals and positions near the sphere', () => {
    const p = buildPatch({ id: 3, a: A, b: B, c: C, level: 0, N, terrain: TP });
    for (let k = 0; k < vertexCount(N); k++) {
      const nx = p.normals[k * 3], ny = p.normals[k * 3 + 1], nz = p.normals[k * 3 + 2];
      expect(Math.abs(Math.hypot(nx, ny, nz) - 1)).toBeLessThan(1e-3);
      const dx = p.dirs[k * 3], dy = p.dirs[k * 3 + 1], dz = p.dirs[k * 3 + 2];
      expect(nx * dx + ny * dy + nz * dz).toBeGreaterThan(0);
    }
    const k = gridIndex(N, 3, 4);
    const r = Math.hypot(p.positions[k * 3] + p.center[0], p.positions[k * 3 + 1] + p.center[1], p.positions[k * 3 + 2] + p.center[2]);
    expect(Math.abs(r - (TP.radius + p.elev[k]))).toBeLessThan(0.05);
  });

  it('always emits a water surface when the patch dips below sea level', () => {
    for (const [a, b, c] of [[A, B, C], [B, A, D]] as const) {
      const p = buildPatch({ id: 4, a, b, c, level: 0, N, terrain: TP });
      if (p.minElev < 0) expect(p.water).not.toBeNull();
      if (p.minElev > 5000) expect(p.water).toBeNull();
    }
  });
});
