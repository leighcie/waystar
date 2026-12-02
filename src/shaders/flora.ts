import { SHADE_COMMON } from './terrain';

/**
 * Instanced vegetation. Faceted vertex-colored meshes, wind sway that grows with
 * height, a distance fade (shrink) at the edge of the populated area, optional
 * floating (spores), and night glow. Lighting/haze match the terrain shader.
 */
export const floraVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute float aGlow;
uniform float uTime;
uniform float uSway;
uniform float uFloat;
uniform float uFadeStart;
uniform float uFadeEnd;
varying vec3 vColor;
varying float vGlow;
varying vec3 vNormalW;
varying vec3 vWorldPos;
varying vec3 vUpW;

void main() {
  mat4 im = instanceMatrix;
  vec4 originW = modelMatrix * im * vec4(0.0, 0.0, 0.0, 1.0);
  float dist = length(originW.xyz - cameraPosition);
  float fade = 1.0 - smoothstep(uFadeStart, uFadeEnd, dist);
  // Phase from the instance's (anchor-relative) position: stable while flying.
  float phase = dot(im[3].xyz, vec3(0.13, 0.11, 0.17));
  vec3 p = position * fade;
  float h = max(position.y, 0.0);
  float sway = uSway * h * h;
  p.x += sin(uTime * 1.7 + phase) * sway;
  p.z += cos(uTime * 1.3 + phase * 1.3) * sway * 0.6;
  p.y += uFloat * (1.2 + sin(uTime * 0.7 + phase * 3.0) * 0.8);
  p.x += uFloat * sin(uTime * 0.4 + phase * 2.0) * 0.6;
  vec4 wp = modelMatrix * im * vec4(p, 1.0);
  vWorldPos = wp.xyz;
  mat3 nm = mat3(modelMatrix * im);
  vNormalW = normalize(nm * normal);
  vUpW = normalize(nm * vec3(0.0, 1.0, 0.0));
  vColor = color;
  #ifdef USE_INSTANCING_COLOR
  vColor *= instanceColor;
  #endif
  vGlow = aGlow;
  gl_Position = projectionMatrix * viewMatrix * wp;
  #include <logdepthbuf_vertex>
}
`;

export const floraFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
varying vec3 vColor;
varying float vGlow;
varying vec3 vNormalW;
varying vec3 vWorldPos;
varying vec3 vUpW;
${SHADE_COMMON}

void main() {
  #include <logdepthbuf_fragment>
  vec3 N = normalize(vNormalW);
  if (!gl_FrontFacing) N = -N;
  vec3 up = normalize(vUpW);
  float terminator = smoothstep(-0.12, 0.22, dot(up, uSunDir));
  float diff = clamp(dot(N, uSunDir) * 0.7 + 0.3, 0.0, 1.0);
  vec3 col = vColor * uSunColor * diff * terminator;
  float sky = smoothstep(-0.2, 0.3, dot(up, uSunDir));
  col += vColor * uAtmoColor * (0.05 + 0.22 * uInside) * sky * min(uAtmoDensity, 1.2) * (0.6 + 0.4 * dot(N, up));
  col += vColor * uAtmoColor * 0.015;
  col += vColor * vec3(0.07, 0.09, 0.14) * (1.0 - terminator) * uInside;
  float night = 1.0 - terminator;
  col += vColor * vGlow * (0.15 + 1.1 * night);
  float dist = length(vWorldPos - cameraPosition);
  gl_FragColor = vec4(applyHaze(col, up, dist, terminator), 1.0);
}
`;
