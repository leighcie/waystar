import {
  AdditiveBlending, BufferAttribute, Color, InstancedBufferAttribute, InstancedBufferGeometry, Mesh,
  ShaderMaterial, Vector2, Vector3,
} from 'three';
import { Rng } from '../core/rng';
import { kelvinToColor } from '../core/color';
import { starFragment, starVertex } from '../shaders/stars';

export interface StarfieldOptions {
  count: number;
  near: boolean;
  /** Far: angular stretch factor (0..1). Near: streak length in meters. */
  streak: number;
  boxSize?: number;
  brightness?: number;
}

function quadGeometry(): InstancedBufferGeometry {
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 2, 1, 3]);
  return g;
}

/** A GPU star layer (instanced streak quads). See shaders/stars.ts. */
export class Starfield {
  readonly mesh: Mesh;
  readonly material: ShaderMaterial;
  private geometry: InstancedBufferGeometry;

  constructor(rng: Rng, opts: StarfieldOptions, bandNormal?: Vector3) {
    const n = opts.count;
    const dirs = new Float32Array(n * 3);
    const colors = new Float32Array(n * 3);
    const sizes = new Float32Array(n);
    const phases = new Float32Array(n);
    const box = opts.boxSize ?? 5000;

    // Basis for the galactic band so far stars cluster along it, matching the nebula.
    const bn = bandNormal ?? new Vector3(0, 1, 0);
    const e1 = new Vector3().crossVectors(bn, Math.abs(bn.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)).normalize();
    const e2 = new Vector3().crossVectors(bn, e1);
    const v = new Vector3();
    const c = new Color();

    for (let i = 0; i < n; i++) {
      if (opts.near) {
        v.set(rng.range(-0.5, 0.5), rng.range(-0.5, 0.5), rng.range(-0.5, 0.5)).multiplyScalar(box);
        c.setRGB(0.75, 0.85, 1.0).multiplyScalar(rng.range(0.8, 1.8));
        sizes[i] = rng.range(1.4, 2.6);
      } else {
        if (rng.chance(0.45)) {
          const az = rng.range(0, Math.PI * 2);
          const lat = rng.normal() * 0.17;
          v.copy(e1).multiplyScalar(Math.cos(az) * Math.cos(lat))
            .addScaledVector(e2, Math.sin(az) * Math.cos(lat))
            .addScaledVector(bn, Math.sin(lat)).normalize();
        } else {
          const z = rng.range(-1, 1);
          const phi = rng.range(0, Math.PI * 2);
          const r = Math.sqrt(1 - z * z);
          v.set(r * Math.cos(phi), z, r * Math.sin(phi));
        }
        const giant = rng.chance(0.015);
        const b = giant ? 1 : Math.pow(rng.next(), 4);
        const kelvin = rng.chance(0.5) ? rng.range(3000, 6500) : rng.range(6500, 14000);
        c.copy(kelvinToColor(kelvin)).multiplyScalar(0.35 + 2.6 * b + (giant ? 2.5 : 0));
        sizes[i] = 1.0 + 2.2 * b + (giant ? 1.2 : 0);
      }
      dirs.set([v.x, v.y, v.z], i * 3);
      colors.set([c.r, c.g, c.b], i * 3);
      phases[i] = rng.next();
    }

    this.geometry = quadGeometry();
    this.geometry.instanceCount = n;
    this.geometry.setAttribute('aDir', new InstancedBufferAttribute(dirs, 3));
    this.geometry.setAttribute('aColor', new InstancedBufferAttribute(colors, 3));
    this.geometry.setAttribute('aSize', new InstancedBufferAttribute(sizes, 1));
    this.geometry.setAttribute('aPhase', new InstancedBufferAttribute(phases, 1));

    this.material = new ShaderMaterial({
      vertexShader: starVertex,
      fragmentShader: starFragment,
      defines: opts.near ? { NEAR_FIELD: '' } : {},
      uniforms: {
        uResolution: { value: new Vector2(1, 1) },
        uPixelRatio: { value: 1 },
        uVelDir: { value: new Vector3(0, 0, 1) },
        uWarp: { value: 0 },
        uStreak: { value: opts.streak },
        uTime: { value: 0 },
        uBoxSize: { value: box },
        uOffset: { value: 0 },
        uBrightness: { value: opts.brightness ?? 1 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: AdditiveBlending,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
  }

  setResolution(w: number, h: number, pixelRatio: number) {
    this.material.uniforms.uResolution.value.set(w, h);
    this.material.uniforms.uPixelRatio.value = pixelRatio;
  }

  update(time: number, velDir: Vector3, warp: number, offset = 0) {
    const u = this.material.uniforms;
    u.uTime.value = time;
    u.uVelDir.value.copy(velDir);
    u.uWarp.value = warp;
    u.uOffset.value = offset;
    this.mesh.visible = !(this.material.defines.NEAR_FIELD !== undefined && warp < 0.001);
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}
