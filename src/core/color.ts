import { Color, SRGBColorSpace } from 'three';
import { clamp } from './math';

/** Blackbody approximation (Tanner Helland). Returns sRGB components 0..1. */
export function kelvinToSRGB(kelvin: number): [number, number, number] {
  const t = kelvin / 100;
  let r: number, g: number, b: number;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }
  return [clamp(r, 0, 255) / 255, clamp(g, 0, 255) / 255, clamp(b, 0, 255) / 255];
}

/** Blackbody color as a linear-space THREE.Color. */
export function kelvinToColor(kelvin: number): Color {
  const [r, g, b] = kelvinToSRGB(kelvin);
  return new Color().setRGB(r, g, b, SRGBColorSpace);
}

/** HSL in perceptual (sRGB) space, wrapped hue, clamped s/l. */
export function hsl(h: number, s: number, l: number): Color {
  return new Color().setHSL(((h % 1) + 1) % 1, clamp(s, 0, 1), clamp(l, 0, 1), SRGBColorSpace);
}

export function colorToCss(c: Color): string {
  return '#' + c.getHexString(SRGBColorSpace);
}
