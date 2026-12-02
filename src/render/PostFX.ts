import { HalfFloatType, PerspectiveCamera, Scene, Vector2, WebGLRenderer, WebGLRenderTarget } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { simpleVertex, warpFxFragment } from '../shaders/misc';

/** Render → Bloom → Warp (radial blur, chromatic aberration, flash, vignette) → tone map. */
export class PostFX {
  readonly composer: EffectComposer;
  readonly bloom: UnrealBloomPass;
  readonly warp: ShaderPass;
  readonly fxaa: ShaderPass;
  private size = { w: 1, h: 1, pr: 1 };

  constructor(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera) {
    const size = renderer.getDrawingBufferSize(new Vector2());
    const rt = new WebGLRenderTarget(size.x, size.y, { type: HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(new Vector2(size.x, size.y), 0.55, 0.5, 0.82);
    this.composer.addPass(this.bloom);
    this.warp = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        uStrength: { value: 0 },
        uFlash: { value: 0 },
        uCenter: { value: new Vector2(0.5, 0.5) },
        uAspect: { value: 1 },
        uVignette: { value: 0.55 },
      },
      vertexShader: simpleVertex,
      fragmentShader: warpFxFragment,
    });
    this.composer.addPass(this.warp);
    this.composer.addPass(new OutputPass());
    // Cheap fallback anti-aliasing when MSAA is turned off for performance.
    this.fxaa = new ShaderPass(FXAAShader);
    this.fxaa.enabled = false;
    this.composer.addPass(this.fxaa);
  }

  /** 4 = hardware MSAA (best, costly on integrated GPUs); 0 = FXAA post-pass instead. */
  setAntialias(samples: number) {
    const c = this.composer;
    if (c.renderTarget1.samples === samples) return;
    c.renderTarget1.samples = samples;
    c.renderTarget2.samples = samples;
    c.renderTarget1.dispose();
    c.renderTarget2.dispose();
    this.fxaa.enabled = samples === 0;
    this.updateFxaa();
  }

  private updateFxaa() {
    const { w, h, pr } = this.size;
    this.fxaa.material.uniforms.resolution.value.set(1 / (w * pr), 1 / (h * pr));
  }

  setSize(w: number, h: number, pixelRatio: number) {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(w, h);
    this.size = { w, h, pr: pixelRatio };
    this.updateFxaa();
    this.warp.uniforms.uAspect.value = w / h;
  }

  set bloomEnabled(v: boolean) { this.bloom.enabled = v; }
  get bloomEnabled() { return this.bloom.enabled; }

  setWarp(strength: number, flash: number, center: Vector2) {
    this.warp.uniforms.uStrength.value = strength;
    this.warp.uniforms.uFlash.value = flash;
    this.warp.uniforms.uCenter.value.copy(center);
  }

  render(dt: number) {
    this.composer.render(dt);
  }
}
