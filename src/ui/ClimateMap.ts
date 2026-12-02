import type { ClimateGrid } from '../climate/ClimateSim';
import { BIOME_DEBUG_COLORS, BIOMES } from '../climate/biomes';

export type MapMode = 'biome' | 'temperature' | 'moisture' | 'elevation';

const hex = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const BIOME_RGB = BIOMES.map((b) => hex(BIOME_DEBUG_COLORS[b]));

function lerp3(a: number[], b: number[], t: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
function ramp(stops: number[][], t: number): [number, number, number] {
  t = Math.min(1, Math.max(0, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(t));
  return lerp3(stops[i], stops[i + 1], t - i);
}
const TEMP = [[30, 60, 200], [120, 190, 240], [240, 240, 215], [245, 170, 60], [215, 40, 20]];
const MOIST = [[150, 90, 30], [220, 200, 110], [110, 200, 80], [30, 120, 210]];
const ELEV = [[40, 110, 60], [150, 170, 90], [170, 130, 90], [240, 240, 240]];

/**
 * Debug panel: an equirectangular map of the current planet's climate grid
 * (biomes / temperature / moisture / elevation), wind arrows and the ship.
 */
export class ClimateMap {
  readonly el: HTMLDivElement;
  private title: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private overlay: HTMLCanvasElement;
  private legend: HTMLDivElement;
  private grid: ClimateGrid | null = null;
  private name = '';
  private marker: [number, number] | null = null;
  mode: MapMode = 'biome';
  wind = true;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'climate-map';
    this.title = document.createElement('div');
    this.title.className = 'climate-map-title';
    const frame = document.createElement('div');
    frame.className = 'climate-map-frame';
    this.canvas = document.createElement('canvas');
    this.overlay = document.createElement('canvas');
    frame.append(this.canvas, this.overlay);
    this.legend = document.createElement('div');
    this.legend.className = 'climate-map-legend';
    this.el.append(this.title, frame, this.legend);
    parent.appendChild(this.el);
  }

  set visible(v: boolean) { this.el.classList.toggle('visible', v); }
  get visible() { return this.el.classList.contains('visible'); }

  setPlanet(name: string, grid: ClimateGrid | null) {
    if (grid === this.grid && name === this.name) return;
    this.grid = grid;
    this.name = name;
    this.render();
  }

  setMode(mode: MapMode) { this.mode = mode; this.render(); }
  setWind(v: boolean) { this.wind = v; this.drawOverlay(); }

  /** Ship marker in radians (lat, lon), or null. */
  setMarker(m: [number, number] | null) {
    const same = m && this.marker && Math.abs(m[0] - this.marker[0]) < 1e-3 && Math.abs(m[1] - this.marker[1]) < 1e-3;
    if (same || (!m && !this.marker)) return;
    this.marker = m;
    this.drawOverlay();
  }

  render() {
    const g = this.grid;
    if (!g) { this.title.textContent = 'No climate data'; return; }
    this.title.textContent = `${this.name} — ${this.mode} · ${g.bands} wind band${g.bands > 1 ? 's' : ''}/hemisphere`;
    this.canvas.width = this.overlay.width = g.width;
    this.canvas.height = this.overlay.height = g.height;
    const ctx = this.canvas.getContext('2d')!;
    const img = ctx.createImageData(g.width, g.height);
    const maxE = g.elevation.reduce((m, v) => Math.max(m, v), 1);
    for (let c = 0; c < g.width * g.height; c++) {
      const e = g.elevation[c];
      const ocean = e < 0;
      let rgb: number[];
      switch (this.mode) {
        case 'biome': rgb = ocean ? lerp3([40, 95, 160], [15, 40, 90], Math.min(1, -e / 400)) : BIOME_RGB[g.biome[c]]; break;
        case 'temperature': rgb = ramp(TEMP, (g.temp[c] + 30) / 70); if (ocean) rgb = lerp3(rgb, [20, 30, 60], 0.35); break;
        case 'moisture': rgb = ocean ? [20, 40, 80] : ramp(MOIST, g.moisture[c]); break;
        case 'elevation': rgb = ocean ? lerp3([60, 120, 190], [10, 30, 80], Math.min(1, -e / 400)) : ramp(ELEV, e / maxE); break;
      }
      img.data.set([rgb[0], rgb[1], rgb[2], 255], c * 4);
    }
    ctx.putImageData(img, 0, 0);
    this.legend.replaceChildren();
    if (this.mode === 'biome') {
      for (const [b, f] of g.stats.biomes.slice(0, 8)) {
        const chip = document.createElement('span');
        chip.innerHTML = `<i style="background:${BIOME_DEBUG_COLORS[b]}"></i>${b} ${Math.round(f * 100)}%`;
        this.legend.appendChild(chip);
      }
    } else {
      this.legend.textContent = this.mode === 'temperature' ? 'Annual mean surface temperature: blue −30°C → red 40°C'
        : this.mode === 'moisture' ? 'Moisture index: brown (dry) → green → blue (wet)'
        : 'Elevation above sea level';
    }
    this.drawOverlay();
  }

  private drawOverlay() {
    const g = this.grid;
    const ctx = this.overlay.getContext('2d');
    if (!g || !ctx) return;
    ctx.clearRect(0, 0, g.width, g.height);
    if (this.wind) {
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 1;
      const step = Math.max(8, Math.round(g.width / 24));
      for (let j = step / 2; j < g.height; j += step) {
        for (let i = step / 2; i < g.width; i += step) {
          const c = Math.floor(j) * g.width + Math.floor(i);
          const u = g.windU[c], v = g.windV[c];
          const len = Math.hypot(u, v) || 1;
          const s = step * 0.42;
          const x1 = i + (u / len) * s, y1 = j - (v / len) * s;
          ctx.beginPath();
          ctx.moveTo(i - (u / len) * s, j + (v / len) * s);
          ctx.lineTo(x1, y1);
          const a = Math.atan2(y1 - j, x1 - i);
          ctx.lineTo(x1 - Math.cos(a - 0.5) * 3, y1 - Math.sin(a - 0.5) * 3);
          ctx.moveTo(x1, y1);
          ctx.lineTo(x1 - Math.cos(a + 0.5) * 3, y1 - Math.sin(a + 0.5) * 3);
          ctx.stroke();
        }
      }
    }
    if (this.marker) {
      const [lat, lon] = this.marker;
      const x = ((lon + Math.PI) / (2 * Math.PI)) * g.width;
      const y = ((Math.PI / 2 - lat) / Math.PI) * g.height;
      ctx.fillStyle = '#ffb27a';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
}
