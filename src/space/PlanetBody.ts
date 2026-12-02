import {
  AdditiveBlending, BackSide, ClampToEdgeWrapping, Color, DataTexture, DoubleSide, FrontSide, Group,
  IcosahedronGeometry, LinearFilter, Matrix3, Mesh, NearestFilter, Quaternion, RepeatWrapping, RingGeometry,
  RGBAFormat, ShaderMaterial, SRGBColorSpace, UnsignedByteType, Vector3, WebGLCubeRenderTarget, WebGLRenderer,
} from 'three';
import type { ClimateGrid } from '../climate/ClimateSim';
import { LAPSE } from '../climate/ClimateSim';
import { biomeLooks, buildBiomeLuts, LUT_SIZE } from '../climate/biomeColors';
import { hsl } from '../core/color';
import type { PlanetInfo } from '../galaxy/Galaxy';
import { bakeCube } from '../render/bakeCube';
import {
  atmosphereFragment, cloudBakeFragment, planetVertex, ringFragment, ringVertex, surfaceBakeFragment,
} from '../shaders/planet';
import {
  cloudShellFragment, cloudShellVertex, terrainFragment, terrainNoiseVertex, terrainVertex, waterFragment,
} from '../shaders/terrain';
import { TerrainLOD } from '../terrain/TerrainLOD';
import { elevation, FULL_DETAIL, TerrainParams } from '../terrain/heightfield';
import type { WorkerPool } from '../terrain/WorkerPool';
import { smoothstep } from '../core/math';

let shellGeo: IcosahedronGeometry | null = null;
const shell = () => (shellGeo ??= new IcosahedronGeometry(1, 32));

export interface BakeSizes {
  surface: number;
  clouds: number;
}

const Y_AXIS = new Vector3(0, 1, 0);

/** Packs the climate grid into an equirectangular RGBA8 texture for the shaders. */
function climateTexture(g: ClimateGrid): DataTexture {
  const n = g.width * g.height;
  const data = new Uint8Array(n * 4);
  const b = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  for (let c = 0; c < n; c++) {
    data[c * 4] = b((g.seaTemp[c] + 80) / 160);
    data[c * 4 + 1] = b(g.moisture[c]);
    data[c * 4 + 2] = b(g.volcanic[c]);
    data[c * 4 + 3] = b(g.seasonal[c] / 80 + 0.5);
  }
  const t = new DataTexture(data, g.width, g.height, RGBAFormat, UnsignedByteType);
  t.wrapS = RepeatWrapping;
  t.wrapT = ClampToEdgeWrapping;
  t.magFilter = t.minFilter = LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

function lutTexture(data: Uint8Array, srgb: boolean, nearest = false): DataTexture {
  const t = new DataTexture(data, LUT_SIZE, LUT_SIZE, RGBAFormat, UnsignedByteType);
  if (srgb) t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.magFilter = t.minFilter = nearest ? NearestFilter : LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/** Shared by every planet's terrain material: 0 none, 1 temperature, 2 moisture, 3 biome. */
export const overlayUniform = { value: 0 };

/**
 * A planet: LOD terrain + water (TerrainLOD), cloud shell, atmosphere and rings.
 * Colors come from the climate simulation (ClimateSim → biome LUTs); baked cube
 * maps provide detail noise and far-field relief; geometry comes from the CPU
 * heightfield built in workers.
 */
export class PlanetBody {
  /** Positioned at the planet center (relative to the ship). Holds unrotated shells + tilted rings. */
  readonly group = new Group();
  readonly tilt = new Group();
  readonly terrain: TerrainLOD;
  readonly terrainParams: TerrainParams;
  readonly atmosphere: Mesh;
  readonly clouds: Mesh;
  readonly rings: Mesh | null = null;
  readonly atmosphereRadius: number;
  readonly cloudRadius: number;
  /** Planet orientation (local → world) and its inverse, updated by updateRotation(). */
  readonly rotation = new Quaternion();
  readonly inverseRotation = new Quaternion();
  /** 0 in space … 1 deep inside the atmosphere (camera based). */
  inside = 0;

  /** Shared lighting/haze uniforms (terrain, water, flora). */
  readonly shade: Record<string, { value: unknown }>;
  private climateTex: DataTexture;
  private luts: DataTexture[];
  private seasonUniform = { value: 0 };
  private surfaceRT: WebGLCubeRenderTarget;
  private cloudRT: WebGLCubeRenderTarget;
  private terrainMat: ShaderMaterial;
  private waterMat: ShaderMaterial;
  private atmoMat: ShaderMaterial;
  private cloudMat: ShaderMaterial;
  private ringMat: ShaderMaterial | null = null;
  private cloudRot = new Matrix3();
  private cloudQuat = new Quaternion();
  private spin = new Quaternion();
  private orbitRef = new Vector3();
  private axis = new Vector3();
  private spinRate: number;
  private cloudRate: number;
  private tmp = new Vector3();

  /** The surface bake doesn't need the climate, so it can run while the climate sim is still going. */
  static bakeSurface(renderer: WebGLRenderer, info: PlanetInfo, size: number): WebGLCubeRenderTarget {
    const p = info.params;
    return bakeCube(renderer, surfaceBakeFragment, {
      uOffset: { value: new Vector3(...p.noiseOffset) },
      uSea: { value: p.seaLevel },
      uGeo: { value: p.geoActivity },
    }, size);
  }

  constructor(
    renderer: WebGLRenderer,
    readonly info: PlanetInfo,
    sunColor: Color,
    sizes: BakeSizes,
    pool: WorkerPool,
    readonly climate: ClimateGrid,
    surfaceRT?: WebGLCubeRenderTarget,
  ) {
    const p = info.params;
    const pal = p.palette;

    this.climateTex = climateTexture(climate);
    const luts = buildBiomeLuts(biomeLooks(pal), p.exotics);
    this.luts = [lutTexture(luts.a, true), lutTexture(luts.b, true), lutTexture(luts.debug, true, true)];

    this.surfaceRT = surfaceRT ?? PlanetBody.bakeSurface(renderer, info, sizes.surface);
    this.cloudRT = bakeCube(renderer, cloudBakeFragment, {
      uOffset: { value: new Vector3(...p.cloudOffset) },
      uCover: { value: p.cloudCover },
      tClimate: { value: this.climateTex },
    }, sizes.clouds, UnsignedByteType);

    this.terrainParams = p.terrain;

    const shade = {
      uSunDir: { value: new Vector3(0, 1, 0) },
      uSunColor: { value: sunColor },
      uAtmoColor: { value: pal.atmosphere },
      uAtmoDensity: { value: p.atmosphereDensity },
      uInside: { value: 0 },
      uFogDist: { value: 9000 / p.atmosphereDensity },
      uRadius: { value: p.radius },
      tClimate: { value: this.climateTex },
      uSeason: this.seasonUniform,
      uLapse: { value: LAPSE },
    };
    this.shade = shade;
    const waterHsl = pal.deepWater.getHSL({ h: 0, s: 0, l: 0 }, SRGBColorSpace);
    this.terrainMat = new ShaderMaterial({
      vertexShader: terrainNoiseVertex,
      fragmentShader: terrainFragment,
      uniforms: {
        ...shade,
        tSurface: { value: this.surfaceRT.texture },
        tClouds: { value: this.cloudRT.texture },
        uCloudRot: { value: this.cloudRot },
        uTexel: { value: 2.0 / sizes.surface },
        uBump: { value: 0.06 / (2.0 / sizes.surface) },
        uRock: { value: pal.rock },
        uBeach: { value: pal.beach },
        uSnow: { value: pal.snow },
        uBasalt: { value: hsl(waterHsl.h, 0.12, 0.08) },
        uLava: { value: hsl(0.04, 0.95, 0.55) },
        tLutA: { value: this.luts[0] },
        tLutB: { value: this.luts[1] },
        tLutDebug: { value: this.luts[2] },
        uOverlay: overlayUniform,
      },
    });
    this.waterMat = new ShaderMaterial({
      vertexShader: terrainVertex,
      fragmentShader: waterFragment,
      uniforms: {
        ...shade,
        uShallow: { value: pal.shallowWater },
        uDeep: { value: pal.deepWater },
        uTime: { value: 0 },
        uIce: { value: pal.snow.clone().lerp(pal.atmosphere, 0.15) },
      },
    });
    // The two materials share the same uniform objects for lighting.
    this.terrain = new TerrainLOD(this.terrainParams, pool, this.terrainMat, this.waterMat);

    this.atmosphereRadius = p.radius * (1.13 + 0.07 * p.atmosphereDensity);
    this.atmoMat = new ShaderMaterial({
      vertexShader: planetVertex,
      fragmentShader: atmosphereFragment,
      uniforms: {
        uCenter: { value: new Vector3() },
        uRp: { value: p.radius },
        uRa: { value: this.atmosphereRadius },
        uSunDir: shade.uSunDir,
        uSunColor: { value: sunColor },
        uColor: { value: pal.atmosphere },
        uSunset: { value: pal.sunset },
        uDensity: { value: 0.5 + 0.5 * p.atmosphereDensity },
        uInside: shade.uInside,
      },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: FrontSide,
    });
    this.atmosphere = new Mesh(shell(), this.atmoMat);
    this.atmosphere.scale.setScalar(this.atmosphereRadius);
    this.atmosphere.renderOrder = 2;

    this.cloudRadius = p.radius + this.terrainParams.heightScale * 0.8;
    this.cloudMat = new ShaderMaterial({
      vertexShader: cloudShellVertex,
      fragmentShader: cloudShellFragment,
      uniforms: {
        tClouds: { value: this.cloudRT.texture },
        uCenter: { value: new Vector3() },
        uSunDir: shade.uSunDir,
        uSunColor: { value: sunColor },
        uCloudColor: { value: pal.cloud },
        uAtmoColor: { value: pal.atmosphere },
        uBelow: { value: 0 },
        uRadius: { value: p.radius },
      },
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    });
    this.clouds = new Mesh(shell(), this.cloudMat);
    this.clouds.scale.setScalar(this.cloudRadius);
    this.clouds.renderOrder = 1;

    // Orbit-normal reference (any fixed direction; made perpendicular to the sun each frame).
    this.orbitRef.set(Math.sin(p.index * 12.9898 + 1), Math.cos(p.index * 78.233 + 2), Math.sin(p.index * 37.719 + 3)).normalize();
    this.group.add(this.tilt, this.atmosphere, this.clouds);

    if (p.rings) {
      const r = p.rings;
      this.ringMat = new ShaderMaterial({
        vertexShader: ringVertex,
        fragmentShader: ringFragment,
        uniforms: {
          uInner: { value: r.inner * p.radius },
          uOuter: { value: r.outer * p.radius },
          uGap: { value: r.gap },
          uPhase: { value: r.phase },
          uColA: { value: r.colorA },
          uColB: { value: r.colorB },
          uCenter: { value: new Vector3() },
          uR: { value: p.radius },
          uSunDir: shade.uSunDir,
          uSunColor: { value: sunColor },
        },
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
      });
      const ringGeo = new RingGeometry(r.inner * p.radius, r.outer * p.radius, 160, 1);
      this.rings = new Mesh(ringGeo, this.ringMat);
      this.rings.rotation.x = -Math.PI / 2;
      this.tilt.add(this.rings);
    }

    // Slow, readable spin: a 24h day takes ~8 minutes of real time.
    this.spinRate = (Math.PI * 2) / (p.dayLengthHours * 20);
    this.cloudRate = this.spinRate * 0.25;
  }

  get radius() { return this.info.params.radius; }

  /** sin(year phase): +1 northern summer, −1 northern winter. */
  set season(v: number) { this.seasonUniform.value = v; }
  get season() { return this.seasonUniform.value; }

  /** Climate cell for a unit direction (planet frame). */
  climateIndex(dir: Vector3): number {
    const g = this.climate;
    const lat = Math.asin(Math.max(-1, Math.min(1, dir.y)));
    const lon = Math.atan2(dir.z, dir.x);
    const i = Math.min(g.width - 1, Math.floor(((lon + Math.PI) / (2 * Math.PI)) * g.width));
    const j = Math.min(g.height - 1, Math.floor(((Math.PI / 2 - lat) / Math.PI) * g.height));
    return j * g.width + i;
  }
  get name() { return this.info.params.name; }

  /** Ground elevation (meters above sea level) for a unit direction in the planet frame. */
  elevationAt(dir: Vector3): number {
    return elevation(dir.x, dir.y, dir.z, this.terrainParams, FULL_DETAIL);
  }

  /** Must run before anything that attaches to the planet's rotating frame. */
  updateRotation(time: number, sunDir: Vector3) {
    // Spin axis: perpendicular to the sun line (the orbit normal), tipped toward the
    // sun by tilt × season. Northern summer really does point the north pole sunward,
    // so day/night, polar days and seasons match the climate model.
    const n = this.axis.copy(this.orbitRef).addScaledVector(sunDir, -this.orbitRef.dot(sunDir)).normalize();
    const delta = ((this.info.params.axialTiltDeg * Math.PI) / 180) * this.season;
    n.multiplyScalar(Math.cos(delta)).addScaledVector(sunDir, Math.sin(delta)).normalize();
    this.tilt.quaternion.setFromUnitVectors(Y_AXIS, n);
    this.tilt.updateMatrix();
    this.spin.setFromAxisAngle(Y_AXIS, time * this.spinRate);
    this.rotation.copy(this.tilt.quaternion).multiply(this.spin);
    this.inverseRotation.copy(this.rotation).invert();
    const a = time * this.cloudRate;
    const c = Math.cos(a), s = Math.sin(a);
    this.cloudRot.set(c, 0, s, 0, 1, 0, -s, 0, c);
    // Shell orientation such that shell-object dir o == cloudRot * terrainDir.
    this.cloudQuat.setFromAxisAngle(Y_AXIS, -a);
  }

  /**
   * @param shipWorldPos ship position (float64): everything is drawn relative to it.
   * @param cameraWorld camera position in galaxy space (float64).
   */
  update(time: number, shipWorldPos: Vector3, cameraWorld: Vector3, sunDir: Vector3) {
    this.group.position.subVectors(this.info.position, shipWorldPos);

    const camRel = this.tmp.subVectors(cameraWorld, this.info.position);
    const camDist = camRel.length();
    const camLocal = camRel.applyQuaternion(this.inverseRotation);
    this.terrain.update(camLocal, this.group.position, this.rotation);

    const R = this.radius;
    this.inside = 1 - smoothstep(0.12, 1.0, (camDist - R) / (this.atmosphereRadius - R));

    this.clouds.quaternion.copy(this.rotation).multiply(this.cloudQuat);
    const u = this.terrainMat.uniforms;
    u.uSunDir.value.copy(sunDir);
    u.uInside.value = this.inside;
    this.waterMat.uniforms.uTime.value = time;

    this.atmoMat.uniforms.uCenter.value.copy(this.group.position);
    this.atmoMat.side = camDist < this.atmosphereRadius ? BackSide : FrontSide;
    this.cloudMat.uniforms.uCenter.value.copy(this.group.position);
    this.cloudMat.uniforms.uBelow.value = camDist < this.cloudRadius ? 1 : 0;
    // From inside the atmosphere the clouds must draw over the sky, from outside under the glow.
    this.clouds.renderOrder = camDist < this.atmosphereRadius ? 3 : 1;
    if (this.ringMat) this.ringMat.uniforms.uCenter.value.copy(this.group.position);
  }

  set wireframe(v: boolean) { this.terrain.wireframe = v; }

  dispose() {
    this.terrain.dispose();
    this.climateTex.dispose();
    for (const t of this.luts) t.dispose();
    this.surfaceRT.dispose();
    this.cloudRT.dispose();
    this.terrainMat.dispose();
    this.waterMat.dispose();
    this.atmoMat.dispose();
    this.cloudMat.dispose();
    this.ringMat?.dispose();
    this.rings?.geometry.dispose();
    this.group.removeFromParent();
  }
}
