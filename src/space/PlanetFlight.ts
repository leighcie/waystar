import { Quaternion, Vector3 } from 'three';
import { clamp, damp, easeInOutCubic, smoothstep } from '../core/math';
import type { PlanetBody } from './PlanetBody';
import type { Ship } from './Ship';
import { lookQuaternion } from './Travel';

export type FlightMode = 'free' | 'orbit' | 'descending' | 'landed' | 'hover' | 'ascending';

/** Height of the ship's center above the ground when parked. */
export const LANDED_CLEARANCE = 2.2;

interface Path {
  kind: 'descent' | 'settle' | 'ascent';
  t: number;
  duration: number;
  d0: Vector3;
  d1: Vector3;
  a0: number;
  a1: number;
  /** Direction of travel at the end of the path (tangent). */
  heading: Vector3;
}

function slerpDir(a: Vector3, b: Vector3, t: number, out = new Vector3()): Vector3 {
  const dot = clamp(a.dot(b), -1, 1);
  const th = Math.acos(dot);
  if (th < 1e-6) return out.copy(a);
  const s = Math.sin(th);
  return out.copy(a).multiplyScalar(Math.sin((1 - t) * th) / s).addScaledVector(b, Math.sin(t * th) / s).normalize();
}

function anyTangent(d: Vector3): Vector3 {
  const up = Math.abs(d.y) < 0.95 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
  return up.sub(d.clone().multiplyScalar(up.dot(d))).normalize();
}

/** Projects v onto the tangent plane at d. */
function tangent(v: Vector3, d: Vector3, out = new Vector3()): Vector3 {
  return out.copy(v).addScaledVector(d, -v.dot(d));
}

/**
 * Flight near a planet, done in the planet's rotating frame so the ship stays
 * put relative to the ground while the world spins. Owns the automated
 * descent/ascent "cinematics" and a simple hover-flight mode for exploring.
 */
export class PlanetFlight {
  mode: FlightMode = 'free';
  body: PlanetBody | null = null;
  readonly localPos = new Vector3();
  readonly localQuat = new Quaternion();
  altitude = Infinity;
  speed = 0;
  shake = 0;

  onLanded?: () => void;
  onOrbit?: () => void;

  private path: Path | null = null;
  private heading = new Vector3(0, 0, 1);
  private fwdVel = 0;
  private vertVel = 0;
  private bank = 0;
  private prevPos = new Vector3();
  private tmpA = new Vector3();
  private tmpB = new Vector3();
  private tmpQ = new Quaternion();

  get attached() { return this.body !== null; }
  get busy() { return this.mode === 'descending' || this.mode === 'ascending'; }
  get onSurface() { return this.mode === 'landed' || this.mode === 'hover' || this.mode === 'descending' || this.mode === 'ascending'; }

  attach(body: PlanetBody, ship: Ship) {
    this.body = body;
    this.localPos.subVectors(ship.worldPos, body.info.position).applyQuaternion(body.inverseRotation);
    this.localQuat.copy(body.inverseRotation).multiply(ship.quaternion);
    this.prevPos.copy(this.localPos);
    this.mode = 'orbit';
  }

  detach() {
    this.body = null;
    this.mode = 'free';
    this.path = null;
    this.altitude = Infinity;
  }

  private ground(dir: Vector3): number {
    return Math.max(0, this.body!.elevationAt(dir));
  }

  /** Terrain normal (planet frame) from three height samples ~4 m apart. */
  private groundNormal(dir: Vector3): Vector3 {
    const body = this.body!;
    const R = body.radius;
    const t1 = anyTangent(dir);
    const t2 = new Vector3().crossVectors(dir, t1);
    const eps = 4 / R;
    const p0 = dir.clone().multiplyScalar(R + this.ground(dir));
    const d1 = dir.clone().addScaledVector(t1, eps).normalize();
    const d2 = dir.clone().addScaledVector(t2, eps).normalize();
    const p1 = d1.multiplyScalar(R + this.ground(d1)).sub(p0);
    const p2 = d2.multiplyScalar(R + this.ground(d2)).sub(p0);
    const n = new Vector3().crossVectors(p1, p2).normalize();
    return n.dot(dir) < 0 ? n.negate() : n;
  }

  /** Picks a dry, gentle spot near the sunlit side of the point under the ship. */
  private pickSite(from: Vector3, sunLocal: Vector3): Vector3 {
    const body = this.body!;
    // Land in daylight: within ~40° of the point under the sun, as close to the ship as possible.
    const ang = from.angleTo(sunLocal);
    const base = ang > 0.7 ? slerpDir(from, sunLocal, (ang - 0.7) / ang) : from.clone();
    const t1 = anyTangent(base);
    const t2 = new Vector3().crossVectors(base, t1);
    const probe = new Vector3();
    const step = 25 / body.radius;
    for (let k = 0; k < 160; k++) {
      const ang = k * 2.39996; // golden-angle spiral
      const r = Math.sqrt(k) * 0.012;
      const cand = base.clone().addScaledVector(t1, Math.cos(ang) * r).addScaledVector(t2, Math.sin(ang) * r).normalize();
      const e = body.elevationAt(cand);
      if (e < 3) continue;
      const ex = body.elevationAt(probe.copy(cand).addScaledVector(t1, step).normalize());
      const ey = body.elevationAt(probe.copy(cand).addScaledVector(t2, step).normalize());
      if (Math.abs(ex - e) < 6 && Math.abs(ey - e) < 6) return cand;
    }
    return base;
  }

  /** @param prefer planet-local unit direction to land at (e.g. next to a village). */
  land(sunWorld: Vector3, prefer?: Vector3) {
    const body = this.body;
    if (!body) return;
    const R = body.radius;
    const d0 = this.localPos.clone().normalize();
    if (this.mode === 'hover') {
      const a0 = this.localPos.length() - R - this.ground(d0);
      this.path = {
        kind: 'settle', t: 0, duration: clamp(a0 / 15, 1.2, 6), d0, d1: d0.clone(),
        a0, a1: LANDED_CLEARANCE, heading: this.heading.clone(),
      };
      this.mode = 'descending';
      return;
    }
    if (this.mode !== 'orbit') return;
    const sunLocal = sunWorld.clone().applyQuaternion(body.inverseRotation);
    const site = prefer ? prefer.clone().normalize() : this.pickSite(d0, sunLocal);
    const cos = d0.dot(site);
    const heading = site.clone().multiplyScalar(cos).sub(d0);
    if (heading.lengthSq() < 1e-8) heading.copy(anyTangent(site));
    heading.normalize();
    this.path = {
      kind: 'descent', t: 0, duration: 17, d0, d1: site,
      a0: this.localPos.length() - R, a1: LANDED_CLEARANCE, heading,
    };
    this.mode = 'descending';
  }

  takeOff() {
    const body = this.body;
    if (!body || (this.mode !== 'landed' && this.mode !== 'hover')) return;
    const R = body.radius;
    const d0 = this.localPos.clone().normalize();
    const h = tangent(this.heading, d0).normalize();
    const d1 = d0.clone().multiplyScalar(Math.cos(0.4)).addScaledVector(h, Math.sin(0.4)).normalize();
    this.path = {
      kind: 'ascent', t: 0, duration: 13, d0, d1,
      a0: this.localPos.length() - R - this.ground(d0), a1: 2 * R, heading: h,
    };
    this.mode = 'ascending';
  }

  toggleHover() {
    if (this.mode === 'landed') {
      this.mode = 'hover';
      this.vertVel = 6;
      this.fwdVel = 0;
    } else if (this.mode === 'hover') {
      this.land(new Vector3());
    }
  }

  /** Position on a path at normalized time u (planet-local). */
  private pathPos(p: Path, u: number, out: Vector3): Vector3 {
    let dir: Vector3, alt: number;
    switch (p.kind) {
      case 'descent':
        dir = slerpDir(p.d0, p.d1, easeInOutCubic(Math.min(1, u / 0.78)), this.tmpB);
        alt = p.a1 + (p.a0 - p.a1) * Math.pow(1 - u, 3);
        break;
      case 'settle':
        dir = this.tmpB.copy(p.d0);
        alt = p.a1 + (p.a0 - p.a1) * (1 - easeInOutCubic(u));
        break;
      case 'ascent':
        dir = slerpDir(p.d0, p.d1, smoothstep(0.08, 1, u), this.tmpB);
        alt = p.a0 + (p.a1 - p.a0) * Math.pow(u, 2.4);
        break;
    }
    const groundW = p.kind === 'ascent' ? 1 - smoothstep(0.6, 1, u) : 1;
    return out.copy(dir).multiplyScalar(this.body!.radius + this.ground(dir) * groundW + alt);
  }

  update(dt: number, keys: Set<string>) {
    const body = this.body;
    if (!body) return;
    const R = body.radius;
    this.shake = damp(this.shake, 0, 4, dt);

    if (this.path && (this.mode === 'descending' || this.mode === 'ascending')) {
      const p = this.path;
      p.t += dt;
      const u = clamp(p.t / p.duration, 0, 1);
      this.pathPos(p, u, this.localPos);
      const ahead = this.pathPos(p, Math.min(1, u + 0.004), this.tmpA);
      const dir = this.tmpB.copy(this.localPos).normalize();

      // Heading toward the destination, pitched by the climb/descent rate.
      const vel = ahead.sub(this.localPos);
      const vrad = vel.dot(dir);
      const vtan = tangent(vel, dir).length();
      let h = tangent(p.kind === 'ascent' ? p.d1 : p.d1, dir);
      if (h.lengthSq() < 1e-10) h = tangent(p.heading, dir);
      if (h.lengthSq() < 1e-10) h = anyTangent(dir);
      h.normalize();
      if (p.kind !== 'ascent' && u > 0.85) h = tangent(p.heading, dir).normalize();
      this.heading.copy(h);
      const pitch = clamp(vrad / Math.max(vtan, 1e-6), p.kind === 'ascent' ? -0.2 : -1.2, p.kind === 'ascent' ? 1.6 : 0.6);
      const fwd = h.clone().addScaledVector(dir, pitch).normalize();
      let up = dir.clone();
      if (p.kind === 'ascent') {
        // Finish facing the planet, like arriving from warp.
        const w = smoothstep(0.72, 1, u);
        fwd.lerp(dir.clone().negate(), w).normalize();
        up.lerp(h, w).normalize();
      }
      this.tmpQ.copy(lookQuaternion(fwd, up));
      this.localQuat.slerp(this.tmpQ, 1 - Math.exp(-5 * dt));

      // A little buffeting while punching through the atmosphere.
      const r = this.localPos.length();
      const inAtmo = r < body.atmosphereRadius && r > R + 200;
      if (inAtmo && p.kind === 'descent') this.shake = Math.max(this.shake, 0.25 * smoothstep(body.atmosphereRadius, body.atmosphereRadius - 800, r));

      if (u >= 1) {
        this.path = null;
        if (p.kind === 'ascent') {
          this.mode = 'orbit';
          this.onOrbit?.();
        } else {
          this.mode = 'landed';
          this.fwdVel = this.vertVel = 0;
          this.onLanded?.();
        }
      }
    } else if (this.mode === 'hover') {
      this.updateHover(dt, keys);
    } else if (this.mode === 'landed') {
      const dir = this.tmpB.copy(this.localPos).normalize();
      const h = tangent(this.heading, dir);
      if (h.lengthSq() < 1e-10) h.copy(anyTangent(dir));
      this.heading.copy(h.normalize());
      this.localPos.copy(dir).multiplyScalar(R + this.ground(dir) + LANDED_CLEARANCE);
      // Sit flush with the slope: up follows the ground normal (mostly).
      const up = this.groundNormal(dir).lerp(dir, 0.2).normalize();
      const fwd = tangent(this.heading, up).normalize();
      this.localQuat.slerp(lookQuaternion(fwd, up), 1 - Math.exp(-4 * dt));
    }

    const dirNow = this.tmpB.copy(this.localPos).normalize();
    this.altitude = this.localPos.length() - R - this.ground(dirNow);
    this.speed = dt > 0 ? this.prevPos.distanceTo(this.localPos) / dt : 0;
    this.prevPos.copy(this.localPos);
  }

  private updateHover(dt: number, keys: Set<string>) {
    const body = this.body!;
    const R = body.radius;
    const dir = this.tmpB.copy(this.localPos).normalize();
    const alt = this.localPos.length() - R - this.ground(dir);
    const boost = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 2.5 : 1;
    // Speed scales with altitude (low = precise, high = cover ground), capped so the
    // terrain streaming can keep detail ahead of the ship.
    const maxSpeed = clamp(alt * 0.35 + 25, 25, 900) * boost;
    const fwdIn = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    const turnIn = (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) - (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0);
    const vertIn = (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0);

    this.fwdVel = damp(this.fwdVel, fwdIn * maxSpeed, 1.6, dt);
    this.vertVel = damp(this.vertVel, vertIn * clamp(alt * 0.5 + 12, 12, 1500) * boost, 3, dt);
    this.bank = damp(this.bank, -turnIn * 0.35 * Math.min(1, Math.abs(this.fwdVel) / 40 + 0.3), 4, dt);

    let h = tangent(this.heading, dir);
    if (h.lengthSq() < 1e-10) h = anyTangent(dir);
    h.normalize();
    const yaw = turnIn * 1.1 * dt;
    const side = new Vector3().crossVectors(dir, h);
    h.multiplyScalar(Math.cos(yaw)).addScaledVector(side, Math.sin(yaw)).normalize();
    this.heading.copy(h);

    this.localPos.addScaledVector(h, this.fwdVel * dt).addScaledVector(dir, this.vertVel * dt);
    const nd = this.tmpA.copy(this.localPos).normalize();
    const minR = R + this.ground(nd) + LANDED_CLEARANCE + 0.3;
    if (this.localPos.length() < minR) {
      this.localPos.copy(nd).multiplyScalar(minR);
      this.vertVel = Math.max(0, this.vertVel);
    }
    const maxR = body.atmosphereRadius * 1.6;
    if (this.localPos.length() > maxR) this.localPos.copy(nd).multiplyScalar(maxR);

    const pitch = clamp(this.vertVel / Math.max(Math.abs(this.fwdVel), 30), -0.35, 0.35);
    const fwd = h.clone().addScaledVector(nd, pitch).normalize();
    const q = lookQuaternion(fwd, nd);
    q.multiply(this.tmpQ.setFromAxisAngle(new Vector3(0, 0, 1), this.bank));
    this.localQuat.slerp(q, 1 - Math.exp(-6 * dt));
  }

  /** Writes the planet-local state into the ship's galaxy-space transform. */
  apply(ship: Ship) {
    const body = this.body;
    if (!body) return;
    ship.worldPos.copy(this.localPos).applyQuaternion(body.rotation).add(body.info.position);
    ship.quaternion.copy(body.rotation).multiply(this.localQuat);
  }
}
