# Waystar

A cozy, procedural space-exploration game (TypeScript + Three.js + Vite). No combat:
fly between worlds, help the locals with whatever they are in the middle of, collect keepsakes.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (determinism, generation invariants)
npm run build      # typecheck + production build into dist/
```

### URL parameters
| Param | Effect |
|---|---|
| `seed=<text\|0xHEX\|int>` | Galaxy seed (the current seed is always written back into the URL) |
| `q=low` | Low-quality bakes (for weak GPUs / software rendering) |
| `debug` | Open the lil-gui debug panel on start |
| `auto=<n>` | Set course for planet *n* shortly after loading |
| `hold=<s>` | Test hook: freeze the warp timeline at *s* seconds |

## Controls
| Where | Keys |
|---|---|
| Space | Drag look around · scroll zoom · hover a planet to scan · click to set course · Space/Esc skip warp (after the first) |
| Orbit | **L** or click the planet to land |
| Landed | **E** step outside · **F** hover flight · **T** take off · **C** scan nearest creature/plant |
| On foot | **WASD** walk (camera-relative) · **Shift** run · **Space** jump, hold in the air for jetpack · **E** talk / board ship · **P** first/third person · **C** scan · drag to look |
| Hover | **W/S** fly · **A/D** turn · **Q/E** down/up · **Shift** boost · **L** land · **T** take off |
| Anywhere | **V** cycle planet overlay (temperature / moisture / biome) · **M** climate map |

## Layout
```
src/core      seeded RNG (64-bit seeds, splitmix64 + sfc32), names (per-planet phonemes), math, color
src/galaxy    Galaxy → Sector → PlanetParams (star, orbit, climate summary, palette, rings, event hint)
src/events    catalog (preconditions), EventRuntime (props, hold-E, stages, timers, markers, rewards), kinds/* (9 events), registry
src/space     SpaceWorld, Starfield (warp streaks), PlanetBody, Sky (nebula/sun), Ship, ShipCamera,
              Travel (warp), PlanetFlight (rotating-frame descent/hover/ascent), SelectionRing
src/terrain   CPU noise (exact port of the GLSL), heightfield, patch mesher, worker + pool, TerrainLOD
src/life      plant generators + catalog, tile scatter (worker), instanced Flora, creature generator + IK rig, Fauna behaviors
src/species   alien species generator (body plan, clothing, culture, personality, dialogue) + humanoid rig
src/village   village site + layout planner, procedural buildings per architecture, Village runtime (villager AI)
src/player    on-foot explorer (walk/run/jump/jetpack, collisions)
src/climate   ClimateSim (lat-long grid, in a worker), biomes (Whittaker + exotics), biome colors/LUTs
src/render    PostFX (bloom + warp blur/aberration/flash), cube-map baking
src/shaders   GLSL (noise, stars, planet/atmosphere/rings, nebula, post)
src/ui        HUD, scan card, toasts
src/debug     lil-gui panel
```

## Build phases
1. ✅ Space scene: starfield, planets, click selection, warp
2. ✅ Icosphere quadtree LOD terrain, seamless descent, floating origin
3. ✅ Climate simulation → biome map → colors (debug overlay)
4. ⏭ (skipped for now) Voxel chunks near the surface (marching cubes), blending, terrain editing
5. ✅ Flora & fauna with instanced scattering
6. ✅ Alien species + village layout (+ on-foot exploration)
7. ✅ Event system (Crop Failure, Babysitting, then the rest)
8. Resources, rewards, Explorer's Log, takeoff, full loop
9. Polish: audio, weather, post, performance

## Terrain notes (Phase 2)
- 20 icosahedron faces each root a triangle quadtree. A node splits while the camera is
  closer than `splitFactor` × its edge length (debug panel: "Detail"). Nodes behind the
  horizon (the sea-level sphere is the occluder) are neither refined nor drawn.
- Patches are 48-segment triangular grids meshed in Web Workers, closest-first. Skirts hide
  cracks between levels; a parent stays visible until all 4 children are ready.
- Vertices are stored relative to each patch's own center; every frame each mesh is placed
  at `planet + rotation × patchCenter − ship` in float64. The ship is always the origin.
- `src/terrain/noise.ts` reproduces the GPU simplex noise bit-for-bit in its integer math
  (constants rounded to float32 like the GPU), so geometry and baked orbit colors agree.
- Dynamic resolution keeps frames near 60 fps (debug panel shows the current render scale).

## Climate notes (Phase 3)
- `ClimateSim` runs on a 320×160 lat-long grid per planet in a worker (~0.8 s), plus a 40×20
  version inside planet generation that decides the dominant biome and the event.
- Temperature: annual-mean insolation for the axial tilt around the planet's mean temperature,
  ocean moderation, lapse rate (0.008 °C/m). Seasons: signed amplitude × sin(year phase); the spin
  axis really tips toward the sun in northern summer, so polar days/nights and snowlines move.
- Winds: alternating bands (3 per hemisphere at 24 h days, more on fast spinners). Moisture is
  evaporated from warm oceans, advected semi-Lagrangian along the wind, rained out by
  convergence, cold air and orographic lift → rain shadows. The moisture index is calibrated so
  the planet's land average equals its humidity.
- Biomes: Whittaker table + volcanic regions + 0–2 exotic substitutions per world. The GPU uses
  a 64×64 LUT (temperature × moisture) built from the planet palette, blended softly; the debug
  LUT is hard-edged. Glowing biomes and lava emit at night.
- Adaptive quality: 4×MSAA → FXAA → render scale down to 60%, driven by measured frame time.

## Life notes (Phase 5)
- Flora: one species per (biome × kind) on each planet: trees (recursive branching), conifers, shrubs, grass,
  flowers, cacti, spiral stalks, glowpods, mushrooms/giant fungi, crystal spires, reeds, drifting spores.
  Colors come from the biome palette. Placement: deterministic per cube-sphere tile (24 m near layer, 72 m far
  layer), checked against biome, slope and shoreline in a worker; drawn as one InstancedMesh per species,
  with wind sway, distance fade, and night glow.
- Fauna: 4–6 species per planet (body, 0/2/4/6 legs, neck, head, eyes, horns, tail, wings, patterns). Each leg
  is two segments solved with two-bone IK, using diagonal/tripod gaits with feet planted on the local slope.
  Legless species hop. Behaviors: grazing, herding (cohesion/alignment/separation), fleeing (herds stampede
  together), curious approach-and-watch, and flocking flyers that scatter from the ship.
- Life builds when you're below about 2.5 km and is dropped above about 3.5 km.

## Villages & on foot (Phase 6)
- One deterministic village per planet: the site is scored for flatness, nearby water, common biome and
  latitude. Architecture comes from the climate: domes (hot/dry), stilts (wet), burrows (cold), mushroom
  houses (fungal), roundhouses (otherwise). Layout: plaza + centerpiece, two rings of homes facing the plaza
  (one meeting hall), stepping-stone paths, lanterns. Plants and wildlife keep clear of the village.
- Landing from orbit touches down at a flat spot just outside the village.
- Villagers walk between doors and the plaza, chat in pairs, and turn to greet and wave at the player. They
  never avoid or flee from you. E starts a conversation: gibberish in the planet's phonemes with
  WebAudio voice blips and a subtitle (greeting → event hint → small talk).
- The player is simulated in the planet's rotating frame like the ship: ground following, wading, building
  collisions, jump and jetpack (fuel drains in the air and recharges on the ground). Night gets a soft moonlight.

## Events (Phase 7)
- Talk to the quest-giver ("!" by the plaza) to start the planet's event. Objectives show top-left, and diamonds
  mark targets (pinned to the screen edge when off-screen). Some interactions need E held.
- Nine events: Crop Failure, Babysitting, Shelter Rebuild, Flood Escape, Volcanic Eruption, Bazaar (H to haggle),
  Hover Race (in your ship), Animal Migration (herds shy away from you), and Festival (ends in a rhythm dance: ← ↓ ↑ →).
- Failure is soft: timers end with a partial reward, and you can talk to the giver again to retry. Rewards (fuel, parts,
  food, keepsake) are tallied for Phase 8.
- Adding an event = one class extending GameEvent + one line in events/registry.ts.
- Debug panel → Events: force-start any event at the current village, or finish it.
