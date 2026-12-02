import { Rng } from '../core/rng';
import type { Biome } from '../climate/biomes';

/**
 * Data-driven event catalog. In Phase 1 only the preconditions (weights) and
 * scan-card hints are used; Phase 7 adds setup/objectives/rewards per template.
 */
export type EventId =
  | 'crop_failure' | 'shelter_rebuild' | 'flood' | 'volcano' | 'babysitting'
  | 'bazaar' | 'race' | 'migration' | 'festival';

export interface EventContext {
  tempC: number;
  water: number;
  humidity: number;
  geo: number;
  atmosphere: number;
  biome: Biome;
}

export interface EventTemplateInfo {
  id: EventId;
  title: string;
  hints: string[];
  /** 0 = cannot happen here. Higher = more likely. */
  weight(ctx: EventContext): number;
}

export interface EventHint {
  id: EventId;
  title: string;
  hint: string;
}

const OPEN_LAND: Biome[] = ['Grassland', 'Savanna', 'Tundra'];
const GLOWY: Biome[] = ['Bioluminescent Marsh', 'Fungal Forest', 'Crystal Fields'];

export const EVENT_TEMPLATES: EventTemplateInfo[] = [
  {
    id: 'crop_failure', title: 'Crop Failure',
    hints: ['The fields are withering. The harvest is in danger.', 'A blight has crept through the crop rows.'],
    weight: (c) => 0.4 + 2.5 * (1 - c.humidity) + (c.tempC > 30 ? 1 : 0),
  },
  {
    id: 'shelter_rebuild', title: 'Shelter Rebuild',
    hints: ['A storm tore the roofs off half the village.', "Last night's gale left homes in pieces."],
    weight: (c) => 0.5 + c.atmosphere * 1.2 + c.humidity,
  },
  {
    id: 'flood', title: 'Flood Escape',
    hints: ['The rivers are rising, and fast.', 'Nine days of rain. The lowlands are going under.'],
    weight: (c) => (c.water > 0.5 ? 1 + c.water * 2.5 : 0),
  },
  {
    id: 'volcano', title: 'Volcanic Eruption',
    hints: ['The mountain is rumbling and smoking.', 'Lava is creeping toward the terraces.'],
    weight: (c) => (c.geo > 0.55 ? c.geo * 4 : 0) + (c.biome === 'Volcanic Wasteland' ? 3 : 0),
  },
  {
    id: 'babysitting', title: 'Babysitting',
    hints: ['A frazzled parent needs someone to mind the little ones.', 'Market errands, four kids, one pair of hands. Help?'],
    weight: () => 1.2,
  },
  {
    id: 'bazaar', title: 'Bazaar',
    hints: ['Market day! Stalls are going up all over the square.', 'Traders from three valleys have come to haggle.'],
    weight: () => 1.2,
  },
  {
    id: 'race', title: 'Hover Race',
    hints: ['Racers are lining up at the starting gate.', 'The annual valley run starts at sundown.'],
    weight: (c) => (c.tempC > -15 && c.tempC < 40 ? 1.3 : 0.4),
  },
  {
    id: 'migration', title: 'Animal Migration',
    hints: ['The great herds are on the move toward the river.', 'Thousands of creatures need to cross the canyon.'],
    weight: (c) => 0.6 + (OPEN_LAND.includes(c.biome) ? 1.6 : 0),
  },
  {
    id: 'festival', title: 'Festival Preparation',
    hints: ['Glowflowers are blooming. The lantern festival is near.', 'Everyone is rehearsing the moon dance.'],
    weight: (c) => 1 + (GLOWY.includes(c.biome) ? 1.5 : 0),
  },
];

export function pickEvent(rng: Rng, ctx: EventContext): EventHint {
  const t = rng.weighted(EVENT_TEMPLATES, EVENT_TEMPLATES.map((e) => e.weight(ctx)));
  return { id: t.id, title: t.title, hint: rng.pick(t.hints) };
}
