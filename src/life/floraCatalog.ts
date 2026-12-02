import { Color, SRGBColorSpace } from 'three';
import { deriveSeed, Rng } from '../core/rng';
import { hsl } from '../core/color';
import type { Biome } from '../climate/biomes';
import type { PlanetParams } from '../galaxy/planetGen';
import { biomeLooks } from '../climate/biomeColors';
import { accentFor, KIND_INFO, PlantKind, PlantSpecies } from './plants';

/** What grows where, and how densely (plants per m²). */
export const BIOME_FLORA: Record<Biome, [PlantKind, number][]> = {
  Glacier: [['crystal', 0.0004], ['grass', 0.02]],
  Tundra: [['grass', 0.3], ['flower', 0.02], ['shrub', 0.003]],
  Taiga: [['conifer', 0.006], ['shrub', 0.003], ['grass', 0.18]],
  'Temperate Forest': [['tree', 0.005], ['shrub', 0.004], ['grass', 0.25], ['flower', 0.03]],
  Grassland: [['grass', 0.7], ['flower', 0.05], ['shrub', 0.0015], ['tree', 0.0005]],
  Desert: [['cactus', 0.0015], ['shrub', 0.001], ['spiral', 0.0003]],
  Savanna: [['grass', 0.45], ['tree', 0.0009], ['shrub', 0.0015]],
  Rainforest: [['tree', 0.008], ['shrub', 0.006], ['pod', 0.002], ['grass', 0.05], ['flower', 0.03]],
  Swamp: [['reed', 0.1], ['tree', 0.002], ['shrub', 0.003]],
  'Volcanic Wasteland': [['spiral', 0.0006], ['crystal', 0.0004]],
  'Crystal Fields': [['crystal', 0.004], ['grass', 0.03]],
  'Fungal Forest': [['giantMushroom', 0.004], ['mushroom', 0.05], ['spores', 0.015], ['grass', 0.03]],
  'Bioluminescent Marsh': [['reed', 0.08], ['pod', 0.006], ['spores', 0.025]],
};

const GLOWY: Biome[] = ['Bioluminescent Marsh', 'Fungal Forest', 'Crystal Fields'];

/**
 * One species per (biome, kind) present on the planet, deterministic from the
 * planet seed. Colors come from the same biome looks the terrain uses, so the
 * plants belong to the ground they stand on.
 */
export function buildFloraCatalog(p: PlanetParams, biomes: Biome[]): PlantSpecies[] {
  const looks = biomeLooks(p.palette);
  const species: PlantSpecies[] = [];
  let id = 0;
  for (const biome of biomes) {
    for (const [kind, density] of BIOME_FLORA[biome] ?? []) {
      const rng = new Rng(deriveSeed(p.seed, 'flora', biome, kind));
      const look = looks[biome];
      const glowy = GLOWY.includes(biome);
      const leaf = biome === 'Glacier' || biome === 'Crystal Fields' ? look.alt.clone() : look.base.clone().lerp(look.alt, rng.range(0, 0.5));
      // Plants read a little more saturated/darker than the ground beneath them.
      const lh = leaf.getHSL({ h: 0, s: 0, l: 0 }, SRGBColorSpace);
      // Grass sits close to the ground color (it IS the ground, up close); larger plants read a
      // little darker and more saturated so they stand out against it.
      const leafCol = kind === 'grass'
        ? hsl(lh.h + rng.range(-0.02, 0.02), Math.min(1, lh.s * 1.05), lh.l * rng.range(0.82, 0.95))
        : hsl(lh.h + rng.range(-0.03, 0.03), Math.min(1, lh.s * 1.15 + 0.05), lh.l * rng.range(0.7, 0.95));
      const stem = p.palette.rock.clone().lerp(new Color(0.12, 0.08, 0.05), 0.4);
      const accent = glowy ? look.alt.clone() : accentFor(leafCol, rng);
      const glow = kind === 'spores' || kind === 'pod' ? 1 : glowy ? rng.range(0.4, 0.9) : kind === 'crystal' ? 0.3 : 0;
      species.push({
        id: id++,
        kind,
        name: `${p.phonemes.word(rng, 2, 3)} ${KIND_INFO[kind].label}`,
        layer: KIND_INFO[kind].layer,
        biome,
        density,
        geometrySeed: deriveSeed(p.seed, 'flora-geo', biome, kind),
        colors: [leafCol, stem, accent],
        glow,
        style: kind === 'tree' ? (biome === 'Savanna' ? 1 : biome === 'Swamp' ? 2 : rng.chance(0.25) ? 2 : 0)
          : kind === 'grass' ? (biome === 'Savanna' || biome === 'Swamp' ? 1 : 0) : 0,
        clumpOffset: [rng.range(-50, 50), rng.range(-50, 50), rng.range(-50, 50)],
      });
    }
  }
  return species;
}
