import {
  ACESFilmicToneMapping, Clock, Color, DirectionalLight, HemisphereLight, PerspectiveCamera, Scene, Vector2,
  Vector3, WebGLRenderer,
} from 'three';
import Stats from 'three/addons/libs/stats.module.js';
import { Galaxy } from '../galaxy/Galaxy';
import { seedToString } from '../core/rng';
import { damp, smoothstep } from '../core/math';
import { PostFX } from '../render/PostFX';
import { UI } from '../ui/UI';
import { DebugPanel, DebugStats } from '../debug/DebugPanel';
import { Ship } from '../space/Ship';
import { ShipCamera } from '../space/ShipCamera';
import { Travel, lookQuaternion } from '../space/Travel';
import { SelectionRing } from '../space/SelectionRing';
import { SpaceWorld, QUALITY } from '../space/SpaceWorld';
import { PlanetFlight } from '../space/PlanetFlight';
import { overlayUniform, type PlanetBody } from '../space/PlanetBody';
import { ClimateMap } from '../ui/ClimateMap';
import { LAPSE } from '../climate/ClimateSim';
import { classify } from '../climate/biomes';
import type { ClimateSettings } from '../debug/DebugPanel';
import { Flora } from '../life/Flora';
import { Fauna } from '../life/Fauna';
import { BEHAVIOR_LABEL } from '../life/creatures';
import { KIND_INFO } from '../life/plants';
import { Village } from '../village/Village';
import { planVillage, VillagePlan } from '../village/villagePlan';
import { ARCHITECTURE_LABEL } from '../species/SpeciesGen';
import { Player } from '../player/Player';
import { speak } from '../ui/voice';
import { Quaternion } from 'three';
import { EventRuntime, Reward } from '../events/EventRuntime';
import { EVENT_FACTORIES } from '../events/registry';
import type { EventId } from '../events/EventCatalog';

export interface GameOptions {
  seed: bigint;
  quality: 'high' | 'low';
  /** Auto-select this planet index after load (for testing/screenshots). */
  autoWarp: number | null;
  debugOpen: boolean;
  /** Test hook: freeze the warp at this many seconds in. */
  holdWarpAt: number | null;
}

const LY_PER_METER = 1 / 250_000;
const MOON = new Color(0.55, 0.65, 1.0);

const HINTS: Record<string, string> = {
  free: '<b>Drag</b> look around · <b>Scroll</b> zoom · <b>Hover</b> scan a world · <b>Click</b> set course',
  orbit: '<b>L</b> or <b>click the planet</b> to land · <b>Click</b> another world to warp · <b>Drag</b> look around',
  descending: '<b>Drag</b> look around · <b>Scroll</b> zoom',
  ascending: '<b>Drag</b> look around · <b>Scroll</b> zoom',
  landed: '<b>E</b> step outside · <b>F</b> hover flight · <b>T</b> take off · <b>C</b> scan life · <b>Drag</b> look around · <b>Scroll</b> zoom',
  foot: '<b>WASD</b> walk · <b>Shift</b> run · <b>Space</b> jump (hold for jetpack) · <b>E</b> interact · <b>P</b> 1st/3rd person · <b>C</b> scan · <b>Drag</b> look',
  hover: '<b>W/S</b> fly · <b>A/D</b> turn · <b>Q/E</b> down/up · <b>Shift</b> boost · <b>C</b> scan · <b>L</b> land · <b>T</b> take off',
};

export class Game {
  readonly renderer: WebGLRenderer;
  readonly camera: PerspectiveCamera;
  readonly scene = new Scene();
  private post: PostFX;
  private ui: UI;
  private debug: DebugPanel;
  private stats: Stats;

  private ship = new Ship();
  private shipCam = new ShipCamera();
  private travel = new Travel();
  private flight = new PlanetFlight();
  private ring = new SelectionRing();
  private sunLight = new DirectionalLight(0xffffff, 2.6);
  private hemi = new HemisphereLight(0x8899ff, 0x080810, 0.35);
  private world: SpaceWorld | null = null;
  private hovered: PlanetBody | null = null;
  private loading = false;
  private time = 0;
  private clock = new Clock();
  private size = { w: 1, h: 1 };
  private pointer = { x: -1, y: -1, inside: false, down: false, dragging: false, sx: 0, sy: 0, id: -1 };
  private keys = new Set<string>();
  private tmp = new Vector3();
  private tmp2 = new Vector3();
  private camWorld = new Vector3();
  private warpCenter = new Vector2(0.5, 0.5);
  private day = 0;
  loadTimings: Record<string, number> = {};
  private hemiSpace = new Color();

  readonly settings = { bloom: true, postFx: true, timeScale: 1, showFps: false, dynamicRes: true };
  private basePixelRatio = Math.min(window.devicePixelRatio, 1.5);
  /** Dynamic resolution: render scale adapts so frames stay near 60 fps. */
  /**
   * Adaptive quality ladder: level 0 = 4×MSAA at full res, 1 = FXAA at full res,
   * 2+ = FXAA with the render scale stepping down 10% per level (to 60%).
   */
  private res = { level: 0, scale: 1, acc: 0, frames: 0, last: performance.now(), badStreak: 0, cooldown: 0, goodStreak: 0 };
  readonly climate: ClimateSettings = { overlay: 0, showMap: false, mapMode: 'biome', wind: true, autoSeason: true, season: 0 };
  private climateMap: ClimateMap;
  /** Plants and creatures of the planet we're near (built below ~2.5 km, dropped above ~3.5 km). */
  private life: { body: PlanetBody; flora: Flora; fauna: Fauna; village: Village | null; events: EventRuntime | null } | null = null;
  /** Supplies earned from events (Phase 8 turns these into ship resources). */
  readonly cargo = { fuel: 0, parts: 0, food: 0, keepsakes: [] as string[] };
  private eventScores = new Map<PlanetBody, number>();
  /** Debug: event to run on the next village instead of the planet's own. */
  readonly eventDebug = { event: '' as EventId | '' };
  private villagePlans = new Map<PlanetBody, VillagePlan | null>();
  private player: Player | null = null;
  /** Reference "forward" for the walking camera, in the planet frame (parallel-transported). */
  private footFwd = new Vector3(0, 0, 1);
  private footQuat = new Quaternion();
  private savedCam = { distance: 34, yaw: 0, pitch: 0 };
  private nearVillager: import('../village/Village').Villager | null = null;
  readonly lifeSettings = { flora: true, fauna: true, density: 1 };
  private camLocal = new Vector3();
  private mapBody: PlanetBody | null = null;
  readonly lodStats: DebugStats = { patches: 0, queued: 0, depth: 0, lagging: 0, altitude: '—', renderScale: '100%', plants: 0, creatures: 0 };

  constructor(private container: HTMLElement, private opts: GameOptions) {
    this.renderer = new WebGLRenderer({ antialias: false, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(this.basePixelRatio);
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    container.appendChild(this.renderer.domElement);

    this.camera = new PerspectiveCamera(60, 1, 0.5, 2e7);
    this.scene.add(this.ship.root, this.ring.mesh, this.sunLight, this.sunLight.target, this.hemi);

    this.post = new PostFX(this.renderer, this.scene, this.camera);
    this.ui = new UI(container);
    this.climateMap = new ClimateMap(this.ui.root);
    this.stats = new Stats();
    this.stats.dom.style.display = 'none';
    this.stats.dom.style.left = 'auto';
    this.stats.dom.style.right = '260px';
    document.body.appendChild(this.stats.dom);

    this.debug = new DebugPanel({
      loadSeed: (s) => void this.loadSeed(s),
      warpTo: (i) => this.warpTo(i),
      land: () => this.land(),
      settings: this.settings,
      applySettings: () => this.applySettings(),
      setWireframe: (v) => { if (this.world) this.world.wireframe = v; },
      setSplitFactor: (v) => this.world?.planets.forEach((p) => { p.terrain.splitFactor = v; }),
      setFrozen: (v) => this.world?.planets.forEach((p) => { p.terrain.frozen = v; }),
      stats: this.lodStats,
      climate: this.climate,
      applyClimate: () => this.applyClimate(),
      life: this.lifeSettings,
      forceEvent: (id) => this.forceEvent(id as EventId),
      finishEvent: () => this.life?.events?.finish(1),
    }, opts.debugOpen);

    this.travel.onWarpStart = (p) => this.ui.toast(`Warp engaged. Destination: ${p.params.name}.`, 2500);
    this.travel.onArrive = (p) => {
      const body = this.world?.bodyFor(p);
      if (body) this.flight.attach(body, this.ship);
      this.ui.toast(`Arrived at ${p.params.name}. ${p.params.event.hint} Press L to land.`, 6500);
      this.shipCam.rest();
    };
    this.flight.onLanded = () => {
      const b = this.flight.body!;
      this.shipCam.frame(0.6, 0.3);
      this.ui.toast(`Touchdown on ${b.name}. The ${b.info.params.speciesName} will meet you here in a later phase.`, 5000);
    };
    this.flight.onOrbit = () => this.ui.toast(`Back in orbit of ${this.flight.body!.name}.`, 2500);

    this.travel.holdAt = opts.holdWarpAt;
    this.bindInput();
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  /** Snapshot for tests/debugging. */
  get debugState() {
    return {
      loading: this.loading,
      ready: !!this.world,
      travel: this.travel.state,
      warp: this.travel.warp,
      warpTime: this.travel.warpTime,
      flight: this.flight.mode,
      ...this.lodStats,
      altitudeM: this.flight.altitude,
      onFoot: !!this.player,
      event: this.life?.events ? { state: this.life.events.state, id: this.life.events.event?.id ?? this.life.events.eventId, stage: this.life.events.stageTitle, objectives: this.life.events.objectives.map((o) => `${o.text} ${o.have}/${o.need}`) } : null,
      cargo: { ...this.cargo },
      village: this.life?.village?.plan.name ?? null,
    };
  }

  start() {
    this.renderer.setAnimationLoop(() => this.frame());
  }

  async loadSeed(seed: bigint) {
    if (this.loading) return;
    this.loading = true;
    this.ui.hideCard();
    this.ui.setLoading('Charting the sector…');
    try {
      this.world?.dispose();
      if (this.player) this.boardShip();
      this.disposeLife();
      this.villagePlans.clear();
      this.world = null;
      this.hovered = null;
      this.travel.reset();
      this.flight.detach();

      const tGen = performance.now();
      const sector = new Galaxy(seed).sector(0, 0, 0);
      this.loadTimings = { 'sector generation': Math.round(performance.now() - tGen) };
      const world = new SpaceWorld(this.renderer, sector, QUALITY[this.opts.quality]);
      await world.build((text) => this.ui.setLoading(text));
      world.setResolution(...this.drawingSize(), this.renderer.getPixelRatio());
      Object.assign(this.loadTimings, world.timings);

      this.world = world;
      this.scene.add(world.group);
      this.scene.background = world.background;
      this.scene.backgroundIntensity = 1;

      this.sunLight.color.copy(sector.sunColor);
      this.sunLight.position.copy(sector.sunDir).multiplyScalar(100);
      this.hemiSpace.copy(sector.nebula.colorA).lerp(new Color(1, 1, 1), 0.5);
      this.hemi.color.copy(this.hemiSpace);

      // Start facing the first world (slightly off-center for composition).
      this.ship.worldPos.set(0, 0, 0);
      const dir0 = sector.planets[0].position.clone().normalize();
      const off = dir0.clone().applyAxisAngle(new Vector3(0, 1, 0), 0.28).normalize();
      this.ship.quaternion.copy(lookQuaternion(off, new Vector3(0, 1, 0)));
      this.shipCam.rest();

      this.ui.setSector(sector.name, seedToString(seed));
      this.debug.setWorld(seed, sector.planets);
      const url = new URL(window.location.href);
      url.searchParams.set('seed', seedToString(seed));
      window.history.replaceState(null, '', url);
    } finally {
      this.loading = false;
      this.ui.setLoading(null);
    }
    this.ui.showTitle();
    if (this.opts.autoWarp !== null) {
      const i = this.opts.autoWarp;
      this.opts.autoWarp = null;
      window.setTimeout(() => this.warpTo(i), 1200);
    }
  }

  warpTo(index: number) {
    const p = this.world?.sector.planets[index];
    if (!p || this.flight.onSurface) return;
    const from = this.flight.body;
    this.flight.detach();
    if (this.travel.start(p, this.ship)) {
      this.shipCam.recenter();
      if (this.opts.holdWarpAt !== null) { this.shipCam.yaw = 0; this.shipCam.pitch = 0.12; }
      this.ui.toast(`Course set for ${p.params.name}.`, 2000);
    } else if (from) {
      this.flight.attach(from, this.ship);
    }
  }

  land() {
    if (this.flight.mode === 'orbit' || this.flight.mode === 'hover') {
      const plan = this.flight.mode === 'orbit' ? this.villagePlanFor(this.flight.body!) : null;
      this.flight.land(this.world!.sector.sunDir, plan?.landing);
      this.shipCam.recenter();
      if ((this.flight.mode as string) === 'descending') this.ui.toast(`Beginning descent to ${this.flight.body!.name}.`, 2500);
    }
  }

  /** The planet's village plan (computed once, deterministic). */
  villagePlanFor(body: PlanetBody): VillagePlan | null {
    if (!this.villagePlans.has(body)) this.villagePlans.set(body, planVillage(body));
    return this.villagePlans.get(body)!;
  }

  // ---------------------------------------------------------------- on foot

  private exitShip() {
    const body = this.flight.body;
    if (!body || this.flight.mode !== 'landed' || this.player) return;
    const player = new Player(body);
    const side = new Vector3(1, 0, 0).applyQuaternion(this.flight.localQuat);
    const fwd = new Vector3(0, 0, 1).applyQuaternion(this.flight.localQuat);
    player.spawnNear(this.flight.localPos, side, fwd);
    this.scene.add(player.root);
    this.player = player;
    this.footFwd.copy(player.facing);
    const c = this.shipCam;
    this.savedCam = { distance: c.distance, yaw: c.yaw, pitch: c.pitch };
    c.minDistance = 2.5; c.maxDistance = 30; c.distance = 6.5; c.yaw = 0; c.pitch = 0.22; c.recentering = false;
    const plan = this.villagePlanFor(body);
    this.ui.toast(plan ? `You step out onto ${body.name}. The village of ${plan.name} is just ahead.` : `You step out onto ${body.name}.`, 4500);
  }

  private boardShip() {
    if (!this.player) return;
    this.player.dispose();
    this.player = null;
    const c = this.shipCam;
    c.firstPerson = false;
    c.minDistance = 14; c.maxDistance = 160;
    c.distance = this.savedCam.distance; c.yaw = this.savedCam.yaw; c.pitch = this.savedCam.pitch;
    this.ui.hideDialogue();
    this.ui.toast('Back aboard. T to take off, F to hover.', 2500);
  }

  interact() {
    if (this.player) {
      const rt = this.life?.events;
      if (rt?.press()) return;
      if (rt && this.nearVillager === rt.giver) {
        this.talkToGiver(rt);
        return;
      }
      if (this.nearVillager && this.life?.village) {
        const v = this.nearVillager;
        const village = this.life.village;
        const sp = village.plan.species;
        const plant = this.life.flora.species[0]?.name;
        const creature = this.life.fauna.species[0]?.name;
        const line = village.talk(v, { plant, creature });
        this.ui.showDialogue(v.name, `${sp.name} · ${sp.personality}`, line.alien, line.english);
        speak(line.alien, sp.voicePitch, sp.voiceRate);
        return;
      }
      if (this.shipDistance() < 8) this.boardShip();
      return;
    }
    if (this.flight.mode === 'landed' && !this.travel.busy) this.exitShip();
  }

  talkToGiver(rt: EventRuntime) {
    const g = rt.giver;
    if (rt.state === 'available') {
      rt.say(g, rt.begin(), 10);
    } else if (rt.state === 'active') {
      rt.say(g, `${rt.stageTitle || 'Keep going'}! You are doing wonderfully.`, 5);
    } else if (rt.lastScore < 0.95) {
      rt.say(g, `Shall we try again? ${rt.begin()}`, 10);
    } else {
      rt.say(g, 'Thanks to you, everything is right again. You are always welcome here, friend.', 7);
    }
  }

  private onEventFinish(body: PlanetBody, r: Reward) {
    this.eventScores.set(body, Math.max(r.score, this.eventScores.get(body) ?? 0));
    this.cargo.fuel += r.fuel;
    this.cargo.parts += r.parts;
    this.cargo.food += r.food;
    this.cargo.keepsakes.push(r.keepsake);
    window.setTimeout(() => this.ui.showReward(r), 1500);
  }

  /** Debug: start an event right away at the current village. */
  forceEvent(id: EventId) {
    this.eventDebug.event = id;
    const rt = this.life?.events;
    if (!rt) { this.ui.toast('Land at a village first (the event starts when you get there).', 3000); return; }
    rt.say(rt.giver, rt.begin(id), 8);
  }

  private shipDistance(): number {
    return this.player ? this.player.localPos.distanceTo(this.flight.localPos) : Infinity;
  }

  /** Walking: input → player physics, and the camera follows in the player's local frame. */
  private updateFoot(dt: number) {
    const p = this.player!;
    const body = this.flight.body!;
    const upL = p.localPos.clone().normalize();
    this.footFwd.addScaledVector(upL, -this.footFwd.dot(upL));
    if (this.footFwd.lengthSq() < 1e-8) this.footFwd.copy(p.facing);
    this.footFwd.normalize();
    const xL = upL.clone().cross(this.footFwd);
    const yaw = this.shipCam.yaw;
    const camF = xL.clone().multiplyScalar(-Math.sin(yaw)).addScaledVector(this.footFwd, Math.cos(yaw)).normalize();
    const camR = camF.clone().cross(upL);
    const k = this.keys;
    const f = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    const s = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const dir = camF.clone().multiplyScalar(f).addScaledVector(camR, s);
    if (dir.lengthSq() > 0) dir.normalize();
    const locked = !!this.life?.events?.lockMovement;
    if (locked) dir.set(0, 0, 0);
    const space = k.has('Space') && !locked;
    if (this.shipCam.firstPerson) p.facing.copy(camF);
    p.update(dt, { dir, run: k.has('ShiftLeft') || k.has('ShiftRight'), jump: space, jetpack: space },
      this.life?.village?.colliders ?? [], body.info.params.gravity);
    p.visible = !this.shipCam.firstPerson;
    p.apply(this.ship.worldPos, dt);
    const upW = upL.clone().applyQuaternion(body.rotation);
    const fwdW = this.footFwd.clone().applyQuaternion(body.rotation);
    this.footQuat.copy(lookQuaternion(fwdW, upW));
  }

  private applyClimate() {
    overlayUniform.value = this.climate.overlay;
    this.climateMap.visible = this.climate.showMap;
    if (this.climateMap.mode !== this.climate.mapMode) this.climateMap.setMode(this.climate.mapMode);
    if (this.climateMap.wind !== this.climate.wind) this.climateMap.setWind(this.climate.wind);
  }

  private applySettings() {
    this.post.bloomEnabled = this.settings.bloom;
    this.stats.dom.style.display = this.settings.showFps ? 'block' : 'none';
  }

  private drawingSize(): [number, number] {
    const v = this.renderer.getDrawingBufferSize(new Vector2());
    return [v.x, v.y];
  }

  private resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.size = { w, h };
    const pr = this.basePixelRatio * this.res.scale;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.post.setSize(w, h, pr);
    this.world?.setResolution(...this.drawingSize(), pr);
  }

  /**
   * Adjusts render scale from the measured frame time (once per second). Drops
   * quickly when frames run long; creeps back up after sustained headroom.
   */
  private updateDynamicResolution() {
    const r = this.res;
    const now = performance.now();
    r.acc += now - r.last;
    r.last = now;
    r.frames++;
    if (r.acc < 1000) return;
    const avg = r.acc / r.frames;
    r.acc = 0;
    r.frames = 0;
    r.cooldown = Math.max(0, r.cooldown - 1);
    const MAX_LEVEL = 5;
    let next = r.level;
    if (!this.settings.dynamicRes) next = 0;
    else if (avg > 18.5) {
      // Two slow seconds in a row (ignores one-off hitches such as a burst of terrain meshing).
      r.goodStreak = 0;
      if (++r.badStreak >= 2 && r.level < MAX_LEVEL) { next = r.level + 1; r.cooldown = 20; r.badStreak = 0; }
    } else if (avg < 17.4) {
      r.badStreak = 0;
      if (++r.goodStreak >= 4 && r.cooldown === 0 && r.level > 0) { next = r.level - 1; r.goodStreak = 0; r.cooldown = 6; }
    } else { r.goodStreak = 0; r.badStreak = 0; }
    if (next !== r.level) {
      r.level = next;
      this.post.setAntialias(next === 0 ? 4 : 0);
      const scale = next <= 1 ? 1 : 1 - 0.1 * (next - 1);
      if (scale !== r.scale) { r.scale = scale; this.resize(); }
    }
    this.lodStats.renderScale = `${Math.round(r.scale * 100)}% · ${r.level === 0 ? 'MSAA' : 'FXAA'}`;
  }

  // ---------------------------------------------------------------- input

  private bindInput() {
    const c = this.renderer.domElement;
    c.addEventListener('pointerdown', (e) => {
      if (this.pointer.down) return;
      Object.assign(this.pointer, { down: true, dragging: false, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, id: e.pointerId });
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', (e) => {
      const p = this.pointer;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      Object.assign(p, { x: e.clientX, y: e.clientY, inside: true });
      if (p.down && e.pointerId === p.id) {
        if (!p.dragging && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > 5) p.dragging = true;
        if (p.dragging && this.travel.state !== 'warping') this.shipCam.drag(dx, dy);
      }
    });
    const end = (e: PointerEvent) => {
      const p = this.pointer;
      if (!p.down || e.pointerId !== p.id) return;
      const wasClick = !p.dragging;
      p.down = false;
      p.dragging = false;
      if (wasClick && e.type === 'pointerup') this.click();
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('pointerleave', () => { this.pointer.inside = false; });
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.shipCam.zoom(e.deltaY); }, { passive: false });
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      this.keys.add(e.code);
      if (e.repeat) return;
      if (this.life?.events?.onKey(e.code)) { e.preventDefault(); return; }
      switch (e.code) {
        case 'Space':
        case 'Escape': this.travel.skip(); e.preventDefault(); break;
        case 'KeyL': if (!this.player) this.land(); break;
        case 'KeyE':
          this.interact();
          break;
        case 'KeyP':
          if (this.player) {
            this.shipCam.firstPerson = !this.shipCam.firstPerson;
            if (this.shipCam.firstPerson) this.shipCam.pitch = 0;
          }
          break;
        case 'KeyT':
          if (!this.player && (this.flight.mode === 'landed' || this.flight.mode === 'hover')) {
            this.flight.takeOff();
            this.shipCam.recenter();
            this.ui.toast('Climbing back to orbit…', 2000);
          }
          break;
        case 'KeyM':
          this.climate.showMap = !this.climate.showMap;
          this.applyClimate();
          break;
        case 'KeyV':
          this.climate.overlay = (this.climate.overlay + 1) % 4;
          this.applyClimate();
          this.ui.toast(`Overlay: ${['off', 'temperature', 'moisture', 'biomes'][this.climate.overlay]}`, 1500);
          break;
        case 'KeyC':
          this.scan();
          break;
        case 'KeyF':
          if (!this.player && (this.flight.mode === 'landed' || this.flight.mode === 'hover')) this.flight.toggleHover();
          break;
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  private click() {
    const body = this.hovered;
    if (!body || this.travel.busy) return;
    if (body === this.flight.body) {
      if (this.flight.mode === 'orbit') this.land();
      return;
    }
    if (this.flight.onSurface) {
      this.ui.toast('Take off first (T), then pick your next world.');
      return;
    }
    this.warpTo(this.world!.planets.indexOf(body));
  }

  /** Screen-space pick with a generous minimum radius so far-off worlds are easy to hit. */
  private pick(): PlanetBody | null {
    if (!this.world || !this.pointer.inside) return null;
    const { w, h } = this.size;
    const tanHalf = Math.tan((this.camera.fov * Math.PI) / 360);
    let best: PlanetBody | null = null;
    let bestDepth = Infinity;
    for (const body of this.world.planets) {
      // The planet you're standing on isn't a pick target.
      if (body === this.flight.body && this.flight.onSurface) continue;
      const v = this.tmp.copy(body.group.position).applyMatrix4(this.camera.matrixWorldInverse);
      if (v.z > -1) continue; // behind the camera
      const depth = -v.z;
      v.applyMatrix4(this.camera.projectionMatrix);
      const sx = (v.x * 0.5 + 0.5) * w;
      const sy = (-v.y * 0.5 + 0.5) * h;
      const rpx = (body.atmosphereRadius / depth / tanHalf) * (h / 2);
      const hitR = Math.max(rpx * 1.05, 18);
      if (Math.hypot(this.pointer.x - sx, this.pointer.y - sy) < hitR && depth < bestDepth) {
        best = body;
        bestDepth = depth;
      }
    }
    return best;
  }

  /** Keeps the chase camera above the terrain of the planet we're attached to. */
  private clampCamera = (pos: Vector3) => {
    const body = this.flight.body;
    if (!body) return;
    const local = this.tmp2.copy(this.ship.worldPos).add(pos).sub(body.info.position).applyQuaternion(body.inverseRotation);
    const r = local.length();
    if (r > body.radius + body.terrainParams.heightScale * 1.5) return;
    const dir = local.clone().divideScalar(r);
    const minR = body.radius + Math.max(0, body.elevationAt(dir)) + 2.5;
    if (r >= minR) return;
    local.multiplyScalar(minR / r).applyQuaternion(body.rotation).add(body.info.position).sub(this.ship.worldPos);
    pos.copy(local);
  };

  // ---------------------------------------------------------------- frame

  private frame() {
    if (!this.loading) this.updateDynamicResolution();
    const dt = Math.min(this.clock.getDelta(), 0.05) * this.settings.timeScale;
    this.time += dt;
    const travel = this.travel;
    const flight = this.flight;
    const world = this.world;

    this.updateSeasons();
    world?.updateRotations(this.time);
    travel.update(dt, this.ship);
    flight.update(dt, this.keys);
    flight.apply(this.ship);

    const grounded = flight.mode === 'landed' ? 1 : 0;
    const thrust = flight.mode === 'hover' || flight.busy ? 0.6 : travel.thrust;
    this.ship.update(this.time, grounded ? 0.05 : thrust, travel.warp, grounded);
    this.shipCam.fovBoost = travel.fovBoost;
    this.shipCam.shake = travel.shake + flight.shake;
    if (this.player) {
      this.updateFoot(dt);
      this.shipCam.update(dt, this.time, this.camera, this.footQuat, this.clampCamera,
        { center: this.player.root.position, lift: 0.9, lookHeight: 1.45, eye: 1.62 });
    } else {
      this.shipCam.update(dt, this.time, this.camera, this.ship.quaternion, this.clampCamera);
    }
    this.camWorld.copy(this.ship.worldPos).add(this.camera.position);

    if (world) world.update(this.time, this.ship.worldPos, this.camWorld, this.camera, travel);
    this.updateSky(dt);
    this.updateClimate();
    this.updateLife(dt);

    // Hover + selection ring + scan card.
    this.hovered = travel.state === 'warping' || this.pointer.dragging ? null : this.pick();
    const courseBody = travel.target && world ? world.bodyFor(travel.target) ?? null : null;
    const shown = courseBody && travel.state === 'aligning' ? courseBody : this.hovered;
    this.ring.update(dt, this.time, this.camera, shown, !!courseBody, this.size.h);
    this.renderer.domElement.classList.toggle('dragging', this.pointer.dragging);
    this.renderer.domElement.classList.toggle('pointing', !!this.hovered && !travel.busy);
    this.updateCard(shown);
    this.updateHud();
    this.updateInteraction();

    // Post FX: center the radial blur on the vanishing point.
    this.tmp.copy(this.camera.position).add(travel.velDir).project(this.camera);
    if (this.tmp.z < 1) this.warpCenter.set(this.tmp.x * 0.5 + 0.5, this.tmp.y * 0.5 + 0.5);
    else this.warpCenter.set(0.5, 0.5);
    this.warpCenter.clampScalar(0.1, 0.9);
    this.post.setWarp(this.settings.postFx ? travel.warp : 0, travel.flash, this.warpCenter);

    this.post.render(dt);
    this.stats.update();
  }

  /** Daylight inside an atmosphere hides the stars and nebula; lighting follows the sun. */
  private updateSky(dt: number) {
    const world = this.world;
    if (!world) return;
    const body = this.flight.body;
    let target = 0;
    let sunVis = 1;
    if (body) {
      const up = this.tmp.subVectors(this.camWorld, body.info.position).normalize();
      const sunUp = up.dot(world.sector.sunDir);
      target = body.inside * smoothstep(-0.15, 0.25, sunUp);
      sunVis = 1 - body.inside * (1 - smoothstep(-0.08, 0.06, sunUp));
      this.hemi.color.copy(this.hemiSpace).lerp(body.info.params.palette.atmosphere, body.inside);
    } else {
      this.hemi.color.copy(this.hemiSpace);
    }
    this.day = damp(this.day, target, 4, dt);
    this.scene.backgroundIntensity = 1 - 0.97 * this.day;
    world.farStars.material.uniforms.uBrightness.value = 1 - 0.97 * this.day;
    this.sunLight.intensity = 2.6 * sunVis;
    // On the ground at night a cool moonlight keeps buildings, villagers and the player readable.
    const nightGround = body ? body.inside * (1 - this.day) : 0;
    this.hemi.intensity = 0.35 + 0.5 * this.day + 0.9 * nightGround;
    if (nightGround > 0) this.hemi.color.lerp(MOON, nightGround * 0.6);
    this.post.bloom.strength = 0.55 - 0.35 * this.day;
  }

  /** Builds/updates/drops the flora and fauna of the planet we're near. */
  private updateLife(dt: number) {
    const body = this.flight.body;
    const camLocal = body ? this.camLocal.copy(this.camWorld).sub(body.info.position).applyQuaternion(body.inverseRotation) : null;
    const alt = body && camLocal ? camLocal.length() - body.radius : Infinity;
    if (this.life && (this.life.body !== body || alt > 3500)) {
      this.disposeLife();
    }
    if (!this.life && body && alt < 2500 && this.world) {
      const plan = this.villagePlanFor(body);
      const exclusions: [number, number, number, number, number][] = [];
      if (plan) {
        const c = plan.center;
        exclusions.push([c.x, c.y, c.z, plan.radius + 8, 2]); // no trees/big plants in the village
        exclusions.push([c.x, c.y, c.z, plan.plazaRadius + 1, 3]);
        for (const b of plan.buildings) exclusions.push([b.pos.x, b.pos.y, b.pos.z, 3.6 * b.scale + 1, 3]);
      }
      const flora = new Flora(body, body.shade, exclusions);
      const fauna = new Fauna(body);
      if (plan) fauna.noSpawn.push([plan.center.clone(), plan.radius + 45]);
      const village = plan ? new Village(body, plan) : null;
      this.world.group.add(flora.root, fauna.root);
      if (village) this.world.group.add(village.root);
      let events: EventRuntime | null = null;
      if (village) {
        const id = (this.eventDebug.event || body.info.params.event.id) as EventId;
        events = new EventRuntime({
          body, village, fauna, flight: this.flight, ui: this.ui,
          player: () => this.player,
          onFinish: (r) => this.onEventFinish(body, r),
        }, EVENT_FACTORIES, id);
        const prev = this.eventScores.get(body);
        if (prev !== undefined) { events.state = 'done'; events.lastScore = prev; }
      }
      this.life = { body, flora, fauna, village, events };
    }
    if (!this.life || !camLocal) { this.lodStats.plants = 0; this.lodStats.creatures = 0; return; }
    const { flora, fauna } = this.life;
    flora.enabled = this.lifeSettings.flora;
    fauna.enabled = this.lifeSettings.fauna;
    if (flora.density !== this.lifeSettings.density) { flora.density = this.lifeSettings.density; (flora as unknown as { dirty: boolean }).dirty = true; }
    flora.update(this.time, camLocal, body!.group.position);
    const who = this.player ? this.player.localPos : this.flight.localPos;
    fauna.update(dt, this.time, camLocal, who, body!.group.position, this.world!.sector.sunDir);
    const sunLocal = this.tmp2.copy(this.world!.sector.sunDir).applyQuaternion(body!.inverseRotation);
    const night = 1 - Math.min(1, Math.max(0, (who.clone().normalize().dot(sunLocal) + 0.12) / 0.34));
    this.life.village?.update(dt, this.time, this.player ? this.player.localPos : null, body!.group.position, night);
    if (this.player) this.player.night = night;
    this.life.events?.update(dt, this.keys.has('KeyE'), night);
    this.lodStats.plants = flora.instanceCount;
    this.lodStats.creatures = fauna.creatures.length;
  }

  private disposeLife() {
    if (!this.life) return;
    this.life.flora.dispose();
    this.life.events?.dispose();
    this.life.fauna.dispose();
    this.life.village?.dispose();
    this.life = null;
  }

  /** Interaction prompt + floating name tag over the nearest villager. */
  private updateInteraction() {
    this.nearVillager = null;
    const village = this.life?.village;
    let tag: { text: string; x: number; y: number } | null = null;
    if (this.player && village) {
      const near = village.nearestVillager(this.player.localPos, 14);
      if (near) {
        const head = near.rig.head.getWorldPosition(this.tmp).project(this.camera);
        if (head.z < 1) tag = { text: `${near.name} · ${village.plan.species.name}`, x: (head.x * 0.5 + 0.5) * this.size.w, y: (-head.y * 0.5 + 0.5) * this.size.h - 18 };
        if (near.pos.distanceTo(this.player.localPos) < 3.6) this.nearVillager = near;
      }
    }
    const rt = this.life?.events ?? null;
    if (tag && rt && this.nearVillager === rt.giver && rt.state === 'available') tag.text = `! ${tag.text} · needs help`;
    else if (tag && rt && rt.state === 'available' && village && village.nearestVillager(this.player!.localPos, 14) === rt.giver) tag.text = `! ${tag.text} · needs help`;
    this.ui.setNameTag(tag?.text ?? null, tag?.x, tag?.y);
    this.updateMarkers(rt);
    this.updateQuest(rt);
    const eventPrompt = this.player ? rt?.promptText() ?? null : null;
    if (eventPrompt) {
      this.ui.setPrompt(eventPrompt);
    } else if (this.player) {
      if (this.nearVillager) this.ui.setPrompt(`<b>E</b> · ${rt && this.nearVillager === rt.giver && rt.state === 'available' ? 'Offer to help' : 'Talk to'} ${this.nearVillager.name}`);
      else if (this.shipDistance() < 8) this.ui.setPrompt('<b>E</b> · Board ship');
      else this.ui.setPrompt(null);
    } else if (this.flight.mode === 'landed' && !this.travel.busy) {
      this.ui.setPrompt('<b>E</b> · Step outside');
    } else {
      this.ui.setPrompt(null);
    }
  }

  private updateMarkers(rt: EventRuntime | null) {
    if (!rt || !this.flight.onSurface && this.flight.mode !== 'landed') { this.ui.setMarkers([]); return; }
    const { w, h } = this.size;
    const out: { x: number; y: number; onScreen: boolean; angle: number }[] = [];
    for (const local of rt.markerPoints().slice(0, 16)) {
      const wp = rt.toWorld(local, new Vector3());
      const cs = wp.clone().applyMatrix4(this.camera.matrixWorldInverse);
      const ndc = wp.clone().project(this.camera);
      let x = (ndc.x * 0.5 + 0.5) * w, y = (-ndc.y * 0.5 + 0.5) * h;
      const m = 34;
      const onScreen = cs.z < 0 && x > m && x < w - m && y > m && y < h - m;
      let angle = 0;
      if (!onScreen) {
        const ang = Math.atan2(-cs.y, cs.x);
        angle = (ang * 180) / Math.PI;
        const cx = w / 2, cy = h / 2;
        const sx = (cx - m) / Math.max(1e-6, Math.abs(Math.cos(ang))), sy = (cy - m) / Math.max(1e-6, Math.abs(Math.sin(ang)));
        const s = Math.min(sx, sy);
        x = cx + Math.cos(ang) * s;
        y = cy + Math.sin(ang) * s;
      }
      out.push({ x, y, onScreen, angle });
    }
    this.ui.setMarkers(out);
  }

  private updateQuest(rt: EventRuntime | null) {
    if (!rt || !this.flight.body || (this.flight.mode !== 'landed' && this.flight.mode !== 'hover')) { this.ui.setQuest(null); return; }
    if (rt.state === 'active') {
      const carry = [...rt.carry.entries()].filter(([, n]) => n > 0).map(([k, n]) => `${k}${n > 1 ? ` ×${n}` : ''}`).join(', ');
      this.ui.setQuest({ title: rt.title, stage: rt.stageTitle, objectives: rt.objectives, timer: rt.timer, carry: carry ? `Carrying: ${carry}` : '' });
    } else if (rt.state === 'available') {
      this.ui.setQuest({ title: `${rt.village.plan.name} needs help`, stage: rt.title, objectives: [{ text: `Talk to ${rt.giver.name} at the plaza`, have: 0, need: 1 }], timer: null, carry: '' });
    } else {
      this.ui.setQuest(null);
    }
  }

  /** C: identify the nearest creature (or, failing that, plant). */
  private scan() {
    if (!this.life) { this.ui.toast('Nothing to scan up here. Get closer to the surface.', 2500); return; }
    const from = this.player ? this.player.localPos : this.flight.localPos;
    const c = this.life.fauna.nearest(from, 160);
    if (c) {
      const sp = c.sp;
      const legs = sp.legs ? `${sp.legs}-legged` : sp.behavior === 'flyer' ? 'winged' : 'legless hopper';
      this.ui.toast(`Scanned: ${sp.name} · ${BEHAVIOR_LABEL[sp.behavior]} · ${legs}, ${sp.size.toFixed(1)} m · found in ${sp.habitat.join(', ')}`, 6000);
      return;
    }
    const p = this.life.flora.nearest(from, 60);
    if (p) this.ui.toast(`Scanned: ${p.name} (${KIND_INFO[p.kind].label}) · grows in ${p.biome}`, 5000);
    else this.ui.toast('No life signs nearby.', 2000);
  }

  /** Seasons advance with each planet's year (or follow the debug override). */
  private updateSeasons() {
    if (!this.world) return;
    for (const p of this.world.planets) {
      const q = p.info.params;
      p.season = this.climate.autoSeason
        ? Math.sin(2 * Math.PI * (this.time / q.yearSeconds + q.yearOffset))
        : this.climate.season;
    }
  }

  /** The debug climate map and its ship marker. */
  private updateClimate() {
    const world = this.world;
    if (!world) return;
    const focus = this.flight.body ?? this.hovered ?? this.mapBody ?? world.planets[0];
    if (this.climate.autoSeason) this.climate.season = Math.round(focus.season * 100) / 100;
    this.mapBody = focus;
    if (!this.climateMap.visible) return;
    this.climateMap.setPlanet(focus.name, focus.climate);
    if (this.flight.body === focus) {
      const d = this.flight.localPos.clone().normalize();
      this.climateMap.setMarker([Math.asin(Math.max(-1, Math.min(1, d.y))), Math.atan2(d.z, d.x)]);
    } else {
      this.climateMap.setMarker(null);
    }
  }

  /** Local weather readout under the ship: temperature now and biome. */
  private localClimate(): string {
    const body = this.flight.body!;
    const d = (this.player ? this.player.localPos : this.flight.localPos).clone().normalize();
    const c = body.climateIndex(d);
    const g = body.climate;
    const e = body.elevationAt(d);
    const t = g.seaTemp[c] - LAPSE * Math.max(0, e) + g.seasonal[c] * body.season;
    // Classify from the actual ground height (the 1 km grid can call a shoreline "Ocean").
    const p = body.info.params;
    const annual = g.seaTemp[c] - LAPSE * Math.max(0, e);
    const biome = e < 0 ? 'Ocean' : classify(annual, g.moisture[c], g.volcanic[c], p.exotics);
    return `${Math.round(t)}°C · ${biome}`;
  }

  private updateHud() {
    const travel = this.travel, flight = this.flight, world = this.world;
    const name = flight.body?.name ?? travel.target?.params.name ?? travel.orbiting?.params.name ?? '';
    if (this.loading || !world) this.ui.setStatus('');
    else if (travel.state === 'aligning') this.ui.setStatus(`Aligning to ${name}…`);
    else if (travel.state === 'warping') this.ui.setStatus(`Warping to ${name}`);
    else if (flight.mode === 'orbit') this.ui.setStatus(`In orbit of ${name}`);
    else if (flight.mode === 'descending') this.ui.setStatus(`Descending to ${name}…`);
    else if (flight.mode === 'ascending') this.ui.setStatus('Climbing to orbit…');
    else if (this.player) {
      const v = this.life?.village;
      const inVillage = v && this.player.localPos.distanceTo(v.plan.center) < v.plan.radius + 10;
      this.ui.setStatus(inVillage ? `In the village of ${v!.plan.name} · ${ARCHITECTURE_LABEL[v!.plan.species.architecture]}` : `Exploring ${name} on foot`);
    }
    else if (flight.mode === 'landed') this.ui.setStatus(`Landed on ${name}`);
    else if (flight.mode === 'hover') this.ui.setStatus(`Hovering over ${name}`);
    else this.ui.setStatus(`Drifting in ${world.sector.name}`);
    this.ui.setSkipVisible(travel.canSkip);
    this.ui.setHint(this.player ? HINTS.foot : HINTS[travel.busy ? 'descending' : flight.mode] ?? HINTS.free);

    if (this.player) {
      const n = Math.round(this.player.jetFuel * 8);
      this.ui.setTelemetry(`JET ${'▮'.repeat(n)}${'▯'.repeat(8 - n)} · ${this.localClimate()}`);
    } else if (flight.body && flight.onSurface) {
      const alt = flight.altitude;
      const altText = alt > 2000 ? `${(alt / 1000).toFixed(1)} km` : `${Math.max(0, alt).toFixed(0)} m`;
      this.ui.setTelemetry(`ALT ${altText} · SPD ${flight.speed.toFixed(0)} m/s · ${this.localClimate()}`);
      this.lodStats.altitude = altText;
    } else {
      this.ui.setTelemetry(null);
      this.lodStats.altitude = flight.body ? `${((flight.localPos.length() - flight.body.radius) / 1000).toFixed(0)} km` : '—';
    }
    const lodBody = flight.body ?? (world?.planets[0] ?? null);
    if (lodBody) {
      this.lodStats.patches = world!.planets.reduce((n, p) => n + p.terrain.stats.visible, 0);
      this.lodStats.depth = lodBody.terrain.stats.maxLevel;
      this.lodStats.queued = world!.pool.queued + world!.pool.busy;
      this.lodStats.lagging = lodBody.terrain.stats.lagging;
    }
  }

  private updateCard(body: PlanetBody | null) {
    if (!body || this.loading) { this.ui.hideCard(); return; }
    if (this.tmp.copy(body.group.position).applyMatrix4(this.camera.matrixWorldInverse).z > 0) {
      this.ui.hideCard(); // behind the camera (e.g. while turning toward it)
      return;
    }
    const v = this.tmp.copy(body.group.position).project(this.camera);
    const x = (v.x * 0.5 + 0.5) * this.size.w;
    const y = (-v.y * 0.5 + 0.5) * this.size.h;
    const worldR = SelectionRing.ringRadius(body, this.camera, this.size.h);
    const dist = this.camera.position.distanceTo(body.group.position);
    const rpx = (worldR / dist / Math.tan((this.camera.fov * Math.PI) / 360)) * (this.size.h / 2);
    this.ui.showCard(body.info.params, x, y, rpx, {
      distanceLy: this.ship.worldPos.distanceTo(body.info.position) * LY_PER_METER,
      inOrbit: body === this.flight.body,
      isCourse: body.info === this.travel.target,
      biomes: body.climate.stats.biomes,
    });
  }
}
