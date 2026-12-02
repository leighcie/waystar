import type { PlanetParams } from '../galaxy/planetGen';
import { colorToCss } from '../core/color';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  parent?.appendChild(e);
  return e;
}

export interface CardContext {
  distanceLy: number;
  inOrbit: boolean;
  isCourse: boolean;
  /** Land biome area fractions from the full climate simulation, if available. */
  biomes?: [string, number][];
}

/** DOM overlay: brand, status line, scan card, toasts and the loading veil. */
export class UI {
  readonly root: HTMLDivElement;
  private sectorEl: HTMLDivElement;
  private seedEl: HTMLDivElement;
  private status: HTMLDivElement;
  private hint: HTMLDivElement;
  private telemetry: HTMLDivElement;
  private skip: HTMLDivElement;
  private toastEl: HTMLDivElement;
  private loading: HTMLDivElement;
  private loadingText: HTMLDivElement;
  private title: HTMLDivElement;
  private card: HTMLDivElement;
  private cardSwatch: HTMLDivElement;
  private cardName: HTMLDivElement;
  private cardSub: HTMLDivElement;
  private cardRows: HTMLDListElement;
  private cardSpecies: HTMLDivElement;
  private cardEvent: HTMLDivElement;
  private cardAction: HTMLDivElement;
  private cardPlanet: PlanetParams | null = null;
  private toastTimer = 0;
  private dialogue: HTMLDivElement;
  private dlgName: HTMLDivElement;
  private dlgAlien: HTMLDivElement;
  private dlgText: HTMLDivElement;
  private dlgTimer = 0;
  private nameTag: HTMLDivElement;
  private prompt: HTMLDivElement;
  private quest: HTMLDivElement;
  private questKey = '';
  private markerEls: HTMLDivElement[] = [];
  private reward: HTMLDivElement;
  private rewardTimer = 0;

  constructor(container: HTMLElement) {
    this.root = el('div', 'ui', container);

    const brand = el('div', 'brand', this.root);
    el('div', 'brand-name', brand).textContent = 'WAYSTAR';
    this.sectorEl = el('div', 'brand-sector', brand);
    this.seedEl = el('div', 'brand-seed', brand);

    this.hint = el('div', 'hint', this.root);
    this.telemetry = el('div', 'telemetry', this.root);

    this.status = el('div', 'status', this.root);
    this.skip = el('div', 'skip', this.root);
    this.skip.innerHTML = 'Press <b>Space</b> to skip';
    this.toastEl = el('div', 'toast', this.root);

    this.card = el('div', 'card', this.root);
    const head = el('div', 'card-head', this.card);
    this.cardSwatch = el('div', 'card-swatch', head);
    const titles = el('div', '', head);
    this.cardName = el('div', 'card-name', titles);
    this.cardSub = el('div', 'card-sub', titles);
    this.cardRows = el('dl', 'card-rows', this.card);
    this.cardSpecies = el('div', 'card-species', this.card);
    this.cardEvent = el('div', 'card-event', this.card);
    this.cardAction = el('div', 'card-action', this.card);

    this.dialogue = el('div', 'dialogue', this.root);
    this.dlgName = el('div', 'dlg-name', this.dialogue);
    this.dlgAlien = el('div', 'dlg-alien', this.dialogue);
    this.dlgText = el('div', 'dlg-text', this.dialogue);
    this.nameTag = el('div', 'nametag', this.root);
    this.prompt = el('div', 'prompt', this.root);
    this.quest = el('div', 'quest', this.root);
    this.reward = el('div', 'reward', this.root);

    this.title = el('div', 'title', this.root);
    el('div', 'title-main', this.title).textContent = 'WAYSTAR';
    el('div', 'title-sub', this.title).textContent = 'a small ship, an endless sky';

    this.loading = el('div', 'loading', this.root);
    el('div', 'spinner', this.loading);
    this.loadingText = el('div', 'loading-text', this.loading);
  }

  setSector(name: string, seed: string) {
    this.sectorEl.textContent = name;
    this.seedEl.textContent = `seed ${seed}`;
  }

  setStatus(text: string) {
    if (this.status.textContent !== text) this.status.textContent = text;
  }

  setHint(html: string) {
    if (this.hint.dataset.html !== html) {
      this.hint.dataset.html = html;
      this.hint.innerHTML = html;
    }
  }

  setTelemetry(text: string | null) {
    this.telemetry.classList.toggle('visible', text !== null);
    if (text !== null && this.telemetry.textContent !== text) this.telemetry.textContent = text;
  }

  setSkipVisible(v: boolean) {
    this.skip.classList.toggle('visible', v);
  }

  setLoading(text: string | null) {
    this.loading.classList.toggle('visible', text !== null);
    if (text !== null) this.loadingText.textContent = text;
  }

  showTitle() {
    this.title.classList.add('visible');
    window.setTimeout(() => this.title.classList.remove('visible'), 2600);
  }

  toast(text: string, ms = 4200) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('visible');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('visible'), ms);
  }

  showDialogue(name: string, title: string, alien: string, english: string) {
    this.dlgName.innerHTML = '';
    el('b', '', this.dlgName).textContent = name;
    el('span', '', this.dlgName).textContent = ` · ${title}`;
    this.dlgAlien.textContent = alien;
    this.dlgText.textContent = english;
    this.dialogue.classList.add('visible');
    window.clearTimeout(this.dlgTimer);
    this.dlgTimer = window.setTimeout(() => this.dialogue.classList.remove('visible'), 7500);
  }

  hideDialogue() {
    this.dialogue.classList.remove('visible');
  }

  /** Floating label at screen (x, y), or hidden when text is null. */
  setNameTag(text: string | null, x = 0, y = 0) {
    this.nameTag.classList.toggle('visible', text !== null);
    if (text === null) return;
    if (this.nameTag.textContent !== text) this.nameTag.textContent = text;
    this.nameTag.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -100%)`;
  }

  /** Context prompt ("E · Talk to …"), or null to hide. */
  setPrompt(html: string | null) {
    this.prompt.classList.toggle('visible', html !== null);
    if (html !== null && this.prompt.dataset.html !== html) { this.prompt.dataset.html = html; this.prompt.innerHTML = html; }
  }

  /** Objective tracker. Pass null to hide. */
  setQuest(q: { title: string; stage: string; objectives: { text: string; have: number; need: number; bar?: boolean }[]; timer: { label: string; remaining: number; total: number } | null; carry: string } | null) {
    this.quest.classList.toggle('visible', q !== null);
    if (!q) return;
    const key = JSON.stringify([q.title, q.stage, q.objectives, q.timer ? Math.ceil(q.timer.remaining) : -1, q.carry]);
    if (key === this.questKey) return;
    this.questKey = key;
    this.quest.replaceChildren();
    el('div', 'quest-title', this.quest).textContent = q.title;
    if (q.stage) el('div', 'quest-stage', this.quest).textContent = q.stage;
    for (const o of q.objectives) {
      const row = el('div', 'quest-row' + (o.have >= o.need && !o.bar ? ' done' : ''), this.quest);
      el('span', 'quest-check', row).textContent = o.bar ? '♥' : o.have >= o.need ? '✓' : '○';
      el('span', 'quest-text', row).textContent = o.text;
      if (o.bar) {
        const bar = el('span', 'quest-bar', row);
        const fill = el('span', 'quest-fill', bar);
        fill.style.width = `${(o.have / o.need) * 100}%`;
        fill.classList.toggle('low', o.have / o.need < 0.45);
      } else if (o.need > 1) {
        el('span', 'quest-count', row).textContent = `${o.have}/${o.need}`;
      }
    }
    if (q.timer) {
      const t = el('div', 'quest-timer', this.quest);
      const s = Math.ceil(q.timer.remaining);
      t.textContent = `${q.timer.label} ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      const bar = el('div', 'quest-timebar', this.quest);
      el('div', 'quest-timefill', bar).style.width = `${(q.timer.remaining / q.timer.total) * 100}%`;
    }
    if (q.carry) el('div', 'quest-carry', this.quest).textContent = q.carry;
  }

  /** World-space objective markers in screen pixels; off-screen ones are pinned to the edge. */
  setMarkers(points: { x: number; y: number; onScreen: boolean; angle: number }[]) {
    while (this.markerEls.length < points.length) this.markerEls.push(el('div', 'marker', this.root));
    this.markerEls.forEach((m, i) => {
      const p = points[i];
      m.style.display = p ? 'block' : 'none';
      if (!p) return;
      m.classList.toggle('edge', !p.onScreen);
      m.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px) translate(-50%, -50%) rotate(${p.onScreen ? 45 : p.angle + 45}deg)`;
    });
  }

  showReward(r: { title: string; score: number; fuel: number; parts: number; food: number; keepsake: string }) {
    const stars = r.score >= 0.95 ? '★★★' : r.score >= 0.65 ? '★★☆' : '★☆☆';
    this.reward.replaceChildren();
    el('div', 'reward-title', this.reward).textContent = `${r.title} · ${stars}`;
    el('div', 'reward-sub', this.reward).textContent = r.score >= 0.95 ? 'The village is overjoyed!' : 'The villagers thank you warmly.';
    const list = el('div', 'reward-list', this.reward);
    for (const [k, v] of [['Warp fuel', `+${r.fuel}`], ['Repair parts', `+${r.parts}`], ['Food & supplies', `+${r.food}`], ['Keepsake', r.keepsake]] as const) {
      const row = el('div', 'reward-row', list);
      el('span', '', row).textContent = k;
      el('b', '', row).textContent = v;
    }
    this.reward.classList.add('visible');
    window.clearTimeout(this.rewardTimer);
    this.rewardTimer = window.setTimeout(() => this.reward.classList.remove('visible'), 8000);
  }

  hideCard() {
    this.card.classList.remove('visible');
    this.cardPlanet = null;
  }

  /** Shows the scan card beside a planet. (x, y) = planet center in CSS px, r = ring radius in px. */
  showCard(p: PlanetParams, x: number, y: number, r: number, ctx: CardContext) {
    if (this.cardPlanet !== p) {
      this.cardPlanet = p;
      const pal = p.palette;
      this.cardSwatch.style.background =
        `radial-gradient(circle at 35% 30%, ${colorToCss(pal.lowland)}, ${colorToCss(pal.foliage)} 45%, ${colorToCss(pal.deepWater)} 80%)`;
      this.cardSwatch.style.boxShadow = `0 0 14px 2px ${colorToCss(pal.atmosphere)}`;
      this.cardName.textContent = p.name;
      this.cardSub.textContent = `${p.climate} · ${p.humidityLabel}`;
      const top = ctx.biomes?.length ? ctx.biomes : p.biomeSummary;
      const rows: [string, string][] = [
        ['Biome', top[0] ? `${top[0][0]} ${Math.round(top[0][1] * 100)}%` : p.dominantBiome],
        ...(top.length > 1
          ? [['Also', top.slice(1, 3).map(([b, f]) => `${b} ${Math.round(f * 100)}%`).join(' · ')] as [string, string]]
          : []),
        ['Size', `${p.sizeClass} · ${p.gravity.toFixed(2)} g`],
        ['Air', p.atmosphereDensity < 0.7 ? 'Thin' : p.atmosphereDensity < 1.3 ? 'Breathable' : 'Dense'],
        ['Water', `${Math.round(p.waterCoverage * 100)}%`],
        ['Mean temp', `${Math.round(p.meanTempC)}°C`],
        ['Day', `${Math.round(p.dayLengthHours)} h`],
      ];
      this.cardRows.replaceChildren();
      for (const [k, v] of rows) {
        el('dt', '', this.cardRows).textContent = k;
        el('dd', '', this.cardRows).textContent = v;
      }
      this.cardSpecies.textContent = `Home of the ${p.speciesName}`;
      this.cardEvent.textContent = `“${p.event.hint}”`;
    }
    this.cardAction.textContent = ctx.inOrbit
      ? 'In orbit · click or press L to land'
      : ctx.isCourse
        ? 'Course set…'
        : `Click to set course · ${ctx.distanceLy.toFixed(1)} ly`;
    this.card.classList.toggle('in-orbit', ctx.inOrbit);

    const w = this.card.offsetWidth || 260;
    const h = this.card.offsetHeight || 240;
    const vw = window.innerWidth, vh = window.innerHeight;
    let left = x + r + 22;
    if (left + w > vw - 12) left = x - r - 22 - w;
    left = Math.max(12, Math.min(vw - w - 12, left));
    const top = Math.max(12, Math.min(vh - h - 12, y - h * 0.35));
    this.card.style.transform = `translate(${left}px, ${top}px)`;
    this.card.classList.add('visible');
  }
}
