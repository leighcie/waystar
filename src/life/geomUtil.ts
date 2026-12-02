import {
  BufferGeometry, Color, ConeGeometry, CylinderGeometry, Float32BufferAttribute, IcosahedronGeometry, Quaternion,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const Y = new Vector3(0, 1, 0);

/**
 * Low-poly building blocks for procedural plants and creatures. Every part is
 * converted to non-indexed geometry with per-vertex color and glow, so parts can
 * be merged into one mesh and get faceted (flat) normals — the stylized look.
 */
export function paint(g: BufferGeometry, color: Color | ((p: Vector3) => Color), glow = 0): BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  if (ng !== g) g.dispose();
  ng.deleteAttribute('uv');
  ng.deleteAttribute('normal');
  const pos = ng.attributes.position;
  const n = pos.count;
  const col = new Float32Array(n * 3);
  const gl = new Float32Array(n).fill(glow);
  const v = new Vector3();
  for (let i = 0; i < n; i++) {
    const c = typeof color === 'function' ? color(v.fromBufferAttribute(pos, i)) : color;
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  ng.setAttribute('color', new Float32BufferAttribute(col, 3));
  ng.setAttribute('aGlow', new Float32BufferAttribute(gl, 1));
  return ng;
}

/** Tapered cylinder from a to b. */
export function cylinder(a: Vector3, b: Vector3, r0: number, r1: number, seg = 5): BufferGeometry {
  const d = b.clone().sub(a);
  const len = Math.max(d.length(), 1e-4);
  const g = new CylinderGeometry(r1, r0, len, seg, 1, false);
  g.translate(0, len / 2, 0);
  g.applyQuaternion(new Quaternion().setFromUnitVectors(Y, d.normalize()));
  g.translate(a.x, a.y, a.z);
  return g;
}

/** Cone from base a pointing to tip b. */
export function cone(a: Vector3, b: Vector3, r: number, seg = 6): BufferGeometry {
  const d = b.clone().sub(a);
  const len = Math.max(d.length(), 1e-4);
  const g = new ConeGeometry(r, len, seg, 1, false);
  g.translate(0, len / 2, 0);
  g.applyQuaternion(new Quaternion().setFromUnitVectors(Y, d.normalize()));
  g.translate(a.x, a.y, a.z);
  return g;
}

/** Faceted blob (icosahedron), optionally squashed. */
export function blob(center: Vector3, radius: number, scale = new Vector3(1, 1, 1), detail = 0): BufferGeometry {
  const g = new IcosahedronGeometry(radius, detail);
  g.scale(scale.x, scale.y, scale.z);
  g.translate(center.x, center.y, center.z);
  return g;
}

/** A single flat triangle strip (blade/petal) from base along dir, bending by `bend`. */
export function blade(base: Vector3, dir: Vector3, side: Vector3, len: number, width: number, bend: Vector3, segs = 3): BufferGeometry {
  const pts: number[] = [];
  const at = (t: number) => base.clone().addScaledVector(dir, len * t).addScaledVector(bend, len * t * t);
  for (let s = 0; s < segs; s++) {
    const t0 = s / segs, t1 = (s + 1) / segs;
    const w0 = width * (1 - t0), w1 = width * (1 - t1);
    const p0 = at(t0), p1 = at(t1);
    const a = p0.clone().addScaledVector(side, -w0 / 2), b = p0.clone().addScaledVector(side, w0 / 2);
    const c = p1.clone().addScaledVector(side, -w1 / 2), d = p1.clone().addScaledVector(side, w1 / 2);
    pts.push(a.x, a.y, a.z, b.x, b.y, b.z, d.x, d.y, d.z, a.x, a.y, a.z, d.x, d.y, d.z, c.x, c.y, c.z);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pts, 3));
  return g;
}

/** Merges painted parts and computes faceted normals. */
export function merge(parts: BufferGeometry[]): BufferGeometry {
  const g = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Linear-space color helpers. */
export const shade = (c: Color, k: number) => c.clone().multiplyScalar(k);
export const mixc = (a: Color, b: Color, t: number) => a.clone().lerp(b, t);
