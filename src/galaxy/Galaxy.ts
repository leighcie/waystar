import { Color, Vector3 } from 'three';
import { deriveSeed, Rng } from '../core/rng';
import { PhonemeSet, regionName } from '../core/names';
import { hsl, kelvinToColor } from '../core/color';
import { generatePlanet, PlanetParams, STAR_TYPES, StarType } from './planetGen';

export interface PlanetInfo {
  params: PlanetParams;
  /** World position in meters (float64; the GPU only ever sees camera-relative values). */
  position: Vector3;
}

export interface NebulaParams {
  colorA: Color;
  colorB: Color;
  colorC: Color;
  /** Normal of the galactic band's great circle. */
  bandNormal: Vector3;
  density: number;
  offset: [number, number, number];
}

export interface Sector {
  seed: bigint;
  coords: [number, number, number];
  name: string;
  star: StarType;
  sunColor: Color;
  /** Direction from the sector toward its star (the star is effectively at infinity). */
  sunDir: Vector3;
  nebula: NebulaParams;
  planets: PlanetInfo[];
}

function randomUnit(rng: Rng): Vector3 {
  const z = rng.range(-1, 1);
  const phi = rng.range(0, Math.PI * 2);
  const r = Math.sqrt(1 - z * z);
  return new Vector3(r * Math.cos(phi), z, r * Math.sin(phi));
}

/** A unit vector at `angle` radians from `axis`, with random azimuth. */
function unitAtAngle(rng: Rng, axis: Vector3, angle: number): Vector3 {
  const helper = Math.abs(axis.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
  const e1 = new Vector3().crossVectors(axis, helper).normalize();
  const e2 = new Vector3().crossVectors(axis, e1);
  const az = rng.range(0, Math.PI * 2);
  return axis.clone().multiplyScalar(Math.cos(angle))
    .addScaledVector(e1, Math.sin(angle) * Math.cos(az))
    .addScaledVector(e2, Math.sin(angle) * Math.sin(az))
    .normalize();
}

export class Galaxy {
  constructor(readonly seed: bigint) {}

  sector(x = 0, y = 0, z = 0): Sector {
    const sSeed = deriveSeed(this.seed, 'sector', x, y, z);
    const rng = new Rng(sSeed);
    const layout = rng.fork('layout');

    const star = rng.weighted(STAR_TYPES, STAR_TYPES.map((s) => s.weight));
    const sunDir = randomUnit(layout);
    const name = regionName(new PhonemeSet(rng.fork('lang')), rng.fork('name'));

    const nr = rng.fork('nebula');
    const hueA = nr.next();
    const nebula: NebulaParams = {
      colorA: hsl(hueA, nr.range(0.55, 0.85), 0.5),
      colorB: hsl(hueA + nr.range(0.15, 0.4) * (nr.chance(0.5) ? 1 : -1), nr.range(0.5, 0.8), 0.45),
      colorC: hsl(hueA + 0.5, 0.6, 0.6),
      bandNormal: randomUnit(nr),
      density: nr.range(0.7, 1.3),
      offset: [nr.range(-50, 50), nr.range(-50, 50), nr.range(-50, 50)],
    };

    const count = rng.int(5, 8);
    const planets: PlanetInfo[] = [];
    for (let i = 0; i < count; i++) {
      const params = generatePlanet(deriveSeed(sSeed, 'planet', i), i, star);
      let pos: Vector3 | null = null;
      let best: Vector3 | null = null;
      let bestScore = -Infinity;
      for (let attempt = 0; attempt < 300 && !pos; attempt++) {
        // Planet 0 sits side-lit relative to the start view so it shows a nice crescent/terminator.
        const dir = i === 0
          ? unitAtAngle(layout, sunDir, layout.range(1.1, 1.9))
          : randomUnit(layout);
        const dist = layout.range(260_000, 850_000);
        const candidate = dir.clone().multiplyScalar(dist);

        let minAngle = Math.acos(Math.min(1, dir.dot(sunDir)));
        let ok = minAngle > 0.35;
        for (const other of planets) {
          const ang = dir.angleTo(other.position);
          const gap = candidate.distanceTo(other.position) - 5 * (params.radius + other.params.radius);
          minAngle = Math.min(minAngle, ang);
          if (ang < 0.38 || gap < 0) ok = false;
        }
        if (ok) pos = candidate;
        else if (minAngle > bestScore) { bestScore = minAngle; best = candidate; }
      }
      planets.push({ params, position: pos ?? best! });
    }

    return {
      seed: sSeed,
      coords: [x, y, z],
      name,
      star,
      sunColor: new Color(1, 1, 1).lerp(kelvinToColor(star.kelvin), 0.45),
      sunDir,
      nebula,
      planets,
    };
  }
}
