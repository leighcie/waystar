import { Color, SRGBColorSpace } from 'three';
import { deriveSeed, Rng } from '../core/rng';
import { hsl } from '../core/color';
import type { Biome } from '../climate/biomes';
import type { PlanetParams } from '../galaxy/planetGen';

export type Architecture = 'dome' | 'stilt' | 'burrow' | 'mushroom' | 'hut';
export type Personality = 'cheerful' | 'formal' | 'anxious' | 'playful';

export const ARCHITECTURE_LABEL: Record<Architecture, string> = {
  dome: 'domed adobe homes',
  stilt: 'stilt houses',
  burrow: 'turf-roofed burrows',
  mushroom: 'grown mushroom houses',
  hut: 'timber roundhouses',
};

export interface AlienSpecies {
  name: string;
  personality: Personality;
  /** Body */
  height: number;
  build: 'round' | 'slender' | 'stocky';
  headShape: 'round' | 'tall' | 'wide';
  eyes: 1 | 2 | 3;
  eyeSize: number;
  headgear: 'none' | 'ears' | 'antennae' | 'horns' | 'crest';
  arms: 2 | 4;
  tail: boolean;
  skin: Color;
  skinAccent: Color;
  pattern: 'plain' | 'spots' | 'stripes';
  /** Clothing & culture */
  garment: 'robe' | 'tunic' | 'poncho';
  cloth: Color;
  trim: Color;
  hat: 'none' | 'wide' | 'hood' | 'crown';
  ornament: 'beads' | 'scarf' | 'none';
  architecture: Architecture;
  /** Voice: base pitch (Hz) and syllables per second. */
  voicePitch: number;
  voiceRate: number;
  seed: bigint;
}

const HOT_DRY: Biome[] = ['Desert', 'Savanna', 'Volcanic Wasteland'];
const WET: Biome[] = ['Swamp', 'Bioluminescent Marsh', 'Rainforest'];
const COLD: Biome[] = ['Glacier', 'Tundra', 'Taiga', 'Crystal Fields'];

/** Culture follows climate: where the village is decides how it builds. */
export function architectureFor(biome: Biome, nearWater: boolean, tempC: number): Architecture {
  if (biome === 'Fungal Forest') return 'mushroom';
  if (COLD.includes(biome) || tempC < -2) return 'burrow';
  if (WET.includes(biome) || (nearWater && tempC > 18)) return 'stilt';
  if (HOT_DRY.includes(biome) || tempC > 28) return 'dome';
  return 'hut';
}

export function generateSpecies(p: PlanetParams, biome: Biome, nearWater: boolean, localTempC: number): AlienSpecies {
  const r = new Rng(deriveSeed(p.seed, 'species'));
  const architecture = architectureFor(biome, nearWater, localTempC);
  const fol = p.palette.foliage.getHSL({ h: 0, s: 0, l: 0 }, SRGBColorSpace);
  const skinH = (fol.h + r.range(0.25, 0.75)) % 1;
  const skin = hsl(skinH, r.range(0.35, 0.65), r.range(0.45, 0.62));
  const clothH = (skinH + r.pick([0.5, 0.33, 0.66, 0.15])) % 1;
  const cold = architecture === 'burrow';
  const hot = architecture === 'dome';
  return {
    name: p.speciesName,
    personality: r.pick<Personality>(['cheerful', 'formal', 'anxious', 'playful']),
    height: r.range(1.25, 2.2),
    build: r.pick(['round', 'slender', 'stocky'] as const),
    headShape: r.pick(['round', 'tall', 'wide'] as const),
    eyes: r.weighted([1, 2, 3] as const, [1, 5, 1.5]),
    eyeSize: r.range(0.16, 0.3),
    headgear: r.pick(['none', 'ears', 'antennae', 'horns', 'crest'] as const),
    arms: r.chance(0.2) ? 4 : 2,
    tail: r.chance(0.4),
    skin,
    skinAccent: hsl(skinH + r.range(-0.08, 0.08), r.range(0.5, 0.8), r.range(0.3, 0.45)),
    pattern: r.pick(['plain', 'spots', 'stripes'] as const),
    garment: cold ? r.pick(['robe', 'poncho'] as const) : hot ? r.pick(['robe', 'tunic'] as const) : r.pick(['robe', 'tunic', 'poncho'] as const),
    cloth: hsl(clothH, r.range(0.45, 0.75), r.range(0.42, 0.58)),
    trim: hsl(clothH + 0.5, 0.7, 0.62),
    hat: cold ? 'hood' : hot ? r.pick(['wide', 'none'] as const) : r.pick(['none', 'crown', 'wide', 'none'] as const),
    ornament: r.pick(['beads', 'scarf', 'none'] as const),
    architecture,
    voicePitch: r.range(180, 420),
    voiceRate: r.range(7, 12),
    seed: deriveSeed(p.seed, 'species-geo'),
  };
}

const GREETINGS: Record<AlienSpecies['personality'], string[]> = {
  cheerful: [
    'Oh! A sky-traveler! Welcome, welcome. You picked a wonderful day to drop by!',
    'Hello, hello! Your ship is so shiny. Come in, come in!',
    'A visitor! Everyone, a visitor! Oh, this is the best day.',
  ],
  formal: [
    'Greetings, traveler. The village of {village} receives you with honor.',
    'Welcome. I am {name}. Please, consider our home your own.',
    'Traveler. Your arrival was foretold by the evening winds. Or so the elders insist.',
  ],
  anxious: [
    "Oh! Oh my. You startled me. You're friendly, aren't you? Yes. Good. Welcome!",
    "A stranger! Sorry, sorry, we don't get many. Hello! Hi. Hello.",
    "Please don't mind the mess. Things have been... a lot, lately.",
  ],
  playful: [
    'Ha! Did you fall out of the sky? Can I try? No? Later, then!',
    "Bet you can't guess my name. ...It's {name}! Hi!",
    'Tag! You are it. Just kidding. Welcome to {village}!',
  ],
};

const SMALL_TALK = [
  'The {plant} smell sweetest just after rain.',
  "Have you seen the {creature}? They're shy, but very soft.",
  'My grandmother built that house. The roof still leaks. We love it anyway.',
  'At night the whole valley hums. You get used to it.',
  'We trade with the far villages when the winds are kind.',
];

export interface DialogueLine {
  alien: string;
  english: string;
}

/** A generated line: gibberish in the planet's phonemes plus its translation. */
export function dialogueLine(p: PlanetParams, sp: AlienSpecies, villager: string, village: string, rng: Rng, kind: 'greet' | 'event' | 'chat', extra: { plant?: string; creature?: string } = {}): DialogueLine {
  let english: string;
  if (kind === 'greet') english = rng.pick(GREETINGS[sp.personality]);
  else if (kind === 'event') english = `${p.event.hint} We could really use a hand. Come back soon, will you?`;
  else english = rng.pick(SMALL_TALK);
  english = english
    .replace('{village}', village).replace('{name}', villager)
    .replace('{plant}', extra.plant ?? 'blossoms').replace('{creature}', extra.creature ?? 'little ones');
  const words = Math.max(3, Math.min(9, Math.round(english.split(' ').length * 0.55)));
  const alien = Array.from({ length: words }, () => p.phonemes.word(rng, 1, 2).toLowerCase()).join(' ');
  return { alien: alien.charAt(0).toUpperCase() + alien.slice(1) + (english.endsWith('?') ? '?' : english.endsWith('!') ? '!' : '.'), english };
}
