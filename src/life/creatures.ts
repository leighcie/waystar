import {
  BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Quaternion,
  SRGBColorSpace, Vector3,
} from 'three';
import { deriveSeed, Rng } from '../core/rng';
import { hsl } from '../core/color';
import type { Biome } from '../climate/biomes';
import type { PlanetParams } from '../galaxy/planetGen';
import { biomeLooks } from '../climate/biomeColors';
import { snoise } from '../terrain/noise';
import { blob, cone, cylinder, merge, paint, shade } from './geomUtil';

export type Behavior = 'grazer' | 'herd' | 'skittish' | 'curious' | 'flyer';

export const BEHAVIOR_LABEL: Record<Behavior, string> = {
  grazer: 'gentle grazer',
  herd: 'herd animal',
  skittish: 'skittish forager',
  curious: 'curious wanderer',
  flyer: 'flocking flyer',
};

export interface CreatureSpecies {
  id: number;
  name: string;
  behavior: Behavior;
  legs: 0 | 2 | 4 | 6;
  /** Body length (m). */
  size: number;
  bodyLen: number;
  bodyW: number;
  bodyH: number;
  legLen: number;
  legThick: number;
  neckLen: number;
  headSize: number;
  tailLen: number;
  wingSpan: number;
  eyes: number;
  horns: number;
  pattern: 'plain' | 'spots' | 'stripes';
  colors: { base: Color; belly: Color; accent: Color };
  glow: number;
  walkSpeed: number;
  runSpeed: number;
  group: [number, number];
  habitat: Biome[];
  seed: bigint;
}

/** A handful of species per planet, living in the biomes it actually has. */
export function generateFauna(p: PlanetParams, biomesPresent: Biome[]): CreatureSpecies[] {
  const rng = new Rng(deriveSeed(p.seed, 'fauna'));
  const looks = biomeLooks(p.palette);
  const land = biomesPresent.filter((b) => b !== 'Glacier' || biomesPresent.length === 1);
  const count = rng.int(4, 6);
  const out: CreatureSpecies[] = [];
  const glowy = biomesPresent.some((b) => b === 'Bioluminescent Marsh' || b === 'Fungal Forest' || b === 'Crystal Fields');
  for (let i = 0; i < count; i++) {
    const r = new Rng(deriveSeed(p.seed, 'creature', i));
    const behavior: Behavior = i === count - 1 ? 'flyer' : r.weighted<Behavior>(['grazer', 'herd', 'skittish', 'curious'], [3, 3, 2, 2]);
    const legs: 0 | 2 | 4 | 6 = behavior === 'flyer' ? 0 : r.weighted<0 | 2 | 4 | 6>([0, 2, 4, 6], [1, 2.5, 5, 1.5]);
    const size = behavior === 'flyer' ? r.range(0.4, 1.1)
      : behavior === 'skittish' ? r.range(0.35, 0.9)
      : behavior === 'herd' ? r.range(1.2, 3.2)
      : r.range(0.7, 2.6);
    const home = r.pick(land.length ? land : biomesPresent);
    const look = looks[home];
    const bh = look.base.getHSL({ h: 0, s: 0, l: 0 }, SRGBColorSpace);
    const baseH = bh.h + r.range(-0.15, 0.15) + (r.chance(0.3) ? 0.5 : 0);
    const base = hsl(baseH, r.range(0.35, 0.7), r.range(0.35, 0.55));
    const habitat = r.shuffle([...land]).slice(0, r.int(1, Math.min(4, Math.max(1, land.length))));
    if (!habitat.includes(home)) habitat.push(home);
    out.push({
      id: i,
      name: p.phonemes.word(r, 2, 3),
      behavior,
      legs,
      size,
      bodyLen: size,
      bodyW: size * r.range(0.35, 0.6),
      bodyH: size * r.range(0.35, 0.6),
      legLen: size * (legs === 2 ? r.range(0.6, 0.9) : r.range(0.35, 0.65)),
      legThick: size * r.range(0.05, 0.09),
      neckLen: size * (r.chance(0.4) ? r.range(0.4, 0.9) : r.range(0.05, 0.2)),
      headSize: size * r.range(0.18, 0.3),
      tailLen: size * r.range(0.15, 0.8),
      wingSpan: behavior === 'flyer' ? size * r.range(1.8, 2.8) : 0,
      eyes: r.weighted([1, 2, 3, 4], [1, 6, 1, 1]),
      horns: r.weighted([0, 1, 2], [3, 1, 2]),
      pattern: r.pick(['plain', 'spots', 'stripes'] as const),
      colors: { base, belly: hsl(baseH + 0.04, r.range(0.2, 0.45), r.range(0.62, 0.78)), accent: hsl(baseH + r.pick([0.5, 0.33, -0.33]), 0.8, 0.58) },
      glow: glowy && r.chance(0.6) ? r.range(0.5, 1) : 0,
      walkSpeed: size * r.range(0.6, 1.1) + 0.4,
      runSpeed: size * r.range(2.5, 4) + 2,
      group: behavior === 'herd' ? [4, 8] : behavior === 'flyer' ? [6, 12] : behavior === 'grazer' ? [1, 3] : [1, 2],
      habitat,
      seed: deriveSeed(p.seed, 'creature-geo', i),
    });
  }
  return out;
}

export interface LegRig {
  hip: Vector3;
  upper: Mesh;
  lower: Mesh;
  upperLen: number;
  lowerLen: number;
  /** Gait phase offset (0 or 0.5). */
  phase: number;
  /** Knee bend hint in body space. */
  bend: Vector3;
}

export interface CreatureRig {
  root: Group;
  body: Mesh;
  legs: LegRig[];
  wings: Group[];
  material: MeshStandardMaterial;
  /** Body center height above the feet at rest. */
  rideHeight: number;
}

/** Unit leg segment: thickness 1, length 1, hanging from y = 0 down to y = −1. */
function legSegment(color: Color, foot: Color | null): BufferGeometry {
  const parts = [paint(cylinder(new Vector3(0, -1, 0), new Vector3(0, 0, 0), 0.8, 1, 5), color)];
  if (foot) parts.push(paint(blob(new Vector3(0, -1, 0), 1.2, new Vector3(1, 0.6, 1.4)), foot));
  return merge(parts);
}

/** Builds a creature from its species parameters. Forward is +Z, up is +Y. */
export function buildCreatureRig(sp: CreatureSpecies): CreatureRig {
  const r = new Rng(sp.seed);
  const { base, belly, accent } = sp.colors;
  const L = sp.bodyLen, W = sp.bodyW, H = sp.bodyH;
  const off = [r.range(0, 50), r.range(0, 50), r.range(0, 50)];
  const skin = (p: Vector3) => {
    let c = p.y < -H * 0.1 ? belly : base;
    const k = 3 / sp.size;
    if (sp.pattern === 'spots' && snoise(p.x * k * 2 + off[0], p.y * k * 2 + off[1], p.z * k * 2 + off[2]) > 0.35) c = accent;
    if (sp.pattern === 'stripes' && Math.sin(p.z * k * 6 + snoise(p.x * k + off[0], p.y * k, p.z * k) * 2) > 0.6 && p.y > -H * 0.1) c = shade(base, 0.55);
    return c;
  };

  const parts: BufferGeometry[] = [];
  parts.push(paint(blob(new Vector3(0, 0, 0), 1, new Vector3(W / 2, H / 2, L / 2), 1), skin));
  // Neck + head
  const neckBase = new Vector3(0, H * 0.25, L * 0.42);
  const headPos = neckBase.clone().add(new Vector3(0, sp.neckLen * 0.7, sp.neckLen * 0.7 + sp.headSize * 0.5));
  if (sp.neckLen > sp.size * 0.08) parts.push(paint(cylinder(neckBase, headPos, sp.headSize * 0.45, sp.headSize * 0.35, 5), skin));
  parts.push(paint(blob(headPos, sp.headSize, new Vector3(0.85, 0.8, 1.1), 1), skin));
  parts.push(paint(cone(headPos.clone().add(new Vector3(0, -sp.headSize * 0.2, sp.headSize * 0.5)), headPos.clone().add(new Vector3(0, -sp.headSize * 0.35, sp.headSize * 1.35)), sp.headSize * 0.45, 6), skin));
  const eyeCol = sp.glow > 0 ? accent : new Color(0.02, 0.02, 0.03);
  for (let e = 0; e < sp.eyes; e++) {
    const t = sp.eyes === 1 ? 0 : (e / (sp.eyes - 1) - 0.5) * 1.4;
    parts.push(paint(blob(headPos.clone().add(new Vector3(t * sp.headSize * 0.7, sp.headSize * 0.35, sp.headSize * 0.75)), sp.headSize * 0.16, undefined, 1), eyeCol, sp.glow > 0 ? 1 : 0));
  }
  for (let h = 0; h < sp.horns; h++) {
    const side = sp.horns === 1 ? 0 : h === 0 ? -1 : 1;
    const hb = headPos.clone().add(new Vector3(side * sp.headSize * 0.45, sp.headSize * 0.6, -sp.headSize * 0.1));
    parts.push(paint(cone(hb, hb.clone().add(new Vector3(side * sp.headSize * 0.4, sp.headSize * 1.1, -sp.headSize * 0.5)), sp.headSize * 0.18, 5), shade(belly, 0.9)));
  }
  // Tail
  if (sp.tailLen > 0.05) {
    const tb = new Vector3(0, H * 0.1, -L * 0.45);
    parts.push(paint(cone(tb, tb.clone().add(new Vector3(0, -sp.tailLen * 0.2, -sp.tailLen)), Math.min(W, H) * 0.22, 5), skin));
  }
  // Glowing accents along the back for bioluminescent species
  if (sp.glow > 0) {
    for (let k = 0; k < 4; k++) parts.push(paint(blob(new Vector3(0, H * 0.48, L * (0.3 - k * 0.2)), sp.size * 0.05), accent, 1));
  }
  const bodyGeo = merge(parts);
  // Emissive is driven by the per-vertex aGlow through a tiny material patch.
  const material = new MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.8, metalness: 0.05 });
  material.userData.night = { value: 0 };
  material.onBeforeCompile = (s) => {
    s.uniforms.uNight = material.userData.night;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aGlow;\nvarying float vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vGlow;\nuniform float uNight;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * vGlow * (0.3 + 1.5 * uNight);');
  };
  const body = new Mesh(bodyGeo, material);
  const root = new Group();
  root.add(body);

  const legs: LegRig[] = [];
  const upperLen = sp.legLen * 0.48, lowerLen = sp.legLen * 0.52;
  if (sp.legs > 0) {
    const upperGeo = legSegment(shade(base, 0.9), null);
    const lowerGeo = legSegment(shade(base, 0.8), null);
    const rows = sp.legs / 2;
    for (let row = 0; row < rows; row++) {
      for (const side of [-1, 1]) {
        const z = rows === 1 ? -L * 0.05 : L * 0.36 - (row / (rows - 1)) * L * 0.72;
        const hip = new Vector3(side * W * 0.38, -H * 0.18, z);
        const upper = new Mesh(upperGeo, material);
        const lower = new Mesh(lowerGeo, material);
        root.add(upper, lower);
        // Gait: diagonal pairs for 4 legs, tripods for 6, alternating for 2.
        const phase = sp.legs === 6 ? ((row + (side > 0 ? 1 : 0)) % 2) * 0.5 : ((row + (side > 0 ? 1 : 0)) % 2) * 0.5;
        const bend = sp.legs === 6 ? new Vector3(side, 0.6, 0).normalize() : new Vector3(0, 0, row === 0 && rows > 1 ? -1 : 1);
        legs.push({ hip, upper, lower, upperLen, lowerLen, phase, bend });
      }
    }
  }

  const wings: Group[] = [];
  if (sp.wingSpan > 0) {
    for (const side of [-1, 1]) {
      const g = new BufferGeometry();
      const s = sp.wingSpan / 2;
      const pts = [0, 0, L * 0.25, side * s, 0, -L * 0.1, 0, 0, -L * 0.3, side * s * 0.55, 0, L * 0.05, side * s, 0, -L * 0.1, 0, 0, L * 0.25];
      g.setAttribute('position', new Float32BufferAttribute(pts, 3));
      const wing = new Mesh(paint(g, (p) => (Math.abs(p.x) > s * 0.7 ? accent : base), sp.glow > 0 ? 0.3 : 0), material);
      wing.geometry.computeVertexNormals();
      const pivot = new Group();
      pivot.position.set(side * W * 0.3, H * 0.25, 0);
      pivot.add(wing);
      pivot.userData.side = side;
      root.add(pivot);
      wings.push(pivot);
    }
    material.side = DoubleSide;
  }

  const rideHeight = sp.legs === 0 ? H * 0.5 : sp.legLen * 0.82 + H * 0.18;
  return { root, body, legs, wings, material, rideHeight };
}

const DOWN = new Vector3(0, -1, 0);
const q = new Quaternion();

/**
 * Analytic two-bone IK: places a leg's thigh and shin so the foot reaches
 * `foot` (body space) from `hip`, bending toward `bend`. Returns the knee.
 */
export function solveLeg(leg: LegRig, foot: Vector3, thick: number, out = new Vector3()): Vector3 {
  const a = leg.upperLen, b = leg.lowerLen;
  const toFoot = foot.clone().sub(leg.hip);
  let d = toFoot.length();
  const axis = d > 1e-6 ? toFoot.divideScalar(d) : new Vector3(0, -1, 0);
  d = Math.min(Math.max(d, Math.abs(a - b) + 1e-3), a + b - 1e-3);
  const along = (a * a - b * b + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(a * a - along * along, 0));
  const perp = leg.bend.clone().addScaledVector(axis, -leg.bend.dot(axis));
  if (perp.lengthSq() < 1e-8) perp.set(0, 0, 1);
  perp.normalize();
  const knee = out.copy(leg.hip).addScaledVector(axis, along).addScaledVector(perp, h);
  const footReached = leg.hip.clone().addScaledVector(axis, d);

  leg.upper.position.copy(leg.hip);
  leg.upper.quaternion.copy(q.setFromUnitVectors(DOWN, knee.clone().sub(leg.hip).normalize()));
  leg.upper.scale.set(thick, a, thick);
  leg.lower.position.copy(knee);
  leg.lower.quaternion.copy(q.setFromUnitVectors(DOWN, footReached.sub(knee).normalize()));
  leg.lower.scale.set(thick * 0.85, b, thick * 0.85);
  return knee;
}
