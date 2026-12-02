/**
 * CPU port of the GLSL simplex noise in shaders/noise.ts (Ashima Arts / Stefan
 * Gustavson, MIT). The algorithm is reproduced step for step so the CPU terrain
 * (geometry, built in workers) matches the GPU bakes (orbit colors) closely.
 * The permutation math is exact integer arithmetic in both float32 and float64,
 * so only tiny rounding differences remain.
 */

const mod289 = (x: number) => x - Math.floor(x * (1 / 289)) * 289;
const permute = (x: number) => mod289((x * 34 + 10) * x);

// The GLSL constants live in float32. Rounding them the same way matters: in float64
// 0.142857142857 is just *below* 1/7, so floor(7 * ns.z) would give 0 instead of 1
// and pick an out-of-range gradient for ~7% of samples.
const F = Math.fround;
const N_ = F(0.142857142857);
const NSX = F(N_ * 2); // ns.x
const NSY = F(N_ * 0.5 - 1); // ns.y
const NSZ = N_; // ns.z
const NSZ2 = F(NSZ * NSZ);

function corner(p: number, x: number, y: number, z: number): number {
  const m0 = 0.5 - (x * x + y * y + z * z);
  if (m0 <= 0) return 0;
  const j = p - 49 * Math.floor(p * NSZ2);
  const xi = Math.floor(j * NSZ);
  const yi = Math.floor(j - 7 * xi);
  let gx = xi * NSX + NSY;
  let gy = yi * NSX + NSY;
  const gz = 1 - Math.abs(gx) - Math.abs(gy);
  if (gz <= 0) {
    gx -= Math.floor(gx) * 2 + 1;
    gy -= Math.floor(gy) * 2 + 1;
  }
  const norm = 1.79284291400159 - 0.85373472095314 * (gx * gx + gy * gy + gz * gz);
  const m = m0 * m0;
  return m * m * norm * (gx * x + gy * y + gz * z);
}

export function snoise(vx: number, vy: number, vz: number): number {
  const C0 = 1 / 6;
  const C1 = 1 / 3;
  const s = (vx + vy + vz) * C1;
  let ix = Math.floor(vx + s);
  let iy = Math.floor(vy + s);
  let iz = Math.floor(vz + s);
  const t = (ix + iy + iz) * C0;
  const x0x = vx - ix + t, x0y = vy - iy + t, x0z = vz - iz + t;

  const gx = x0x >= x0y ? 1 : 0;
  const gy = x0y >= x0z ? 1 : 0;
  const gz = x0z >= x0x ? 1 : 0;
  const lx = 1 - gx, ly = 1 - gy, lz = 1 - gz;
  const i1x = Math.min(gx, lz), i1y = Math.min(gy, lx), i1z = Math.min(gz, ly);
  const i2x = Math.max(gx, lz), i2y = Math.max(gy, lx), i2z = Math.max(gz, ly);

  const x1x = x0x - i1x + C0, x1y = x0y - i1y + C0, x1z = x0z - i1z + C0;
  const x2x = x0x - i2x + C1, x2y = x0y - i2y + C1, x2z = x0z - i2z + C1;
  const x3x = x0x - 0.5, x3y = x0y - 0.5, x3z = x0z - 0.5;

  ix = mod289(ix); iy = mod289(iy); iz = mod289(iz);
  const p0 = permute(permute(permute(iz) + iy) + ix);
  const p1 = permute(permute(permute(iz + i1z) + iy + i1y) + ix + i1x);
  const p2 = permute(permute(permute(iz + i2z) + iy + i2y) + ix + i2x);
  const p3 = permute(permute(permute(iz + 1) + iy + 1) + ix + 1);

  return 105 * (corner(p0, x0x, x0y, x0z) + corner(p1, x1x, x1y, x1z) + corner(p2, x2x, x2y, x2z) + corner(p3, x3x, x3y, x3z));
}

/** Matches GLSL fbm(p, octaves): normalized, offsets between octaves included. */
export function fbm(x: number, y: number, z: number, octaves: number): number {
  let sum = 0, amp = 0.5, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * snoise(x, y, z);
    norm += amp;
    x = x * 2.02 + 13.1;
    y = y * 2.02 + 7.7;
    z = z * 2.02 + 3.3;
    amp *= 0.5;
  }
  return sum / norm;
}

/** Matches GLSL ridged(p, octaves). */
export function ridged(x: number, y: number, z: number, octaves: number): number {
  let sum = 0, amp = 0.5, weight = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    let r = 1 - Math.abs(snoise(x, y, z));
    r *= r;
    r *= weight;
    weight = Math.min(1, Math.max(0, r * 1.6));
    sum += r * amp;
    norm += amp;
    x = x * 2.1 + 5.3;
    y = y * 2.1 + 1.9;
    z = z * 2.1 + 8.4;
    amp *= 0.5;
  }
  return sum / norm;
}
