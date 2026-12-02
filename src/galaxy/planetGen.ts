import { Color } from 'three';
import { Rng } from '../core/rng';
import { PhonemeSet, planetName, speciesName } from '../core/names';
import { clamp, probit } from '../core/math';
import { makePalette, PlanetPalette } from './palette';
import { EventHint, pickEvent } from '../events/EventCatalog';
import type { TerrainParams } from '../terrain/heightfield';
import { Biome, EXOTIC_OPTIONS, ExoticMap } from '../climate/biomes';
import { simulateClimate } from '../climate/ClimateSim';

export type { Biome } from '../climate/biomes';

export interface StarType {
  cls: string;
  name: string;
  kelvin: number;
  luminosity: number;
  weight: number;
}

export const STAR_TYPES: StarType[] = [
  { cls: 'M', name: 'Red dwarf', kelvin: 3300, luminosity: 0.05, weight: 3 },
  { cls: 'K', name: 'Orange dwarf', kelvin: 4500, luminosity: 0.35, weight: 3 },
  { cls: 'G', name: 'Yellow dwarf', kelvin: 5800, luminosity: 1.0, weight: 3 },
  { cls: 'F', name: 'White star', kelvin: 6900, luminosity: 2.5, weight: 2 },
  { cls: 'A', name: 'Blue-white star', kelvin: 9000, luminosity: 12, weight: 1 },
];

export type ClimateBand = 'Frozen' | 'Cold' | 'Temperate' | 'Warm' | 'Scorching';
export interface RingParams {
  inner: number; // multiples of planet radius
  outer: number;
  gap: number; // 0..1 across ring
  phase: number;
  colorA: Color;
  colorB: Color;
}

export interface PlanetParams {
  seed: bigint;
  index: number;
  name: string;
  speciesName: string;
  phonemes: PhonemeSet;
  star: StarType;

  orbitAU: number;
  axialTiltDeg: number;
  dayLengthHours: number;
  /** Scene radius in meters. */
  radius: number;
  sizeClass: 'Small' | 'Medium' | 'Large';
  gravity: number;
  atmosphereDensity: number;
  waterCoverage: number;
  geoActivity: number;
  meanTempC: number;
  humidity: number;

  climate: ClimateBand;
  humidityLabel: string;
  /** Most common land biome from a quick low-res climate run (drives the event choice). */
  dominantBiome: Biome;
  /** Area fractions of land biomes from the same quick run. */
  biomeSummary: [Biome, number][];
  /** Exotic biome substitutions for this world. */
  exotics: ExoticMap;
  terrain: TerrainParams;
  /** Orbital year length (seconds of real time) and starting phase 0..1. */
  yearSeconds: number;
  yearOffset: number;
  palette: PlanetPalette;
  cloudCover: number;
  /** Noise threshold that yields roughly `waterCoverage` ocean. */
  seaLevel: number;
  rings: RingParams | null;
  event: EventHint;
  /** Offsets into noise space so every planet samples different terrain. */
  noiseOffset: [number, number, number];
  cloudOffset: [number, number, number];
}

function climateBand(t: number): ClimateBand {
  if (t < -25) return 'Frozen';
  if (t < 0) return 'Cold';
  if (t < 22) return 'Temperate';
  if (t < 40) return 'Warm';
  return 'Scorching';
}

function humidityLabel(h: number): string {
  if (h < 0.2) return 'Arid';
  if (h < 0.4) return 'Dry';
  if (h < 0.6) return 'Mild';
  if (h < 0.8) return 'Humid';
  return 'Drenched';
}

export function generatePlanet(seed: bigint, index: number, star: StarType): PlanetParams {
  const rng = new Rng(seed);
  const phys = rng.fork('physics');
  const nameRng = rng.fork('names');
  const colorRng = rng.fork('palette');

  const phonemes = new PhonemeSet(nameRng);
  const name = planetName(phonemes, nameRng);
  const species = speciesName(phonemes, nameRng);

  // Orbit around the habitable zone so most worlds are pleasant but varied.
  const atmosphereDensity = phys.range(0.35, 1.7);
  const greenhouse = atmosphereDensity * phys.range(12, 34);
  // Cozy by design: most worlds are temperate, with some frozen and scorching ones.
  // The orbit is then solved from the star's luminosity so the physics stays consistent.
  const meanTempC = clamp(12 + phys.normal() * 17, -45, 70);
  const eqK = meanTempC + 273 + 18 - greenhouse;
  const orbitAU = Math.pow((278 * Math.pow(star.luminosity, 0.25)) / Math.max(eqK, 120), 2);

  let waterCoverage = phys.range(0.08, 0.92);
  if (meanTempC > 55) waterCoverage *= 0.4;
  const geoActivity = Math.pow(phys.next(), 1.4);
  const axialTiltDeg = phys.chance(0.1) ? phys.range(40, 85) : phys.range(0, 32);
  const dayLengthHours = phys.range(8, 60);
  const radius = phys.range(18_000, 42_000);
  const sizeClass = radius < 26_000 ? 'Small' : radius < 34_000 ? 'Medium' : 'Large';
  const gravity = clamp((radius / 30_000) * phys.range(0.75, 1.25), 0.35, 1.8);

  const humidity = clamp(
    waterCoverage * 0.75 + atmosphereDensity * 0.15 + phys.range(-0.12, 0.12) - (meanTempC > 40 ? 0.15 : 0),
    0, 1,
  );
  const seaLevel = 0.2 * probit(waterCoverage);
  const off = rng.fork('noise');
  const noiseOffset: [number, number, number] = [off.range(-60, 60), off.range(-60, 60), off.range(-60, 60)];
  const cloudOffset: [number, number, number] = [off.range(-60, 60), off.range(-60, 60), off.range(-60, 60)];
  const terrain: TerrainParams = { offset: noiseOffset, sea: seaLevel, geo: geoActivity, radius, heightScale: radius * 0.06 };

  // Exotic flavor: some worlds swap a familiar biome for something stranger.
  const exRng = rng.fork('exotics');
  const exotics: ExoticMap = {};
  const nEx = exRng.next() < 0.4 ? 0 : exRng.next() < 0.7 ? 1 : 2;
  for (const [from, to] of exRng.shuffle([...EXOTIC_OPTIONS]).slice(0, nEx)) if (!exotics[from]) exotics[from] = to;

  // Quick, low-res climate run: the same model the renderer uses at full resolution.
  const summary = simulateClimate({
    terrain, meanTempC, axialTiltDeg, dayLengthHours, atmosphereDensity, humidity, geo: geoActivity, exotics,
  }, 40, 20).stats.biomes;
  const biome: Biome = summary[0]?.[0] ?? 'Desert';
  const palette = makePalette(colorRng, { tempC: meanTempC, humidity });

  const rings: RingParams | null = phys.chance(0.28)
    ? {
        inner: phys.range(1.35, 1.6),
        outer: phys.range(1.9, 2.5),
        gap: phys.range(0.35, 0.75),
        phase: phys.range(0, 100),
        colorA: palette.ringA,
        colorB: palette.ringB,
      }
    : null;

  const event = pickEvent(rng.fork('event'), {
    tempC: meanTempC, water: waterCoverage, humidity, geo: geoActivity,
    atmosphere: atmosphereDensity, biome,
  });

  return {
    seed, index, name, speciesName: species, phonemes, star,
    orbitAU, axialTiltDeg, dayLengthHours, radius, sizeClass, gravity,
    atmosphereDensity, waterCoverage, geoActivity, meanTempC, humidity,
    climate: climateBand(meanTempC),
    humidityLabel: humidityLabel(humidity),
    dominantBiome: biome,
    biomeSummary: summary,
    exotics,
    terrain,
    yearSeconds: 600 * Math.pow(orbitAU / Math.sqrt(star.luminosity), 1.5),
    yearOffset: phys.next(),
    palette,
    cloudCover: clamp(humidity * 0.6 + phys.range(0.05, 0.3), 0.08, 0.8),
    seaLevel,
    rings,
    event,
    noiseOffset,
    cloudOffset,
  };
}
