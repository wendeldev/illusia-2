// Construtor de geometria low-poly para as peças procedurais (árvores, pedras, ruínas, castelos...).
//
// Faces planas (cada triângulo com a própria normal: visual facetado), cores por vértice com leve variação por face,
// escurecimento na base (oclusão de ambiente barata) e, no canal alfa da cor, o "peso do vento" de cada vértice
// (0 na base, até 1 nas pontas) — o material de vento (wind.ts) lê esse peso para balançar copas, folhas e capim.
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { Scene } from '@babylonjs/core/scene';
import type { Rng } from '../../../../game/procgen/rng';

export type RGB = [number, number, number];

/**
 * Luz "assada" nas cores dos vértices (para o que está longe: relevo, chão ao longe, florestas e peças distantes):
 * a placa de vídeo não calcula luz por pixel — fica bem mais leve no celular. Mesma conta da luz do Babylon
 * (ambiente hemisférica + sol direcional), com a face virada para a câmera (como a iluminação de dois lados).
 */
export interface Bake { toLight: [number, number, number]; sun: RGB; sky: RGB; ground: RGB }

const HEX = new Map<string, RGB>();
export function hex(c: string): RGB {
  let v = HEX.get(c);
  if (!v) {
    const s = c.length === 4 ? '#' + [...c.slice(1)].map((h) => h + h).join('') : c;
    const n = parseInt(s.slice(1), 16);
    v = [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
    HEX.set(c, v);
  }
  return v;
}
export const mix = (a: RGB, b: RGB, k: number): RGB => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
export const mul = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];

/** Transformação afim (3 × 4, colunas x, y, z, translação). */
export type M34 = [number, number, number, number, number, number, number, number, number, number, number, number];

/** Matriz de posição (x, y, z), rotações (em radianos, ordem Y·X·Z) e escala. */
export function tf(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx): M34 {
  const cx = Math.cos(rx), sxr = Math.sin(rx), cy = Math.cos(ry), syr = Math.sin(ry), cz = Math.cos(rz), szr = Math.sin(rz);
  // R = Ry · Rx · Rz
  const r00 = cy * cz + syr * sxr * szr, r01 = -cy * szr + syr * sxr * cz, r02 = syr * cx;
  const r10 = cx * szr, r11 = cx * cz, r12 = -sxr;
  const r20 = -syr * cz + cy * sxr * szr, r21 = syr * szr + cy * sxr * cz, r22 = cy * cx;
  return [r00 * sx, r01 * sy, r02 * sz, x, r10 * sx, r11 * sy, r12 * sz, y, r20 * sx, r21 * sy, r22 * sz, z];
}
/** a · b (aplica b primeiro). */
export function tmul(a: M34, b: M34): M34 {
  const o = new Array(12) as M34;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) o[r * 4 + c] = a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c];
    o[r * 4 + 3] = a[r * 4] * b[3] + a[r * 4 + 1] * b[7] + a[r * 4 + 2] * b[11] + a[r * 4 + 3];
  }
  return o;
}
const ap = (m: M34, x: number, y: number, z: number): [number, number, number] =>
  [m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]];

export class Geo {
  private pos: number[] = [];
  private col: number[] = [];
  /** peso de vento de cada vértice (multiplicado pela altura relativa no fim) */
  private wk: number[] = [];
  /** peso do vento das próximas primitivas (0 = rígido) */
  sway = 0;
  /** variação de cor por face (0..1) */
  jitter = 0.07;
  constructor(private rnd: Rng) {}

  get count(): number { return this.pos.length / 3; }

  tri(a: number[], b: number[], c: number[], col: RGB, shade = 1): void {
    const j = 1 + (this.rnd() - 0.5) * 2 * this.jitter;
    const k = shade * j;
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    for (let i = 0; i < 3; i++) { this.col.push(col[0] * k, col[1] * k, col[2] * k); this.wk.push(this.sway); }
  }
  quadF(a: number[], b: number[], c: number[], d: number[], col: RGB, shade = 1): void {
    this.tri(a, b, c, col, shade);
    this.tri(a, c, d, col, shade);
  }

  /** Tronco de cone (cilindro se r0 = r1, cone se r1 = 0) em pé, base em y = 0. */
  frustum(m: M34, r0: number, r1: number, h: number, sides: number, col: RGB, top?: RGB, cap = true, wobble = 0): void {
    const ring = (r: number, y: number) => Array.from({ length: sides }, (_, i) => {
      const a = (i / sides) * Math.PI * 2, rr = r * (1 + (wobble ? (this.rnd() - 0.5) * wobble : 0));
      return ap(m, Math.cos(a) * rr, y, Math.sin(a) * rr);
    });
    const A = ring(r0, 0), Bt = r1 > 0 ? ring(r1, h) : null, apex = ap(m, 0, h, 0);
    const ct = top ?? col;
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      if (Bt) this.quadF(A[i], A[j], Bt[j], Bt[i], mix(col, ct, 0.5));
      else this.tri(A[i], A[j], apex, mix(col, ct, 0.5));
    }
    if (cap && Bt) { const c = ap(m, 0, h, 0); for (let i = 0; i < sides; i++) this.tri(Bt[(i + 1) % sides], Bt[i], c, ct, 1.08); }
  }

  /** Bolha irregular (copa, pedra, nuvem): esfera baixa com raios sorteados. */
  blob(m: M34, rx: number, ry: number, rz: number, seg: number, col: RGB, rough = 0.25, bottom?: RGB, flatBottom = false): void {
    const lat = Math.max(3, Math.round(seg * 0.6)), lon = Math.max(4, seg);
    const pts: number[][][] = [];
    const jit = Array.from({ length: (lat + 1) * lon }, () => 1 + (this.rnd() - 0.5) * 2 * rough);
    for (let i = 0; i <= lat; i++) {
      const v = i / lat, phi = v * Math.PI;
      const row: number[][] = [];
      for (let j = 0; j < lon; j++) {
        const th = (j / lon) * Math.PI * 2;
        const k = i === 0 || i === lat ? 1 : jit[i * lon + j];
        let y = Math.cos(phi) * ry * k;
        if (flatBottom && y < -ry * 0.25) y = -ry * 0.25;
        row.push(ap(m, Math.sin(phi) * Math.cos(th) * rx * k, y, Math.sin(phi) * Math.sin(th) * rz * k));
      }
      pts.push(row);
    }
    const cb = bottom ?? mul(col, 0.72);
    for (let i = 0; i < lat; i++) {
      const c = mix(col, cb, (i + 0.5) / lat);
      for (let j = 0; j < lon; j++) {
        const j2 = (j + 1) % lon;
        if (i === 0) this.tri(pts[0][j], pts[1][j2], pts[1][j], c, 1.06);
        else if (i === lat - 1) this.tri(pts[i][j], pts[i][j2], pts[lat][j], c);
        else this.quadF(pts[i][j], pts[i][j2], pts[i + 1][j2], pts[i + 1][j], c);
      }
    }
  }

  /** Caixa com base em y = 0 (centro em x e z). */
  box(m: M34, w: number, h: number, d: number, col: RGB, top?: RGB): void {
    const x = w / 2, z = d / 2;
    const v = [[-x, 0, -z], [x, 0, -z], [x, 0, z], [-x, 0, z], [-x, h, -z], [x, h, -z], [x, h, z], [-x, h, z]].map(([a, b, c]) => ap(m, a, b, c));
    const ct = top ?? col;
    this.quadF(v[3], v[2], v[6], v[7], col, 1); // frente (+z)
    this.quadF(v[1], v[0], v[4], v[5], col, 0.78); // trás
    this.quadF(v[2], v[1], v[5], v[6], col, 0.9); // direita
    this.quadF(v[0], v[3], v[7], v[4], col, 0.86); // esquerda
    this.quadF(v[7], v[6], v[5], v[4], ct, 1.1); // topo
    this.quadF(v[0], v[1], v[2], v[3], col, 0.6); // fundo
  }

  /** Lâmina vertical dupla face (folha, capim, chama, bandeira). */
  blade(m: M34, w: number, h: number, col: RGB, tip?: RGB, bend = 0): void {
    const a = ap(m, -w / 2, 0, 0), b = ap(m, w / 2, 0, 0), c = ap(m, bend, h, 0);
    this.tri(a, b, c, mix(col, tip ?? col, 0.5));
    this.tri(b, a, c, mix(col, tip ?? col, 0.5), 0.85);
  }

  /** Prisma alongado (cristal): base hexagonal e ponta. */
  crystal(m: M34, r: number, h: number, col: RGB, tip?: RGB): void {
    this.frustum(m, r * 0.7, r, h * 0.7, 6, col, col, false);
    this.frustum(tmul(m, tf(0, h * 0.7, 0)), r, 0, h * 0.3, 6, tip ?? col);
  }

  /** Monta a malha (posição, normal facetada, cor com peso do vento no alfa). */
  build(name: string, scene: Scene, opts: { ao?: boolean; swayPow?: number; bake?: Bake | null } = {}): Mesh {
    const a = this.arrays(opts);
    const vd = new VertexData();
    vd.positions = a.positions;
    vd.normals = a.normals;
    vd.colors = a.colors;
    vd.indices = a.indices;
    const m = new Mesh(name, scene);
    vd.applyToMesh(m, false);
    m.hasVertexAlpha = false;
    m.isPickable = false;
    return m;
  }

  /** Só os dados (para juntar várias peças numa malha por setor). */
  arrays(opts: { ao?: boolean; swayPow?: number; bake?: Bake | null } = {}): GeoArrays {
    const n = this.count;
    let maxY = 1e-3, minY = 0;
    for (let i = 0; i < n; i++) { maxY = Math.max(maxY, this.pos[i * 3 + 1]); minY = Math.min(minY, this.pos[i * 3 + 1]); }
    const H = Math.max(maxY, -minY);
    const colors = new Float32Array(n * 4);
    const pw = opts.swayPow ?? 1.6;
    for (let i = 0; i < n; i++) {
      const y = this.pos[i * 3 + 1];
      const rel = Math.min(1, Math.abs(y) / H);
      const ao = opts.ao === false ? 1 : 0.68 + 0.32 * Math.min(1, rel * 4);
      colors[i * 4] = Math.min(1, this.col[i * 3] * ao);
      colors[i * 4 + 1] = Math.min(1, this.col[i * 3 + 1] * ao);
      colors[i * 4 + 2] = Math.min(1, this.col[i * 3 + 2] * ao);
      colors[i * 4 + 3] = this.wk[i] * Math.pow(rel, pw);
    }
    const idx = new Uint32Array(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    const normals = new Float32Array(n * 3);
    for (let i = 0; i < n; i += 3) {
      const p = this.pos;
      const ax = p[i * 3], ay = p[i * 3 + 1], az = p[i * 3 + 2];
      const ux = p[i * 3 + 3] - ax, uy = p[i * 3 + 4] - ay, uz = p[i * 3 + 5] - az;
      const vx = p[i * 3 + 6] - ax, vy = p[i * 3 + 7] - ay, vz = p[i * 3 + 8] - az;
      // sistema destro (cena em right-handed): normal = u × v
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      for (let k = 0; k < 3; k++) { normals[(i + k) * 3] = nx; normals[(i + k) * 3 + 1] = ny; normals[(i + k) * 3 + 2] = nz; }
      const b = opts.bake;
      if (b) {
        if (nz < 0) { nx = -nx; ny = -ny; nz = -nz; }
        const hemi = 0.5 + 0.5 * ny, lam = Math.max(0, nx * b.toLight[0] + ny * b.toLight[1] + nz * b.toLight[2]);
        for (let c = 0; c < 3; c++) {
          const light = b.ground[c] + (b.sky[c] - b.ground[c]) * hemi + b.sun[c] * lam;
          for (let k = 0; k < 3; k++) colors[(i + k) * 4 + c] = Math.min(1, colors[(i + k) * 4 + c] * light);
        }
      }
    }
    return { positions: new Float32Array(this.pos), normals, colors, indices: idx };
  }
}

export interface GeoArrays { positions: Float32Array; normals: Float32Array; colors: Float32Array; indices: Uint32Array }

/**
 * Junta muitas peças (geometria + posição/escala/giro/cor de cada uma) numa malha só: uma chamada de desenho por
 * setor e faixa de profundidade, em vez de uma por tipo de peça. Os vetores de trabalho são reaproveitados.
 */
export class Merger {
  private pos = new Float32Array(1 << 14);
  private nrm = new Float32Array(1 << 14);
  private col = new Float32Array(1 << 15);
  private n = 0;
  get count(): number { return this.n; }
  reset(): void { this.n = 0; }
  private grow(extra: number): void {
    const need = (this.n + extra) * 3;
    if (need <= this.pos.length) return;
    let cap = this.pos.length;
    while (cap < need) cap *= 2;
    const p = new Float32Array(cap), q = new Float32Array(cap), c = new Float32Array((cap / 3) * 4);
    p.set(this.pos); q.set(this.nrm); c.set(this.col);
    this.pos = p; this.nrm = q; this.col = c;
  }
  /** Acrescenta uma peça: escala s, giro rot em y, posição (x, y, z) da cena, cor multiplicada por tint. */
  add(g: GeoArrays, x: number, y: number, z: number, s: number, rot: number, tint: RGB): void {
    const v = g.positions.length / 3;
    this.grow(v);
    const c = Math.cos(rot), sn = Math.sin(rot);
    const P = g.positions, N = g.normals, C = g.colors;
    let o = this.n * 3, oc = this.n * 4;
    for (let i = 0; i < v; i++) {
      const px = P[i * 3], py = P[i * 3 + 1], pz = P[i * 3 + 2];
      this.pos[o] = (px * c + pz * sn) * s + x; this.pos[o + 1] = py * s + y; this.pos[o + 2] = (-px * sn + pz * c) * s + z;
      const nx = N[i * 3], ny = N[i * 3 + 1], nz = N[i * 3 + 2];
      this.nrm[o] = nx * c + nz * sn; this.nrm[o + 1] = ny; this.nrm[o + 2] = -nx * sn + nz * c;
      this.col[oc] = Math.min(1, C[i * 4] * tint[0]); this.col[oc + 1] = Math.min(1, C[i * 4 + 1] * tint[1]); this.col[oc + 2] = Math.min(1, C[i * 4 + 2] * tint[2]);
      // peso do vento escala com o tamanho da peça (árvore grande balança mais em px)
      this.col[oc + 3] = C[i * 4 + 3] * s;
      o += 3; oc += 4;
    }
    this.n += v;
  }
  /** Cria a malha com o que foi juntado (null se vazio). */
  build(name: string, scene: Scene): Mesh | null {
    if (!this.n) return null;
    const vd = new VertexData();
    vd.positions = this.pos.slice(0, this.n * 3);
    vd.normals = this.nrm.slice(0, this.n * 3);
    vd.colors = this.col.slice(0, this.n * 4);
    const idx = new Uint32Array(this.n);
    for (let i = 0; i < this.n; i++) idx[i] = i;
    vd.indices = idx;
    const m = new Mesh(name, scene);
    vd.applyToMesh(m, false);
    m.hasVertexAlpha = false;
    m.isPickable = false;
    return m;
  }
}
