/** Gibberish speech: short pitched blips, one per syllable (WebAudio, no assets). */
let ctx: AudioContext | null = null;

export function speak(text: string, pitch: number, rate: number, volume = 0.06) {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    const syllables = Math.min(40, Math.max(3, Math.round(text.replace(/[^a-z]/gi, '').length / 2.5)));
    let t = ctx.currentTime + 0.02;
    for (let i = 0; i < syllables; i++) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i % 3 === 0 ? 'triangle' : 'sine';
      const f = pitch * (0.85 + Math.random() * 0.4) * (i === syllables - 1 && text.endsWith('?') ? 1.35 : 1);
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * (0.8 + Math.random() * 0.4), t + 0.8 / rate);
      const d = (0.55 + Math.random() * 0.5) / rate;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(volume, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0005, t + d);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + d + 0.02);
      t += d + (i % 4 === 3 ? 0.12 : 0.02);
    }
  } catch { /* audio unavailable: subtitles still show */ }
}
