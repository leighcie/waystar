import { Rng } from './rng';

const ONSETS = [
  'b', 'c', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'm', 'n', 'p', 'r', 's', 't', 'v', 'w', 'z',
  'th', 'sh', 'kr', 'vr', 'dr', 'gl', 'zh', 'qu', 'tl', 'br', 'st', 'x', 'y', 'mw', 'ny',
];
const VOWELS = ['a', 'e', 'i', 'o', 'u', 'aa', 'ae', 'ei', 'ou', 'oo', 'y', 'ia', 'ua', 'io', 'ai'];
const CODAS = ['n', 'r', 'l', 's', 'th', 'k', 'm', 'x', 'sh', 'nd', 'rr', 'v', 'sk'];

/**
 * A per-planet "language": a random subset of sounds, so every name from the
 * same world shares a recognizable flavor.
 */
export class PhonemeSet {
  readonly onsets: string[];
  readonly vowels: string[];
  readonly codas: string[];
  readonly vowelStart: number;
  readonly apostrophe: number;
  readonly codaRate: number;

  constructor(rng: Rng) {
    this.onsets = rng.shuffle([...ONSETS]).slice(0, rng.int(6, 10));
    this.vowels = rng.shuffle([...VOWELS]).slice(0, rng.int(3, 5));
    this.codas = rng.shuffle([...CODAS]).slice(0, rng.int(2, 5));
    this.vowelStart = rng.range(0, 0.35);
    this.apostrophe = rng.chance(0.3) ? rng.range(0.08, 0.2) : 0;
    this.codaRate = rng.range(0.15, 0.55);
  }

  word(rng: Rng, minSyl = 2, maxSyl = 3): string {
    const n = rng.int(minSyl, maxSyl);
    let s = '';
    for (let i = 0; i < n; i++) {
      const onset = i === 0 && rng.chance(this.vowelStart) ? '' : rng.pick(this.onsets);
      const vowel = rng.pick(this.vowels);
      const coda = rng.chance(i === n - 1 ? this.codaRate + 0.2 : this.codaRate * 0.5) ? rng.pick(this.codas) : '';
      s += onset + vowel + coda;
      if (i < n - 1 && rng.chance(this.apostrophe)) s += "'";
    }
    s = s.replace(/(.)\1\1+/g, '$1$1').replace(/^'+|'+$/g, '');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
}

const PLANET_SUFFIXES = [' Prime', ' Minor', ' II', ' IV', ' VII', ' Major'];
const REGION_WORDS = ['Reach', 'Drift', 'Expanse', 'Shallows', 'Verge', 'Hollow', 'Cradle', 'Wake'];

export function planetName(ph: PhonemeSet, rng: Rng): string {
  const base = ph.word(rng, 2, 3);
  return rng.chance(0.18) ? base + rng.pick(PLANET_SUFFIXES) : base;
}

export function speciesName(ph: PhonemeSet, rng: Rng): string {
  let w = ph.word(rng, 1, 2);
  while (w.length < 4) w += ph.word(rng, 1, 1).toLowerCase();
  if (!/[aeiouy]$/i.test(w) && rng.chance(0.6)) w += rng.pick(['i', 'a', 'ari', 'eni', 'u']);
  return w;
}

export function regionName(ph: PhonemeSet, rng: Rng): string {
  return `The ${ph.word(rng, 2, 3)} ${rng.pick(REGION_WORDS)}`;
}
