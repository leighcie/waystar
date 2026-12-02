import { BoxGeometry, BufferGeometry, Color, CylinderGeometry, Vector3 } from 'three';
import { Rng } from '../core/rng';
import { blob, cone, cylinder, merge, paint, shade } from '../life/geomUtil';
import type { Architecture } from '../species/SpeciesGen';

export interface BuildingColors {
  wall: Color;
  roof: Color;
  wood: Color;
  trim: Color;
  light: Color;
  stone: Color;
}

const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

function box(c: Vector3, w: number, h: number, d: number, rotY = 0): BufferGeometry {
  const g = new BoxGeometry(w, h, d);
  if (rotY) g.rotateY(rotY);
  g.translate(c.x, c.y, c.z);
  return g;
}

/** Lit window (or door) facing +Z on a round wall of radius r at angle a. */
function windowOn(r: number, y: number, a: number, size: number, col: Color): BufferGeometry {
  return paint(box(v(Math.sin(a) * r, y, Math.cos(a) * r), size, size * 1.1, size * 0.4, a), col, 1);
}

export interface BuildingGeometry {
  geometry: BufferGeometry;
  /** Collision radius (m) and height. */
  radius: number;
  height: number;
}

/**
 * Procedural home in the species' architectural style. Door faces +Z (toward
 * the plaza). `depth` is how far below y = 0 the foundation must reach to meet
 * the lowest point of uneven ground.
 */
export function buildHouse(style: Architecture, c: BuildingColors, rng: Rng, scale: number, depth: number): BuildingGeometry {
  const P: BufferGeometry[] = [];
  const s = scale;
  const found = (r: number) => P.push(paint(cylinder(v(0, -depth - 0.6, 0), v(0, 0.25, 0), r * 1.05, r, 10), c.stone));
  let radius = 3 * s, height = 4 * s;
  switch (style) {
    case 'dome': {
      const r = rng.range(2.6, 3.4) * s;
      found(r);
      P.push(paint(blob(v(0, 0, 0), 1, v(r, r * 0.82, r), 2), c.wall));
      P.push(paint(box(v(0, 0.9 * s, r * 0.9), 1.1 * s, 1.8 * s, 1.2 * s), shade(c.wall, 0.9)));
      P.push(paint(box(v(0, 0.85 * s, r * 0.9 + 0.62 * s), 0.8 * s, 1.5 * s, 0.05), c.light, 1));
      for (const a of [1.2, -1.2, 2.6]) P.push(windowOn(r * 0.82, r * 0.42, a, 0.45 * s, c.light));
      P.push(paint(cylinder(v(r * 0.3, r * 0.6, -r * 0.2), v(r * 0.32, r * 0.95, -r * 0.2), 0.25 * s, 0.22 * s, 6), shade(c.wall, 0.8)));
      if (rng.chance(0.6)) P.push(paint(blob(v(0, r * 0.82, 0), 0.35 * s), c.trim, 0.6));
      radius = r; height = r * 0.85;
      break;
    }
    case 'hut': {
      const r = rng.range(2.4, 3.1) * s;
      const wallH = rng.range(2.2, 2.7) * s;
      found(r);
      P.push(paint(cylinder(v(0, 0, 0), v(0, wallH, 0), r, r * 0.97, 10), c.wall));
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        P.push(paint(cylinder(v(Math.sin(a) * r * 1.01, 0, Math.cos(a) * r * 1.01), v(Math.sin(a) * r * 1.0, wallH, Math.cos(a) * r * 1.0), 0.09 * s, 0.08 * s, 4), c.wood));
      }
      P.push(paint(cone(v(0, wallH - 0.1, 0), v(0, wallH + r * rng.range(0.9, 1.2), 0), r * 1.32, 10), c.roof));
      P.push(paint(box(v(0, 0.95 * s, r * 0.98), 0.95 * s, 1.9 * s, 0.1), c.light, 1));
      P.push(paint(box(v(0, 1.95 * s, r * 1.02), 1.25 * s, 0.14 * s, 0.25 * s), c.wood));
      for (const a of [1.4, -1.4, Math.PI]) P.push(windowOn(r * 1.0, wallH * 0.6, a, 0.5 * s, c.light));
      radius = r * 1.15; height = wallH + r;
      break;
    }
    case 'stilt': {
      const w = rng.range(4.2, 5.4) * s, d = w * rng.range(0.75, 0.95);
      const lift = 2.6 * s;
      const wallH = 2.3 * s;
      for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1]]) {
        P.push(paint(cylinder(v(x * w * 0.42, -depth - 0.8, z * d * 0.42), v(x * w * 0.42, lift, z * d * 0.42), 0.16 * s, 0.14 * s, 5), c.wood));
      }
      P.push(paint(box(v(0, lift, 0.4 * s), w + 0.6 * s, 0.25 * s, d + 1.6 * s), shade(c.wood, 1.15)));
      P.push(paint(box(v(0, lift + wallH / 2, 0), w, wallH, d), c.wall));
      const roof = new CylinderGeometry(0, Math.max(w, d) * 0.85, 1.9 * s, 4, 1);
      roof.rotateY(Math.PI / 4);
      roof.scale(1, 1, d / w);
      roof.translate(0, lift + wallH + 0.95 * s, 0);
      P.push(paint(roof, c.roof));
      P.push(paint(box(v(0, lift + 0.95 * s, d / 2 + 0.03), 0.9 * s, 1.75 * s, 0.06), c.light, 1));
      for (const x of [-w * 0.3, w * 0.3]) P.push(paint(box(v(x, lift + wallH * 0.6, d / 2 + 0.03), 0.55 * s, 0.55 * s, 0.06), c.light, 1));
      // ladder down from the porch
      for (const x of [-0.35, 0.35]) P.push(paint(cylinder(v(x * s, -0.3, d / 2 + 1.7 * s), v(x * s, lift + 0.1, d / 2 + 1.2 * s), 0.05 * s, 0.05 * s, 4), c.wood));
      for (let k = 1; k < 6; k++) {
        const t = k / 6;
        P.push(paint(box(v(0, -0.3 + t * (lift + 0.4), d / 2 + 1.7 * s - t * 0.5 * s), 0.75 * s, 0.06, 0.08), c.wood));
      }
      radius = Math.max(w, d) * 0.62; height = lift + wallH + 1.9 * s;
      break;
    }
    case 'burrow': {
      const r = rng.range(3, 4) * s;
      P.push(paint(blob(v(0, -0.2, 0), 1, v(r, r * 0.58, r * 0.95), 2), c.roof));
      P.push(paint(cylinder(v(0, -depth - 0.4, 0), v(0, 0.1, 0), r * 0.98, r * 0.9, 10), c.roof));
      P.push(paint(cylinder(v(0, 0.95 * s, r * 0.66), v(0, 0.95 * s, r * 0.9), 0.95 * s, 0.95 * s, 12), shade(c.stone, 0.9)));
      const door = new CylinderGeometry(0.75 * s, 0.75 * s, 0.08, 12);
      door.rotateX(Math.PI / 2);
      door.translate(0, 0.95 * s, r * 0.92);
      P.push(paint(door, c.wood));
      P.push(paint(blob(v(0, 0.95 * s, r * 0.97), 0.12 * s), c.trim, 1));
      for (const a of [0.9, -0.9]) P.push(paint(blob(v(Math.sin(a) * r * 0.86, 0.9 * s, Math.cos(a) * r * 0.86), 0.32 * s, v(1, 1, 0.4)), c.light, 1));
      P.push(paint(cylinder(v(-r * 0.35, r * 0.25, -r * 0.2), v(-r * 0.35, r * 0.85, -r * 0.2), 0.3 * s, 0.24 * s, 6), c.stone));
      radius = r; height = r * 0.6;
      break;
    }
    case 'mushroom': {
      const stalkR = rng.range(1.5, 2) * s;
      const h = rng.range(3.2, 4.4) * s;
      found(stalkR * 1.1);
      P.push(paint(cylinder(v(0, 0, 0), v(0, h, 0), stalkR, stalkR * 0.85, 10), c.wall));
      const capR = stalkR * rng.range(2.1, 2.6);
      P.push(paint(blob(v(0, h, 0), 1, v(capR, capR * 0.42, capR), 2), c.roof));
      for (let i = 0; i < 7; i++) {
        const a = rng.range(0, Math.PI * 2), rr = rng.range(0.2, 0.8) * capR;
        P.push(paint(blob(v(Math.cos(a) * rr, h + capR * 0.38 * Math.sqrt(1 - (rr / capR) ** 2), Math.sin(a) * rr), 0.28 * s), c.trim, 0.9));
      }
      P.push(paint(box(v(0, 0.95 * s, stalkR * 0.98), 0.9 * s, 1.85 * s, 0.1), c.light, 1));
      for (const a of [1.3, -1.3]) P.push(windowOn(stalkR * 0.95, h * 0.62, a, 0.5 * s, c.light));
      radius = stalkR * 1.25; height = h + capR * 0.4;
      break;
    }
  }
  return { geometry: merge(P), radius, height };
}

/** Plaza centerpiece: fire pit, totem or glowing pillar depending on style. */
export function buildCenterpiece(style: Architecture, c: BuildingColors, rng: Rng): BufferGeometry {
  const P: BufferGeometry[] = [];
  P.push(paint(cylinder(v(0, -1.2, 0), v(0, 0.15, 0), 3.6, 3.4, 14), shade(c.stone, 1.08)));
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    P.push(paint(blob(v(Math.cos(a) * 1.25, 0.25, Math.sin(a) * 1.25), 0.32, v(1, 0.7, 1)), c.stone));
  }
  if (style === 'burrow' || style === 'hut') {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      P.push(paint(cylinder(v(Math.cos(a) * 0.6, 0.15, Math.sin(a) * 0.6), v(Math.cos(a) * 0.15, 0.7, Math.sin(a) * 0.15), 0.09, 0.07, 4), c.wood));
    }
    P.push(paint(cone(v(0, 0.2, 0), v(0, 1.3, 0), 0.5, 6), new Color(1, 0.45, 0.1), 1));
  } else if (style === 'mushroom') {
    P.push(paint(cylinder(v(0, 0.1, 0), v(0, 2.4, 0), 0.25, 0.2, 6), c.wall));
    P.push(paint(blob(v(0, 2.4, 0), 1, v(1.1, 0.5, 1.1), 1), c.trim, 1));
  } else {
    const h = rng.range(3, 4.5);
    P.push(paint(cylinder(v(0, 0.1, 0), v(0, h, 0), 0.35, 0.28, 6), c.wood));
    for (let k = 0; k < 3; k++) P.push(paint(blob(v(0, h * (0.35 + k * 0.25), 0.3), 0.28, v(1.3, 1, 0.6)), c.trim, 0.3));
    P.push(paint(blob(v(0, h + 0.3, 0), 0.4, undefined, 1), c.light, 1));
  }
  return merge(P);
}

/** Lantern post + stepping stone geometries (instanced by the village). */
export function buildLantern(c: BuildingColors): BufferGeometry {
  return merge([
    paint(cylinder(v(0, -0.6, 0), v(0, 1.7, 0), 0.07, 0.06, 5), c.wood),
    paint(box(v(0, 1.75, 0), 0.32, 0.38, 0.32), c.light, 1),
    paint(cone(v(0, 1.94, 0), v(0, 2.15, 0), 0.26, 4), shade(c.wood, 0.8)),
  ]);
}

export function buildStone(c: BuildingColors): BufferGeometry {
  return merge([paint(blob(v(0, -0.06, 0), 0.45, v(1.2, 0.25, 1)), shade(c.stone, 1.1))]);
}
