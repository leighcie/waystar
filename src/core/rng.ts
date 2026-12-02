/**
 * Deterministic seeded randomness.
 *
 * - Galaxy seeds are 64-bit (bigint). Child seeds are derived by hashing labels
 *   into the parent with splitmix64, so "planet 3 of sector (0,0,0)" always maps
 *   to the same seed no matter what order things are generated in.
 * - The per-stream generator is sfc32 (fast, good quality, 32-bit state words).
 */

const MASK64 = (1n << 64n) - 1n;

export function splitmix64(state: bigint): [next: bigint, out: bigint] {
  const s = (state + 0x9e3779b97f4a7c15n) & MASK64;
  let z = s;
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
  z = z ^ (z >> 31n);
  return [s, z];
}

/** FNV-1a 64-bit string hash. */
export function hashString64(s: string): bigint {
  let h = 0xcbf29ce484222325n;
  for (const ch of s) {
    h ^= BigInt(ch.codePointAt(0)!);
    h = (h * 0x100000001b3n) & MASK64;
  }
  return h;
}

/** Derive a child seed from a parent seed and a path of labels. */
export function deriveSeed(seed: bigint, ...labels: (string | number)[]): bigint {
  let h = seed & MASK64;
  for (const label of labels) {
    h = splitmix64(h ^ hashString64(String(label)))[1];
  }
  return h;
}

/** Accepts "0x1234...", a decimal integer, or any text (hashed). */
export function parseSeed(text: string): bigint {
  const t = text.trim();
  if (/^0x[0-9a-f]{1,16}$/i.test(t)) return BigInt(t);
  if (/^\d{1,20}$/.test(t)) return BigInt(t) & MASK64;
  return hashString64(t);
}

export function seedToString(seed: bigint): string {
  return '0x' + (seed & MASK64).toString(16).toUpperCase().padStart(16, '0');
}

export function randomSeed(): bigint {
  const hi = BigInt(Math.floor(Math.random() * 2 ** 32));
  const lo = BigInt(Math.floor(Math.random() * 2 ** 32));
  return (hi << 32n) | lo;
}

export class Rng {
  private a = 0;
  private b = 0;
  private c = 0;
  private d = 0;

  constructor(readonly seed: bigint) {
    let s = seed & MASK64;
    const words: number[] = [];
    for (let i = 0; i < 2; i++) {
      const [ns, z] = splitmix64(s);
      s = ns;
      words.push(Number(z & 0xffffffffn), Number((z >> 32n) & 0xffffffffn));
    }
    [this.a, this.b, this.c, this.d] = words;
    for (let i = 0; i < 12; i++) this.nextU32();
  }

  /** An independent stream; does not depend on how much of this one was consumed. */
  fork(label: string | number): Rng {
    return new Rng(deriveSeed(this.seed, label));
  }

  nextU32(): number {
    let { a, b, c, d } = this;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    this.a = a; this.b = b; this.c = c; this.d = d;
    return t >>> 0;
  }

  /** Float in [0, 1). */
  next(): number {
    return this.nextU32() / 4294967296;
  }

  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  /** Integer in [min, max] inclusive. */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  chance(p: number): boolean {
    return this.next() < p;
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)];
  }

  weighted<T>(items: readonly T[], weights: readonly number[]): T {
    let total = 0;
    for (const w of weights) total += Math.max(0, w);
    if (total <= 0) return items[0];
    let r = this.next() * total;
    for (let i = 0; i < items.length; i++) {
      r -= Math.max(0, weights[i]);
      if (r < 0) return items[i];
    }
    return items[items.length - 1];
  }

  /** Standard normal (Box–Muller). */
  normal(): number {
    const u = Math.max(this.next(), 1e-12);
    const v = this.next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
}
