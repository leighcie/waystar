export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function smootherstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

export function easeInOutCubic(t: number): number {
  t = clamp(t, 0, 1);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/** Frame-rate independent exponential approach. */
export function damp(current: number, target: number, lambda: number, dt: number): number {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

/** Interpolate hue (0..1) along the shortest arc. */
export function lerpHue(a: number, b: number, t: number): number {
  let d = (((b - a) % 1) + 1.5) % 1 - 0.5;
  return (((a + d * t) % 1) + 1) % 1;
}

/** A pulse that rises fast then decays: peaks at 1 when t == peak. */
export function flashPulse(t: number, peak: number, rise: number, decay: number): number {
  if (t < peak) return Math.exp(-(((t - peak) / rise) ** 2));
  return Math.exp(-(t - peak) / decay);
}

/** Approximate inverse normal CDF (good enough for picking noise thresholds). */
export function probit(p: number): number {
  p = clamp(p, 0.001, 0.999);
  // Logistic approximation, scaled to match the normal's slope at 0.
  return Math.log(p / (1 - p)) * 0.6;
}
