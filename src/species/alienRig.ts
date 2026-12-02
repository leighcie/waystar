import { BufferGeometry, Color, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import { Rng } from '../core/rng';
import { snoise } from '../terrain/noise';
import { blob, cone, cylinder, merge, paint, shade } from '../life/geomUtil';
import { glowMaterial } from '../life/glowMaterial';
import type { LegRig } from '../life/creatures';
import type { AlienSpecies } from './SpeciesGen';

export interface AlienRig {
  root: Group;
  /** Torso + clothing (moves with the hips' bob). */
  body: Group;
  head: Group;
  arms: Group[];
  legs: LegRig[];
  material: MeshStandardMaterial;
  hipHeight: number;
  legThick: number;
}

const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

function legSegment(color: Color): BufferGeometry {
  return merge([paint(cylinder(v(0, -1, 0), v(0, 0, 0), 0.85, 1, 6), color)]);
}

/**
 * A villager: biped with a clothed torso, expressive head, 2 or 4 arms. Every
 * individual gets small variations (height, cloth tint) from its own rng.
 * Forward is +Z, feet at y = 0.
 */
export function buildAlienRig(sp: AlienSpecies, rng: Rng): AlienRig {
  const material = glowMaterial();
  const H = sp.height * rng.range(0.9, 1.08);
  const width = H * (sp.build === 'round' ? 0.36 : sp.build === 'stocky' ? 0.32 : 0.24);
  const legLen = H * (sp.build === 'stocky' ? 0.36 : 0.43);
  const torsoH = H * 0.32;
  const headR = H * (sp.headShape === 'wide' ? 0.15 : 0.13);
  const hipY = legLen * 0.95;
  const cloth = sp.cloth.clone().offsetHSL(rng.range(-0.04, 0.04), 0, rng.range(-0.06, 0.06));
  const off = [rng.range(0, 40), rng.range(0, 40), rng.range(0, 40)];
  const skin = (p: Vector3) => {
    if (sp.pattern === 'spots' && snoise(p.x * 9 + off[0], p.y * 9 + off[1], p.z * 9 + off[2]) > 0.4) return sp.skinAccent;
    if (sp.pattern === 'stripes' && Math.sin(p.y * 28 + snoise(p.x * 4, p.y * 4, p.z * 4) * 2) > 0.65) return sp.skinAccent;
    return sp.skin;
  };

  // --- body (torso + garment), relative to the hips
  const parts: BufferGeometry[] = [];
  const torsoC = v(0, torsoH * 0.5, 0);
  parts.push(paint(blob(torsoC, 1, v(width * 0.55, torsoH * 0.55, width * 0.42), 1), skin));
  if (sp.garment === 'robe') {
    parts.push(paint(cylinder(v(0, -legLen * 0.55, 0), v(0, torsoH * 0.85, 0), width * 0.78, width * 0.42, 8), cloth));
  } else if (sp.garment === 'tunic') {
    parts.push(paint(cylinder(v(0, -legLen * 0.12, 0), v(0, torsoH * 0.9, 0), width * 0.62, width * 0.48, 7), cloth));
    parts.push(paint(cylinder(v(0, torsoH * 0.18, 0), v(0, torsoH * 0.26, 0), width * 0.6, width * 0.6, 7), sp.trim));
  } else {
    parts.push(paint(cone(v(0, torsoH * 0.15, 0), v(0, torsoH * 1.05, 0), width * 0.95, 6), cloth));
  }
  if (sp.ornament === 'beads') {
    for (let i = 0; i < 7; i++) {
      const a = (i / 6 - 0.5) * 2.2;
      parts.push(paint(blob(v(Math.sin(a) * width * 0.42, torsoH * 0.82 - Math.cos(a) * width * 0.12, Math.cos(a) * width * 0.38), width * 0.07), sp.trim, 0.4));
    }
  } else if (sp.ornament === 'scarf') {
    parts.push(paint(cylinder(v(0, torsoH * 0.85, 0), v(0, torsoH * 0.98, 0), width * 0.45, width * 0.4, 7), sp.trim));
  }
  if (sp.tail) parts.push(paint(cone(v(0, -torsoH * 0.05, -width * 0.35), v(0, -legLen * 0.5, -H * 0.35), width * 0.16, 5), skin));
  const body = new Group();
  body.add(new Mesh(merge(parts), material));
  body.position.y = hipY;

  // --- head
  const headParts: BufferGeometry[] = [];
  const hs = sp.headShape === 'tall' ? v(0.85, 1.3, 0.9) : sp.headShape === 'wide' ? v(1.25, 0.85, 1) : v(1, 1, 1);
  headParts.push(paint(blob(v(0, headR, 0), headR, hs, 1), skin));
  // neck
  headParts.push(paint(cylinder(v(0, -headR * 0.6, 0), v(0, headR * 0.3, 0), headR * 0.38, headR * 0.34, 5), skin));
  const eyeY = headR * (sp.headShape === 'tall' ? 1.35 : 1.1);
  const er = headR * sp.eyeSize * 1.6;
  for (let e = 0; e < sp.eyes; e++) {
    const x = sp.eyes === 1 ? 0 : (e / (sp.eyes - 1) - 0.5) * headR * 0.95 * hs.x;
    headParts.push(paint(blob(v(x, eyeY, headR * 0.82 * hs.z), er, v(1, 1, 0.6), 1), new Color(0.95, 0.95, 0.92)));
    headParts.push(paint(blob(v(x, eyeY, headR * 0.82 * hs.z + er * 0.45), er * 0.55, v(1, 1, 0.6), 0), new Color(0.04, 0.04, 0.06)));
  }
  // mouth: small smile line
  headParts.push(paint(blob(v(0, headR * 0.55, headR * 0.88 * hs.z), headR * 0.12, v(2.2, 0.5, 0.6)), shade(sp.skinAccent, 0.6)));
  const top = headR * 2 * hs.y;
  switch (sp.headgear) {
    case 'ears':
      for (const s of [-1, 1]) headParts.push(paint(cone(v(s * headR * 0.8, headR * 1.3, 0), v(s * headR * 1.6, headR * 2.3, -headR * 0.2), headR * 0.28, 5), skin));
      break;
    case 'antennae':
      for (const s of [-1, 1]) {
        const tip = v(s * headR * 0.7, top + headR * 0.9, headR * 0.2);
        headParts.push(paint(cylinder(v(s * headR * 0.3, top * 0.85, 0), tip, headR * 0.05, headR * 0.04, 4), sp.skinAccent));
        headParts.push(paint(blob(tip, headR * 0.16), sp.trim, 1));
      }
      break;
    case 'horns':
      for (const s of [-1, 1]) headParts.push(paint(cone(v(s * headR * 0.55, top * 0.8, 0), v(s * headR * 1.05, top + headR * 0.6, -headR * 0.4), headR * 0.2, 5), shade(sp.skin, 1.5)));
      break;
    case 'crest':
      for (let i = 0; i < 4; i++) headParts.push(paint(cone(v(0, top * 0.85, headR * (0.4 - i * 0.35)), v(0, top + headR * (0.7 - i * 0.12), headR * (0.2 - i * 0.4)), headR * 0.2, 4), sp.skinAccent));
      break;
  }
  switch (sp.hat) {
    case 'wide':
      headParts.push(paint(cylinder(v(0, top * 0.9, 0), v(0, top * 0.95, 0), headR * 2.2, headR * 2.2, 10), shade(sp.trim, 0.85)));
      headParts.push(paint(cone(v(0, top * 0.93, 0), v(0, top + headR * 0.9, 0), headR * 1.0, 10), shade(sp.trim, 0.85)));
      break;
    case 'hood':
      headParts.push(paint(blob(v(0, headR * 1.15, -headR * 0.2), headR * 1.28, v(1.05 * hs.x, 1.1 * hs.y, 1.0), 1), shade(cloth, 0.85)));
      break;
    case 'crown':
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        headParts.push(paint(blob(v(Math.cos(a) * headR * 0.85 * hs.x, top * 0.85, Math.sin(a) * headR * 0.85), headR * 0.22), sp.trim, 0.5));
      }
      break;
  }
  const head = new Group();
  head.add(new Mesh(merge(headParts), material));
  head.position.y = torsoH * 1.0;
  body.add(head);

  // --- arms (pivot at shoulder, hang down -Y)
  const arms: Group[] = [];
  const armLen = H * 0.34;
  const armGeo = merge([
    paint(cylinder(v(0, -armLen, 0), v(0, 0, 0), width * 0.11, width * 0.14, 5), sp.garment === 'robe' || sp.garment === 'poncho' ? cloth : sp.skin),
    paint(blob(v(0, -armLen - width * 0.08, 0), width * 0.14, undefined, 0), sp.skin),
  ]);
  const pairs = sp.arms === 4 ? [torsoH * 0.82, torsoH * 0.5] : [torsoH * 0.82];
  for (const y of pairs) {
    for (const s of [-1, 1]) {
      const pivot = new Group();
      pivot.position.set(s * width * 0.58, y, 0);
      pivot.rotation.z = s * 0.12;
      pivot.add(new Mesh(armGeo, material));
      pivot.userData.side = s;
      body.add(pivot);
      arms.push(pivot);
    }
  }

  // --- legs (IK)
  const root = new Group();
  root.add(body);
  const legs: LegRig[] = [];
  const upperGeo = legSegment(sp.garment === 'robe' ? shade(cloth, 0.8) : shade(sp.skin, 0.9));
  const lowerGeo = legSegment(shade(sp.skin, 0.8));
  const legThick = width * 0.17;
  for (const s of [-1, 1]) {
    const upper = new Mesh(upperGeo, material);
    const lower = new Mesh(lowerGeo, material);
    root.add(upper, lower);
    legs.push({
      hip: v(s * width * 0.22, hipY, 0), upper, lower, upperLen: legLen * 0.5, lowerLen: legLen * 0.52,
      phase: s > 0 ? 0.5 : 0, bend: v(0, 0, 1),
    });
  }
  return { root, body, head, arms, legs, material, hipHeight: hipY, legThick };
}
