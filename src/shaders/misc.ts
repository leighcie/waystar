import { NOISE_GLSL } from './noise';

export const nebulaBakeFragment = /* glsl */ `
${NOISE_GLSL}
uniform vec3 uColA;
uniform vec3 uColB;
uniform vec3 uColC;
uniform vec3 uBand;
uniform vec3 uOffset;
uniform float uDensity;
varying vec3 vDir;

void main() {
  vec3 d = normalize(vDir);
  vec3 p = d * 2.0 + uOffset;
  vec3 q = vec3(fbm(p, 5), fbm(p + vec3(5.2, 1.3, 2.8), 5), fbm(p + vec3(1.1, 7.7, 4.4), 5));
  float n = fbm(p + 1.6 * q, 6);
  float bandX = dot(d, uBand) + 0.12 * q.y;
  float band = exp(-pow(bandX / 0.3, 2.0));
  float cloud = smoothstep(-0.2, 0.55, n);
  float dens = cloud * (0.25 + 1.0 * band) * uDensity;

  vec3 col = mix(uColA, uColB, smoothstep(-0.3, 0.4, q.x));
  col = mix(col, uColC, smoothstep(0.25, 0.7, n) * 0.4);
  float dust = smoothstep(0.05, 0.5, fbm(p * 2.7 + 3.0 * q, 5)) * band;

  vec3 c = col * dens * 0.16 * (1.0 - 0.75 * dust);
  c += vec3(0.006, 0.007, 0.014);
  c += mix(uColA, vec3(1.0, 0.92, 0.85), 0.65) * band * 0.022 * (0.5 + 0.5 * cloud) * (1.0 - 0.6 * dust);
  gl_FragColor = vec4(c, 1.0);
}
`;

export const sunVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;

export const sunFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  #include <logdepthbuf_fragment>
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float core = 1.0 - smoothstep(0.03, 0.045, r);
  float glow = exp(-r * 10.0) * 1.4 + exp(-r * 3.5) * 0.18;
  float ang = atan(p.y, p.x);
  float rays = pow(abs(sin(ang * 3.0)), 24.0) * exp(-r * 5.0) * 0.25 + pow(abs(sin(ang * 5.0 + 0.7)), 40.0) * exp(-r * 7.0) * 0.15;
  vec3 col = uColor * (core * 40.0 + (glow + rays) * 3.0) + vec3(core * 20.0);
  col *= 1.0 - smoothstep(0.8, 1.0, r);
  gl_FragColor = vec4(col, 1.0);
}
`;

export const selectionFragment = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float px = fwidth(r);
  float ring = 1.0 - smoothstep(px * 0.75, px * 2.0, abs(r - 0.9));
  float ang = atan(p.y, p.x) / 6.28318 + 0.5;
  float ticks = step(0.55, fract(ang * 36.0 + uTime * 0.25));
  float outer = (1.0 - smoothstep(px * 0.5, px * 1.5, abs(r - 0.97))) * ticks;
  float corners = step(0.82, abs(sin(ang * 6.28318 * 2.0 - uTime * 0.6)));
  float a = (ring * (0.55 + 0.45 * corners) + outer * 0.6) * uAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor * 2.0, a);
}
`;

export const simpleVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const warpFxFragment = /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uStrength;
uniform float uFlash;
uniform vec2 uCenter;
uniform float uAspect;
uniform float uVignette;
varying vec2 vUv;

void main() {
  vec2 dir = vUv - uCenter;
  float dist = length(dir * vec2(uAspect, 1.0));
  vec3 col;
  if (uStrength > 0.001) {
    float blur = uStrength * 0.09 * smoothstep(0.05, 0.8, dist);
    float ca = uStrength * 0.014 * dist;
    col = vec3(0.0);
    for (int i = 0; i < 12; i++) {
      float s = 1.0 - blur * float(i) / 11.0;
      col.r += texture2D(tDiffuse, uCenter + dir * (s + ca)).r;
      col.g += texture2D(tDiffuse, uCenter + dir * s).g;
      col.b += texture2D(tDiffuse, uCenter + dir * (s - ca)).b;
    }
    col /= 12.0;
  } else {
    col = texture2D(tDiffuse, vUv).rgb;
  }
  col += uFlash * vec3(0.8, 0.9, 1.0) * 1.6;
  vec2 v = (vUv - 0.5) * vec2(uAspect, 1.0);
  float vig = 1.0 - smoothstep(0.45, 1.25, length(v));
  col *= mix(1.0, vig, uVignette);
  gl_FragColor = vec4(col, 1.0);
}
`;
