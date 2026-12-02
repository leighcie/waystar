import { deriveSeed, Rng } from '../core/rng';
import { classify, type Biome, type ExoticMap } from '../climate/biomes';
import { LAPSE } from '../climate/ClimateSim';
import { elevation, FULL_DETAIL, type TerrainParams } from '../terrain/heightfield';
import { snoise } from '../terrain/noise';

/**
 * Deterministic plant placement on a cube-sphere tile grid: the same tile always
 * grows the same plants, so walking away and back finds the same meadow.
 */

export type V3 = [number, number, number];

/** Tile edge length (m) per layer: 0 = near (grass, flowers), 1 = far (trees, crystals). */
export const TILE_SIZE = [24, 72] as const;
/** Visible radius per layer (m), with the fade-out band inside it. */
export const LAYER_RADIUS = [85, 380] as const;
export const LAYER_FADE = [65, 300] as const;

// Face frames: normal, tangent, bitangent.
const FACES: [V3, V3, V3][] = [
  [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
  [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
  [[0, 1, 0], [1, 0, 0], [0, 0, -1]],
  [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
  [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
  [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
];

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };

export function tilesPerFace(radius: number, size: number): number {
  return Math.max(1, Math.ceil(((Math.PI / 2) * radius) / size));
}

export function faceUVToDir(face: number, u: number, v: number): V3 {
  const [n, t, b] = FACES[face];
  return norm([n[0] + u * t[0] + v * b[0], n[1] + u * t[1] + v * b[1], n[2] + u * t[2] + v * b[2]]);
}

export function tileOfDir(d: V3, n: number): { face: number; i: number; j: number } {
  let face = 0, best = -Infinity;
  for (let f = 0; f < 6; f++) { const k = dot(d, FACES[f][0]); if (k > best) { best = k; face = f; } }
  const [, t, b] = FACES[face];
  const u = dot(d, t) / best, v = dot(d, b) / best;
  const clampI = (x: number) => Math.min(n - 1, Math.max(0, Math.floor(((x + 1) / 2) * n)));
  return { face, i: clampI(u), j: clampI(v) };
}

export const tileKey = (layer: number, face: number, i: number, j: number) => `${layer}:${face}:${i}:${j}`;

export function tileCenterDir(face: number, i: number, j: number, n: number): V3 {
  return faceUVToDir(face, -1 + (2 * (i + 0.5)) / n, -1 + (2 * (j + 0.5)) / n);
}

export interface ScatterSpecies {
  id: number;
  layer: 0 | 1;
  biome: Biome;
  density: number;
  maxSlope: number;
  scale: [number, number];
  clump: number;
  clumpOffset: V3;
  /** Minimum elevation (m) — reeds like the shoreline, most plants don't. */
  minElev: number;
}

export interface ScatterClimate {
  width: number;
  height: number;
  seaTemp: Float32Array;
  moisture: Float32Array;
  volcanic: Float32Array;
}

export interface ScatterConfig {
  seed: string;
  terrain: TerrainParams;
  climate: ScatterClimate;
  exotics: ExoticMap;
  species: ScatterSpecies[];
  /** Planet-local circles [x, y, z, radius, layerMask] where plants of masked layers don't grow (village). */
  exclusions?: [number, number, number, number, number][];
}

export interface TileResult {
  key: string;
  center: V3;
  /** Per species: [ox, oy, oz, scale, yaw, tint] × count, relative to `center`. */
  lists: { id: number; data: Float32Array }[];
}

function sampleClimate(c: ScatterClimate, d: V3): [number, number, number] {
  const lat = Math.asin(Math.max(-1, Math.min(1, d[1])));
  const lon = Math.atan2(d[2], d[0]);
  const x = ((lon + Math.PI) / (2 * Math.PI)) * c.width - 0.5;
  const y = ((Math.PI / 2 - lat) / Math.PI) * c.height - 0.5;
  const x0 = Math.floor(x), y0 = Math.max(0, Math.min(c.height - 1, Math.floor(y)));
  const fx = x - x0, fy = Math.min(1, Math.max(0, y - y0));
  const xa = ((x0 % c.width) + c.width) % c.width, xb = (xa + 1) % c.width;
  const yb = Math.min(c.height - 1, y0 + 1);
  const bl = (f: Float32Array) =>
    (f[y0 * c.width + xa] * (1 - fx) + f[y0 * c.width + xb] * fx) * (1 - fy) + (f[yb * c.width + xa] * (1 - fx) + f[yb * c.width + xb] * fx) * fy;
  return [bl(c.seaTemp), bl(c.moisture), bl(c.volcanic)];
}

export function generateTile(cfg: ScatterConfig, layer: 0 | 1, face: number, i: number, j: number): TileResult {
  const R = cfg.terrain.radius;
  const n = tilesPerFace(R, TILE_SIZE[layer]);
  const key = tileKey(layer, face, i, j);
  const cdir = tileCenterDir(face, i, j, n);
  const center: V3 = [cdir[0] * R, cdir[1] * R, cdir[2] * R];
  const u0 = -1 + (2 * i) / n, v0 = -1 + (2 * j) / n, du = 2 / n;
  const c00 = faceUVToDir(face, u0, v0), c10 = faceUVToDir(face, u0 + du, v0), c01 = faceUVToDir(face, u0, v0 + du);
  const e1 = [c10[0] - c00[0], c10[1] - c00[1], c10[2] - c00[2]], e2 = [c01[0] - c00[0], c01[1] - c00[1], c01[2] - c00[2]];
  const area = Math.hypot(e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]) * R * R;

  const lists: TileResult['lists'] = [];
  const seed = BigInt(cfg.seed);
  for (const sp of cfg.species) {
    if (sp.layer !== layer) continue;
    const rng = new Rng(deriveSeed(seed, 'scatter', key, sp.id));
    const expected = sp.density * area;
    const count = Math.floor(expected) + (rng.next() < expected - Math.floor(expected) ? 1 : 0);
    const out: number[] = [];
    const clumpFreq = layer === 0 ? 1 / 30 : 1 / 140;
    for (let k = 0; k < count; k++) {
      const u = u0 + rng.next() * du, v = v0 + rng.next() * du;
      const jt = rng.normal() * 2.5, jm = rng.normal() * 0.05; // fuzzy borders
      const scale = sp.scale[0] + (sp.scale[1] - sp.scale[0]) * rng.next();
      const yaw = rng.next() * Math.PI * 2;
      const tint = 0.85 + rng.next() * 0.3;
      const d = faceUVToDir(face, u, v);
      if (sp.clump > 0) {
        const cn = snoise(d[0] * R * clumpFreq + sp.clumpOffset[0], d[1] * R * clumpFreq + sp.clumpOffset[1], d[2] * R * clumpFreq + sp.clumpOffset[2]);
        const keep = Math.min(1, Math.max(0, (cn + (1 - sp.clump) * 0.9 + 0.35) / 0.7));
        if (rng.next() > keep) continue;
      }
      const [t0, m, vol] = sampleClimate(cfg.climate, d);
      const e = elevation(d[0], d[1], d[2], cfg.terrain, FULL_DETAIL);
      if (e < sp.minElev) continue;
      const b = classify(t0 - LAPSE * Math.max(0, e) + jt, Math.min(1, Math.max(0, m + jm)), vol, cfg.exotics);
      if (b !== sp.biome) continue;
      // Slope from two nearby height samples.
      const step = 1.5 / R;
      const tx = faceUVToDir(face, u + step, v), ty = faceUVToDir(face, u, v + step);
      const ex = elevation(tx[0], tx[1], tx[2], cfg.terrain, FULL_DETAIL);
      const ey = elevation(ty[0], ty[1], ty[2], cfg.terrain, FULL_DETAIL);
      const dist = Math.hypot(tx[0] - d[0], tx[1] - d[1], tx[2] - d[2]) * R;
      const slope = 1 - 1 / Math.sqrt(1 + ((ex - e) / dist) ** 2 + ((ey - e) / dist) ** 2);
      if (slope > sp.maxSlope) continue;
      if (cfg.exclusions) {
        let blocked = false;
        for (const [ex, ey, ez, er, mask] of cfg.exclusions) {
          if (!(mask & (1 << layer))) continue;
          const dx = d[0] * R - ex, dy = d[1] * R - ey, dz = d[2] * R - ez;
          if (dx * dx + dy * dy + dz * dz < er * er) { blocked = true; break; }
        }
        if (blocked) continue;
      }
      const r = R + e - 0.12 * scale;
      out.push(d[0] * r - center[0], d[1] * r - center[1], d[2] * r - center[2], scale, yaw, tint);
    }
    if (out.length) lists.push({ id: sp.id, data: new Float32Array(out) });
  }
  return { key, center, lists };
}
