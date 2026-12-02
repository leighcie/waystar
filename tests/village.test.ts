import { describe, expect, it } from 'vitest';
import { Mesh } from 'three';
import { Galaxy } from '../src/galaxy/Galaxy';
import { parseSeed, Rng } from '../src/core/rng';
import { simulateClimate } from '../src/climate/ClimateSim';
import { elevation, FULL_DETAIL } from '../src/terrain/heightfield';
import { planVillage, PlanetLike } from '../src/village/villagePlan';
import { architectureFor, dialogueLine, generateSpecies } from '../src/species/SpeciesGen';
import { buildAlienRig } from '../src/species/alienRig';
import { buildHouse, BuildingColors } from '../src/village/buildings';
import { Color } from 'three';

function planetLike(seed: string, idx: number): PlanetLike {
  const params = new Galaxy(parseSeed(seed)).sector().planets[idx].params;
  const climate = simulateClimate({
    terrain: params.terrain, meanTempC: params.meanTempC, axialTiltDeg: params.axialTiltDeg,
    dayLengthHours: params.dayLengthHours, atmosphereDensity: params.atmosphereDensity,
    humidity: params.humidity, geo: params.geoActivity, exotics: params.exotics,
  }, 96, 48);
  return { info: { params }, terrainParams: params.terrain, climate };
}

describe('species', () => {
  const p = planetLike('cozy', 3).info.params;

  it('derives architecture from climate', () => {
    expect(architectureFor('Desert', false, 35)).toBe('dome');
    expect(architectureFor('Swamp', true, 22)).toBe('stilt');
    expect(architectureFor('Tundra', false, -8)).toBe('burrow');
    expect(architectureFor('Fungal Forest', false, 15)).toBe('mushroom');
    expect(architectureFor('Temperate Forest', false, 12)).toBe('hut');
  });

  it('is deterministic and builds a valid rig', () => {
    const a = generateSpecies(p, 'Grassland', false, 15);
    const b = generateSpecies(p, 'Grassland', false, 15);
    expect(a).toEqual(b);
    expect(a.name).toBe(p.speciesName);
    const rig = buildAlienRig(a, new Rng(1n));
    expect(rig.legs.length).toBe(2);
    expect(rig.arms.length).toBe(a.arms);
    let meshes = 0;
    rig.root.traverse((o) => { if ((o as Mesh).isMesh) meshes++; });
    expect(meshes).toBeGreaterThan(4);
  });

  it('writes subtitled gibberish lines', () => {
    const sp = generateSpecies(p, 'Grassland', false, 15);
    const line = dialogueLine(p, sp, 'Zuu', 'Ombra', new Rng(5n), 'greet');
    expect(line.alien.length).toBeGreaterThan(3);
    expect(line.english.length).toBeGreaterThan(10);
    expect(line.english).not.toContain('{');
  });
});

describe('buildings', () => {
  const colors: BuildingColors = { wall: new Color(1, 1, 1), roof: new Color(1, 0, 0), wood: new Color(0.3, 0.2, 0.1), trim: new Color(0, 1, 0), light: new Color(1, 0.8, 0.4), stone: new Color(0.5, 0.5, 0.5) };
  for (const style of ['dome', 'hut', 'stilt', 'burrow', 'mushroom'] as const) {
    it(`builds a ${style}`, () => {
      const b = buildHouse(style, colors, new Rng(3n), 1, 1.5);
      expect(b.radius).toBeGreaterThan(1);
      expect(b.height).toBeGreaterThan(1);
      const pos = b.geometry.attributes.position.array as Float32Array;
      for (const v of pos) expect(Number.isFinite(v)).toBe(true);
    });
  }
});

describe('village plan', () => {
  for (const [seed, idx] of [['waystar', 0], ['cozy', 3], ['waystar', 1]] as const) {
    it(`plans a sane village on ${seed}#${idx}`, () => {
      const pl = planetLike(seed, idx);
      const plan = planVillage(pl)!;
      expect(plan).not.toBeNull();
      const tp = pl.terrainParams;
      const R = tp.radius;
      // Center on land.
      const c = plan.center.clone().normalize();
      expect(elevation(c.x, c.y, c.z, tp, FULL_DETAIL)).toBeGreaterThan(0);
      expect(plan.buildings.length).toBeGreaterThanOrEqual(3);
      // Buildings don't overlap and stay inside the village.
      for (let i = 0; i < plan.buildings.length; i++) {
        const a = plan.buildings[i];
        expect(a.pos.angleTo(plan.center) * R).toBeLessThan(plan.radius);
        for (let j = i + 1; j < plan.buildings.length; j++) {
          expect(a.pos.distanceTo(plan.buildings[j].pos)).toBeGreaterThan(5);
        }
      }
      // Landing spot is on land, outside the houses.
      const l = plan.landing.clone().normalize();
      expect(elevation(l.x, l.y, l.z, tp, FULL_DETAIL)).toBeGreaterThan(0);
      expect(l.angleTo(plan.center) * R).toBeGreaterThan(30);
      // Deterministic.
      const again = planVillage(pl)!;
      expect(again.name).toBe(plan.name);
      expect(again.buildings.map((b) => b.pos.toArray())).toEqual(plan.buildings.map((b) => b.pos.toArray()));
    }, 20_000);
  }
});
