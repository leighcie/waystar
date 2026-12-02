import { PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { clamp, damp } from '../core/math';

const ZERO = new Vector3();
const REST_YAW = 0.38;
const REST_PITCH = 0.16;
const COURSE_YAW = 0;
const COURSE_PITCH = 0.12;

/**
 * Third-person chase camera, orbiting in the ship's local frame. Drag to look
 * around in every direction; it eases back behind the ship when a course is set.
 */
export class ShipCamera {
  yaw = REST_YAW;
  pitch = REST_PITCH;
  distance = 34;
  baseFov = 60;
  fovBoost = 0;
  shake = 0;
  recentering = false;
  minDistance = 14;
  maxDistance = 160;
  firstPerson = false;
  private targetYaw = COURSE_YAW;
  private targetPitch = COURSE_PITCH;

  private local = new Vector3();
  private look = new Vector3();
  private up = new Vector3();

  /** Ease the view to the chase position (behind the ship). */
  recenter() {
    this.frame(COURSE_YAW, COURSE_PITCH);
  }

  /** Ease the view to a given yaw/pitch around the ship. */
  frame(yaw: number, pitch: number) {
    this.targetYaw = yaw;
    this.targetPitch = pitch;
    this.recentering = true;
  }

  drag(dx: number, dy: number) {
    this.recentering = false;
    this.yaw -= dx * 0.005;
    this.pitch = clamp(this.pitch + dy * 0.005, -1.4, 1.4);
  }

  zoom(deltaY: number) {
    this.distance = clamp(this.distance * Math.exp(deltaY * 0.001), this.minDistance, this.maxDistance);
  }

  /** @param clamp optional hook that may move the camera (e.g. keep it above the ground). */
  /**
   * @param shipQuat frame the camera orbits in (ship, or the walker's local frame)
   * @param opts center (default origin), lift above it, look-at height, eye height (first person)
   */
  update(
    dt: number, time: number, camera: PerspectiveCamera, shipQuat: Quaternion, clamp?: (pos: Vector3) => void,
    opts: { center?: Vector3; lift?: number; lookHeight?: number; eye?: number } = {},
  ) {
    if (this.recentering) {
      // Shortest way around in yaw.
      const twoPi = Math.PI * 2;
      this.yaw = ((((this.yaw + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI;
      this.yaw = damp(this.yaw, this.targetYaw, 3, dt);
      this.pitch = damp(this.pitch, this.targetPitch, 3, dt);
    }

    const cp = Math.cos(this.pitch);
    const center = opts.center ?? ZERO;
    if (this.firstPerson) {
      // Eye at head height, looking along the (yaw, pitch) direction.
      const eye = this.up.set(0, opts.eye ?? 1.65, 0).applyQuaternion(shipQuat).add(center);
      camera.position.copy(eye);
      camera.up.set(0, 1, 0).applyQuaternion(shipQuat);
      const dir = this.local.set(-Math.sin(this.yaw) * cp, -Math.sin(this.pitch), Math.cos(this.yaw) * cp).applyQuaternion(shipQuat);
      camera.lookAt(this.look.copy(eye).add(dir));
    } else {
      this.local.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp)
        .multiplyScalar(this.distance)
        .add(this.up.set(0, opts.lift ?? 2.5, 0))
        .applyQuaternion(shipQuat)
        .add(center);
      camera.position.copy(this.local);
      clamp?.(camera.position);
      camera.up.set(0, 1, 0).applyQuaternion(shipQuat);
      camera.lookAt(this.look.set(0, opts.lookHeight ?? 2.2, 0).applyQuaternion(shipQuat).add(center));
    }

    if (this.shake > 0.0001) {
      const s = this.shake * 0.012;
      camera.rotateX(s * (Math.sin(time * 37.1) + 0.6 * Math.sin(time * 61.7 + 1.3)));
      camera.rotateY(s * (Math.sin(time * 41.3 + 2.1) + 0.6 * Math.sin(time * 57.9)));
      camera.rotateZ(s * 0.5 * Math.sin(time * 29.3 + 0.4));
    }

    const fov = this.baseFov + this.fovBoost;
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
  }

  rest() {
    this.recentering = false;
  }
}
