import { Group, PerspectiveCamera, Texture, Vector3, WebGLCubeRenderTarget, WebGLRenderer } from 'three';
import type { Sector } from '../galaxy/Galaxy';
import { Rng } from '../core/rng';
import { PlanetBody, BakeSizes } from './PlanetBody';
import { Starfield } from './Starfield';
import { bakeNebula, Sun } from './Sky';
import type { Travel } from './Travel';
import { WorkerPool } from '../terrain/WorkerPool';
import { computeClimate } from '../climate/climateClient';
import { prewarmBakes } from '../render/bakeCube';
import { cloudBakeFragment, surfaceBakeFragment } from '../shaders/planet';
import { nebulaBakeFragment } from '../shaders/misc';
import { Texture as ThreeTexture, Vector3 as V3 } from 'three';

export interface Quality {
  surface: number;
  clouds: number;
  nebula: number;
  stars: number;
}

export const QUALITY: Record<'high' | 'low', Quality> = {
  high: { surface: 512, clouds: 256, nebula: 768, stars: 9000 },
  low: { surface: 128, clouds: 64, nebula: 256, stars: 4000 },
};

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** Everything that depends on the current sector's seed. */
export class SpaceWorld {
  readonly group = new Group();
  readonly planets: PlanetBody[] = [];
  readonly farStars: Starfield;
  readonly nearStars: Starfield;
  readonly sun: Sun;
  readonly pool = new WorkerPool();
  private nebulaRT: WebGLCubeRenderTarget | null = null;
  /** Milliseconds spent in each load stage (for profiling). */
  readonly timings: Record<string, number> = {};

  constructor(private renderer: WebGLRenderer, readonly sector: Sector, private quality: Quality) {
    const rng = new Rng(sector.seed).fork('stars');
    this.farStars = new Starfield(rng.fork('far'), { count: quality.stars, near: false, streak: 0.55 }, sector.nebula.bandNormal);
    this.nearStars = new Starfield(rng.fork('near'), { count: 1100, near: true, streak: 900, boxSize: 5000, brightness: 0.45 });
    this.sun = new Sun(sector.sunColor, sector.sunDir);
    this.group.add(this.farStars.mesh, this.nearStars.mesh, this.sun.mesh);
  }

  get background(): Texture | null {
    return this.nebulaRT?.texture ?? null;
  }

  /** Bakes the sky and every planet, then waits for each planet's root terrain patches. */
  async build(progress: (text: string) => void) {
    const n = this.sector.planets.length;
    let mark = performance.now();
    const lap = (name: string) => { const now = performance.now(); this.timings[name] = Math.round(now - mark); mark = now; };
    progress('Simulating climates…');
    // Start compiling the bake shaders right away (in parallel where supported).
    const t = { value: null as ThreeTexture | null };
    const v = { value: new V3() };
    const f = { value: 0 };
    await prewarmBakes(this.renderer, [
      { fragmentShader: nebulaBakeFragment, uniforms: { uColA: v, uColB: v, uColC: v, uBand: v, uOffset: v, uDensity: f } },
      { fragmentShader: surfaceBakeFragment, uniforms: { uOffset: v, uSea: f, uGeo: f } },
      { fragmentShader: cloudBakeFragment, uniforms: { uOffset: v, uCover: f, tClimate: t } },
    ]).catch(() => undefined);
    lap('shader prewarm');
    // All planets' climates run in parallel workers while the sky bakes.
    const climates = Promise.all(this.sector.planets.map(({ params: p }) => computeClimate({
      terrain: p.terrain, meanTempC: p.meanTempC, axialTiltDeg: p.axialTiltDeg, dayLengthHours: p.dayLengthHours,
      atmosphereDensity: p.atmosphereDensity, humidity: p.humidity, geo: p.geoActivity, exotics: p.exotics,
    })));
    await nextFrame();
    this.nebulaRT = bakeNebula(this.renderer, this.sector.nebula, this.quality.nebula);
    lap('nebula');
    // Surface bakes (GPU) overlap with the climate workers (CPU).
    const surfaces = [];
    for (let i = 0; i < n; i++) {
      progress(`Charting worlds… ${i + 1}/${n}`);
      await nextFrame();
      surfaces.push(PlanetBody.bakeSurface(this.renderer, this.sector.planets[i], this.quality.surface));
    }
    lap('surface bakes');
    progress('Simulating climates…');
    const grids = await climates;
    lap('climate wait');
    const sizes: BakeSizes = { surface: this.quality.surface, clouds: this.quality.clouds };
    progress('Painting biomes…');
    for (let i = 0; i < n; i++) {
      await nextFrame();
      const body = new PlanetBody(this.renderer, this.sector.planets[i], this.sector.sunColor, sizes, this.pool, grids[i], surfaces[i]);
      this.planets.push(body);
      this.group.add(body.group, body.terrain.root);
    }
    lap('planets (clouds + LUTs)');
    progress('Shaping terrain…');
    this.pool.pump();
    while (!this.planets.every((p) => p.terrain.ready)) {
      await nextFrame();
      this.pool.pump();
    }
    lap('terrain roots');
  }

  setResolution(w: number, h: number, pr: number) {
    this.farStars.setResolution(w, h, pr);
    this.nearStars.setResolution(w, h, pr);
  }

  updateRotations(time: number) {
    for (const p of this.planets) p.updateRotation(time, this.sector.sunDir);
  }

  update(time: number, shipWorldPos: Vector3, cameraWorld: Vector3, camera: PerspectiveCamera, travel: Travel) {
    for (const p of this.planets) p.update(time, shipWorldPos, cameraWorld, this.sector.sunDir);
    this.pool.pump();
    this.farStars.update(time, travel.velDir, travel.warp);
    this.nearStars.update(time, travel.velDir, travel.warp, travel.nearOffset);
    this.sun.update(camera);
  }

  bodyFor(info: unknown): PlanetBody | undefined {
    return this.planets.find((p) => p.info === info);
  }

  set wireframe(v: boolean) {
    for (const p of this.planets) p.wireframe = v;
  }

  dispose() {
    for (const p of this.planets) p.dispose();
    this.pool.dispose();
    this.farStars.dispose();
    this.nearStars.dispose();
    this.sun.dispose();
    this.nebulaRT?.dispose();
    this.group.removeFromParent();
  }
}
