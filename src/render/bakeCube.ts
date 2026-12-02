import {
  BackSide, BoxGeometry, CubeCamera, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Mesh,
  NoBlending, Scene, ShaderMaterial, TextureDataType, WebGLCubeRenderTarget, WebGLRenderer,
} from 'three';
import { bakeVertex } from '../shaders/planet';

type Uniforms = Record<string, { value: unknown }>;

/**
 * One material per bake shader, kept alive for the whole session: disposing it
 * would release the compiled GPU program, and recompiling the big noise shaders
 * costs far more than the bake itself.
 */
const materials = new Map<string, ShaderMaterial>();
let geometry: BoxGeometry | null = null;

function materialFor(fragmentShader: string, uniforms: Uniforms): ShaderMaterial {
  let m = materials.get(fragmentShader);
  if (!m) {
    m = new ShaderMaterial({
      vertexShader: bakeVertex,
      fragmentShader,
      uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, u]) => [k, { value: u.value }])),
      side: BackSide,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
    });
    materials.set(fragmentShader, m);
  } else {
    for (const [k, u] of Object.entries(uniforms)) {
      if (m.uniforms[k]) m.uniforms[k].value = u.value;
      else m.uniforms[k] = { value: u.value };
    }
  }
  return m;
}

/**
 * Renders a direction-based fragment shader into a cube map once.
 * Sampling the result with textureCube(tex, dir) returns the shader's value for dir.
 */
export function bakeCube(
  renderer: WebGLRenderer,
  fragmentShader: string,
  uniforms: Uniforms,
  size: number,
  type: TextureDataType = HalfFloatType,
): WebGLCubeRenderTarget {
  const rt = new WebGLCubeRenderTarget(size, {
    type,
    generateMipmaps: true,
    minFilter: LinearMipmapLinearFilter,
    magFilter: LinearFilter,
  });
  geometry ??= new BoxGeometry(2, 2, 2);
  const scene = new Scene();
  scene.add(new Mesh(geometry, materialFor(fragmentShader, uniforms)));
  const cam = new CubeCamera(0.1, 10, rt);
  scene.add(cam);
  cam.update(renderer, scene);
  return rt;
}

/**
 * Compiles bake shaders ahead of time using the parallel-compile extension where
 * available, so the (slow, one-off) driver compilation overlaps other loading work.
 */
export async function prewarmBakes(renderer: WebGLRenderer, shaders: { fragmentShader: string; uniforms: Uniforms }[]) {
  geometry ??= new BoxGeometry(2, 2, 2);
  const scene = new Scene();
  for (const s of shaders) scene.add(new Mesh(geometry, materialFor(s.fragmentShader, s.uniforms)));
  const cam = new CubeCamera(0.1, 10, new WebGLCubeRenderTarget(4));
  await renderer.compileAsync(scene, cam.children[0] as unknown as import('three').Camera);
  cam.renderTarget.dispose();
}
