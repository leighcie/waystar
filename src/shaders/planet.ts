import { NOISE_GLSL } from './noise';

/** Shared vertex shader for cube-map bakes: a unit box seen from its center. */
export const bakeVertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/**
 * Surface bake: RGB = three detail-noise fields (used to wobble climate/biome
 * borders and vary color), A = macro height above sea (0 = ocean). The macro
 * height formula must stay identical to terrain/heightfield.ts.
 */
export const surfaceBakeFragment = /* glsl */ `
${NOISE_GLSL}
uniform vec3 uOffset;
uniform float uSea;
uniform float uGeo;
varying vec3 vDir;

void main() {
  vec3 d = normalize(vDir);
  vec3 p = d * 1.6 + uOffset;
  vec3 w = vec3(fbm(p + vec3(11.0), 4), fbm(p + vec3(23.0, 5.0, 9.0), 4), fbm(p + vec3(37.0, 17.0, 2.0), 4));
  float cont = fbm(p * 0.9 + w * 0.9, 6);
  float land = cont - uSea;
  float mount = ridged(p * 2.6 + w * 1.3, 6);
  float mMask = smoothstep(0.0, 0.18, land) * (0.35 + 0.65 * uGeo);
  float h = land + mount * 0.45 * mMask + fbm(p * 8.0, 3) * 0.02;
  vec3 detail = vec3(fbm(p * 5.0 + w, 4), fbm(p * 7.0 + 19.0, 4), fbm(p * 14.0 + 3.0, 3)) * 0.5 + 0.5;
  gl_FragColor = vec4(detail, h < 0.0 ? 0.0 : 0.002 + h);
}
`;

export const cloudBakeFragment = /* glsl */ `
${NOISE_GLSL}
uniform vec3 uOffset;
uniform float uCover;
uniform sampler2D tClimate;
varying vec3 vDir;
vec2 climateUV(vec3 d) {
  return vec2(atan(d.z, d.x) * 0.15915494 + 0.5, 0.5 - asin(clamp(d.y, -1.0, 1.0)) * 0.31830989);
}

void main() {
  vec3 d = normalize(vDir);
  vec3 p = vec3(d.x, d.y * 1.8, d.z) * 2.2 + uOffset;
  vec3 w = vec3(fbm(p + 3.1, 4), fbm(p + 8.3, 4), fbm(p + 1.7, 4));
  float n = fbm(p + w * 1.6, 6) * 0.5 + 0.5;
  // Clouds gather where the climate is wet and thin out over deserts.
  float moist = texture2D(tClimate, climateUV(d)).g;
  float cover = clamp(uCover * (0.35 + 1.3 * moist), 0.02, 0.9);
  float c = smoothstep(1.0 - cover - 0.05, 1.0 - cover + 0.2, n);
  c *= 0.75 + 0.25 * (fbm(p * 6.0, 3) * 0.5 + 0.5);
  gl_FragColor = vec4(c, c, c, 1.0);
}
`;

export const planetVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vObj;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
void main() {
  vObj = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * position);
  gl_Position = projectionMatrix * viewMatrix * wp;
  #include <logdepthbuf_vertex>
}
`;

export const planetFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform mat4 modelMatrix;
uniform samplerCube tSurface;
uniform samplerCube tClouds;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAtmoColor;
uniform vec3 uCloudColor;
uniform float uAtmoDensity;
uniform mat3 uCloudRot;
uniform float uTexel;
uniform float uBump;
varying vec3 vObj;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  #include <logdepthbuf_fragment>
  vec3 d = normalize(vObj);
  vec4 s = textureCube(tSurface, d);

  // Bump from the baked height field.
  vec3 up = abs(d.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 t1 = normalize(cross(up, d));
  vec3 t2 = cross(d, t1);
  float hx = textureCube(tSurface, normalize(d + t1 * uTexel)).a;
  float hy = textureCube(tSurface, normalize(d + t2 * uTexel)).a;
  vec3 nObj = normalize(d - (t1 * (hx - s.a) + t2 * (hy - s.a)) * uBump);

  vec3 N = normalize(mat3(modelMatrix) * nObj);
  vec3 Ng = normalize(vWorldNormal);
  vec3 L = uSunDir;
  vec3 V = normalize(cameraPosition - vWorldPos);

  float terminator = smoothstep(-0.12, 0.22, dot(Ng, L));
  float lit = clamp(dot(N, L), 0.0, 1.0) * terminator;
  float water = 1.0 - step(0.001, s.a);

  float cl = textureCube(tClouds, uCloudRot * d).r;
  vec3 Lobj = normalize(transpose(mat3(modelMatrix)) * L);
  float clShadow = textureCube(tClouds, uCloudRot * normalize(d + Lobj * 0.015)).r;

  vec3 col = s.rgb * uSunColor * lit * (1.0 - clShadow * 0.45);
  vec3 H = normalize(L + V);
  col += uSunColor * pow(max(dot(Ng, H), 0.0), 90.0) * water * terminator * 0.7 * (1.0 - cl);
  col += s.rgb * uAtmoColor * 0.025 * uAtmoDensity;

  float clLit = smoothstep(-0.1, 0.45, dot(Ng, L));
  col = mix(col, uCloudColor * uSunColor * clLit, cl * 0.92);

  float fres = pow(1.0 - max(dot(Ng, V), 0.0), 3.0);
  col = mix(col, uAtmoColor * uSunColor * terminator * 1.1, fres * 0.65 * clamp(uAtmoDensity, 0.0, 1.0));

  gl_FragColor = vec4(col, 1.0);
}
`;

/**
 * Atmosphere shell: a short analytic ray-march through an exponential density
 * shell. Gives a bright limb, colored haze over the disk and a warm terminator.
 * Works from outside (FrontSide) and, from Phase 2, from inside (BackSide).
 */
export const atmosphereFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uCenter;
uniform float uRp;
uniform float uRa;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uColor;
uniform vec3 uSunset;
uniform float uDensity;
uniform float uInside;
varying vec3 vWorldPos;

void main() {
  #include <logdepthbuf_fragment>
  vec3 ro = (cameraPosition - uCenter) / uRp;
  vec3 rd = normalize(vWorldPos - cameraPosition);
  float ra = uRa / uRp;

  float b = dot(ro, rd);
  float c = dot(ro, ro) - ra * ra;
  float disc = b * b - c;
  if (disc < 0.0) discard;
  float sq = sqrt(disc);
  float t0 = max(-b - sq, 0.0);
  float t1 = -b + sq;
  float cp = dot(ro, ro) - 1.0;
  float dp = b * b - cp;
  if (dp > 0.0) {
    float tp = -b - sqrt(dp);
    if (tp > 0.0) t1 = min(t1, tp);
  }
  if (t1 <= t0) discard;

  const int N = 8;
  float ds = (t1 - t0) / float(N);
  float H = (ra - 1.0) * 0.22;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < N; i++) {
    vec3 p = ro + rd * (t0 + (float(i) + 0.5) * ds);
    float r = length(p);
    float dens = exp(-(r - 1.0) / H);
    float mu = dot(p / r, uSunDir);
    float lit = smoothstep(-0.25, 0.3, mu);
    vec3 tint = mix(uSunset, uColor, smoothstep(-0.05, 0.35, mu));
    acc += tint * lit * dens * ds;
  }
  float phase = 1.0 + 1.2 * pow(max(dot(rd, uSunDir), 0.0), 10.0);
  // From space: thin additive glow. From inside: a saturating, bright daytime sky.
  vec3 outside = acc * uSunColor * uDensity * mix(1.0, phase, 0.5) * 3.0;
  vec3 inside = (1.0 - exp(-acc * uDensity * 32.0)) * uSunColor * phase * 1.25;
  gl_FragColor = vec4(mix(outside, inside, uInside), 1.0);
}
`;

export const ringVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vLocal;
varying vec3 vWorldPos;
void main() {
  vLocal = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
  #include <logdepthbuf_vertex>
}
`;

export const ringFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uInner;
uniform float uOuter;
uniform float uGap;
uniform float uPhase;
uniform vec3 uColA;
uniform vec3 uColB;
uniform vec3 uCenter;
uniform float uR;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
varying vec3 vLocal;
varying vec3 vWorldPos;

void main() {
  #include <logdepthbuf_fragment>
  float r = length(vLocal.xy);
  float t = (r - uInner) / (uOuter - uInner);
  if (t < 0.0 || t > 1.0) discard;
  float bands = 0.55 + 0.25 * sin(t * 40.0 + uPhase) + 0.2 * sin(t * 97.0 + uPhase * 2.3) + 0.15 * sin(t * 230.0 + uPhase * 5.1);
  float gap = smoothstep(0.0, 0.035, abs(t - uGap));
  float edge = smoothstep(0.0, 0.06, t) * (1.0 - smoothstep(0.9, 1.0, t));
  float dens = clamp(bands, 0.0, 1.0) * gap * edge;

  // Planet shadow: does a ray toward the sun hit the planet?
  vec3 oc = (vWorldPos - uCenter) / uR;
  float b = dot(oc, uSunDir);
  float c = dot(oc, oc) - 1.0;
  float shadow = (b < 0.0 && b * b - c > 0.0) ? 0.08 : 1.0;

  vec3 col = mix(uColA, uColB, 0.5 + 0.5 * sin(t * 13.0 + uPhase));
  col *= uSunColor * shadow * 0.9 + 0.03;
  gl_FragColor = vec4(col, dens * 0.85);
}
`;
