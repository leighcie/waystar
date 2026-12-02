import { elevation, TerrainParams } from '../terrain/heightfield';
import { ridged } from '../terrain/noise';
import { Biome, BIOME_INDEX, BIOMES, classify, ExoticMap } from './biomes';

/**
 * ClimateSim: a small, deterministic climate model on a lat-long grid.
 *
 *  1. Elevation from the planet heightfield (macro shape only).
 *  2. Temperature: annual-mean insolation by latitude for the planet's axial tilt,
 *     scaled around the planet's mean temperature, moderated over oceans, minus an
 *     altitude lapse rate. Seasonal swing is stored separately (tilt × latitude).
 *  3. Winds: alternating circulation bands (Hadley/Ferrel/polar-like). Faster
 *     rotation → more bands. Band boundaries alternate convergent (wet) and
 *     divergent (dry).
 *  4. Moisture: evaporated from (warm) oceans, carried by the wind with a
 *     semi-Lagrangian advection, rained out by latitude, by cold air (capacity) and
 *     by orographic lift when air climbs terrain, leaving rain shadows downwind.
 *  5. Biomes: Whittaker classification + volcanic regions + per-planet exotics.
 */

export interface ClimateInput {
  terrain: TerrainParams;
  meanTempC: number;
  axialTiltDeg: number;
  dayLengthHours: number;
  atmosphereDensity: number;
  humidity: number;
  geo: number;
  exotics: ExoticMap;
}

export interface ClimateGrid {
  width: number;
  height: number;
  /** Meters above sea level (macro). */
  elevation: Float32Array;
  /** Sea-level-equivalent annual temperature (°C); surface temp = seaTemp − LAPSE × max(elev, 0). */
  seaTemp: Float32Array;
  /** Annual mean surface temperature (°C). */
  temp: Float32Array;
  /** Moisture index 0..1 (precipitation relative to demand). */
  moisture: Float32Array;
  volcanic: Float32Array;
  /** Signed seasonal amplitude (°C): + in the northern hemisphere. Multiply by sin(year phase). */
  seasonal: Float32Array;
  windU: Float32Array;
  windV: Float32Array;
  /** BIOME_INDEX per cell (0 = Ocean). */
  biome: Uint8Array;
  /** Fraction of land area per biome (area-weighted), sorted descending. */
  stats: { landFraction: number; biomes: [Biome, number][] };
  bands: number;
}

/** °C per meter of altitude (steep, for small worlds with dramatic snowlines). */
export const LAPSE = 0.008;
/** Total simulated "time" in reference steps (at 320 cells wide, one step ≈ one cell of wind). */
const REF_STEPS = 320;
/** Wind speed scale in radians per step (one band-max step ≈ 1 cell at 320 wide). */
const WIND_RAD = (2 * Math.PI) / 320;

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

export function bandCount(dayLengthHours: number): number {
  return Math.max(1, Math.min(5, Math.round(3 * Math.sqrt(24 / dayLengthHours))));
}

export function simulateClimate(inp: ClimateInput, W: number, H: number): ClimateGrid {
  const N = W * H;
  const tp = inp.terrain;
  const elev = new Float32Array(N);
  const seaTemp = new Float32Array(N);
  const temp = new Float32Array(N);
  const seasonal = new Float32Array(N);
  const windU = new Float32Array(N);
  const windV = new Float32Array(N);
  const pLat = new Float32Array(N);
  const volcanic = new Float32Array(N);
  const cosLat = new Float32Array(H);
  const latOf = new Float32Array(H);

  // --- 1–3: geometry, temperature, winds -------------------------------------------
  const eps = (inp.axialTiltDeg * Math.PI) / 180;
  const sinE = Math.sin(eps);
  const s2 = -(5 / 16) * (2 - 3 * sinE * sinE);
  const gradient = 62 / (0.55 + 0.45 * inp.atmosphereDensity);
  const bands = bandCount(inp.dayLengthHours);
  const bandW = 90 / bands;
  const vo = [tp.offset[0] + 17.3, tp.offset[1] - 4.1, tp.offset[2] + 9.7];

  for (let j = 0; j < H; j++) {
    const lat = Math.PI / 2 - ((j + 0.5) / H) * Math.PI;
    latOf[j] = lat;
    cosLat[j] = Math.cos(lat);
    const sl = Math.sin(lat);
    const qrel = 1 + s2 * ((3 * sl * sl - 1) / 2);
    const tLat = inp.meanTempC + gradient * (qrel - 1);
    const latDeg = Math.abs((lat * 180) / Math.PI);
    const k = Math.min(bands - 1, Math.floor(latDeg / bandW));
    const frac = (latDeg - k * bandW) / bandW;
    const hemi = lat >= 0 ? 1 : -1;
    const u = (k % 2 === 0 ? -1 : 1) * (0.35 + 0.65 * Math.sin(Math.PI * frac));
    const vMag = 0.3 * Math.sin(Math.PI * frac);
    const v = k % 2 === 0 ? -hemi * vMag : hemi * vMag;
    const wet = 0.5 + 0.5 * Math.cos((Math.PI * latDeg) / bandW);

    for (let i = 0; i < W; i++) {
      const c = j * W + i;
      const lon = ((i + 0.5) / W) * 2 * Math.PI - Math.PI;
      const dx = Math.cos(lat) * Math.cos(lon), dy = sl, dz = Math.cos(lat) * Math.sin(lon);
      const e = elevation(dx, dy, dz, tp, 0);
      elev[c] = e;
      const land = e >= 0;
      // Oceans pull temperatures toward the planet mean (and keep them a touch milder).
      const t0 = land ? tLat : inp.meanTempC + (tLat - inp.meanTempC) * 0.82 + 1.5;
      seaTemp[c] = t0;
      temp[c] = t0 - LAPSE * Math.max(e, 0);
      seasonal[c] = hemi * sinE * Math.abs(sl) * (land ? 26 : 9);
      windU[c] = u;
      windV[c] = v;
      pLat[c] = wet;
      if (land && inp.geo > 0.45) {
        const r = ridged(dx * 3 + vo[0], dy * 3 + vo[1], dz * 3 + vo[2], 3);
        volcanic[c] = Math.min(1, Math.max(0, (r - 0.68) * 5)) * smoothstep(0.45, 0.9, inp.geo);
      }
    }
  }

  // --- 4: moisture advection --------------------------------------------------------
  // Everything except the moisture itself is static, so the upwind sample
  // positions (bilinear corners + weights), rain rate, evaporation and capacity
  // are precomputed once; each step is then just a gather + a few multiplies.
  const hs = tp.heightScale;
  const cellsPerRad = W / (2 * Math.PI);
  const rowsPerRad = H / Math.PI;
  // Coarser grids take proportionally bigger time steps (same physics, fewer iterations).
  const steps = Math.max(48, Math.round((REF_STEPS * W) / 320));
  const dt = REF_STEPS / steps;

  const idx = new Int32Array(N * 4);
  const wts = new Float32Array(N * 4);
  const keep = new Float32Array(N); // 1 - rain rate
  const evap = new Float32Array(N);
  const cap = new Float32Array(N);
  for (let j = 0; j < H; j++) {
    const inv = 1 / Math.max(cosLat[j], 0.15);
    for (let i = 0; i < W; i++) {
      const c = j * W + i;
      const di = Math.max(-3, Math.min(3, windU[c] * WIND_RAD * dt * cellsPerRad * inv));
      const dj = -windV[c] * WIND_RAD * dt * rowsPerRad;
      const ux = i - di;
      const uy = Math.min(H - 1, Math.max(0, j - dj));
      const x0 = Math.floor(ux), y0 = Math.floor(uy);
      const fx = ux - x0, fy = uy - y0;
      const xa = ((x0 % W) + W) % W, xb = (xa + 1) % W;
      const ya = y0, yb = Math.min(H - 1, y0 + 1);
      const o = c * 4;
      idx[o] = ya * W + xa; idx[o + 1] = ya * W + xb; idx[o + 2] = yb * W + xa; idx[o + 3] = yb * W + xb;
      wts[o] = (1 - fx) * (1 - fy); wts[o + 1] = fx * (1 - fy); wts[o + 2] = (1 - fx) * fy; wts[o + 3] = fx * fy;

      const eu = Math.max(0, elev[idx[o]] * wts[o] + elev[idx[o + 1]] * wts[o + 1] + elev[idx[o + 2]] * wts[o + 2] + elev[idx[o + 3]] * wts[o + 3]);
      const e = elev[c];
      const t = temp[c];
      const land = e >= 0;
      cap[c] = Math.pow(Math.min(1, Math.max(0.03, (t + 25) / 55)), 1.5);
      const lift = land ? Math.max(0, e - eu) / hs : 0;
      const rate1 = Math.min(0.6, 0.012 + 0.04 * pLat[c] + (lift / dt) * 9);
      keep[c] = Math.pow(1 - rate1, dt);
      // Land recycles some moisture (plants, lakes), so rain reaches deeper inland.
      evap[c] = dt * (land ? 0.006 * Math.min(1, Math.max(0, (t + 10) / 30)) : 0.02 * Math.min(1.3, Math.max(0.05, (t + 15) / 40)));
    }
  }

  let M = new Float32Array(N);
  let M2 = new Float32Array(N);
  const precip = new Float32Array(N);
  for (let step = 0; step < steps; step++) {
    const accumulate = step >= steps / 2;
    for (let c = 0, o = 0; c < N; c++, o += 4) {
      const mu = M[idx[o]] * wts[o] + M[idx[o + 1]] * wts[o + 1] + M[idx[o + 2]] * wts[o + 2] + M[idx[o + 3]] * wts[o + 3];
      let m = mu * keep[c] + evap[c];
      let rain = mu - mu * keep[c];
      if (m > cap[c]) { rain += m - cap[c]; m = cap[c]; }
      M2[c] = m;
      if (accumulate) precip[c] += rain;
    }
    const swap = M; M = M2; M2 = swap;
  }

  // --- 5: moisture index + biomes -------------------------------------------------
  const moisture = new Float32Array(N);
  let landArea = 0, totalArea = 0, pSum = 0;
  const eff = (c: number) => precip[c] / (0.6 + 0.02 * Math.max(temp[c], 0));
  for (let c = 0; c < N; c++) {
    const a = cosLat[Math.floor(c / W)];
    totalArea += a;
    if (elev[c] >= 0) { landArea += a; pSum += eff(c) * a; }
  }
  void pSum;
  const target = Math.min(0.9, Math.max(0.08, inp.humidity));
  // Moisture index m = 1 − exp(−(P·k)^0.45): the exponent softens the coast/interior
  // extremes. k is solved by bisection so the average land moisture equals the
  // planet's humidity, which keeps each world's overall character.
  const GAMMA = 0.45;
  const meanFor = (k: number) => {
    let s = 0;
    for (let c = 0; c < N; c++) if (elev[c] >= 0) s += (1 - Math.exp(-Math.pow(eff(c) * k, GAMMA))) * cosLat[Math.floor(c / W)];
    return landArea > 0 ? s / landArea : target;
  };
  let lo = -12, hi = 12;
  for (let it = 0; it < 32; it++) {
    const mid = (lo + hi) / 2;
    if (meanFor(Math.exp(mid)) < target) lo = mid; else hi = mid;
  }
  const kScale = Math.exp((lo + hi) / 2);

  const biome = new Uint8Array(N);
  const areaBy = new Map<Biome, number>();
  for (let c = 0; c < N; c++) {
    const m = 1 - Math.exp(-Math.pow(eff(c) * kScale, GAMMA));
    moisture[c] = m;
    if (elev[c] < 0) { biome[c] = BIOME_INDEX.Ocean; continue; }
    const b = classify(temp[c], m, volcanic[c], inp.exotics);
    biome[c] = BIOME_INDEX[b];
    const a = cosLat[Math.floor(c / W)];
    areaBy.set(b, (areaBy.get(b) ?? 0) + a);
  }
  const list = [...areaBy.entries()]
    .map(([b, a]) => [b, landArea > 0 ? a / landArea : 0] as [Biome, number])
    .sort((x, y) => y[1] - x[1]);

  void BIOMES;
  return {
    width: W, height: H, elevation: elev, seaTemp, temp, moisture, volcanic, seasonal, windU, windV, biome,
    stats: { landFraction: totalArea > 0 ? landArea / totalArea : 0, biomes: list },
    bands,
  };
}

/** Lat/long (radians) for a unit direction in the planet frame. */
export function latLon(dx: number, dy: number, dz: number): [number, number] {
  return [Math.asin(Math.max(-1, Math.min(1, dy))), Math.atan2(dz, dx)];
}
