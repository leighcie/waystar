import GUI from 'lil-gui';
import type { Controller } from 'lil-gui';
import { parseSeed, randomSeed, seedToString } from '../core/rng';
import { resetWarpSeen } from '../space/Travel';
import type { PlanetInfo } from '../galaxy/Galaxy';

export interface DebugStats {
  patches: number;
  queued: number;
  depth: number;
  lagging: number;
  altitude: string;
  plants: number;
  creatures: number;
  renderScale: string;
}

export interface ClimateSettings {
  overlay: number;
  showMap: boolean;
  mapMode: 'biome' | 'temperature' | 'moisture' | 'elevation';
  wind: boolean;
  autoSeason: boolean;
  season: number;
}

export interface DebugHooks {
  loadSeed(seed: bigint): void;
  warpTo(index: number): void;
  land(): void;
  settings: { bloom: boolean; postFx: boolean; timeScale: number; showFps: boolean; dynamicRes: boolean };
  applySettings(): void;
  setWireframe(v: boolean): void;
  setSplitFactor(v: number): void;
  setFrozen(v: boolean): void;
  stats: DebugStats;
  climate: ClimateSettings;
  applyClimate(): void;
  life: { flora: boolean; fauna: boolean; density: number };
  forceEvent(id: string): void;
  finishEvent(): void;
}

/** lil-gui debug panel. Grows each phase (biome overlay, force events…). */
export class DebugPanel {
  readonly gui: GUI;
  private state = { seed: '', wireframe: false, splitFactor: 2, freeze: false };
  private seedCtrl: Controller;
  private planetsFolder: GUI;

  constructor(private hooks: DebugHooks, open: boolean) {
    this.gui = new GUI({ title: 'Waystar debug' });
    if (!open) this.gui.close();

    const world = this.gui.addFolder('World');
    this.seedCtrl = world.add(this.state, 'seed').name('Seed');
    world.add({ go: () => hooks.loadSeed(parseSeed(this.state.seed)) }, 'go').name('Regenerate from seed');
    world.add({ go: () => hooks.loadSeed(randomSeed()) }, 'go').name('Random seed');

    const terrain = this.gui.addFolder('Terrain LOD');
    terrain.add(this.state, 'wireframe').name('Wireframe').onChange((v: boolean) => hooks.setWireframe(v));
    terrain.add(this.state, 'splitFactor', 1, 6, 0.25).name('Detail (split factor)').onChange((v: number) => hooks.setSplitFactor(v));
    terrain.add(this.state, 'freeze').name('Freeze LOD').onChange((v: boolean) => hooks.setFrozen(v));
    terrain.add(hooks.stats, 'patches').name('Visible patches').listen().disable();
    terrain.add(hooks.stats, 'depth').name('Deepest level').listen().disable();
    terrain.add(hooks.stats, 'queued').name('Meshing queue').listen().disable();
    terrain.add(hooks.stats, 'lagging').name('Patches awaiting detail').listen().disable();
    terrain.add(hooks.stats, 'altitude').name('Altitude').listen().disable();

    const climate = this.gui.addFolder('Climate & biomes');
    climate.add(hooks.climate, 'overlay', { None: 0, Temperature: 1, Moisture: 2, Biome: 3 }).name('Planet overlay (V)').listen().onChange(() => hooks.applyClimate());
    climate.add(hooks.climate, 'showMap').name('Climate map (M)').listen().onChange(() => hooks.applyClimate());
    climate.add(hooks.climate, 'mapMode', ['biome', 'temperature', 'moisture', 'elevation']).name('Map shows').onChange(() => hooks.applyClimate());
    climate.add(hooks.climate, 'wind').name('Wind arrows').onChange(() => hooks.applyClimate());
    climate.add(hooks.climate, 'autoSeason').name('Seasons advance').listen();
    climate.add(hooks.climate, 'season', -1, 1, 0.01).name('Season (−1 N winter … +1 N summer)').listen()
      .onChange(() => { hooks.climate.autoSeason = false; });

    const life = this.gui.addFolder('Life');
    life.add(hooks.life, 'flora').name('Plants');
    life.add(hooks.life, 'fauna').name('Creatures');
    life.add(hooks.life, 'density', 0, 1, 0.05).name('Plant density');
    life.add(hooks.stats, 'plants').name('Plants drawn').listen().disable();
    life.add(hooks.stats, 'creatures').name('Creatures active').listen().disable();

    const ev = this.gui.addFolder('Events');
    const evState = { event: 'crop_failure' };
    ev.add(evState, 'event', ['crop_failure', 'babysitting', 'shelter_rebuild', 'flood', 'volcano', 'bazaar', 'race', 'migration', 'festival']).name('Event');
    ev.add({ go: () => hooks.forceEvent(evState.event) }, 'go').name('Start it now (at village)');
    ev.add({ go: () => hooks.finishEvent() }, 'go').name('Finish current event ★★★');

    const render = this.gui.addFolder('Rendering');
    render.add(hooks.settings, 'bloom').name('Bloom').onChange(() => hooks.applySettings());
    render.add(hooks.settings, 'postFx').name('Post-processing').onChange(() => hooks.applySettings());
    render.add(hooks.settings, 'showFps').name('Show FPS').onChange(() => hooks.applySettings());
    render.add(hooks.settings, 'dynamicRes').name('Dynamic resolution');
    render.add(hooks.stats, 'renderScale').name('Render scale').listen().disable();
    render.add(hooks.settings, 'timeScale', 0.1, 3, 0.1).name('Time scale');

    const travel = this.gui.addFolder('Travel');
    travel.add({ go: () => hooks.land() }, 'go').name('Land (from orbit)');
    travel.add({ go: resetWarpSeen }, 'go').name('Reset "warp seen" (unskippable)');
    this.planetsFolder = travel.addFolder('Warp to planet');
  }

  setWorld(seed: bigint, planets: PlanetInfo[]) {
    this.state.seed = seedToString(seed);
    this.seedCtrl.updateDisplay();
    for (const c of [...this.planetsFolder.controllers]) c.destroy();
    planets.forEach((p, i) => {
      this.planetsFolder.add({ go: () => this.hooks.warpTo(i) }, 'go').name(`${i}: ${p.params.name} (${p.params.event.title})`);
    });
    // New world: reset per-world toggles.
    this.state.wireframe = false;
    this.state.freeze = false;
    this.state.splitFactor = 2;
    this.gui.controllersRecursive().forEach((c) => c.updateDisplay());
  }
}
