// Efeitos do ar (sistema A/B): folhas caindo, pétalas, vaga-lumes, pólen, neve, brasas, cinza, fumaça, esporos,
// poeira, almas (fogos-fátuos), brilhos, bancos de névoa, bolhas e pingos.
//
// Tudo por delta de tempo (dt), espalhado em profundidade em volta da câmera (perto e longe ao mesmo tempo dão a
// sensação de volume), reaproveitando as mesmas partículas (quando uma sai da vista ela renasce do outro lado).
// Desenho: placas instanciadas (thin instances) em 3 malhas por camada — brilho aditivo, fumaça/névoa translúcida
// e folhas recortadas —; uma camada atrás dos personagens e uma pequena na frente (neve e folhas passando perto).
import { Constants } from '@babylonjs/core/Engines/constants';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import type { WorldPlan } from '../../../../game/procgen/manager';
import type { FxKind } from '../../../../game/procgen/profiles';
import { rng, type Rng } from '../../../../game/procgen/rng';
import type { TextureBank } from '../assets';
import { hex, type RGB } from './geo';
import type { KitPalette } from './kit';

type Layer = 'glow' | 'soft' | 'leaf';
interface KindDef {
  layer: Layer;
  size: [number, number];
  /** velocidade base (px/s): x, y (y para baixo) */
  v: [number, number];
  /** quanto o vento empurra */
  wind: number;
  wander: number;
  life: [number, number];
  alpha: number;
  /** faixa de profundidade */
  z: [number, number];
  /** faixa de altura (null = a tela toda) — relativa ao chão: [acima, abaixo] */
  band?: [number, number];
  colors: (P: KitPalette) => string[];
  spin?: number;
  /** cresce com a vida (fumaça, névoa) */
  grow?: number;
  front?: boolean;
  night?: boolean;
  twinkle?: number;
}

const KINDS: Record<FxKind, KindDef> = {
  leaves: { layer: 'leaf', size: [5, 8], v: [0, 26], wind: 24, wander: 14, life: [7, 12], alpha: 1, z: [-700, 30], colors: (P) => [P.leaf2, P.leaf, '#d8a040', '#c86a30'], spin: 2.4, front: true },
  petals: { layer: 'leaf', size: [3.5, 5.5], v: [8, 18], wind: 26, wander: 18, life: [7, 12], alpha: 1, z: [-600, 30], colors: (P) => [P.blossom, '#ffffff', P.accent], spin: 3, front: true },
  fireflies: { layer: 'glow', size: [3, 5], v: [0, 0], wind: 3, wander: 22, life: [4, 8], alpha: 1, z: [-500, -20], band: [150, -10], colors: () => ['#d8ff7a', '#fff08a', '#9affc0'], night: true, twinkle: 3 },
  pollen: { layer: 'glow', size: [1.4, 2.4], v: [4, -2], wind: 10, wander: 8, life: [6, 10], alpha: 0.55, z: [-500, 20], colors: () => ['#fff6c0', '#ffffff'], twinkle: 1 },
  snow: { layer: 'soft', size: [2.5, 5], v: [0, 42], wind: 46, wander: 10, life: [8, 14], alpha: 0.95, z: [-900, 60], colors: () => ['#ffffff', '#eef6ff'], front: true },
  embers: { layer: 'glow', size: [2, 4], v: [0, -38], wind: 18, wander: 20, life: [3, 6], alpha: 1, z: [-800, 40], colors: () => ['#ffb040', '#ff7a2a', '#ffe08a'], twinkle: 6, front: true },
  ash: { layer: 'soft', size: [2, 4], v: [0, 16], wind: 22, wander: 8, life: [8, 14], alpha: 0.7, z: [-800, 40], colors: () => ['#6a6060', '#8a8080', '#4a4040'], front: true },
  smoke: { layer: 'soft', size: [40, 80], v: [0, -14], wind: 12, wander: 4, life: [8, 14], alpha: 0.32, z: [-1500, -300], colors: () => ['#3a3434', '#4a4444'], grow: 1.6 },
  spores: { layer: 'glow', size: [2, 3.5], v: [0, -8], wind: 6, wander: 12, life: [6, 10], alpha: 0.85, z: [-600, 20], colors: (P) => [P.glow, P.accent2, '#d0ff8a'], twinkle: 2 },
  dust: { layer: 'soft', size: [4, 9], v: [10, 0], wind: 70, wander: 6, life: [4, 8], alpha: 0.32, z: [-700, 30], band: [70, -6], colors: (P) => [P.stone, P.wall, '#e8c890'], front: true },
  wisps: { layer: 'glow', size: [5, 9], v: [0, -4], wind: 4, wander: 26, life: [5, 9], alpha: 0.9, z: [-700, -30], band: [130, -4], colors: (P) => [P.glow, '#bfffe0', P.accent2], twinkle: 1.5 },
  sparkles: { layer: 'glow', size: [1.8, 3.4], v: [0, 0], wind: 2, wander: 4, life: [1.5, 3.5], alpha: 1, z: [-700, 10], colors: (P) => [P.glow, '#ffffff', P.accent2], twinkle: 8 },
  mist: { layer: 'soft', size: [140, 260], v: [6, 0], wind: 10, wander: 2, life: [12, 20], alpha: 0.16, z: [-1100, -120], band: [30, -10], colors: () => ['#ffffff'], grow: 0.4 },
  bubbles: { layer: 'glow', size: [1.6, 3], v: [0, -12], wind: 0, wander: 3, life: [1.5, 3], alpha: 0.7, z: [-560, -380], band: [10, -14], colors: (P) => [P.accent2, '#d0ff8a'] },
  drips: { layer: 'glow', size: [1.4, 2], v: [0, 160], wind: 0, wander: 0, life: [1.5, 2.5], alpha: 0.8, z: [-900, -60], colors: () => ['#9ad8ff'] },
};

interface Pt { k: FxKind; x: number; y: number; z: number; vx: number; vy: number; life: number; max: number; size: number; c: RGB; a: number; rot: number; spin: number; ph: number; front: boolean }

export interface FxView { cx: number; cy: number; halfW: number; halfH: number; dist: number; ground: number }

export class AmbientFx {
  private pts: Pt[] = [];
  private meshes: Record<'back' | 'front', Record<Layer, { mesh: Mesh; mat: Float32Array; col: Float32Array; n: number }>>;
  private r: Rng;
  private kinds: [FxKind, number][];
  /** fontes de fumaça/brasas (topo do vulcão, chaminés, braseiros) */
  emitters: { x: number; y: number; z: number; kind: FxKind; rate: number; acc: number }[] = [];
  private total: number;

  constructor(scene: Scene, bank: TextureBank, plan: WorldPlan, private P: KitPalette, count: number, groups: { back: number; front: number }) {
    this.r = rng(plan.seed ^ 0xf00d);
    const night = plan.mood !== 'day' || plan.env === 'cave';
    this.kinds = plan.fx.filter(([k]) => !KINDS[k].night || night || plan.env === 'swamp' || plan.env === 'undead');
    this.total = count;
    const tex: Record<Layer, Texture> = { glow: bank.radial(), soft: soft(bank), leaf: leaf(bank) };
    const make = (where: 'back' | 'front', layer: Layer, cap: number) => {
      const mesh = CreatePlane(`fx:${where}:${layer}`, { size: 1 }, scene);
      const m = new StandardMaterial(`fxMat:${where}:${layer}`, scene);
      m.diffuseTexture = tex[layer];
      m.useAlphaFromDiffuseTexture = true;
      m.disableLighting = true;
      m.diffuseColor = Color3.Black();
      m.emissiveColor = Color3.White();
      m.alphaMode = layer === 'glow' ? Constants.ALPHA_ADD : Constants.ALPHA_COMBINE;
      m.disableDepthWrite = true;
      m.backFaceCulling = false;
      m.fogEnabled = layer !== 'glow';
      if (layer === 'leaf') { m.transparencyMode = StandardMaterial.MATERIAL_ALPHATEST; m.alphaCutOff = 0.4; m.disableDepthWrite = false; }
      mesh.material = m;
      mesh.renderingGroupId = where === 'back' ? groups.back : groups.front;
      mesh.alphaIndex = 70;
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true;
      const mat = new Float32Array(cap * 16), col = new Float32Array(cap * 4);
      mesh.thinInstanceSetBuffer('matrix', mat, 16, false);
      mesh.thinInstanceSetBuffer('color', col, 4, false);
      mesh.thinInstanceCount = 0;
      return { mesh, mat, col, n: 0 };
    };
    const capB = count + 64, capF = Math.ceil(count * 0.25) + 16;
    this.meshes = {
      back: { glow: make('back', 'glow', capB), soft: make('back', 'soft', capB), leaf: make('back', 'leaf', capB) },
      front: { glow: make('front', 'glow', capF), soft: make('front', 'soft', capF), leaf: make('front', 'leaf', capF) },
    };
    // fontes fixas: fumaça e brasas no vulcão, fumaça nas chaminés
    for (const l of plan.landmarks) {
      if (l.type === 'volcano_cone') {
        this.emitters.push({ x: l.x, y: l.y - 1500 * l.s, z: l.z, kind: 'smoke', rate: 2.2, acc: 0 });
        this.emitters.push({ x: l.x, y: l.y - 1500 * l.s, z: l.z, kind: 'embers', rate: 5, acc: 0 });
      }
      if (l.type === 'house') this.emitters.push({ x: l.x + 35 * l.s, y: l.y - 170 * l.s, z: l.z, kind: 'smoke', rate: 0.5, acc: 0 });
    }
  }

  private spawn(k: FxKind, v: FxView, initial: boolean, at?: { x: number; y: number; z: number }): void {
    const d = KINDS[k], r = this.r;
    const front = !at && !!d.front && r() < 0.14;
    const z = at ? at.z : front ? 10 + r() * 110 : d.z[0] + r() * (d.z[1] - d.z[0]);
    const k2 = (v.dist - z) / v.dist;
    const hw = v.halfW * k2, hh = v.halfH * k2;
    let x = at ? at.x : v.cx + (r() * 2 - 1) * hw * 1.05;
    let y: number;
    if (at) y = at.y;
    else if (d.band) y = v.ground - d.band[0] + r() * (d.band[0] - d.band[1]);
    else if (!initial && d.v[1] > 0) y = v.cy - hh - 10; // cai: nasce em cima
    else if (!initial && d.v[1] < 0) y = v.cy + hh + 10; // sobe: nasce embaixo
    else y = v.cy + (r() * 2 - 1) * hh;
    if (!at && !initial && !d.band && d.v[1] === 0) x = v.cx + (r() < 0.5 ? -1 : 1) * hw;
    const cols = d.colors(this.P);
    const max = d.life[0] + r() * (d.life[1] - d.life[0]);
    this.pts.push({
      k, x, y, z, vx: d.v[0] * (0.6 + r() * 0.8), vy: d.v[1] * (0.6 + r() * 0.8), life: initial ? max * r() : max, max,
      size: d.size[0] + r() * (d.size[1] - d.size[0]), c: hex(cols[Math.floor(r() * cols.length)]), a: d.alpha, rot: r() * 6.28,
      spin: (d.spin ?? 0) * (r() - 0.5) * 2, ph: r() * 6.28, front,
    });
  }

  update(dt: number, time: number, v: FxView, weather: { wind: number; intensity: number; gust: number }): void {
    dt = Math.min(dt, 0.1);
    // quantas partículas de cada tipo (pelo clima): renasce quem morreu
    const target = Math.round(this.total * (0.55 + 0.45 * weather.intensity));
    const wsum = this.kinds.reduce((s, [, w]) => s + w, 0) || 1;
    const live = this.pts.length;
    if (live < target && this.kinds.length) {
      const add = Math.min(target - live, live === 0 ? target : 12);
      for (let i = 0; i < add; i++) {
        let q = this.r() * wsum, kind = this.kinds[0][0];
        for (const [k, w] of this.kinds) { q -= w; if (q <= 0) { kind = k; break; } }
        this.spawn(kind, v, live === 0);
      }
    }
    for (const e of this.emitters) {
      e.acc += dt * e.rate;
      while (e.acc >= 1 && this.pts.length < this.total * 1.3) { e.acc -= 1; this.spawn(e.kind, v, false, { x: e.x + (this.r() - 0.5) * 120, y: e.y, z: e.z + (this.r() - 0.5) * 60 }); }
    }
    const wind = weather.wind + weather.gust;
    const out = { back: { glow: 0, soft: 0, leaf: 0 }, front: { glow: 0, soft: 0, leaf: 0 } };
    const cap = { back: this.total + 64, front: Math.ceil(this.total * 0.25) + 16 };
    for (let i = this.pts.length - 1; i >= 0; i--) {
      const p = this.pts[i], d = KINDS[p.k];
      p.life -= dt;
      const k2 = (v.dist - p.z) / v.dist, hw = v.halfW * k2 * 1.15, hh = v.halfH * k2 * 1.2;
      // vagar (seno com fase própria) + vento + velocidade
      const wx = Math.sin(time * 0.9 + p.ph) * d.wander, wy = Math.cos(time * 1.3 + p.ph * 1.7) * d.wander * 0.6;
      p.x += (p.vx + wx + wind * d.wind) * dt;
      p.y += (p.vy + wy) * dt;
      p.rot += p.spin * dt;
      // a câmera andou: quem ficou para trás reaparece do outro lado (mesma partícula, reaproveitada)
      if (p.x < v.cx - hw) p.x += hw * 2; else if (p.x > v.cx + hw) p.x -= hw * 2;
      const gone = p.life <= 0 || p.y > v.cy + hh + 30 || p.y < v.cy - hh - 60;
      if (gone) { this.pts[i] = this.pts[this.pts.length - 1]; this.pts.pop(); continue; }
      const where = p.front ? 'front' : 'back';
      const layer = this.meshes[where][d.layer];
      const n = out[where][d.layer];
      if (n >= cap[where]) continue;
      // brilho: nasce e some suave; pisca (vaga-lume, brasa, brilho)
      const age = 1 - p.life / p.max;
      const fade = Math.min(1, age * 5, p.life * 1.5);
      const tw = d.twinkle ? 0.55 + 0.45 * Math.sin(time * d.twinkle + p.ph * 3) : 1;
      const s = p.size * (1 + (d.grow ?? 0) * age);
      const flip = d.layer === 'leaf' ? Math.cos(p.rot * 1.7) : 1;
      const c = Math.cos(p.rot), sn = Math.sin(p.rot), sx = s * (d.layer === 'leaf' ? Math.max(0.25, Math.abs(flip)) : 1), sy = s;
      const M = layer.mat, o = n * 16;
      M[o] = c * sx; M[o + 1] = sn * sx; M[o + 2] = 0; M[o + 3] = 0;
      M[o + 4] = -sn * sy; M[o + 5] = c * sy; M[o + 6] = 0; M[o + 7] = 0;
      M[o + 8] = 0; M[o + 9] = 0; M[o + 10] = 1; M[o + 11] = 0;
      M[o + 12] = p.x; M[o + 13] = -p.y; M[o + 14] = p.z; M[o + 15] = 1;
      const C = layer.col, a = p.a * fade * tw;
      const sh = d.layer === 'leaf' ? 0.75 + 0.25 * Math.abs(flip) : 1;
      if (d.layer === 'glow') { C[n * 4] = p.c[0] * a; C[n * 4 + 1] = p.c[1] * a; C[n * 4 + 2] = p.c[2] * a; C[n * 4 + 3] = 1; }
      else { C[n * 4] = p.c[0] * sh; C[n * 4 + 1] = p.c[1] * sh; C[n * 4 + 2] = p.c[2] * sh; C[n * 4 + 3] = a; }
      out[where][d.layer] = n + 1;
    }
    for (const where of ['back', 'front'] as const) for (const layer of ['glow', 'soft', 'leaf'] as const) {
      const L = this.meshes[where][layer], n = out[where][layer];
      L.mesh.thinInstanceCount = n;
      if (n || L.n) { L.mesh.thinInstanceBufferUpdated('matrix'); L.mesh.thinInstanceBufferUpdated('color'); }
      L.n = n;
    }
  }

  /** Brilho aditivo das partículas no fundo (o núcleo diminui de dia em lugares claros). */
  get count(): number { return this.pts.length; }

  dispose(): void {
    for (const where of ['back', 'front'] as const) for (const layer of ['glow', 'soft', 'leaf'] as const) {
      const L = this.meshes[where][layer];
      L.mesh.material?.dispose(false, false);
      L.mesh.dispose(false, false);
    }
    this.pts = [];
  }
}

/** Fumaça/névoa: degradê radial bem suave. */
export function soft(bank: TextureBank): Texture {
  return bank.drawn('soft', 128, 128, (g) => {
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, 'rgba(255,255,255,0.9)');
    r.addColorStop(0.5, 'rgba(255,255,255,0.4)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 128, 128);
  });
}

/** Folha recortada com nervura. */
function leaf(bank: TextureBank): Texture {
  return bank.drawn('leaf', 64, 64, (g) => {
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.moveTo(32, 2);
    g.bezierCurveTo(58, 18, 54, 46, 32, 62);
    g.bezierCurveTo(10, 46, 6, 18, 32, 2);
    g.fill();
    g.strokeStyle = 'rgba(160,160,160,1)';
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(32, 6); g.lineTo(32, 58); g.stroke();
  });
}
