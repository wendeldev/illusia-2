// Núcleo de renderização 3D da engine, em Babylon.js.
//
// Implementa o mesmo contrato (Renderer3D) que o núcleo antigo em Three.js, então o jogo não muda: a cada quadro o
// World entrega o estado (câmera, cenário, terreno, luzes, partículas) e desenha personagens num canvas 2D que entra
// na cena como uma placa iluminada.
//
// Cena:
// - fundo: céu em degradê, lua/sol, panorama, nuvens, fileira de árvores/ruínas e névoa, cada camada a uma distância
//   real da câmera (a paralaxe sai da perspectiva), com neblina de profundidade;
// - terreno 2.5D em blocos (terrain25d.ts) e lagos;
// - luz: ambiente + sol pela hora do dia + até 3 luzes dos poderes;
// - efeitos: partículas (instâncias leves), ondas de choque, halos e brilho (bloom) com acabamento de cinema;
// - modelos GLB/glTF (models.ts) e sombras quando o aparelho aguenta.
//
// Celular/tablet: resolução interna limitada e ajustada pelo fps (quality.ts), WebGL 2 com volta para WebGL 1,
// texturas em potência de 2 onde repetem, malhas juntadas e congeladas, contexto perdido recuperado sozinho.
import '@babylonjs/core/Meshes/thinInstanceMesh';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import { TargetCamera } from '@babylonjs/core/Cameras/targetCamera';
import { Constants } from '@babylonjs/core/Engines/constants';
import { Engine } from '@babylonjs/core/Engines/engine';
import { Layer } from '@babylonjs/core/Layers/layer';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { DefaultRenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline';
import { Scene } from '@babylonjs/core/scene';
import { sceneHdSettled, spriteSource } from '../../sprites';
import { VIEW_H, VIEW_W } from '../../view';
import { AdaptiveResolution, deviceProfile, internalRatio, qualitySettings, type DeviceProfile, type QualitySettings } from '../quality';
import { CAM_REST, DIST, depthOf, FOV, MAX_FX, MAX_LIGHTS, MAX_PARTICLES, type BackdropState, type Renderer3D } from '../state';
import { QuadBatch, TextureBank } from './assets';
import { ModelLibrary } from './models';
import { buildTerrain25D, type TerrainBuild } from './terrain25d';
import { WorldScene } from './world/worldscene';
import { WORLD } from '../../../game/procgen/manager';

/** Grupos de desenho: 0 cenário e terreno; 1 ondas no chão; 2 personagens; 3 partículas e halos. */
const G_WORLD = 0, G_GROUND_FX = 1, G_ACTORS = 2, G_FX = 3;

export interface BabylonCoreOptions {
  /** cena de teste (ambiente 3D): sem o fundo do jogo */
  sandbox?: boolean;
  /** fundo: 'procedural' (mundo procedural 3D, padrão) ou 'classic' (panorama em pixel art); ?bg= na URL */
  background?: 'procedural' | 'classic';
}

/** Fundo pedido na URL (?bg=classic volta ao panorama em pixel art). */
function backgroundMode(): 'procedural' | 'classic' {
  try { return new URLSearchParams(location.search).get('bg') === 'classic' ? 'classic' : 'procedural'; } catch { return 'procedural'; }
}

export class BabylonCore implements Renderer3D {
  readonly core = 'babylon' as const;
  readonly engine: Engine;
  readonly scene: Scene;
  readonly camera: TargetCamera;
  readonly profile: DeviceProfile;
  readonly quality: QualitySettings;
  readonly bank: TextureBank;
  readonly models: ModelLibrary;
  readonly ambient: HemisphericLight;
  readonly sun: DirectionalLight;
  /** sombras (só nos níveis que têm sombra; null nos demais) */
  shadows: ShadowGenerator | null = null;
  pipeline: DefaultRenderingPipeline | null = null;
  readonly adaptive: AdaptiveResolution;

  private sky: Layer;
  private skyTex: DynamicTexture | null = null;
  private layers: { node: TransformNode; parallax: number; drift: number }[] = [];
  private stageId = '';
  private terrain: TerrainBuild | null = null;
  private moodTint = Color3.White();
  private points: PointLight[] = [];
  private glows: Mesh[] = [];
  private rings: Mesh[] = [];
  private halos: Mesh[] = [];
  private sparks: Mesh;
  private sparkMat = new Float32Array(MAX_PARTICLES * 16);
  private sparkCol = new Float32Array(MAX_PARTICLES * 4);
  private actorTex: DynamicTexture | null = null;
  private actorMat: StandardMaterial;
  private actorMesh: Mesh;
  private actorView = { w: 0, h: 0, r: 1 };
  private fallbackCtx: CanvasRenderingContext2D | null = null;
  private bloomOn = true;
  private forceBloom: boolean | null = null;
  private colorCache = new Map<string, [number, number, number]>();
  private colorCtx: CanvasRenderingContext2D | null = null;
  private disposed = false;
  private camTarget = new Vector3();
  /** tamanho na tela para o qual a resolução interna foi calculada */
  private fitted = { w: 0, h: 0 };
  /** mundo procedural da fase (fundo, plano intermediário e complementos do chão) */
  world: WorldScene | null = null;
  readonly background: 'procedural' | 'classic';
  /** luzes do ambiente (lanternas, cristais, lava) que o mundo procedural acende perto da câmera */
  readonly envLights: number;
  private lastNow = 0;
  private baseAmbient = 0.8;

  constructor(readonly canvas: HTMLCanvasElement, opts: BabylonCoreOptions = {}) {
    this.profile = deviceProfile();
    this.quality = qualitySettings(this.profile.tier, this.profile);
    this.background = opts.background ?? backgroundMode();
    this.envLights = this.profile.tier === 'low' ? 1 : 2;
    this.engine = new Engine(canvas, false, {
      alpha: false,
      antialias: false,
      stencil: false,
      depth: true,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
      failIfMajorPerformanceCaveat: false,
      doNotHandleTouchAction: true,
      audioEngine: false,
      // celular antigo sem WebGL 2: o Babylon cai para WebGL 1 sozinho; ?webgl1 força (teste ou driver com defeito)
      disableWebGL2Support: new URLSearchParams(location.search).has('webgl1'),
    }, false);
    this.engine.enableOfflineSupport = false;
    this.engine.disableManifestCheck = true;
    this.adaptive = new AdaptiveResolution(this.profile.touch ? 0.55 : 0.7, () => this.applyResolution());
    this.applyResolution();

    const scene = (this.scene = new Scene(this.engine));
    scene.useRightHandedSystem = true; // mesmo sistema do jogo/Three: x direita, y cima, câmera em +z
    scene.clearColor = new Color4(0.04, 0.04, 0.06, 1);
    scene.skipPointerMovePicking = true;
    scene.skipFrustumClipping = false;
    scene.autoClearDepthAndStencil = true;
    // os grupos seguintes enxergam a profundidade do terreno (partículas somem atrás de um degrau)
    for (const g of [G_GROUND_FX, G_ACTORS, G_FX]) scene.setRenderingAutoClearDepthStencil(g, false, false, false);

    this.camera = new TargetCamera('cam', new Vector3(0, 0, DIST), scene);
    this.camera.fov = (FOV * Math.PI) / 180;
    this.camera.fovMode = TargetCamera.FOVMODE_VERTICAL_FIXED;
    this.camera.minZ = 10;
    this.camera.maxZ = DIST * 40;
    this.camera.setTarget(Vector3.Zero());

    this.ambient = new HemisphericLight('ambient', new Vector3(0, 1, 0), scene);
    this.ambient.diffuse = Color3.White();
    this.ambient.groundColor = Color3.White();
    this.ambient.specular = Color3.Black();
    this.ambient.intensity = 0.8;
    this.sun = new DirectionalLight('sun', new Vector3(0.3, -0.7, -0.49).normalize(), scene);
    this.sun.specular = Color3.Black();
    this.sun.intensity = 0.45;
    for (let i = 0; i < MAX_LIGHTS; i++) {
      const l = new PointLight('power' + i, Vector3.Zero(), scene);
      l.range = 230;
      l.intensity = 0;
      l.specular = Color3.Black();
      this.points.push(l);
    }
    if (this.quality.shadows) {
      this.shadows = new ShadowGenerator(1024, this.sun);
      this.shadows.usePercentageCloserFiltering = true;
      this.shadows.filteringQuality = ShadowGenerator.QUALITY_LOW;
      this.shadows.bias = 0.002;
      this.shadows.darkness = 0.35;
    }

    this.bank = new TextureBank(scene);
    this.models = new ModelLibrary(scene);
    this.models.onMesh = (m, p) => {
      if (this.shadows && p.castShadow !== false) this.shadows.addShadowCaster(m, false);
      m.receiveShadows = !!this.shadows;
    };

    // céu: degradê preso à tela, desenhado antes de tudo
    this.sky = new Layer('sky', null, scene, true);

    // placas de brilho dos poderes no fundo (aditivas, atrás do terreno)
    const glowMat = this.additive('glow', this.bank.radial(), true);
    for (let i = 0; i < MAX_LIGHTS; i++) {
      const g = CreatePlane('glow' + i, { size: 1 }, scene);
      g.material = glowMat.clone('glowMat' + i);
      g.isVisible = false;
      g.isPickable = false;
      g.alphaIndex = 50;
      this.glows.push(g);
    }
    // ondas de choque e halos
    for (let i = 0; i < MAX_FX; i++) {
      const ring = CreatePlane('ring' + i, { size: 2 }, scene);
      ring.material = this.additive('ringMat' + i, this.bank.ring(), false);
      ring.rotation.x = -1.15;
      ring.renderingGroupId = G_GROUND_FX;
      const halo = CreatePlane('halo' + i, { size: 1 }, scene);
      halo.material = this.additive('haloMat' + i, this.bank.radial(), false);
      halo.renderingGroupId = G_FX;
      for (const m of [ring, halo]) { m.isVisible = false; m.isPickable = false; }
      this.rings.push(ring);
      this.halos.push(halo);
    }
    // partículas: uma placa com brilho radial, repetida por instâncias (matriz + cor por partícula)
    this.sparks = CreatePlane('sparks', { size: 1 }, scene);
    const sm = this.additive('sparkMat', this.bank.radial(), true);
    this.sparks.material = sm;
    this.sparks.renderingGroupId = G_FX;
    this.sparks.isPickable = false;
    this.sparks.alwaysSelectAsActiveMesh = true;
    this.sparks.thinInstanceSetBuffer('matrix', this.sparkMat, 16, false);
    this.sparks.thinInstanceSetBuffer('color', this.sparkCol, 4, false);
    this.sparks.thinInstanceCount = 0;

    // camada dos personagens: placa iluminada no plano do jogo, sempre por cima do terreno
    this.actorMat = new StandardMaterial('actorMat', scene);
    this.actorMat.specularColor = Color3.Black();
    this.actorMat.useAlphaFromDiffuseTexture = true;
    this.actorMat.disableDepthWrite = true;
    this.actorMat.depthFunction = Constants.ALWAYS;
    this.actorMat.backFaceCulling = false;
    this.actorMat.fogEnabled = false;
    this.actorMat.maxSimultaneousLights = 2 + MAX_LIGHTS;
    this.actorMesh = CreatePlane('actors', { size: 1 }, scene);
    this.actorMesh.material = this.actorMat;
    this.actorMesh.renderingGroupId = G_ACTORS;
    this.actorMesh.isVisible = false;
    this.actorMesh.isPickable = false;
    this.actorMesh.alwaysSelectAsActiveMesh = true;

    // brilho + acabamento de cinema (saturação, contraste, vinheta)
    if (this.quality.postFx) this.setupPipeline();
    if (opts.sandbox) this.bloomOn = this.quality.postFx;

    const resize = () => { this.engine.resize(); this.applyResolution(); };
    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', () => setTimeout(resize, 250));
    this.engine.onContextRestoredObservable.add(() => { this.stageId = ''; });
    if (opts.sandbox) this.background = 'classic';
  }

  // ───────────────────────── configuração ─────────────────────────

  /** Resolução interna = tamanho na tela × (razão do nível para esta tela × escala adaptável). */
  private applyResolution(): void {
    const base = internalRatio(this.quality, this.profile, window.innerWidth, window.innerHeight);
    const ratio = Math.max(0.5, base * this.adaptive.scale);
    this.engine.setHardwareScalingLevel(1 / ratio);
  }

  /**
   * O canvas nasce escondido (sem tamanho: 300×150) e só aparece quando o núcleo fica pronto; isso não dispara
   * 'resize'. Sem conferir aqui, o jogo ficava em 300×150 até a tela girar ou o fps cair.
   */
  private fitCanvas(): void {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h || (w === this.fitted.w && h === this.fitted.h)) return;
    this.fitted = { w, h };
    this.engine.resize();
    this.applyResolution();
  }

  private setupPipeline(): void {
    try {
      const p = new DefaultRenderingPipeline('fx', false, this.scene, [this.camera]);
      p.samples = 1;
      p.fxaaEnabled = false;
      p.bloomEnabled = true;
      p.bloomThreshold = 0.7;
      p.bloomWeight = 0.7;
      p.bloomKernel = this.profile.touch ? 32 : 64;
      p.bloomScale = 0.5;
      p.imageProcessingEnabled = true;
      const ip = p.imageProcessing;
      ip.contrast = 1.1;
      ip.exposure = 1;
      ip.toneMappingEnabled = false;
      ip.vignetteEnabled = true;
      ip.vignetteWeight = 1.2;
      ip.vignetteStretch = 0.4;
      ip.vignetteColor = new Color4(0, 0, 0, 0);
      ip.colorCurvesEnabled = true;
      if (ip.colorCurves) ip.colorCurves.globalSaturation = 28;
      this.pipeline = p;
    } catch (err) {
      console.warn('Pós-processamento indisponível neste aparelho', err);
      this.pipeline = null;
    }
  }

  /** Material aditivo (brilhos, partículas, anéis): soma luz na cena. */
  private additive(name: string, tex: Texture, depthTest: boolean): StandardMaterial {
    const m = new StandardMaterial(name, this.scene);
    m.diffuseTexture = tex;
    m.useAlphaFromDiffuseTexture = true;
    // sem luz: no Babylon a cor final vem só da emissiva (× textura)
    m.disableLighting = true;
    m.emissiveColor = Color3.White();
    m.diffuseColor = Color3.Black();
    m.alphaMode = Constants.ALPHA_ADD;
    m.disableDepthWrite = true;
    m.backFaceCulling = false;
    m.fogEnabled = false;
    if (!depthTest) m.depthFunction = Constants.ALWAYS;
    return m;
  }

  /** Material do fundo (sem luz: só a cor do desenho tingida pelo clima). */
  private flatMaterial(name: string, tex: Texture, tint: Color3, opacity: number, fog: boolean): StandardMaterial {
    const m = new StandardMaterial(name, this.scene);
    m.diffuseTexture = tex;
    m.useAlphaFromDiffuseTexture = true;
    m.disableLighting = true;
    m.emissiveColor = tint.clone();
    m.diffuseColor = Color3.Black();
    m.alpha = opacity;
    m.transparencyMode = StandardMaterial.MATERIAL_ALPHATESTANDBLEND;
    m.alphaCutOff = 0.02;
    m.disableDepthWrite = true;
    m.backFaceCulling = false;
    m.fogEnabled = fog;
    m.freeze();
    return m;
  }

  // ───────────────────────── cenário da fase ─────────────────────────

  /** Nova camada com paralaxe p (coordenadas dentro dela: "tela com câmera em 0", como no 2D). */
  private layer(p: number, drift = 0): TransformNode {
    const node = new TransformNode('layer' + p, this.scene);
    node.position.z = depthOf(p);
    node.scaling.setAll(1 / p);
    this.layers.push({ node, parallax: p, drift });
    return node;
  }

  /** Junta as placas de uma camada (uma malha por prancha) e põe na camada. */
  private flush(node: TransformNode, batches: Map<HTMLImageElement, QuadBatch>, order: number, tint: Color3, opacity = 1, fog = true): void {
    let i = 0;
    for (const [img, b] of batches) {
      if (b.empty) continue;
      const m = b.build(node.name + ':' + i++, this.scene);
      m.material = this.flatMaterial(m.name + ':mat', this.bank.atlas(img), tint, opacity, fog);
      m.parent = node;
      m.alphaIndex = order;
      m.isPickable = false;
      m.renderingGroupId = G_WORLD;
    }
  }

  private sprite(batches: Map<HTMLImageElement, QuadBatch>, name: string, x: number, y: number, w: number, h: number, flip = false): void {
    const src = spriteSource(name);
    if (!src) return;
    let b = batches.get(src.img);
    if (!b) { b = new QuadBatch(); batches.set(src.img, b); }
    b.addSprite(src, x, y, w, h, flip);
  }

  /** Apaga o cenário da fase anterior (malhas e materiais; as texturas ficam no cache para as próximas fases). */
  private clearStage(): void {
    const drop = (n: TransformNode) => {
      for (const m of n.getChildMeshes(false)) m.material?.dispose(false, false);
      n.dispose(false, false);
    };
    for (const l of this.layers) drop(l.node);
    this.layers = [];
    if (this.terrain) drop(this.terrain.root);
    this.terrain = null;
    this.world?.dispose();
    this.world = null;
  }

  /** Luzes que cada material do mundo soma: ambiente + sol + poderes + luzes do ambiente. */
  get maxLights(): number { return 2 + this.quality.pointLights + this.envLights; }

  /**
   * Fundo procedural (Procedural World Manager): céu, relevo distante, construções, rio, cachoeiras, névoa,
   * vegetação por setores, luzes do ambiente, clima e partículas — tudo da semente da fase e do perfil da região.
   */
  private buildProcedural(st: BackdropState): void {
    this.clearStage();
    // terreno jogável: o mesmo da colisão; nas pontas o chão continua um pouco (só visual) para não ver o vazio
    const g = st.terrain.ground;
    const ground = g.length ? [{ ...g[0], x0: -700, x1: g[0].x1 }, ...g.slice(1, -1), ...(g.length > 1 ? [{ ...g[g.length - 1], x1: st.stageWidth + 700 }] : [])] : g;
    if (g.length === 1) ground[0] = { ...g[0], x0: -700, x1: st.stageWidth + 700 };
    this.terrain = buildTerrain25D(this.scene, this.bank, { ...st.terrain, ground }, st.theme, { maxLights: this.maxLights });
    for (const m of this.terrain.root.getChildMeshes()) {
      m.renderingGroupId = G_WORLD;
      if (this.shadows) m.receiveShadows = true;
    }
    const plan = WORLD.plan({ stageId: st.stageId, seed: st.seed ?? 1, env: st.env ?? st.theme, mood: st.mood ?? 'day', width: st.stageWidth, terrain: st.terrain });
    const P = plan.profile, mood = plan.mood;
    this.moodTint = Color3.White();
    this.setSky(plan.sky[0], plan.sky[1], plan.sky[2]);
    // neblina de profundidade na cor do horizonte (ou na do perfil): o longe some aos poucos, o plano do jogo fica nítido
    this.scene.fogMode = Scene.FOGMODE_LINEAR;
    const fogBase = Color3.FromHexString(plan.sky[2]);
    this.scene.fogColor = P.fog.color ? Color3.Lerp(fogBase, Color3.FromHexString(P.fog.color), P.roof ? 1 : 0.45) : fogBase;
    this.scene.fogStart = DIST * P.fog.start;
    this.scene.fogEnd = DIST * P.fog.end;
    // sol pela hora do dia, tingido pela região; vem do lado do astro no céu
    const sunCol = Color3.FromHexString(P.sun);
    this.sun.diffuse = mood === 'night' ? Color3.Lerp(sunCol, Color3.FromHexString('#8a9cff'), 0.7) : mood === 'dusk' ? Color3.Lerp(sunCol, Color3.FromHexString('#ffb070'), 0.65) : sunCol;
    this.sun.intensity = mood === 'night' ? 0.3 : mood === 'dusk' ? 0.5 : 0.45;
    const u = plan.celestial.u;
    this.sun.direction = new Vector3(-(u - 0.5) * 1.3, -0.72, -0.5).normalize();
    // luz ambiente com a cor do céu em cima e do chão embaixo (sem escurecer os personagens)
    this.baseAmbient = P.roof ? 0.88 : 0.8;
    this.ambient.intensity = this.baseAmbient;
    this.ambient.diffuse = Color3.Lerp(Color3.White(), Color3.FromHexString(plan.sky[1]), 0.22);
    this.ambient.groundColor = Color3.Lerp(Color3.White(), Color3.FromHexString(P.floor.near), 0.3);
    // o que está longe recebe essa mesma luz assada nas cores (sem custo de luz por pixel)
    const d = this.sun.direction, a = this.ambient, sI = this.sun.intensity, aI = a.intensity;
    const bake = {
      toLight: [-d.x, -d.y, -d.z] as [number, number, number],
      sun: [this.sun.diffuse.r * sI, this.sun.diffuse.g * sI, this.sun.diffuse.b * sI] as [number, number, number],
      sky: [a.diffuse.r * aI, a.diffuse.g * aI, a.diffuse.b * aI] as [number, number, number],
      ground: [a.groundColor.r * aI, a.groundColor.g * aI, a.groundColor.b * aI] as [number, number, number],
    };
    this.world = new WorldScene(this.scene, this.bank, st, {
      dist: DIST, groups: { world: G_WORLD, front: G_FX }, tier: this.profile.tier, maxLights: this.maxLights, envLights: this.envLights,
      particles: this.profile.tier === 'low' ? 140 : this.profile.tier === 'medium' ? 240 : 380, bake,
    });
  }

  private build(st: BackdropState): void {
    this.clearStage();
    const sp = st.spec();
    const mood = sp.theme === 'cave' || sp.theme === 'village' ? 'day' : sp.mood;
    this.moodTint = Color3.FromHexString(mood === 'night' ? '#9aa6d8' : mood === 'dusk' ? '#ffd2b0' : '#ffffff');
    const tint = this.moodTint;
    this.setSky(shade(sp.sky[0], -0.12), sp.sky[0], sp.sky[1]);
    // neblina de profundidade: o que está longe some aos poucos na cor do horizonte (o plano do jogo fica nítido)
    const fogCol = Color3.FromHexString(sp.sky[1]).multiply(Color3.FromHexString(mood === 'night' ? '#b8c0e8' : mood === 'dusk' ? '#ffe0c8' : '#ffffff'));
    this.scene.fogMode = Scene.FOGMODE_LINEAR;
    if (sp.theme === 'cave') {
      this.scene.fogColor = Color3.FromHexString('#0b0a14');
      this.scene.fogStart = DIST * 1.6; this.scene.fogEnd = DIST * 9;
    } else {
      this.scene.fogColor = fogCol;
      this.scene.fogStart = DIST * 1.8; this.scene.fogEnd = DIST * 16;
    }
    // sol pela hora do dia: dia branco, entardecer alaranjado, noite azul e fraco
    this.sun.diffuse = Color3.FromHexString(mood === 'night' ? '#8a9cff' : mood === 'dusk' ? '#ffb070' : '#fff4e0');
    this.sun.intensity = mood === 'night' ? 0.3 : mood === 'dusk' ? 0.5 : 0.45;
    // luz em espaço gama (Babylon): valores um pouco maiores que os do Three (que ilumina em espaço linear)
    this.ambient.intensity = sp.theme === 'cave' ? 0.88 : 0.8;
    // lua / pôr do sol (quase parado)
    if (sp.moon) {
      const L = this.layer(0.02), b = new Map<HTMLImageElement, QuadBatch>();
      const s = spriteSource(sp.moon);
      if (s) {
        const h = sp.moon === 'sunset' ? 54 : 46, w = (s.w / s.h) * h;
        this.sprite(b, sp.moon, VIEW_W * 0.78 - w / 2, sp.panoTop + 235 * 0.42 - h, w, h);
      }
      this.flush(L, b, 0, Color3.White(), 1, false);
    }
    // panorama repetido, cópias alternadas espelhadas (paralaxe 0,2)
    const pano = spriteSource(sp.pano);
    if (pano) {
      const p = 0.2, L = this.layer(p), b = new Map<HTMLImageElement, QuadBatch>();
      const W = pano.w * sp.panoScale, H = pano.h * sp.panoScale;
      for (let k = -2; k * W < st.stageWidth * p + VIEW_W * 2; k++) this.sprite(b, sp.pano, k * W, sp.panoTop, W + 1, H, k % 2 !== 0);
      this.flush(L, b, 2, tint);
      // terra escura abaixo do panorama (aparece pelas frestas do terreno, como o preto do 2D)
      const span = st.stageWidth * p + VIEW_W * 4;
      const earth = CreatePlane('earth', { width: span, height: 3000 }, this.scene);
      const em = new StandardMaterial('earthMat', this.scene);
      em.disableLighting = true;
      em.diffuseColor = Color3.Black();
      em.emissiveColor = Color3.FromHexString('#0b0a10');
      em.backFaceCulling = false;
      earth.material = em;
      earth.position.set(span / 2 - VIEW_W, -(sp.panoTop + H - 2 + 1500), -0.5);
      earth.parent = L;
      earth.isPickable = false;
    }
    // nuvens andando com o vento (paralaxe 0,08); desenhadas antes do panorama (estão mais longe)
    const cl = spriteSource('layer_clouds');
    if (sp.clouds && cl) {
      const p = 0.08, L = this.layer(p, -8), b = new Map<HTMLImageElement, QuadBatch>();
      const w = (cl.w / cl.k) * 1.6, h = (cl.h / cl.k) * 1.6;
      for (let k = -2; k * w < st.stageWidth * p + VIEW_W * 3 + st.time * 8 + 2000; k++) this.sprite(b, 'layer_clouds', k * w, sp.panoTop + 4, w + 1, h);
      this.flush(L, b, 1, Color3.White(), 0.9);
    }
    // fileira intermediária
    if (sp.row.length) {
      const L = this.layer(sp.rowParallax), b = new Map<HTMLImageElement, QuadBatch>();
      for (const [name, x, y, h, dir] of sp.row) {
        const s = spriteSource(name);
        if (!s) continue;
        const w = (s.w / s.h) * h;
        this.sprite(b, name, x - w / 2, y - h, w, h, dir < 0);
      }
      this.flush(L, b, 3, tint);
    }
    // névoa (paralaxe 0,7), duas faixas em velocidades diferentes
    if (sp.fog && spriteSource('layer_fog')) {
      for (const [speed, alpha, dy, name] of [[10, 0.35, -30, 'layer_fog'], [22, 0.25, -6, 'layer_fog2']] as const) {
        const s = spriteSource(name);
        if (!s) continue;
        const p = 0.7, L = this.layer(p, -speed), b = new Map<HTMLImageElement, QuadBatch>();
        const w = (s.w / s.k) * 1.8, h = (s.h / s.k) * 1.8;
        for (let k = -3; k * w < st.stageWidth * p + VIEW_W * 3 + 4000; k++) this.sprite(b, name, k * w, 276 + dy - h * 0.5, w + 1, h);
        this.flush(L, b, 4, tint, alpha);
      }
    }
    this.terrain = buildTerrain25D(this.scene, this.bank, st.terrain, st.theme, { maxLights: 1 + this.quality.pointLights + 1 });
    for (const m of this.terrain.root.getChildMeshes()) {
      m.renderingGroupId = G_WORLD;
      if (this.shadows) m.receiveShadows = true;
    }
  }

  /** Céu em degradê (cima, meio, horizonte). */
  setSky(top: string, mid: string, bottom: string): void {
    this.skyTex?.dispose();
    const t = new DynamicTexture('skyTex', { width: 4, height: 256 }, this.scene, false, Constants.TEXTURE_BILINEAR_SAMPLINGMODE);
    const g = t.getContext() as unknown as CanvasRenderingContext2D;
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, top);
    grad.addColorStop(0.55, mid);
    grad.addColorStop(1, bottom);
    g.fillStyle = grad;
    g.fillRect(0, 0, 4, 256);
    t.update(true);
    this.skyTex = t;
    this.sky.texture = t;
    this.scene.clearColor = Color4.FromHexString(bottom.length === 7 ? bottom + 'ff' : '#000000ff');
  }

  // ───────────────────────── camada dos personagens ─────────────────────────

  beginActors(vw: number, vh: number): CanvasRenderingContext2D {
    // no toque, um pixel da camada = um pixel da cena: sem segunda ampliação, o personagem não borra
    const r = this.profile.touch
      ? Math.max(1, Math.min(this.profile.tier === 'low' ? 2 : 2.5, this.engine.getRenderHeight(true) / vh))
      : Math.min(2.5, (Math.min(window.devicePixelRatio || 1, 2) * window.innerHeight) / vh) * (this.profile.tier === 'low' ? 0.8 : 1);
    const W = Math.ceil(vw * r), H = Math.ceil(vh * r);
    const size = this.actorTex?.getSize();
    if (!this.actorTex || !size || size.width !== W || size.height !== H) {
      this.actorTex?.dispose();
      this.actorTex = new DynamicTexture('actorTex', { width: W, height: H }, this.scene, false, Constants.TEXTURE_BILINEAR_SAMPLINGMODE);
      this.actorTex.hasAlpha = true;
      this.actorTex.wrapU = this.actorTex.wrapV = Texture.CLAMP_ADDRESSMODE;
      this.actorMat.diffuseTexture = this.actorTex;
    }
    this.actorView = { w: vw, h: vh, r };
    const g = (this.actorTex.getContext() as unknown as CanvasRenderingContext2D | null) ?? this.fallback();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);
    g.setTransform(r, 0, 0, r, 0, 0);
    return g;
  }

  private fallback(): CanvasRenderingContext2D {
    this.fallbackCtx ??= document.createElement('canvas').getContext('2d')!;
    return this.fallbackCtx;
  }

  // ───────────────────────── quadro ─────────────────────────

  ready(): boolean {
    return !this.disposed && !!spriteSource('layer_clouds') && sceneHdSettled();
  }

  render(st: BackdropState): void {
    if (!this.ready()) return;
    this.fitCanvas();
    // nova fase (ou mesma fase com outra semente/tamanho, como os andares da Torre): remonta o cenário
    const key = `${st.stageId}:${st.seed ?? 0}:${st.stageWidth}:${st.env ?? st.theme}`;
    if (key !== this.stageId) {
      this.stageId = key;
      if (this.background === 'procedural') this.buildProcedural(st); else this.build(st);
    }
    const now = performance.now();
    const dt = this.lastNow ? Math.min(0.1, (now - this.lastNow) / 1000) : 1 / 60;
    this.lastNow = now;
    const vw = VIEW_W, vh = VIEW_H;
    // câmera: o plano z = 0 coincide com a área visível do mundo (com zoom no celular)
    this.camera.fov = 2 * Math.atan((vh / 2) / DIST);
    const cx = st.camX + vw / 2 + st.shakeX, cy = st.camY + vh / 2 + st.shakeY;
    this.camera.position.set(cx, -cy, DIST);
    this.camTarget.set(cx, -cy, 0);
    this.camera.setTarget(this.camTarget);
    const camRestY = CAM_REST + vh / 2;
    for (const l of this.layers) {
      const p = l.parallax;
      l.node.position.x = (vw / 2) * (1 - 1 / p) + (l.drift * st.time) / p;
      l.node.position.y = vh / (2 * p) - camRestY;
    }
    // brilho dos poderes no fundo: atrás da fileira intermediária, na direção do efeito
    const zl = depthOf(0.35), k = (DIST - zl) / DIST;
    for (let i = 0; i < MAX_LIGHTS; i++) {
      const g = this.glows[i], src = st.lights[i];
      g.isVisible = !!src;
      if (!src) continue;
      g.position.set(cx + (src.x - cx) * k, -(cy + (src.y - 50 - cy) * k), zl);
      const size = (130 + src.power * 22) * k;
      g.scaling.set(size * 1.6, size, 1);
      const m = g.material as StandardMaterial;
      this.setColor(m.emissiveColor, src.color);
      m.alpha = Math.min(0.85, 0.18 + src.power * 0.16);
    }
    // luzes dos poderes no primeiro plano (iluminam terreno e personagens)
    for (let i = 0; i < MAX_LIGHTS; i++) {
      const L = this.points[i], src = i < this.quality.pointLights ? st.lights[i] : undefined;
      L.setEnabled(!!src);
      if (!src) continue;
      L.position.set(src.x, -(src.y - 24), 46);
      this.setColor(L.diffuse, src.color);
      L.intensity = src.power * 0.35;
    }
    this.updateEffects(st);
    // camada dos personagens: placa do tamanho da área visível, sem tremer (a câmera é que treme)
    const av = this.actorView;
    if (av.w && this.actorTex) {
      this.actorTex.update(true, false, true);
      this.actorMesh.isVisible = true;
      this.actorMesh.scaling.set(av.w, av.h, 1);
      this.actorMesh.position.set(st.camX + av.w / 2, -(st.camY + av.h / 2), 0);
    }
    // sol acompanha a câmera (de cima, da esquerda e da frente)
    this.sun.position.set(cx - 300, -cy + 700, 450);
    // mundo procedural: setores, vento, luzes do ambiente, céu, partículas; relâmpago clareia a cena
    if (this.world) {
      this.world.update(dt, st, cx, cy, vw, vh);
      const f = this.world.lightning;
      this.ambient.intensity = this.baseAmbient + f * 0.5;
      this.sky.color.set(1 + f * 0.8, 1 + f * 0.8, 1 + f, 1);
    }
    for (const w of this.terrain?.water ?? []) {
      const t = w.diffuseTexture as Texture | null;
      if (t) t.uOffset = (st.time * 0.05) % 1;
    }
    this.frame();
  }

  private updateEffects(st: BackdropState): void {
    const n = Math.min(this.quality.particles, MAX_PARTICLES, st.particles.length);
    const M = this.sparkMat, C = this.sparkCol;
    for (let i = 0; i < n; i++) {
      const pt = st.particles[i];
      const k = pt.life / pt.maxLife;
      const s = pt.size * (0.7 + 0.8 * k) * 1.6;
      const o = i * 16;
      M[o] = s; M[o + 1] = 0; M[o + 2] = 0; M[o + 3] = 0;
      M[o + 4] = 0; M[o + 5] = s; M[o + 6] = 0; M[o + 7] = 0;
      M[o + 8] = 0; M[o + 9] = 0; M[o + 10] = 1; M[o + 11] = 0;
      M[o + 12] = pt.x; M[o + 13] = -(pt.y - pt.z); M[o + 14] = pt.d ?? 0; M[o + 15] = 1;
      const c = this.rgb(pt.color), f = Math.min(1, k * 1.5) * 1.2;
      C[i * 4] = c[0] * f; C[i * 4 + 1] = c[1] * f; C[i * 4 + 2] = c[2] * f; C[i * 4 + 3] = 1;
    }
    this.sparks.thinInstanceCount = n;
    if (n) {
      this.sparks.thinInstanceBufferUpdated('matrix');
      this.sparks.thinInstanceBufferUpdated('color');
    }
    this.rings.forEach((m, i) => {
      const f = st.effects[i];
      m.isVisible = !!f;
      if (!f) return;
      const a = f.life / f.maxLife, r = f.radius * (1.25 - a * 0.45);
      m.position.set(f.x, -f.y + 1, 0);
      m.scaling.set(r, r * 0.8, 1);
      const mat = m.material as StandardMaterial;
      this.setColor(mat.emissiveColor, f.color);
      mat.alpha = a;
    });
    this.halos.forEach((h, i) => {
      const f = st.halos[i];
      h.isVisible = !!f && f.a > 0.02;
      if (!f) return;
      h.position.set(f.x, -f.y, 12);
      h.scaling.set(f.r * 2.2, f.r * 2.2, 1);
      const mat = h.material as StandardMaterial;
      this.setColor(mat.emissiveColor, f.color);
      mat.alpha = Math.min(0.75, f.a);
    });
  }

  /**
   * Desenha a cena; mede o fps (resolução adaptável e brilho automático).
   * inLoop: chamado de dentro de engine.runRenderLoop (o próprio Babylon já abre e fecha o quadro).
   */
  frame(inLoop = false): void {
    const fps = this.adaptive.tick(undefined, !!this.pipeline && this.forceBloom === null && this.bloomOn);
    if (fps !== null && this.forceBloom === null && this.bloomOn && fps < 40) this.bloomOn = false;
    if (this.pipeline) {
      const on = this.forceBloom ?? this.bloomOn;
      if (this.pipeline.bloomEnabled !== on) this.pipeline.bloomEnabled = on;
    }
    if (inLoop) { this.scene.render(); return; }
    this.engine.beginFrame();
    try { this.scene.render(); } finally { this.engine.endFrame(); }
  }

  setBloom(on: boolean | null): void {
    this.forceBloom = on;
    this.bloomOn = on ?? true;
    // sem pós-processamento (nível leve) e o jogador pediu "Alto": liga agora
    if (on && !this.pipeline) this.setupPipeline();
  }

  /** Sombras para malhas extras (modelos, cenário de teste). */
  castShadow(m: AbstractMesh): void { this.shadows?.addShadowCaster(m, false); }

  dispose(): void {
    this.disposed = true;
    this.clearStage();
    this.models.dispose();
    this.bank.dispose();
    this.scene.dispose();
    this.engine.dispose();
  }

  // ───────────────────────── cores ─────────────────────────

  /** Cor CSS qualquer ('#rgb', '#rrggbb', 'rgb()', nome) → RGB 0..1, com cache. */
  rgb(css: string): [number, number, number] {
    let c = this.colorCache.get(css);
    if (!c) {
      if (/^#[0-9a-f]{6}$/i.test(css)) {
        const v = parseInt(css.slice(1), 16);
        c = [(v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255];
      } else {
        this.colorCtx ??= document.createElement('canvas').getContext('2d')!;
        this.colorCtx.fillStyle = '#000';
        this.colorCtx.fillStyle = css;
        const n = String(this.colorCtx.fillStyle);
        const m = n.match(/[\d.]+/g);
        c = n.startsWith('#') ? this.rgb(n) : m ? [+m[0] / 255, +m[1] / 255, +m[2] / 255] : [1, 1, 1];
      }
      if (this.colorCache.size > 512) this.colorCache.clear();
      this.colorCache.set(css, c);
    }
    return c;
  }

  private setColor(out: Color3, css: string): void {
    const c = this.rgb(css);
    out.set(c[0], c[1], c[2]);
  }
}

function shade(hex: string, amount: number): string {
  const c = Color3.FromHexString(hex.length === 4 ? '#' + [...hex.slice(1)].map((h) => h + h).join('') : hex);
  const hsv = c.toHSV();
  // amount é um deslocamento de luminosidade (como offsetHSL do Three): aproxima no valor do HSV
  const out = Color3.FromHSV(hsv.r, hsv.g, Math.max(0, Math.min(1, hsv.b + amount)));
  return out.toHexString();
}
