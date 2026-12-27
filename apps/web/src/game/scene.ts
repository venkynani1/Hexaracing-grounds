import { ChennaiLandmarks } from './render/Chennai';
/**
 * The racer's 3D view of the ONE shared world. Visual only — every position comes from the server snapshot or
 * the shared client prediction; nothing here can change gameplay.
 *
 * Rendering (see docs/VISUALS.md): licensed GLB car with PBR paint, HDR image-based lighting from a real sky
 * capture, sun with a shadow map that follows your car, contact shadows, ACES tone mapping, haze, PBR asphalt
 * (wet in rain), painted kerbs, paver footpaths, medians, lane markings, zebra crossings, textured buildings,
 * LED street lights, palms, rain/tyre-smoke/nitro particles. Quality presets trade effects for frame rate.
 */
import { setPlainSurfaces, WeatheringPlugin } from './render/weathering';
import { ChaseRig } from './render/chase';
import { RouteSigns } from './render/signs';
import { roadsideVegForCell } from './render/roadsideVeg';
import { Vegetation } from './slice/vegetation';
import type { VegItem } from './slice/build';
import {
  Color3,
  Color4,
  DefaultRenderingPipeline,
  DirectionalLight,
  DynamicTexture,
  Engine,
  HemisphericLight,
  ImageProcessingConfiguration,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Quaternion,
  Scene,
  SceneInstrumentation,
  ShadowGenerator,
  StandardMaterial,
  UniversalCamera,
  Vector3,
  type AbstractMesh,
} from '@babylonjs/core';
import {
  modelOf,TRAFFIC_TYPE_BY_CODE,feature,edgesNear,surface,ProceduralBuildings, Roadside, Walkers,
  generateBuildings,
  hash32,
  signalGroup,
  signalState,
  stationExclusions,
  gateLayout,
  nearestEdge,
  type Closure,
  type RoadNetwork,
  type SignalColor,
  type WorldMap,
} from '@redline/shared';
import { loadContainer } from './render/assets';
import { CameraFinish } from './render/finish';
import { Fx } from './render/fx';
import { createSky, createWorldMaterials, type WorldMaterials } from './render/materials';
import { daylight, shower, wind, type Daylight } from './render/daylight';
import { FIELD, LightField, type Glow } from './render/nightLight';
import { Rain } from './render/rain';
import type { SkyLook } from './render/sky';
import { TrafficRenderer, type TrafficItem } from './render/traffic';
import { CarFleet, HeroCar, buildCarTemplate, type CarPose, type CarTemplate } from './render/vehicles';
import { StreetBuilder } from './render/street/build';
import { Cockpit, EYE } from './render/cockpit';
import { FilmCrew } from './render/cinema';
import { Replay, type Frame, type Rival } from './render/replay';
import { People } from './render/street/people';
import { ResolutionGovernor } from './render/resolution';
import { isSoftware } from './render/autoQuality';
import { CELL, WorldBuilder, Y, type CellContent } from './render/world';

export type { CarPose } from './render/vehicles';
export type Quality = 'low' | 'medium' | 'high' | 'ultra';
export type CameraMode = 'chase' | 'far' | 'cockpit' | 'cinematic' | 'hood' | 'bumper' | 'top' | 'rear';
export const CAMERA_MODES: CameraMode[] = ['chase', 'far', 'cockpit', 'hood', 'bumper', 'cinematic', 'top', 'rear'];
/** Views that follow behind the car, and views fixed to its body. */
const BEHIND = new Set<CameraMode>(['chase', 'far']);
const ON_CAR = new Set<CameraMode>(['hood', 'bumper']);
/** Measurement-only switches (perf audit ablations). Never used in the live event. */
export interface Ablation {
  noShadows?: boolean;
  noPost?: boolean;
  noBuildings?: boolean;
  noDetail?: boolean;
  noVeg?: boolean;
  noIBL?: boolean;
  noTraffic?: boolean;
  noFx?: boolean;
  noHero?: boolean;
}

/** Presets change visuals only — never gameplay (SPEC Part 1). */
const PRESETS: Record<Quality, { fog: number; draw: number; shadow: number; post: boolean; bloom: boolean; detailR: number; streetR: number; people: number; particles: number; envSize: boolean }> = {
  low: { fog: 0.0032, draw: 400, shadow: 0, post: false, bloom: false, detailR: 0, streetR: 300, people: 12, particles: 0.35, envSize: true },
  medium: { fog: 0.0022, draw: 800, shadow: 1024, post: true, bloom: false, detailR: 1, streetR: 620, people: 36, particles: 0.6, envSize: true },
  high: { fog: 0.0016, draw: 1200, shadow: 2048, post: true, bloom: true, detailR: 1, streetR: 1000, people: 64, particles: 1, envSize: false },
  ultra: { fog: 0.0013, draw: 1600, shadow: 2048, post: true, bloom: true, detailR: 2, streetR: 1000, people: 90, particles: 1.3, envSize: false },
};

const cellOf = (x: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
const cellDist = (k: string, cx: number, cz: number) => {
  const [x, z] = k.split(',').map(Number) as [number, number];
  return (x - cx) ** 2 + (z - cz) ** 2;
};

export function teamColor(id: string): Color3 {
  const h = (hash32(id) % 360) / 360;
  // PBR albedo is linear; HSV/hex are display (sRGB) values.
  return Color3.FromHSV(h * 360, 0.78, 0.8).toLinearSpace();
}

const DAY = daylight(0, 0);
/** Lamp colours: white on the main roads, the older amber elsewhere. */
const LED = [0.92, 0.96, 1] as const;
const SODIUM = [1, 0.7, 0.36] as const;
/** A lamp head hangs this far in front of its pole. */
const ARM = 2.55;

export class GameScene {
  readonly engine: Engine;
  readonly scene: Scene;
  private readonly camera: UniversalCamera;
  private readonly sun: DirectionalLight;
  private readonly mats: WorldMaterials;
  private readonly builder: WorldBuilder;
  /** who can be hit; the test drive uses this same object */
  readonly walkers: Walkers;
  private readonly people: People | null;
  private simMs = 0;
  private readonly fx: Fx;
  private shadows: ShadowGenerator | null = null;
  private pipeline: DefaultRenderingPipeline | null = null;
  private finish: CameraFinish | null = null;
  private landmarks?:ChennaiLandmarks;
  private hero: HeroCar | null = null;
  private heroTpl: CarTemplate | null = null;
  private fleet: CarFleet;
  private traffic: TrafficRenderer;
  private barrierTpl: Mesh | null = null;
  private wantTeam: string | null = null;
  private camMode: CameraMode = 'chase';
  private camPos = new Vector3(0, 30, -30);
  private readonly chase = new ChaseRig();
  private readonly crew = new FilmCrew();
  private cockpit: Cockpit | null = null;
  private cabinLoading = false;
  private readonly replay = new Replay();
  private replayAt = -1;
  private film: Omit<Frame, 't'> | null = null;
  private rivals: Rival[] = [];
  private me: CarPose | null = null;
  onReplay: ((on: boolean) => void) | null = null;
  private quality: Quality;
  private scale = 1;
  private readonly resolution: ResolutionGovernor;
  private rain = false;
  private readonly net: RoadNetwork;
  private cells = new Map<string, CellContent>();
  private lastCellCheck = '';
  private pending: string[] = [];
  private ground: Mesh;
  private gatePos = Vector3.Zero();
  private readonly routeSigns: RouteSigns | null;
  /** licensed roadside vegetation (medium+ on the real map): one plant set per streamed cell */
  private veg: Vegetation | null = null;
  private vegLoading = false;
  private readonly cellVeg = new Map<string, VegItem[]>();
  private vegDirty = false;
  private readonly procedural: ProceduralBuildings | null;
  /** what a car can hit beside the road; the driving code uses this same object */
  readonly roadside: Roadside;
  private readonly exclusions: { x: number; z: number; r: number }[];
  private readonly realMap: boolean;
  /** Resolves once the licensed assets are loaded (or failed and fell back). */
  readonly ready: Promise<void>;

  constructor(
    canvas: HTMLCanvasElement,
    map: WorldMap,
    private readonly seed: string,
    quality: Quality = 'medium',
    readonly ablate: Ablation = {},
  ) {
    const net = map.net;
    this.net = net;
    this.quality = quality;
    this.engine = new Engine(canvas, false, { stencil: true, preserveDrawingBuffer: false, powerPreference: 'high-performance', antialias: false }, false);
    this.resolution = new ResolutionGovernor(quality, isSoftware(this.engine.getGlInfo().renderer));
    this.applyScale();
    const scene = (this.scene = new Scene(this.engine));
    scene.skipPointerMovePicking = true;
    scene.clearColor = new Color4(...DAY.fog, 1);
    scene.fogMode = Scene.FOGMODE_EXP2;
    scene.fogColor = new Color3(...DAY.fog);
    scene.fogDensity = PRESETS[quality].fog;
    // Filmic tone mapping in-shader (no extra pass needed on low).
    const ip = scene.imageProcessingConfiguration;
    ip.toneMappingEnabled = true;
    ip.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    ip.exposure = 1.12;
    ip.contrast = 1.05;

    const hemi = (this.hemi = new HemisphericLight('hemi', new Vector3(0, 1, 0), scene));
    hemi.groundColor = new Color3(0.35, 0.3, 0.25);
    this.sun = new DirectionalLight('sun', new Vector3(...DAY.sun), scene);
    this.sun.autoUpdateExtends = false;
    this.sun.orthoLeft = -45;
    this.sun.orthoRight = 45;
    this.sun.orthoTop = 45;
    this.sun.orthoBottom = -45;
    this.sun.shadowMinZ = 1;
    this.sun.shadowMaxZ = 260;

    this.camera = new UniversalCamera('cam', new Vector3(0, 20, -20), scene);
    this.camera.minZ = 0.5;
    this.camera.maxZ = 4000;
    this.camera.fov = 0.95;
    this.camera.inputs.clear();

    this.sky = createSky(scene, PRESETS[quality].envSize).look;
    if (ablate.noIBL) scene.environmentTexture = null;
    this.mats = createWorldMaterials(scene);
    const windows=new DynamicTexture('night-windows',{width:512,height:512},scene,true);
    const pen=windows.getContext();
    pen.fillStyle='#000';pen.fillRect(0,0,512,512);
    for(let j=0;j<8;j++)for(let i=0;i<8;i++){
      const n=(i*13+j*71+i*j*31)%23;
      if(n<14)continue;
      pen.fillStyle=n>19?'#afd6ff':n>17?'#ffdc88':'#a47f56';
      pen.fillRect(64*i+10,64*j+15,18,33);pen.fillRect(64*i+31,64*j+15,18,33);
    }
    windows.update();
    windows.wrapU=windows.wrapV=1;
    const flats=new DynamicTexture('flat-windows',{width:512,height:512},scene,true);
    const ctx=flats.getContext();ctx.fillStyle='black';ctx.fillRect(0,0,512,512);
    ctx.fillStyle='#f3bb77';ctx.fillRect(58,46,68,108);ctx.fillRect(130,46,68,108);
    ctx.fillStyle='#afcbe5';ctx.fillRect(314,302,68,108);ctx.fillRect(386,302,68,108);
    flats.update();flats.wrapU=flats.wrapV=1;
    for(const mat of Object.values(this.mats.facades))mat.emissiveTexture=mat===this.mats.facades.plaster?flats:windows;
    
    const g = MeshBuilder.CreateGround('ground', { width: 3000, height: 3000, subdivisions: 1 }, scene);
    g.position.y = Y.ground;
    const gm = this.mats.grass;
    (gm.albedoTexture as import('@babylonjs/core').Texture).uScale = 3000 / 9;
    (gm.albedoTexture as import('@babylonjs/core').Texture).vScale = 3000 / 9;
    g.material = gm;
    g.receiveShadows = true;
    g.isPickable = false;
    this.ground = g;
    // Large surfaces that mostly end up hidden go last, so the depth test throws those pixels away before they are shaded.
    const last = (m: AbstractMesh) => (m.name === 'sky' ? 3 : m === g ? 2 : m.name.startsWith('road-') ? 1 : 0);
    scene.setRenderingOrder(0, (a, b) => last(a.getMesh()) - last(b.getMesh()) || (a.getMaterial()?.uniqueId ?? 0) - (b.getMaterial()?.uniqueId ?? 0));

    const procedural = map.id === 'test' ? null : new ProceduralBuildings(net, seed, stationExclusions(map));
    this.procedural = procedural;
    this.exclusions = stationExclusions(map);
    this.realMap = map.id !== 'test';
    const fixed = map.id === 'test' ? generateBuildings(net, seed, stationExclusions(map)) : [];
    if(map.id==='chennai'&&!ablate.noBuildings)this.landmarks=new ChennaiLandmarks(scene);
    this.roadside = new Roadside(map, seed, this.exclusions);
    this.builder = new WorldBuilder(scene, net, this.roadside, this.mats, ablate.noBuildings ? null : procedural, ablate.noBuildings ? [] : fixed, seed, { barrier: null }, new StreetBuilder(scene, net, map.areas, seed, quality === 'low'));
    this.walkers = new Walkers(net, map.areas, seed);
    this.people = ablate.noDetail ? null : new People(scene, net, this.walkers, PRESETS.ultra.people);
    this.fx = new Fx(scene, 0);
    this.drops = new Rain(scene, Math.round(1100 * PRESETS[quality].particles));
    this.fleet = new CarFleet(scene, null, null);
    this.traffic = new TrafficRenderer(scene);
    this.buildStations(map);
    this.buildGate(map);
    this.routeSigns = map.signs?.length && !ablate.noDetail ? new RouteSigns(scene, this.roadside.signs) : null;
    this.lights = new LightField(scene);
    this.applyQuality();
    this.applyLight();
    this.lights.adopt();
    this.inst = new SceneInstrumentation(scene);
    this.ready = this.loadAssets();
    void this.ready.then(() => (this.lights.adopt(), scene.whenReadyAsync())).then(() => this.resolution.settle());
  }

  /* ---------------- assets ---------------- */

  private async loadAssets() {
    const scene = this.scene;
    // Low preset: your own car uses the 20k-triangle LOD instead of the ~105k hero (and skips its 3 MB download).
    const lowEnd = this.quality === 'low';
    const [hero, lod1, lod2, barrier] = await Promise.all([
      lowEnd ? Promise.resolve(null) : loadContainer(scene, 'cars/car_hero.glb'),
      loadContainer(scene, 'cars/car_lod1.glb'),
      loadContainer(scene, 'cars/car_lod2.glb'),
      loadContainer(scene, 'props/barrier.glb'),
    ]);
    if (scene.isDisposed) return;
    const t1 = lod1 ? buildCarTemplate(lod1, scene, 'lod1') : null;
    const t2 = lod2 ? buildCarTemplate(lod2, scene, 'lod2') : null;
    // The hero must not share instance sources with the fleet; a separate LOD1 copy is loaded for low.
    this.heroTpl = hero ? buildCarTemplate(hero, scene, 'hero') : lowEnd ? await loadContainer(scene, 'cars/car_lod1.glb').then((c) => (c ? buildCarTemplate(c, scene, 'hero-low') : null)) : t1;
    this.fleet.dispose();
    this.fleet = new CarFleet(scene, t1, t2);
    this.shadowListAt = 0;
    if (barrier) {
      barrier.addAllToScene();
      const ms = barrier.meshes.filter((m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0);
      for (const m of ms) (m.setParent(null), m.bakeCurrentTransformIntoVertices());
      barrier.meshes[0]?.dispose(false, false);
      const merged = ms.length > 1 ? Mesh.MergeMeshes(ms, true, true) : ms[0]!;
      if (merged) {
        merged.refreshBoundingInfo();
        const b = merged.getBoundingInfo().boundingBox;
        merged.position.set(-(b.minimum.x + b.maximum.x) / 2, -b.minimum.y, -(b.minimum.z + b.maximum.z) / 2);
        merged.bakeCurrentTransformIntoVertices();
        merged.setEnabled(false);
        this.barrierTpl = merged;
      }
    }
    this.closureKey = '';
    if (this.wantTeam) this.setMyCar(this.wantTeam);
    void this.ensureVegetation();
  }

  private vegWanted() {
    return this.realMap && this.quality !== 'low' && !this.ablate.noVeg;
  }

  /** Load the vegetation templates once (only when the preset wants them). */
  private async ensureVegetation() {
    if (!this.vegWanted() || this.veg || this.vegLoading) return;
    this.vegLoading = true;
    const v = new Vegetation(this.scene);
    await v.loadTemplates(['ficus', 'copal', 'cecropia', 'palm_straight', 'palm_bend', 'palm_dual', 'bush_01', 'bush_04', 'bush_05']);
    if (this.scene.isDisposed) return;
    this.veg = v;
    this.vegLoading = false;
    for (const k of this.cells.keys()) if (!this.cellVeg.has(k)) this.cellVeg.set(k, this.vegFor(k));
    this.vegDirty = true;
  }

  private vegFor(key: string): VegItem[] {
    const pb = this.procedural;
    return roadsideVegForCell(this.net, key, CELL, this.seed, (x, z, r) => (pb ? pb.near(x, z, r) : []), this.exclusions);
  }

  /* ---------------- quality ---------------- */

  private applyQuality() {
    setPlainSurfaces(this.scene, this.quality === 'low');
    this.mats.setSimple(this.quality === 'low');
    const P = { ...PRESETS[this.quality] };
    if (this.ablate.noShadows) P.shadow = 0;
    // Slow even at the fewest pixels this preset accepts: give up the dearest effects instead of sharpness.
    if (this.resolution.strained) (P.bloom = false), (P.shadow = Math.min(P.shadow, 1024));
    if (this.ablate.noPost) (P.post = false), (P.bloom = false);
    if (P.shadow && (!this.shadows || this.shadows.getShadowMap()!.getSize().width !== P.shadow)) {
      this.shadows?.dispose();
      const sg = new ShadowGenerator(P.shadow, this.sun);
      sg.usePercentageCloserFiltering = true;
      sg.filteringQuality = this.quality === 'medium' ? ShadowGenerator.QUALITY_LOW : ShadowGenerator.QUALITY_MEDIUM;
      sg.bias = 0.0004;
      sg.normalBias = 0.02;
      sg.getShadowMap()!.refreshRate = 1;
      this.shadows = sg;
    } else if (!P.shadow && this.shadows) {
      this.shadows.dispose();
      this.shadows = null;
    }
    if (P.post && !this.pipeline) {
      const pp = new DefaultRenderingPipeline('pp', false, this.scene, [this.camera]);
      pp.fxaaEnabled = true;
      pp.imageProcessingEnabled = true;
      pp.imageProcessing.toneMappingEnabled = true;
      pp.imageProcessing.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
      pp.imageProcessing.exposure = 1.12;
      pp.imageProcessing.contrast = 1.12;
      pp.imageProcessing.vignetteEnabled = true;
      pp.imageProcessing.vignetteWeight = 1.2;
      pp.imageProcessing.vignetteColor = new Color4(0, 0, 0, 0);
      this.pipeline = pp;
    } else if (!P.post && this.pipeline) {
      this.pipeline.dispose();
      this.pipeline = null;
    }
    if (this.pipeline) {
      this.pipeline.bloomEnabled = P.bloom;
      this.pipeline.bloomThreshold = 0.85;
      this.pipeline.bloomWeight = 0.25;
      this.pipeline.bloomKernel = 48;
      this.pipeline.bloomScale = 0.5;
    }
    // Last in the chain, so it is rebuilt whenever the passes before it change. High and ultra only (one full-screen pass).
    this.finish?.dispose(this.camera);
    this.finish = this.pipeline && P.bloom ? new CameraFinish(this.camera, this.engine) : null;
    this.applyLight();
    this.shadowListAt = 0;
  }

  /* ---------------- streaming ---------------- */

  private streamCells(x: number, z: number) {
    this.ground.position.x = Math.round(x / 300) * 300;
    this.ground.position.z = Math.round(z / 300) * 300;
    this.routeSigns?.update(x, z);this.landmarks?.update(x,z,Math.max(0,this.dusk));
    const here = cellOf(x, z);
    const R = Math.ceil(PRESETS[this.quality].draw / CELL);
    const [cx, cz] = here.split(',').map(Number) as [number, number];
    if (here !== this.lastCellCheck) {
      this.lastCellCheck = here;
      const want = new Set<string>();
      for (let i = -R; i <= R; i++) for (let j = -R; j <= R; j++) if (i * i + j * j <= R * R + 1) want.add(`${cx + i},${cz + j}`);
      for (const [k, c] of this.cells)
        if (!want.has(k)) {
          c.meshes.forEach((m) => m.dispose());
          c.detail.forEach((m) => m.dispose());
          c.street.fronts.forEach((f) => f.mesh.dispose());
          this.cells.delete(k);
          if (this.cellVeg.delete(k)) this.vegDirty = true;
        }
      this.pending = [...want].filter((k) => !this.cells.has(k)).sort((a, b) => cellDist(a, cx, cz) - cellDist(b, cx, cz));
      this.shadowListAt = 0;
    }
    for (let n = 0; n < 2 && this.pending.length; n++) {
      const k = this.pending.shift()!;
      if (!this.cells.has(k)) {
        this.cells.set(k, this.builder.buildCell(k));
        this.cellCount++;
        if (this.veg && this.vegWanted()) (this.cellVeg.set(k, this.vegFor(k)), (this.vegDirty = true));
      }
      this.shadowListAt = 0;
    }
    if (this.vegDirty && this.veg) {
      this.vegDirty = false;
      if (this.vegWanted()) for (const k of this.cells.keys()) if (!this.cellVeg.has(k)) this.cellVeg.set(k, this.vegFor(k));
      this.veg.setItems(this.vegWanted() ? [...this.cellVeg.values()].flat() : []);
    }
    // Street detail (lamps, palms, signs, tanks) only near the camera.
    const { detailR: dr, streetR } = PRESETS[this.quality];
    for (const [k, c] of this.cells) {
      const near = cellDist(k, cx, cz) <= dr * dr + (dr ? 1 : 0);
      for (const f of c.street.fronts) f.mesh.setEnabled(!this.ablate.noDetail && Math.hypot(f.x - x, f.z - z) < streetR);
      for (const m of c.detail) if (m.isEnabled() !== (near && !this.ablate.noDetail)) m.setEnabled(near && !this.ablate.noDetail);
    }
  }

  get loadedCells() {
    return this.cells.size;
  }

  private shadowListAt = 0;
  /** Shadow casters: cars + buildings/street furniture of the cells around you (rebuilt on change). */
  private refreshShadowCasters(now: number) {
    if (!this.shadows || now < this.shadowListAt) return;
    this.shadowListAt = now + 600;
    const list = this.shadows.getShadowMap()!.renderList!;
    list.length = 0;
    const [cx, cz] = this.lastCellCheck.split(',').map(Number) as [number, number];
    if (this.hero) for (const m of this.hero.root.getChildMeshes()) if (m.name !== 'contact') list.push(m);
    for (const [k, c] of this.cells) {
      if (cellDist(k, cx, cz) > 2) continue;
      // The shadow map covers 45 m around the car: leave out cells too far off for anything in them to throw a shadow into it.
      const [mx, mz] = k.split(',').map((q) => (Number(q) + 0.5) * CELL) as [number, number];
      const away = Math.max(Math.abs(mx - this.shadowAt.x), Math.abs(mz - this.shadowAt.z)) - CELL / 2;
      if (away < 140) for (const m of c.meshes) if (/^(b-|lamp|sig-|palm|tank)/.test(m.name)) list.push(m);
      if (away > 75) continue;
      for (const m of c.detail) if (m.isEnabled() && !m.name.startsWith('edge-')) list.push(m);
      for (const f of c.street.fronts) if (f.mesh.isEnabled()) list.push(f.mesh);
    }
    for (const m of this.fleet.shadowCasters()) list.push(m);
    if (this.people) list.push(...this.people.meshes);
    const c = this.camera.position;
    list.push(...this.traffic.shadowCasters(c.x, c.z, 75));
  }

  /* ---------------- stations & gate (original geometry, PBR) ---------------- */

  private buildStations(map: WorldMap) {
    const scene = this.scene;
    const canopy = new PBRMaterial('st-canopy', scene);
    canopy.albedoColor = new Color3(0.95, 0.95, 0.93);
    canopy.roughness = 0.4;
    const fascia = new PBRMaterial('st-fascia', scene);
    fascia.albedoColor = new Color3(0.08, 0.45, 0.25);
    fascia.emissiveColor = new Color3(0.02, 0.12, 0.06);
    fascia.roughness = 0.35;
    const pumpMat = new PBRMaterial('st-pump', scene);
    pumpMat.albedoColor = new Color3(0.85, 0.86, 0.88);
    pumpMat.roughness = 0.3;
    pumpMat.metallic = 0.3;
    const sign = new DynamicTexture('st-sign', { width: 256, height: 512 }, scene, true);
    const c = sign.getContext() as unknown as CanvasRenderingContext2D;
    c.fillStyle = '#0d5a33';
    c.fillRect(0, 0, 256, 512);
    c.fillStyle = '#fff';
    c.font = 'bold 64px system-ui, sans-serif';
    c.textAlign = 'center';
    c.fillText('FUEL', 128, 100);
    c.font = '600 34px system-ui, sans-serif';
    c.fillText('PETROL', 128, 220);
    c.fillText('DIESEL', 128, 300);
    c.fillText('SERVICE', 128, 380);
    sign.update();
    const signMat = new StandardMaterial('st-sign', scene);
    signMat.diffuseTexture = sign;
    signMat.emissiveColor = new Color3(0.5, 0.5, 0.5);
    for (const st of map.stations) {
      // Fit forecourt + canopy to the space beside the road (never overhang a carriageway).
      const half = Math.max(3, Math.min(8, nearestEdge(map.net, st.x, st.z).clearance - 0.4));
      const canW = Math.min(12, half * 2);
      const padW = Math.min(16, half * 2);
      const pillarX = Math.max(1.5, canW / 2 - 1.5);
      const ch = Math.cos(st.heading);
      const sh = Math.sin(st.heading);
      const at = (dx: number, dz: number, y: number) => new Vector3(st.x + dx * ch + dz * sh, y, st.z - dx * sh + dz * ch);
      const pad = MeshBuilder.CreateBox(`st-pad-${st.id}`, { width: padW, depth: 34, height: 0.14 }, scene);
      pad.position.set(st.x, 0.02, st.z);
      pad.rotation.y = st.heading;
      pad.material = this.mats.concrete;
      pad.receiveShadows = true;
      const top = MeshBuilder.CreateBox(`st-can-${st.id}`, { width: canW, depth: 26, height: 0.5 }, scene);
      top.position.set(st.x, 5.6, st.z);
      top.rotation.y = st.heading;
      top.material = canopy;
      const band = MeshBuilder.CreateBox(`st-band-${st.id}`, { width: canW + 0.2, depth: 26.2, height: 0.7 }, scene);
      band.position.set(st.x, 5.15, st.z);
      band.rotation.y = st.heading;
      band.material = fascia;
      for (const [dx, dz] of [[-pillarX, -9], [pillarX, -9], [-pillarX, 9], [pillarX, 9]] as const) {
        const pl = MeshBuilder.CreateCylinder(`st-pl-${st.id}`, { height: 5, diameter: 0.35, tessellation: 10 }, scene);
        pl.position.copyFrom(at(dx, dz, 2.5));
        pl.material = pumpMat;
      }
      for (const dz of [-6, 6]) {
        const island = MeshBuilder.CreateBox(`st-isl-${st.id}`, { width: 1.2, depth: 4.5, height: 0.25 }, scene);
        island.position.copyFrom(at(0, dz, 0.15));
        island.rotation.y = st.heading;
        island.material = this.mats.kerb;
        const pump = MeshBuilder.CreateBox(`st-pump-${st.id}`, { width: 0.8, depth: 1.2, height: 1.9 }, scene);
        pump.position.copyFrom(at(0, dz, 1.2));
        pump.rotation.y = st.heading;
        pump.material = pumpMat;
      }
      const pylon = MeshBuilder.CreatePlane(`st-pylon-${st.id}`, { width: 1.8, height: 3.6, sideOrientation: Mesh.DOUBLESIDE }, scene);
      pylon.position.copyFrom(at(-(padW / 2 - 0.6), -15, 3.2));
      pylon.rotation.y = st.heading + Math.PI / 2;
      pylon.material = signMat;
      for (const b of st.bays) {
        const m = MeshBuilder.CreateBox(`st-bay-${st.id}`, { width: 2.6, depth: 5.2, height: 0.02 }, scene);
        m.position.set(b.x, 0.1, b.z);
        m.rotation.y = b.heading;
        m.material = this.mats.paintWhite;
        m.visibility = 0.6;
      }
    }
  }

  /** Hexaware gate: an original arch over the final approach (plain text, no logo) + the parking lot with 30 bays. */
  private buildGate(map: WorldMap) {
    const scene = this.scene;
    const lay = gateLayout(map);
    const lot = MeshBuilder.CreateGround('gate-lot', { width: lay.lot.r * 2, height: lay.lot.r * 2 }, scene);
    lot.position.set(lay.lot.x, 0.03, lay.lot.z);
    lot.rotation.y = lay.heading;
    lot.material = this.mats.asphalt;
    lot.receiveShadows = true;
    lay.spots.forEach((sp, i) => {
      const m = MeshBuilder.CreateBox(`bay-${i}`, { width: 2.6, depth: 5.2, height: 0.02 }, scene);
      m.position.set(sp.x, 0.06, sp.z);
      m.rotation.y = sp.heading;
      m.material = this.mats.paintWhite;
      m.visibility = 0.5;
    });
    const fx = Math.sin(lay.heading);
    const fz = Math.cos(lay.heading);
    const steel = new PBRMaterial('gate-steel', scene);
    steel.albedoColor = new Color3(0.82, 0.84, 0.87);
    steel.metallic = 0.85;
    steel.roughness = 0.25;
    for (const side of [-1, 1]) {
      const p = MeshBuilder.CreateBox('gate-pillar', { width: 1.2, depth: 1.2, height: 9 }, scene);
      p.position.set(lay.gate.x - fz * 11 * side, 4.5, lay.gate.z + fx * 11 * side);
      p.material = steel;
    }
    const beam = MeshBuilder.CreatePlane('gate-beam', { width: 23, height: 2.2, sideOrientation: Mesh.DOUBLESIDE }, scene);
    beam.position.set(lay.gate.x, 9.4, lay.gate.z);
    beam.rotation.y = lay.heading + Math.PI;
    const tex = new DynamicTexture('gate-text', { width: 1024, height: 96 }, scene, false);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    ctx.fillStyle = '#0b0d12';
    ctx.fillRect(0, 0, 1024, 96);
    ctx.font = 'bold 60px system-ui, sans-serif';
    ctx.fillStyle = '#ffd34d';
    ctx.textAlign = 'center';
    ctx.fillText('WELCOME TO HEXAWARE', 512, 70);
    tex.update();
    const bm = new StandardMaterial('gate-beam-mat', scene);
    bm.diffuseTexture = tex;
    bm.emissiveColor = new Color3(1, 1, 1);
    bm.backFaceCulling = false;
    beam.material = bm;
    this.gatePos = new Vector3(lay.gate.x, 0, lay.gate.z);
  }

  /** Finale: orbiting aerial camera around a point (convoy lead), with fireworks and confetti over the gate. */
  cinematic(cx: number, cz: number, t: number) {
    this.streamCells(cx, cz);
    this.setDusk(0.85);
    this.updateLight({ x: cx, z: cz, heading: 0 }, 0.03);
    this.lights.car.x = 1e6; // nobody's headlamps in the aerial shots
    const cut=Math.floor(t/11)%3;
    const r = [70,18,38][cut]!* (1+0.22*Math.sin(t*.3));
    const target = new Vector3(cx, 2, cz);
    this.camPos = new Vector3(cx + Math.cos(t * 0.12) * r, [45,6,18][cut]! + 3 * Math.sin(t * 0.25), cz + Math.sin(t * 0.12) * r);
    this.camera.position.copyFrom(this.camPos);
    this.camera.setTarget(target);
    this.veg?.update(this.camera);
    this.camera.fov = 0.9;
    this.camera.minZ = 1;
    this.moveSun(cx, cz);
    this.refreshShadowCasters(performance.now());
  }

  startCelebration() {
    this.fx.startCelebration(this.gatePos);
  }

  tickCelebration(t: number) {
    this.fx.tickCelebration(t);
  }

  private barrierMeshes: Mesh[] = [];
  private closureKey = '';
  /** Route Lockdown barriers (the same obstacles the server collides with). */
  setClosures(closures: Closure[]) {
    const key = closures.map((c) => c.id).join(',');
    if (key === this.closureKey) return;
    this.closureKey = key;
    for (const m of this.barrierMeshes) m.dispose();
    this.barrierMeshes = [];
    const mats: number[] = [];
    for (const c of closures)
      for (const b of c.barriers) {
        // Licensed concrete barrier blocks laid across the closure footprint (width × 1.2 m × 1.1 m).
        const n = Math.max(1, Math.round(b.width / 1.55));
        const seg = b.width / n;
        for (let i = 0; i < n; i++) {
          const o = -b.width / 2 + seg * (i + 0.5);
          const x = b.x + Math.cos(b.heading) * o;
          const z = b.z - Math.sin(b.heading) * o;
          Matrix.Compose(new Vector3(seg / 1.55, 1.1 / 0.84, 1.2 / 0.64), Quaternion.RotationYawPitchRoll(b.heading, 0, 0), new Vector3(x, 0, z))
            .asArray()
            .forEach((v) => mats.push(v));
        }
      }
    if (!mats.length) return;
    if (this.barrierTpl) {
      const m = this.barrierTpl.clone('closure-barriers', null, true, false)!;
      m.setEnabled(true);
      m.thinInstanceSetBuffer('matrix', new Float32Array(mats), 16, true);
      m.thinInstanceRefreshBoundingInfo(false);
      this.barrierMeshes.push(m);
    } else {
      const m = MeshBuilder.CreateBox('closure-barriers', { width: 1.55, depth: 0.64, height: 0.84 }, this.scene);
      m.bakeTransformIntoVertices(Matrix.Translation(0, 0.42, 0));
      m.material = this.mats.kerb;
      m.thinInstanceSetBuffer('matrix', new Float32Array(mats), 16, true);
      this.barrierMeshes.push(m);
    }
  }

  /* ---------------- dynamic ---------------- */

  private paintOverride: Color3 | null = null;
  /** Fixed paint (showroom / test drive). */
  setPaint(hex: string) {
    this.paintOverride = Color3.FromHexString(hex).toLinearSpace();
  }

  private resLocked = false;
  /** Disable adaptive resolution (screenshots / measurements at a known resolution). */
  lockResolution(scale: number) {
    this.resLocked = true;
    this.scale = scale;
    this.engine.setHardwareScalingLevel(scale);
  }

  setMyCar(teamId: string) {
    this.wantTeam = teamId;
    if (!this.heroTpl || this.ablate.noHero) return; // assets still loading — created when ready
    this.cockpit?.dispose();
    this.cockpit = null;
    this.hero?.dispose();
    this.hero = new HeroCar(this.scene, this.heroTpl, this.paintOverride ?? teamColor(teamId));
    this.fx.attachCar(this.hero.rearWheels, this.hero.exhaust);
    this.shadowListAt = 0;
  }

  private lastFrame = performance.now();
  updateMe(p: CarPose) {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.me = p;
    if (this.replayAt >= 0) {
      this.replayAt += dt;
      // Never leave a moving car without its driver: the replay stops as soon as you pull away.
      this.film = Math.abs(p.speed ?? 0) > 1.5 ? null : this.replay.sample(this.replayAt);
      if (!this.film) this.endReplay();
      else p = this.film.me;
    }
    if (!this.hero) return;
    this.hero.set(p, dt);
    if (!this.ablate.noFx) this.fx.updateCar(p.slip ?? 0, Math.abs(p.speed ?? 0), !!p.nitro);
  }

  /** Seconds of driving that can be shown again. */
  get replaySeconds() {
    return this.replay.seconds;
  }

  /** Film the last few seconds again. Only your picture changes: the race and your car carry on as they are. */
  playReplay() {
    if (this.replay.seconds < 2 || Math.abs(this.me?.speed ?? 0) > 1.5) return false;
    this.replayAt = 0;
    this.onReplay?.(true);
    return true;
  }

  private endReplay() {
    this.replayAt = -1;
    this.film = null;
    this.onReplay?.(false);
  }

  get othersCount() {
    return this.fleet.size;
  }

  updateOthers(cars: Rival[]) {
    this.rivals = cars;
    if (this.film) cars = this.film.others;
    this.fleet.update(
      cars.map((c) => ({ ...c, color: teamColor(c.colorKey) })),
      this.camera.position,
      0,
      performance.now(),
    );
  }

  updateTraffic(items: TrafficItem[]) {
    if (this.film) items = this.film.traffic;
    else if (this.me) this.replay.record(performance.now() / 1000, this.me, this.rivals, items);
    if (this.ablate.noTraffic) items = [];
    // Draw-distance cull (visual only): far traffic is fogged out anyway.
    const c = this.camera.position;
    if (this.film || this.camMode === 'cinematic') this.crew.see(items.some((t) => this.between(t)));
    const r2 = (PRESETS[this.quality].draw * 0.45) ** 2;
    this.traffic.update(items.filter((t) => (t.x - c.x) ** 2 + (t.z - c.z) ** 2 < r2 && !this.blocksCamera(t)));
  }

  /** A vehicle queueing behind you would fill the chase view: leave out whatever stands between the camera and your car. */
  private blocksCamera(t: TrafficItem) {
    const c = this.camera.position;
    return BEHIND.has(this.camMode) && !this.film && c.y <= 5 && this.between(t);
  }

  private between(t: TrafficItem) {
    const c = this.camera.position;
    if (!this.hero) return false;
    const size = modelOf(TRAFFIC_TYPE_BY_CODE[t.type] ?? 'car', t.id);
    const me = this.hero.root.position;
    const sin = Math.sin(t.heading);
    const cos = Math.cos(t.heading);
    for (const f of [0, 0.2, 0.4, 0.6]) {
      const dx = c.x + (me.x - c.x) * f - t.x;
      const dz = c.z + (me.z - c.z) * f - t.z;
      if (Math.abs(dx * sin + dz * cos) < size.length / 2 + 0.5 && Math.abs(dx * cos - dz * sin) < size.width / 2 + 0.3) return true;
    }
    return false;
  }

  updateSignals(simMs: number) {
    this.simMs = simMs;
    for (const c of this.cells.values()) {
      const sc = c.signals;
      if (!sc) continue;
      const states = sc.heads.map((h) => signalState(h.node, signalGroup(this.net, h.node, h.heading), simMs, this.seed));
      const key = states.join('');
      if (key === sc.state) continue;
      sc.state = key;
      (['R', 'A', 'G'] as SignalColor[]).forEach((col, i) => {
        const on: number[] = [];
        const off: number[] = [];
        sc.heads.forEach((h, j) => {
          const fx = Math.sin(h.heading);
          const fz = Math.cos(h.heading);
          const m = Matrix.Translation(h.x - fx * 0.17, 5.4 - i * 0.38, h.z - fz * 0.17).asArray();
          (states[j] === col ? on : off).push(...m);
        });
        sc.lamps[col].on.thinInstanceSetBuffer('matrix', new Float32Array(on.length ? on : Matrix.Translation(0, -1000, 0).asArray()), 16, false);
        sc.lamps[col].off.thinInstanceSetBuffer('matrix', new Float32Array(off.length ? off : Matrix.Translation(0, -1000, 0).asArray()), 16, false);
      });
    }
  }

  private readonly sky: SkyLook;
  private readonly hemi: HemisphericLight;
  private readonly lights: LightField;
  private readonly drops: Rain;
  private light: Daylight = DAY;
  private dusk = 0;
  /** What the weather looks like right now; follows `rain` over a few seconds. */
  private wetness = 0;
  private overcast = 0;
  private lit = '';
  private paintedCells = 0;
  private cellCount = 0;

  /** 0 day … 1 night. */
  setDusk(level: number) {
    this.dusk = Math.max(0, Math.min(1, level));
  }

  /** Clouds gather in a few seconds, the road takes a little longer to soak and much longer to dry. */
  private weather(dt: number) {
    const to = this.rain ? 1 : 0;
    const step = (v: number, up: number, down: number) => (to > v ? Math.min(to, v + dt / up) : Math.max(to, v - dt / down));
    this.overcast = step(this.overcast, 5, 9);
    this.wetness = step(this.wetness, 7, 30);
  }

  /** Sun, sky, haze, lamps and wet surfaces for this moment. Does nothing while neither time nor weather has moved. */
  private applyLight() {
    const key = `${this.dusk.toFixed(3)} ${this.overcast.toFixed(2)} ${this.wetness.toFixed(2)} ${this.quality} ${this.rain}`;
    if (key === this.lit) return;
    this.lit = key;
    const rain = this.overcast;
    const l = (this.light = daylight(this.dusk, rain));
    const night = Math.max(0, Math.min(1, (this.dusk - 0.3) / 0.45));
    this.sun.direction.set(...l.sun);
    this.sun.diffuse.set(...l.sunColor);
    this.sun.intensity = l.sunPower;
    this.hemi.intensity = l.hemi;
    this.hemi.diffuse.set(...l.hemiColor);
    this.scene.environmentIntensity = l.env;
    this.scene.fogColor.set(...l.fog);
    this.scene.clearColor.set(...l.fog, 1);
    this.scene.fogDensity = PRESETS[this.quality].fog * l.haze;
    this.scene.imageProcessingConfiguration.exposure = l.exposure;
    if (this.pipeline) this.pipeline.imageProcessing.exposure = l.exposure;
    if (this.shadows) this.shadows.darkness = l.shadowFill;
    this.sky.set(night, rain, l);
    this.lights.plain = this.quality === 'low';
    this.lights.street = night;
    this.lights.beam = Math.max(night * 13, this.lights.plain ? 0 : rain * 1.5);
    this.builder.lighting(night);
    this.traffic.lighting(Math.max(night, rain * 0.35), 1 - night);
    this.traffic.wet = this.quality === 'low' ? 0 : this.wetness;
    for (const mat of Object.values(this.mats.facades)) mat.emissiveColor.set(night * 0.98, night * 0.84, night * 0.7);
    this.mats.setWet(this.wetness);
    this.fx.wet = this.wetness > 0.4;
  }

  /** Every lamp and open shop near the car, for the light field. */
  private *glows(x: number, z: number): Generator<Glow> {
    for (const id of edgesNear(this.net, x, z, FIELD.span / 2)) {
      const color = this.net.edges[id]!.cls <= 2 ? LED : SODIUM;
      const f = this.roadside.furniture(id);
      for (const p of f.lamps) yield { x: p.x + Math.sin(p.yaw) * ARM, z: p.z + Math.cos(p.yaw) * ARM, lamp: true, color };
      for (const p of f.twins) for (const s of [-ARM, ARM]) yield { x: p.x + Math.sin(p.yaw) * s, z: p.z + Math.cos(p.yaw) * s, lamp: true, color };
    }
    for (const c of this.cells.values()) yield* c.street.glows;
  }

  private updateLight(p: { x: number; z: number; heading: number }, dt: number) {
    this.weather(dt);
    this.applyLight();
    const f = this.lights;
    f.car = { x: p.x + Math.sin(p.heading) * 2, z: p.z + Math.cos(p.heading) * 2, fx: Math.sin(p.heading), fz: Math.cos(p.heading) };
    if (f.street > 0 && (!f.covers(p.x, p.z) || this.paintedCells !== this.cellCount)) {
      this.paintedCells = this.cellCount;
      f.paint(p.x, p.z, this.glows(p.x, p.z));
    }
    const falling = this.ablate.noFx ? 0 : this.overcast * shower(this.simMs);
    WeatheringPlugin.rings = falling;
    this.drops.update(dt, this.camera.position, falling, wind(this.simMs), 1 - f.street, f.car, f.beam / 13);
  }
  private patches=new Map<number,Mesh>();
  private lastRoad=0;
  private roadDetails(x:number,z:number){
    if(performance.now()-this.lastRoad<350)return;
    this.lastRoad=performance.now();
    const ids=new Set(edgesNear(this.net,x,z,180));
    for(const [id,m] of this.patches)if(!ids.has(id)||(!this.rain&&feature(this.net,id)?.kind==='water')){m.dispose(false,m.name==='water-'+id);this.patches.delete(id)}
    for(const id of ids){
      if(this.patches.has(id))continue;
      const f=feature(this.net,id);if(!f||(f.kind==='water'&&!this.rain))continue;
      if(f.kind!=='water'){this.patches.set(id,this.builder.street.hazard('surface-'+id,f.kind as 'hump'|'patch',f.x,f.z,f.angle,f.width,f.depth));continue}
      const m=MeshBuilder.CreateBox('water-'+id,{width:f.width,height:.026,depth:f.depth},this.scene);
      m.position.set(f.x,.015,f.z);m.rotation.y=f.angle;
      const mat=new StandardMaterial('road-patch',this.scene);
      mat.diffuseColor=Color3.FromHexString('#497182');mat.alpha=.65;mat.specularPower=100;
      m.material=mat;this.patches.set(id,m);
    }
  }
  private updatePeople(x: number, z: number) {
    if (!this.people) return;
    const eye = this.camera.position;
    const m = this.camera.getWorldMatrix().m;
    this.people.look = { x: m[8]!, z: m[10]! };
    const near = () => [...this.cells].filter(([k]) => cellDist(k, ...(cellOf(x, z).split(',').map(Number) as [number, number])) <= 2).map(([, c]) => c.street.spots);
    this.people.update(eye.x, eye.z, x, z, this.simMs, performance.now() / 1000, near, PRESETS[this.quality].people);
  }
  setRain(rain: boolean) {
    // Joining in the middle of a shower: it is already wet.
    if (!this.weatherKnown) this.overcast = this.wetness = rain ? 1 : 0;
    this.weatherKnown = true;
    if (rain === this.rain) return;
    this.rain = rain;
    this.veg?.setWet(rain);
  }
  private weatherKnown = false;

  setCameraMode(m: CameraMode) {
    this.camMode = m;
    if (m === 'cockpit') void this.ensureCabin();
  }

  /** The low preset starts with a simpler car that has no cabin: fetch the detailed one the first time you sit inside. */
  private async ensureCabin() {
    await this.ready;
    if (this.heroTpl?.steering || this.cabinLoading || this.scene.isDisposed) return;
    this.cabinLoading = true;
    const full = await loadContainer(this.scene, 'cars/car_hero.glb');
    if (!full || this.scene.isDisposed) return void (this.cabinLoading = false);
    this.heroTpl = buildCarTemplate(full, this.scene, 'hero');
    if (this.wantTeam) this.setMyCar(this.wantTeam);
  }

  /** Nearest spot beside the road, clear of its lanes, on one side of the car and some way ahead. */
  private verge(p: { x: number; z: number; heading: number }, side: 1 | -1, ahead: number) {
    const x = p.x + Math.sin(p.heading) * ahead;
    const z = p.z + Math.cos(p.heading) * ahead;
    for (let d = 3; d < 32; d++) {
      const at = { x: x + Math.cos(p.heading) * d * side, z: z - Math.sin(p.heading) * d * side };
      if (nearestEdge(this.net, at.x, at.z, 60).clearance > 0.9) return at;
    }
    return { x: x + Math.cos(p.heading) * 4 * side, z: z - Math.sin(p.heading) * 4 * side };
  }

  setQuality(q: Quality) {
    this.quality = q;
    this.resolution.setQuality(q);
    if (!this.resLocked) this.applyScale();
    this.lastCellCheck = '';
    this.applyQuality();
    // vegetation follows the preset: low drops every plant, medium+ loads templates on demand
    this.vegDirty = true;
    if (this.vegWanted()) void this.ensureVegetation();
  }

  private readonly shadowAt = { x: 0, z: 0 };
  private moveSun(x: number, z: number) {
    this.shadowAt.x = x;
    this.shadowAt.z = z;
    const [sx, sy, sz] = this.light.sun;
    this.sun.position.set(x - sx * 120, -sy * 120, z - sz * 120);
  }

  updateCamera(p: CarPose, speed: number, dt: number, previewYaw = 0) {
    if (this.film) (p = this.film.me), (speed = Math.abs(p.speed ?? 0));
    let mode = this.film ? 'cinematic' : this.camMode;
    if (mode === 'cockpit' && !this.heroTpl?.steering) mode = 'hood';
    const inside = mode === 'cockpit' && !!this.hero;
    if (inside) {
      this.cockpit ??= new Cockpit(this.scene, this.hero!.root, this.hero!.body);
      this.cockpit.gauges({ speed: Math.abs(this.me?.speed ?? 0), rpm: this.me?.rpm ?? 0, gear: this.me?.gear ?? '1', fuel: this.me?.fuel ?? 0 });
      this.cockpit.tick(this.quality === 'low' ? 5 : 2);
    }
    this.cockpit?.show(inside);
    this.lights.inside = inside;
    let roll = 0;
    let lens = 0;
    this.roadDetails(p.x,p.z);
    this.updatePeople(p.x, p.z);
    this.camera.minZ = inside ? 0.08 : ON_CAR.has(mode) ? 0.3 : 0.5;
    this.streamCells(p.x, p.z);
    this.moveSun(p.x, p.z);
    this.refreshShadowCasters(performance.now());
    this.updateLight(p, dt);
    // Smoothed yaw so the camera swings, not snaps, through corners.
    const tall = this.engine.getAspectRatio(this.camera) < 1;
    const far = mode === 'far';
    const back = this.chase.update(p.heading, speed, dt, (tall ? 5.65 : 6.85) + (far ? 4.2 : 0), BEHIND.has(mode) ? previewYaw : 0);
    const fx = Math.sin(this.chase.yaw);
    const fz = Math.cos(this.chase.yaw);
    let look: Vector3;
    if (inside) {
      // The head rides with the body, sways a little against the forces, and looks into the corner.
      const body = this.hero!.body;
      body.computeWorldMatrix(true);
      const lead = this.chase.lead.value;
      Vector3.TransformCoordinatesToRef(new Vector3(EYE.x + lead * 0.12, EYE.y, EYE.z - this.chase.surge.value * 0.03), body.getWorldMatrix(), this.camPos);
      const yaw = p.heading + lead * 0.8;
      const { pitch, roll: lean } = this.hero!.lean;
      roll = lean * 0.7;
      look = new Vector3(this.camPos.x + Math.sin(yaw) * 10, this.camPos.y - 1.25 - pitch * 5, this.camPos.z + Math.cos(yaw) * 10);
    } else if (mode === 'cinematic') {
      const s = this.crew.update({ x: p.x, z: p.z, heading: p.heading, speed }, dt, (side, ahead) => this.verge(p, side, ahead));
      this.camPos.set(s.x, s.y, s.z);
      look = new Vector3(s.tx, s.ty, s.tz);
      lens = s.fov;
    } else if (mode === 'rear'){
      this.camPos.set(p.x-2.5*fx,1.55,p.z-2.5*fz);
      look=new Vector3(p.x-fx*28,1,p.z-fz*28);
    } else if (ON_CAR.has(mode)) {
      const bumper = mode === 'bumper';
      const hx = Math.sin(p.heading);
      const hz = Math.cos(p.heading);
      this.camPos.set(p.x + hx * (bumper ? 2.35 : 0.84), bumper ? 0.62 : 1.55, p.z + hz * (bumper ? 2.35 : 0.84));
      // Bonnet view rides on the body: it dives under braking and leans in corners with the car.
      look = new Vector3(p.x + hx * 30, (bumper ? 0.35 : -1.6) - 30 * (this.hero?.lean.pitch ?? 0) * 0.6, p.z + hz * 30);
    } else if (mode === 'top') {
      const target = new Vector3(p.x - fx * 2, 70, p.z - fz * 2);
      look = new Vector3(p.x + fx * 8, 0, p.z + fz * 8);
      this.camPos = Vector3.Lerp(this.camPos, target, 1 - Math.exp(-dt * 6));
    } else {
      this.camPos.set(p.x - fx * back, (tall ? 2.9 : 2.25) + (far ? 1.1 : 0) + Math.min(0.7, speed * 0.012), p.z - fz * back);
      // Portrait: aim lower so the road (not the sky) fills the tall screen.
      const ahead = tall ? 9 : 7;
      const into = this.chase.yaw + this.chase.lead.value;
      look = new Vector3(p.x + Math.sin(into) * ahead, tall ? -1.2 : 0.95, p.z + Math.cos(into) * ahead);
      // tiny high-speed shake (visual only)
      if (speed > 30) this.camPos.y += Math.sin(performance.now() * 0.05) * 0.008 * (speed - 30) * 0.1;
    }
    this.camera.position.copyFrom(this.camPos);
    this.finish?.set(mode==='top'||mode==='cinematic'?0:speed,!!p.nitro);
    const bump=surface(this.net,p.x,p.z,this.rain).bump??0;
    this.hero?.hitBump(bump,speed);
    if(mode!=='cinematic')this.camera.position.y+=bump*Math.min(inside?.05:.17,speed*.008);
    this.camera.setTarget(look);
    this.camera.rotation.z = roll;
    this.veg?.update(this.camera);
    // Portrait phones: fix the HORIZONTAL field of view so the road isn't cropped to a slit.
    const portrait = this.engine.getAspectRatio(this.camera) < 1;
    this.camera.fovMode = portrait ? UniversalCamera.FOVMODE_HORIZONTAL_FIXED : UniversalCamera.FOVMODE_VERTICAL_FIXED;
    const base = portrait ? 1.12 : 0.9;
    if (lens) {
      this.camera.fovMode = UniversalCamera.FOVMODE_VERTICAL_FIXED;
      this.camera.fov = lens;
      return;
    }
    const fovTarget = inside ? (portrait ? 0.86 : 0.92) : BEHIND.has(mode) ? base + Math.min(0.22, speed * 0.004) + (p.nitro ? 0.1 : 0) : portrait ? 1.35 : 1.0;
    this.camera.fov += (fovTarget - this.camera.fov) * (1 - Math.exp(-dt * 4));
  }

  /** Dynamic resolution: hold ~30 FPS by trading pixels, down to the preset's floor and no further (visual only). */
  adaptResolution() {
    if (this.resLocked) return;
    const strained = this.resolution.strained;
    this.resolution.frame(performance.now());
    this.applyScale();
    if (this.resolution.strained && !strained) this.applyQuality();
  }

  /** Also follows a turned phone or a resized window. */
  private applyScale() {
    const canvas = this.engine.getRenderingCanvas()!;
    const short = Math.min(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);
    const scale = this.resolution.scale({ short, dpr: window.devicePixelRatio || 1 });
    if (Math.abs(scale - this.scale) < 0.004 && this.engine.getHardwareScalingLevel() === this.scale) return;
    this.scale = scale;
    this.engine.setHardwareScalingLevel(scale);
  }

  get renderScale() {
    return this.scale;
  }

  get currentQuality() {
    return this.quality;
  }

  /** Render statistics for the perf overlay / measurements. */
  private inst: SceneInstrumentation;
  /** Per-frame render statistics (draw calls are the last-second average per frame). */
  stats() {
    const s = this.scene;
    return {
      drawCalls: this.inst.drawCallsCounter.current,
      activeMeshes: s.getActiveMeshes().length,
      activeIndices: s.getActiveIndices(),
      cells: this.cells.size,
      routeSigns: this.routeSigns?.liveCount ?? 0,
      vegInstances: this.veg?.stats.instances ?? 0,
    };
  }

  dispose() {
    this.engine.stopRenderLoop();
    this.scene.dispose();
    this.engine.dispose();
  }
}
