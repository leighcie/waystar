/**
 * A tiny rhythm game: notes fall down four lanes toward a hit line, with a
 * generated groove (kick, hat, bass) played through WebAudio.
 * Lanes map to ← ↓ ↑ → (or A S W D).
 */
export interface Note { t: number; lane: number; hit?: boolean; missed?: boolean }

const LANE_KEYS: Record<string, number> = {
  ArrowLeft: 0, KeyA: 0, ArrowDown: 1, KeyS: 1, ArrowUp: 2, KeyW: 2, ArrowRight: 3, KeyD: 3,
};
const ARROWS = ['←', '↓', '↑', '→'];
const WINDOW = 0.2;
const LEAD = 1.6;

export class RhythmLane {
  readonly el: HTMLDivElement;
  private noteEls = new Map<Note, HTMLDivElement>();
  private judge: HTMLDivElement;
  private scoreEl: HTMLDivElement;
  private ctx: AudioContext | null = null;
  private startAt = 0;
  private t0 = 0;
  hits = 0;
  done = false;

  constructor(parent: HTMLElement, readonly notes: Note[], private bpm: number, private root: number) {
    this.el = document.createElement('div');
    this.el.className = 'rhythm';
    for (let l = 0; l < 4; l++) {
      const lane = document.createElement('div');
      lane.className = 'rh-lane';
      lane.style.left = `${l * 25}%`;
      const target = document.createElement('div');
      target.className = 'rh-target';
      target.textContent = ARROWS[l];
      lane.appendChild(target);
      this.el.appendChild(lane);
    }
    this.judge = document.createElement('div');
    this.judge.className = 'rh-judge';
    this.scoreEl = document.createElement('div');
    this.scoreEl.className = 'rh-score';
    this.el.append(this.judge, this.scoreEl);
    parent.appendChild(this.el);
    this.t0 = performance.now() / 1000;
    this.music();
  }

  private music() {
    try {
      this.ctx = new AudioContext();
      const c = this.ctx;
      const beat = 60 / this.bpm;
      const end = (this.notes[this.notes.length - 1]?.t ?? 0) + 2;
      this.startAt = c.currentTime;
      const bassNotes = [0, 0, 5, 7, 3, 3, 5, 7];
      for (let i = 0; i * beat < end; i++) {
        const t = this.startAt + i * beat;
        // kick
        const k = c.createOscillator(), kg = c.createGain();
        k.frequency.setValueAtTime(140, t); k.frequency.exponentialRampToValueAtTime(45, t + 0.15);
        kg.gain.setValueAtTime(0.25, t); kg.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
        k.connect(kg).connect(c.destination); k.start(t); k.stop(t + 0.2);
        // off-beat shaker (noise burst)
        const buf = c.createBuffer(1, 2048, c.sampleRate);
        const d = buf.getChannelData(0);
        for (let j = 0; j < d.length; j++) d[j] = (Math.random() * 2 - 1) * (1 - j / d.length);
        const n = c.createBufferSource(), ng = c.createGain();
        n.buffer = buf; ng.gain.value = 0.05;
        n.connect(ng).connect(c.destination); n.start(t + beat / 2);
        // bass
        const b = c.createOscillator(), bg = c.createGain();
        b.type = 'triangle';
        b.frequency.value = this.root * Math.pow(2, bassNotes[Math.floor(i / 2) % 8] / 12) / 2;
        bg.gain.setValueAtTime(0.0001, t); bg.gain.linearRampToValueAtTime(0.09, t + 0.02); bg.gain.exponentialRampToValueAtTime(0.001, t + beat * 0.9);
        b.connect(bg).connect(c.destination); b.start(t); b.stop(t + beat);
      }
    } catch { /* silent fallback */ }
  }

  get time(): number {
    return this.ctx ? this.ctx.currentTime - this.startAt : performance.now() / 1000 - this.t0;
  }

  private chime(lane: number) {
    const c = this.ctx;
    if (!c) return;
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'sine';
    o.frequency.value = this.root * 2 * Math.pow(2, [0, 4, 7, 12][lane] / 12);
    g.gain.setValueAtTime(0.12, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.35);
    o.connect(g).connect(c.destination); o.start(); o.stop(c.currentTime + 0.4);
  }

  /** Returns true if the key belongs to the game. */
  key(code: string): boolean {
    const lane = LANE_KEYS[code];
    if (lane === undefined || this.done) return false;
    const t = this.time;
    let best: Note | null = null, bd = WINDOW;
    for (const n of this.notes) {
      if (n.lane !== lane || n.hit || n.missed) continue;
      const d = Math.abs(n.t - t);
      if (d < bd) { bd = d; best = n; }
    }
    if (best) {
      best.hit = true;
      this.hits++;
      this.chime(lane);
      this.flash(bd < 0.08 ? 'Perfect!' : 'Good');
    } else {
      this.flash('…');
    }
    return true;
  }

  private flash(text: string) {
    this.judge.textContent = text;
    this.judge.classList.remove('pop');
    void this.judge.offsetWidth;
    this.judge.classList.add('pop');
  }

  update() {
    const t = this.time;
    for (const n of this.notes) {
      let e = this.noteEls.get(n);
      const dt = n.t - t;
      if (!n.hit && !n.missed && dt < -WINDOW) { n.missed = true; this.flash('Miss'); }
      const visible = dt < LEAD && dt > -0.3 && !n.hit;
      if (visible && !e) {
        e = document.createElement('div');
        e.className = 'rh-note';
        e.textContent = ARROWS[n.lane];
        e.style.left = `calc(${n.lane * 25}% + 12.5% - 22px)`;
        this.el.appendChild(e);
        this.noteEls.set(n, e);
      }
      if (e) {
        if (!visible) { e.remove(); this.noteEls.delete(n); continue; }
        e.style.top = `${(1 - dt / LEAD) * 82}%`;
        e.classList.toggle('missed', !!n.missed);
      }
    }
    this.scoreEl.textContent = `${this.hits} / ${this.notes.length}`;
    if (!this.done && t > (this.notes[this.notes.length - 1]?.t ?? 0) + 0.8) this.done = true;
  }

  dispose() {
    this.el.remove();
    void this.ctx?.close();
  }
}
