import { BufferGeometry, Color, SRGBColorSpace, Vector3 } from 'three';
import { Rng } from '../core/rng';
import { hsl } from '../core/color';
import type { Biome } from '../climate/biomes';
import { blade, blob, cone, cylinder, merge, mixc, paint, shade } from './geomUtil';

export type PlantKind =
  | 'tree' | 'conifer' | 'shrub' | 'grass' | 'flower' | 'cactus' | 'spiral' | 'pod'
  | 'mushroom' | 'giantMushroom' | 'crystal' | 'reed' | 'spores';

/** 0 = near layer (small, dense, short range), 1 = far layer (large, sparse, long range). */
export type Layer = 0 | 1;

export interface KindInfo {
  layer: Layer;
  label: string;
  /** Max terrain slope (1 − n·up) the plant tolerates. */
  maxSlope: number;
  /** Wind sway strength (m per m² of height). */
  sway: number;
  scale: [number, number];
  /** How strongly it gathers in groves/meadows (0 = uniform). */
  clump: number;
}

export const KIND_INFO: Record<PlantKind, KindInfo> = {
  tree: { layer: 1, label: 'tree', maxSlope: 0.25, sway: 0.0012, scale: [0.8, 1.35], clump: 0.7 },
  conifer: { layer: 1, label: 'conifer', maxSlope: 0.35, sway: 0.0008, scale: [0.7, 1.4], clump: 0.6 },
  shrub: { layer: 1, label: 'shrub', maxSlope: 0.4, sway: 0.01, scale: [0.6, 1.4], clump: 0.4 },
  cactus: { layer: 1, label: 'cactus', maxSlope: 0.3, sway: 0, scale: [0.6, 1.5], clump: 0.3 },
  spiral: { layer: 1, label: 'spiral stalk', maxSlope: 0.35, sway: 0.004, scale: [0.7, 1.5], clump: 0.5 },
  pod: { layer: 1, label: 'glowpod', maxSlope: 0.35, sway: 0.01, scale: [0.7, 1.3], clump: 0.6 },
  giantMushroom: { layer: 1, label: 'giant fungus', maxSlope: 0.3, sway: 0.0003, scale: [0.7, 1.5], clump: 0.6 },
  crystal: { layer: 1, label: 'crystal spire', maxSlope: 0.5, sway: 0, scale: [0.5, 1.6], clump: 0.7 },
  grass: { layer: 0, label: 'grass', maxSlope: 0.45, sway: 0.08, scale: [0.7, 1.4], clump: 0.35 },
  flower: { layer: 0, label: 'flower', maxSlope: 0.4, sway: 0.08, scale: [0.7, 1.3], clump: 0.8 },
  mushroom: { layer: 0, label: 'mushroom', maxSlope: 0.4, sway: 0, scale: [0.6, 1.5], clump: 0.7 },
  reed: { layer: 0, label: 'reed', maxSlope: 0.3, sway: 0.03, scale: [0.7, 1.3], clump: 0.5 },
  spores: { layer: 0, label: 'drifting spores', maxSlope: 1, sway: 0, scale: [0.6, 1.4], clump: 0.6 },
};

export interface PlantSpecies {
  id: number;
  kind: PlantKind;
  name: string;
  layer: Layer;
  biome: Biome;
  /** Plants per m² in its biome. */
  density: number;
  geometrySeed: bigint;
  /** Leaf/body, secondary (trunk/stem), accent (flowers/glow). Linear colors. */
  colors: [Color, Color, Color];
  glow: number;
  style: number;
  clumpOffset: [number, number, number];
}

const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

function randomPerp(rng: Rng, dir: Vector3): Vector3 {
  const a = Math.abs(dir.y) < 0.9 ? v(0, 1, 0) : v(1, 0, 0);
  const p1 = a.clone().cross(dir).normalize();
  const p2 = dir.clone().cross(p1).normalize();
  const t = rng.range(0, Math.PI * 2);
  return p1.multiplyScalar(Math.cos(t)).addScaledVector(p2, Math.sin(t));
}

/** Recursive branching (an L-system-style grammar: F → F[+F][−F]…). */
function tree(sp: PlantSpecies, rng: Rng): BufferGeometry {
  const [leaf, bark, accent] = sp.colors;
  const parts: BufferGeometry[] = [];
  const flat = sp.style === 1; // acacia-like
  const droopy = sp.style === 2; // willow-like
  const height = rng.range(5, 10);
  const levels = rng.int(2, 3);
  const spread = flat ? rng.range(0.9, 1.2) : rng.range(0.45, 0.8);
  const branches = rng.int(2, 3);
  const leafSize = rng.range(1.1, 1.8) * (flat ? 1.4 : 1);
  const leafCol = (p: Vector3) => mixc(leaf, shade(leaf, 1.25), Math.min(1, Math.max(0, p.y / (height * 1.4))));

  const grow = (start: Vector3, dir: Vector3, len: number, r: number, depth: number) => {
    const d = dir.clone();
    if (droopy && depth > 0) d.y -= 0.35 * depth;
    d.normalize();
    const end = start.clone().addScaledVector(d, len);
    parts.push(paint(cylinder(start, end, r, r * 0.68), bark));
    if (depth >= levels) {
      const s = flat ? v(1.3, 0.38, 1.3) : v(1, rng.range(0.75, 1), 1);
      parts.push(paint(blob(end, leafSize * rng.range(0.8, 1.2), s, 0), leafCol));
      if (sp.glow > 0 && rng.chance(0.5)) parts.push(paint(blob(end.clone().add(v(0, -leafSize * 0.6, 0)), 0.18, undefined, 0), accent, 1));
      return;
    }
    const n = depth === 0 ? branches + 1 : branches;
    for (let k = 0; k < n; k++) {
      const nd = d.clone().multiplyScalar(1 - spread).addScaledVector(randomPerp(rng, d), spread).normalize();
      if (flat) nd.y = Math.max(0.15, nd.y * 0.5);
      grow(end, nd.normalize(), len * rng.range(0.55, 0.75), r * 0.62, depth + 1);
    }
  };
  grow(v(0, -0.3, 0), v(0, 1, 0), height * 0.5, rng.range(0.18, 0.32), 0);
  return merge(parts);
}

function conifer(sp: PlantSpecies, rng: Rng): BufferGeometry {
  const [leaf, bark] = sp.colors;
  const h = rng.range(6, 12);
  const parts = [paint(cylinder(v(0, -0.3, 0), v(0, h * 0.35, 0), 0.25, 0.18), bark)];
  const tiers = rng.int(3, 5);
  for (let i = 0; i < tiers; i++) {
    const t = i / tiers;
    const y0 = h * (0.2 + 0.7 * t);
    const r = (1 - t * 0.8) * rng.range(1.6, 2.2);
    parts.push(paint(cone(v(0, y0, 0), v(0, y0 + h * 0.38, 0), r, 7), shade(leaf, 0.85 + t * 0.3)));
  }
  return merge(parts);
}

function shrub(sp: PlantSpecies, rng: Rng): BufferGeometry {
  const [leaf, , accent] = sp.colors;
  const parts: BufferGeometry[] = [];
  const n = rng.int(3, 6);
  for (let i = 0; i < n; i++) {
    const a = rng.range(0, Math.PI * 2), r = rng.range(0, 0.6);
    const c = v(Math.cos(a) * r, rng.range(0.35, 0.8), Math.sin(a) * r);
    parts.push(paint(blob(c, rng.range(0.4, 0.75), v(1, rng.range(0.7, 1), 1)), shade(leaf, rng.range(0.85, 1.15))));
  }
  if (rng.chance(0.5)) {
    for (let i = 0; i < 4; i++) {
      const a = rng.range(0, Math.PI * 2);
      parts.push(paint(blob(v(Math.cos(a) * 0.6, rng.range(0.6, 1.1), Math.sin(a) * 0.6), 0.1), accent, sp.glow));
    }
  }
  return merge(parts);
}

function grass(sp: PlantSpecies, rng: Rng): BufferGeometry {
  const [leaf, base] = sp.colors;
  const parts: BufferGeometry[] = [];
  const n = rng.int(12, 18);
  const h = rng.range(0.55, 1.0) * (sp.style === 1 ? 1.7 : 1);
  for (let i = 0; i < n; i++) {
    const a = rng.range(0, Math.PI * 2);
    const out = v(Math.cos(a), 0, Math.sin(a));
    const dir = v(0, 1, 0).addScaledVector(out, rng.range(0.1, 0.45)).normalize();
    const side = v(-out.z, 0, out.x);
    const r0 = rng.range(0, 0.35);
    const b = blade(v(out.x * r0, -0.05, out.z * r0), dir, side, h * rng.range(0.6, 1.2), rng.range(0.07, 0.13), out.clone().multiplyScalar(rng.range(0.1, 0.4)));
    parts.push(paint(b, (p) => mixc(base, leaf, Math.min(1, p.y / h)), 0));
  }
  return merge(parts);
}

function flower(sp: PlantSpecies, rng: Rng): BufferGeometry {
  const [leaf, , petal] = sp.colors;
  const parts: BufferGeometry[] = [];
  const stems = rng.int(1, 3);
  for (let s = 0; s < stems; s++) {
    const a = rng.range(0, Math.PI * 2);
    const h = rng.range(0.3, 0.7);
    const top = v(Math.cos(a) * 0.12 * s, h, Math.sin(a) * 0.12 * s);
    parts.push(paint(cylinder(v(top.x * 0.3, 0, top.z * 0.3), top, 0.02, 0.015, 3), leaf));
    const np = rng.int(4, 7);
    const pl = rng.range(0.08, 0.16);
    for (let k = 0; k < np; k++) {
      const t = (k / np) * Math.PI * 2;
      const dir = v(Math.cos(t), 0.35, Math.sin(t)).normalize();
      parts.push(paint(blade(top, dir, v(-Math.sin(t), 0, Math.cos(t)), pl, pl * 0.9, v(0, -0.2, 0), 2), petal, sp.glow));
    }
    parts.push(paint(blob(top, 0.04), shade(petal, 0.5).add(new Color(0.3, 0.25, 0.05)), sp.glow));
  }
  return merge(parts);
}

function cactus(sp: PlantSpecies, rng: Rng): BufferGeometry {
  const [body, , accent] = sp.colors;
  const h = rng.range(1.5, 3.5);
  const r = rng.range(0.22, 0.35);
  const parts = [paint(cylinder(v(0, -0.2, 0), v(0, h, 0), r, r * 0.9, 7), body), paint(blob(v(0, h, 0), r * 0.9), body)];
  const arms = rng.int(0, 3);
  for (let i = 0; i < arms; i++) {
    const a = rng.range(0, Math.PI * 2), y = rng.range(h * 0.35, h * 0.7);
    const out = v(Math.cos(a), 0, Math.sin(a));
    const elbow = out.clone().multiplyScalar(r * 2.6).add(v(0, y, 0));
    const tip = elbow.clone().add(v(0, rng.range(0.5, 1.1), 0));
    parts.push(paint(cylinder(v(0, y, 0), elbow, r * 0.6, r * 0.55, 6), body));
    parts.push(paint(cylinder(elbow, tip, r * 0.55, r * 0.5, 6), body), paint(blob(tip, r * 0.5), body));
  }
  if (rng.chance(0.6)) parts.push(paint(blob(v(0, h + r * 0.7, 0), r * 0.45, v(1, 0.6, 1)), accent, sp.glow));
  return merge(parts);
}

function spiral(sp: PlantSpecies, rng: Rng): BufferGeometry {
  const [body, , accent] = sp.colors;
  const parts: BufferGeometry[] = [];
  const h = rng.range(2.5, 5);
  const turns = rng.range(1.5, 3.5);
  const rad = rng.range(0.25, 0.6);
  const steps = 18;
  let prev = v(0, -0.2, 0);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const a = t * turns * Math.PI * 2;
    const p = v(Math.cos(a) * rad * (1 - t * 0.5), t * h, Math.sin(a) * rad * (1 - t * 0.5));
    parts.push(paint(cylinder(prev, p, 0.12 * (1 - t * 0.6) + 0.03, 0.12 * (1 - t * 0.6), 4), body));
    prev = p;
  }
  parts.push(paint(blob(prev, rng.range(0.22, 0.4), undefined, 1), accent, Math.max(0.6, sp.glow)));
  return merge(parts);
}

function pod(sp: PlantSpecies, rng: Rng): BufferGeometry {
  const [leaf, stem, glowc] = sp.colors;
  const parts: BufferGeometry[] = [];
  const n = rng.int(2, 5);
  for (let i = 0; i < n; i++) {
    const a = rng.range(0, Math.PI * 2), r = rng.range(0, 0.4);
    const h = rng.range(0.6, 1.8);
    const base = v(Math.cos(a) * r, 0, Math.sin(a) * r);
    const top = base.clone().add(v(rng.range(-0.2, 0.2), h, rng.range(-0.2, 0.2)));
    parts.push(paint(cylinder(base, top, 0.05, 0.035, 4), stem));
    parts.push(paint(blob(top, rng.range(0.15, 0.3), v(1, 1.3, 1), 1), glowc, 1));
  }
  parts.push(paint(blob(v(0, 0.15, 0), 0.45, v(1.2, 0.4, 1.2)), leaf));
  return merge(parts);
}

function mushroom(sp: PlantSpecies, rng: Rng, giant: boolean): BufferGeometry {
  const [cap, stem, spots] = sp.colors;
  const parts: BufferGeometry[] = [];
  const n = giant ? 1 : rng.int(1, 4);
  for (let i = 0; i < n; i++) {
    const a = rng.range(0, Math.PI * 2), r = giant ? 0 : rng.range(0, 0.15);
    const h = giant ? rng.range(5, 10) : rng.range(0.12, 0.35);
    const cr = giant ? rng.range(2.2, 4) : h * rng.range(0.6, 1.1);
    const base = v(Math.cos(a) * r, -0.1, Math.sin(a) * r);
    const top = base.clone().add(v(giant ? rng.range(-0.6, 0.6) : 0, h, giant ? rng.range(-0.6, 0.6) : 0));
    parts.push(paint(cylinder(base, top, cr * (giant ? 0.16 : 0.22), cr * (giant ? 0.11 : 0.18), giant ? 7 : 5), stem));
    parts.push(paint(blob(top, cr, v(1, 0.45, 1), 1), cap, sp.glow * 0.4));
    const ns = giant ? 6 : 2;
    for (let k = 0; k < ns; k++) {
      const t = rng.range(0, Math.PI * 2);
      parts.push(paint(blob(top.clone().add(v(Math.cos(t) * cr * 0.55, cr * 0.38, Math.sin(t) * cr * 0.55)), cr * 0.12), spots, sp.glow));
    }
  }
  return merge(parts);
}

function crystal(sp: PlantSpecies, rng: Rng): BufferGeometry {
  const [body, , tip] = sp.colors;
  const parts: BufferGeometry[] = [];
  const n = rng.int(3, 7);
  for (let i = 0; i < n; i++) {
    const h = rng.range(0.8, 3.2) * (i === 0 ? 1.4 : 1);
    const r = rng.range(0.12, 0.3);
    const dir = v(rng.range(-0.45, 0.45), 1, rng.range(-0.45, 0.45)).normalize();
    const base = v(rng.range(-0.4, 0.4), -0.2, rng.range(-0.4, 0.4));
    const top = base.clone().addScaledVector(dir, h);
    parts.push(paint(cylinder(base, top, r, r, 6), body, sp.glow * 0.5));
    parts.push(paint(cone(top, top.clone().addScaledVector(dir, r * 2.2), r, 6), tip, sp.glow));
  }
  return merge(parts);
}

function reed(sp: PlantSpecies, rng: Rng): BufferGeometry {
  const [leaf, , tip] = sp.colors;
  const parts: BufferGeometry[] = [];
  const n = rng.int(4, 8);
  for (let i = 0; i < n; i++) {
    const a = rng.range(0, Math.PI * 2), r = rng.range(0, 0.25);
    const h = rng.range(0.9, 1.8);
    const base = v(Math.cos(a) * r, 0, Math.sin(a) * r);
    const top = base.clone().add(v(rng.range(-0.15, 0.15), h, rng.range(-0.15, 0.15)));
    parts.push(paint(cylinder(base, top, 0.025, 0.018, 3), leaf));
    if (rng.chance(0.6)) parts.push(paint(blob(top, 0.06, v(1, 2.5, 1)), tip, sp.glow));
  }
  return merge(parts);
}

function spores(sp: PlantSpecies, rng: Rng): BufferGeometry {
  const [, , glowc] = sp.colors;
  const parts: BufferGeometry[] = [];
  const n = rng.int(3, 6);
  for (let i = 0; i < n; i++) {
    parts.push(paint(blob(v(rng.range(-0.8, 0.8), rng.range(0, 1.5), rng.range(-0.8, 0.8)), rng.range(0.05, 0.12)), glowc, 1));
  }
  return merge(parts);
}

/** Deterministic mesh for a species (same seed → same shape). */
export function buildPlantGeometry(sp: PlantSpecies): BufferGeometry {
  const rng = new Rng(sp.geometrySeed);
  switch (sp.kind) {
    case 'tree': return tree(sp, rng);
    case 'conifer': return conifer(sp, rng);
    case 'shrub': return shrub(sp, rng);
    case 'grass': return grass(sp, rng);
    case 'flower': return flower(sp, rng);
    case 'cactus': return cactus(sp, rng);
    case 'spiral': return spiral(sp, rng);
    case 'pod': return pod(sp, rng);
    case 'mushroom': return mushroom(sp, rng, false);
    case 'giantMushroom': return mushroom(sp, rng, true);
    case 'crystal': return crystal(sp, rng);
    case 'reed': return reed(sp, rng);
    case 'spores': return spores(sp, rng);
  }
}

/** A bright, saturated accent hue that complements the given color. */
export function accentFor(c: Color, rng: Rng): Color {
  const { h } = c.getHSL({ h: 0, s: 0, l: 0 }, SRGBColorSpace);
  return hsl(h + rng.pick([0.5, 0.42, 0.58, 0.33]), rng.range(0.7, 0.95), rng.range(0.55, 0.68));
}
