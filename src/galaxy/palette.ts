import { Color } from 'three';
import { Rng } from '../core/rng';
import { hsl } from '../core/color';
import { lerpHue, smoothstep } from '../core/math';

export interface PlanetPalette {
  deepWater: Color;
  shallowWater: Color;
  beach: Color;
  lowland: Color;
  foliage: Color;
  dryland: Color;
  rock: Color;
  snow: Color;
  cloud: Color;
  atmosphere: Color;
  sunset: Color;
  ringA: Color;
  ringB: Color;
}

type Scheme = 'analogous' | 'complementary' | 'triadic' | 'split';
const SCHEME_OFFSETS: Record<Scheme, [water: number, sky: number]> = {
  analogous: [0.12, -0.1],
  complementary: [0.5, 0.42],
  triadic: [0.333, 0.667],
  split: [0.42, 0.58],
};

/**
 * Picks a coherent, saturated palette from color-harmony rules, nudged by the
 * climate (cold worlds desaturate and lighten, hot worlds push toward warm dry tones).
 */
export function makePalette(rng: Rng, climate: { tempC: number; humidity: number }): PlanetPalette {
  const base = rng.next();
  const scheme = rng.pick<Scheme>(['analogous', 'complementary', 'triadic', 'split']);
  const [waterOff, skyOff] = SCHEME_OFFSETS[scheme];
  const cold = 1 - smoothstep(-25, 5, climate.tempC);
  const hot = smoothstep(25, 55, climate.tempC);

  const foliageH = base;
  const waterH = base + waterOff + rng.range(-0.04, 0.04);
  const skyH = base + skyOff + rng.range(-0.05, 0.05);
  const dryH = lerpHue(base, rng.range(0.03, 0.12), 0.55 + 0.35 * hot);
  const sat = rng.range(0.5, 0.82) * (1 - 0.45 * cold);

  return {
    deepWater: hsl(waterH, 0.7, 0.16),
    shallowWater: hsl(waterH + 0.03, 0.62, 0.36),
    beach: hsl(dryH, 0.38, 0.66),
    lowland: hsl(foliageH + rng.range(-0.06, 0.06), sat * 0.8, 0.42 + 0.1 * cold),
    foliage: hsl(foliageH, sat, 0.34 + 0.12 * cold),
    dryland: hsl(dryH, rng.range(0.4, 0.62), 0.52),
    rock: hsl(lerpHue(dryH, skyH, 0.5), rng.range(0.1, 0.25), 0.33),
    snow: hsl(skyH, 0.25, 0.92),
    cloud: hsl(skyH, 0.12, 0.96),
    atmosphere: hsl(skyH, 0.78, 0.6),
    sunset: hsl(lerpHue(skyH, 0.04, 0.7), 0.88, 0.6),
    ringA: hsl(dryH, 0.3, 0.72),
    ringB: hsl(skyH, 0.35, 0.55),
  };
}
