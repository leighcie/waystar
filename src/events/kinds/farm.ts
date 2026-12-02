import { Vector3 } from 'three';
import { GameEvent, Prop } from '../EventRuntime';

/**
 * Crop Failure: clear withered crops → till the soil → plant seeds → dig an
 * irrigation channel from water to the field. (Tilling/digging use placed
 * terrain props; voxel terrain editing would replace them.)
 */
export class CropFailure extends GameEvent {
  readonly id = 'crop_failure' as const;
  readonly title = 'Crop Failure';
  private plots: Prop[] = [];
  private field = new Vector3();
  private grow = -1;

  intro() {
    return 'Our fields are withering! Could you help? Clear the dead crops, turn the soil, plant fresh seeds and dig a channel so the water reaches them.';
  }

  start() {
    const rt = this.rt;
    const [lx, lz] = rt.offsetOf(rt.plan.landing);
    const a = Math.atan2(lz, lx) + Math.PI * 0.75;
    this.field = rt.spot(a, 52, 6);
    const [fx, fz] = rt.offsetOf(this.field);
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const pos = rt.at(fx + i * 3.4, fz + j * 3.4);
        const soil = rt.addProp('soil', pos, { yaw: 0 });
        this.plots.push(soil);
        const dead = rt.addProp('deadCrop', pos, {
          prompt: 'Clear the withered crop', hold: 0.8, marked: true, variant: (i + j + 3) % 3,
          onUse: () => {
            rt.removeProp(dead);
            if (rt.bump(0)) this.stageTill();
          },
        });
      }
    }
    rt.setStage('Clear the withered crops', [{ text: 'Withered crops cleared', have: 0, need: 9 }]);
  }

  private stageTill() {
    const rt = this.rt;
    rt.toast('Now turn the soil, plot by plot.');
    rt.setStage('Turn the soil', [{ text: 'Plots tilled', have: 0, need: 9 }]);
    for (const p of this.plots) {
      p.prompt = 'Turn the soil';
      p.hold = 1.1;
      p.marked = true;
      p.onUse = () => {
        rt.setKind(p, 'tilled');
        p.prompt = null;
        p.marked = false;
        if (rt.bump(0)) this.stageSeeds();
      };
    }
  }

  private stageSeeds() {
    const rt = this.rt;
    const [fx, fz] = rt.offsetOf(this.field);
    const basket = rt.addProp('seedBasket', rt.at(fx + 7, fz), {
      prompt: 'Take the seed basket', marked: true,
      onUse: () => {
        rt.removeProp(basket);
        rt.carry.set('seeds', 9);
        rt.bump(0);
        for (const p of this.plots) {
          p.prompt = 'Plant seeds';
          p.marked = true;
          p.onUse = () => {
            rt.setKind(p, 'sprout');
            p.prompt = null;
            p.marked = false;
            rt.carry.set('seeds', (rt.carry.get('seeds') ?? 1) - 1);
            if (rt.bump(1)) this.stageWater();
          };
        }
      },
    });
    rt.say(rt.giver, 'The seed basket is at the edge of the field. Plant one handful per plot!');
    rt.setStage('Plant new seeds', [{ text: 'Seed basket collected', have: 0, need: 1 }, { text: 'Plots planted', have: 0, need: 9 }]);
  }

  private stageWater() {
    const rt = this.rt;
    const body = rt.host.body;
    // Nearest water within reach; otherwise draw from a new well.
    let source: Vector3 | null = null;
    const [fx, fz] = rt.offsetOf(this.field);
    for (let r = 10; r <= 40 && !source; r += 3) {
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const p = rt.at(fx + Math.cos(a) * r, fz + Math.sin(a) * r);
        if (body.elevationAt(p.clone().normalize()) < 0) {
          source = rt.at(fx + Math.cos(a) * (r - 2), fz + Math.sin(a) * (r - 2));
          break;
        }
      }
    }
    if (!source) {
      const a = Math.atan2(fz, fx);
      source = rt.at(fx + Math.cos(a) * 16, fz + Math.sin(a) * 16);
      rt.addProp('well', source, { yaw: 0 });
      rt.toast('No stream nearby, so the villagers dug a well. Run a channel from it to the field.', 3500);
    }
    const [sx, sz] = rt.offsetOf(source);
    const ex = fx + (sx - fx) * 0.22, ez = fz + (sz - fz) * 0.22; // field edge
    const len = Math.hypot(sx - ex, sz - ez);
    const n = Math.max(2, Math.min(6, Math.round(len / 5)));
    const seg = len / n;
    const dir = rt.at(sx, sz).sub(rt.at(ex, ez)).normalize();
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const pos = rt.at(ex + (sx - ex) * t, ez + (sz - ez) * t);
      const mark = rt.addProp('digMark', pos, {
        prompt: 'Dig the irrigation channel', hold: 1.6, marked: true,
        onUse: () => {
          rt.removeProp(mark);
          const ch = rt.addProp('channel', pos, { facing: dir });
          ch.mesh.scale.set(1, 1, seg / 4.2 + 0.1);
          if (rt.bump(0)) this.finale();
        },
      });
    }
    rt.setStage('Bring water to the field', [{ text: 'Channel sections dug', have: 0, need: n }]);
  }

  private finale() {
    this.rt.toast('Water flows into the field…', 2500);
    this.rt.setStage('The field drinks', []);
    this.grow = 0;
  }

  update(dt: number) {
    if (this.grow < 0) return;
    this.grow += dt;
    this.plots.forEach((p, i) => { if (this.grow > 0.4 + i * 0.25 && p.kind !== 'crop') this.rt.setKind(p, 'crop'); });
    if (this.grow > 3.4) {
      this.grow = -1;
      this.rt.say(this.rt.giver, 'Look at them grow! We will eat well this season, all thanks to you.');
      this.rt.finish(1);
    }
  }
}

/**
 * Shelter Rebuild: two storm-wrecked homes. Gather planks and stones, then
 * raise the frame, the walls and the roof of each house.
 */
export class ShelterRebuild extends GameEvent {
  readonly id = 'shelter_rebuild' as const;
  readonly title = 'Shelter Rebuild';
  private houses: { index: number; rubble: Prop; step: number; spot: Prop; parts: Prop[] }[] = [];
  private pop: { mesh: import('three').Mesh; t: number }[] = [];

  intro() {
    return 'Last night\'s storm tore two of our homes apart. Could you gather planks and stones and help us build them back up?';
  }

  start() {
    const rt = this.rt;
    const plan = rt.plan;
    const order = plan.buildings.map((b, i) => ({ i, d: b.pos.distanceTo(plan.center), hall: b.hall }))
      .filter((x) => !x.hall).sort((a, b) => a.d - b.d).slice(0, 2);
    for (const { i } of order) {
      const b = plan.buildings[i];
      rt.village.buildingMeshes[i].visible = false;
      const rubble = rt.addProp('rubble', b.pos, { facing: b.facing });
      const spot = rt.addProp('toy', b.door, { enabled: false });
      spot.mesh.visible = false;
      this.houses.push({ index: i, rubble, step: 0, spot, parts: [] });
    }
    // Scatter materials.
    for (let k = 0; k < 10; k++) {
      const a = rt.rng.range(0, Math.PI * 2);
      const kind = k < 6 ? 'plank' : 'stone';
      const pos = rt.spot(a, rt.rng.range(24, 50), 2.5);
      const m = rt.addProp(kind, pos, {
        prompt: kind === 'plank' ? 'Pick up the planks' : 'Pick up the stones', marked: true, spin: true,
        onUse: () => {
          rt.removeProp(m);
          rt.carry.set('materials', (rt.carry.get('materials') ?? 0) + 1);
          if (rt.bump(0)) this.stageBuild();
        },
      });
    }
    rt.setStage('Gather building materials', [{ text: 'Materials gathered', have: 0, need: 10 }]);
  }

  private stageBuild() {
    const rt = this.rt;
    rt.say(rt.giver, 'That should be enough! Frame first, then walls, then the roof.');
    rt.setStage('Rebuild the homes', [{ text: 'Homes rebuilt', have: 0, need: this.houses.length }]);
    for (const h of this.houses) this.nextStep(h);
  }

  private nextStep(h: ShelterRebuild['houses'][number]) {
    const rt = this.rt;
    const b = rt.plan.buildings[h.index];
    const steps = ['Raise the frame', 'Build the walls', 'Thatch the roof'];
    if (h.step >= steps.length) {
      for (const p of h.parts) rt.removeProp(p);
      rt.removeProp(h.spot);
      const mesh = rt.village.buildingMeshes[h.index];
      mesh.visible = true;
      this.pop.push({ mesh, t: 0 });
      if (rt.bump(0)) {
        rt.say(rt.giver, 'Our homes stand again! You have the hands of a builder, traveler.');
        setTimeout(() => rt.finish(1), 1200);
      }
      return;
    }
    h.spot.enabled = true;
    h.spot.marked = true;
    h.spot.prompt = `${steps[h.step]} (2 materials)`;
    h.spot.hold = 1.6;
    h.spot.range = 4.5;
    h.spot.onUse = () => {
      const have = rt.carry.get('materials') ?? 0;
      rt.carry.set('materials', Math.max(0, have - 2));
      if (h.step === 0) { rt.removeProp(h.rubble); h.parts.push(rt.addProp('frame', b.pos, { facing: b.facing, scale: b.scale })); }
      if (h.step === 1) h.parts.push(rt.addProp('walls', b.pos, { facing: b.facing, scale: b.scale }));
      h.step++;
      h.spot.enabled = false;
      this.nextStep(h);
    };
  }

  update(dt: number) {
    for (const p of this.pop) {
      p.t += dt;
      const k = Math.min(1, p.t / 0.6);
      p.mesh.scale.setScalar(0.85 + 0.15 * (1 - Math.pow(1 - k, 3)) + Math.sin(k * Math.PI) * 0.06);
    }
    this.pop = this.pop.filter((p) => p.t < 0.6);
  }

  dispose() {
    for (const h of this.houses) {
      const mesh = this.rt.village.buildingMeshes[h.index];
      mesh.visible = true;
      mesh.scale.setScalar(1);
    }
  }
}
