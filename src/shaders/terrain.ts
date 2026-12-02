import { NOISE_GLSL } from './noise';

/** Shared by terrain and water patches. aDir = unit direction in the planet frame. */
export const terrainVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 aDir;
attribute float aElev;
varying vec3 vDir;
varying float vElev;
varying vec3 vLocalN;
varying vec3 vWorldPos;
void main() {
  vDir = aDir;
  vElev = aElev;
  vLocalN = normal;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
  #include <logdepthbuf_vertex>
}
`;

/** Terrain variant: color-breakup noise is evaluated per vertex (cheap) instead of per pixel. */
export const terrainNoiseVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${NOISE_GLSL}
uniform float uRadius;
attribute vec3 aDir;
attribute float aElev;
varying vec3 vDir;
varying float vElev;
varying vec3 vLocalN;
varying vec3 vWorldPos;
varying vec3 vNoise;
void main() {
  vDir = aDir;
  vElev = aElev;
  vLocalN = normal;
  vec3 lp = aDir * uRadius;
  vNoise = vec3(snoise(lp * 0.0035), snoise(lp * 0.05), snoise(lp * 0.15));
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
  #include <logdepthbuf_vertex>
}
`;

/** Lighting/haze helpers shared by terrain and water. */
export const SHADE_COMMON = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAtmoColor;
uniform float uAtmoDensity;
uniform float uInside;
uniform float uFogDist;
uniform float uRadius;

vec3 applyHaze(vec3 col, vec3 Ng, float dist, float terminator) {
  vec3 V = normalize(cameraPosition - vWorldPos);
  float fres = pow(1.0 - max(dot(Ng, V), 0.0), 3.0);
  col = mix(col, uAtmoColor * uSunColor * terminator * 1.1, fres * 0.65 * clamp(uAtmoDensity, 0.0, 1.0) * (1.0 - uInside));
  float fog = (1.0 - exp(-dist / uFogDist)) * uInside;
  vec3 fogCol = uAtmoColor * uSunColor * (0.08 + 0.85 * terminator);
  return mix(col, fogCol, fog);
}
`;

/** Climate texture lookup (equirectangular, planet frame). */
export const CLIMATE_GLSL = /* glsl */ `
uniform sampler2D tClimate;
uniform float uSeason;
uniform float uLapse;
vec2 climateUV(vec3 d) {
  return vec2(atan(d.z, d.x) * 0.15915494 + 0.5, 0.5 - asin(clamp(d.y, -1.0, 1.0)) * 0.31830989);
}
// x = sea-level temperature (C), y = moisture, z = volcanic, w = seasonal offset now (C)
vec4 climateAt(vec3 d) {
  vec4 c = texture2D(tClimate, climateUV(d));
  return vec4(c.r * 160.0 - 80.0, c.g, c.b, (c.a - 0.5) * 80.0 * uSeason);
}
`;

export const terrainFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform mat4 modelMatrix;
uniform samplerCube tSurface;
uniform samplerCube tClouds;
uniform sampler2D tLutA;
uniform sampler2D tLutB;
uniform sampler2D tLutDebug;
uniform mat3 uCloudRot;
uniform float uTexel;
uniform float uBump;
uniform vec3 uRock;
uniform vec3 uBeach;
uniform vec3 uSnow;
uniform vec3 uBasalt;
uniform vec3 uLava;
uniform int uOverlay;
varying vec3 vDir;
varying float vElev;
varying vec3 vLocalN;
varying vec3 vWorldPos;
varying vec3 vNoise;
${SHADE_COMMON}
${CLIMATE_GLSL}

vec3 ramp3(vec3 a, vec3 b, vec3 c, float t) {
  return t < 0.5 ? mix(a, b, t * 2.0) : mix(b, c, t * 2.0 - 1.0);
}

void main() {
  #include <logdepthbuf_fragment>
  vec3 d = normalize(vDir);
  vec4 s = textureCube(tSurface, d);
  float dist = length(vWorldPos - cameraPosition);
  mat3 rot = mat3(modelMatrix);

  vec3 nMesh = normalize(vLocalN);
  vec3 nL = nMesh;
  // Far away the mesh is coarse; borrow fine relief from the baked height map.
  float farW = smoothstep(2500.0, 14000.0, dist);
  if (farW > 0.0) {
    vec3 up = abs(d.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 t1 = normalize(cross(up, d));
    vec3 t2 = cross(d, t1);
    float hx = textureCube(tSurface, normalize(d + t1 * uTexel)).a;
    float hy = textureCube(tSurface, normalize(d + t2 * uTexel)).a;
    vec3 bumpN = normalize(d - (t1 * (hx - s.a) + t2 * (hy - s.a)) * uBump);
    nL = normalize(nL + (bumpN - d) * farW);
  }
  float slope = 1.0 - dot(nMesh, d);
  float nearW = 1.0 - smoothstep(30.0, 400.0, dist);

  // --- Climate -> biome color ---------------------------------------------------
  // Baked detail noise (far) and per-vertex noise (near) wobble the climate so
  // biome borders are organic rather than following the 1 km climate grid.
  vec4 cl = climateAt(d);
  float wobT = (s.g - 0.5) * 9.0 + vNoise.x * 2.5;
  float wobM = (s.r - 0.5) * 0.18 + vNoise.y * 0.05;
  float T = cl.x - uLapse * max(vElev, 0.0) + cl.w + wobT;
  float M = clamp(cl.y + wobM, 0.0, 1.0);
  vec2 lutUV = vec2((T + 40.0) / 90.0, M);
  vec4 la = texture2D(tLutA, lutUV);
  vec4 lb = texture2D(tLutB, lutUV);
  float vary = smoothstep(-0.35, 0.55, vNoise.y * (1.0 - farW) + (s.b - 0.5) * 1.6);
  vec3 albedo = mix(la.rgb, lb.rgb, vary * 0.55);
  float glow = la.a;
  vec3 glowCol = lb.rgb;

  // Volcanic regions: dark basalt with glowing lava cracks.
  float volc = smoothstep(0.35, 0.65, cl.z + wobM * 1.5);
  if (volc > 0.0) {
    albedo = mix(albedo, uBasalt, volc);
    float crack = smoothstep(0.82, 0.97, 1.0 - abs(vNoise.y * 1.2 + (s.r - 0.5)));
    glow = mix(glow, 1.4 * crack, volc);
    glowCol = mix(glowCol, uLava, volc);
  }

  // Shore, cliffs, snow (snowline follows altitude + season, avoids steep faces).
  albedo = mix(albedo, uRock, smoothstep(0.12, 0.35, slope) * (1.0 - farW));
  albedo = mix(uBeach, albedo, smoothstep(0.3, 2.5, vElev + vNoise.z * 0.8) + (1.0 - smoothstep(-0.5, 0.0, vElev)));
  float snow = (1.0 - smoothstep(-6.0, -0.5, T)) * (1.0 - smoothstep(0.3, 0.55, slope));
  albedo = mix(albedo, uSnow, snow);
  glow *= 1.0 - snow;
  albedo *= 0.86 + 0.16 * vNoise.x + (0.14 * vNoise.y + 0.12 * vNoise.z * nearW) * (1.0 - farW);

  // Debug overlays: 1 temperature, 2 moisture, 3 biome. Latitude lines every 15 degrees.
  if (uOverlay > 0) {
    vec3 o = uOverlay == 1 ? ramp3(vec3(0.1, 0.25, 0.9), vec3(0.95, 0.95, 0.85), vec3(0.9, 0.15, 0.05), clamp((T + 30.0) / 70.0, 0.0, 1.0))
           : uOverlay == 2 ? ramp3(vec3(0.6, 0.35, 0.12), vec3(0.45, 0.8, 0.3), vec3(0.1, 0.3, 0.95), M)
           : texture2D(tLutDebug, lutUV).rgb;
    if (uOverlay == 3 && volc > 0.5) o = vec3(0.23, 0.12, 0.12);
    float lat = asin(clamp(d.y, -1.0, 1.0)) * 57.29578;
    float line = abs(fract(lat / 15.0 + 0.5) - 0.5) * 15.0;
    float grid = 1.0 - smoothstep(0.0, 1.5 * max(fwidth(lat), 1e-4), line);
    albedo = mix(o, vec3(1.0), grid * 0.5);
    glow = 0.0;
  }

  vec3 N = normalize(rot * nL);
  vec3 Ng = normalize(rot * d);
  float terminator = smoothstep(-0.12, 0.22, dot(Ng, uSunDir));
  float lit = clamp(dot(N, uSunDir), 0.0, 1.0) * terminator;

  vec3 Lobj = normalize(transpose(rot) * uSunDir);
  float clouds = textureCube(tClouds, uCloudRot * normalize(d + Lobj * 0.02)).r;

  vec3 col = albedo * uSunColor * lit * (1.0 - clouds * 0.45);
  float sky = smoothstep(-0.2, 0.3, dot(Ng, uSunDir));
  col += albedo * uAtmoColor * (0.03 + 0.14 * uInside) * sky * min(uAtmoDensity, 1.2) * (0.5 + 0.5 * dot(N, Ng));
  col += albedo * uAtmoColor * 0.015;
  // Moonlight/skyglow: nights stay readable on the ground (cozy, not pitch black).
  col += albedo * mix(vec3(0.07, 0.09, 0.14), uAtmoColor * 0.12, 0.3) * (1.0 - terminator) * uInside * (0.6 + 0.4 * dot(N, Ng));
  if (uOverlay > 0) col = mix(col, albedo, 0.55);

  // Night glow (bioluminescence, crystals, lava). Patchy, strongest after dark.
  float spots = smoothstep(0.1, 0.75, vNoise.z * 0.6 + vNoise.y * 0.5 + (s.b - 0.5));
  float night = 1.0 - terminator;
  col += glowCol * glow * (0.25 + 0.75 * spots) * (0.12 + 0.88 * night) * 0.7;

  gl_FragColor = vec4(applyHaze(col, Ng, dist, terminator), 1.0);
}
`;

export const waterFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
${NOISE_GLSL}
uniform mat4 modelMatrix;
uniform vec3 uShallow;
uniform vec3 uDeep;
uniform float uTime;
uniform vec3 uIce;
varying vec3 vDir;
varying float vElev;
varying vec3 vLocalN;
varying vec3 vWorldPos;
${SHADE_COMMON}
${CLIMATE_GLSL}

void main() {
  #include <logdepthbuf_fragment>
  vec3 d = normalize(vDir);
  mat3 rot = mat3(modelMatrix);
  vec3 Ng = normalize(rot * d);
  float dist = length(vWorldPos - cameraPosition);
  vec3 V = (cameraPosition - vWorldPos) / max(dist, 1e-3);
  float depth = max(-vElev, 0.0);

  // Ripples (only up close).
  vec3 lp = d * uRadius;
  float nearW = 1.0 - smoothstep(400.0, 4000.0, dist);
  vec3 N = Ng;
  if (nearW > 0.0) {
    vec3 up = abs(Ng.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 t1 = normalize(cross(up, Ng));
    vec3 t2 = cross(Ng, t1);
    float wx = snoise(lp * 0.06 + vec3(uTime * 0.35, 0.0, 0.0));
    float wy = snoise(lp * 0.11 + vec3(0.0, 9.0, uTime * 0.45));
    N = normalize(Ng + (t1 * wx + t2 * wy) * 0.06 * nearW);
  }

  float terminator = smoothstep(-0.12, 0.22, dot(Ng, uSunDir));
  float lit = clamp(dot(Ng, uSunDir), 0.0, 1.0) * terminator;
  vec3 base = mix(uShallow, uDeep, 1.0 - exp(-depth / 40.0));
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  vec3 skyCol = uAtmoColor * uSunColor * (0.02 + 0.98 * terminator) * (0.35 + 0.65 * uInside);
  float spec = pow(max(dot(reflect(-uSunDir, N), V), 0.0), 140.0) * terminator;

  vec3 col = base * uSunColor * (0.2 * terminator + 0.8 * lit) + base * uAtmoColor * 0.015;
  col = mix(col, skyCol, fres * 0.7);
  col += uSunColor * spec * 2.0;
  if (depth < 2.5 && nearW > 0.0) {
    float foam = (1.0 - smoothstep(0.0, 2.5, depth)) * (0.55 + 0.45 * snoise(lp * 0.4 + uTime * 0.4)) * nearW;
    col = mix(col, uSunColor * (0.03 + 0.15 * terminator + 0.82 * lit) * 0.9, clamp(foam, 0.0, 1.0) * 0.7);
  }

  // Frozen seas where it is cold enough (moves with the seasons).
  vec4 cl = climateAt(d);
  float ice = 1.0 - smoothstep(-9.0, -2.0, cl.x + cl.w + snoise(lp * 0.0008) * 4.0);
  if (ice > 0.0) {
    vec3 iceCol = uIce * uSunColor * (0.25 * terminator + 0.75 * lit) + uIce * uAtmoColor * 0.02;
    col = mix(col, iceCol, ice);
  }

  gl_FragColor = vec4(applyHaze(col, Ng, dist, terminator), 1.0);
}
`;

export const cloudShellVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vObj;
varying vec3 vWorldPos;
void main() {
  vObj = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
  #include <logdepthbuf_vertex>
}
`;

export const cloudShellFragment = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
${NOISE_GLSL}
uniform samplerCube tClouds;
uniform float uRadius;
uniform vec3 uCenter;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uCloudColor;
uniform vec3 uAtmoColor;
uniform float uBelow;
varying vec3 vObj;
varying vec3 vWorldPos;
void main() {
  #include <logdepthbuf_fragment>
  vec3 d = normalize(vObj);
  float c = textureCube(tClouds, d).r;
  if (c < 0.01) discard;
  float dist = length(vWorldPos - cameraPosition);
  // The cube map is soft up close: erode it with world-scale noise for crisp, billowy edges.
  float near = 1.0 - smoothstep(6000.0, 30000.0, dist);
  if (near > 0.0) {
    vec3 lp = d * uRadius;
    float n = snoise(lp * 0.0012) * 0.55 + snoise(lp * 0.006) * 0.35;
    c = mix(c, smoothstep(0.25, 0.75, c + n * 0.55), near);
    if (c < 0.01) discard;
  }
  vec3 Ng = normalize(vWorldPos - uCenter);
  float lit = smoothstep(-0.15, 0.4, dot(Ng, uSunDir));
  vec3 col = uCloudColor * uSunColor * lit * mix(1.0, 0.6 + 0.25 * (1.0 - c), uBelow) + uAtmoColor * (0.004 + 0.036 * lit);
  float a = c * 0.94 * smoothstep(120.0, 1400.0, dist);
  gl_FragColor = vec4(col, a);
}
`;
