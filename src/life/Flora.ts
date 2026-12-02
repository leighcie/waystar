import {
  BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Matrix4,
  Quaternion, ShaderMaterial, Vector3,
} from 'three';
import type { PlanetBody } from '../space/PlanetBody';
import { BIOME_FLORA } from './floraCatalog';
import { buildFloraCatalog } from './floraCatalog';
import { buildPlantGeometry, KIND_INFO, PlantSpecies } from './plants';
import {
  LAYER_FADE, LAYER_RADIUS, ScatterConfig, TileResult, TILE_SIZE, tileCenterDir, tileKey, tileOfDir, tilesPerFace, V3,
} from './scatter';
import { floraFragment, floraVertex } from '../shaders/flora';
import type { Biome } from '../climate/biomes';

interface Tile {
  key: string;
  layer: 0 | 1;
  face: number;
  i: number;
  j: number;
  center: Vector3;
  data: Map<number, Float32Array> | null;
  requested: boolean;
}

interface SpeciesDraw {
  species: PlantSpecies;
  geometry: BufferGeometry;
  material: ShaderMaterial;
  mesh: InstancedMesh | null;
  capacity: number;
}

const WORKERS = 2;

/**
 * Instanced vegetation around the camera. Plants are scattered per tile in
 * workers (deterministic), and each species is one InstancedMesh. Instances are
 * stored relative to an anchor point near the camera (floating origin) and the
 * whole group is placed like the terrain each frame.
 */
export class Flora {
  readonly root = new Group();
  readonly species: PlantSpecies[];
  /** 0..1 — fraction of scattered plants actually drawn (debug/perf). */
  density = 1;
  enabled = true;
  instanceCount = 0;

  private draws: SpeciesDraw[] = [];
  private tiles = new Map<string, Tile>();
  private queue: Tile[] = [];
  private workers: Worker[] = [];
  private inflight = [0, 0];
  private anchor = new Vector3();
  private lastScan = new Vector3(Infinity, 0, 0);
  private camLocal = new Vector3();
  private dirty = false;
  private lastBuild = 0;
  private time = { value: 0 };
  private tmpM = new Matrix4();
  private tmpQ = new Quaternion();
  private tmpV = new Vector3();
  private tmpS = new Vector3();

  constructor(private body: PlanetBody, shade: Record<string, { value: unknown }>, exclusions: [number, number, number, number, number][] = []) {
    const biomes = body.climate.stats.biomes.map(([b]) => b).filter((b) => BIOME_FLORA[b as Biome]?.length) as Biome[];
    this.species = buildFloraCatalog(body.info.params, biomes);
    for (const sp of this.species) {
      const geometry = buildPlantGeometry(sp);
      const info = KIND_INFO[sp.kind];
      const material = new ShaderMaterial({
        vertexShader: floraVertex,
        fragmentShader: floraFragment,
        vertexColors: true,
        side: DoubleSide,
        uniforms: {
          ...shade,
          uTime: this.time,
          uSway: { value: info.sway },
          uFloat: { value: sp.kind === 'spores' ? 1 : 0 },
          uFadeStart: { value: LAYER_FADE[sp.layer] },
          uFadeEnd: { value: LAYER_RADIUS[sp.layer] },
        },
      });
      this.draws.push({ species: sp, geometry, material, mesh: null, capacity: 0 });
    }

    const p = body.info.params;
    const g = body.climate;
    const config: ScatterConfig = {
      seed: String(p.seed),
      terrain: body.terrainParams,
      climate: { width: g.width, height: g.height, seaTemp: g.seaTemp, moisture: g.moisture, volcanic: g.volcanic },
      exotics: p.exotics,
      exclusions,
      species: this.species.map((s) => ({
        id: s.id, layer: s.layer, biome: s.biome, density: s.density, maxSlope: KIND_INFO[s.kind].maxSlope,
        scale: KIND_INFO[s.kind].scale, clump: KIND_INFO[s.kind].clump, clumpOffset: s.clumpOffset,
        minElev: s.kind === 'reed' ? 0.3 : 1.2,
      })),
    };
    for (let w = 0; w < WORKERS; w++) {
      const worker = new Worker(new URL('./scatterWorker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e: MessageEvent<TileResult>) => this.receive(w, e.data);
      worker.postMessage({ type: 'init', config });
      this.workers.push(worker);
    }
  }

  private receive(w: number, r: TileResult) {
    this.inflight[w]--;
    const t = this.tiles.get(r.key);
    if (t) {
      t.data = new Map(r.lists.map((l) => [l.id, l.data]));
      this.dirty = true;
    }
    this.pump();
  }

  private pump() {
    if (!this.queue.length) return;
    this.queue.sort((a, b) => a.center.angleTo(this.camLocal) - b.center.angleTo(this.camLocal));
    for (let w = 0; w < WORKERS && this.queue.length; w++) {
      while (this.inflight[w] < 2 && this.queue.length) {
        const t = this.queue.shift()!;
        if (!this.tiles.has(t.key)) continue;
        this.inflight[w]++;
        this.workers[w].postMessage({ type: 'tile', layer: t.layer, face: t.face, i: t.i, j: t.j });
      }
    }
  }

  /** Re-evaluates which tiles should exist for each layer. */
  private scan() {
    const R = this.body.radius;
    const dir = this.camLocal.clone().normalize();
    const up = Math.abs(dir.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
    const t1 = up.cross(dir).normalize();
    const t2 = dir.clone().cross(t1);
    const want = new Set<string>();
    for (const layer of [0, 1] as const) {
      const size = TILE_SIZE[layer];
      const radius = LAYER_RADIUS[layer] + size;
      const n = tilesPerFace(R, size);
      const step = size * 0.5;
      for (let dx = -radius; dx <= radius; dx += step) {
        for (let dy = -radius; dy <= radius; dy += step) {
          if (dx * dx + dy * dy > radius * radius) continue;
          const d = this.tmpV.copy(dir).multiplyScalar(R).addScaledVector(t1, dx).addScaledVector(t2, dy).normalize();
          const { face, i, j } = tileOfDir([d.x, d.y, d.z], n);
          const key = tileKey(layer, face, i, j);
          if (want.has(key)) continue;
          want.add(key);
          if (!this.tiles.has(key)) {
            const c = tileCenterDir(face, i, j, n);
            const tile: Tile = { key, layer, face, i, j, center: new Vector3(c[0] * R, c[1] * R, c[2] * R), data: null, requested: true };
            this.tiles.set(key, tile);
            this.queue.push(tile);
          }
        }
      }
    }
    for (const [key, t] of this.tiles) {
      if (want.has(key)) continue;
      // Hysteresis: keep tiles a little beyond range to avoid churn.
      const far = t.center.angleTo(this.camLocal) * R > LAYER_RADIUS[t.layer] + TILE_SIZE[t.layer] * 2.5;
      if (far) { this.tiles.delete(key); if (t.data) this.dirty = true; }
    }
    this.queue = this.queue.filter((t) => this.tiles.has(t.key));
    this.pump();
  }

  private rebuild() {
    const byId = new Map<number, Tile[]>();
    for (const t of this.tiles.values()) {
      if (!t.data) continue;
      for (const id of t.data.keys()) {
        let arr = byId.get(id);
        if (!arr) byId.set(id, (arr = []));
        arr.push(t);
      }
    }
    const tint = new Color();
    let total = 0;
    for (const d of this.draws) {
      const tiles = byId.get(d.species.id) ?? [];
      let count = 0;
      for (const t of tiles) count += t.data!.get(d.species.id)!.length / 6;
      count = Math.floor(count * this.density);
      if (count > d.capacity) {
        d.mesh?.removeFromParent();
        d.mesh?.dispose();
        d.capacity = Math.max(64, Math.ceil(count * 1.5));
        const mesh = new InstancedMesh(d.geometry, d.material, d.capacity);
        mesh.instanceMatrix.setUsage(DynamicDrawUsage);
        mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(d.capacity * 3), 3);
        mesh.frustumCulled = false;
        d.mesh = mesh;
        this.root.add(mesh);
      }
      if (!d.mesh) continue;
      let k = 0;
      outer: for (const t of tiles) {
        const arr = t.data!.get(d.species.id)!;
        for (let o = 0; o < arr.length; o += 6) {
          if (k >= count) break outer;
          // Planet-local position; "up" is the radial direction there.
          const px = t.center.x + arr[o], py = t.center.y + arr[o + 1], pz = t.center.z + arr[o + 2];
          const upv = this.tmpV.set(px, py, pz).normalize();
          this.tmpQ.setFromUnitVectors(Y, upv);
          const yawQ = new Quaternion().setFromAxisAngle(Y, arr[o + 4]);
          this.tmpQ.multiply(yawQ);
          const s = arr[o + 3];
          this.tmpM.compose(this.tmpS.set(px - this.anchor.x, py - this.anchor.y, pz - this.anchor.z), this.tmpQ, new Vector3(s, s, s));
          d.mesh.setMatrixAt(k, this.tmpM);
          d.mesh.setColorAt(k, tint.setScalar(arr[o + 5]));
          k++;
        }
      }
      d.mesh.count = k;
      d.mesh.instanceMatrix.needsUpdate = true;
      if (d.mesh.instanceColor) d.mesh.instanceColor.needsUpdate = true;
      total += k;
    }
    this.instanceCount = total;
    this.dirty = false;
  }

  /**
   * @param camLocal camera position in the planet frame
   * @param planetRel planet center relative to the ship (float64)
   */
  update(time: number, camLocal: Vector3, planetRel: Vector3) {
    this.root.visible = this.enabled;
    this.time.value = time;
    this.camLocal.copy(camLocal);
    if (camLocal.distanceTo(this.lastScan) > 8) {
      this.lastScan.copy(camLocal);
      this.scan();
    }
    // Re-anchor (floating origin for the instance matrices) when we drift far.
    if (camLocal.distanceTo(this.anchor) > 300) {
      this.anchor.copy(camLocal);
      this.dirty = true;
    }
    const now = performance.now();
    if (this.dirty && now - this.lastBuild > 120) {
      this.lastBuild = now;
      this.rebuild();
    }
    this.root.position.copy(this.tmpV.copy(this.anchor).applyQuaternion(this.body.rotation).add(planetRel));
    this.root.quaternion.copy(this.body.rotation);
  }

  /** Nearest plant species within `maxDist` of a planet-local point. */
  nearest(local: Vector3, maxDist: number): PlantSpecies | null {
    let best: PlantSpecies | null = null;
    let bestD = maxDist * maxDist;
    for (const t of this.tiles.values()) {
      if (!t.data || t.center.distanceToSquared(local) > (maxDist + TILE_SIZE[t.layer]) ** 2) continue;
      for (const [id, arr] of t.data) {
        for (let o = 0; o < arr.length; o += 6) {
          const dx = t.center.x + arr[o] - local.x, dy = t.center.y + arr[o + 1] - local.y, dz = t.center.z + arr[o + 2] - local.z;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < bestD) { bestD = d2; best = this.species[id]; }
        }
      }
    }
    return best;
  }

  dispose() {
    for (const w of this.workers) w.terminate();
    for (const d of this.draws) { d.mesh?.dispose(); d.geometry.dispose(); d.material.dispose(); }
    this.root.removeFromParent();
  }
}

const Y = new Vector3(0, 1, 0);
export type { V3 };
