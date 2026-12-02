import { describe, expect, it } from 'vitest';
import { Mesh, Vector3 } from 'three';
import { Galaxy } from '../src/galaxy/Galaxy';
import { parseSeed } from '../src/core/rng';
import { buildFloraCatalog, BIOME_FLORA } from '../src/life/floraCatalog';
import { buildPlantGeometry, KIND_INFO, PlantKind } from '../src/life/plants';
import { generateTile, ScatterConfig, tileOfDir, tileCenterDir, tilesPerFace, faceUVToDir } from '../src/life/scatter';
import { generateFauna, LegRig, solveLeg } from '../src/life/creatures';
import { simulateClimate } from '../src/climate/ClimateSim';
import { elevation, FULL_DETAIL } from '../src/terrain/heightfield';
import type { Biome } from '../src/climate/biomes';

const planet = new Galaxy(parseSeed('cozy')).sector().planets[3].params;
const allBiomes = Object.keys(BIOME_FLORA) as Biome[];

describe('flora', () => {
  it('builds valid geometry for every plant kind', () => {
    const catalog = buildFloraCatalog(planet, allBiomes);
    const kinds = new Set<PlantKind>();
    for (const sp of catalog) {
      const g = buildPlantGeometry(sp);
      const pos = g.attributes.position.array as Float32Array;
      expect(pos.length).toBeGreaterThan(9);
      expect(g.attributes.color).toBeDefined();
      expect(g.attributes.aGlow).toBeDefined();
      expect(g.attributes.normal).toBeDefined();
      for (const v of pos) expect(Number.isFinite(v)).toBe(true);
      kinds.add(sp.kind);
    }
    expect(kinds.size).toBe(Object.keys(KIND_INFO).length);
  });

  it('is deterministic per planet', () => {
    const a = buildFloraCatalog(planet, allBiomes).map((s) => [s.name, s.colors[0].getHex()]);
    const b = buildFloraCatalog(planet, allBiomes).map((s) => [s.name, s.colors[0].getHex()]);
    expect(a).toEqual(b);
    const g1 = buildPlantGeometry(buildFloraCatalog(planet, allBiomes)[0]).attributes.position.array;
    const g2 = buildPlantGeometry(buildFloraCatalog(planet, allBiomes)[0]).attributes.position.array;
    expect(Array.from(g1)).toEqual(Array.from(g2));
  });
});

describe('scatter', () => {
  it('maps directions to tiles and back consistently', () => {
    const n = tilesPerFace(30_000, 72);
    for (let k = 0; k < 200; k++) {
      const z = 1 - (2 * (k + 0.5)) / 200, r = Math.sqrt(1 - z * z), phi = k * 2.39996;
      const d: [number, number, number] = [r * Math.cos(phi), z, r * Math.sin(phi)];
      const t = tileOfDir(d, n);
      const c = tileCenterDir(t.face, t.i, t.j, n);
      expect(tileOfDir(c, n)).toEqual(t);
    }
  });

  it('places plants deterministically, on land, inside their tile', () => {
    const climate = simulateClimate({
      terrain: planet.terrain, meanTempC: planet.meanTempC, axialTiltDeg: planet.axialTiltDeg,
      dayLengthHours: planet.dayLengthHours, atmosphereDensity: planet.atmosphereDensity,
      humidity: planet.humidity, geo: planet.geoActivity, exotics: planet.exotics,
    }, 64, 32);
    const biomes = climate.stats.biomes.map(([b]) => b);
    const catalog = buildFloraCatalog(planet, biomes);
    const cfg: ScatterConfig = {
      seed: String(planet.seed), terrain: planet.terrain,
      climate: { width: 64, height: 32, seaTemp: climate.seaTemp, moisture: climate.moisture, volcanic: climate.volcanic },
      exotics: planet.exotics,
      species: catalog.map((s) => ({ id: s.id, layer: s.layer, biome: s.biome, density: s.density, maxSlope: KIND_INFO[s.kind].maxSlope, scale: KIND_INFO[s.kind].scale, clump: KIND_INFO[s.kind].clump, clumpOffset: s.clumpOffset, minElev: 1.2 })),
    };
    // Find a land tile.
    const R = planet.terrain.radius;
    let tile = null;
    for (let k = 0; k < 400 && !tile; k++) {
      const d = faceUVToDir(k % 6, Math.sin(k) * 0.9, Math.cos(k * 1.7) * 0.9);
      if (elevation(d[0], d[1], d[2], planet.terrain, FULL_DETAIL) > 20) tile = tileOfDir(d, tilesPerFace(R, 72));
    }
    expect(tile).not.toBeNull();
    const a = generateTile(cfg, 1, tile!.face, tile!.i, tile!.j);
    const b = generateTile(cfg, 1, tile!.face, tile!.i, tile!.j);
    expect(a.lists.map((l) => Array.from(l.data))).toEqual(b.lists.map((l) => Array.from(l.data)));
    for (const l of a.lists) {
      for (let o = 0; o < l.data.length; o += 6) {
        const p = new Vector3(a.center[0] + l.data[o], a.center[1] + l.data[o + 1], a.center[2] + l.data[o + 2]);
        expect(p.length()).toBeGreaterThan(R); // never under the sea
        // Horizontal distance from the tile center (offsets also include altitude).
        expect(p.angleTo(new Vector3(...a.center)) * R).toBeLessThan(120);
      }
    }
  });
});

describe('fauna', () => {
  it('generates valid species that live in the given biomes', () => {
    const biomes: Biome[] = ['Grassland', 'Temperate Forest', 'Savanna'];
    const sp = generateFauna(planet, biomes);
    expect(sp.length).toBeGreaterThanOrEqual(4);
    expect(sp.some((s) => s.behavior === 'flyer')).toBe(true);
    for (const s of sp) {
      expect(s.name.length).toBeGreaterThan(1);
      expect(s.size).toBeGreaterThan(0.2);
      for (const h of s.habitat) expect(biomes).toContain(h);
      if (s.behavior === 'flyer') expect(s.wingSpan).toBeGreaterThan(0);
    }
    expect(generateFauna(planet, biomes).map((s) => s.name)).toEqual(sp.map((s) => s.name));
  });

  it('two-bone IK reaches reachable targets and keeps segment lengths', () => {
    const leg: LegRig = { hip: new Vector3(0, 0, 0), upper: new Mesh(), lower: new Mesh(), upperLen: 1, lowerLen: 1, phase: 0, bend: new Vector3(0, 0, 1) };
    for (const target of [new Vector3(0, -1.5, 0.3), new Vector3(0.4, -1.2, -0.5), new Vector3(0, -1.99, 0)]) {
      const knee = solveLeg(leg, target, 0.1);
      expect(knee.distanceTo(leg.hip)).toBeCloseTo(1, 4);
      expect(knee.distanceTo(target)).toBeCloseTo(1, 3);
    }
  });
});
