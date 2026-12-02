import { Color, SRGBColorSpace } from 'three';
import type { PlanetPalette } from '../galaxy/palette';
import { hsl } from '../core/color';
import { BIOME_DEBUG_COLORS, BiomeId, classify, ExoticMap } from './biomes';

export interface BiomeLook {
  /** Main ground color. */
  base: Color;
  /** Variation color; for glowing biomes this is also the glow color. */
  alt: Color;
  /** 0..1 night-time emission strength. */
  glow: number;
}

export type BiomeLooks = Record<BiomeId, BiomeLook>;

/** Lookup table domain: x = temperature, y = moisture. */
export const LUT_SIZE = 64;
export const LUT_T_MIN = -40;
export const LUT_T_MAX = 50;

const hslOf = (c: Color) => c.getHSL({ h: 0, s: 0, l: 0 }, SRGBColorSpace);
const tweak = (c: Color, dh: number, ds: number, dl: number) => {
  const { h, s, l } = hslOf(c);
  return hsl(h + dh, s + ds, l + dl);
};
const mix = (a: Color, b: Color, t: number) => a.clone().lerp(b, t);

/**
 * Per-biome colors derived from the planet's palette, so every world keeps one
 * coherent look while its biomes stay distinguishable.
 */
export function biomeLooks(pal: PlanetPalette): BiomeLooks {
  const fol = hslOf(pal.foliage);
  const water = hslOf(pal.deepWater);
  const sky = hslOf(pal.atmosphere);
  return {
    Ocean: { base: pal.deepWater, alt: pal.shallowWater, glow: 0 },
    Glacier: { base: pal.snow, alt: tweak(pal.snow, 0.02, 0.12, -0.14), glow: 0 },
    Tundra: { base: tweak(mix(pal.rock, pal.lowland, 0.35), 0, -0.08, 0.06), alt: mix(pal.snow, pal.rock, 0.45), glow: 0 },
    Taiga: { base: tweak(pal.foliage, 0.04, -0.12, -0.12), alt: tweak(pal.foliage, 0.07, -0.18, -0.04), glow: 0 },
    'Temperate Forest': { base: pal.foliage, alt: tweak(pal.foliage, -0.03, 0, -0.09), glow: 0 },
    Grassland: { base: tweak(mix(pal.lowland, pal.dryland, 0.18), 0, 0.02, 0.04), alt: mix(pal.lowland, pal.dryland, 0.45), glow: 0 },
    Desert: { base: pal.dryland, alt: tweak(pal.dryland, 0.015, -0.06, 0.1), glow: 0 },
    Savanna: { base: mix(pal.dryland, pal.lowland, 0.45), alt: tweak(pal.dryland, 0, 0.04, -0.07), glow: 0 },
    Rainforest: { base: tweak(pal.foliage, 0.02, 0.12, -0.1), alt: tweak(pal.foliage, -0.05, 0.1, -0.17), glow: 0 },
    Swamp: { base: tweak(mix(pal.foliage, pal.deepWater, 0.45), 0, -0.05, -0.04), alt: tweak(mix(pal.dryland, pal.rock, 0.5), 0, 0, -0.12), glow: 0 },
    'Volcanic Wasteland': { base: hsl(water.h, 0.12, 0.09), alt: hsl(0.04, 0.95, 0.55), glow: 0.85 },
    'Crystal Fields': { base: hsl(sky.h, 0.45, 0.78), alt: hsl(sky.h + 0.08, 0.75, 0.62), glow: 0.35 },
    'Fungal Forest': { base: hsl(fol.h + 0.5, 0.6, 0.42), alt: hsl(fol.h + 0.58, 0.72, 0.58), glow: 0.3 },
    'Bioluminescent Marsh': { base: hsl(water.h, 0.45, 0.17), alt: hsl(sky.h + 0.1, 0.9, 0.6), glow: 0.9 },
  };
}

export interface BiomeLuts {
  /** rgb = base color (sRGB), a = glow strength. */
  a: Uint8Array;
  /** rgb = alt / glow color (sRGB). */
  b: Uint8Array;
  /** Hard-edged debug colors (sRGB). */
  debug: Uint8Array;
}

/**
 * Bakes the Whittaker diagram into small textures. Each texel averages a 5×5
 * jittered neighborhood of (temperature, moisture), so biome borders blend
 * softly on the GPU, while the debug table stays hard-edged.
 */
export function buildBiomeLuts(looks: BiomeLooks, exotics: ExoticMap): BiomeLuts {
  const S = LUT_SIZE;
  const a = new Uint8Array(S * S * 4);
  const b = new Uint8Array(S * S * 4);
  const debug = new Uint8Array(S * S * 4);
  const ca = new Color(), cb = new Color(), tmp = new Color();
  const toByte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  const tRange = LUT_T_MAX - LUT_T_MIN;

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const t = LUT_T_MIN + ((x + 0.5) / S) * tRange;
      const m = (y + 0.5) / S;
      ca.setRGB(0, 0, 0); cb.setRGB(0, 0, 0);
      let glow = 0;
      for (let sy = -2; sy <= 2; sy++) {
        for (let sx = -2; sx <= 2; sx++) {
          const look = looks[classify(t + sx * 1.8, m + sy * 0.022, 0, exotics)];
          ca.add(look.base);
          cb.add(look.alt);
          glow += look.glow;
        }
      }
      ca.multiplyScalar(1 / 25); cb.multiplyScalar(1 / 25); glow /= 25;
      const o = (y * S + x) * 4;
      const sa = ca.getRGB({ r: 0, g: 0, b: 0 }, SRGBColorSpace);
      const sb = cb.getRGB({ r: 0, g: 0, b: 0 }, SRGBColorSpace);
      a[o] = toByte(sa.r); a[o + 1] = toByte(sa.g); a[o + 2] = toByte(sa.b); a[o + 3] = toByte(glow);
      b[o] = toByte(sb.r); b[o + 1] = toByte(sb.g); b[o + 2] = toByte(sb.b); b[o + 3] = 255;
      tmp.set(BIOME_DEBUG_COLORS[classify(t, m, 0, exotics)]);
      const sd = tmp.getRGB({ r: 0, g: 0, b: 0 }, SRGBColorSpace);
      debug[o] = toByte(sd.r); debug[o + 1] = toByte(sd.g); debug[o + 2] = toByte(sd.b); debug[o + 3] = 255;
    }
  }
  return { a, b, debug };
}
