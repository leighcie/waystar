import {
  AdditiveBlending, Color, Mesh, PerspectiveCamera, PlaneGeometry, ShaderMaterial, Vector3,
  WebGLCubeRenderTarget, WebGLRenderer,
} from 'three';
import type { NebulaParams } from '../galaxy/Galaxy';
import { bakeCube } from '../render/bakeCube';
import { nebulaBakeFragment, sunFragment, sunVertex } from '../shaders/misc';

/** Bakes the noise nebula + galactic band into a cube map used as scene.background. */
export function bakeNebula(renderer: WebGLRenderer, n: NebulaParams, size: number): WebGLCubeRenderTarget {
  return bakeCube(renderer, nebulaBakeFragment, {
    uColA: { value: n.colorA },
    uColB: { value: n.colorB },
    uColC: { value: n.colorC },
    uBand: { value: n.bandNormal },
    uOffset: { value: new Vector3(...n.offset) },
    uDensity: { value: n.density },
  }, size);
}

const SUN_DISTANCE = 1_000_000;

/** The sector's star: a camera-facing glow billboard placed "at infinity". */
export class Sun {
  readonly mesh: Mesh;
  private material: ShaderMaterial;

  constructor(color: Color, readonly direction: Vector3) {
    this.material = new ShaderMaterial({
      vertexShader: sunVertex,
      fragmentShader: sunFragment,
      uniforms: { uColor: { value: color } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    this.mesh = new Mesh(new PlaneGeometry(2, 2), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.scale.setScalar(SUN_DISTANCE * 0.32);
  }

  update(camera: PerspectiveCamera) {
    this.mesh.position.copy(camera.position).addScaledVector(this.direction, SUN_DISTANCE);
    this.mesh.quaternion.copy(camera.quaternion);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
