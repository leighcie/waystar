import {
  BufferAttribute, BufferGeometry, Group, Material, Mesh, Quaternion, Sphere, Vector3,
} from 'three';
import type { TerrainParams } from './heightfield';
import { patchEdgeLength, patchIndex, PatchResult } from './patchMesher';
import type { WorkerPool } from './WorkerPool';

type V3 = [number, number, number];

const PHI = (1 + Math.sqrt(5)) / 2;
const ICO_VERTS: V3[] = [
  [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0],
  [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI],
  [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
].map((v) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l] as V3; });
const ICO_FACES = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
];

/** Children are built once the camera is within this many split distances. */
const PREFETCH = 1.6;

const mid = (a: V3, b: V3): V3 => {
  const x = a[0] + b[0], y = a[1] + b[1], z = a[2] + b[2];
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
};

class PatchNode {
  children: PatchNode[] | null = null;
  /** True while the children (not this node) are what is drawn. */
  split = false;
  mesh: Mesh | null = null;
  water: Mesh | null = null;
  state: 'empty' | 'pending' | 'ready' = 'empty';
  cancel: (() => void) | null = null;
  readonly center: Vector3;
  bound: number;
  readonly edge: number;
  minElev = 0;
  maxElev = 0;

  /**
   * Until its mesh arrives, a node's center/bound are estimated from its parent
   * (real radius and relief), which keeps the split test honest and avoids
   * speculative cascades of requests.
   */
  constructor(readonly a: V3, readonly b: V3, readonly c: V3, readonly level: number, radius: number, heightScale: number, parent?: PatchNode) {
    const m = mid(mid(a, b), c);
    const r = parent ? parent.center.length() : radius;
    this.center = new Vector3(m[0], m[1], m[2]).multiplyScalar(r);
    this.edge = patchEdgeLength(a, b, radius);
    const relief = parent ? parent.maxElev - parent.minElev : heightScale;
    this.bound = this.edge * 0.62 + relief * 0.5;
  }
}

export interface LODStats {
  visible: number;
  nodes: number;
  maxLevel: number;
  /** Visible patches that want more detail but are still waiting for their children. */
  lagging: number;
}

/**
 * Icosphere quadtree terrain. Each of the 20 icosahedron faces roots a triangle
 * quadtree; nodes split while the camera is closer than `splitFactor` patch edges.
 * A parent stays visible until all four children have arrived from the workers,
 * so there are never holes. Every visible mesh is placed relative to the ship
 * (computed in float64), which is the floating origin.
 */
export class TerrainLOD {
  readonly root = new Group();
  splitFactor = 2;
  frozen = false;
  readonly maxLevel: number;
  readonly stats: LODStats = { visible: 0, nodes: 0, maxLevel: 0, lagging: 0 };
  private roots: PatchNode[];
  private shown = new Set<Mesh>();
  private nextShown = new Set<Mesh>();
  private index: Uint16Array;
  private camLocal = new Vector3();
  private tmp = new Vector3();

  constructor(
    private tp: TerrainParams,
    private pool: WorkerPool,
    private terrainMat: Material,
    private waterMat: Material,
    private N = 48,
  ) {
    this.index = patchIndex(N);
    const edge0 = patchEdgeLength(ICO_VERTS[0], ICO_VERTS[11], tp.radius);
    this.maxLevel = Math.min(14, Math.ceil(Math.log2(edge0 / (N * 0.9))));
    this.roots = ICO_FACES.map(([i, j, k]) => {
      let a = ICO_VERTS[i], b = ICO_VERTS[j], c = ICO_VERTS[k];
      // Ensure counter-clockwise winding seen from outside.
      const n = new Vector3().crossVectors(
        new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]),
        new Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2]),
      );
      if (n.dot(new Vector3(...a)) < 0) [b, c] = [c, b];
      return new PatchNode(a, b, c, 0, tp.radius, tp.heightScale);
    });
    for (const r of this.roots) this.request(r);
  }

  get ready(): boolean {
    return this.roots.every((r) => r.state === 'ready');
  }

  set wireframe(v: boolean) {
    (this.terrainMat as unknown as { wireframe: boolean }).wireframe = v;
    (this.waterMat as unknown as { wireframe: boolean }).wireframe = v;
  }

  /**
   * @param camLocal camera position in the planet's rotating frame (meters, float64)
   * @param planetRel planet center minus ship position (meters, float64)
   * @param rot planet orientation (local → world)
   */
  update(camLocal: Vector3, planetRel: Vector3, rot: Quaternion) {
    if (!this.frozen) this.camLocal.copy(camLocal);
    this.stats.nodes = 0;
    this.stats.maxLevel = 0;
    this.stats.lagging = 0;
    this.nextShown.clear();
    for (const r of this.roots) this.select(r);

    for (const m of this.shown) if (!this.nextShown.has(m)) m.visible = false;
    for (const m of this.nextShown) {
      m.visible = true;
      const node = m.userData.node as PatchNode;
      m.position.copy(this.tmp.copy(node.center).applyQuaternion(rot).add(planetRel));
      m.quaternion.copy(rot);
    }
    [this.shown, this.nextShown] = [this.nextShown, this.shown];
    this.stats.visible = this.shown.size;
  }

  /**
   * Horizon culling: is any part of the node above the horizon as seen from the
   * camera? The occluder is a sphere just under sea level (the visible surface —
   * land or water — never dips below it).
   *
   * A patch's top is at least sea level: seabed patches carry their own water
   * surface, so testing only the (submerged) terrain would hide the water too and
   * punch see-through holes in the ocean.
   */
  private aboveHorizon(node: PatchNode): boolean {
    const R = this.tp.radius;
    const R0 = R * 0.999;
    const rc = this.camLocal.length();
    if (rc <= R0) return true;
    const rp = Math.max(node.center.length() + node.bound, R + 1);
    const angle = this.camLocal.angleTo(node.center) - node.bound / this.tp.radius;
    return angle < Math.acos(R0 / rc) + Math.acos(R0 / rp);
  }

  private wantsSplit(node: PatchNode): boolean {
    if (node.level >= this.maxLevel) return false;
    if (node.level >= 2 && !this.aboveHorizon(node)) return false;
    const d = this.camLocal.distanceTo(node.center) - node.bound;
    const hysteresis = node.split ? 1.25 : 1;
    return d < node.edge * this.splitFactor * hysteresis;
  }

  private select(node: PatchNode) {
    this.stats.nodes++;
    if (node.state === 'empty') this.request(node);
    // Entirely behind the planet's curvature: the (opaque) sea-level sphere hides it.
    if (node.level >= 1 && node.state === 'ready' && !this.aboveHorizon(node)) {
      node.split = false;
      if (node.children) { for (const ch of node.children) this.prune(ch); node.children = null; }
      return;
    }

    const d = this.camLocal.distanceTo(node.center) - node.bound;
    const reach = node.edge * this.splitFactor;
    if (this.wantsSplit(node)) {
      this.ensureChildren(node);
      if (node.children!.every((ch) => ch.state === 'ready')) {
        node.split = true;
        for (const ch of node.children!) this.select(ch);
        return;
      }
      node.split = false;
      if (node.state === 'ready') this.stats.lagging++;
    } else if (node.level < this.maxLevel && d < reach * PREFETCH) {
      // Prefetch: build the children a little before they are needed, so the
      // switch to finer detail happens with them already in hand (no coarse pop).
      this.ensureChildren(node);
      for (const ch of node.children!) if (ch.children) { for (const g of ch.children) this.prune(g); ch.children = null; }
    } else if (node.children) {
      for (const ch of node.children) this.prune(ch);
      node.children = null;
    }
    node.split = false;
    this.show(node);
  }

  private ensureChildren(node: PatchNode) {
    if (!node.children) {
      const { a, b, c } = node;
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      const L = node.level + 1;
      const R = this.tp.radius, H = this.tp.heightScale;
      node.children = [
        new PatchNode(a, ab, ca, L, R, H, node), new PatchNode(ab, b, bc, L, R, H, node),
        new PatchNode(ca, bc, c, L, R, H, node), new PatchNode(ab, bc, ca, L, R, H, node),
      ];
    }
    for (const ch of node.children) if (ch.state === 'empty') this.request(ch);
  }

  private show(node: PatchNode) {
    if (node.state !== 'ready') return;
    this.stats.maxLevel = Math.max(this.stats.maxLevel, node.level);
    if (node.mesh) this.nextShown.add(node.mesh);
    if (node.water) this.nextShown.add(node.water);
  }

  private request(node: PatchNode) {
    node.state = 'pending';
    node.cancel = this.pool.request(
      { a: node.a, b: node.b, c: node.c, level: node.level, N: this.N, terrain: this.tp },
      // Screen-space-error order: a patch's distance measured in its own size. Near,
      // coarse patches (the most visibly wrong) are refined first, so the view never
      // sits on kilometre-wide triangles while tiny distant details are meshed.
      () => Math.max(0, this.camLocal.distanceTo(node.center) - node.bound) / node.edge,
      (r) => this.receive(node, r),
    );
  }

  private makeMesh(node: PatchNode, positions: Float32Array, r: PatchResult, mat: Material): Mesh {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(positions, 3));
    g.setAttribute('normal', new BufferAttribute(r.normals, 3));
    g.setAttribute('aDir', new BufferAttribute(r.dirs, 3));
    g.setAttribute('aElev', new BufferAttribute(r.elev, 1));
    g.setIndex(new BufferAttribute(this.index, 1));
    if (mat === this.waterMat) {
      // Water sits at sea level, possibly far above the (seabed) patch center the
      // terrain bound is built around; reusing that sphere let the frustum cull
      // visible water at the screen edges.
      g.computeBoundingSphere();
    } else {
      g.boundingSphere = new Sphere(new Vector3(), r.bound + 1);
    }
    const m = new Mesh(g, mat);
    m.matrixAutoUpdate = true;
    m.visible = false;
    m.userData.node = node;
    this.root.add(m);
    return m;
  }

  private receive(node: PatchNode, r: PatchResult) {
    node.cancel = null;
    node.center.set(r.center[0], r.center[1], r.center[2]);
    node.bound = r.bound;
    node.minElev = r.minElev;
    node.maxElev = r.maxElev;
    node.mesh = this.makeMesh(node, r.positions, r, this.terrainMat);
    if (r.water) node.water = this.makeMesh(node, r.water, r, this.waterMat);
    node.state = 'ready';
  }

  private prune(node: PatchNode) {
    if (node.children) for (const ch of node.children) this.prune(ch);
    node.children = null;
    node.split = false;
    node.cancel?.();
    for (const m of [node.mesh, node.water]) {
      if (!m) continue;
      m.geometry.dispose();
      m.removeFromParent();
      this.shown.delete(m);
    }
    node.mesh = node.water = null;
    node.state = 'empty';
  }

  dispose() {
    for (const r of this.roots) this.prune(r);
    this.root.removeFromParent();
  }
}
