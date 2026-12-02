import { CatmullRomCurve3, Vector3 } from 'three';
import { GameEvent, Prop } from '../EventRuntime';

/**
 * Hover Race: a ring course laid through the local terrain around the village.
 * Board the ship, hover (F) to the starting gate, then fly the rings in order
 * against three alien racers.
 */
export class HoverRace extends GameEvent {
  readonly id = 'race' as const;
  readonly title = 'Hover Race';
  private rings: Prop[] = [];
  private points: Vector3[] = [];
  private curve!: CatmullRomCurve3;
  private length = 1;
  private racers: { prop: Prop; speed: number; s: number; finished: number }[] = [];
  private phase: 'board' | 'gate' | 'countdown' | 'race' | 'done' = 'board';
  private count = 0;
  private next = 0;
  private raceT = 0;
  private playerFinish = -1;

  intro() {
    return 'The valley run starts soon, and we are one racer short! Take your ship up and fly through every ring. Can you beat our champions?';
  }

  start() {
    const rt = this.rt;
    const [lx, lz] = rt.offsetOf(rt.plan.landing);
    const a0 = Math.atan2(lz, lx);
    const n = 9;
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * Math.PI * 2;
      const r = i === 0 ? 70 : 260 + rt.rng.range(-60, 90);
      const g = rt.at(Math.cos(a) * r, Math.sin(a) * r);
      const up = g.clone().normalize();
      this.points.push(g.addScaledVector(up, 16 + rt.rng.range(0, 10)));
    }
    this.curve = new CatmullRomCurve3(this.points, true, 'centripetal');
    this.length = this.curve.getLength();
    this.points.forEach((p, i) => {
      const tan = this.curve.getTangentAt(i / this.points.length);
      this.rings.push(rt.addProp('ring', p, { facing: tan, marked: i === 0 }));
    });
    const speeds = [34, 39, 44];
    for (const s of speeds) {
      const prop = rt.addProp('pod', this.points[0], { variant: 0 });
      this.racers.push({ prop, speed: s, s: 0, finished: -1 });
    }
    rt.setStage('Get to the starting gate', [{ text: 'Board your ship (E) and hover (F)', have: 0, need: 1 }]);
  }

  update(dt: number) {
    const rt = this.rt;
    const flight = rt.host.flight;
    const inShip = !rt.host.player();
    const ship = flight.localPos;
    switch (this.phase) {
      case 'board':
        if (inShip && flight.mode === 'hover') {
          this.phase = 'gate';
          rt.setStage('Fly to the starting gate', [{ text: 'Reach the first ring', have: 0, need: 1 }]);
        }
        break;
      case 'gate':
        if (ship.distanceTo(this.points[0]) < 14) {
          this.phase = 'countdown';
          this.count = 3.5;
          rt.toast('3…', 900);
        }
        break;
      case 'countdown': {
        const before = Math.ceil(this.count);
        this.count -= dt;
        const after = Math.ceil(this.count);
        if (after !== before && after > 0) rt.toast(`${after}…`, 900);
        if (this.count <= 0) {
          this.phase = 'race';
          this.next = 1;
          rt.toast('Go!', 1200);
          rt.setStage('Race! Fly through the rings', [{ text: 'Rings', have: 0, need: this.points.length }]);
          rt.timer = { label: 'Race time limit', remaining: 240, total: 240 };
        }
        break;
      }
      case 'race': {
        this.raceT += dt;
        const ring = this.points[this.next % this.points.length];
        if (ship.distanceTo(ring) < 11) {
          rt.bump(0);
          this.next++;
          if (this.next > this.points.length) {
            this.playerFinish = this.raceT;
            this.phase = 'done';
            const place = 1 + this.racers.filter((r) => r.finished >= 0 && r.finished < this.raceT).length;
            rt.toast(`You finished ${['1st', '2nd', '3rd', '4th'][place - 1]}!`, 4000);
            rt.say(rt.giver, place === 1 ? 'A new champion! The valley has never seen flying like that!' : 'What a race! You flew with heart. We will carve your name on the starting post!');
            rt.finish([1, 0.8, 0.65, 0.5][place - 1]);
          }
        }
        break;
      }
    }
    // Rings: only the next one is marked/bright.
    const target = this.phase === 'race' ? this.next % this.points.length : 0;
    this.rings.forEach((r, i) => {
      r.marked = (this.phase === 'gate' || this.phase === 'race') && i === target;
      r.mesh.scale.setScalar(i === target ? 1.1 + Math.sin(this.raceT * 6) * 0.04 : 0.85);
    });
    // Racers.
    for (const r of this.racers) {
      if (this.phase === 'race' || this.phase === 'done') {
        if (r.finished < 0) {
          r.s += r.speed * dt;
          if (r.s >= this.length) r.finished = this.raceT;
        }
      }
      const u = Math.min(r.s, this.length - 0.01) / this.length;
      const p = this.curve.getPointAt(u);
      const lane = (this.racers.indexOf(r) - 1) * 3;
      const tan = this.curve.getTangentAt(u);
      const side = tan.clone().cross(p.clone().normalize()).normalize();
      p.addScaledVector(side, lane);
      r.prop.pos.copy(p);
      rt.orient(r.prop.mesh, p, 0, tan);
    }
  }

  onTimeout() {
    this.rt.toast('Time! The race is over.', 2500);
    this.rt.finish(0.4 + 0.3 * (this.rt.objectives[0]?.have ?? 0) / this.points.length);
  }
}
