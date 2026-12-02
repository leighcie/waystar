import { Color, Group, Mesh, MeshStandardMaterial, Quaternion, SRGBColorSpace, Vector3 } from 'three';
import { deriveSeed, Rng } from '../core/rng';
import { hsl } from '../core/color';
import type { PlanetBody } from '../space/PlanetBody';
import type { PlanetFlight } from '../space/PlanetFlight';
import type { Fauna } from '../life/Fauna';
import type { Player } from '../player/Player';
import type { Village, Villager } from '../village/Village';
import { glowMaterial } from '../life/glowMaterial';
import { propGeometry, PropKind, PropPalette } from './props';
import type { EventId } from './EventCatalog';
import { speak } from '../ui/voice';
import type { UI } from '../ui/UI';

const Y = new Vector3(0, 1, 0);

export interface Objective {
  text: string;
  have: number;
  need: number;
  /** Render as a meter bar instead of "have/need". */
  bar?: boolean;
}

export interface Prop {
  kind: PropKind;
  pos: Vector3;
  mesh: Mesh;
  /** Interaction text ("Clear withered crop"); null = not interactive. */
  prompt: string | null;
  /** Seconds E must be held (0 = press). */
  hold: number;
  range: number;
  marked: boolean;
  enabled: boolean;
  spin: boolean;
  onUse?: () => void;
  data: Record<string, unknown>;
}

export interface Reward {
  title: string;
  score: number;
  fuel: number;
  parts: number;
  food: number;
  keepsake: string;
}

export interface EventHost {
  body: PlanetBody;
  village: Village;
  fauna: Fauna;
  flight: PlanetFlight;
  ui: UI;
  player(): Player | null;
  onFinish(r: Reward): void;
}

/** Base class for every event: a small state machine over runtime helpers. */
export abstract class GameEvent {
  abstract readonly id: EventId;
  abstract readonly title: string;
  constructor(protected rt: EventRuntime) {}
  /** What the quest-giver says when asking for help. */
  abstract intro(): string;
  abstract start(): void;
  update(_dt: number): void {}
  /** Returns true if the key was consumed (rhythm games etc.). */
  onKey(_code: string): boolean { return false; }
  /** Timer ran out: soft failure with a partial score. */
  onTimeout(): void { this.rt.finish(0.4); }
  dispose(): void {}
}

export type EventFactory = (rt: EventRuntime) => GameEvent;

/**
 * Hosts one planetary event at the village: props, objectives, timers,
 * interaction (press or hold E), markers, rewards and the villagers' gratitude.
 */
export class EventRuntime {
  readonly root = new Group();
  readonly props: Prop[] = [];
  readonly palette: PropPalette;
  readonly rng: Rng;
  readonly giver: Villager;
  state: 'available' | 'active' | 'done' = 'available';
  event: GameEvent | null = null;
  stageTitle = '';
  objectives: Objective[] = [];
  timer: { label: string; remaining: number; total: number } | null = null;
  /** Extra marker targets (planet-local) beyond marked props. */
  markers: Vector3[] = [];
  /** Villagers to highlight with a marker (followers, children...). */
  markedVillagers = new Set<Villager>();
  lockMovement = false;
  lastScore = 0;
  carry = new Map<string, number>();
  private material: MeshStandardMaterial;
  private holdProp: Prop | null = null;
  private holdT = 0;
  private geoCache = new Map<string, import('three').BufferGeometry>();
  private cheerT = 0;
  private time = 0;

  constructor(readonly host: EventHost, private factories: Record<string, EventFactory>, readonly eventId: EventId) {
    const v = host.village;
    v.root.add(this.root);
    this.material = glowMaterial({ doubleSide: true });
    const p = host.body.info.params;
    const pal = p.palette;
    const sp = v.plan.species;
    const hslOf = (c: Color) => c.getHSL({ h: 0, s: 0, l: 0 }, SRGBColorSpace);
    this.palette = {
      wall: hsl(hslOf(pal.dryland).h, 0.35, 0.72), roof: hsl(hslOf(pal.dryland).h + 0.03, 0.45, 0.48),
      wood: hsl(0.07, 0.35, 0.3), trim: sp.trim.clone(), light: new Color(1, 0.72, 0.35),
      stone: hsl(hslOf(pal.rock).h, 0.08, 0.55),
      leaf: pal.foliage.clone(), accent: sp.cloth.clone().offsetHSL(0, 0.1, 0.1), water: pal.shallowWater.clone(),
      soil: hsl(0.07, 0.4, 0.28),
    };
    this.rng = new Rng(deriveSeed(p.seed, 'event', eventId));
    // The quest-giver: the villager who lives closest to the plaza.
    this.giver = [...v.villagers].sort((a, b) => a.pos.distanceTo(v.plan.center) - b.pos.distanceTo(v.plan.center))[0];
  }

  get village() { return this.host.village; }
  get plan() { return this.host.village.plan; }
  get title() { return this.event?.title ?? this.factories[this.eventId](this).title; }

  playerLocal(): Vector3 | null {
    return this.host.player()?.localPos ?? null;
  }

  // ---------------------------------------------------------------- lifecycle

  /** Talking to the giver: start (or retry) the event. Returns the giver's line. */
  begin(id: EventId = this.eventId): string {
    this.clear();
    this.event = this.factories[id](this);
    this.state = 'active';
    const line = this.event.intro();
    this.event.start();
    this.host.ui.toast(`Event: ${this.event.title}`, 3000);
    return line;
  }

  /** Ends the event with a score in [0, 1]; villagers celebrate, gifts are given. */
  finish(score: number) {
    if (this.state !== 'active' || !this.event) return;
    score = Math.max(0, Math.min(1, score));
    this.lastScore = score;
    const title = this.event.title;
    const reward: Reward = {
      title, score,
      fuel: 1 + Math.round(2 * score),
      parts: Math.round(3 * score),
      food: 2 + Math.round(4 * score),
      keepsake: this.keepsakeName(),
    };
    this.state = 'done';
    this.timer = null;
    this.lockMovement = false;
    this.markers = [];
    this.markedVillagers.clear();
    for (const v of this.village.villagers) v.script = { kind: 'cheer' };
    this.cheerT = 8;
    this.objectives = [];
    this.stageTitle = '';
    this.host.onFinish(reward);
  }

  private keepsakeName(): string {
    const v = this.village.plan.name;
    const names: Record<string, string> = {
      crop_failure: `${v} harvest charm`, babysitting: 'a crayon drawing of you and the kids',
      shelter_rebuild: `${v} carved roof-beam token`, flood: `${v} river-stone amulet`,
      volcano: 'a cooled lava bead on a cord', bazaar: `${v} trader's woven scarf`,
      race: `${v} racing pennant`, migration: 'a soft shed tuft from the herd', festival: `${v} festival lantern`,
    };
    return names[this.event?.id ?? this.eventId] ?? `${v} keepsake`;
  }

  /** Removes everything this event created; scripted villagers return to normal. */
  clear() {
    this.event?.dispose();
    for (const p of [...this.props]) this.removeProp(p);
    this.objectives = [];
    this.stageTitle = '';
    this.timer = null;
    this.markers = [];
    this.markedVillagers.clear();
    this.lockMovement = false;
    this.carry.clear();
    for (const v of this.village.villagers) v.script = null;
    this.event = null;
  }

  // ---------------------------------------------------------------- helpers for events

  setStage(title: string, objectives: Objective[]) {
    this.stageTitle = title;
    this.objectives = objectives;
  }

  bump(i: number, n = 1): boolean {
    const o = this.objectives[i];
    if (!o) return false;
    o.have = Math.min(o.need, o.have + n);
    return this.objectives.every((x) => x.have >= x.need);
  }

  say(v: Villager, text: string, alienWords = 6) {
    const p = this.host.body.info.params;
    const alien = Array.from({ length: alienWords }, () => p.phonemes.word(this.rng, 1, 2).toLowerCase()).join(' ');
    const a = alien.charAt(0).toUpperCase() + alien.slice(1) + (text.endsWith('?') ? '?' : '!');
    const sp = this.village.plan.species;
    this.host.ui.showDialogue(v.name, `${sp.name} · ${sp.personality}`, a, text);
    speak(a, sp.voicePitch * (v.scale < 1 ? 1.5 : 1), sp.voiceRate);
  }

  toast(text: string, ms = 2500) {
    this.host.ui.toast(text, ms);
  }

  at(x: number, z: number): Vector3 {
    return this.village.at(x, z);
  }

  /** Tangent offsets (x, z) of a planet-local point relative to the plaza. */
  offsetOf(local: Vector3): [number, number] {
    const d = local.clone().sub(this.plan.center);
    return [d.dot(this.plan.t1), d.dot(this.plan.t2)];
  }

  /** A clear spot at ~radius r near angle a (radians), on land, away from buildings. */
  spot(a: number, r: number, clearance = 3, allowWater = false): Vector3 {
    const body = this.host.body;
    for (let k = 0; k < 24; k++) {
      const aa = a + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.12;
      const rr = r + (k % 3) * 2;
      const p = this.at(Math.cos(aa) * rr, Math.sin(aa) * rr);
      const e = body.elevationAt(p.clone().normalize());
      if (!allowWater && e < 0.4) continue;
      if (this.village.colliders.some((c) => c.pos.distanceTo(p) < c.radius + clearance)) continue;
      if (this.props.some((q) => q.kind !== 'zone' && q.pos.distanceTo(p) < 1.6)) continue;
      return p;
    }
    return this.at(Math.cos(a) * r, Math.sin(a) * r);
  }

  private geometry(kind: PropKind, variant: number) {
    const key = `${kind}:${variant}`;
    let g = this.geoCache.get(key);
    if (!g) { g = propGeometry(kind, this.palette, variant); this.geoCache.set(key, g); }
    return g;
  }

  addProp(kind: PropKind, pos: Vector3, opts: Partial<Omit<Prop, 'kind' | 'pos' | 'mesh'>> & { yaw?: number; scale?: number; variant?: number; facing?: Vector3 } = {}): Prop {
    const mesh = new Mesh(this.geometry(kind, opts.variant ?? 0), this.material);
    const prop: Prop = {
      kind, pos: pos.clone(), mesh,
      prompt: opts.prompt ?? null, hold: opts.hold ?? 0, range: opts.range ?? 2.6,
      marked: opts.marked ?? false, enabled: opts.enabled ?? true, spin: opts.spin ?? false,
      onUse: opts.onUse, data: opts.data ?? {},
    };
    this.orient(mesh, pos, opts.yaw ?? this.rng.range(0, Math.PI * 2), opts.facing);
    if (opts.scale) mesh.scale.setScalar(opts.scale);
    this.root.add(mesh);
    this.props.push(prop);
    return prop;
  }

  /** Swap a prop's look (e.g. soil → tilled → sprout). */
  setKind(p: Prop, kind: PropKind, variant = 0) {
    p.kind = kind;
    p.mesh.geometry = this.geometry(kind, variant);
  }

  /** An invisible interaction point that rides along with a villager/creature. */
  attach(target: { pos: Vector3 }, prompt: string | null, onUse?: () => void, range = 2.8): Prop {
    const p = this.addProp('toy', target.pos, { prompt, onUse, range });
    p.mesh.visible = false;
    p.data.follow = target;
    return p;
  }

  removeProp(p: Prop) {
    const i = this.props.indexOf(p);
    if (i >= 0) this.props.splice(i, 1);
    p.mesh.removeFromParent();
    if (this.holdProp === p) this.holdProp = null;
  }

  /** A glowing ground ring marking an area of radius r. */
  addZone(pos: Vector3, r: number): Prop {
    return this.addProp('zone', pos, { scale: r, yaw: 0, marked: true });
  }

  orient(obj: { position: Vector3; quaternion: Quaternion }, pos: Vector3, yaw: number, facing?: Vector3) {
    const up = pos.clone().normalize();
    obj.quaternion.setFromUnitVectors(Y, up);
    if (facing) {
      const f = facing.clone().addScaledVector(up, -facing.dot(up)).normalize();
      const fwdNow = new Vector3(0, 0, 1).applyQuaternion(obj.quaternion);
      const ang = Math.atan2(fwdNow.clone().cross(f).dot(up), fwdNow.dot(f));
      obj.quaternion.premultiply(new Quaternion().setFromAxisAngle(up, ang));
    } else {
      obj.quaternion.multiply(new Quaternion().setFromAxisAngle(Y, yaw));
    }
    obj.position.copy(pos).sub(this.plan.center);
  }

  /** Planet-local → world (scene) position. */
  toWorld(local: Vector3, out = new Vector3()): Vector3 {
    this.village.root.updateMatrixWorld();
    return out.copy(local).sub(this.plan.center).applyMatrix4(this.village.root.matrixWorld);
  }

  // ---------------------------------------------------------------- interaction

  nearestProp(): Prop | null {
    const pl = this.playerLocal();
    if (!pl || this.state !== 'active') return null;
    let best: Prop | null = null, bd = Infinity;
    for (const p of this.props) {
      if (!p.enabled || !p.prompt) continue;
      const d = p.pos.distanceTo(pl);
      if (d < p.range && d < bd) { bd = d; best = p; }
    }
    return best;
  }

  /** E pressed. Returns true if an event prop consumed it. */
  press(): boolean {
    const p = this.nearestProp();
    if (!p) return false;
    if (p.hold <= 0) { p.onUse?.(); return true; }
    this.holdProp = p;
    this.holdT = 0;
    return true;
  }

  promptText(): string | null {
    const p = this.nearestProp();
    if (!p) return null;
    if (p.hold <= 0) return `<b>E</b> · ${p.prompt}`;
    const k = this.holdProp === p ? Math.min(1, this.holdT / p.hold) : 0;
    const bar = '▮'.repeat(Math.round(k * 10)) + '▯'.repeat(10 - Math.round(k * 10));
    return `Hold <b>E</b> · ${p.prompt} ${bar}`;
  }

  /** Screen markers: marked props + extra points + marked villagers (planet-local). */
  markerPoints(): Vector3[] {
    if (this.state !== 'active') return this.state === 'available' ? [this.giver.pos.clone().addScaledVector(this.giver.pos.clone().normalize(), 2.6)] : [];
    const pts: Vector3[] = [];
    for (const p of this.props) if (p.marked && p.enabled) pts.push(p.pos.clone().addScaledVector(p.pos.clone().normalize(), p.kind === 'zone' ? 1.5 : 1.4));
    for (const m of this.markers) pts.push(m);
    for (const v of this.markedVillagers) pts.push(v.pos.clone().addScaledVector(v.pos.clone().normalize(), 2.2 * v.scale + 0.4));
    return pts;
  }

  update(dt: number, eHeld: boolean, night: number) {
    this.time += dt;
    this.material.userData.night.value = night;
    if (this.holdProp) {
      const pl = this.playerLocal();
      const p = this.holdProp;
      if (!eHeld || !pl || !p.enabled || p.pos.distanceTo(pl) > p.range + 0.5) {
        this.holdProp = null;
      } else {
        this.holdT += dt;
        if (this.holdT >= p.hold) {
          this.holdProp = null;
          p.onUse?.();
        }
      }
    }
    for (const p of this.props) {
      if (p.data.follow) p.pos.copy((p.data.follow as { pos: Vector3 }).pos);
      if (!p.spin) continue;
      p.mesh.rotateY(dt * 1.2);
      const up = p.pos.clone().normalize();
      p.mesh.position.copy(p.pos).sub(this.plan.center).addScaledVector(up, 0.25 + Math.sin(this.time * 2 + p.pos.x) * 0.12);
    }
    if (this.state === 'active' && this.event) {
      if (this.timer) {
        this.timer.remaining -= dt;
        if (this.timer.remaining <= 0) { this.timer.remaining = 0; this.event.onTimeout(); }
      }
      this.event?.update(dt);
    }
    if (this.cheerT > 0) {
      this.cheerT -= dt;
      if (this.cheerT <= 0) for (const v of this.village.villagers) if (v.script?.kind === 'cheer') v.script = null;
    }
  }

  onKey(code: string): boolean {
    return this.state === 'active' && !!this.event?.onKey(code);
  }

  dispose() {
    this.clear();
    this.root.removeFromParent();
    for (const g of this.geoCache.values()) g.dispose();
    this.material.dispose();
  }
}
