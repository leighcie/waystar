import { Vector3 } from 'three';
import { deriveSeed, Rng } from '../core/rng';
import { BIOMES, type Biome } from '../climate/biomes';
import type { ClimateGrid } from '../climate/ClimateSim';
import { LAPSE } from '../climate/ClimateSim';
import { elevation, FULL_DETAIL, type TerrainParams } from '../terrain/heightfield';
import type { PlanetParams } from '../galaxy/planetGen';
import { AlienSpecies, generateSpecies } from '../species/SpeciesGen';

/** What the village planner needs to know about a planet (PlanetBody satisfies it). */
export interface PlanetLike {
  info: { params: PlanetParams };
  terrainParams: TerrainParams;
  climate: ClimateGrid;
}

export interface BuildingPlan {
  /** Planet-local position of the building origin (on the highest ground under it). */
  pos: Vector3;
  /** Unit tangent the door faces (toward the plaza). */
  facing: Vector3;
  scale: number;
  /** Foundation depth below the origin to meet the lowest ground. */
  depth: number;
  hall: boolean;
  /** Doorstep (planet-local), where villagers go in and out. */
  door: Vector3;
  seed: bigint;
}

export interface VillagePlan {
  name: string;
  species: AlienSpecies;
  /** Planet-local center of the plaza (on the ground) and its unit up vector. */
  center: Vector3;
  up: Vector3;
  /** Tangent basis at the center. */
  t1: Vector3;
  t2: Vector3;
  biome: Biome;
  radius: number;
  buildings: BuildingPlan[];
  lanterns: Vector3[];
  stones: Vector3[];
  plazaRadius: number;
  villagers: number;
  /** Where the ship should touch down (just outside the houses). */
  landing: Vector3;
}

function climateCell(g: ClimateGrid, d: Vector3): number {
  const lat = Math.asin(Math.max(-1, Math.min(1, d.y)));
  const lon = Math.atan2(d.z, d.x);
  const i = Math.min(g.width - 1, Math.floor(((lon + Math.PI) / (2 * Math.PI)) * g.width));
  const j = Math.min(g.height - 1, Math.floor(((Math.PI / 2 - lat) / Math.PI) * g.height));
  return j * g.width + i;
}

function basis(up: Vector3): [Vector3, Vector3] {
  const a = Math.abs(up.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
  const t1 = a.cross(up).normalize();
  return [t1, up.clone().cross(t1).normalize()];
}

/** Direction at a tangent offset (meters) from `up`. */
function offsetDir(up: Vector3, t1: Vector3, t2: Vector3, x: number, z: number, R: number): Vector3 {
  return up.clone().multiplyScalar(R).addScaledVector(t1, x).addScaledVector(t2, z).normalize();
}

/**
 * Picks the village site: dry, gently sloped land, preferably near water and in
 * a common biome, not too close to the poles. Deterministic per planet.
 */
export function findVillageSite(p: PlanetLike): { dir: Vector3; nearWater: boolean } | null {
  const params = p.info.params;
  const tp = p.terrainParams;
  const R = tp.radius;
  const rng = new Rng(deriveSeed(params.seed, 'village-site'));
  const N = 600;
  const rot = new Vector3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).normalize();
  const rotA = rng.range(0, Math.PI * 2);
  const common = new Set(params.biomeSummary.slice(0, 3).map(([b]) => b));
  let best: { dir: Vector3; nearWater: boolean } | null = null;
  let bestScore = -Infinity;
  const e = (d: Vector3) => elevation(d.x, d.y, d.z, tp, 6);
  for (let k = 0; k < N; k++) {
    const z = 1 - (2 * (k + 0.5)) / N, r = Math.sqrt(1 - z * z), phi = k * 2.399963;
    const d = new Vector3(r * Math.cos(phi), z, r * Math.sin(phi)).applyAxisAngle(rot, rotA);
    if (Math.abs(d.y) > 0.8) continue;
    const e0 = e(d);
    if (e0 < 3) continue;
    const [t1, t2] = basis(d);
    let rough = 0;
    for (const [x, y] of [[40, 0], [-40, 0], [0, 40], [0, -40], [28, 28], [-28, -28]]) rough = Math.max(rough, Math.abs(e(offsetDir(d, t1, t2, x, y, R)) - e0));
    let water = 0;
    for (let a = 0; a < 8; a++) if (e(offsetDir(d, t1, t2, Math.cos(a) * 260, Math.sin(a) * 260, R)) < 0) water++;
    const biome = BIOMES[p.climate.biome[climateCell(p.climate, d)]] as Biome | 'Ocean';
    if (biome === 'Ocean') continue;
    const score = -rough * 0.5 - Math.max(0, rough - 8) * 2 - Math.max(0, e0 - tp.heightScale * 0.35) * 0.05 + (water > 0 && water < 6 ? 4 : 0) + (common.has(biome) ? 3 : 0) + (biome === 'Glacier' ? -6 : 0) - Math.abs(d.y) * 3;
    if (score > bestScore) { bestScore = score; best = { dir: d, nearWater: water > 0 }; }
  }
  return best;
}

export function planVillage(p: PlanetLike): VillagePlan | null {
  const site = findVillageSite(p);
  if (!site) return null;
  const params = p.info.params;
  const tp = p.terrainParams;
  const R = tp.radius;
  const rng = new Rng(deriveSeed(params.seed, 'village'));
  const up = site.dir.clone();
  const [t1, t2] = basis(up);
  const g = p.climate;
  const cell = climateCell(g, up);
  const ground = (d: Vector3) => elevation(d.x, d.y, d.z, tp, FULL_DETAIL);
  const e0 = ground(up);
  const biome = BIOMES[g.biome[cell]] as Biome;
  const localT = g.seaTemp[cell] - LAPSE * Math.max(0, e0);
  const species = generateSpecies(params, biome === ('Ocean' as never) ? params.dominantBiome : biome, site.nearWater, localT);
  const allowWater = species.architecture === 'stilt';
  const at = (x: number, z: number) => offsetDir(up, t1, t2, x, z, R);
  const center = up.clone().multiplyScalar(R + Math.max(0, e0));

  const buildings: BuildingPlan[] = [];
  const plazaRadius = 8;
  const rings: [number, number][] = [[17, rng.int(4, 6)], [29, rng.int(4, 7)]];
  let hallPlaced = false;
  for (const [ringR, count] of rings) {
    const a0 = rng.range(0, Math.PI * 2);
    for (let k = 0; k < count; k++) {
      const a = a0 + (k / count) * Math.PI * 2 + rng.range(-0.18, 0.18);
      const rr = ringR + rng.range(-2.5, 2.5);
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      const hall = !hallPlaced && ringR === rings[0][0];
      const scale = hall ? 1.45 : rng.range(0.85, 1.1);
      const fr = 3 * scale;
      const d = at(x, z);
      const samples = [ground(d)];
      for (let s = 0; s < 6; s++) samples.push(ground(at(x + Math.cos(s) * fr, z + Math.sin(s) * fr)));
      const hi = Math.max(...samples), lo = Math.min(...samples);
      if (hi - lo > 4.5) continue;
      if (!allowWater && lo < 0.4) continue;
      if (allowWater && lo < -2.2) continue;
      // Not overlapping an earlier building.
      const pos = d.clone().multiplyScalar(R + (allowWater ? Math.max(hi, 0) : hi));
      if (buildings.some((b) => b.pos.distanceTo(pos) < (b.scale + scale) * 3.4)) continue;
      const facing = center.clone().sub(pos);
      const upHere = d.clone();
      facing.addScaledVector(upHere, -facing.dot(upHere)).normalize();
      const door = pos.clone().addScaledVector(facing, fr + 1.6);
      const dd = door.clone().normalize();
      door.copy(dd).multiplyScalar(R + Math.max(0, ground(dd)));
      buildings.push({ pos, facing, scale, depth: Math.max(0, pos.length() - R - lo), hall, door, seed: deriveSeed(params.seed, 'house', buildings.length) });
      if (hall) hallPlaced = true;
    }
  }

  // Stepping stones from each door toward the plaza, lanterns around the plaza and paths.
  const stones: Vector3[] = [];
  const lanterns: Vector3[] = [];
  const onGround = (pt: Vector3) => { const d = pt.clone().normalize(); return d.multiplyScalar(R + Math.max(0, ground(d))); };
  for (const b of buildings) {
    const from = b.door, to = center;
    const n = Math.floor(from.distanceTo(to) / 1.4);
    for (let k = 1; k < n; k++) {
      const pt = from.clone().lerp(to, k / n);
      const off = pt.clone().sub(center);
      if (off.length() < plazaRadius * 0.6) break;
      stones.push(onGround(pt.add(new Vector3(rng.range(-0.25, 0.25), 0, rng.range(-0.25, 0.25)))));
    }
    if (rng.chance(0.6)) {
      const side = b.facing.clone().cross(b.door.clone().normalize()).multiplyScalar(1.4);
      lanterns.push(onGround(b.door.clone().add(side)));
    }
  }
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + 0.3;
    lanterns.push(onGround(at(Math.cos(a) * (plazaRadius + 1.2), Math.sin(a) * (plazaRadius + 1.2))));
  }

  // Landing pad: just beyond the outer ring, on the flattest nearby spot.
  let landing = at(42, 0), bestRough = Infinity;
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    const d = at(Math.cos(a) * 44, Math.sin(a) * 44);
    const ec = ground(d);
    if (ec < 0.6) continue;
    let rough = 0;
    for (let s = 0; s < 4; s++) rough = Math.max(rough, Math.abs(ground(at(Math.cos(a) * 44 + Math.cos(s * 1.57) * 6, Math.sin(a) * 44 + Math.sin(s * 1.57) * 6)) - ec));
    if (rough < bestRough) { bestRough = rough; landing = d; }
  }

  return {
    name: params.phonemes.word(rng, 2, 3),
    species,
    center,
    up,
    t1,
    t2,
    biome,
    radius: 38,
    buildings,
    lanterns,
    stones,
    plazaRadius,
    villagers: Math.max(5, Math.min(12, buildings.length + rng.int(1, 3))),
    landing,
  };
}
