/**
 * Biome catalog and Whittaker-style classification (temperature × moisture).
 * Shared by the CPU climate sim (exact class per cell) and the GPU LUT
 * (smoothly blended colors), so both agree on where each biome lives.
 */

export const BIOMES = [
  'Ocean', 'Glacier', 'Tundra', 'Taiga', 'Temperate Forest', 'Grassland', 'Desert', 'Savanna',
  'Rainforest', 'Swamp', 'Volcanic Wasteland', 'Crystal Fields', 'Fungal Forest', 'Bioluminescent Marsh',
] as const;

export type BiomeId = (typeof BIOMES)[number];
export type Biome = Exclude<BiomeId, 'Ocean'>;

export const BIOME_INDEX = Object.fromEntries(BIOMES.map((b, i) => [b, i])) as Record<BiomeId, number>;

/** Flat, distinct colors for the debug overlay / climate map (not the in-game look). */
export const BIOME_DEBUG_COLORS: Record<BiomeId, string> = {
  Ocean: '#1d4e89',
  Glacier: '#f2f6ff',
  Tundra: '#9fb4a8',
  Taiga: '#2f6b4f',
  'Temperate Forest': '#3f9b3a',
  Grassland: '#a8cf5a',
  Desert: '#e8c872',
  Savanna: '#c9a84a',
  Rainforest: '#0f7a3c',
  Swamp: '#4d6b3a',
  'Volcanic Wasteland': '#3a1f1f',
  'Crystal Fields': '#b7a6ff',
  'Fungal Forest': '#d9559a',
  'Bioluminescent Marsh': '#22d3c5',
};

/** Per-planet exotic substitutions, e.g. { 'Temperate Forest': 'Fungal Forest' }. */
export type ExoticMap = Partial<Record<Biome, Biome>>;

export const EXOTIC_OPTIONS: [Biome, Biome][] = [
  ['Temperate Forest', 'Fungal Forest'],
  ['Rainforest', 'Fungal Forest'],
  ['Swamp', 'Bioluminescent Marsh'],
  ['Tundra', 'Crystal Fields'],
  ['Desert', 'Crystal Fields'],
  ['Taiga', 'Crystal Fields'],
];

/** Standard Whittaker classes. t = °C (annual mean at the surface), m = moisture index 0..1. */
export function whittaker(t: number, m: number): Biome {
  if (t < -12) return 'Glacier';
  if (t < -2) return m < 0.35 ? 'Tundra' : 'Taiga';
  if (t < 18) {
    if (m < 0.15) return 'Desert';
    if (m < 0.42) return 'Grassland';
    if (m < 0.88) return 'Temperate Forest';
    return 'Swamp';
  }
  if (m < 0.2) return 'Desert';
  if (m < 0.45) return 'Savanna';
  if (m < 0.88) return 'Rainforest';
  return 'Swamp';
}

export function classify(t: number, m: number, volcanic: number, exotics: ExoticMap): Biome {
  if (volcanic > 0.5) return 'Volcanic Wasteland';
  const b = whittaker(t, m);
  return exotics[b] ?? b;
}
