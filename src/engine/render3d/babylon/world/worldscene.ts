// Cena do mundo procedural no Babylon.js: desenha o plano do Procedural World Manager (A + B + C).
//
// - Fundo (A): céu (sky.ts), camadas distantes em relevo 3D facetado (montanhas, picos, dunas, colinas, muralhas,
//   parede da caverna, mar de nuvens), faixas de floresta distante, construções de fundo, rio, cachoeiras, névoa.
// - Intermediário (B): vegetação, pedras, ruínas e decoração por SETORES: carregados quando a câmera se aproxima
//   (no máximo 2 por quadro), descartados quando ela se afasta; desenhados por instâncias (uma chamada por peça),
//   com dois níveis de detalhe e variações; sombras de contato; luzes do ambiente que piscam.
// - Chão (C): o terreno jogável continua em terrain25d.ts (mesma colisão do jogo); aqui entram o chão ao longe que
//   encosta nos blocos, paredes de fundo dos lagos, detalhes no topo, enfeites embaixo das plataformas, sombras das
//   plataformas e superfícies especiais (gelo, lava, areia, neve, lama, nuvem).
// Tudo animado por delta de tempo: vento, água, cachoeiras, névoa, partículas, cristais, chamas, moinho, raios.
import { Constants } from '@babylonjs/core/Engines/constants';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';
import { PX_TILES } from '../../../../game/art/ground';
import { WORLD, GROUND_DEPTH, PLAT_DEPTH, PLAT_THICK, type FarLayerPlan, type LightEmitter, type PropInst, type WorldPlan } from '../../../../game/procgen/manager';
import { GLOWING, KIT_SIZE, type KitType } from '../../../../game/procgen/profiles';
import { hash, noise1D, range, rng } from '../../../../game/procgen/rng';
import { segY } from '../../../../game/terrain';
import type { SceneryTheme, TerrainSeg } from '../../../../types';
import type { BackdropState } from '../../state';
import { QuadBatch, type TextureBank } from '../assets';
import { AmbientFx, soft } from './fx';
import { Geo, hex, Merger, mix, mul, tf, type Bake, type RGB } from './geo';
import { buildKit, PALETTES, type KitParts } from './kit';
import { SkyRig } from './sky';
import { WindPlugin } from './wind';

export interface WorldSceneOptions {
  dist: number;
  /** grupos de desenho: mundo e efeitos na frente dos personagens */
  groups: { world: number; front: number };
  tier: 'low' | 'medium' | 'high';
  maxLights: number;
  envLights: number;
  particles: number;
  /** luz da cena (para assar nas cores do que está longe) */
  bake: Bake;
}

const LIGHT_CLASS = (t: KitType): 'flame' | 'crystal' | 'lava' | 'magic' =>
  t === 'brazier' || t === 'lantern' || t === 'house' || t === 'castle' || t === 'tower' || t === 'windmill' || t === 'banner' ? 'flame'
    : t === 'lava_rock' || t === 'volcano_cone' ? 'lava' : t === 'mausoleum' || t === 'obelisk' || t === 'glow_shroom' || t === 'tree_mushroom' || t === 'giant_tree' || t === 'temple' || t === 'pyramid' ? 'magic' : 'crystal';

export class WorldScene {
  readonly plan: WorldPlan;
  readonly root: TransformNode;
  private litMat: StandardMaterial;
  /** sem luz por pixel: cor do vértice já iluminada (longe) */
  private bakedMat: StandardMaterial;
  private glowMats: Record<'flame' | 'crystal' | 'lava' | 'magic', StandardMaterial>;
  private wind: WindPlugin[] = [];
  /** geometria de cada peça (tipo:variação:detalhe:luz assada), feita uma vez e reaproveitada */
  private geoCache = new Map<string, KitParts>();
  private statics: PropInst[] = [];
  private staticMeshes: Mesh[] = [];
  /** setores carregados → malhas juntadas (perto iluminada, meio e longe com luz assada, brilhos) */
  private active = new Map<number, Mesh[]>();
  private sectorShadows = new Map<number, { x: number; y: number; z: number; sx: number; sz: number }[]>();
  private merge = { lit: new Merger(), mid: new Merger(), far: new Merger(), flame: new Merger(), crystal: new Merger(), lava: new Merger(), magic: new Merger() };
  private instances = 0;
  private dirty = true;
  private shadowMesh: Mesh;
  private shadowMat = new Float32Array(0);
  private shadowCap = 0;
  private haloMesh: Mesh;
  private haloMat: Float32Array;
  private haloCol: Float32Array;
  private envLights: PointLight[] = [];
  private emitters: (LightEmitter & { ph: number })[] = [];
  private sky: SkyRig;
  private fx: AmbientFx;
  private water: { mat: StandardMaterial; speed: number; axis: 'u' | 'v'; pulse?: number }[] = [];
  private fogBanks: { mesh: Mesh; x: number; speed: number; w: number; z: number }[] = [];
  private rotors: { mesh: Mesh; mat: Float32Array; list: PropInst[]; hub: [number, number, number] }[] = [];
  private surface: { mat: StandardMaterial; kind: string } | null = null;
  private flash = 0;
  private flashT = 0;
  private time = 0;
  private stormy: boolean;
  private variants: number;
  private disposed = false;
  readonly palette = PALETTES.forest;

  constructor(private scene: Scene, private bank: TextureBank, st: BackdropState, private o: WorldSceneOptions) {
    const env: SceneryTheme = st.env ?? st.theme;
    const density = o.tier === 'low' ? 0.6 : o.tier === 'medium' ? 0.85 : 1;
    this.plan = WORLD.plan({ stageId: st.stageId, seed: st.seed ?? 1, env, mood: st.mood ?? 'day', width: st.stageWidth, terrain: st.terrain, density });
    this.palette = PALETTES[env] ?? PALETTES.forest;
    this.variants = o.tier === 'low' ? 1 : o.tier === 'medium' ? 2 : 3;
    this.root = new TransformNode('world3d', scene);
    const P = this.plan.profile;
    this.stormy = (env === 'castle' || env === 'undead' || env === 'volcano') && this.plan.mood !== 'day';
    this.flashT = 4 + (this.plan.seed % 7);

    // ── materiais: iluminado (vento) e brilhos (chama, cristal, lava, magia) ──
    const lit = (this.litMat = new StandardMaterial('worldLit', scene));
    lit.diffuseColor = Color3.White();
    lit.specularColor = Color3.Black();
    lit.backFaceCulling = false;
    lit.twoSidedLighting = true;
    lit.maxSimultaneousLights = o.maxLights;
    this.wind.push(new WindPlugin(lit));
    lit.freeze = lit.freeze; // (não congelar: o vento muda a cada quadro)
    const baked = (this.bakedMat = new StandardMaterial('worldBaked', scene));
    baked.disableLighting = true;
    baked.diffuseColor = Color3.Black();
    baked.emissiveColor = Color3.White();
    baked.backFaceCulling = false;
    this.wind.push(new WindPlugin(baked));
    const glow = (name: string, speed: number, amp: number) => {
      const m = new StandardMaterial(name, scene);
      m.disableLighting = true;
      m.diffuseColor = Color3.Black();
      m.emissiveColor = Color3.White();
      m.backFaceCulling = false;
      m.fogEnabled = true;
      const w = new WindPlugin(m);
      w.speed = speed; w.amp = amp;
      this.wind.push(w);
      return m;
    };
    this.glowMats = { flame: glow('glowFlame', 5, 2.2), crystal: glow('glowCrystal', 1, 0.5), lava: glow('glowLava', 1, 0.5), magic: glow('glowMagic', 1, 1) };

    // ── luzes do ambiente (as mais perto da câmera acendem de verdade; as outras só brilham) ──
    for (let i = 0; i < o.envLights; i++) {
      const l = new PointLight('env' + i, Vector3.Zero(), scene);
      l.intensity = 0;
      l.specular = Color3.Black();
      l.range = 200;
      this.envLights.push(l);
    }

    // ── A: céu, camadas distantes, marcos, rio, cachoeiras, névoa ──
    this.sky = new SkyRig(scene, bank, this.plan, o.dist, o.groups.world);
    for (const f of this.plan.far) this.farLayer(f);
    if (!P.void) this.floor(st.terrain.ground);
    if (P.roof) this.ceiling();
    this.statics.push(...this.plan.landmarks);
    this.river();
    this.waterfalls();
    this.fog();

    // ── C: chão jogável (complementos) ──
    this.skirts(st.terrain);
    this.surfaceOverlay(st.terrain);

    // sombras de contato e halos das luzes (instâncias)
    this.shadowMesh = this.instQuad('contactShadows', soft(bank), Constants.ALPHA_COMBINE, 6);
    (this.shadowMesh.material as StandardMaterial).emissiveColor = Color3.Black();
    (this.shadowMesh.material as StandardMaterial).alpha = P.roof ? 0.6 : 0.42;
    this.shadowMesh.material!.zOffset = -2;
    this.haloMesh = this.instQuad('envHalos', bank.radial(), Constants.ALPHA_ADD, 65);
    this.haloMat = new Float32Array(160 * 16);
    this.haloCol = new Float32Array(160 * 4);
    this.haloMesh.thinInstanceSetBuffer('matrix', this.haloMat, 16, false);
    this.haloMesh.thinInstanceSetBuffer('color', this.haloCol, 4, false);
    this.haloMesh.thinInstanceCount = 0;
    for (const l of this.plan.landmarks) if (GLOWING.has(l.type) && P.lightColors[l.type]) {
      const [, h] = KIT_SIZE[l.type];
      this.emitters.push({ x: l.x, y: l.y - h * l.s * 0.55, z: l.z, color: P.lightColors[l.type]!, radius: 260 * l.s, flicker: 0.3, ph: l.phase });
    }
    for (const w of this.plan.waterfalls) {
      // pedras na borda de cima e embaixo das cachoeiras
      for (const [dx, y, s] of [[-w.w * 0.7, w.top + 6, 0.8], [w.w * 0.7, w.top + 6, 0.7], [-w.w, w.bottom, 0.9], [w.w * 1.1, w.bottom, 0.7]] as const)
        if (!P.void || y === w.top + 6) this.statics.push({ type: 'boulder', x: w.x + dx, y, z: w.z + 20, s, rot: dx, lod: 1, phase: 0 });
    }
    // ambiente: partículas
    this.fx = new AmbientFx(scene, bank, this.plan, this.palette, o.particles, { back: o.groups.world, front: o.groups.front });
    for (const w of this.plan.waterfalls) this.fx.emitters.push({ x: w.x, y: w.bottom - 8, z: w.z + 30, kind: 'sparkles', rate: 5, acc: 0 });
    this.buildStatics();
  }

  // ───────────────────────── instâncias ─────────────────────────

  private instQuad(name: string, tex: Texture, mode: number, order: number): Mesh {
    const q = CreatePlane(name, { size: 1 }, this.scene);
    const m = new StandardMaterial(name + 'Mat', this.scene);
    m.diffuseTexture = tex;
    m.useAlphaFromDiffuseTexture = true;
    m.disableLighting = true;
    m.diffuseColor = Color3.Black();
    m.emissiveColor = Color3.White();
    m.alphaMode = mode;
    m.disableDepthWrite = true;
    m.backFaceCulling = false;
    m.fogEnabled = mode !== Constants.ALPHA_ADD;
    q.material = m;
    q.parent = this.root;
    q.alphaIndex = order;
    q.renderingGroupId = this.o.groups.world;
    q.isPickable = false;
    q.alwaysSelectAsActiveMesh = true;
    return q;
  }

  private parts(type: KitType, v: number, lod: 0 | 1, bake: boolean): KitParts {
    const key = `${type}:${v}:${lod}${bake ? 'b' : ''}`;
    let p = this.geoCache.get(key);
    if (!p) { p = buildKit(type, this.plan.env, v, lod, bake ? this.o.bake : null); this.geoCache.set(key, p); }
    return p;
  }

  /** Variação estável de uma peça (pela posição): vizinhas raramente iguais. */
  private variant(p: PropInst): number {
    const big = p.type.startsWith('tree') || p.type === 'bush' || p.type === 'rock' || p.type === 'boulder' || p.type === 'tombstone';
    const n = big ? this.variants : Math.min(2, this.variants);
    return hash(Math.round(p.x), Math.round(p.z)) % n;
  }

  /**
   * Junta uma lista de peças em poucas malhas: perto (luz por pixel, alcançada pelas luzes do ambiente e dos poderes),
   * meio e longe (luz assada, mais simples) e brilhos por tipo de luz. Cada malha tem caixa própria: a câmera só
   * desenha as que estão na vista.
   */
  private mergeList(list: PropInst[], name: string, shadows?: { x: number; y: number; z: number; sx: number; sz: number }[]): Mesh[] {
    const M = this.merge;
    for (const m of Object.values(M)) m.reset();
    const farZ = this.o.tier === 'low' ? -380 : -520;
    for (const p of list) {
      const big = KIT_SIZE[p.type][1] >= 300;
      // nível de detalhe pela distância (celular fraco simplifica mais cedo)
      const lod: 0 | 1 = p.z < farZ && !big ? 1 : p.lod;
      const bake = p.z < -260 || lod === 1 || big;
      const parts = this.parts(p.type, this.variant(p), lod, bake);
      if (parts.rotor && parts.hub) this.addRotor(p, parts);
      const b = 0.9 + ((hash(Math.round(p.x * 7), 3) % 1000) / 1000) * 0.2;
      const tint: RGB = p.tint ? mul(mix([1, 1, 1], hex(p.tint), 0.85), b) : [b, b, b];
      const target = !bake ? M.lit : p.z < -720 ? M.far : M.mid;
      if (parts.lit) target.add(parts.lit, p.x, -p.y, p.z, p.s, p.rot, tint);
      if (parts.glow) M[LIGHT_CLASS(p.type)].add(parts.glow, p.x, -p.y, p.z, p.s, p.rot, [1, 1, 1]);
      this.instances++;
      const [w, , d] = KIT_SIZE[p.type];
      if (shadows && !p.hang && p.type !== 'float_isle' && !this.plan.profile.void && w * p.s >= 26 && p.z < -GROUND_DEPTH)
        shadows.push({ x: p.x, y: p.y, z: p.z, sx: w * p.s * (p.type === 'fence' || p.type === 'ruin_wall' ? 1.05 : 1.25), sz: d * p.s * 1.15 });
    }
    const out: Mesh[] = [];
    const mk = (m: Merger, part: string, mat: StandardMaterial) => {
      const mesh = m.build(`${name}:${part}`, this.scene);
      if (!mesh) return;
      mesh.material = mat;
      mesh.parent = this.root;
      mesh.renderingGroupId = this.o.groups.world;
      mesh.freezeWorldMatrix();
      out.push(mesh);
    };
    mk(M.lit, 'lit', this.litMat);
    mk(M.mid, 'mid', this.bakedMat);
    mk(M.far, 'far', this.bakedMat);
    for (const k of ['flame', 'crystal', 'lava', 'magic'] as const) mk(M[k], k, this.glowMats[k]);
    return out;
  }

  /** Pás do moinho: malha própria que gira (instâncias, uma por moinho). */
  private addRotor(p: PropInst, parts: KitParts): void {
    let r = this.rotors.find((q) => q.list.length && q.list[0].type === p.type);
    if (!r) {
      const vd = new VertexData();
      vd.positions = parts.rotor!.positions; vd.normals = parts.rotor!.normals; vd.colors = parts.rotor!.colors; vd.indices = parts.rotor!.indices;
      const mesh = new Mesh('rotor:' + p.type, this.scene);
      vd.applyToMesh(mesh, false);
      mesh.material = this.bakedMat;
      mesh.parent = this.root;
      mesh.renderingGroupId = this.o.groups.world;
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.isPickable = false;
      const mat = new Float32Array(16 * 8);
      mesh.thinInstanceSetBuffer('matrix', mat, 16, false);
      r = { mesh, mat, list: [], hub: parts.hub! };
      this.rotors.push(r);
    }
    if (r.list.length < 8) r.list.push(p);
    r.mesh.thinInstanceCount = r.list.length;
  }

  /** Peças fixas (marcos, florestas distantes, estalactites do teto...), juntadas em blocos de 1024 px. */
  private buildStatics(): void {
    const chunks = new Map<number, PropInst[]>();
    for (const p of this.statics) {
      const k = Math.floor(p.x / 1024);
      let c = chunks.get(k);
      if (!c) { c = []; chunks.set(k, c); }
      c.push(p);
    }
    const shadows: { x: number; y: number; z: number; sx: number; sz: number }[] = [];
    for (const [k, list] of chunks) this.staticMeshes.push(...this.mergeList(list, 'static' + k, shadows));
    this.sectorShadows.set(-1e9, shadows);
  }

  /** Carrega um setor: gera (ou pega do cache) o plano dele e junta as peças. */
  private loadSector(i: number): void {
    const sp = this.plan.sector(i);
    const shadows: { x: number; y: number; z: number; sx: number; sz: number }[] = [];
    const meshes = this.mergeList([...sp.props, ...sp.ground, ...sp.under], 'sector' + i, shadows);
    this.active.set(i, meshes);
    this.sectorShadows.set(i, shadows);
  }

  private unloadSector(i: number): void {
    for (const m of this.active.get(i) ?? []) m.dispose(false, false);
    this.active.delete(i);
    this.sectorShadows.delete(i);
    // memória: o plano do setor sai do cache do gerenciador (volta igual se a câmera voltar: mesma semente)
    this.plan.release?.(i);
  }

  /** Setores mudaram: refaz luzes do ambiente e sombras de contato. */
  private rebuild(): void {
    this.dirty = false;
    const lights: (LightEmitter & { ph: number })[] = this.emitters.filter((e) => e.radius >= 200);
    for (const i of this.active.keys()) for (const l of this.plan.sector(i).lights) lights.push({ ...l, ph: (l.x * 0.013) % 6.28 });
    this.emitters = lights;
    const all = [...this.platformShadows];
    for (const list of this.sectorShadows.values()) all.push(...list);
    if (this.shadowCap < all.length) {
      this.shadowCap = Math.max(64, 1 << Math.ceil(Math.log2(all.length)));
      this.shadowMat = new Float32Array(this.shadowCap * 16);
      this.shadowMesh.thinInstanceSetBuffer('matrix', this.shadowMat, 16, false);
    }
    all.forEach((p, i) => {
      const { sx, sz } = p;
      const o = i * 16, M = this.shadowMat;
      // placa deitada no chão (gira -90° em x): largura em x, profundidade em z
      M[o] = sx; M[o + 1] = 0; M[o + 2] = 0; M[o + 3] = 0;
      M[o + 4] = 0; M[o + 5] = 0; M[o + 6] = -sz; M[o + 7] = 0;
      M[o + 8] = 0; M[o + 9] = 1; M[o + 10] = 0; M[o + 11] = 0;
      M[o + 12] = p.x; M[o + 13] = -p.y + 1.2; M[o + 14] = p.z; M[o + 15] = 1;
    });
    this.shadowMesh.thinInstanceCount = all.length;
    if (all.length) this.shadowMesh.thinInstanceBufferUpdated('matrix');
  }

  private platformShadows: { x: number; y: number; z: number; sx: number; sz: number }[] = [];

  // ───────────────────────── fundo ─────────────────────────

  /** Camada distante: relevo facetado, faixa de floresta, muralhas, parede de caverna ou mar de nuvens. */
  private farLayer(f: FarLayerPlan): void {
    const r = rng(f.seed);
    const B = 420;
    if (f.kind === 'forest_band') {
      // floresta distante: muitas árvores simplificadas em duas fileiras
      const type: KitType = this.plan.env === 'snow' ? 'tree_pine_snow' : this.plan.env === 'undead' || this.plan.env === 'swamp' ? (r() < 0.5 ? 'tree_dead' : 'tree_willow') : 'tree_pine';
      const alt: KitType = this.plan.env === 'snow' ? 'tree_pine' : this.plan.env === 'undead' ? 'tree_dead' : 'tree_oak';
      for (let x = f.x0; x < f.x1; x += range(r, 40, 72)) {
        for (const dz of [0, -110]) {
          if (r() < (dz ? 0.35 : 0.1)) continue;
          const z = f.z + dz + range(r, -30, 30);
          const s = (f.height / 190) * range(r, 0.8, 1.35);
          this.statics.push({ type: r() < 0.6 ? type : alt, x: x + range(r, -10, 10), y: this.plan.floorY(x, Math.max(z, -2990)) + 4, z, s, rot: r() * 6.28, lod: 1, phase: r() * 6.28, tint: f.color });
        }
      }
      return;
    }
    if (f.kind === 'cloud_sea') { this.cloudSea(f); return; }
    const g = new Geo(r);
    g.jitter = 0.05;
    const n = noise1D(f.seed), n2 = noise1D(f.seed + 77);
    const span = f.x1 - f.x0;
    const segs = Math.max(60, Math.min(260, Math.round(span / 70)));
    const base = hex(f.color), top = hex(f.top ?? f.color);
    const H = f.height, jag = f.jag ?? 1;
    const heightAt = (x: number): number => {
      const u = x / 1000;
      switch (f.kind) {
        case 'hills': return H * (0.35 + 0.65 * n(u * 0.9));
        case 'dunes': { const ph = (u * 2.6 + n(u * 0.5) * 3) % 1; return H * (0.35 + 0.5 * n(u * 0.7)) * (ph < 0.75 ? ph / 0.75 : (1 - ph) / 0.25) + H * 0.12; }
        case 'spires': return H * (0.22 + 0.25 * n(u * 0.8) + 0.75 * Math.pow(n2(u * 5.5), 3.2) * 1.8);
        case 'walls': return H * (0.7 + 0.3 * n(u * 2));
        case 'cave_wall': return H * (0.85 + 0.15 * n(u * 2));
        case 'volcanic': return H * (0.2 + 0.8 * Math.pow(n(u * 1.1), 1.8) * 1.2 + 0.2 * Math.pow(n2(u * 6), 3));
        default: return H * Math.min(1.05, 0.12 + Math.pow(n(u * 1.2), 1.4) * 1.1 * jag + 0.18 * Math.pow(n2(u * 4), 2.5));
      }
    };
    const depth = Math.max(200, H * 0.7);
    if (f.kind === 'walls') { this.walls(g, f, heightAt, base, top); }
    else {
      const rows = 4;
      const pts: number[][][] = [];
      for (let i = 0; i <= segs; i++) {
        const x = f.x0 + (span * i) / segs;
        const h = heightAt(x);
        const col: number[][] = [];
        for (let k = 0; k <= rows; k++) {
          const t = k / rows;
          // perfil de encosta: da base da frente (t=0) até a crista (t=1), com relevo nas facetas
          const yy = B - h * Math.pow(t, 0.8) * (1 + (k > 0 && k < rows ? (r() - 0.5) * 0.12 : 0));
          const zz = f.z + depth / 2 - depth * t * 0.6 + (k === rows ? (n2(x / 300) - 0.5) * depth * 0.4 : 0);
          col.push([x + (k > 0 ? (r() - 0.5) * (span / segs) * 0.5 : 0), -yy, zz, h * t]);
        }
        pts.push(col);
      }
      for (let i = 0; i < segs; i++) for (let k = 0; k < rows; k++) {
        const a = pts[i][k], b = pts[i + 1][k], c = pts[i + 1][k + 1], d = pts[i][k + 1];
        const hk = Math.max(c[3], d[3]) / H;
        const snow = !!f.top && (f.kind === 'mountains' ? hk > 0.62 : hk > 0.5) && k >= rows - 2;
        const colr = snow ? top : mix(mul(base, 0.62), mix(base, [1, 1, 1], 0.12), k / rows);
        g.quadF(a, b, c, d, colr);
      }
      if (f.kind === 'cave_wall') this.caveRoofBand(g, f);
    }
    const m = g.build('far:' + f.kind, this.scene, { ao: false, bake: this.o.bake });
    m.material = this.bakedMat;
    m.parent = this.root;
    m.renderingGroupId = this.o.groups.world;
    m.freezeWorldMatrix();
  }

  /** Muralhas distantes com ameias e torres (Cidadela, Ruínas). */
  private walls(g: Geo, f: FarLayerPlan, heightAt: (x: number) => number, base: RGB, top: RGB): void {
    const r = rng(f.seed + 5);
    const ruined = this.plan.env === 'ruins';
    let x = f.x0;
    const B = 420;
    while (x < f.x1) {
      const w = range(r, 160, 320), h = heightAt(x) * (ruined ? range(r, 0.4, 1) : 1);
      g.box(tf(x + w / 2, -B, f.z), w, h, 60, mul(base, 0.85), top);
      for (let k = 0; k < w / 26; k++) if (!ruined || r() < 0.6) g.box(tf(x + 13 + k * 26, -B + h, f.z + 20), 14, 16, 16, base);
      if (r() < 0.45) {
        const th = h * range(r, 1.3, 1.8), tr = range(r, 26, 44);
        g.frustum(tf(x + w, -B, f.z + 20), tr, tr * 0.9, th, 8, mul(base, 0.9));
        if (!ruined) g.frustum(tf(x + w, -B + th, f.z + 20), tr * 1.25, 0, tr * 2.2, 8, hex(PALETTES[this.plan.env]?.roof ?? '#3a2a4a'));
      }
      x += w;
    }
  }

  /** Teto da caverna: rocha irregular por cima, de perto do plano do jogo até a parede do fundo. */
  private ceiling(): void {
    const f = this.plan.floor;
    const r = rng(this.plan.seed ^ 0xce11);
    const n = noise1D(this.plan.seed + 3);
    const g = new Geo(r);
    const zs = [-GROUND_DEPTH, -200, -400, -700, -1100, -1600, -1950];
    const step = 120;
    const base = hex(this.palette.dark), hi = hex(this.palette.rock);
    for (let x = f.x0; x < f.x1; x += step) {
      for (let k = 0; k < zs.length - 1; k++) {
        const y = (xx: number, z: number) => -(40 - n(xx / 300 + z / 500) * 110 - (-z) * 0.05);
        const a = [x, y(x, zs[k]), zs[k]], b = [x + step, y(x + step, zs[k]), zs[k]], c = [x + step, y(x + step, zs[k + 1]), zs[k + 1]], d = [x, y(x, zs[k + 1]), zs[k + 1]];
        g.quadF(a, d, c, b, mix(base, hi, r() * 0.4));
      }
      // estalactites grandes penduradas no teto
      if (r() < 0.35) {
        const z = -range(r, 300, 1500);
        this.statics.push({ type: 'stalactite', x: x + range(r, 0, step), y: -(-(40 - n(x / 300 + z / 500) * 110 - (-z) * 0.05)) + 4, z, s: range(r, 2.5, 5), rot: r() * 6, lod: 1, phase: 0, hang: true });
      }
    }
    const m = g.build('caveCeiling', this.scene, { ao: false, bake: this.o.bake });
    m.material = this.bakedMat;
    m.parent = this.root;
    m.renderingGroupId = this.o.groups.world;
    m.freezeWorldMatrix();
  }

  private caveRoofBand(g: Geo, f: FarLayerPlan): void {
    // a parede do fundo sobe até o teto (fecha a caverna)
    const c = mul(hex(f.color), 0.7);
    g.quadF([f.x0, 380, f.z], [f.x1, 380, f.z], [f.x1, -(420 - f.height), f.z], [f.x0, -(420 - f.height), f.z], c);
  }

  /** Mar de nuvens (Ilhas Celestes): plano claro bem abaixo + bolhas de nuvem por cima. */
  private cloudSea(f: FarLayerPlan): void {
    const r = rng(f.seed);
    const g = new Geo(r);
    const y = -(340 + 520);
    const col = mix(hex(f.color), hex(this.plan.sky[2]), 0.4);
    g.quadF([f.x0 - 4000, y, 200], [f.x1 + 4000, y, 200], [f.x1 + 4000, y, -12000], [f.x0 - 4000, y, -12000], col);
    for (let i = 0; i < 220; i++) {
      const z = -range(r, 200, 7000), x = range(r, f.x0 - 3000, f.x1 + 3000), rad = range(r, 120, 320) * (1 + (-z) / 3000);
      g.blob(tf(x, y + rad * 0.15, z), rad, rad * 0.4, rad * 0.7, 6, mix(col, [1, 1, 1], 0.5), 0.15, col, true);
    }
    const m = g.build('cloudSea', this.scene, { ao: false });
    const mat = new StandardMaterial('cloudSeaMat', this.scene);
    mat.disableLighting = true;
    mat.diffuseColor = Color3.Black();
    mat.emissiveColor = Color3.FromHexString(this.plan.mood === 'night' ? '#6a78a8' : this.plan.mood === 'dusk' ? '#f0c8b8' : '#ffffff');
    mat.backFaceCulling = false;
    m.material = mat;
    m.parent = this.root;
    m.renderingGroupId = this.o.groups.world;
    m.freezeWorldMatrix();
  }

  /** Chão ao longe: encosta no fundo dos blocos e vira colinas; manchas de cor, margem do rio molhada. */
  private floor(ground: TerrainSeg[]): void {
    const f = this.plan.floor, P = this.plan.profile;
    const r = rng(this.plan.seed ^ 0xf100);
    const g = new Geo(r);
    g.jitter = 0.04;
    const zs = [-GROUND_DEPTH, -100, -120, -150, -190, -240, -310, -400, -520, -680, -880, -1150, -1500, -1950, -2500, -3000];
    const near = mix(hex(P.floor.near), this.topColor(), 0.55), farC = hex(P.floor.far), spots = hex(P.floor.spots ?? P.floor.near);
    const sn = noise1D(this.plan.seed + 11);
    const river = this.plan.river;
    for (let k = 0; k < zs.length - 1; k++) {
      const z0 = zs[k], z1 = zs[k + 1];
      const step = k < 6 ? 60 : k < 11 ? 100 : 160;
      const x0 = Math.floor(f.x0 / step) * step;
      for (let x = x0; x < f.x1; x += step) {
        const p = (xx: number, z: number) => [xx, -this.plan.floorY(xx, z), z];
        const a = p(x, z0), b = p(x + step, z0), c = p(x + step, z1), d = p(x, z1);
        const t = Math.min(1, -z0 / 2200);
        let col = mix(near, farC, t);
        const sp = sn(x / 260 + z0 / 330);
        if (sp > 0.62) col = mix(col, spots, Math.min(0.6, (sp - 0.62) * 3));
        if (k === 0) col = mul(col, 0.82); // junção com os blocos: um pouco mais escura (oclusão)
        if (river && z0 <= river.z0 + 60 && z1 >= river.z1 - 60) col = mul(col, 0.72);
        g.quadF(a, b, c, d, col);
      }
    }
    const m = g.build('farFloor', this.scene, { ao: false, bake: this.o.bake });
    m.material = this.bakedMat;
    m.parent = this.root;
    m.renderingGroupId = this.o.groups.world;
    m.receiveShadows = false;
    m.freezeWorldMatrix();
    void ground;
  }

  /** Cor média do topo dos blocos (para o chão ao longe emendar sem costura). */
  private topColor(): RGB {
    try {
      const tex = this.bank.tile(PX_TOP[this.plan.env] ?? 'b_grass', 'top');
      const ctx = (tex as unknown as { getContext?: () => CanvasRenderingContext2D }).getContext?.();
      if (ctx) {
        const d = ctx.getImageData(0, 0, 32, 32).data;
        let rr = 0, gg = 0, bb = 0;
        for (let i = 0; i < d.length; i += 4) { rr += d[i]; gg += d[i + 1]; bb += d[i + 2]; }
        const n = d.length / 4;
        return [rr / n / 255, gg / n / 255, bb / n / 255];
      }
    } catch { /* sem textura: usa a cor do perfil */ }
    return hex(this.plan.profile.floor.near);
  }

  private river(): void {
    const rv = this.plan.river, f = this.plan.floor;
    if (!rv) return;
    const qb = new QuadBatch();
    const reps = (f.x1 - f.x0) / 160;
    qb.add([[f.x0, -rv.y, rv.z1 - 20], [f.x1, -rv.y, rv.z1 - 20], [f.x0, -rv.y, rv.z0 + 20], [f.x1, -rv.y, rv.z0 + 20]], [[0, 3], [reps, 3], [0, 0], [reps, 0]]);
    const m = qb.build('river', this.scene);
    const mat = new StandardMaterial('riverMat', this.scene);
    mat.diffuseTexture = this.bank.water();
    mat.disableLighting = true;
    mat.diffuseColor = Color3.Black();
    const c = Color3.FromHexString(rv.color);
    mat.emissiveColor = rv.glow ? c.scale(1.25) : c.scale(this.plan.mood === 'night' ? 0.55 : this.plan.mood === 'dusk' ? 0.85 : 1);
    mat.alpha = rv.glow ? 0.95 : 0.8;
    mat.backFaceCulling = false;
    mat.disableDepthWrite = true;
    m.material = mat;
    m.parent = this.root;
    m.alphaIndex = 30;
    m.renderingGroupId = this.o.groups.world;
    m.isPickable = false;
    this.water.push({ mat, speed: 0.04, axis: 'u', pulse: rv.glow ? 1 : 0 });
  }

  private waterfalls(): void {
    const P = this.plan.profile;
    if (!this.plan.waterfalls.length) return;
    const lava = this.plan.env === 'volcano';
    const tex = this.bank.drawn('falls', 32, 128, (gx) => {
      gx.fillStyle = 'rgba(255,255,255,0.55)'; gx.fillRect(0, 0, 32, 128);
      for (let i = 0; i < 26; i++) { gx.fillStyle = `rgba(255,255,255,${0.5 + (i % 3) * 0.2})`; gx.fillRect((i * 11) % 32, (i * 37) % 128, 2 + (i % 3), 18 + (i % 5) * 8); }
    }, { wrap: true });
    for (const w of this.plan.waterfalls) {
      const h = w.bottom - w.top;
      const qb = new QuadBatch();
      qb.add([[w.x - w.w / 2, -w.top, w.z], [w.x + w.w / 2, -w.top, w.z], [w.x - w.w / 2, -w.bottom, w.z + 10], [w.x + w.w / 2, -w.bottom, w.z + 10]], [[0, h / 120], [1, h / 120], [0, 0], [1, 0]]);
      const m = qb.build('waterfall', this.scene);
      const mat = new StandardMaterial('fallsMat', this.scene);
      mat.diffuseTexture = tex;
      mat.useAlphaFromDiffuseTexture = true;
      mat.disableLighting = true;
      mat.diffuseColor = Color3.Black();
      mat.emissiveColor = Color3.FromHexString(lava ? '#ff8a2a' : this.plan.river?.color ?? '#9ad4ff').scale(lava ? 1.3 : 1).add(new Color3(0.25, 0.25, 0.25));
      mat.alphaMode = lava ? Constants.ALPHA_ADD : Constants.ALPHA_COMBINE;
      mat.disableDepthWrite = true;
      mat.backFaceCulling = false;
      m.material = mat;
      m.parent = this.root;
      m.alphaIndex = 35;
      m.renderingGroupId = this.o.groups.world;
      this.water.push({ mat, speed: -0.9, axis: 'v' });
      // espuma embaixo
      const foam = CreatePlane('foam', { width: w.w * 3.2, height: w.w * 1.4 }, this.scene);
      const fm = new StandardMaterial('foamMat', this.scene);
      fm.diffuseTexture = this.bank.radial();
      fm.useAlphaFromDiffuseTexture = true;
      fm.disableLighting = true;
      fm.diffuseColor = Color3.Black();
      fm.emissiveColor = lava ? Color3.FromHexString('#ffb040') : Color3.White();
      fm.alphaMode = Constants.ALPHA_ADD;
      fm.disableDepthWrite = true;
      foam.material = fm;
      foam.position.set(w.x, -w.bottom + w.w * 0.25, w.z + 14);
      foam.parent = this.root;
      foam.alphaIndex = 36;
      foam.renderingGroupId = this.o.groups.world;
      this.water.push({ mat: fm, speed: 0, axis: 'u', pulse: 2 });
    }
    void P;
  }

  private fog(): void {
    const tex = soft(this.bank);
    const col = Color3.FromHexString(this.plan.profile.fog.color ?? this.plan.sky[2]);
    this.plan.fogBanks.forEach((b, i) => {
      const m = CreatePlane('fogBank' + i, { width: b.w, height: b.h }, this.scene);
      const mat = new StandardMaterial('fogBankMat' + i, this.scene);
      mat.diffuseTexture = tex;
      mat.useAlphaFromDiffuseTexture = true;
      mat.disableLighting = true;
      mat.diffuseColor = Color3.Black();
      mat.emissiveColor = col;
      mat.alpha = b.a;
      mat.disableDepthWrite = true;
      mat.backFaceCulling = false;
      m.material = mat;
      m.position.set(b.x, -b.y, b.z);
      m.parent = this.root;
      m.alphaIndex = 45;
      m.renderingGroupId = this.o.groups.world;
      this.fogBanks.push({ mesh: m, x: b.x, speed: b.speed, w: b.w, z: b.z });
    });
  }

  // ───────────────────────── chão jogável (complementos) ─────────────────────────

  /** Paredes de fundo dos trechos mais baixos (lagos), aba de rocha das ilhas no céu e sombras das plataformas. */
  private skirts(t: BackdropState['terrain']): void {
    const r = rng(this.plan.seed ^ 0x5c1f);
    const g = new Geo(r);
    const B = 420, z = -GROUND_DEPTH;
    const rock = mix(hex(this.palette.rock), hex(this.palette.dark), 0.4);
    for (const s of t.ground) {
      const bottom = this.plan.profile.void ? 640 : B;
      if (s.y > B + 0.5 || this.plan.profile.void) g.quadF([s.x0, -s.y, z], [s.x1, -s.y, z], [s.x1, -Math.max(bottom, s.y), z], [s.x0, -Math.max(bottom, s.y), z], rock);
      if (s.y < B - 0.5 && !this.plan.profile.void) g.quadF([s.x0, -s.y, z], [s.x0, -B, z], [s.x1, -B, z], [s.x1, -s.y, z], mul(rock, 0.8));
    }
    if (this.plan.profile.void) {
      // ilhas no céu: rocha pendurada embaixo do chão jogável
      for (let x = -400; x < this.plan.width + 400; x += 90) this.statics.push({ type: 'stalactite', x: x + range(r, 0, 60), y: 578, z: -range(r, 10, 80), s: range(r, 2.2, 4), rot: r() * 6, lod: 1, phase: 0, hang: true });
    }
    if (g.count) {
      const m = g.build('skirts', this.scene, { ao: false, bake: this.o.bake });
      m.material = this.bakedMat;
      m.parent = this.root;
      m.renderingGroupId = this.o.groups.world;
      m.freezeWorldMatrix();
    }
    // sombra suave embaixo de cada plataforma (no topo do chão logo abaixo)
    for (const p of t.platforms) {
      const mx = (p.x0 + p.x1) / 2, top = segY(p, mx);
      const g0 = t.ground.find((s) => mx >= s.x0 && mx < s.x1)?.y ?? B;
      const gap = g0 - (top - 10 + PLAT_THICK);
      if (gap < -4 || gap > 240) continue;
      this.platformShadows.push({ x: mx, y: g0, z: -PLAT_DEPTH / 2, sx: (p.x1 - p.x0) * 0.95, sz: PLAT_DEPTH * 1.25 });
    }
  }

  /** Superfície especial por cima do topo dos blocos: gelo brilhando, lava pulsando, ondas na areia, neve cintilando. */
  private surfaceOverlay(t: BackdropState['terrain']): void {
    const kind = this.plan.profile.surface;
    if (!kind || kind === 'moss' || kind === 'bones') return;
    const tex = surfaceTex(this.bank, kind);
    const qb = new QuadBatch();
    const add = (x0: number, x1: number, ya: number, yb: number, d: number) =>
      qb.add([[x0, -ya + 0.6, -d], [x1, -yb + 0.6, -d], [x0, -ya + 0.6, 0], [x1, -yb + 0.6, 0]], [[x0 / 128, d / 128], [x1 / 128, d / 128], [x0 / 128, 0], [x1 / 128, 0]]);
    for (const s of t.ground) if (!(t.water ?? []).some((w) => w.x0 < s.x1 && w.x1 > s.x0 && s.y > 420)) add(s.x0, s.x1, s.y, s.y, GROUND_DEPTH);
    for (const p of t.platforms) add(p.x0, p.x1, p.y - 0.5, (p.y1 ?? p.y) - 0.5, PLAT_DEPTH);
    const m = qb.build('surface', this.scene);
    const mat = new StandardMaterial('surfaceMat', this.scene);
    mat.diffuseTexture = tex;
    mat.useAlphaFromDiffuseTexture = true;
    mat.disableLighting = true;
    mat.diffuseColor = Color3.Black();
    const glow = kind === 'lava' || kind === 'ice' || kind === 'snow';
    mat.emissiveColor = Color3.FromHexString(kind === 'lava' ? '#ff6a1a' : kind === 'ice' ? '#bfe8ff' : kind === 'snow' ? '#ffffff' : kind === 'sand' ? '#7a4a28' : kind === 'bog' ? '#1e2a10' : '#ffffff');
    mat.alphaMode = glow ? Constants.ALPHA_ADD : Constants.ALPHA_COMBINE;
    mat.alpha = kind === 'cloud' ? 0.5 : kind === 'sand' ? 0.35 : kind === 'bog' ? 0.45 : 0.9;
    mat.disableDepthWrite = true;
    mat.backFaceCulling = false;
    mat.zOffset = -1;
    m.material = mat;
    m.parent = this.root;
    m.alphaIndex = 8;
    m.renderingGroupId = this.o.groups.world;
    this.surface = { mat, kind };
  }

  // ───────────────────────── quadro ─────────────────────────

  update(dt: number, st: BackdropState, cx: number, cy: number, viewW: number, viewH: number): void {
    if (this.disposed) return;
    dt = Math.min(0.1, Math.max(0, dt));
    this.time += dt;
    const t = this.time;
    // setores: carrega os que a câmera vai ver (no máximo 2 por quadro), descarta os que ficaram longe
    const want = this.plan.sectorsAround(st.camX, viewW, 1);
    const wantSet = new Set(want);
    for (const i of [...this.active.keys()]) if (!wantSet.has(i)) { this.unloadSector(i); this.dirty = true; }
    // do centro para as bordas (o que está na tela primeiro); no começo da fase carrega tudo de uma vez
    const mid = Math.floor((st.camX + viewW / 2) / 512);
    want.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid));
    const budget = this.active.size ? 1 : want.length;
    let loads = 0;
    for (const i of want) {
      if (this.active.has(i)) continue;
      if (loads >= budget) break;
      this.loadSector(i);
      loads++;
      this.dirty = true;
    }
    if (this.dirty) this.rebuild();

    // clima: vento e rajadas
    const w = this.plan.weather(t);
    for (const p of this.wind) { p.time += dt; p.strength = 0.35 + w.wind * 0.65; p.gust = w.gust; }
    // relâmpagos (Cidadela, Reino dos Mortos e Vulcão à noite)
    if (this.stormy) {
      this.flashT -= dt;
      if (this.flashT <= 0) { this.flash = 1; this.flashT = 7 + ((hash(Math.floor(t * 10)) % 1000) / 1000) * 9; }
      else if (this.flash > 0.05 && this.flashT > 6.6 && this.flashT < 6.75) this.flash = Math.max(this.flash, 0.7);
      this.flash *= Math.exp(-dt * 7);
    }
    // brilhos: chamas piscam, cristais pulsam, lava respira, magia ondula
    const moodK = this.plan.mood === 'night' ? 1.15 : this.plan.mood === 'dusk' ? 1 : 0.8;
    const fl = (0.85 + 0.15 * Math.sin(t * 17) * Math.sin(t * 7.3)) * moodK;
    this.glowMats.flame.emissiveColor.set(fl, fl, fl);
    const cr = (0.8 + 0.25 * Math.sin(t * 1.6)) * moodK;
    this.glowMats.crystal.emissiveColor.set(cr, cr, cr);
    const lv = 0.85 + 0.2 * Math.sin(t * 0.9);
    this.glowMats.lava.emissiveColor.set(lv * 1.1, lv, lv);
    const mg = (0.8 + 0.2 * Math.sin(t * 2.3 + 1)) * moodK;
    this.glowMats.magic.emissiveColor.set(mg, mg, mg);
    // água, cachoeiras, espuma
    for (const wt of this.water) {
      const tex = wt.mat.diffuseTexture as Texture | null;
      if (tex && wt.speed) { if (wt.axis === 'u') tex.uOffset = (t * wt.speed) % 1; else tex.vOffset = (t * wt.speed) % 1; }
      if (wt.pulse === 2) wt.mat.alpha = 0.55 + 0.25 * Math.sin(t * 6);
      else if (wt.pulse === 1) wt.mat.alpha = 0.88 + 0.07 * Math.sin(t * 1.4);
    }
    if (this.surface) {
      const tex = this.surface.mat.diffuseTexture as Texture;
      const k = this.surface.kind;
      if (k === 'lava') this.surface.mat.alpha = 0.55 + 0.35 * Math.sin(t * 1.3);
      else if (k === 'ice' || k === 'snow') { tex.uOffset = (cx / 900) % 1; this.surface.mat.alpha = 0.6 + 0.3 * Math.sin(t * 0.8); }
      else if (k === 'cloud') tex.uOffset = (t * 0.01) % 1;
    }
    // névoa andando (volta do outro lado)
    for (const b of this.fogBanks) {
      b.x += b.speed * dt;
      const half = (this.o.dist - b.z) * 0.364 * (viewW / 360) + b.w;
      if (b.x > cx + half) b.x -= half * 2; else if (b.x < cx - half) b.x += half * 2;
      b.mesh.position.x = b.x;
    }
    // moinhos girando
    for (const r of this.rotors) {
      r.list.forEach((p, i) => {
        const c = Math.cos(p.rot), s = Math.sin(p.rot), a = t * 0.6 + p.phase;
        // centro do cubo (girado com a peça) + rotação das pás no próprio eixo
        const hx = r.hub[0] * c + r.hub[2] * s, hz = -r.hub[0] * s + r.hub[2] * c;
        writeMatrix(r.mat, i, p.x + hx * p.s, -p.y + r.hub[1] * p.s, p.z + hz * p.s, p.s, p.rot, a);
      });
      r.mesh.thinInstanceBufferUpdated('matrix');
    }
    // luzes do ambiente: as mais próximas do centro da tela acendem, com tremor
    const em = this.emitters;
    const score = (e: LightEmitter) => Math.abs(e.x - cx) + Math.max(0, -e.z - 120) * 1.4 + Math.abs(e.y - cy) * 0.5;
    const near = em.length > this.envLights.length ? [...em].sort((a, b) => score(a) - score(b)) : em;
    this.envLights.forEach((L, i) => {
      const e = near[i];
      if (!e || score(e) > viewW * 1.1) { L.intensity = 0; return; }
      const fk = 1 - e.flicker * (0.18 + 0.12 * Math.sin(t * 13 + e.ph) * Math.sin(t * 5.1 + e.ph * 2));
      L.position.set(e.x, -e.y, e.z + 24);
      L.diffuse.copyFrom(Color3.FromHexString(e.color));
      L.range = e.radius * 1.6;
      L.intensity = 0.85 * fk * (this.plan.mood === 'day' && this.plan.env !== 'cave' ? 0.55 : 1);
    });
    // halos de todas as luzes (baratos)
    let n = 0;
    for (const e of em) {
      if (n >= 160) break;
      if (Math.abs(e.x - cx) > viewW * 2.5) continue;
      const fk = 1 - e.flicker * (0.2 + 0.15 * Math.sin(t * 11 + e.ph));
      const size = Math.min(320, e.radius * 0.55) * (0.92 + 0.08 * Math.sin(t * 2 + e.ph));
      writeMatrix(this.haloMat, n, e.x, -e.y, e.z + 6, size, 0);
      const c = hex(e.color), a = 0.38 * fk * (this.plan.mood === 'day' && this.plan.env !== 'cave' ? 0.55 : 1);
      this.haloCol.set([c[0] * a, c[1] * a, c[2] * a, 1], n * 4);
      n++;
    }
    this.haloMesh.thinInstanceCount = n;
    if (n) { this.haloMesh.thinInstanceBufferUpdated('matrix'); this.haloMesh.thinInstanceBufferUpdated('color'); }
    // céu e partículas
    this.sky.update(dt, t, cx, cy, viewW, this.flash);
    const k = Math.tan(20 * Math.PI / 180);
    this.fx.update(dt, t, { cx, cy, halfW: this.o.dist * k * (viewW / viewH), halfH: this.o.dist * k, dist: this.o.dist, ground: 420 }, w);
  }

  /** Intensidade atual do relâmpago (0..1), para o núcleo clarear a luz ambiente e o céu. */
  get lightning(): number { return this.flash; }

  stats(): { sectors: number; instances: number; templates: number; meshes: number; lights: number; particles: number } {
    let meshes = this.staticMeshes.length;
    for (const m of this.active.values()) meshes += m.length;
    return { sectors: this.active.size, instances: this.instances, templates: this.geoCache.size, meshes, lights: this.emitters.length, particles: this.fx.count };
  }

  dispose(): void {
    this.disposed = true;
    this.fx.dispose();
    this.sky.dispose();
    for (const l of this.envLights) l.dispose();
    for (const i of [...this.active.keys()]) this.unloadSector(i);
    this.geoCache.clear();
    for (const m of this.root.getChildMeshes(false)) m.material?.dispose(false, false);
    this.litMat.dispose(false, false);
    this.bakedMat.dispose(false, false);
    for (const m of Object.values(this.glowMats)) m.dispose(false, false);
    this.root.dispose(false, false);
  }
}

/** Matriz de instância: escala uniforme s, giro em y (rot) e, opcional, giro em z (pás do moinho). */
function writeMatrix(M: Float32Array, i: number, x: number, y: number, z: number, s: number, rot: number, rz = 0): void {
  const o = i * 16, c = Math.cos(rot), sn = Math.sin(rot);
  if (rz) {
    // R = Ry · Rz
    const cz = Math.cos(rz), sz = Math.sin(rz);
    M[o] = c * cz * s; M[o + 1] = sz * s; M[o + 2] = -sn * cz * s; M[o + 3] = 0;
    M[o + 4] = -c * sz * s; M[o + 5] = cz * s; M[o + 6] = sn * sz * s; M[o + 7] = 0;
    M[o + 8] = sn * s; M[o + 9] = 0; M[o + 10] = c * s; M[o + 11] = 0;
  } else {
    M[o] = c * s; M[o + 1] = 0; M[o + 2] = -sn * s; M[o + 3] = 0;
    M[o + 4] = 0; M[o + 5] = s; M[o + 6] = 0; M[o + 7] = 0;
    M[o + 8] = sn * s; M[o + 9] = 0; M[o + 10] = c * s; M[o + 11] = 0;
  }
  M[o + 12] = x; M[o + 13] = y; M[o + 14] = z; M[o + 15] = 1;
}

/** Bloco do topo de cada região (para a cor do chão ao longe). */
const PX_TOP: Partial<Record<SceneryTheme, string>> = {};
for (const k of Object.keys(PX_TILES) as SceneryTheme[]) PX_TOP[k] = PX_TILES[k].top;

/** Texturas das superfícies especiais (repetem; desenhadas por código). */
function surfaceTex(bank: TextureBank, kind: string): Texture {
  return bank.drawn('surf:' + kind, 128, 128, (g) => {
    const r = rng(hash(kind.length, kind.charCodeAt(0)));
    if (kind === 'lava') {
      g.strokeStyle = 'rgba(255,255,255,0.9)';
      for (let i = 0; i < 9; i++) {
        g.lineWidth = 1 + r() * 2;
        g.beginPath();
        let x = r() * 128, y = r() * 128;
        g.moveTo(x, y);
        for (let k = 0; k < 5; k++) { x += (r() - 0.5) * 40; y += (r() - 0.3) * 30; g.lineTo(x, y); }
        g.stroke();
      }
    } else if (kind === 'ice') {
      const grd = g.createLinearGradient(0, 0, 128, 128);
      grd.addColorStop(0, 'rgba(255,255,255,0)'); grd.addColorStop(0.45, 'rgba(255,255,255,0.0)'); grd.addColorStop(0.5, 'rgba(255,255,255,0.55)'); grd.addColorStop(0.56, 'rgba(255,255,255,0)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
      g.strokeStyle = 'rgba(255,255,255,0.35)';
      for (let i = 0; i < 6; i++) { g.beginPath(); g.moveTo(r() * 128, r() * 128); g.lineTo(r() * 128, r() * 128); g.stroke(); }
    } else if (kind === 'snow') {
      for (let i = 0; i < 70; i++) { g.fillStyle = `rgba(255,255,255,${0.3 + r() * 0.7})`; g.fillRect(r() * 128, r() * 128, 1, 1); }
    } else if (kind === 'sand') {
      g.strokeStyle = 'rgba(255,255,255,0.8)';
      g.lineWidth = 2;
      for (let y = 6; y < 128; y += 14) { g.beginPath(); for (let x = 0; x <= 128; x += 8) g.lineTo(x, y + Math.sin(x / 20 + y) * 3); g.stroke(); }
    } else if (kind === 'bog') {
      for (let i = 0; i < 14; i++) { g.fillStyle = 'rgba(255,255,255,0.6)'; g.beginPath(); g.ellipse(r() * 128, r() * 128, 6 + r() * 14, 3 + r() * 6, 0, 0, Math.PI * 2); g.fill(); }
    } else {
      for (let i = 0; i < 10; i++) { const rr = g.createRadialGradient(64, 64, 0, 64, 64, 60); rr.addColorStop(0, 'rgba(255,255,255,0.5)'); rr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = rr; g.save(); g.translate(r() * 128 - 64, r() * 128 - 64); g.fillRect(0, 0, 128, 128); g.restore(); }
    }
  }, { wrap: true });
}
