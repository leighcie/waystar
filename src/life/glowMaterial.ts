import { DoubleSide, MeshStandardMaterial } from 'three';

/**
 * Flat-shaded, vertex-colored standard material whose per-vertex `aGlow`
 * attribute emits light, brighter at night (`material.userData.night.value`).
 * Used for buildings (lit windows, lanterns), villagers and the player.
 */
export function glowMaterial(opts: { doubleSide?: boolean; roughness?: number } = {}): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: opts.roughness ?? 0.85, metalness: 0.02 });
  if (opts.doubleSide) m.side = DoubleSide;
  m.userData.night = { value: 0 };
  m.onBeforeCompile = (s) => {
    s.uniforms.uNight = m.userData.night;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aGlow;\nvarying float vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlow;\nuniform float uNight;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * vGlow * (0.25 + 1.6 * uNight);');
  };
  return m;
}
