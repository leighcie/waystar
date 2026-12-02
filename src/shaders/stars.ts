/**
 * Star streak shader. Each star is an instanced quad stretched in screen space
 * between its "head" and a "tail" displaced against the velocity vector, so the
 * same geometry renders a crisp point at rest and a long streak at warp.
 *
 * Far layer: stars at infinity (only the view rotation matters). The tail is the
 * star direction bent away from the velocity, giving radial streaks from the
 * vanishing point.
 * Near layer (NEAR_FIELD): a wrapped box of dust/stars around the camera that
 * rushes past during warp for a strong sense of speed.
 */
export const starVertex = /* glsl */ `
attribute vec3 aDir;
attribute vec3 aColor;
attribute float aSize;
attribute float aPhase;

uniform vec2 uResolution;
uniform float uPixelRatio;
uniform vec3 uVelDir;
uniform float uWarp;
uniform float uStreak;
uniform float uTime;
uniform float uBoxSize;
uniform float uOffset;
uniform float uBrightness;

varying vec3 vColor;
varying vec2 vLocal;
varying float vLen;
varying float vHalfW;
varying float vAlpha;

const float NEAR_Z = -0.5;

void main() {
  vec3 head;
  vec3 tail;
  float fade = 1.0;
  vec3 dirWorld;

#ifdef NEAR_FIELD
  vec3 p = mod(aDir - uVelDir * uOffset + 0.5 * uBoxSize, uBoxSize) - 0.5 * uBoxSize;
  float dist = length(p);
  fade = (1.0 - smoothstep(0.32 * uBoxSize, 0.5 * uBoxSize, dist)) * smoothstep(4.0, 60.0, dist) * uWarp;
  head = (viewMatrix * vec4(p, 0.0)).xyz;
  tail = (viewMatrix * vec4(p - uVelDir * uStreak * uWarp, 0.0)).xyz;
  dirWorld = p / max(dist, 1e-3);
#else
  vec3 td = normalize(aDir - uVelDir * uStreak * uWarp);
  head = (viewMatrix * vec4(aDir, 0.0)).xyz * 1000.0;
  tail = (viewMatrix * vec4(td, 0.0)).xyz * 1000.0;
  dirWorld = aDir;
  fade *= 1.0 + 0.22 * sin(uTime * (1.3 + aPhase * 2.2) + aPhase * 40.0) * (1.0 - uWarp);
#endif

  // Clip the segment against a near plane in view space (-Z is forward).
  if (head.z > NEAR_Z && tail.z > NEAR_Z) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  if (head.z > NEAR_Z) head = mix(tail, head, (NEAR_Z - tail.z) / (head.z - tail.z));
  else if (tail.z > NEAR_Z) tail = mix(head, tail, (NEAR_Z - head.z) / (tail.z - head.z));

  vec4 ch = projectionMatrix * vec4(head, 1.0);
  vec4 ct = projectionMatrix * vec4(tail, 1.0);
  vec2 halfRes = 0.5 * uResolution;
  vec2 sh = ch.xy / ch.w * halfRes;
  vec2 st = ct.xy / ct.w * halfRes;
  vec2 seg = st - sh;
  float len = length(seg);
  vec2 dir = len > 1e-4 ? seg / len : vec2(1.0, 0.0);
  len = min(len, uResolution.x * 1.5);
  vec2 nrm = vec2(-dir.y, dir.x);

  float halfW = 0.5 * aSize * uPixelRatio;
  float alpha = 1.0;
  if (halfW < 0.8) { alpha = (halfW / 0.8) * (halfW / 0.8); halfW = 0.8; }
  float margin = 2.5 * halfW;

  float along = mix(-margin, len + margin, position.x);
  float across = position.y * margin;
  vec2 sp = sh + dir * along + nrm * across;
  gl_Position = vec4(sp / halfRes, 0.99999, 1.0);

  // Doppler-ish tint: blue ahead, red behind.
  float fwd = dot(dirWorld, uVelDir);
  vec3 c = aColor;
  c = mix(c, c * vec3(0.55, 0.8, 1.5), max(fwd, 0.0) * uWarp * 0.85);
  c = mix(c, c * vec3(1.45, 0.55, 0.4), max(-fwd, 0.0) * uWarp * 0.85);

  // Long streaks spread their light out, and the whole field dims at warp so it never washes out.
  float energy = clamp((4.0 * halfW) / (len + 4.0 * halfW), 0.06, 1.0);
  energy = mix(1.0, energy, 0.85) * mix(1.0, 0.45, uWarp);

  vColor = c;
  vLocal = vec2(along, across);
  vLen = len;
  vHalfW = halfW;
  vAlpha = fade * alpha * energy * uBrightness;
}
`;

export const starFragment = /* glsl */ `
varying vec3 vColor;
varying vec2 vLocal;
varying float vLen;
varying float vHalfW;
varying float vAlpha;

void main() {
  float a = clamp(vLocal.x, 0.0, vLen);
  vec2 d = vec2(vLocal.x - a, vLocal.y);
  float r2 = dot(d, d) / (vHalfW * vHalfW);
  float core = exp(-r2 * 1.6);
  float t = a / max(vLen, 1e-3);
  float tailFade = mix(1.0, 0.2, t);
  float i = core * tailFade * vAlpha;
  if (i < 0.002) discard;
  gl_FragColor = vec4(vColor, i);
}
`;
