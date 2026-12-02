import { CircleGeometry, Mesh, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { deriveSeed } from '../../core/rng';
import { GameEvent, Prop } from '../EventRuntime';
import type { Villager } from '../../village/Village';
import type { Creature } from '../../life/Fauna';

const Y = new Vector3(0, 1, 0);

/** Shared: lead villagers (E: "follow me") into a safe zone. */
abstract class Evacuation extends GameEvent {
  protected evacuees: { v: Villager; prop: Prop; safe: boolean }[] = [];
  protected safe = new Vector3();
  protected safeR = 6;

  protected setupEvacuees(vs: Villager[], objectiveIndex: number) {
    const rt = this.rt;
    for (const v of vs) {
      const e = { v, prop: rt.attach(v, `Lead ${v.name} to safety`), safe: false };
      e.prop.onUse = () => {
        v.script = { kind: 'follow' };
        e.prop.prompt = null;
        rt.say(v, 'Lead the way! I am right behind you!', 4);
      };
      this.evacuees.push(e);
      rt.markedVillagers.add(v);
    }
    this.evacIndex = objectiveIndex;
  }
  private evacIndex = 0;

  protected updateEvacuees() {
    const rt = this.rt;
    for (const e of this.evacuees) {
      if (e.safe) continue;
      if (e.v.pos.distanceTo(this.safe) < this.safeR) {
        e.safe = true;
        const jitter = rt.at(...(rt.offsetOf(this.safe).map((x) => x + rt.rng.range(-2.5, 2.5)) as [number, number]));
        e.v.script = { kind: 'stay', pos: jitter, face: rt.plan.center.clone() };
        rt.markedVillagers.delete(e.v);
        rt.removeProp(e.prop);
        rt.bump(this.evacIndex);
        rt.toast(`${e.v.name} is safe!`, 1500);
      }
    }
  }

  protected get savedCount() { return this.evacuees.filter((e) => e.safe).length; }

  /** Highest clear ground in a ring around the village. */
  protected highGround(rMin: number, rMax: number): Vector3 {
    const rt = this.rt;
    let best = rt.at(rMin, 0), be = -Infinity;
    for (let k = 0; k < 36; k++) {
      const a = (k / 36) * Math.PI * 2;
      for (let r = rMin; r <= rMax; r += 8) {
        const p = rt.at(Math.cos(a) * r, Math.sin(a) * r);
        if (rt.village.colliders.some((c) => c.pos.distanceTo(p) < c.radius + 4)) continue;
        const e = p.length();
        if (e > be) { be = e; best = p; }
      }
    }
    return best;
  }
}

/**
 * Flood Escape: the water rises in real time. Lead the villagers from the low
 * houses up to high ground before it peaks.
 */
export class Flood extends Evacuation {
  readonly id = 'flood' as const;
  readonly title = 'Flood Escape';
  private water!: Mesh;
  private h0 = 0;
  private h1 = 0;
  private readonly duration = 150;

  intro() {
    return 'The river has burst its banks and the water is still rising! Please, help us get everyone up to high ground!';
  }

  start() {
    const rt = this.rt;
    const plan = rt.plan;
    const R = rt.host.body.radius;
    this.safe = this.highGround(40, 85);
    rt.addZone(this.safe, this.safeR);
    // Water rises from just below the lowest village ground to ~3.5 m above it.
    let low = Infinity;
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      for (const r of [5, 15, 25, 35]) low = Math.min(low, rt.at(Math.cos(a) * r, Math.sin(a) * r).length() - R);
    }
    this.h0 = Math.max(0, low - 0.4);
    this.h1 = this.h0 + 3.8;
    const pal = rt.host.body.info.params.palette;
    const mat = new MeshStandardMaterial({ color: pal.shallowWater, transparent: true, opacity: 0.78, roughness: 0.15, metalness: 0.1, emissive: pal.deepWater, emissiveIntensity: 0.25 });
    this.water = new Mesh(new CircleGeometry(110, 64), mat);
    this.water.geometry.rotateX(-Math.PI / 2);
    this.water.renderOrder = 2;
    rt.root.add(this.water);
    // The four villagers living lowest are in trouble.
    const vs = [...rt.village.villagers].filter((v) => v !== rt.giver).sort((a, b) => a.pos.length() - b.pos.length()).slice(0, 4);
    this.setupEvacuees(vs, 0);
    rt.setStage('Lead everyone to high ground', [{ text: 'Villagers safe', have: 0, need: vs.length }]);
    rt.timer = { label: 'Flood peaks in', remaining: this.duration, total: this.duration };
    void plan;
  }

  update(_dt: number) {
    const rt = this.rt;
    const t = rt.timer ? 1 - rt.timer.remaining / rt.timer.total : 1;
    const h = this.h0 + (this.h1 - this.h0) * Math.min(1, t * 1.1);
    const up = rt.plan.up;
    const R = rt.host.body.radius;
    this.water.position.copy(up).multiplyScalar(R + h).sub(rt.plan.center);
    this.water.quaternion.setFromUnitVectors(Y, up);
    this.updateEvacuees();
    if (this.evacuees.length && this.savedCount === this.evacuees.length) {
      rt.say(rt.giver, 'Everyone is safe! The water can have the houses for a night. We have each other. Thank you!');
      this.drain();
      rt.finish(1);
    }
  }

  onTimeout() {
    this.drain();
    const score = this.savedCount / Math.max(1, this.evacuees.length);
    this.rt.say(this.rt.giver, score > 0 ? 'The water has peaked… we will help the rest climb out. Thank you for what you did.' : 'We all scrambled to the roofs in time. Thank you for trying.');
    this.rt.finish(0.25 + 0.75 * score);
  }

  private drain() {
    this.water?.removeFromParent();
    this.water?.geometry.dispose();
    (this.water?.material as MeshStandardMaterial | undefined)?.dispose();
  }

  dispose() { this.drain(); }
}

/**
 * Volcanic Eruption: a lava flow creeps toward the village. Dig diversion
 * trenches across its path and evacuate the villagers closest to it.
 */
export class Volcano extends Evacuation {
  readonly id = 'volcano' as const;
  readonly title = 'Volcanic Eruption';
  private path: Vector3[] = [];
  private front = 0;
  private trenches: { s: number; prop: Prop; dug: boolean }[] = [];
  private lava: Prop[] = [];
  private stopped = false;
  private readonly duration = 130;

  intro() {
    return 'The mountain woke up! Lava is creeping toward our homes. Dig trenches to turn it aside, and help the families nearest the flow get clear!';
  }

  start() {
    const rt = this.rt;
    // Vent on the highest ground ~90 m out; lava runs straight toward the village edge.
    let best = 0, be = -Infinity;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const e = rt.at(Math.cos(a) * 90, Math.sin(a) * 90).length();
      if (e > be) { be = e; best = a; }
    }
    const vent = rt.at(Math.cos(best) * 95, Math.sin(best) * 95);
    rt.addProp('vent', vent, { yaw: 0 });
    const n = 26;
    for (let i = 0; i <= n; i++) {
      const r = 92 - (i / n) * 68;
      const wob = Math.sin(i * 0.7) * 4;
      this.path.push(rt.at(Math.cos(best) * r - Math.sin(best) * wob, Math.sin(best) * r + Math.cos(best) * wob));
    }
    for (const s of [0.42, 0.58, 0.74]) {
      const pos = this.pointAt(s);
      const dir = this.pointAt(Math.min(1, s + 0.02)).sub(pos).normalize();
      const t = { s, dug: false, prop: null as unknown as Prop };
      t.prop = rt.addProp('digMark', pos, {
        prompt: 'Dig a diversion trench', hold: 2, marked: true, range: 3.5,
        onUse: () => {
          rt.removeProp(t.prop);
          t.prop = rt.addProp('trench', pos, { facing: dir });
          t.dug = true;
        },
      });
      this.trenches.push(t);
    }
    this.safe = rt.at(Math.cos(best + Math.PI) * 38, Math.sin(best + Math.PI) * 38);
    rt.addZone(this.safe, this.safeR);
    const edge = this.path[this.path.length - 1];
    const vs = [...rt.village.villagers].filter((v) => v !== rt.giver).sort((a, b) => a.pos.distanceTo(edge) - b.pos.distanceTo(edge)).slice(0, 3);
    this.setupEvacuees(vs, 1);
    rt.setStage('Stop the lava, save the families', [{ text: 'Lava diverted', have: 0, need: 1 }, { text: 'Villagers evacuated', have: 0, need: vs.length }]);
    rt.timer = { label: 'Lava reaches the village in', remaining: this.duration, total: this.duration };
  }

  private pointAt(s: number): Vector3 {
    const f = Math.min(this.path.length - 1.0001, s * (this.path.length - 1));
    const i = Math.floor(f);
    return this.path[i].clone().lerp(this.path[i + 1], f - i);
  }

  update(_dt: number) {
    const rt = this.rt;
    if (!this.stopped && rt.timer) {
      const target = 1 - rt.timer.remaining / rt.timer.total;
      for (const t of this.trenches) {
        if (this.front < t.s && target >= t.s) {
          if (t.dug) {
            this.stopped = true;
            this.front = t.s;
            rt.bump(0);
            rt.toast('The lava pools in your trench and slowly cools. Diverted!', 3500);
            break;
          }
          t.prop.enabled = false;
          t.prop.marked = false;
          t.prop.mesh.visible = false;
        }
      }
      if (!this.stopped) this.front = target;
      while (this.lava.length < Math.floor(this.front * 34)) {
        const s = this.lava.length / 34;
        this.lava.push(rt.addProp('lava', this.pointAt(s), { scale: 0.8 + rt.rng.next() * 0.5 }));
      }
    }
    this.updateEvacuees();
    if (this.stopped && this.savedCount === this.evacuees.length) {
      rt.say(rt.giver, 'The fire-river turned away! And everyone is safe. We owe you everything!');
      rt.finish(1);
    }
  }

  onTimeout() {
    const score = (this.stopped ? 0.5 : 0) + 0.5 * (this.savedCount / Math.max(1, this.evacuees.length));
    this.rt.say(this.rt.giver, 'The lava stopped at the edge of the village. We will rebuild what it touched. Thank you for helping.');
    this.rt.finish(0.2 + 0.8 * score);
  }
}

/**
 * Animal Migration: a herd must reach its crossing on the far side of the
 * valley. Animals shy away from you, so walk behind them to steer the herd.
 */
export class Migration extends GameEvent {
  readonly id = 'migration' as const;
  readonly title = 'Animal Migration';
  private herd: Creature[] = [];
  private arrived = new Set<Creature>();
  private zone = new Vector3();
  private zoneR = 10;
  private readonly duration = 200;

  intro() {
    return 'The great herd is trying to reach the crossing, but they are scattered and scared. Walk behind them and they will move away from you. Gently steer them into the meadow!';
  }

  start() {
    const rt = this.rt;
    const fauna = rt.host.fauna;
    const [lx, lz] = rt.offsetOf(rt.plan.landing);
    const a0 = Math.atan2(lz, lx) + Math.PI / 2;
    const startC = rt.spot(a0, 70, 4);
    this.zone = rt.spot(a0 + 1.2, 72, 4);
    rt.addZone(this.zone, this.zoneR);
    const sp = fauna.species.filter((s) => s.behavior !== 'flyer' && s.legs > 0).sort((a, b) => (b.behavior === 'herd' ? 1 : 0) - (a.behavior === 'herd' ? 1 : 0))[0]
      ?? fauna.species.find((s) => s.behavior !== 'flyer');
    if (!sp) { rt.finish(1); return; }
    const [sx, sz] = rt.offsetOf(startC);
    const p = rt.host.body.info.params;
    for (let i = 0; i < 6; i++) {
      const pos = rt.at(sx + rt.rng.range(-7, 7), sz + rt.rng.range(-7, 7));
      this.herd.push(fauna.spawnScripted(sp, pos, deriveSeed(p.seed, 'herd', i)));
    }
    rt.setStage(`Guide the ${sp.name} herd to the meadow`, [{ text: 'Animals in the meadow', have: 0, need: this.herd.length }]);
    rt.timer = { label: 'Daylight left', remaining: this.duration, total: this.duration };
  }

  update(dt: number) {
    const rt = this.rt;
    const pl = rt.playerLocal();
    const center = new Vector3();
    for (const c of this.herd) center.add(c.pos);
    center.divideScalar(Math.max(1, this.herd.length));
    rt.markers = [center.clone().addScaledVector(center.clone().normalize(), 4)];
    for (const c of this.herd) {
      const up = c.pos.clone().normalize();
      const flat = (v: Vector3) => v.addScaledVector(up, -v.dot(up));
      if (this.arrived.has(c) || c.pos.distanceTo(this.zone) < this.zoneR - 1.5) {
        if (!this.arrived.has(c)) { this.arrived.add(c); rt.bump(0); }
        const toZ = flat(this.zone.clone().sub(c.pos));
        if (toZ.length() > this.zoneR - 2) { c.heading.copy(toZ.normalize()); c.targetSpeed = c.sp.walkSpeed; }
        else c.targetSpeed = 0;
        continue;
      }
      const desired = new Vector3();
      if (pl) {
        const away = flat(c.pos.clone().sub(pl));
        const d = away.length();
        if (d < 14 && d > 1e-3) desired.addScaledVector(away.divideScalar(d), (14 - d) / 14 * 2);
      }
      if (desired.lengthSq() > 0.01) {
        desired.addScaledVector(flat(center.clone().sub(c.pos)).normalize(), 0.35);
        for (const o of this.herd) {
          if (o === c) continue;
          const aw = flat(c.pos.clone().sub(o.pos));
          const d = aw.length();
          if (d < c.sp.size * 2 && d > 1e-3) desired.addScaledVector(aw.divideScalar(d), 0.6);
        }
        flat(desired).normalize();
        c.heading.lerp(desired, Math.min(1, dt * 3)).normalize();
        c.targetSpeed = c.sp.walkSpeed * 2.4;
      } else {
        c.targetSpeed = 0;
        c.mode = 'graze';
      }
    }
    if (this.arrived.size === this.herd.length && this.herd.length) {
      rt.say(rt.giver, 'They made it! Listen to them sing. The crossing will be full of new calves by spring.');
      rt.finish(1);
    }
  }

  onTimeout() {
    this.rt.say(this.rt.giver, 'The sun is setting. The rest will find their way tomorrow. Thank you, herder!');
    this.rt.finish(0.3 + 0.7 * (this.arrived.size / Math.max(1, this.herd.length)));
  }

  dispose() {
    for (const c of this.herd) this.rt.host.fauna.removeCreature(c);
  }
}

export const _q = new Quaternion();
