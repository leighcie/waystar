import { BufferGeometry, Color, RingGeometry, TorusGeometry, Vector3 } from 'three';
import { blob, cone, cylinder, merge, paint, shade } from '../life/geomUtil';
import type { BuildingColors } from '../village/buildings';
import { BoxGeometry } from 'three';

const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
const box = (c: Vector3, w: number, h: number, d: number, ry = 0) => {
  const g = new BoxGeometry(w, h, d);
  if (ry) g.rotateY(ry);
  g.translate(c.x, c.y, c.z);
  return g;
};

export type PropKind =
  | 'deadCrop' | 'soil' | 'tilled' | 'sprout' | 'crop' | 'seedBasket' | 'digMark' | 'channel' | 'well'
  | 'plank' | 'stone' | 'rubble' | 'frame' | 'walls'
  | 'fruitBasket' | 'toy'
  | 'stall' | 'banner' | 'shell' | 'fruit' | 'cloth'
  | 'glowFlower' | 'lantern' | 'lanternSpot'
  | 'ring' | 'pod'
  | 'lava' | 'vent' | 'trench' | 'sandbag'
  | 'zone' | 'gift';

export interface PropPalette extends BuildingColors {
  leaf: Color;
  accent: Color;
  water: Color;
  soil: Color;
}

/** Builds a (glow-capable) geometry for a prop kind. Origin on the ground, +Z forward. */
export function propGeometry(kind: PropKind, c: PropPalette, variant = 0): BufferGeometry {
  const P: BufferGeometry[] = [];
  const brown = new Color(0.36, 0.25, 0.12);
  switch (kind) {
    case 'deadCrop':
      for (let i = 0; i < 5; i++) {
        const a = i * 1.3 + variant;
        const base = v(Math.cos(a) * 0.25, 0, Math.sin(a) * 0.25);
        P.push(paint(cylinder(base, base.clone().add(v(Math.cos(a + 1) * 0.35, 0.7 + (i % 2) * 0.25, Math.sin(a + 1) * 0.35)), 0.04, 0.02, 3), brown));
      }
      P.push(paint(blob(v(0, 0, 0), 0.5, v(1, 0.15, 1)), shade(brown, 0.7)));
      break;
    case 'soil':
      P.push(paint(blob(v(0, -0.02, 0), 1, v(1.35, 0.1, 1.35), 1), c.soil));
      break;
    case 'tilled':
      P.push(paint(blob(v(0, -0.02, 0), 1, v(1.35, 0.1, 1.35), 1), shade(c.soil, 0.7)));
      for (const x of [-0.6, 0, 0.6]) P.push(paint(box(v(x, 0.06, 0), 0.32, 0.14, 2.1), shade(c.soil, 0.85)));
      break;
    case 'sprout':
      P.push(paint(blob(v(0, -0.02, 0), 1, v(1.35, 0.1, 1.35), 1), shade(c.soil, 0.7)));
      for (const x of [-0.6, 0, 0.6]) for (const z of [-0.6, 0, 0.6]) {
        P.push(paint(cone(v(x, 0, z), v(x + 0.05, 0.28, z), 0.07, 4), c.leaf));
      }
      break;
    case 'crop':
      P.push(paint(blob(v(0, -0.02, 0), 1, v(1.35, 0.1, 1.35), 1), shade(c.soil, 0.7)));
      for (const x of [-0.6, 0, 0.6]) for (const z of [-0.6, 0, 0.6]) {
        P.push(paint(cylinder(v(x, 0, z), v(x, 0.8, z), 0.04, 0.03, 4), c.leaf));
        P.push(paint(blob(v(x, 0.5, z + 0.1), 0.16, v(1, 0.4, 1.6)), shade(c.leaf, 1.2)));
        P.push(paint(blob(v(x, 0.85, z), 0.12, undefined, 1), c.accent, 0.4));
      }
      break;
    case 'seedBasket':
      P.push(paint(cylinder(v(0, 0, 0), v(0, 0.45, 0), 0.32, 0.4, 8), c.wood));
      for (let i = 0; i < 6; i++) P.push(paint(blob(v(Math.cos(i) * 0.2, 0.47, Math.sin(i) * 0.2), 0.08), c.accent, 0.3));
      break;
    case 'digMark':
      P.push(paint(cylinder(v(0, 0, 0), v(0, 1.1, 0), 0.04, 0.03, 4), c.wood));
      P.push(paint(box(v(0.18, 0.95, 0), 0.34, 0.22, 0.03), c.accent, 0.6));
      break;
    case 'channel':
      P.push(paint(box(v(0, -0.05, 0), 1.1, 0.2, 4.2), shade(c.soil, 0.55)));
      P.push(paint(box(v(0, 0.03, 0), 0.7, 0.05, 4.2), c.water, 0.35));
      break;
    case 'well':
      P.push(paint(cylinder(v(0, 0, 0), v(0, 0.8, 0), 0.9, 0.95, 10), c.stone));
      P.push(paint(cylinder(v(0, 0.75, 0), v(0, 0.78, 0), 0.75, 0.75, 10), c.water, 0.4));
      for (const s of [-1, 1]) P.push(paint(cylinder(v(s * 0.8, 0.7, 0), v(s * 0.8, 1.9, 0), 0.06, 0.06, 4), c.wood));
      P.push(paint(cone(v(0, 1.85, 0), v(0, 2.4, 0), 1.2, 4), c.roof));
      break;
    case 'plank':
      P.push(paint(box(v(0, 0.06, 0), 0.3, 0.1, 1.6, 0.3), c.wood));
      P.push(paint(box(v(0.1, 0.16, 0.05), 0.3, 0.1, 1.5, -0.2), shade(c.wood, 1.2)));
      break;
    case 'stone':
      P.push(paint(blob(v(0, 0.15, 0), 0.3, v(1.2, 0.8, 1)), c.stone));
      P.push(paint(blob(v(0.28, 0.1, 0.1), 0.2), shade(c.stone, 0.85)));
      break;
    case 'rubble':
      for (let i = 0; i < 9; i++) {
        const a = i * 2.4;
        P.push(paint(box(v(Math.cos(a) * 1.5, 0.15, Math.sin(a) * 1.5), 1.6, 0.18, 0.3, a), shade(c.wood, 0.8)));
        P.push(paint(blob(v(Math.cos(a + 1) * 2, 0.2, Math.sin(a + 1) * 1.8), 0.35), c.stone));
      }
      P.push(paint(blob(v(0, 0.2, 0), 1, v(2.2, 0.35, 2), 1), shade(c.wall, 0.8)));
      break;
    case 'frame':
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        P.push(paint(cylinder(v(Math.cos(a) * 2.6, 0, Math.sin(a) * 2.6), v(Math.cos(a) * 2.6, 2.6, Math.sin(a) * 2.6), 0.09, 0.08, 4), c.wood));
        const b = ((i + 1) / 8) * Math.PI * 2;
        P.push(paint(cylinder(v(Math.cos(a) * 2.6, 2.5, Math.sin(a) * 2.6), v(Math.cos(b) * 2.6, 2.5, Math.sin(b) * 2.6), 0.07, 0.07, 4), c.wood));
      }
      break;
    case 'walls':
      for (let i = 0; i < 10; i++) {
        if (i === 0) continue; // doorway
        const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
        P.push(paint(box(v(Math.cos(a) * 2.55, 1.0, Math.sin(a) * 2.55), 1.55, 2.0, 0.25, -a + Math.PI / 2), c.wall));
      }
      break;
    case 'fruitBasket':
      P.push(paint(cylinder(v(0, 0, 0), v(0, 0.4, 0), 0.38, 0.5, 8), c.wood));
      for (let i = 0; i < 7; i++) P.push(paint(blob(v(Math.cos(i * 0.9) * 0.25, 0.45 + (i % 2) * 0.08, Math.sin(i * 0.9) * 0.25), 0.13), i % 2 ? c.accent : new Color(0.95, 0.55, 0.15)));
      break;
    case 'toy':
      P.push(paint(blob(v(0, 0.3, 0), 0.3, undefined, 1), c.accent, 0.3));
      break;
    case 'stall': {
      P.push(paint(box(v(0, 0.85, 0.4), 2.6, 0.12, 1.1), c.wood));
      P.push(paint(box(v(0, 0.45, 0.4), 2.4, 0.8, 0.9), shade(c.wood, 0.75)));
      for (const x of [-1.25, 1.25]) for (const z of [-0.2, 1.0]) P.push(paint(cylinder(v(x, 0, z), v(x, 2.3, z), 0.06, 0.06, 4), c.wood));
      const awning = variant % 2 ? c.trim : c.accent;
      for (let k = 0; k < 4; k++) P.push(paint(box(v(-0.98 + k * 0.65, 2.35, 0.4), 0.65, 0.08, 1.6), k % 2 ? awning : new Color(0.95, 0.92, 0.85)));
      for (let i = 0; i < 5; i++) P.push(paint(blob(v(-0.9 + i * 0.45, 1.0, 0.4), 0.14), i % 2 ? c.accent : c.trim, 0.2));
      break;
    }
    case 'banner':
      P.push(paint(cylinder(v(0, 0, 0), v(0, 3.2, 0), 0.05, 0.04, 4), c.wood));
      P.push(paint(box(v(0.42, 2.7, 0), 0.8, 1.0, 0.03), variant % 2 ? c.trim : c.accent, 0.3));
      break;
    case 'shell':
      P.push(paint(cone(v(0, 0.05, 0), v(0.1, 0.45, 0.1), 0.22, 7), new Color(0.95, 0.75, 0.82), 0.2));
      break;
    case 'fruit':
      P.push(paint(blob(v(0, 0.2, 0), 0.2, v(1, 1.2, 1)), new Color(1, 0.5, 0.15), 0.15));
      P.push(paint(cone(v(0, 0.42, 0), v(0.05, 0.55, 0), 0.05, 4), c.leaf));
      break;
    case 'cloth':
      P.push(paint(box(v(0, 0.12, 0), 0.6, 0.24, 0.45), c.trim));
      P.push(paint(box(v(0, 0.28, 0), 0.5, 0.08, 0.4), c.accent));
      break;
    case 'glowFlower':
      P.push(paint(cylinder(v(0, 0, 0), v(0, 0.55, 0), 0.025, 0.02, 3), c.leaf));
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        P.push(paint(blob(v(Math.cos(a) * 0.14, 0.6, Math.sin(a) * 0.14), 0.09, v(1.4, 0.4, 1.4)), c.accent, 1));
      }
      P.push(paint(blob(v(0, 0.62, 0), 0.07), new Color(1, 1, 0.8), 1));
      break;
    case 'lantern':
      P.push(paint(cylinder(v(0, 0, 0), v(0, 2.0, 0), 0.06, 0.05, 4), c.wood));
      P.push(paint(blob(v(0, 2.15, 0), 0.32, v(1, 1.25, 1), 1), c.accent, 1));
      break;
    case 'lanternSpot':
      P.push(paint(cylinder(v(0, 0, 0), v(0, 0.35, 0), 0.06, 0.05, 4), c.wood));
      break;
    case 'ring': {
      const t = new TorusGeometry(8, 0.45, 6, 28);
      P.push(paint(t, c.accent, 1));
      break;
    }
    case 'pod':
      P.push(paint(blob(v(0, 0, 0), 1, v(0.9, 0.6, 1.8), 1), c.trim));
      P.push(paint(blob(v(0, 0.35, 0.4), 0.45, v(1, 0.7, 1.2)), new Color(0.3, 0.8, 1), 0.6));
      for (const s of [-1, 1]) P.push(paint(box(v(s * 0.9, 0, -0.6), 0.9, 0.08, 0.7), c.accent));
      P.push(paint(blob(v(0, 0, -1.8), 0.35), new Color(1, 0.6, 0.2), 1));
      break;
    case 'lava':
      P.push(paint(blob(v(0, 0.1, 0), 1, v(2.4, 0.35, 2.4), 1), new Color(1, 0.38, 0.06), 1));
      P.push(paint(blob(v(0.6, 0.2, 0.3), 1, v(1.1, 0.3, 0.9)), new Color(0.12, 0.05, 0.04)));
      break;
    case 'vent':
      P.push(paint(cone(v(0, -0.5, 0), v(0, 4, 0), 5, 9), new Color(0.15, 0.08, 0.07)));
      P.push(paint(blob(v(0, 4, 0), 1.6, v(1, 0.3, 1)), new Color(1, 0.4, 0.05), 1));
      break;
    case 'trench':
      P.push(paint(box(v(0, -0.15, 0), 7, 0.35, 1.3), new Color(0.12, 0.09, 0.07)));
      for (const z of [-0.8, 0.8]) P.push(paint(box(v(0, 0.15, z), 7, 0.3, 0.5), shade(c.soil, 0.8)));
      break;
    case 'sandbag':
      for (let i = 0; i < 4; i++) P.push(paint(blob(v(-1.2 + i * 0.8, 0.22, 0), 0.4, v(1, 0.55, 0.7)), new Color(0.75, 0.65, 0.45)));
      break;
    case 'zone': {
      const g = new RingGeometry(0.86, 1, 40, 1);
      g.rotateX(-Math.PI / 2);
      g.translate(0, 0.12, 0);
      P.push(paint(g, c.accent, 1));
      break;
    }
    case 'gift':
      P.push(paint(box(v(0, 0.25, 0), 0.5, 0.5, 0.5), c.accent, 0.2));
      P.push(paint(box(v(0, 0.25, 0), 0.52, 0.52, 0.12), c.trim, 0.4));
      break;
  }
  return merge(P);
}
