import { describe, expect, it } from 'vitest';
import { bandCount, ClimateInput, simulateClimate } from '../src/climate/ClimateSim';
import { classify, whittaker, BIOME_INDEX } from '../src/climate/biomes';
import { biomeLooks, buildBiomeLuts, LUT_SIZE } from '../src/climate/biomeColors';
import { Galaxy } from '../src/galaxy/Galaxy';
import { parseSeed } from '../src/core/rng';

const INPUT: ClimateInput = {
  terrain: { offset: [12.5, -3.25, 40.75], sea: 0.0, geo: 0.7, radius: 30_000, heightScale: 1800 },
  meanTempC: 14,
  axialTiltDeg: 23,
  dayLengthHours: 24,
  atmosphereDensity: 1,
  humidity: 0.55,
  geo: 0.7,
  exotics: {},
};
const W = 96, H = 48;
const g = simulateClimate(INPUT, W, H);

const rowMean = (f: Float32Array, j: number, filter: (c: number) => boolean = () => true) => {
  let s = 0, n = 0;
  for (let i = 0; i < W; i++) { const c = j * W + i; if (filter(c)) { s += f[c]; n++; } }
  return n ? s / n : NaN;
};
const rowOfLat = (deg: number) => Math.round(((90 - deg) / 180) * H - 0.5);

describe('ClimateSim', () => {
  it('is deterministic', () => {
    const g2 = simulateClimate(INPUT, W, H);
    expect(Array.from(g2.moisture)).toEqual(Array.from(g.moisture));
    expect(Array.from(g2.biome)).toEqual(Array.from(g.biome));
  });

  it('is warm at the equator and cold at the poles', () => {
    const eq = rowMean(g.seaTemp, rowOfLat(0));
    const pole = (rowMean(g.seaTemp, 0) + rowMean(g.seaTemp, H - 1)) / 2;
    expect(eq).toBeGreaterThan(pole + 25);
  });

  it('cools with altitude', () => {
    let hi = 0, lo = 0, nh = 0, nl = 0;
    for (let c = 0; c < W * H; c++) {
      const delta = g.seaTemp[c] - g.temp[c];
      if (g.elevation[c] > 600) { hi += delta; nh++; } else if (g.elevation[c] >= 0 && g.elevation[c] < 100) { lo += delta; nl++; }
    }
    expect(nh).toBeGreaterThan(0);
    expect(hi / nh).toBeGreaterThan(lo / nl + 3);
  });

  it('is wetter along the equatorial convergence than in the subtropics', () => {
    const wetEq = (rowMean(g.moisture, rowOfLat(2)) + rowMean(g.moisture, rowOfLat(-2))) / 2;
    const drySub = (rowMean(g.moisture, rowOfLat(28)) + rowMean(g.moisture, rowOfLat(-28))) / 2;
    expect(wetEq).toBeGreaterThan(drySub);
  });

  it('casts rain shadows: air descending from mountains is drier than air climbing them', () => {
    let up = 0, nu = 0, down = 0, nd = 0;
    for (let j = 2; j < H - 2; j++) {
      for (let i = 0; i < W; i++) {
        const c = j * W + i;
        if (g.elevation[c] < 0) continue;
        const dir = Math.sign(g.windU[c]) || 1;
        const upwind = j * W + ((i - dir * 2 + W) % W);
        const de = g.elevation[c] - Math.max(0, g.elevation[upwind]);
        if (de > 150) { up += g.moisture[c]; nu++; } else if (de < -150) { down += g.moisture[c]; nd++; }
      }
    }
    expect(nu).toBeGreaterThan(5);
    expect(nd).toBeGreaterThan(5);
    expect(up / nu).toBeGreaterThan(down / nd);
  });

  it('reports biome stats that sum to ~1 and match the grid', () => {
    const total = g.stats.biomes.reduce((s, [, f]) => s + f, 0);
    expect(total).toBeCloseTo(1, 3);
    for (let c = 0; c < W * H; c++) {
      expect(g.elevation[c] < 0).toBe(g.biome[c] === BIOME_INDEX.Ocean);
    }
  });

  it('adds wind bands on fast-spinning worlds', () => {
    expect(bandCount(24)).toBe(3);
    expect(bandCount(6)).toBeGreaterThan(3);
    expect(bandCount(60)).toBeLessThan(3);
  });
});

describe('biomes', () => {
  it('classifies the Whittaker corners', () => {
    expect(whittaker(-30, 0.5)).toBe('Glacier');
    expect(whittaker(-6, 0.1)).toBe('Tundra');
    expect(whittaker(-6, 0.7)).toBe('Taiga');
    expect(whittaker(10, 0.6)).toBe('Temperate Forest');
    expect(whittaker(30, 0.05)).toBe('Desert');
    expect(whittaker(30, 0.3)).toBe('Savanna');
    expect(whittaker(30, 0.6)).toBe('Rainforest');
    expect(whittaker(25, 0.95)).toBe('Swamp');
  });

  it('applies exotics and volcanism', () => {
    expect(classify(10, 0.6, 0, { 'Temperate Forest': 'Fungal Forest' })).toBe('Fungal Forest');
    expect(classify(10, 0.6, 0.9, {})).toBe('Volcanic Wasteland');
  });

  it('bakes LUTs of the right size from any palette', () => {
    const p = new Galaxy(parseSeed('waystar')).sector().planets[0].params;
    const luts = buildBiomeLuts(biomeLooks(p.palette), p.exotics);
    expect(luts.a.length).toBe(LUT_SIZE * LUT_SIZE * 4);
    expect(luts.debug.length).toBe(LUT_SIZE * LUT_SIZE * 4);
  });

  it('planet summaries come from the climate model', () => {
    for (const { params } of new Galaxy(7n).sector().planets) {
      expect(params.biomeSummary.length).toBeGreaterThan(0);
      expect(params.dominantBiome).toBe(params.biomeSummary[0][0]);
    }
  });
});
