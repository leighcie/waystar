import type { EventFactory } from './EventRuntime';
import { CropFailure, ShelterRebuild } from './kinds/farm';
import { Babysitting, Bazaar, Festival } from './kinds/social';
import { Flood, Migration, Volcano } from './kinds/rescue';
import { HoverRace } from './kinds/race';

/** Every event template, by id. Adding an event = one class + one line here. */
export const EVENT_FACTORIES: Record<string, EventFactory> = {
  crop_failure: (rt) => new CropFailure(rt),
  babysitting: (rt) => new Babysitting(rt),
  shelter_rebuild: (rt) => new ShelterRebuild(rt),
  flood: (rt) => new Flood(rt),
  volcano: (rt) => new Volcano(rt),
  bazaar: (rt) => new Bazaar(rt),
  race: (rt) => new HoverRace(rt),
  migration: (rt) => new Migration(rt),
  festival: (rt) => new Festival(rt),
};
