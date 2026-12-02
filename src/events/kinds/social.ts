import { Vector3 } from 'three';
import { deriveSeed } from '../../core/rng';
import { GameEvent, Prop } from '../EventRuntime';
import type { Villager } from '../../village/Village';
import { RhythmLane, Note } from '../../ui/Rhythm';

type Need = 'hungry' | 'explorer' | 'playful';
interface Kid { v: Villager; need: Need; meter: number; prop: Prop; away: boolean; nextWander: number; playT: number; avg: number }

/**
 * Babysitting: three kids with distinct needs while their parent is at market.
 * Feed the hungry one (snacks from the basket), fetch the little explorer when
 * they wander off, and play with the bored one. Score = how happy they stayed.
 */
export class Babysitting extends GameEvent {
  readonly id = 'babysitting' as const;
  readonly title = 'Babysitting';
  private kids: Kid[] = [];
  private center = new Vector3();
  private basket!: Prop;
  private elapsed = 0;
  private readonly duration = 150;

  intro() {
    return 'Oh thank goodness, a helper! I have to run to the market. Could you watch my three little ones? One is always hungry, one wanders off, and one gets bored so fast!';
  }

  start() {
    const rt = this.rt;
    const plan = rt.plan;
    this.center = plan.center.clone();
    const p = rt.host.body.info.params;
    const needs: Need[] = ['hungry', 'explorer', 'playful'];
    needs.forEach((need, i) => {
      const a = (i / 3) * Math.PI * 2;
      const name = p.phonemes.word(rt.rng, 1, 2);
      const v = rt.village.spawnVillager(name, rt.at(Math.cos(a) * 4, Math.sin(a) * 4), 0.55, deriveSeed(p.seed, 'kid', i));
      v.script = { kind: 'wander', center: plan.center.clone(), radius: 7 };
      const kid: Kid = { v, need, meter: 1, prop: rt.attach(v, null), away: false, nextWander: 20 + i * 12, playT: 0, avg: 0 };
      kid.prop.onUse = () => this.useKid(kid);
      this.kids.push(kid);
      rt.markedVillagers.add(v);
    });
    this.basket = rt.addProp('fruitBasket', rt.at(plan.plazaRadius - 1.5, 0), {
      prompt: 'Take a snack', onUse: () => { rt.carry.set('snack', 1); rt.toast('You grab a sweet fruit snack.', 1500); },
    });
    rt.addZone(plan.center.clone(), plan.plazaRadius + 4);
    // The parent heads off to market.
    const door = plan.buildings[0]?.door ?? rt.at(30, 0);
    rt.giver.script = { kind: 'goto', pos: door.clone(), then: 'stay' };
    rt.timer = { label: 'Parent returns in', remaining: this.duration, total: this.duration };
    this.refreshObjectives();
  }

  private label(k: Kid) {
    return `${k.v.name}: ${k.need === 'hungry' ? 'hungry' : k.need === 'explorer' ? 'little explorer' : 'easily bored'}`;
  }

  private refreshObjectives() {
    this.rt.setStage('Keep the kids happy', this.kids.map((k) => ({ text: this.label(k), have: Math.round(k.meter * 10), need: 10, bar: true })));
  }

  private useKid(k: Kid) {
    const rt = this.rt;
    if (k.need === 'hungry') {
      if (rt.carry.get('snack')) {
        rt.carry.delete('snack');
        k.meter = 1;
        rt.say(k.v, 'Mmm! Yummy! Thank you!', 3);
      } else rt.toast('Grab a snack from the basket first.', 1800);
    } else if (k.need === 'explorer') {
      if (k.away) {
        k.v.script = { kind: 'follow' };
        rt.say(k.v, 'Aww, okay. I was just looking at bugs!', 4);
      }
    } else {
      k.meter = 1;
      k.playT = 3;
      k.v.script = { kind: 'cheer' };
      rt.say(k.v, 'Again! Again! You are fun!', 3);
    }
  }

  update(dt: number) {
    const rt = this.rt;
    this.elapsed += dt;
    for (const k of this.kids) {
      const inZone = k.v.pos.distanceTo(this.center) < rt.plan.plazaRadius + 4;
      if (k.need === 'hungry') k.meter -= dt / 32;
      if (k.need === 'playful') {
        if (k.playT > 0) { k.playT -= dt; if (k.playT <= 0) k.v.script = { kind: 'wander', center: this.center.clone(), radius: 7 }; }
        else k.meter -= dt / 26;
      }
      if (k.need === 'explorer') {
        k.nextWander -= dt;
        if (!k.away && k.nextWander <= 0) {
          k.away = true;
          const a = rt.rng.range(0, Math.PI * 2);
          k.v.script = { kind: 'goto', pos: rt.spot(a, rt.rng.range(30, 42), 2), then: 'stay' };
          rt.toast(`${k.v.name} has wandered off!`, 2200);
        }
        if (k.away) {
          if (!inZone) k.meter -= dt / 22;
          if (k.v.script?.kind === 'follow' && inZone) {
            k.away = false;
            k.meter = 1;
            k.nextWander = rt.rng.range(25, 35);
            k.v.script = { kind: 'wander', center: this.center.clone(), radius: 7 };
            rt.say(k.v, 'Fine, fine. I will stay close!', 3);
          }
        }
      }
      k.meter = Math.max(0, Math.min(1, k.meter));
      k.avg += k.meter * dt;
      const needsHelp = k.meter < 0.45 || (k.need === 'explorer' && k.away && k.v.script?.kind !== 'follow');
      k.prop.prompt = k.need === 'hungry' ? (rt.carry.get('snack') ? `Give ${k.v.name} a snack` : `${k.v.name} is hungry`)
        : k.need === 'explorer' ? (k.away && k.v.script?.kind !== 'follow' ? `Bring ${k.v.name} back` : null)
        : `Play with ${k.v.name}`;
      if (needsHelp) rt.markedVillagers.add(k.v); else rt.markedVillagers.delete(k.v);
    }
    this.basket.marked = !rt.carry.get('snack') && (this.kids.find((k) => k.need === 'hungry')?.meter ?? 1) < 0.6;
    this.refreshObjectives();
  }

  onTimeout() {
    const score = this.kids.reduce((s, k) => s + k.avg / Math.max(1, this.elapsed), 0) / this.kids.length;
    const rt = this.rt;
    rt.giver.script = null;
    rt.say(rt.giver, score > 0.7 ? 'They are all smiling! You are a natural.' : 'Everyone is safe, and that is what matters. Thank you for watching them!');
    rt.finish(Math.min(1, score * 1.15));
  }

  dispose() {
    for (const k of this.kids) this.rt.village.removeVillager(k.v);
  }
}

/**
 * Bazaar: three merchants each want something from around the village; trade
 * (and haggle with H), then hang banners around the plaza.
 */
export class Bazaar extends GameEvent {
  readonly id = 'bazaar' as const;
  readonly title = 'Bazaar';
  private merchants: { v: Villager; want: 'shell' | 'fruit' | 'cloth'; prop: Prop; done: boolean; offer: number; haggled: boolean }[] = [];
  private haggling: Bazaar['merchants'][number] | null = null;
  tokens = 0;

  intro() {
    return "Market day! Our traders are setting up, but each one is missing something to sell. Could you find what they need, and maybe help hang the banners?";
  }

  start() {
    const rt = this.rt;
    const plan = rt.plan;
    const wants = ['shell', 'fruit', 'cloth'] as const;
    const names = { shell: 'river shell', fruit: 'sunfruit', cloth: 'woven cloth' };
    const vs = rt.village.villagers.filter((v) => v !== rt.giver).slice(0, 3);
    wants.forEach((want, i) => {
      const a = (i / 3) * Math.PI * 2 + 0.5;
      const r = plan.plazaRadius + 3.5;
      const stallPos = rt.at(Math.cos(a) * r, Math.sin(a) * r);
      const toCenter = plan.center.clone().sub(stallPos);
      rt.addProp('stall', stallPos, { facing: toCenter, variant: i });
      const behind = rt.at(Math.cos(a) * (r + 1.1), Math.sin(a) * (r + 1.1));
      const v = vs[i];
      if (v) v.script = { kind: 'stay', pos: behind, face: plan.center.clone() };
      const front = rt.at(Math.cos(a) * (r - 1.6), Math.sin(a) * (r - 1.6));
      const prop = rt.addProp('toy', front, { range: 2.6 });
      prop.mesh.visible = false;
      const m = { v: v ?? rt.giver, want, prop, done: false, offer: 2, haggled: false };
      prop.onUse = () => this.trade(m, names[want]);
      this.merchants.push(m);
      // The item, somewhere out in the village.
      const pos = rt.spot(rt.rng.range(0, Math.PI * 2), rt.rng.range(26, 48), 2);
      const item = rt.addProp(want, pos, {
        prompt: `Pick up the ${names[want]}`, marked: true, spin: true,
        onUse: () => { rt.removeProp(item); rt.carry.set(want, 1); rt.toast(`You found a ${names[want]}!`, 1500); },
      });
    });
    rt.setStage('Stock the stalls', [{ text: 'Trades made', have: 0, need: 3 }]);
  }

  private trade(m: Bazaar['merchants'][number], name: string) {
    const rt = this.rt;
    if (m.done) return;
    if (!rt.carry.get(m.want)) { rt.say(m.v, `If only I had a ${name} to sell…`, 4); return; }
    if (this.haggling !== m) {
      this.haggling = m;
      rt.say(m.v, `A ${name}! I'll give you ${m.offer} trade tokens for it. Deal? (E to accept, H to haggle)`, 6);
      return;
    }
    this.accept(m);
  }

  private accept(m: Bazaar['merchants'][number]) {
    const rt = this.rt;
    m.done = true;
    rt.carry.delete(m.want);
    this.tokens += m.offer;
    this.haggling = null;
    rt.say(m.v, 'A pleasure doing business!', 3);
    if (rt.bump(0)) this.stageBanners();
  }

  onKey(code: string): boolean {
    const m = this.haggling;
    if (code !== 'KeyH' || !m) return false;
    const rt = this.rt;
    if (m.haggled) { rt.say(m.v, 'Ha! That is my final offer, friend.', 4); return true; }
    m.haggled = true;
    if (rt.rng.chance(0.65)) { m.offer += 1; rt.say(m.v, `You drive a hard bargain! ${m.offer} tokens, then.`, 5); }
    else rt.say(m.v, `${m.offer} is fair! Truly! My children need shoes!`, 5);
    return true;
  }

  private stageBanners() {
    const rt = this.rt;
    const plan = rt.plan;
    rt.setStage('Hang the banners', [{ text: 'Banners hung', have: 0, need: 6 }]);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + 0.2;
      const pos = rt.at(Math.cos(a) * (plan.plazaRadius + 0.5), Math.sin(a) * (plan.plazaRadius + 0.5));
      const spot = rt.addProp('lanternSpot', pos, {
        prompt: 'Hang a banner', marked: true,
        onUse: () => {
          rt.setKind(spot, 'banner', k);
          spot.prompt = null;
          spot.marked = false;
          if (rt.bump(0)) {
            rt.say(rt.giver, `The bazaar is open! And you earned ${this.tokens} tokens. Spend them wisely, ha!`);
            rt.finish(1);
          }
        },
      });
    }
  }

  update() {
    for (const m of this.merchants) {
      m.prop.prompt = m.done ? null : this.rt.carry.get(m.want) ? `Trade with ${m.v.name}` : `Talk to ${m.v.name}`;
      m.prop.marked = !m.done && !!this.rt.carry.get(m.want);
    }
  }
}

/**
 * Festival Preparation: gather glowflowers, set lanterns around the plaza, then
 * join the dance (a four-lane rhythm game).
 */
export class Festival extends GameEvent {
  readonly id = 'festival' as const;
  readonly title = 'Festival Preparation';
  private lane: RhythmLane | null = null;

  intro() {
    return 'The lantern festival is tonight! We need glowflowers for the garlands and lanterns around the plaza, and then… you will dance with us, yes?';
  }

  start() {
    const rt = this.rt;
    for (let k = 0; k < 8; k++) {
      const pos = rt.spot(rt.rng.range(0, Math.PI * 2), rt.rng.range(22, 55), 1.5);
      const f = rt.addProp('glowFlower', pos, {
        prompt: 'Pick a glowflower', marked: true,
        onUse: () => { rt.removeProp(f); if (rt.bump(0)) this.stageLanterns(); },
      });
    }
    rt.setStage('Gather glowflowers', [{ text: 'Glowflowers', have: 0, need: 8 }]);
  }

  private stageLanterns() {
    const rt = this.rt;
    const plan = rt.plan;
    rt.say(rt.giver, 'Beautiful! Now the lanterns, all around the plaza.');
    rt.setStage('Place the lanterns', [{ text: 'Lanterns placed', have: 0, need: 6 }]);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + 0.55;
      const pos = rt.at(Math.cos(a) * (plan.plazaRadius + 0.2), Math.sin(a) * (plan.plazaRadius + 0.2));
      const s = rt.addProp('lanternSpot', pos, {
        prompt: 'Place a lantern', marked: true,
        onUse: () => {
          rt.setKind(s, 'lantern');
          s.prompt = null; s.marked = false;
          if (rt.bump(0)) this.stageDance();
        },
      });
    }
  }

  private stageDance() {
    const rt = this.rt;
    const plan = rt.plan;
    rt.setStage('Join the dance', [{ text: 'Step into the circle', have: 0, need: 1 }]);
    const ring = rt.addZone(plan.center.clone(), 3);
    const start = rt.addProp('toy', plan.center.clone(), {
      prompt: 'Start the dance', range: 4, marked: true,
      onUse: () => {
        rt.removeProp(start);
        rt.removeProp(ring);
        rt.bump(0);
        this.beginDance();
      },
    });
    start.mesh.visible = false;
  }

  private beginDance() {
    const rt = this.rt;
    const plan = rt.plan;
    rt.lockMovement = true;
    rt.village.villagers.forEach((v, i) => {
      const a = (i / rt.village.villagers.length) * Math.PI * 2;
      v.script = { kind: 'dance', pos: rt.at(Math.cos(a) * 6, Math.sin(a) * 6) };
    });
    const bpm = 104;
    const beat = 60 / bpm;
    const notes: Note[] = [];
    for (let i = 0; i < 28; i++) {
      const t = 2.4 + i * beat * (i % 8 === 7 ? 2 : 1);
      notes.push({ t: t + Math.floor(i / 8) * beat, lane: rt.rng.int(0, 3) });
    }
    this.lane = new RhythmLane(rt.host.ui.root, notes, bpm, rt.village.plan.species.voicePitch / 2);
    rt.setStage('Dance! (← ↓ ↑ → or A S W D)', [{ text: 'Steps on the beat', have: 0, need: notes.length }]);
    void plan;
  }

  onKey(code: string): boolean {
    return !!this.lane?.key(code);
  }

  update() {
    const lane = this.lane;
    if (!lane) return;
    lane.update();
    this.rt.objectives[0].have = lane.hits;
    if (lane.done) {
      const acc = lane.hits / lane.notes.length;
      lane.dispose();
      this.lane = null;
      this.rt.lockMovement = false;
      this.rt.say(this.rt.giver, acc > 0.7 ? 'What moves! The whole valley will talk about this!' : 'You danced with joy, and that is all the festival asks.');
      this.rt.finish(0.55 + 0.45 * acc);
    }
  }

  dispose() {
    this.lane?.dispose();
    this.lane = null;
  }
}
