// Céu procedural (sistema A): sol ou lua com halo, estrelas piscando, aurora, raios de luz e nuvens 3D andando.
//
// Sol, lua, estrelas e aurora estão "no infinito": acompanham a câmera (não têm paralaxe). As nuvens são peças 3D
// low-poly a milhares de px de distância (paralaxe bem lenta) e andam com o vento, voltando do outro lado quando
// saem da vista. Os raios de luz ficam no plano intermediário (paralaxe média) e respiram devagar.
import { Constants } from '@babylonjs/core/Engines/constants';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';
import type { WorldPlan } from '../../../../game/procgen/manager';
import { range, rng } from '../../../../game/procgen/rng';
import type { TextureBank } from '../assets';
import { Geo, hex, mix, mul, tf } from './geo';

const FAR_Z = -14000;

export class SkyRig {
  readonly root: TransformNode;
  private sun: Mesh | null = null;
  private halo: Mesh | null = null;
  private stars: Mesh[] = [];
  private aurora: { mesh: Mesh; base: Float32Array; seed: number }[] = [];
  private rays: { mesh: Mesh; a: number; ph: number }[] = [];
  private clouds: Mesh | null = null;
  private cloudData: { x: number; y: number; z: number; s: number; speed: number; v: number }[] = [];
  private cloudMat = new Float32Array(0);
  private mats: StandardMaterial[] = [];
  private starAlpha = 0;

  constructor(private scene: Scene, bank: TextureBank, private plan: WorldPlan, private dist: number, private group: number) {
    this.root = new TransformNode('sky3d', scene);
    const P = plan.profile;
    if (P.roof) return;
    const k = (this.dist - FAR_Z) / this.dist;
    const add = (name: string, tex: Texture, col: string, alpha: number, blend = Constants.ALPHA_ADD) => {
      const m = new StandardMaterial(name, scene);
      m.diffuseTexture = tex;
      m.useAlphaFromDiffuseTexture = true;
      m.disableLighting = true;
      m.diffuseColor = Color3.Black();
      m.emissiveColor = Color3.FromHexString(col);
      m.alphaMode = blend;
      m.alpha = alpha;
      m.disableDepthWrite = true;
      m.backFaceCulling = false;
      m.fogEnabled = false;
      this.mats.push(m);
      return m;
    };
    const quad = (name: string, w: number, h: number, mat: StandardMaterial, order: number) => {
      const q = CreatePlane(name, { width: w, height: h }, scene);
      q.material = mat;
      q.parent = this.root;
      q.isPickable = false;
      q.alphaIndex = order;
      q.renderingGroupId = group;
      return q;
    };
    // ── estrelas (duas malhas que piscam em fases opostas) ──
    this.starAlpha = plan.mood === 'night' ? 1 : plan.mood === 'dusk' ? 0.35 : 0;
    if (P.stars && this.starAlpha > 0) {
      const r = rng(plan.seed ^ 0x57a7);
      for (let s = 0; s < 2; s++) {
        const m = quad('stars' + s, 1, 1, add('starMat' + s, bank.radial(), '#ffffff', this.starAlpha), 0);
        const n = 130;
        const mat = new Float32Array(n * 16), col = new Float32Array(n * 4);
        for (let i = 0; i < n; i++) {
          const size = range(r, 2, r() < 0.08 ? 7 : 4) * k;
          const x = range(r, -620, 620) * k, y = range(r, 10, 200) * k;
          mat.set([size, 0, 0, 0, 0, size, 0, 0, 0, 0, 1, 0, x, y, 0, 1], i * 16);
          const c = mix([1, 1, 1], hex(['#bfd4ff', '#fff0d0', '#ffffff'][i % 3]), 0.6);
          col.set([c[0], c[1], c[2], 1], i * 4);
        }
        m.thinInstanceSetBuffer('matrix', mat, 16, true);
        m.thinInstanceSetBuffer('color', col, 4, true);
        m.position.z = FAR_Z;
        this.stars.push(m);
      }
    }
    // ── sol / lua ──
    const c = plan.celestial;
    if (c.kind !== 'none') {
      const moon = c.kind === 'moon';
      const tint = moon ? (plan.env === 'volcano' ? '#ff8a6a' : plan.env === 'undead' ? '#b0ffd0' : '#dfe8ff') : plan.mood === 'dusk' ? '#ffb070' : P.sun;
      this.halo = quad('sunHalo', 1, 1, add('sunHaloMat', bank.radial(), tint, moon ? 0.45 : plan.mood === 'dusk' ? 0.85 : 0.65), 1);
      this.halo.scaling.set((moon ? 150 : 300) * k, (moon ? 150 : 300) * k, 1);
      const disk = moon ? moonTex(bank) : bank.radial();
      this.sun = quad('sunDisk', 1, 1, add('sunDiskMat', disk, moon ? '#ffffff' : '#fff8e8', 1, moon ? Constants.ALPHA_COMBINE : Constants.ALPHA_ADD), 2);
      this.sun.scaling.set((moon ? 34 : 70) * k, (moon ? 34 : 70) * k, 1);
      for (const m of [this.halo, this.sun]) m.position.z = FAR_Z + 10;
    }
    // ── aurora (Picos Gelados à noite/entardecer) ──
    if (P.aurora && plan.mood !== 'day') {
      for (let a = 0; a < 2; a++) {
        const n = 48, pos = new Float32Array((n + 1) * 2 * 3), col = new Float32Array((n + 1) * 2 * 4), idx: number[] = [];
        const w = 1500 * k, top = (190 + a * 30) * k, bottom = (70 + a * 24) * k;
        const c1 = hex(a ? '#a07aff' : '#5affb0'), c2 = hex(a ? '#ff7ad0' : '#7affe0');
        for (let i = 0; i <= n; i++) {
          const u = i / n, x = (u - 0.5) * w;
          pos.set([x, bottom, 0, x, top, 0], i * 6);
          const cc = mix(c1, c2, Math.sin(u * 9 + a) * 0.5 + 0.5), edge = Math.sin(u * Math.PI);
          col.set([cc[0] * edge * 0.9, cc[1] * edge * 0.9, cc[2] * edge * 0.9, 1, 0, 0, 0, 1], i * 8);
          if (i < n) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
        }
        const vd = new VertexData();
        vd.positions = pos; vd.colors = col; vd.indices = idx;
        const m = new Mesh('aurora' + a, scene);
        vd.applyToMesh(m, true);
        const mat = add('auroraMat' + a, bank.radial(), '#ffffff', 0.75);
        mat.diffuseTexture = null;
        m.material = mat;
        m.parent = this.root;
        m.position.z = FAR_Z + 40;
        m.alphaIndex = 1;
        m.renderingGroupId = group;
        m.isPickable = false;
        this.aurora.push({ mesh: m, base: pos.slice(), seed: a * 3.1 });
      }
    }
    // ── raios de luz (dia e entardecer) no plano intermediário ──
    if (P.rays && plan.mood !== 'night') {
      const r = rng(plan.seed ^ 0x3a75);
      const tex = rayTex(bank);
      const col = plan.mood === 'dusk' ? '#ffb070' : '#fff4d0';
      for (let i = 0; i < 5; i++) {
        const z = -range(r, 300, 900), h = range(r, 700, 1100);
        const m = quad('ray' + i, range(r, 60, 140), h, add('rayMat' + i, tex, col, 0), 40);
        m.position.set(range(r, 0, plan.width), -(400 - h / 2 + 120), z);
        m.rotation.z = (plan.celestial.u > 0.5 ? -1 : 1) * range(r, 0.25, 0.42);
        m.parent = null;
        this.rays.push({ mesh: m, a: range(r, 0.06, 0.13), ph: r() * 6.28 });
      }
    }
    // ── nuvens 3D ──
    if (plan.clouds.length) this.buildClouds();
  }

  private buildClouds(): void {
    const P = this.plan.profile, mood = this.plan.mood, dark = !!P.clouds.dark;
    const base = hex(P.clouds.color);
    const top = mul(mix(base, hex(mood === 'night' ? '#5a6a90' : mood === 'dusk' ? '#ffd0b0' : '#ffffff'), 0.5), dark ? 0.75 : 1);
    const bot = mul(mix(base, hex(mood === 'night' ? '#1e2440' : mood === 'dusk' ? '#7a5a80' : '#b8c8e0'), 0.6), dark ? 0.7 : 1);
    const r = rng(this.plan.seed ^ 0xc10d);
    const g = new Geo(r);
    g.jitter = 0.04;
    // uma nuvem: bolhas achatadas lado a lado, topo claro e base sombreada (como vista com o sol de cima)
    const n = 6;
    for (let i = 0; i < n; i++) {
      const x = (i - n / 2) * 42 + range(r, -10, 10), rad = range(r, 34, 60) * (1 - Math.abs(i - n / 2) / n * 0.8);
      g.blob(tf(x, rad * 0.25, range(r, -20, 20)), rad, rad * 0.62, rad * 0.8, 7, top, 0.12, bot, true);
    }
    const mesh = g.build('cloudPuff', this.scene, { ao: false });
    const mat = new StandardMaterial('cloudMat', this.scene);
    mat.disableLighting = true;
    mat.diffuseColor = Color3.Black();
    mat.emissiveColor = Color3.White();
    mat.backFaceCulling = false;
    mat.fogEnabled = false;
    this.mats.push(mat);
    mesh.material = mat;
    mesh.renderingGroupId = this.group;
    mesh.alwaysSelectAsActiveMesh = true;
    this.clouds = mesh;
    this.cloudData = this.plan.clouds.map((c, i) => ({ x: c.x, y: c.y, z: c.z, s: c.s, speed: c.speed, v: i }));
    this.cloudMat = new Float32Array(this.cloudData.length * 16);
    mesh.thinInstanceSetBuffer('matrix', this.cloudMat, 16, false);
  }

  update(dt: number, time: number, cx: number, cy: number, viewW: number, flash: number): void {
    const P = this.plan.profile;
    if (P.roof) return;
    const k = (this.dist - FAR_Z) / this.dist;
    // no infinito: acompanha a câmera
    this.root.position.set(cx, -cy, 0);
    const c = this.plan.celestial;
    if (this.sun && this.halo) {
      const x = (c.u - 0.5) * viewW * k, y = c.e * k;
      this.sun.position.x = this.halo.position.x = x;
      this.sun.position.y = this.halo.position.y = y;
      const pulse = 1 + Math.sin(time * 0.5) * 0.03;
      this.halo.scaling.x = this.halo.scaling.y = (c.kind === 'moon' ? 150 : 300) * k * pulse;
    }
    this.stars.forEach((m, i) => {
      const a = this.starAlpha * (0.6 + 0.4 * Math.sin(time * (1.3 + i * 0.7) + i * 2));
      (m.material as StandardMaterial).alpha = Math.min(1, a + flash * 0.3);
    });
    for (const au of this.aurora) {
      const pos = au.base.slice();
      for (let i = 0; i < pos.length; i += 6) {
        const u = i / pos.length;
        const wv = Math.sin(u * 7 + time * 0.25 + au.seed) * 40 * k + Math.sin(u * 17 - time * 0.4) * 12 * k;
        pos[i + 1] += wv * 0.5; pos[i + 4] += wv;
        pos[i + 2] = pos[i + 5] = Math.sin(u * 5 + time * 0.2) * 300;
      }
      au.mesh.updateVerticesData('position', pos);
      (au.mesh.material as StandardMaterial).alpha = 0.55 + 0.25 * Math.sin(time * 0.3 + au.seed);
    }
    for (const r of this.rays) (r.mesh.material as StandardMaterial).alpha = r.a * (0.6 + 0.4 * Math.sin(time * 0.35 + r.ph));
    // nuvens andando (voltam do outro lado ao sair da vista)
    if (this.clouds) {
      const M = this.cloudMat;
      this.cloudData.forEach((d, i) => {
        d.x += d.speed * dt;
        const half = (this.dist - d.z) * 0.364 * (viewW / 360) + 300 * d.s;
        if (d.x > cx + half) d.x -= half * 2;
        else if (d.x < cx - half) d.x += half * 2;
        const s = d.s * 2.2, sy = s * (0.8 + (d.v % 3) * 0.12);
        const o = i * 16, rot = d.v * 0.7;
        M[o] = s * Math.cos(rot); M[o + 1] = 0; M[o + 2] = -s * Math.sin(rot); M[o + 3] = 0;
        M[o + 4] = 0; M[o + 5] = sy; M[o + 6] = 0; M[o + 7] = 0;
        M[o + 8] = s * Math.sin(rot); M[o + 9] = 0; M[o + 10] = s * Math.cos(rot); M[o + 11] = 0;
        M[o + 12] = d.x; M[o + 13] = -d.y; M[o + 14] = d.z; M[o + 15] = 1;
      });
      this.clouds.thinInstanceBufferUpdated('matrix');
      const mat = this.clouds.material as StandardMaterial;
      const f = 1 + flash * 1.5;
      mat.emissiveColor.set(f, f, f);
    }
  }

  dispose(): void {
    for (const m of this.mats) m.dispose(false, false);
    for (const r of this.rays) r.mesh.dispose(false, false);
    this.clouds?.dispose(false, false);
    this.root.dispose(false, false);
  }
}

/** Lua com crateras (desenhada por código). */
function moonTex(bank: TextureBank): Texture {
  return bank.drawn('moon', 128, 128, (g) => {
    const r = g.createRadialGradient(56, 56, 4, 64, 64, 60);
    r.addColorStop(0, '#ffffff');
    r.addColorStop(0.85, '#d8dcef');
    r.addColorStop(1, 'rgba(200,205,230,0)');
    g.fillStyle = r;
    g.beginPath(); g.arc(64, 64, 60, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(140,150,190,0.35)';
    for (const [x, y, s] of [[44, 50, 12], [80, 40, 8], [74, 78, 14], [46, 86, 7], [92, 64, 6]]) { g.beginPath(); g.arc(x, y, s, 0, Math.PI * 2); g.fill(); }
  });
}

/** Raio de luz: faixa vertical que some nas pontas e nas bordas. */
function rayTex(bank: TextureBank): Texture {
  return bank.drawn('ray', 64, 256, (g) => {
    for (let x = 0; x < 64; x++) {
      const e = Math.sin((x / 63) * Math.PI);
      const grd = g.createLinearGradient(0, 0, 0, 256);
      grd.addColorStop(0, 'rgba(255,255,255,0)');
      grd.addColorStop(0.3, `rgba(255,255,255,${0.9 * e})`);
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(x, 0, 1, 256);
    }
  });
}
