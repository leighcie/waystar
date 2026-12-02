import { AdditiveBlending, BufferGeometry, CanvasTexture, Color, Group, Mesh, Quaternion, Sprite, SpriteMaterial, Vector3 } from 'three';
import { blob, cone, cylinder, merge, paint, shade } from '../life/geomUtil';
import { glowMaterial } from '../life/glowMaterial';
import { lookQuaternion } from '../space/Travel';
import type { PlanetBody } from '../space/PlanetBody';
import type { Collider } from '../village/Village';

const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
const SUIT = new Color('#e8764a');
const SUIT2 = new Color('#efe4cf');
const DARK = new Color('#2d3446');
const VISOR = new Color('#7fe7ff');

export const WALK_SPEED = 4.2;
export const RUN_SPEED = 8.5;
const JUMP_SPEED = 5.2;
const JET_ACCEL = 17;
const JET_DRAIN = 0.32;
const JET_RECHARGE = 0.28;

export interface MoveInput {
  /** Desired direction in the planet-local tangent plane (unit or zero). */
  dir: Vector3;
  run: boolean;
  jump: boolean;
  jetpack: boolean;
}

function flameTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.4, 'rgba(255,200,120,0.6)');
  grad.addColorStop(1, 'rgba(255,120,40,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 32);
  return new CanvasTexture(c);
}

/**
 * The explorer on foot. Simulated in the planet's rotating frame like the ship
 * (so the ground doesn't slide away as the world spins). Feet at the origin, +Z forward.
 */
export class Player {
  readonly root = new Group();
  readonly localPos = new Vector3();
  readonly facing = new Vector3(0, 0, 1);
  vy = 0;
  onGround = true;
  jetFuel = 1;
  thrusting = false;
  speed = 0;
  visible = true;

  private body: Group;
  private legs: Group[] = [];
  private arms: Group[] = [];
  private flames: Sprite[] = [];
  private gait = 0;
  private material = glowMaterial();
  private geos: BufferGeometry[] = [];
  private flameTex = flameTexture();
  private jumpHeld = false;

  constructor(private planet: PlanetBody) {
    const m = this.material;
    const torso = merge([
      paint(blob(v(0, 0.33, 0), 1, v(0.24, 0.34, 0.18), 1), SUIT),
      paint(cylinder(v(0, 0.05, 0), v(0, 0.14, 0), 0.25, 0.25, 8), DARK),
      // backpack + jet nozzles
      paint(blob(v(0, 0.38, -0.2), 1, v(0.2, 0.26, 0.11), 0), SUIT2),
      paint(cylinder(v(-0.1, 0.12, -0.24), v(-0.1, 0.2, -0.24), 0.05, 0.06, 6), DARK),
      paint(cylinder(v(0.1, 0.12, -0.24), v(0.1, 0.2, -0.24), 0.05, 0.06, 6), DARK),
      paint(blob(v(0.13, 0.5, -0.31), 0.03), VISOR, 1),
    ]);
    const head = merge([
      paint(blob(v(0, 0.78, 0), 0.19, v(1, 1.05, 1), 1), SUIT2),
      paint(blob(v(0, 0.79, 0.09), 0.13, v(1.2, 0.8, 0.8), 1), shade(VISOR, 0.6), 0.6),
      paint(cylinder(v(0.1, 0.95, -0.05), v(0.14, 1.12, -0.07), 0.012, 0.01, 4), DARK),
      paint(blob(v(0.14, 1.13, -0.07), 0.025), SUIT, 1),
    ]);
    this.geos.push(torso, head);
    this.body = new Group();
    this.body.add(new Mesh(torso, m), new Mesh(head, m));
    this.body.position.y = 0.82;
    this.root.add(this.body);

    const legGeo = merge([paint(cylinder(v(0, -0.82, 0), v(0, 0, 0), 0.075, 0.095, 6), SUIT2), paint(blob(v(0, -0.84, 0.04), 0.09, v(1, 0.6, 1.5)), DARK)]);
    const armGeo = merge([paint(cylinder(v(0, -0.5, 0), v(0, 0, 0), 0.06, 0.075, 6), SUIT), paint(blob(v(0, -0.55, 0), 0.07), SUIT2)]);
    this.geos.push(legGeo, armGeo);
    for (const s of [-1, 1]) {
      const leg = new Group();
      leg.position.set(s * 0.11, 0.84, 0);
      leg.add(new Mesh(legGeo, m));
      this.root.add(leg);
      this.legs.push(leg);
      const arm = new Group();
      arm.position.set(s * 0.29, 0.6, 0);
      arm.rotation.z = s * 0.15;
      arm.add(new Mesh(armGeo, m));
      this.body.add(arm);
      this.arms.push(arm);
      const flame = new Sprite(new SpriteMaterial({ map: this.flameTex, blending: AdditiveBlending, depthWrite: false, transparent: true, color: new Color(1, 0.75, 0.4) }));
      flame.position.set(s * 0.1, 0.9, -0.24);
      flame.visible = false;
      this.root.add(flame);
      this.flames.push(flame);
    }
  }

  get up(): Vector3 {
    return this.localPos.clone().normalize();
  }

  /** Places the player on the ground next to `localShip` (planet frame), facing `facing`. */
  spawnNear(localShip: Vector3, side: Vector3, facing: Vector3) {
    const R = this.planet.radius;
    const p = localShip.clone().addScaledVector(side, 6.5);
    const d = p.normalize();
    this.localPos.copy(d).multiplyScalar(R + this.floor(d));
    this.facing.copy(facing).addScaledVector(d, -facing.dot(d)).normalize();
    this.vy = 0;
    this.onGround = true;
  }

  private floor(d: Vector3): number {
    // Wade, don't sink: the sea surface works as a (wet) floor.
    return Math.max(this.planet.elevationAt(d), -0.45);
  }

  update(dt: number, input: MoveInput, colliders: Collider[], gravityG: number) {
    const R = this.planet.radius;
    let up = this.localPos.clone().normalize();
    const g = 9.81 * Math.max(0.45, Math.min(1.4, gravityG)) * 0.8;

    // Horizontal movement (air control is softer).
    const target = input.dir.lengthSq() > 0 ? (input.run ? RUN_SPEED : WALK_SPEED) : 0;
    const accel = this.onGround ? 12 : 3;
    this.speed += (target - this.speed) * (1 - Math.exp(-accel * dt));
    if (input.dir.lengthSq() > 0) {
      const d = input.dir.clone().addScaledVector(up, -input.dir.dot(up)).normalize();
      const ang = this.facing.angleTo(d);
      const t = ang > 10 * dt ? (10 * dt) / ang : 1;
      this.facing.lerp(d, t).addScaledVector(up, -this.facing.dot(up)).normalize();
    }
    const prev = this.localPos.clone();
    const moveDir = input.dir.lengthSq() > 0 ? input.dir.clone().addScaledVector(up, -input.dir.dot(up)).normalize() : this.facing;
    this.localPos.addScaledVector(moveDir, this.speed * dt);

    // Don't walk into deep water (you can still jetpack across it).
    const dNew = this.localPos.clone().normalize();
    if (this.onGround && this.planet.elevationAt(dNew) < -1.4) {
      this.localPos.copy(prev);
      this.speed = 0;
    }

    // Jump / jetpack.
    if (input.jump && this.onGround && !this.jumpHeld) {
      this.vy = JUMP_SPEED;
      this.onGround = false;
    }
    this.jumpHeld = input.jump;
    this.thrusting = !this.onGround && input.jetpack && this.jetFuel > 0 && this.vy < 9;
    if (this.thrusting) {
      this.vy += JET_ACCEL * dt;
      this.jetFuel = Math.max(0, this.jetFuel - JET_DRAIN * dt);
    } else if (this.onGround) {
      this.jetFuel = Math.min(1, this.jetFuel + JET_RECHARGE * dt);
    }

    // Vertical: altitude above the floor.
    up = this.localPos.clone().normalize();
    const floor = this.floor(up);
    let h = this.localPos.length() - R - floor;
    if (!this.onGround) {
      this.vy -= g * dt;
      h += this.vy * dt;
      if (h <= 0) { h = 0; this.vy = 0; this.onGround = true; }
    } else {
      h = 0;
    }
    this.localPos.copy(up).multiplyScalar(R + floor + h);

    // Buildings: push out sideways (unless high enough to clear them).
    for (const c of colliders) {
      const away = this.localPos.clone().sub(c.pos);
      away.addScaledVector(up, -away.dot(up));
      const d = away.length();
      const r = c.radius + 0.35;
      const above = this.localPos.clone().sub(c.pos).dot(up);
      if (d < r && d > 1e-4 && above < c.height) this.localPos.addScaledVector(away.divideScalar(d), r - d);
    }
  }

  /** Writes the world transform relative to the floating origin (ship world position). */
  apply(origin: Vector3, dt: number) {
    const body = this.planet;
    const upL = this.localPos.clone().normalize();
    const worldPos = this.localPos.clone().applyQuaternion(body.rotation).add(body.info.position).sub(origin);
    const upW = upL.clone().applyQuaternion(body.rotation);
    const fwdW = this.facing.clone().applyQuaternion(body.rotation);
    this.root.position.copy(worldPos);
    this.root.quaternion.copy(lookQuaternion(fwdW, upW));
    this.root.visible = this.visible;

    // Walk cycle.
    const moving = this.onGround ? Math.min(1, this.speed / WALK_SPEED) : 0;
    this.gait += (dt * this.speed) / 1.6;
    const swing = Math.sin(this.gait * Math.PI * 2) * 0.6 * moving;
    this.legs[0].rotation.x = swing;
    this.legs[1].rotation.x = -swing;
    this.arms[0].rotation.x = -swing * 0.8;
    this.arms[1].rotation.x = swing * 0.8;
    const airborne = !this.onGround;
    if (airborne) { this.legs[0].rotation.x = 0.35; this.legs[1].rotation.x = -0.15; }
    this.body.position.y = 0.82 + Math.abs(Math.sin(this.gait * Math.PI * 2)) * 0.04 * moving;
    this.body.rotation.x = Math.min(0.25, this.speed * 0.025);
    for (const f of this.flames) {
      f.visible = this.thrusting;
      const s = 0.35 + Math.random() * 0.2;
      f.scale.set(s, s * 1.8, 1);
      f.position.y = 0.9 - s * 0.7;
    }
  }

  set night(v: number) { this.material.userData.night.value = v; }

  dispose() {
    this.root.removeFromParent();
    for (const g of this.geos) g.dispose();
    this.material.dispose();
    this.flameTex.dispose();
    for (const f of this.flames) f.material.dispose();
  }
}

export const tmpQuat = new Quaternion();
