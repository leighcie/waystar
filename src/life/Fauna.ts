import { Group, Matrix4, Quaternion, Vector3 } from 'three';
import { deriveSeed, Rng } from '../core/rng';
import { BIOMES, type Biome } from '../climate/biomes';
import type { PlanetBody } from '../space/PlanetBody';
import { buildCreatureRig, CreatureRig, CreatureSpecies, generateFauna, solveLeg } from './creatures';
import { tileCenterDir, tileOfDir, tilesPerFace } from './scatter';

type Mode = 'wander' | 'graze' | 'flee' | 'approach' | 'watch' | 'fly';

interface Flock {
  center: Vector3;
  dir: Vector3;
  altitude: number;
  home: Vector3;
}

export interface Creature {
  sp: CreatureSpecies;
  rig: CreatureRig;
  pos: Vector3;
  vel: Vector3;
  heading: Vector3;
  speed: number;
  targetSpeed: number;
  mode: Mode;
  timer: number;
  cooldown: number;
  gait: number;
  home: Vector3;
  group: Creature[];
  flock: Flock | null;
  tile: string;
  phase: number;
  rng: Rng;
  /** Event-controlled: skips the built-in behaviors (heading/targetSpeed set externally). */
  scripted?: boolean;
}

const TILE = 120;
const SPAWN_RADIUS = 260;
const DESPAWN_RADIUS = 380;
const MAX_GROUND = 32;
const MAX_FLYERS = 30;

const tangent = (v: Vector3, up: Vector3) => v.addScaledVector(up, -v.dot(up));
/** Distance along the surface (ignores altitude: tile homes sit at sea level, the camera may be on a mountain). */
const surfaceDist = (a: Vector3, b: Vector3, R: number) => a.angleTo(b) * R;

/**
 * Wildlife around the player. Creatures live in the planet's rotating frame,
 * spawn deterministically per tile, and run small behavior state machines:
 * grazing, herding, fleeing, curious approach, and flocking flight.
 */
export class Fauna {
  readonly root = new Group();
  readonly species: CreatureSpecies[];
  readonly creatures: Creature[] = [];
  enabled = true;

  private tiles = new Set<string>();
  private lastScan = new Vector3(Infinity, 0, 0);
  private anchor = new Vector3();
  private player = new Vector3();
  private time = 0;
  private tmp = new Vector3();
  private tmp2 = new Vector3();
  private m = new Matrix4();
  private mInv = new Matrix4();
  private q = new Quaternion();
  private templates = new Map<number, CreatureRig>();

  /** One built rig per species; creatures are clones that share geometry and material. */
  private rigFor(sp: CreatureSpecies): CreatureRig {
    let t = this.templates.get(sp.id);
    if (!t) { t = buildCreatureRig(sp); this.templates.set(sp.id, t); }
    const root = t.root.clone(true);
    const map = <T>(o: T) => root.children[t!.root.children.indexOf(o as never)] as T;
    return {
      root,
      body: map(t.body),
      legs: t.legs.map((l) => ({ ...l, hip: l.hip.clone(), bend: l.bend.clone(), upper: map(l.upper), lower: map(l.lower) })),
      wings: t.wings.map((w) => map(w)),
      material: t.material,
      rideHeight: t.rideHeight,
    };
  }

  /** Planet-local [center, radius] areas where wildlife doesn't spawn (villages). */
  noSpawn: [Vector3, number][] = [];

  constructor(private body: PlanetBody) {
    const biomes = body.climate.stats.biomes.map(([b]) => b);
    this.species = generateFauna(body.info.params, biomes);
  }

  private ground(d: Vector3): number {
    return this.body.elevationAt(d);
  }

  private biomeAt(d: Vector3): Biome | 'Ocean' {
    return BIOMES[this.body.climate.biome[this.body.climateIndex(d)]] as Biome | 'Ocean';
  }

  private scan(camLocal: Vector3) {
    const R = this.body.radius;
    const n = tilesPerFace(R, TILE);
    const dir = camLocal.clone().normalize();
    const up = Math.abs(dir.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
    const t1 = up.cross(dir).normalize();
    const t2 = dir.clone().cross(t1);
    for (let dx = -SPAWN_RADIUS; dx <= SPAWN_RADIUS; dx += TILE / 2) {
      for (let dy = -SPAWN_RADIUS; dy <= SPAWN_RADIUS; dy += TILE / 2) {
        if (dx * dx + dy * dy > SPAWN_RADIUS * SPAWN_RADIUS) continue;
        const d = this.tmp.copy(dir).multiplyScalar(R).addScaledVector(t1, dx).addScaledVector(t2, dy).normalize();
        const { face, i, j } = tileOfDir([d.x, d.y, d.z], n);
        const key = `${face}:${i}:${j}`;
        if (this.tiles.has(key)) continue;
        this.tiles.add(key);
        const c = tileCenterDir(face, i, j, n);
        this.spawnTile(key, new Vector3(c[0], c[1], c[2]));
      }
    }
    // Despawn creatures whose tile is far away.
    for (let k = this.creatures.length - 1; k >= 0; k--) {
      const cr = this.creatures[k];
      if (!cr.scripted && surfaceDist(cr.home, camLocal, R) > DESPAWN_RADIUS) {
        cr.rig.root.removeFromParent();
        this.creatures.splice(k, 1);
      }
    }
    for (const key of [...this.tiles]) {
      if (!this.creatures.some((c) => c.tile === key)) {
        const [f, i, j] = key.split(':').map(Number);
        const c = tileCenterDir(f, i, j, n);
        if (surfaceDist(new Vector3(c[0], c[1], c[2]), camLocal, R) > DESPAWN_RADIUS) this.tiles.delete(key);
      }
    }
  }

  private spawnTile(key: string, dir: Vector3) {
    const R = this.body.radius;
    const rng = new Rng(deriveSeed(this.body.info.params.seed, 'fauna-tile', key));
    const ground = this.creatures.filter((c) => !c.flock).length;
    const flyers = this.creatures.length - ground;
    const biome = this.biomeAt(dir);
    if (biome === 'Ocean') return;
    if (this.noSpawn.some(([c, r]) => surfaceDist(c, dir, R) < r)) return;

    const roll = rng.next();
    const walkers = this.species.filter((s) => s.behavior !== 'flyer' && s.habitat.includes(biome));
    const flyerSp = this.species.find((s) => s.behavior === 'flyer');
    let sp: CreatureSpecies | undefined;
    if (roll < 0.14 && flyerSp && flyers < MAX_FLYERS) sp = flyerSp;
    else if (roll < 0.55 && walkers.length && ground < MAX_GROUND) sp = rng.pick(walkers);
    if (!sp) return;

    const room = sp.behavior === 'flyer' ? MAX_FLYERS - flyers : MAX_GROUND - ground;
    const count = Math.min(room, rng.int(sp.group[0], sp.group[1]));
    if (count <= 0) return;
    const home = dir.clone().multiplyScalar(R);
    const t1 = new Vector3(0, 1, 0).cross(dir).normalize();
    const t2 = dir.clone().cross(t1);
    const group: Creature[] = [];
    const flock: Flock | null = sp.behavior === 'flyer'
      ? { center: home.clone(), dir: t1.clone(), altitude: rng.range(18, 45), home: home.clone() }
      : null;
    for (let k = 0; k < count; k++) {
      let placed: Vector3 | null = null;
      for (let tries = 0; tries < 6 && !placed; tries++) {
        const d = dir.clone().multiplyScalar(R).addScaledVector(t1, rng.range(-30, 30)).addScaledVector(t2, rng.range(-30, 30)).normalize();
        const e = this.ground(d);
        if (e > 0.6) placed = d.multiplyScalar(R + e);
      }
      if (!placed) continue;
      const rig = this.rigFor(sp);
      const up = placed.clone().normalize();
      const heading = tangent(t1.clone().applyAxisAngle(up, rng.range(0, Math.PI * 2)), up).normalize();
      const cr: Creature = {
        sp, rig, pos: placed, vel: new Vector3(), heading, speed: 0, targetSpeed: 0,
        mode: flock ? 'fly' : 'wander', timer: rng.range(1, 6), cooldown: 0, gait: rng.next(),
        home: home.clone(), group, flock, tile: key, phase: rng.range(0, 10), rng,
      };
      if (flock) {
        cr.pos.addScaledVector(up, flock.altitude + rng.range(-5, 5));
        cr.vel.copy(heading).multiplyScalar(8);
      }
      group.push(cr);
      this.creatures.push(cr);
      this.root.add(rig.root);
    }
  }

  update(dt: number, time: number, camLocal: Vector3, playerLocal: Vector3, planetRel: Vector3, sunDir: Vector3) {
    this.root.visible = this.enabled;
    if (!this.enabled) return;
    this.time = time;
    this.player.copy(playerLocal);
    if (camLocal.distanceTo(this.lastScan) > 20) {
      this.lastScan.copy(camLocal);
      this.scan(camLocal);
    }
    if (camLocal.distanceTo(this.anchor) > 300) this.anchor.copy(camLocal);

    const sunLocal = this.tmp2.copy(sunDir).applyQuaternion(this.body.inverseRotation);
    const night = 1 - Math.min(1, Math.max(0, (camLocal.clone().normalize().dot(sunLocal) + 0.12) / 0.34));
    const flocks = new Set<Flock>();
    for (const c of this.creatures) {
      c.rig.material.userData.night.value = night;
      if (c.flock) { flocks.add(c.flock); continue; }
      if (!c.scripted) this.think(c, dt);
      this.move(c, dt);
      this.pose(c, dt);
    }
    for (const f of flocks) this.moveFlock(f, dt);
    for (const c of this.creatures) if (c.flock) this.fly(c, dt);

    this.root.position.copy(this.tmp.copy(this.anchor).applyQuaternion(this.body.rotation).add(planetRel));
    this.root.quaternion.copy(this.body.rotation);
  }

  // ---------------------------------------------------------------- ground creatures

  private think(c: Creature, dt: number) {
    const sp = c.sp;
    const up = this.tmp.copy(c.pos).normalize();
    const toP = this.tmp2.copy(this.player).sub(c.pos);
    tangent(toP, up);
    const distP = toP.length();
    c.timer -= dt;
    c.cooldown = Math.max(0, c.cooldown - dt);

    const fleeDist = sp.behavior === 'skittish' ? 40 : sp.behavior === 'herd' ? 22 : sp.behavior === 'grazer' ? 14 : 6;
    if (distP < fleeDist && c.mode !== 'flee' && sp.behavior !== 'curious') {
      c.mode = 'flee';
      c.timer = c.rng.range(3, 6);
      for (const g of c.group) if (g !== c && g.mode !== 'flee') { g.mode = 'flee'; g.timer = c.timer; }
    }
    if (sp.behavior === 'curious' && c.mode === 'wander' && distP < 80 && c.cooldown === 0) {
      c.mode = 'approach';
      c.timer = 20;
    }

    let desired = c.heading.clone();
    switch (c.mode) {
      case 'flee':
        desired = toP.lengthSq() > 1e-6 ? toP.clone().negate().normalize() : c.heading.clone();
        c.targetSpeed = sp.runSpeed;
        if (c.timer <= 0) { c.mode = 'wander'; c.timer = c.rng.range(4, 10); }
        break;
      case 'approach':
        desired = toP.clone().normalize();
        c.targetSpeed = sp.walkSpeed * 1.4;
        if (distP < 10 + sp.size * 2) { c.mode = 'watch'; c.timer = c.rng.range(6, 11); }
        if (c.timer <= 0) { c.mode = 'wander'; c.cooldown = 25; }
        break;
      case 'watch':
        desired = toP.clone().normalize();
        c.targetSpeed = 0;
        if (c.timer <= 0) { c.mode = 'wander'; c.cooldown = 25; c.timer = 8; }
        break;
      case 'graze':
        c.targetSpeed = 0;
        if (c.timer <= 0) { c.mode = 'wander'; c.timer = c.rng.range(5, 14); }
        break;
      default: {
        // Wander: slow random turning, occasional grazing pauses.
        const turn = Math.sin(this.time * 0.37 + c.phase) * 0.6 + Math.sin(this.time * 0.11 + c.phase * 2) * 0.4;
        desired = c.heading.clone().applyAxisAngle(up, turn * dt * 1.2);
        c.targetSpeed = sp.walkSpeed;
        if (c.timer <= 0) { c.mode = 'graze'; c.timer = c.rng.range(2, 7); }
      }
    }

    // Herding: cohesion + alignment with the rest of the group.
    if (c.group.length > 1 && c.mode !== 'watch') {
      const center = new Vector3(), avg = new Vector3();
      for (const g of c.group) { center.add(g.pos); avg.add(g.heading); }
      center.divideScalar(c.group.length);
      const toC = tangent(center.sub(c.pos), up);
      const cohesion = Math.min(1, Math.max(0, (toC.length() - sp.size * 4) / 20));
      desired.addScaledVector(toC.normalize(), cohesion * 0.8).addScaledVector(tangent(avg, up).normalize(), 0.3);
      for (const g of c.group) {
        if (g === c) continue;
        const away = tangent(c.pos.clone().sub(g.pos), up);
        const d = away.length();
        if (d < sp.size * 2.2 && d > 1e-4) desired.addScaledVector(away.divideScalar(d), (sp.size * 2.2 - d) / sp.size);
      }
    }
    // Leash to home.
    const toHome = tangent(c.home.clone().sub(c.pos), up);
    if (surfaceDist(c.home, c.pos, this.body.radius) > 110 && c.mode !== 'flee') desired.addScaledVector(toHome.normalize(), 0.8);

    // Avoid water and cliffs ahead.
    const probeDist = sp.size * 2.5 + 2;
    const probe = c.pos.clone().addScaledVector(c.heading, probeDist).normalize();
    const eAhead = this.ground(probe);
    const eHere = c.pos.length() - this.body.radius;
    if (eAhead < 0.5 || Math.abs(eAhead - eHere) > probeDist * 0.9) {
      desired = c.heading.clone().applyAxisAngle(up, (Math.sin(c.phase) > 0 ? 1 : -1) * Math.PI * 0.6);
      if (eAhead < 0.5 && c.mode === 'flee') c.targetSpeed = sp.walkSpeed;
    }

    tangent(desired, up);
    if (desired.lengthSq() > 1e-8) {
      desired.normalize();
      const angle = c.heading.angleTo(desired);
      const maxTurn = 2.4 * dt;
      const t = angle > maxTurn ? maxTurn / angle : 1;
      c.heading.lerp(desired, t);
      tangent(c.heading, up).normalize();
    }
  }

  private move(c: Creature, dt: number) {
    c.speed += (c.targetSpeed - c.speed) * (1 - Math.exp(-3 * dt));
    c.pos.addScaledVector(c.heading, c.speed * dt);
    const dir = this.tmp.copy(c.pos).normalize();
    const e = this.ground(dir);
    if (e < 0.3) {
      // Never walk into the sea: step back and turn around.
      c.pos.addScaledVector(c.heading, -c.speed * dt * 2);
      c.heading.negate();
      c.speed *= 0.3;
      return;
    }
    c.pos.copy(dir).multiplyScalar(this.body.radius + e);
    tangent(c.heading, dir).normalize();
  }

  /** Body placement, gait, IK legs, hopping. */
  private pose(c: Creature, dt: number) {
    const sp = c.sp, rig = c.rig;
    const up = c.pos.clone().normalize();
    // Ground plane from two extra samples (for foot placement and body tilt).
    const t1 = c.heading.clone();
    const t2 = up.clone().cross(t1);
    const s = Math.max(0.6, sp.size * 0.6);
    const R = this.body.radius;
    const e0 = c.pos.length() - R;
    const ef = this.ground(c.pos.clone().addScaledVector(t1, s).normalize());
    const es = this.ground(c.pos.clone().addScaledVector(t2, s).normalize());
    const normal = up.clone().multiplyScalar(s).addScaledVector(t1, -(ef - e0)).addScaledVector(t2, -(es - e0)).normalize();
    const bodyUp = up.clone().lerp(normal, 0.6).normalize();

    let lift = 0;
    let pitch = 0;
    if (sp.legs > 0) {
      const A = Math.min(c.speed * 0.3, sp.legLen * 0.55);
      if (A > 0.01) c.gait += (dt * c.speed) / (4 * A);
      lift = Math.sin(c.gait * Math.PI * 4) * 0.03 * sp.legLen * Math.min(1, c.speed);
    } else {
      // Hoppers bounce along.
      c.gait += (dt * c.speed) / Math.max(0.5, sp.size * 1.2);
      lift = Math.abs(Math.sin(c.gait * Math.PI)) * sp.size * 0.45 * Math.min(1, c.speed);
    }
    if (c.mode === 'graze') pitch = 0.25 + Math.sin(this.time * 2 + c.phase) * 0.05;

    const fwd = tangent(c.heading.clone(), bodyUp).normalize();
    const right = bodyUp.clone().cross(fwd);
    this.m.makeBasis(right, bodyUp, fwd);
    this.q.setFromRotationMatrix(this.m);
    if (pitch) this.q.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), pitch));
    const center = c.pos.clone().addScaledVector(bodyUp, rig.rideHeight + lift);
    rig.root.position.copy(center).sub(this.anchor);
    rig.root.quaternion.copy(this.q);

    if (!rig.legs.length) return;
    this.m.compose(center, this.q, ONE);
    this.mInv.copy(this.m).invert();
    const A = Math.min(c.speed * 0.3, sp.legLen * 0.55);
    for (const leg of rig.legs) {
      const ph = (((c.gait + leg.phase) % 1) + 1) % 1;
      let z: number, footLift = 0;
      if (ph < 0.5) z = A * (1 - 4 * ph);
      else { z = -A + (ph - 0.5) * 4 * A; footLift = Math.sin((ph - 0.5) * 2 * Math.PI) * sp.legLen * 0.22; }
      const footLocal = new Vector3(leg.hip.x * 1.15, -rig.rideHeight, leg.hip.z + z);
      // Put the foot on the local ground plane (planet frame), then back to body space.
      const fw = footLocal.applyMatrix4(this.m);
      const off = fw.clone().sub(c.pos).dot(normal);
      fw.addScaledVector(normal, -off + footLift);
      solveLeg(leg, fw.applyMatrix4(this.mInv), sp.legThick);
    }
  }

  // ---------------------------------------------------------------- flyers

  private moveFlock(f: Flock, dt: number) {
    const up = f.center.clone().normalize();
    f.dir.applyAxisAngle(up, Math.sin(this.time * 0.2 + f.home.x) * 0.4 * dt);
    const toHome = tangent(f.home.clone().sub(f.center), up);
    if (toHome.length() > 150) f.dir.lerp(toHome.normalize(), 0.5 * dt);
    tangent(f.dir, up).normalize();
    f.center.addScaledVector(f.dir, 6 * dt);
    const d = f.center.clone().normalize();
    f.center.copy(d).multiplyScalar(this.body.radius + Math.max(0, this.ground(d)));
  }

  private fly(c: Creature, dt: number) {
    const f = c.flock!;
    const up = c.pos.clone().normalize();
    const R = this.body.radius;
    const groundE = Math.max(0, this.ground(up));
    const alt = c.pos.length() - R - groundE;
    const target = f.center.clone().addScaledVector(up, f.altitude + Math.sin(this.time * 0.5 + c.phase) * 6)
      .addScaledVector(new Vector3(Math.sin(c.phase * 3), 0, Math.cos(c.phase * 3)).applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), up)), 10);
    const acc = target.sub(c.pos).multiplyScalar(0.25);
    acc.addScaledVector(f.dir, 3);
    for (const g of c.group) {
      if (g === c) continue;
      const away = c.pos.clone().sub(g.pos);
      const d = away.length();
      if (d < 3 && d > 1e-4) acc.addScaledVector(away.divideScalar(d), (3 - d) * 6);
    }
    const toP = c.pos.clone().sub(this.player);
    if (toP.length() < 30) acc.addScaledVector(toP.normalize(), 25);
    if (alt < 8) acc.addScaledVector(up, (8 - alt) * 4);
    c.vel.addScaledVector(acc, dt);
    const speed = c.vel.length();
    if (speed > 14) c.vel.multiplyScalar(14 / speed);
    if (speed < 5) c.vel.multiplyScalar(5 / Math.max(speed, 1e-3));
    c.pos.addScaledVector(c.vel, dt);

    const fwd = tangent(c.vel.clone(), up).normalize();
    const right = up.clone().cross(fwd);
    const climb = c.vel.dot(up) / Math.max(1e-3, c.vel.length());
    this.m.makeBasis(right, up, fwd);
    this.q.setFromRotationMatrix(this.m).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -climb * 0.8));
    c.rig.root.position.copy(c.pos).sub(this.anchor);
    c.rig.root.quaternion.copy(this.q);
    // Flap in bursts, glide in between; flap harder when climbing.
    const burst = Math.sin(this.time * 0.6 + c.phase) > -0.2 || climb > 0.2;
    const flap = burst ? Math.sin(this.time * (9 + c.phase % 3) + c.phase) * 0.75 : 0.12;
    for (const w of c.rig.wings) w.rotation.z = flap * w.userData.side;
  }

  /** Spawns an event-controlled creature at a planet-local position. */
  spawnScripted(sp: CreatureSpecies, local: Vector3, seed: bigint): Creature {
    const rng = new Rng(seed);
    const d = local.clone().normalize();
    const pos = d.clone().multiplyScalar(this.body.radius + Math.max(0.6, this.ground(d)));
    const t1 = new Vector3(0, 1, 0).cross(d).normalize();
    const cr: Creature = {
      sp, rig: this.rigFor(sp), pos, vel: new Vector3(), heading: tangent(t1.applyAxisAngle(d, rng.range(0, 6.28)), d).normalize(),
      speed: 0, targetSpeed: 0, mode: 'graze', timer: 0, cooldown: 0, gait: rng.next(), home: pos.clone(), group: [],
      flock: null, tile: 'event', phase: rng.range(0, 10), rng, scripted: true,
    };
    cr.group.push(cr);
    this.creatures.push(cr);
    this.root.add(cr.rig.root);
    return cr;
  }

  removeCreature(c: Creature) {
    const i = this.creatures.indexOf(c);
    if (i >= 0) this.creatures.splice(i, 1);
    c.rig.root.removeFromParent();
  }

  /** Nearest creature to a planet-local point within maxDist. */
  nearest(local: Vector3, maxDist: number): Creature | null {
    let best: Creature | null = null, bd = maxDist;
    for (const c of this.creatures) { const d = c.pos.distanceTo(local); if (d < bd) { bd = d; best = c; } }
    return best;
  }

  dispose() {
    this.root.removeFromParent();
    for (const t of this.templates.values()) {
      t.root.traverse((o) => (o as { geometry?: { dispose(): void } }).geometry?.dispose());
      t.material.dispose();
    }
  }
}

const ONE = new Vector3(1, 1, 1);
