import { Color, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Quaternion, SRGBColorSpace, Vector3 } from 'three';
import { deriveSeed, Rng } from '../core/rng';
import { hsl } from '../core/color';
import type { PlanetBody } from '../space/PlanetBody';
import { solveLeg } from '../life/creatures';
import { glowMaterial } from '../life/glowMaterial';
import { AlienRig, buildAlienRig } from '../species/alienRig';
import { dialogueLine, DialogueLine } from '../species/SpeciesGen';
import { buildCenterpiece, BuildingColors, buildHouse, buildLantern, buildStone } from './buildings';
import type { VillagePlan } from './villagePlan';

type Mode = 'idle' | 'walk' | 'chat' | 'greet' | 'talk';

export interface Villager {
  name: string;
  rig: AlienRig;
  pos: Vector3;
  heading: Vector3;
  speed: number;
  mode: Mode;
  timer: number;
  target: Vector3 | null;
  partner: Villager | null;
  gait: number;
  greeted: boolean;
  wave: number;
  phase: number;
  rng: Rng;
  talks: number;
  /** Event-controlled behavior (overrides the normal routine). */
  script: VillagerScript | null;
  /** Size relative to an adult (children are smaller). */
  scale: number;
  speedMul: number;
}

export type VillagerScript =
  | { kind: 'follow' }
  | { kind: 'goto'; pos: Vector3; then?: 'stay' }
  | { kind: 'stay'; pos: Vector3; face?: Vector3 }
  | { kind: 'cheer' }
  | { kind: 'dance'; pos: Vector3 }
  | { kind: 'wander'; center: Vector3; radius: number };

export interface Collider {
  pos: Vector3;
  radius: number;
  height: number;
}

const Y = new Vector3(0, 1, 0);
const ONE = new Vector3(1, 1, 1);
const tangent = (v: Vector3, up: Vector3) => v.addScaledVector(up, -v.dot(up));

function villageColors(plan: VillagePlan, body: PlanetBody): BuildingColors {
  const pal = body.info.params.palette;
  const sp = plan.species;
  const hslOf = (c: Color) => c.getHSL({ h: 0, s: 0, l: 0 }, SRGBColorSpace);
  const dry = hslOf(pal.dryland);
  const base: BuildingColors = {
    wall: hsl(dry.h, 0.35, 0.72),
    roof: hsl(dry.h + 0.03, 0.45, 0.48),
    wood: hsl(0.07, 0.35, 0.3),
    trim: sp.trim.clone(),
    light: new Color(1.0, 0.72, 0.35),
    stone: hsl(hslOf(pal.rock).h, 0.08, 0.55),
  };
  switch (sp.architecture) {
    case 'dome': base.wall = hsl(dry.h + 0.01, 0.42, 0.7); break;
    case 'burrow': base.roof = pal.lowland.clone().lerp(pal.snow, 0.25); break;
    case 'mushroom': {
      const t = hslOf(sp.trim);
      base.wall = hsl(t.h + 0.5, 0.2, 0.82);
      base.roof = hsl(t.h, 0.6, 0.48);
      base.light = sp.trim.clone().lerp(new Color(1, 1, 1), 0.3);
      break;
    }
    case 'stilt': base.wall = hsl(0.08, 0.3, 0.55); base.roof = hsl(dry.h + 0.05, 0.5, 0.45); break;
  }
  return base;
}

/**
 * A village: buildings, plaza, lanterns, paths and villagers. Lives in the
 * planet's rotating frame; the root is anchored at the plaza center.
 */
export class Village {
  readonly root = new Group();
  readonly villagers: Villager[] = [];
  readonly colliders: Collider[] = [];
  /** One mesh per planned building (same order as plan.buildings). */
  readonly buildingMeshes: Mesh[] = [];
  private material: MeshStandardMaterial;
  private villagerMat: MeshStandardMaterial | null = null;
  private waypoints: Vector3[] = [];
  private tmp = new Vector3();
  private m = new Matrix4();
  private mInv = new Matrix4();
  private q = new Quaternion();
  private time = 0;
  private disposables: { dispose(): void }[] = [];

  constructor(private body: PlanetBody, readonly plan: VillagePlan) {
    const colors = villageColors(plan, body);
    this.material = glowMaterial({ doubleSide: true });
    const style = plan.species.architecture;
    const R = body.radius;

    for (const b of plan.buildings) {
      const rng = new Rng(b.seed);
      const { geometry, radius, height } = buildHouse(style, colors, rng, b.scale, b.depth);
      const mesh = new Mesh(geometry, this.material);
      this.place(mesh, b.pos, b.facing);
      this.root.add(mesh);
      this.buildingMeshes.push(mesh);
      this.disposables.push(geometry);
      this.colliders.push({ pos: b.pos.clone(), radius, height });
      this.waypoints.push(b.door.clone());
    }
    const cp = buildCenterpiece(style, colors, new Rng(deriveSeed(body.info.params.seed, 'centerpiece')));
    const cpMesh = new Mesh(cp, this.material);
    this.place(cpMesh, plan.center, plan.t1);
    this.root.add(cpMesh);
    this.disposables.push(cp);
    this.colliders.push({ pos: plan.center.clone(), radius: 1.9, height: 2 });

    const lanternGeo = buildLantern(colors);
    const stoneGeo = buildStone(colors);
    this.disposables.push(lanternGeo, stoneGeo);
    for (const [geo, pts] of [[lanternGeo, plan.lanterns], [stoneGeo, plan.stones]] as const) {
      const im = new InstancedMesh(geo, this.material, Math.max(1, pts.length));
      pts.forEach((p, i) => {
        const up = p.clone().normalize();
        this.q.setFromUnitVectors(Y, up).multiply(new Quaternion().setFromAxisAngle(Y, i * 2.1));
        im.setMatrixAt(i, this.m.compose(p.clone().sub(plan.center), this.q, ONE));
      });
      im.count = pts.length;
      im.frustumCulled = false;
      this.root.add(im);
    }

    // Plaza spots for chatting.
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      const d = plan.up.clone().multiplyScalar(R).addScaledVector(plan.t1, Math.cos(a) * 4.5).addScaledVector(plan.t2, Math.sin(a) * 4.5).normalize();
      this.waypoints.push(d.multiplyScalar(R + Math.max(0, body.elevationAt(d))));
    }

    // Villagers.
    const p = body.info.params;
    for (let k = 0; k < plan.villagers; k++) {
      const rng = new Rng(deriveSeed(p.seed, 'villager', k));
      const rig = buildAlienRig(plan.species, rng);
      if (!this.villagerMat) this.villagerMat = rig.material;
      // All villagers share one material (rigs build their own; reuse the first).
      rig.root.traverse((o) => { if ((o as Mesh).isMesh && this.villagerMat) (o as Mesh).material = this.villagerMat; });
      if (rig.material !== this.villagerMat) rig.material.dispose();
      rig.material = this.villagerMat!;
      const start = rng.pick(this.waypoints).clone();
      this.addVillager(rig, p.phonemes.word(rng, 2, 2), start, rng, 1);
    }
  }

  private addVillager(rig: AlienRig, name: string, pos: Vector3, rng: Rng, scale: number): Villager {
    const v: Villager = {
      name, rig, pos, heading: this.plan.t1.clone(), speed: 0, mode: 'idle', timer: rng.range(0.5, 4),
      target: null, partner: null, gait: rng.next(), greeted: false, wave: 0, phase: rng.range(0, 10), rng, talks: 0,
      script: null, scale, speedMul: 1,
    };
    rig.root.scale.setScalar(scale);
    this.villagers.push(v);
    this.root.add(rig.root);
    return v;
  }

  /** Extra villager (e.g. a child for babysitting), event-owned. */
  spawnVillager(name: string, pos: Vector3, scale: number, seed: bigint): Villager {
    const rng = new Rng(seed);
    const rig = buildAlienRig(this.plan.species, rng);
    rig.root.traverse((o) => { if ((o as Mesh).isMesh && this.villagerMat) (o as Mesh).material = this.villagerMat; });
    rig.material.dispose();
    rig.material = this.villagerMat!;
    const d = pos.clone().normalize();
    return this.addVillager(rig, name, d.multiplyScalar(this.body.radius + this.ground(d)), rng, scale);
  }

  removeVillager(v: Villager) {
    const i = this.villagers.indexOf(v);
    if (i >= 0) this.villagers.splice(i, 1);
    v.rig.root.removeFromParent();
  }

  /** Planet-local point at tangent offset (x, z) meters from the plaza center, on the ground. */
  at(x: number, z: number): Vector3 {
    const R = this.body.radius;
    const d = this.plan.up.clone().multiplyScalar(R).addScaledVector(this.plan.t1, x).addScaledVector(this.plan.t2, z).normalize();
    return d.multiplyScalar(R + Math.max(0, this.body.elevationAt(d)));
  }

  private runScript(v: Villager, dt: number, player: Vector3 | null) {
    const s = v.script!;
    const up = v.pos.clone().normalize();
    const flat = (p: Vector3) => tangent(p.clone().sub(v.pos), up).length();
    v.speedMul = 1;
    switch (s.kind) {
      case 'follow': {
        if (!player) { v.mode = 'idle'; return; }
        const d = flat(player);
        if (d > 2.2) { v.mode = 'walk'; v.target = player.clone(); v.speedMul = d > 7 ? 2.6 : 1.6; }
        else { v.mode = 'greet'; v.target = null; }
        return;
      }
      case 'goto':
        if (flat(s.pos) > 0.8) { v.mode = 'walk'; v.target = s.pos.clone(); v.speedMul = 1.6; }
        else if (s.then === 'stay') { v.script = { kind: 'stay', pos: s.pos }; v.mode = 'idle'; }
        else { v.mode = 'idle'; v.target = null; }
        return;
      case 'stay':
        if (flat(s.pos) > 1.2) { v.mode = 'walk'; v.target = s.pos.clone(); }
        else {
          v.mode = 'idle'; v.target = null;
          if (s.face) { const f = tangent(s.face.clone().sub(v.pos), up); if (f.lengthSq() > 1e-4) v.heading.lerp(f.normalize(), Math.min(1, dt * 4)); }
        }
        return;
      case 'cheer':
        if (player && flat(player) > 5) { v.mode = 'walk'; v.target = player.clone(); v.speedMul = 2; }
        else { v.mode = 'greet'; v.target = null; }
        return;
      case 'dance':
        if (flat(s.pos) > 1) { v.mode = 'walk'; v.target = s.pos.clone(); v.speedMul = 1.5; }
        else { v.mode = 'idle'; v.target = null; }
        return;
      case 'wander':
        if (v.mode !== 'walk' || !v.target || flat(v.target) < 0.8) {
          v.timer -= dt;
          if (v.timer <= 0) {
            const a = v.rng.range(0, Math.PI * 2), r = v.rng.range(0, s.radius);
            const d = s.center.clone().addScaledVector(this.plan.t1, Math.cos(a) * r).addScaledVector(this.plan.t2, Math.sin(a) * r).normalize();
            v.target = d.multiplyScalar(this.body.radius + this.ground(d));
            v.mode = 'walk';
            v.timer = v.rng.range(1, 4);
          } else if (v.mode === 'walk') { v.mode = 'idle'; }
        }
        return;
    }
  }

  private place(obj: { position: Vector3; quaternion: Quaternion }, pos: Vector3, facing: Vector3) {
    const up = pos.clone().normalize();
    const f = tangent(facing.clone(), up).normalize();
    const right = up.clone().cross(f);
    this.m.makeBasis(right, up, f);
    obj.quaternion.setFromRotationMatrix(this.m);
    obj.position.copy(pos).sub(this.plan.center);
  }

  private ground(d: Vector3): number {
    return Math.max(this.plan.species.architecture === 'stilt' ? -0.4 : 0, this.body.elevationAt(d));
  }

  /** @param player planet-local player position (or null when in the ship) */
  update(dt: number, time: number, player: Vector3 | null, planetRel: Vector3, night: number) {
    this.time = time;
    this.material.userData.night.value = night;
    if (this.villagerMat) this.villagerMat.userData.night.value = night;
    for (const v of this.villagers) {
      this.think(v, dt, player);
      this.move(v, dt);
      this.pose(v, dt, player);
    }
    this.root.position.copy(this.tmp.copy(this.plan.center).applyQuaternion(this.body.rotation).add(planetRel));
    this.root.quaternion.copy(this.body.rotation);
  }

  private think(v: Villager, dt: number, player: Vector3 | null) {
    v.wave = Math.max(0, v.wave - dt);
    if (v.script) { this.runScript(v, dt, player); return; }
    v.timer -= dt;
    const distP = player ? v.pos.distanceTo(player) : Infinity;
    // Villagers never avoid the player: they come to a stop, face them, and wave hello.
    if (player && distP < 7 && v.mode !== 'talk') {
      if (!v.greeted) { v.greeted = true; v.wave = 1.6; }
      if (v.mode !== 'greet') { v.mode = 'greet'; v.partner = null; }
      v.timer = 3;
      return;
    }
    if (v.mode === 'greet' && (!player || distP > 9) && v.timer <= 0) { v.mode = 'idle'; v.timer = v.rng.range(1, 3); }
    if (v.mode === 'talk' && (!player || distP > 6)) { v.mode = 'idle'; v.timer = 1; }
    if (v.mode === 'talk' || v.mode === 'greet') return;
    if (player && distP > 40) v.greeted = false;

    if (v.mode === 'walk') {
      if (!v.target || tangent(v.target.clone().sub(v.pos), v.pos.clone().normalize()).length() < 0.8) {
        v.mode = 'idle';
        v.timer = v.rng.range(2, 7);
      }
      return;
    }
    if (v.timer > 0) return;
    if (v.mode === 'chat') { v.partner = null; }
    // Pick something to do: chat with someone idle nearby, or walk somewhere.
    const friend = this.villagers.find((o) => o !== v && o.mode === 'idle' && o.pos.distanceTo(v.pos) < 7);
    if (friend && v.rng.chance(0.5)) {
      v.mode = 'chat'; v.partner = friend; v.timer = v.rng.range(4, 9);
      friend.mode = 'chat'; friend.partner = v; friend.timer = v.timer;
      return;
    }
    v.mode = 'walk';
    v.target = v.rng.pick(this.waypoints);
  }

  private move(v: Villager, dt: number) {
    const up = v.pos.clone().normalize();
    let desired: Vector3 | null = null;
    let speed = 0;
    if (v.mode === 'walk' && v.target) {
      desired = tangent(v.target.clone().sub(v.pos), up).normalize();
      speed = (1.25 + Math.sin(v.phase) * 0.2) * v.speedMul;
    }
    // Keep out of buildings and personal space (other villagers only).
    if (desired) {
      for (const c of this.colliders) {
        const away = tangent(v.pos.clone().sub(c.pos), up);
        const d = away.length();
        const r = c.radius + 0.9;
        if (d < r + 2 && d > 1e-3) desired.addScaledVector(away.divideScalar(d), ((r + 2 - d) / 2) * 1.5);
      }
      tangent(desired, up).normalize();
    }
    v.speed += (speed - v.speed) * (1 - Math.exp(-4 * dt));
    if (desired) {
      const ang = v.heading.angleTo(desired);
      const t = ang > 3 * dt ? (3 * dt) / ang : 1;
      v.heading.lerp(desired, t);
    }
    tangent(v.heading, up).normalize();
    v.pos.addScaledVector(v.heading, v.speed * dt);
    for (const c of this.colliders) {
      const away = tangent(v.pos.clone().sub(c.pos), up);
      const d = away.length();
      if (d < c.radius + 0.4 && d > 1e-3) v.pos.addScaledVector(away.divideScalar(d), c.radius + 0.4 - d);
    }
    const d = v.pos.clone().normalize();
    v.pos.copy(d).multiplyScalar(this.body.radius + this.ground(d));
  }

  private pose(v: Villager, dt: number, player: Vector3 | null) {
    const rig = v.rig;
    const up = v.pos.clone().normalize();
    // Face: partner when chatting, player when greeting/talking, else heading.
    let faceDir = v.heading.clone();
    const look = v.mode === 'chat' && v.partner ? v.partner.pos : (v.mode === 'greet' || v.mode === 'talk') && player ? player : null;
    if (look) {
      const to = tangent(look.clone().sub(v.pos), up);
      if (to.lengthSq() > 1e-4) faceDir = to.normalize();
      v.heading.lerp(faceDir, 1 - Math.exp(-5 * dt)).normalize();
      faceDir = v.heading.clone();
    }
    const fwd = tangent(faceDir, up).normalize();
    const right = up.clone().cross(fwd);
    this.m.makeBasis(right, up, fwd);
    this.q.setFromRotationMatrix(this.m);

    const stride = 0.35;
    v.gait += (v.speed * dt) / (4 * stride);
    const bob = Math.abs(Math.sin(v.gait * Math.PI * 2)) * 0.04 * Math.min(1, v.speed);
    rig.root.position.copy(v.pos).sub(this.plan.center);
    rig.root.quaternion.copy(this.q);
    rig.body.position.y = rig.hipHeight + bob;
    const party = v.script?.kind === 'cheer' || (v.script?.kind === 'dance' && v.mode === 'idle');
    if (party) {
      const hop = Math.abs(Math.sin(this.time * (v.script!.kind === 'dance' ? 5.2 : 7) + v.phase)) * 0.35 * v.scale;
      rig.root.position.addScaledVector(up, hop);
      if (v.script!.kind === 'dance') rig.root.quaternion.multiply(new Quaternion().setFromAxisAngle(Y, Math.sin(this.time * 2.6 + v.phase) * 0.9));
    }

    // Head: a little nod while chatting/talking, follow look target.
    const talking = v.mode === 'chat' || v.mode === 'talk';
    rig.head.rotation.x = talking ? Math.sin(this.time * 3 + v.phase) * 0.08 : Math.sin(this.time * 0.6 + v.phase) * 0.04;
    rig.head.rotation.y = v.mode === 'idle' ? Math.sin(this.time * 0.4 + v.phase) * 0.5 : 0;

    // Arms: swing with walking, gesture while chatting, wave when greeting.
    const swing = Math.sin(v.gait * Math.PI * 2) * 0.45 * Math.min(1, v.speed);
    rig.arms.forEach((arm, i) => {
      const side = arm.userData.side as number;
      let x = swing * (side > 0 ? 1 : -1) * (i < 2 ? 1 : -0.6);
      let z = side * 0.12;
      if (talking && i === 1) { x = -0.6 + Math.sin(this.time * 2.2 + v.phase) * 0.35; }
      if (party) {
        z = side * (2.4 + Math.sin(this.time * 9 + v.phase + i) * 0.5);
        x = 0;
      } else if ((v.wave > 0 || v.mode === 'talk') && i === 1) {
        z = side * (2.5 + Math.sin(this.time * 10) * 0.35);
        x = 0;
      }
      arm.rotation.x += (x - arm.rotation.x) * Math.min(1, dt * 10);
      arm.rotation.z += (z - arm.rotation.z) * Math.min(1, dt * 10);
    });

    // Legs (IK, feet on the ground plane under the body).
    this.m.compose(v.pos, this.q, ONE);
    this.mInv.copy(this.m).invert();
    for (const leg of rig.legs) {
      const ph = (((v.gait + leg.phase) % 1) + 1) % 1;
      const A = Math.min(v.speed * 0.25, stride);
      let z: number, lift = 0;
      if (ph < 0.5) z = A * (1 - 4 * ph);
      else { z = -A + (ph - 0.5) * 4 * A; lift = Math.sin((ph - 0.5) * 2 * Math.PI) * 0.15 * Math.min(1, v.speed); }
      const foot = new Vector3(leg.hip.x * 1.05, lift, leg.hip.z + z);
      const hip = leg.hip.clone();
      hip.y = rig.hipHeight + bob;
      const saved = leg.hip;
      leg.hip = hip;
      solveLeg(leg, foot, rig.legThick);
      leg.hip = saved;
    }
  }

  nearestVillager(local: Vector3, maxDist: number): Villager | null {
    let best: Villager | null = null, bd = maxDist;
    for (const v of this.villagers) { const d = v.pos.distanceTo(local); if (d < bd) { bd = d; best = v; } }
    return best;
  }

  /** Starts (or continues) a conversation; returns the line to show. */
  talk(v: Villager, extra: { plant?: string; creature?: string }): DialogueLine {
    v.mode = 'talk';
    v.timer = 6;
    const p = this.body.info.params;
    const kind = v.talks === 0 ? 'greet' : v.talks === 1 ? 'event' : 'chat';
    const rng = new Rng(deriveSeed(p.seed, 'talk', v.name, v.talks));
    v.talks++;
    return dialogueLine(p, this.plan.species, v.name, this.plan.name, rng, kind, extra);
  }

  dispose() {
    this.root.removeFromParent();
    for (const d of this.disposables) d.dispose();
    this.material.dispose();
    this.villagerMat?.dispose();
    const geos = new Set<{ dispose(): void }>();
    for (const v of this.villagers) v.rig.root.traverse((o) => { const g = (o as Mesh).geometry; if (g) geos.add(g); });
    for (const g of geos) g.dispose();
  }
}
