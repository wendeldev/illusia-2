// Terreno 2.5D no Babylon.js.
//
// O jogo é lateral (anda em x, pula em y), mas o chão tem profundidade: cada degrau do chão e cada plataforma vira um
// bloco com frente, topo e laterais, e lagos viram superfícies deitadas. Serve para:
// - as fases do jogo (terreno gerado por src/game/terrain.ts, entregue no BackdropState);
// - terrenos procedurais novos (generateTerrain25D), usados no ambiente de teste e prontos para fases futuras;
// - cordilheiras procedurais em profundidade (createMountainRange), com relevo por ruído e neve nos picos.
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';
import { platTile, PX_TILES, TILE_W } from '../../../game/art/ground';
import type { SceneryTheme, TerrainSeg } from '../../../types';
import { spriteSource } from '../../sprites';
import { GROUND_D, PLAT_D, WORLD_BOTTOM, type WaterSurface } from '../state';
import { QuadBatch, type TextureBank } from './assets';

export interface Terrain25D { ground: TerrainSeg[]; platforms: TerrainSeg[]; water?: WaterSurface[] }

const LIQUID: Record<string, string> = { water: '#3a8ae0', bog: '#6a7a30', quicksand: '#d0a060', ice: '#bfe6ff', lava: '#ff7a20' };

/** Resultado: nó com as malhas do terreno + materiais da água (para animar). */
export interface TerrainBuild { root: TransformNode; water: StandardMaterial[] }

/**
 * Monta os blocos do terreno. Coordenadas do mundo do jogo (y para baixo) viram y para cima na cena.
 * Faces com a mesma textura viram uma malha só.
 */
export function buildTerrain25D(scene: Scene, bank: TextureBank, t: Terrain25D, theme: SceneryTheme, opts: { maxLights?: number } = {}): TerrainBuild {
  const root = new TransformNode('terrain25d', scene);
  const tiles = PX_TILES[theme];
  const aspect = (n: string) => { const s = spriteSource(n); return s ? s.h / s.w : 1; };
  const topH = Math.round(TILE_W * aspect(tiles.top));
  // chão em alta resolução: texturas de 3 blocos de largura, sem emenda (senão, os blocos comuns)
  const hd = (name: string, part: 'top' | 'body' | 'surf') => bank.ground(name, part);
  const hTop = hd(tiles.top, 'top'), hFill = hd(tiles.fill, 'body'), hSurf = hd(tiles.top, 'surf');
  const buckets = new Map<string, { tex: Texture | null; cut: boolean; batch: QuadBatch }>();
  const face = (tex: Texture | null, pts: number[][], uv: number[][], shade: [number, number], cut = false) => {
    const key = (tex?.name ?? 'none') + (cut ? ':cut' : '');
    let b = buckets.get(key);
    if (!b) { b = { tex, cut, batch: new QuadBatch() }; buckets.set(key, b); }
    b.batch.add(pts.map(([x, y, z]) => [x, -y, z]), uv, shade);
  };
  const top = hTop?.tex ?? bank.tile(tiles.top, 'side'), fill = hFill?.tex ?? bank.tile(tiles.fill, 'side'), surf = hSurf?.tex ?? bank.tile(tiles.top, 'top');
  const nTop = hTop?.blocks ?? 1, nFill = hFill?.blocks ?? 1;
  /** altura (px do mundo) de uma repetição do recheio */
  const fillH = hFill ? TILE_W * hFill.blocks * hFill.aspect : Math.round(TILE_W * aspect(tiles.fill));
  const U = (x: number) => x / TILE_W;
  /** superfície: repetições na largura e na profundidade */
  const S = (h: typeof hSurf, x: number, z: number) => (h ? [U(x) / h.blocks, z / (TILE_W * h.blocks * h.aspect)] : [U(x), z / TILE_W]);
  const g = t.ground;
  g.forEach((sg, i) => {
    const { x0, x1, y } = sg;
    // topo: a superfície vai para dentro da tela (mais escura no fundo)
    face(surf, [[x0, y, -GROUND_D], [x1, y, -GROUND_D], [x0, y, 0], [x1, y, 0]],
      [S(hSurf, x0, 0), S(hSurf, x1, 0), S(hSurf, x0, GROUND_D), S(hSurf, x1, GROUND_D)], [0.72, 1]);
    // frente: recheio escurecendo para baixo; a faixa do topo por cima, com a borda recortada
    const fy = y + topH - 10, my = fy + 128;
    const V = (yy: number) => (yy - fy) / fillH, F = (x: number) => U(x) / nFill;
    face(fill, [[x0, fy, 0], [x1, fy, 0], [x0, my, 0], [x1, my, 0]],
      [[F(x0), 0], [F(x1), 0], [F(x0), V(my)], [F(x1), V(my)]], [0.85, 0.4]);
    face(fill, [[x0, my, 0], [x1, my, 0], [x0, WORLD_BOTTOM, 0], [x1, WORLD_BOTTOM, 0]],
      [[F(x0), V(my)], [F(x1), V(my)], [F(x0), V(WORLD_BOTTOM)], [F(x1), V(WORLD_BOTTOM)]], [0.4, 0.4]);
    // (sem a última linha escura do bloco, que riscaria o chão de ponta a ponta)
    const cutV = hTop ? 0.09 : 0, ty = y - 2 + topH * (1 - cutV);
    face(top, [[x0, y - 2, 0.4], [x1, y - 2, 0.4], [x0, ty, 0.4], [x1, ty, 0.4]],
      [[U(x0) / nTop, 1], [U(x1) / nTop, 1], [U(x0) / nTop, cutV], [U(x1) / nTop, cutV]], [1, 0.95], true);
    // laterais dos degraus (onde o vizinho é mais baixo)
    for (const [nb, x] of [[g[i - 1], x0], [g[i + 1], x1]] as const) {
      if (!nb || nb.y <= y) continue;
      face(fill, [[x, y, 0], [x, y, -GROUND_D], [x, nb.y, 0], [x, nb.y, -GROUND_D]],
        [[0, 0], [F(GROUND_D), 0], [0, (nb.y - y) / fillH], [F(GROUND_D), (nb.y - y) / fillH]], [0.6, 0.45]);
    }
  });
  for (const p of t.platforms) {
    const { x0, x1 } = p;
    const ya = p.y, yb = p.y1 ?? p.y;
    const name = platTile(p, theme);
    const hp = hd(name, 'top'), hs = hd(name, 'surf');
    const pl = hp?.tex ?? bank.tile(name, 'side'), ps = hs?.tex ?? bank.tile(name, 'top');
    // cada plataforma começa num bloco diferente da textura; k = largura de uma repetição
    const k = 52 * (hp?.blocks ?? 1), u0 = hp ? (Math.abs(Math.round(x0 / 37)) % hp.blocks) / hp.blocks : 0;
    const th = Math.round(52 * aspect(name));
    const ba = ya - 10 + th, bb = yb - 10 + th;
    face(ps, [[x0, ya, -PLAT_D], [x1, yb, -PLAT_D], [x0, ya, 0], [x1, yb, 0]],
      [S(hs, x0, 0), S(hs, x1, 0), S(hs, x0, PLAT_D), S(hs, x1, PLAT_D)], [0.72, 1]);
    face(null, [[x0, ba - 2, 0], [x1, bb - 2, 0], [x0, ba - 2, -PLAT_D], [x1, bb - 2, -PLAT_D]], [[0, 0], [1, 0], [0, 1], [1, 1]], [0.5, 0.3]);
    for (const [x, y, by] of [[x0, ya, ba], [x1, yb, bb]]) {
      face(pl, [[x, y - 10, 0], [x, y - 10, -PLAT_D], [x, by, 0], [x, by, -PLAT_D]],
        [[u0, 1], [u0 + PLAT_D / k, 1], [u0, 0], [u0 + PLAT_D / k, 0]], [0.6, 0.6], true);
    }
    face(pl, [[x0, ya - 10, 0.4], [x1, yb - 10, 0.4], [x0, ba, 0.4], [x1, bb, 0.4]],
      [[u0, 1], [u0 + (x1 - x0) / k, 1], [u0, 0], [u0 + (x1 - x0) / k, 0]], [1, 0.9], true);
  }
  let n = 0;
  for (const b of buckets.values()) {
    const m = b.batch.build('terrain' + n++, scene, { colors: true });
    const mat = new StandardMaterial('terrainMat' + n, scene);
    mat.diffuseTexture = b.tex;
    mat.diffuseColor = b.tex ? Color3.White() : Color3.FromHexString('#1a1620');
    mat.specularColor = Color3.Black();
    mat.backFaceCulling = false;
    mat.twoSidedLighting = true;
    mat.maxSimultaneousLights = opts.maxLights ?? 4;
    if (b.cut && b.tex) {
      b.tex.hasAlpha = true;
      mat.transparencyMode = StandardMaterial.MATERIAL_ALPHATEST;
      mat.alphaCutOff = 0.5;
    }
    m.material = mat;
    m.parent = root;
    m.isPickable = false;
    m.freezeWorldMatrix();
    m.doNotSyncBoundingInfo = true;
  }
  // lagos: superfície deitada (do plano do jogo para o fundo), translúcida, com reflexo andando
  const water: StandardMaterial[] = [];
  for (const w of t.water ?? []) {
    const qb = new QuadBatch();
    const reps = Math.max(1, (w.x1 - w.x0) / 120);
    qb.add([[w.x0, -w.y, -GROUND_D], [w.x1, -w.y, -GROUND_D], [w.x0, -w.y, 0], [w.x1, -w.y, 0]], [[0, 2], [reps, 2], [0, 0], [reps, 0]]);
    const m = qb.build('water', scene);
    const mat = new StandardMaterial('waterMat', scene);
    const tex = bank.water();
    mat.diffuseTexture = tex;
    mat.disableLighting = true;
    mat.emissiveColor = Color3.FromHexString(LIQUID[w.kind ?? 'water'] ?? LIQUID.water);
    mat.diffuseColor = Color3.Black();
    mat.alpha = w.kind === 'lava' ? 0.95 : 0.6;
    mat.fogEnabled = false;
    mat.backFaceCulling = false;
    mat.disableDepthWrite = true;
    m.material = mat;
    m.alphaIndex = 60;
    m.parent = root;
    m.isPickable = false;
    water.push(mat);
  }
  return { root, water };
}

// ───────────────────────── geração procedural ─────────────────────────

/** Gerador pseudoaleatório com semente (mesmo resultado para a mesma semente). */
export function seeded(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => ((s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 >>> 0) / 4294967296);
}

/** Ruído 1D suave (valor interpolado) com oitavas. */
export function noise1D(seed: number): (x: number) => number {
  const r = seeded(seed);
  const tab = Array.from({ length: 256 }, () => r());
  const v = (x: number) => {
    const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
    return tab[i & 255] * (1 - u) + tab[(i + 1) & 255] * u;
  };
  return (x: number) => (v(x) * 0.6 + v(x * 2.1 + 17) * 0.28 + v(x * 4.3 + 41) * 0.12);
}

/**
 * Terreno 2.5D procedural: degraus de chão, rampas, plataformas flutuantes e lagos, no mesmo formato das fases.
 * baseY é a linha do chão (px do mundo, y para baixo).
 */
export function generateTerrain25D(seed: number, width: number, opts: { baseY?: number; roughness?: number; platforms?: number; lakes?: number } = {}): Terrain25D {
  const r = seeded(seed), h = noise1D(seed + 9);
  const baseY = opts.baseY ?? 300, rough = opts.roughness ?? 1;
  const ground: TerrainSeg[] = [];
  const water: WaterSurface[] = [];
  let x = 0;
  let lakes = opts.lakes ?? 1;
  while (x < width) {
    const w = TILE_W * (3 + Math.floor(r() * 5));
    const x1 = Math.min(width, x + w);
    // degraus em múltiplos de 12 px (o jogador sobe pulando)
    const y = baseY - Math.round(((h(x / 260) - 0.5) * 96 * rough) / 12) * 12;
    if (lakes > 0 && ground.length > 2 && r() < 0.25 && x1 - x >= TILE_W * 4) {
      // lago: chão um pouco mais baixo com a água por cima
      ground.push({ x0: x, x1, y: y + 18 });
      water.push({ x0: x + 6, x1: x1 - 6, y: y + 6, kind: 'water' });
      lakes--;
    } else ground.push({ x0: x, x1, y });
    x = x1;
  }
  const platforms: TerrainSeg[] = [];
  const nPlat = opts.platforms ?? Math.floor(width / 420);
  for (let i = 0; i < nPlat; i++) {
    const px = 160 + r() * (width - 400);
    const under = ground.find((sg) => px >= sg.x0 && px < sg.x1)?.y ?? baseY;
    const len = 96 + Math.floor(r() * 3) * 48;
    const py = under - 70 - Math.floor(r() * 3) * 22;
    const ramp = r() < 0.2 ? py - 24 : undefined;
    platforms.push({ x0: Math.round(px), x1: Math.round(px + len), y: py, ...(ramp !== undefined ? { y1: ramp } : {}) });
  }
  return { ground, platforms, water };
}

/**
 * Cordilheira procedural: faixa de relevo com picos por ruído, de x0 a x1, a uma profundidade z (para dentro da
 * tela), com cor de rocha escurecendo para a base e neve nos picos mais altos. Geometria leve (sem textura).
 */
export function createMountainRange(scene: Scene, o: { seed: number; x0: number; x1: number; baseY: number; height: number; z: number; depth?: number;
  rock?: string; snow?: string; segments?: number; name?: string }): Mesh {
  const n = noise1D(o.seed);
  const segs = o.segments ?? 96;
  const depth = o.depth ?? o.height * 0.8;
  const rock = Color3.FromHexString(o.rock ?? '#5b6478'), snow = Color3.FromHexString(o.snow ?? '#eef3ff');
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  // três fileiras de vértices: base da frente, crista, base de trás (dá volume quando a câmera anda)
  for (let i = 0; i <= segs; i++) {
    const u = i / segs, x = o.x0 + (o.x1 - o.x0) * u;
    const k = Math.pow(n(u * 7.5), 1.6) * 1.5;
    const peak = o.baseY + o.height * Math.min(1, k);
    const cz = o.z - depth / 2 + (n(u * 3 + 5) - 0.5) * depth * 0.4;
    pos.push(x, o.baseY, o.z, x, peak, cz, x, o.baseY, o.z - depth);
    const hk = (peak - o.baseY) / o.height;
    const top = hk > 0.72 ? snow : Color3.Lerp(rock, Color3.White(), hk * 0.25);
    const base = rock.scale(0.55);
    for (const c of [base, top, base.scale(0.8)]) col.push(c.r, c.g, c.b, 1);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 3, b = (i + 1) * 3;
    idx.push(a, a + 1, b, b, a + 1, b + 1); // encosta da frente
    idx.push(a + 1, a + 2, b + 1, b + 1, a + 2, b + 2); // encosta de trás
  }
  const vd = new VertexData();
  vd.positions = pos; vd.indices = idx; vd.colors = col;
  const normals: number[] = [];
  VertexData.ComputeNormals(pos, idx, normals);
  vd.normals = normals;
  const m = new Mesh(o.name ?? 'mountains', scene);
  vd.applyToMesh(m, false);
  const mat = new StandardMaterial((o.name ?? 'mountains') + 'Mat', scene);
  mat.diffuseColor = Color3.White();
  mat.specularColor = Color3.Black();
  mat.backFaceCulling = false;
  mat.twoSidedLighting = true;
  m.material = mat;
  m.isPickable = false;
  m.freezeWorldMatrix();
  return m;
}
