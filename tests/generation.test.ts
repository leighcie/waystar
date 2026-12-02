import { describe, expect, it } from 'vitest';
import { deriveSeed, parseSeed, Rng, seedToString } from '../src/core/rng';
import { Galaxy } from '../src/galaxy/Galaxy';
import { EVENT_TEMPLATES } from '../src/events/EventCatalog';

describe('Rng', () => {
  it('is deterministic for a seed', () => {
    const a = new Rng(123n), b = new Rng(123n);
    for (let i = 0; i < 100; i++) expect(a.next()).toBe(b.next());
  });

  it('differs between seeds and stays in [0,1)', () => {
    const a = new Rng(1n), b = new Rng(2n);
    let same = 0;
    for (let i = 0; i < 1000; i++) {
      const x = a.next();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      if (x === b.next()) same++;
    }
    expect(same).toBeLessThan(3);
  });

  it('forks independently of consumption', () => {
    const a = new Rng(99n), b = new Rng(99n);
    b.next(); b.next();
    expect(a.fork('x').next()).toBe(b.fork('x').next());
  });

  it('derives distinct child seeds per label', () => {
    expect(deriveSeed(5n, 'planet', 0)).not.toBe(deriveSeed(5n, 'planet', 1));
    expect(deriveSeed(5n, 'planet', 0)).toBe(deriveSeed(5n, 'planet', 0));
  });

  it('parses and prints seeds', () => {
    expect(parseSeed('0xFF')).toBe(255n);
    expect(parseSeed('42')).toBe(42n);
    expect(parseSeed('hello')).toBe(parseSeed('hello'));
    expect(parseSeed(seedToString(0xdeadbeefn))).toBe(0xdeadbeefn);
  });
});

describe('Galaxy', () => {
  const strip = (s: ReturnType<Galaxy['sector']>) =>
    s.planets.map((p) => ({
      name: p.params.name,
      species: p.params.speciesName,
      pos: p.position.toArray(),
      r: p.params.radius,
      biome: p.params.dominantBiome,
      event: p.params.event.id,
      color: p.params.palette.foliage.getHex(),
    }));

  it('generates the same sector for the same seed', () => {
    const a = new Galaxy(parseSeed('waystar')).sector();
    const b = new Galaxy(parseSeed('waystar')).sector();
    expect(a.name).toBe(b.name);
    expect(strip(a)).toEqual(strip(b));
  });

  it('generates different sectors for different seeds', () => {
    const a = new Galaxy(1n).sector();
    const b = new Galaxy(2n).sector();
    expect(strip(a)).not.toEqual(strip(b));
  });

  it('produces 5–8 well-separated planets with valid params', () => {
    for (let s = 0n; s < 20n; s++) {
      const sector = new Galaxy(s).sector();
      expect(sector.planets.length).toBeGreaterThanOrEqual(5);
      expect(sector.planets.length).toBeLessThanOrEqual(8);
      for (const p of sector.planets) {
        const pp = p.params;
        expect(pp.name.length).toBeGreaterThan(1);
        expect(pp.waterCoverage).toBeGreaterThanOrEqual(0);
        expect(pp.waterCoverage).toBeLessThanOrEqual(1);
        expect(Number.isFinite(pp.meanTempC)).toBe(true);
        expect(EVENT_TEMPLATES.some((e) => e.id === pp.event.id)).toBe(true);
        // Far enough from the ship's start point.
        expect(p.position.length()).toBeGreaterThan(pp.radius * 5);
      }
      for (let i = 0; i < sector.planets.length; i++) {
        for (let j = i + 1; j < sector.planets.length; j++) {
          const a = sector.planets[i], b = sector.planets[j];
          expect(a.position.distanceTo(b.position)).toBeGreaterThan(a.params.radius + b.params.radius);
        }
      }
    }
  }, 30_000);

  it('respects event preconditions', () => {
    for (let s = 0n; s < 40n; s++) {
      for (const p of new Galaxy(s).sector().planets) {
        if (p.params.event.id === 'flood') expect(p.params.waterCoverage).toBeGreaterThan(0.5);
      }
    }
  }, 30_000);
});
