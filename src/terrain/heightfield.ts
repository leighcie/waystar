import { fbm, ridged, snoise } from './noise';

/** Everything a worker needs to evaluate a planet's terrain. Plain data (structured-clone safe). */
export interface TerrainParams {
  offset: [number, number, number];
  sea: number;
  geo: number;
  /** Sea-level radius in meters. */
  radius: number;
  /** Meters per unit of macro height. */
  heightScale: number;
}

const DETAIL_FREQ = 48;
const MAX_DETAIL_OCTAVES = 10;
/**
 * Octaves every LOD level evaluates, however coarse. These carry metres of relief;
 * skipping them on coarse patches made neighbouring LOD rings disagree by metres,
 * which flipped flat shorelines between land and sea along straight patch edges.
 * Only the remaining (centimetre-scale) octaves depend on vertex spacing.
 */
const ALWAYS_OCTAVES = 6;

/**
 * Shoreline shaping: elevations are pushed away from sea level by up to
 * SHORE_STEP metres (smoothly, via tanh). Without it, wide coastal flats sat within
 * centimetres of the water surface, so land and sea meshes at different LOD levels
 * disagreed about which was on top in whole-triangle chunks (popping triangles).
 */
const SHORE_STEP = 2.0;
const SHORE_WIDTH = 1.0;

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * Detail octaves to evaluate for a given vertex spacing: the always-on octaves,
 * plus finer ones only where vertices are dense enough to show them.
 */
export function detailOctavesFor(spacingMeters: number, radius: number): number {
  const baseWavelength = radius / (1.6 * DETAIL_FREQ);
  const n = Math.floor(Math.log2(baseWavelength / (2 * spacingMeters))) + 1;
  return Math.max(ALWAYS_OCTAVES, Math.min(MAX_DETAIL_OCTAVES, n));
}

export const FULL_DETAIL = MAX_DETAIL_OCTAVES;

/**
 * Elevation above sea level (meters) for a unit direction on the planet.
 * The macro part mirrors shaders/planet.ts surfaceBakeFragment exactly; the
 * detail octaves add small-scale relief that only the near-camera LOD can show.
 */
export function elevation(dx: number, dy: number, dz: number, tp: TerrainParams, detailOctaves: number): number {
  const px = dx * 1.6 + tp.offset[0];
  const py = dy * 1.6 + tp.offset[1];
  const pz = dz * 1.6 + tp.offset[2];

  const wx = fbm(px + 11, py + 11, pz + 11, 4);
  const wy = fbm(px + 23, py + 5, pz + 9, 4);
  const wz = fbm(px + 37, py + 17, pz + 2, 4);
  const cont = fbm(px * 0.9 + wx * 0.9, py * 0.9 + wy * 0.9, pz * 0.9 + wz * 0.9, 6);
  const land = cont - tp.sea;
  const mount = ridged(px * 2.6 + wx * 1.3, py * 2.6 + wy * 1.3, pz * 2.6 + wz * 1.3, 6);
  const mMask = smoothstep(0, 0.18, land) * (0.35 + 0.65 * tp.geo);
  const h = land + mount * 0.45 * mMask + fbm(px * 8, py * 8, pz * 8, 3) * 0.02;

  const hs = tp.heightScale;
  let e = h >= 0 ? h * hs : h * hs * 0.5;

  // Detail relief, rougher in the mountains and gentler (not flat) along the coast.
  let amp = hs * 0.012 * (0.35 + 1.65 * mMask) * (0.35 + 0.65 * smoothstep(-0.01, 0.04, Math.abs(h)));
  let f = DETAIL_FREQ;
  for (let k = 0; k < detailOctaves; k++) {
    const n = k < 3 ? 1 - Math.abs(snoise(px * f + 31.7, py * f + 11.3, pz * f + 47.9)) * 2 : snoise(px * f + 31.7, py * f + 11.3, pz * f + 47.9);
    e += amp * n * (k < 3 ? 0.5 : 1);
    amp *= 0.5;
    f *= 2;
  }
  return e + SHORE_STEP * Math.tanh(e / SHORE_WIDTH);
}
