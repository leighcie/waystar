import { Color, Mesh, PerspectiveCamera, PlaneGeometry, ShaderMaterial } from 'three';
import { damp } from '../core/math';
import { selectionFragment, simpleVertex } from '../shaders/misc';
import type { PlanetBody } from './PlanetBody';

const HOVER = new Color(0.55, 0.95, 1.0);
const COURSE = new Color(1.0, 0.62, 0.3);

/** Animated scanner ring that hugs a planet's silhouette (min size for distant worlds). */
export class SelectionRing {
  readonly mesh: Mesh;
  private material: ShaderMaterial;
  private alpha = 0;
  private body: PlanetBody | null = null;

  constructor() {
    this.material = new ShaderMaterial({
      vertexShader: simpleVertex,
      fragmentShader: selectionFragment,
      uniforms: {
        uTime: { value: 0 },
        uAlpha: { value: 0 },
        uColor: { value: HOVER.clone() },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.mesh = new Mesh(new PlaneGeometry(2, 2), this.material);
    this.mesh.renderOrder = 100;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** Radius in world units that the ring should occupy around `body` (min 26 css px). */
  static ringRadius(body: PlanetBody, camera: PerspectiveCamera, cssHeight: number): number {
    const dist = camera.position.distanceTo(body.group.position);
    const worldPerPx = (2 * dist * Math.tan((camera.fov * Math.PI) / 360)) / cssHeight;
    return Math.max(body.atmosphereRadius * 1.08, 26 * worldPerPx);
  }

  update(dt: number, time: number, camera: PerspectiveCamera, target: PlanetBody | null, isCourse: boolean, cssHeight: number) {
    if (target) this.body = target;
    this.alpha = damp(this.alpha, target ? 1 : 0, 10, dt);
    const u = this.material.uniforms;
    u.uTime.value = time;
    u.uAlpha.value = this.alpha;
    u.uColor.value.lerp(isCourse ? COURSE : HOVER, 1 - Math.exp(-8 * dt));
    this.mesh.visible = this.alpha > 0.01 && this.body !== null;
    if (!this.mesh.visible || !this.body) return;
    this.mesh.position.copy(this.body.group.position);
    this.mesh.quaternion.copy(camera.quaternion);
    this.mesh.scale.setScalar(SelectionRing.ringRadius(this.body, camera, cssHeight) / 0.9);
  }

  forget(body: PlanetBody) {
    if (this.body === body) { this.body = null; this.alpha = 0; this.mesh.visible = false; }
  }
}
