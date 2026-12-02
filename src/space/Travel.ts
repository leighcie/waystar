import { Matrix4, Quaternion, Vector3 } from 'three';
import type { PlanetInfo } from '../galaxy/Galaxy';
import { clamp, damp, easeInOutCubic, flashPulse, smootherstep, smoothstep } from '../core/math';
import type { Ship } from './Ship';

export type TravelState = 'idle' | 'aligning' | 'warping';

/** Warp timeline in seconds. */
export const WARP = {
  duration: 5.0,
  engage: 1.0, // stars snap into streaks
  cruiseStart: 1.5,
  dropOut: 3.9, // streaks collapse
  arrive: 4.3,
  skipTo: 3.75,
  travelStart: 0.9,
  travelEnd: 4.2,
} as const;

const SEEN_KEY = 'waystar.warpSeen';
export const warpSeen = () => {
  try { return localStorage.getItem(SEEN_KEY) === '1'; } catch { return false; }
};
export const resetWarpSeen = () => {
  try { localStorage.removeItem(SEEN_KEY); } catch { /* ignore */ }
};

/** Builds a quaternion whose +Z axis points along `dir`, keeping `upHint` as up where possible. */
export function lookQuaternion(dir: Vector3, upHint: Vector3): Quaternion {
  const up = Math.abs(dir.dot(upHint)) > 0.98 ? new Vector3(1, 0, 0) : upHint;
  const m = new Matrix4().lookAt(dir, new Vector3(), up);
  return new Quaternion().setFromRotationMatrix(m);
}

/** "Set course → align → warp → drop out" state machine. Drives FX values for the renderer. */
export class Travel {
  state: TravelState = 'idle';
  target: PlanetInfo | null = null;
  orbiting: PlanetInfo | null = null;

  // Outputs consumed by the camera, starfields and post-processing.
  warp = 0;
  flash = 0;
  fovBoost = 0;
  shake = 0;
  thrust = 0.2;
  nearOffset = 0;
  readonly velDir = new Vector3(0, 0, 1);

  /** Test hook: freeze the warp timeline at this time (seconds). */
  holdAt: number | null = null;
  onWarpStart?: (p: PlanetInfo) => void;
  onArrive?: (p: PlanetInfo) => void;

  private t = 0;
  private alignDur = 1;
  private q0 = new Quaternion();
  private q1 = new Quaternion();
  private from = new Vector3();
  private to = new Vector3();

  get busy() { return this.state !== 'idle'; }
  get canSkip() { return this.state === 'warping' && this.t < WARP.skipTo && warpSeen(); }
  get warpTime() { return this.state === 'warping' ? this.t : 0; }

  start(planet: PlanetInfo, ship: Ship): boolean {
    if (this.state !== 'idle' || planet === this.orbiting) return false;
    const dir = planet.position.clone().sub(ship.worldPos).normalize();
    this.velDir.copy(dir);
    this.target = planet;
    this.q0.copy(ship.quaternion);
    this.q1.copy(lookQuaternion(dir, new Vector3(0, 1, 0).applyQuaternion(ship.quaternion)));
    this.alignDur = 0.6 + (this.q0.angleTo(this.q1) / Math.PI) * 1.4;
    this.from.copy(ship.worldPos);
    // Drop out of warp at ~3 radii from the center, on the near side.
    this.to.copy(planet.position).addScaledVector(dir, -planet.params.radius * 3.0);
    this.orbiting = null;
    this.state = 'aligning';
    this.t = 0;
    return true;
  }

  skip() {
    if (this.canSkip) this.t = WARP.skipTo;
  }

  reset() {
    this.state = 'idle';
    this.target = null;
    this.orbiting = null;
    this.warp = this.flash = this.fovBoost = this.shake = 0;
  }

  update(dt: number, ship: Ship) {
    switch (this.state) {
      case 'idle': {
        this.thrust = damp(this.thrust, 0.2, 2, dt);
        this.shake = damp(this.shake, 0, 6, dt);
        this.fovBoost = damp(this.fovBoost, 0, 3, dt);
        this.flash = damp(this.flash, 0, 6, dt);
        this.warp = 0;
        break;
      }
      case 'aligning': {
        this.t += dt;
        if (this.holdAt !== null) this.t = this.alignDur;
        const k = easeInOutCubic(this.t / this.alignDur);
        ship.quaternion.slerpQuaternions(this.q0, this.q1, k);
        this.thrust = 0.2 + 0.4 * k;
        if (this.t >= this.alignDur) {
          ship.quaternion.copy(this.q1);
          this.state = 'warping';
          this.t = 0;
          this.nearOffset = 0;
          this.onWarpStart?.(this.target!);
        }
        break;
      }
      case 'warping': {
        this.t += dt;
        if (this.holdAt !== null) this.t = this.holdAt;
        const t = this.t;
        const charge = 0.22 * smoothstep(0, WARP.engage, t);
        const up = smoothstep(WARP.engage, WARP.cruiseStart, t);
        const down = smoothstep(WARP.dropOut, WARP.arrive, t);
        this.warp = clamp(charge + (1 - 0.22) * up, 0, 1) * (1 - down);

        const p = smootherstep(WARP.travelStart, WARP.travelEnd, t);
        ship.worldPos.lerpVectors(this.from, this.to, p);
        this.nearOffset += dt * this.warp * this.warp * 14_000;

        this.flash = 0.15 * flashPulse(t, WARP.engage + 0.05, 0.06, 0.15) + 0.5 * flashPulse(t, 4.12, 0.06, 0.16);
        this.fovBoost = 38 * Math.pow(this.warp, 1.3);
        this.shake = 0.6 * smoothstep(0.1, WARP.engage, t) * (1 - up) + 0.35 * this.warp + 0.8 * flashPulse(t, 4.1, 0.05, 0.25);
        this.thrust = 0.6 + 0.4 * this.warp;

        if (t >= WARP.duration) {
          ship.worldPos.copy(this.to);
          this.orbiting = this.target;
          this.target = null;
          this.state = 'idle';
          this.warp = 0;
          try { localStorage.setItem(SEEN_KEY, '1'); } catch { /* ignore */ }
          this.onArrive?.(this.orbiting!);
        }
        break;
      }
    }
  }
}
