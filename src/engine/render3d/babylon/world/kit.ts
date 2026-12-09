// Kit de peças 3D procedurais (low-poly, facetadas, cores por vértice), feitas por código — sem arquivos externos.
//
// Cada peça tem até três partes: "lit" (iluminada pelo sol e pelas luzes), "glow" (brilha sozinha: chamas, cristais,
// janelas, rachaduras de lava) e, no moinho, o "rotor" que gira. Cada peça tem dois níveis de detalhe (lod 0 perto,
// lod 1 longe) e variações (formas sorteadas diferentes) para não repetir. As cores vêm da paleta da região.
import type { KitType } from '../../../../game/procgen/profiles';
import { range, rng, type Rng } from '../../../../game/procgen/rng';
import type { SceneryTheme } from '../../../../types';
import { Geo, hex, mix, mul, tf, tmul, type Bake, type GeoArrays, type M34 } from './geo';

export interface KitPalette {
  leaf: string; leaf2: string; trunk: string; rock: string; stone: string; dark: string; accent: string; accent2: string;
  glow: string; snow?: string; roof: string; wall: string; metal: string; bone: string; blossom: string; cloth: string; moss: string;
}

const BASE: KitPalette = {
  leaf: '#3f8f3a', leaf2: '#6fb84a', trunk: '#6a4a32', rock: '#8a8a80', stone: '#b0a898', dark: '#3a3632', accent: '#e86a8a', accent2: '#ffd34a',
  glow: '#ffcf7a', roof: '#b0503a', wall: '#e8dcc0', metal: '#5a5a66', bone: '#e0d8c0', blossom: '#ffb0d0', cloth: '#a03a3a', moss: '#5a8a3a',
};
export const PALETTES: Record<SceneryTheme, KitPalette> = {
  village: { ...BASE, leaf: '#4a9a40', leaf2: '#8acb50', trunk: '#7a5236', accent: '#ffd040', accent2: '#ff7a9a', glow: '#ffcf7a' },
  forest: { ...BASE, glow: '#8affd0' },
  swamp: { ...BASE, leaf: '#4a6a34', leaf2: '#6a7a3a', trunk: '#4a3a2a', rock: '#5a6050', accent: '#b88aff', accent2: '#d0ff8a', glow: '#c49bff', moss: '#6a7a3a' },
  ruins: { ...BASE, leaf: '#4a8a3a', leaf2: '#7aa048', rock: '#a09080', stone: '#b8a890', metal: '#8a5a3a', accent: '#e0c060', glow: '#ffa040' },
  desert: { ...BASE, leaf: '#5a8a3a', leaf2: '#8aa040', trunk: '#8a6a40', rock: '#c07a50', stone: '#d8b080', accent: '#e04a3a', accent2: '#ffd060', glow: '#ffb040', moss: '#4a8a4a', dark: '#7a4a30' },
  cave: { ...BASE, leaf: '#3a4a5a', leaf2: '#4a5a6a', rock: '#4a4660', stone: '#5a5670', dark: '#2a2838', accent: '#ff8ac8', accent2: '#7ae8ff', glow: '#7ae8ff', moss: '#3a5a5a' },
  snow: { ...BASE, leaf: '#2f5a4a', leaf2: '#3f6a5a', trunk: '#5a4030', rock: '#7a88a0', stone: '#9aa8c0', snow: '#f4f8ff', glow: '#bfe8ff', moss: '#9ab0c0', accent: '#8ad0ff' },
  volcano: { ...BASE, leaf: '#3a2a22', leaf2: '#4a3022', trunk: '#2a1a18', rock: '#3a2a28', stone: '#4a3430', dark: '#1e1414', accent: '#ff5a1a', accent2: '#ffb040', glow: '#ff7a2a', moss: '#4a2a20', bone: '#c8b8a0' },
  castle: { ...BASE, leaf: '#2a3a3a', leaf2: '#3a4a40', trunk: '#2a2430', rock: '#4a4458', stone: '#5a5470', dark: '#2a2638', roof: '#3a2a4a', wall: '#4a4460', metal: '#4a4a60', glow: '#c07aff', cloth: '#6a2a6a', accent: '#c07aff', moss: '#3a3a4a' },
  sky: { ...BASE, leaf: '#5ab84a', leaf2: '#9ad860', trunk: '#8a6a4a', rock: '#c0b8b0', stone: '#f0ece0', accent: '#ff9ac8', accent2: '#ffe08a', glow: '#ffe08a', wall: '#f4f0e8', roof: '#5a8ad0' },
  undead: { ...BASE, leaf: '#3a4a3a', leaf2: '#4a5a44', trunk: '#3a3630', rock: '#4a5048', stone: '#6a7068', dark: '#2a302c', metal: '#3a3a3a', glow: '#7affb0', accent: '#7affb0', accent2: '#c0a0ff', cloth: '#2a4a3a', moss: '#4a5a44', wall: '#5a605a', roof: '#2a3430' },
};

export interface KitParts { lit: GeoArrays | null; glow: GeoArrays | null; rotor: GeoArrays | null; hub: [number, number, number] | null }

type Builder = (g: Geo, gl: Geo, r: Rng, P: KitPalette, lod: 0 | 1, rot: Geo) => [number, number, number] | void;
const C = hex;
const I = tf();

// ───────────────────────── vegetação ─────────────────────────

function canopy(g: Geo, r: Rng, P: KitPalette, lod: 0 | 1, cx: number, cy: number, rad: number, n: number, a = P.leaf, b = P.leaf2): void {
  g.sway = 0.75;
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2 + r(), d = i === 0 ? 0 : rad * range(r, 0.35, 0.7);
    const rr = rad * (i === 0 ? 1 : range(r, 0.55, 0.8));
    const col = mix(C(a), C(b), r() * 0.7);
    g.blob(tf(cx + Math.cos(ang) * d, cy + (i === 0 ? 0 : range(r, -rad * 0.35, rad * 0.4)), Math.sin(ang) * d * 0.8), rr, rr * range(r, 0.75, 0.95), rr, lod ? 4 : 6, col, 0.22, mul(col, 0.62));
  }
  g.sway = 0;
}

function trunk(g: Geo, r: Rng, P: KitPalette, lod: 0 | 1, h: number, r0: number, col = P.trunk, bend = 0): M34 {
  g.sway = 0.08;
  const segs = lod ? 1 : 3;
  let m = I, rr = r0;
  for (let i = 0; i < segs; i++) {
    const hh = h / segs, r1 = rr * 0.78;
    g.frustum(m, rr, r1, hh + 1, lod ? 4 : 7, mul(C(col), 0.85 + i * 0.06), undefined, false, 0.12);
    m = tmul(m, tf(0, hh, 0, 0, 0, (r() - 0.5) * 0.2 + bend));
    rr = r1;
  }
  g.sway = 0;
  return m;
}

const tree_oak: Builder = (g, _gl, r, P, lod) => {
  const h = range(r, 70, 90);
  trunk(g, r, P, lod, h, 9);
  if (!lod) {
    g.sway = 0.15;
    for (let k = 0; k < 2; k++) g.frustum(tf(0, h * 0.7, 0, 0, r() * 6, k ? 0.9 : -0.9), 4, 2, 38, 5, C(P.trunk));
    g.sway = 0;
  }
  canopy(g, r, P, lod, 0, h + 45, 52, lod ? 2 : 5);
};
const tree_blossom: Builder = (g, _gl, r, P, lod) => {
  const h = range(r, 60, 80);
  trunk(g, r, P, lod, h, 8);
  canopy(g, r, P, lod, 0, h + 40, 50, lod ? 3 : 5, P.blossom, '#fff0f6');
};
const tree_birch: Builder = (g, _gl, r, P, lod) => {
  const h = range(r, 110, 140);
  trunk(g, r, P, lod, h, 6, '#e8e4dc');
  if (!lod) for (let i = 0; i < 6; i++) g.box(tf(0, range(r, 10, h - 10), 0, 0, r() * 6), 12.5, 3, 12.5, C('#3a3632'));
  canopy(g, r, P, lod, 0, h + 30, 34, lod ? 2 : 4, '#7aa848', '#c0d860');
};
const pine = (g: Geo, r: Rng, P: KitPalette, lod: 0 | 1, snow: boolean) => {
  const h = range(r, 190, 225);
  g.sway = 0.05;
  g.frustum(I, 8, 5, 40, lod ? 4 : 6, C(P.trunk), undefined, !lod);
  const tiers = lod ? 2 : 5;
  for (let i = 0; i < tiers; i++) {
    const k = i / tiers, y = 30 + k * (h - 70), rad = 46 * (1 - k * 0.72);
    const col = mix(C(P.leaf), C(P.leaf2), r() * 0.5 + k * 0.3);
    g.sway = 0.5;
    g.frustum(tf(0, y, 0, 0, r() * 6), rad, lod ? 0 : rad * 0.12, (h - 30) / tiers + 34, lod ? 5 : 8, col, snow ? C(P.snow ?? '#ffffff') : mul(col, 1.15), !lod, 0.18);
    if (snow && !lod) g.frustum(tf(0, y + 22, 0, 0, r()), rad * 0.86, rad * 0.5, 9, 8, C(P.snow ?? '#ffffff'), C('#ffffff'), false, 0.1);
  }
  g.sway = 0;
};
const tree_pine: Builder = (g, _gl, r, P, lod) => pine(g, r, P, lod, false);
const tree_pine_snow: Builder = (g, _gl, r, P, lod) => pine(g, r, P, lod, true);
const tree_dead: Builder = (g, _gl, r, P, lod) => {
  const h = range(r, 90, 120);
  const top = trunk(g, r, P, lod, h, 8, P.trunk, (r() - 0.5) * 0.3);
  g.sway = 0.25;
  const n = lod ? 3 : 6;
  for (let i = 0; i < n; i++) {
    const y = h * range(r, 0.45, 0.95), ry = r() * 6.28, tilt = range(r, 0.5, 1.1) * (r() < 0.5 ? -1 : 1);
    const m = tf(0, y, 0, 0, ry, tilt);
    g.frustum(m, 3.4, 1.6, range(r, 34, 60), 4, C(P.trunk));
    if (!lod) g.frustum(tmul(m, tf(0, 30, 0, 0, 1, -tilt * 0.8)), 1.8, 0.5, 22, 3, C(P.trunk));
  }
  g.frustum(top, 3, 0.8, 30, 4, C(P.trunk));
  g.sway = 0;
};
const tree_willow: Builder = (g, _gl, r, P, lod) => {
  const h = range(r, 70, 90);
  trunk(g, r, P, lod, h, 11);
  canopy(g, r, P, lod, 0, h + 40, 58, lod ? 3 : 4);
  g.sway = 1;
  const n = lod ? 8 : 22;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, rad = range(r, 38, 62);
    g.blade(tf(Math.cos(a) * rad, h + 52, Math.sin(a) * rad * 0.8, Math.PI, a), 8, range(r, 50, 90), mix(C(P.leaf), C(P.leaf2), r()), C(P.leaf2));
  }
  g.sway = 0;
};
const tree_palm: Builder = (g, _gl, r, P, lod) => {
  g.sway = 0.12;
  let m = I;
  const segs = lod ? 4 : 7, bend = range(r, 0.06, 0.12) * (r() < 0.5 ? -1 : 1);
  for (let i = 0; i < segs; i++) {
    g.frustum(m, 7 - i * 0.5, 6.5 - i * 0.5, 24, 6, mul(C(P.trunk), 0.9 + (i % 2) * 0.12));
    m = tmul(m, tf(0, 24, 0, 0, 0, bend));
  }
  g.sway = 0.9;
  const n = lod ? 5 : 8;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const leaf = tmul(m, tf(0, 0, 0, 0, a, 1.15 + r() * 0.3));
    g.blade(leaf, 18, range(r, 60, 80), C(P.leaf), C(P.leaf2), 18);
  }
  if (!lod) for (let i = 0; i < 3; i++) g.blob(tmul(m, tf(range(r, -6, 6), -4, range(r, -6, 6))), 5, 5, 5, 5, C('#6a4a22'));
  g.sway = 0;
};
const tree_mushroom: Builder = (g, gl, r, P, lod) => {
  g.frustum(I, 14, 10, 90, lod ? 6 : 9, C('#e8dcc8'));
  g.sway = 0.2;
  g.blob(tf(0, 100, 0), 50, 24, 50, lod ? 6 : 10, C(P.accent), 0.08, mul(C(P.accent), 0.6), true);
  if (!lod) for (let i = 0; i < 7; i++) { const a = r() * 6.28, d = range(r, 10, 38); gl.blob(tf(Math.cos(a) * d, 116 - d * 0.25, Math.sin(a) * d), 5, 3, 5, 4, C('#fff4d0')); }
  g.sway = 0;
};
const bush: Builder = (g, _gl, r, P, lod) => {
  g.sway = 0.35;
  const n = lod ? 2 : 4;
  for (let i = 0; i < n; i++) {
    const rad = range(r, 16, 24), x = range(r, -18, 18);
    const col = mix(C(P.leaf), C(P.leaf2), r());
    g.blob(tf(x, rad * 0.55, range(r, -10, 10)), rad, rad * 0.8, rad, lod ? 5 : 6, col, 0.25, mul(col, 0.6), true);
  }
  g.sway = 0;
};
const bush_flower: Builder = (g, gl, r, P, lod) => {
  bush(g, gl, r, P, lod, g);
  if (lod) return;
  g.sway = 0.4;
  for (let i = 0; i < 9; i++) { const a = r() * 6.28; g.blob(tf(Math.cos(a) * range(r, 6, 22), range(r, 22, 34), Math.sin(a) * 14), 3.5, 3, 3.5, 4, C(r() < 0.5 ? P.accent : P.accent2), 0.1); }
  g.sway = 0;
};
const fern: Builder = (g, _gl, r, P, lod) => {
  g.sway = 0.9;
  const n = lod ? 5 : 9;
  for (let i = 0; i < n; i++) g.blade(tf(0, 0, 0, range(r, 0.5, 1.1), (i / n) * 6.28 + r() * 0.3), 10, range(r, 28, 40), C(P.leaf), C(P.leaf2), 10);
  g.sway = 0;
};
const grass: Builder = (g, _gl, r, P, lod) => {
  g.sway = 1;
  g.jitter = 0.15;
  const n = lod ? 4 : 8;
  for (let i = 0; i < n; i++) g.blade(tf(range(r, -9, 9), 0, range(r, -9, 9), range(r, -0.3, 0.3), r() * 6.28), range(r, 3, 5), range(r, 9, 16), mul(C(P.leaf), 0.85), C(P.leaf2), range(r, -3, 3));
  g.jitter = 0.07;
  g.sway = 0;
};
const flowers: Builder = (g, gl, r, P, lod) => {
  grass(g, gl, r, P, lod, g);
  g.sway = 1;
  for (let i = 0; i < 3; i++) {
    const x = range(r, -8, 8), z = range(r, -8, 8), h = range(r, 10, 16);
    g.blade(tf(x, 0, z, 0, r() * 6), 1.6, h, C(P.leaf));
    g.blob(tf(x, h, z), 2.6, 2, 2.6, 4, C([P.accent, P.accent2, '#ffffff', '#8ab0ff'][Math.floor(r() * 4)]), 0.1);
  }
  g.sway = 0;
};
const reeds: Builder = (g, _gl, r, P, lod) => {
  g.sway = 1;
  const n = lod ? 4 : 8;
  for (let i = 0; i < n; i++) {
    const x = range(r, -10, 10), z = range(r, -10, 10), h = range(r, 34, 52);
    g.blade(tf(x, 0, z, range(r, -0.15, 0.15), r() * 6), 3, h, C(P.leaf), C(P.leaf2), range(r, -4, 4));
    if (i % 3 === 0) g.frustum(tf(x, h * 0.72, z), 2.4, 2.4, 9, 4, C('#6a4a2a'), undefined, true);
  }
  g.sway = 0;
};
const shrooms = (glow: boolean): Builder => (g, gl, r, P, lod) => {
  const n = lod ? 2 : 3;
  for (let i = 0; i < n; i++) {
    const x = range(r, -10, 10), z = range(r, -8, 8), h = range(r, 8, 18) * (glow ? 1.4 : 1), cr = h * 0.6;
    g.frustum(tf(x, 0, z, 0, 0, range(r, -0.2, 0.2)), 2.4, 1.8, h, 5, C('#e8e0d0'));
    (glow ? gl : g).blob(tf(x, h, z), cr, cr * 0.5, cr, 6, C(glow ? P.glow : P.accent), 0.1, undefined, true);
  }
};

// ───────────────────────── pedras e minerais ─────────────────────────

const rock: Builder = (g, _gl, r, P, lod) => {
  const n = lod ? 1 : 2;
  for (let i = 0; i < n; i++) {
    const s = i ? 0.55 : 1, x = i ? range(r, 10, 18) * (r() < 0.5 ? -1 : 1) : 0;
    g.blob(tf(x, 10 * s, 0, r(), r() * 6, r() * 0.3), 22 * s, 16 * s, 19 * s, lod ? 4 : 6, mix(C(P.rock), C(P.stone), r() * 0.4), 0.32, mul(C(P.rock), 0.65), true);
  }
  if (P.snow) g.blob(tf(0, 18, 0), 16, 6, 14, 5, C(P.snow), 0.2, undefined, true);
};
const boulder: Builder = (g, _gl, r, P, lod) => {
  g.blob(tf(0, 28, 0, 0, r() * 6), 45, 36, 40, lod ? 5 : 8, mix(C(P.rock), C(P.stone), 0.2), 0.28, mul(C(P.rock), 0.6), true);
  g.blob(tf(range(r, -10, 10), 54, 0), 30, 12, 26, lod ? 4 : 6, C(P.snow ?? P.moss), 0.25, undefined, true);
};
const rock_spire: Builder = (g, _gl, r, P, lod) => {
  g.frustum(tf(0, 0, 0, 0, r() * 6, (r() - 0.5) * 0.15), 26, 4, 140, 5, C(P.rock), C(P.stone), true, 0.4);
  g.blob(tf(0, 8, 0), 30, 14, 28, lod ? 4 : 6, mul(C(P.rock), 0.8), 0.3, undefined, true);
};
const stalagmite: Builder = (g, _gl, r, P, lod) => {
  g.frustum(tf(0, 0, 0, 0, r() * 6, (r() - 0.5) * 0.12), 18, 0, 110 * range(r, 0.7, 1), lod ? 5 : 7, C(P.rock), C(P.stone), true, 0.3);
  if (!lod) g.frustum(tf(range(r, 12, 18), 0, 4), 9, 0, 46, 5, C(P.rock), C(P.stone), true, 0.3);
};
const crystalCluster = (g: Geo, gl: Geo, r: Rng, P: KitPalette, lod: 0 | 1, h: number, col: string, hang = false) => {
  const n = lod ? 2 : 4;
  for (let i = 0; i < n; i++) {
    const m = tf(range(r, -8, 8), 0, range(r, -6, 6), (hang ? Math.PI : 0) + range(r, -0.5, 0.5), r() * 6, range(r, -0.5, 0.5));
    gl.crystal(m, range(r, 5, 9) * (i ? 0.7 : 1), h * (i ? range(r, 0.45, 0.75) : 1), mix(C(col), C('#ffffff'), 0.15), C('#ffffff'));
  }
  if (!hang) g.blob(tf(0, 3, 0), 16, 7, 14, 5, C(P.rock), 0.3, undefined, true);
};
const crystal: Builder = (g, gl, r, P, lod) => crystalCluster(g, gl, r, P, lod, 60, P.glow);
const ice_shard: Builder = (g, gl, r, P, lod) => crystalCluster(g, gl, r, P, lod, 70, '#bfe8ff');
const lava_rock: Builder = (g, gl, r, P, lod) => {
  g.blob(tf(0, 12, 0, r(), r() * 6), 24, 16, 20, lod ? 4 : 6, C(P.dark), 0.3, undefined, true);
  if (!lod) for (let i = 0; i < 4; i++) gl.box(tf(range(r, -12, 12), range(r, 16, 24), range(r, -8, 8), r(), r() * 6, r()), range(r, 8, 16), 1.6, 2, C(P.accent2));
  gl.blob(tf(0, 26, 0), 8, 3, 7, 4, C(P.accent));
};
const snow_mound: Builder = (g, _gl, _r, P, lod) => {
  g.blob(tf(0, 4, 0), 34, 16, 28, lod ? 5 : 7, C(P.snow ?? '#ffffff'), 0.15, C('#c8d8f0'), true);
};

// ───────────────────────── construções pequenas ─────────────────────────

const column: Builder = (g, _gl, r, P, lod) => {
  g.box(I, 34, 10, 34, C(P.stone));
  g.frustum(tf(0, 10, 0), 11, 10, 126, lod ? 6 : 10, C(P.stone), C(P.wall));
  g.box(tf(0, 136, 0), 36, 12, 36, C(P.stone), C(P.wall));
  if (!lod) { g.sway = 0.6; for (let i = 0; i < 4; i++) g.blade(tf(range(r, -10, 10), range(r, 60, 130), 11, Math.PI, 0), 5, range(r, 20, 50), C(P.moss)); g.sway = 0; }
};
const column_broken: Builder = (g, _gl, r, P, lod) => {
  const h = range(r, 40, 75);
  g.box(I, 34, 10, 34, C(P.stone));
  g.frustum(tf(0, 10, 0, (r() - 0.5) * 0.12, 0, (r() - 0.5) * 0.12), 11, 10.5, h, lod ? 6 : 10, C(P.stone), C(P.wall), true, 0.08);
  g.frustum(tf(range(r, 22, 30), 9, range(r, -6, 6), 0, r(), Math.PI / 2), 10, 10, 34, lod ? 6 : 9, mul(C(P.stone), 0.9));
};
const arch: Builder = (g, _gl, r, P, lod) => {
  for (const x of [-56, 56]) g.box(tf(x, 0, 0), 26, 110, 28, C(P.stone), C(P.wall));
  const segs = lod ? 5 : 9;
  for (let i = 0; i < segs; i++) {
    const a0 = Math.PI - (i / segs) * Math.PI, a1 = Math.PI - ((i + 1) / segs) * Math.PI, am = (a0 + a1) / 2;
    const broken = !lod && i === segs - 2 && r() < 0.5;
    if (broken) continue;
    g.box(tf(Math.cos(am) * 56, 110 + Math.sin(am) * 50, 0, 0, 0, am - Math.PI / 2), 22, 26, 28, mul(C(P.stone), 0.95 + (i % 2) * 0.08));
  }
  if (!lod) { g.sway = 0.8; for (let i = 0; i < 6; i++) g.blade(tf(range(r, -60, 60), range(r, 120, 160), 14, Math.PI, 0), 6, range(r, 20, 60), C(P.moss), C(P.leaf2)); g.sway = 0; }
};
const ruin_wall: Builder = (g, _gl, r, P, lod) => {
  let x = -80;
  while (x < 80) {
    const w = range(r, 18, 34), h = range(r, 30, 92);
    g.box(tf(x + w / 2, 0, 0, 0, 0, 0), w, h, 24, mix(C(P.stone), C(P.rock), r() * 0.4), C(P.moss));
    x += w;
  }
  if (!lod) for (let i = 0; i < 4; i++) g.box(tf(range(r, -90, 90), 0, range(r, 18, 30), r(), r(), r() * 0.3), range(r, 10, 18), range(r, 6, 10), range(r, 8, 14), C(P.stone));
};
const tombstone: Builder = (g, _gl, r, P, lod) => {
  const tilt = (r() - 0.5) * 0.25, m = tf(0, 0, 0, tilt * 0.5, (r() - 0.5) * 0.6, tilt);
  g.box(m, 22, 20, 7, C(P.stone));
  g.frustum(tmul(m, tf(0, 20, -3.5, Math.PI / 2, 0, 0)), 11, 11, 7, lod ? 5 : 8, C(P.stone));
  if (!lod) { g.box(tmul(m, tf(0, 14, 3.6)), 10, 2, 0.6, C(P.dark)); g.blob(tf(0, 0, 10), 14, 4, 10, 5, C(P.moss), 0.3, undefined, true); }
};
const grave_cross: Builder = (g, _gl, r, P, _lod) => {
  const m = tf(0, 0, 0, 0, (r() - 0.5) * 0.6, (r() - 0.5) * 0.22);
  g.box(m, 6, 44, 6, C(P.stone));
  g.box(tmul(m, tf(0, 28, 0)), 24, 6, 6, C(P.stone));
  g.blob(tf(0, 0, 4), 10, 3, 8, 4, C(P.moss), 0.3, undefined, true);
};
const fence: Builder = (g, _gl, r, P, lod) => {
  const iron = P.metal !== BASE.metal || P === PALETTES.undead || P === PALETTES.castle;
  const posts = lod ? 3 : 5;
  for (let i = 0; i < posts; i++) {
    const x = -44 + (88 * i) / (posts - 1), lean = (r() - 0.5) * 0.12;
    if (iron) { g.box(tf(x, 0, 0, 0, 0, lean), 2.6, 30, 2.6, C(P.metal)); g.frustum(tf(x, 30, 0), 2.6, 0, 6, 4, C(P.metal)); }
    else g.box(tf(x, 0, 0, 0, 0, lean), 6, 28, 5, C(P.trunk), mul(C(P.trunk), 1.2));
  }
  for (const y of iron ? [8, 24] : [9, 20]) g.box(tf(0, y, 0), 92, iron ? 2 : 4, iron ? 2 : 3, C(iron ? P.metal : P.trunk));
};
const lantern: Builder = (g, gl, _r, P, lod) => {
  g.frustum(I, 3, 2.4, 54, lod ? 4 : 6, C(P.metal));
  g.box(tf(4, 50, 0), 10, 2, 2, C(P.metal));
  g.box(tf(8, 38, 0), 9, 2, 9, C(P.metal));
  g.box(tf(8, 50, 0), 11, 2, 11, C(P.metal));
  gl.blob(tf(8, 44, 0), 4, 6, 4, 5, C(P.glow));
};
const brazier: Builder = (g, gl, r, P, lod) => {
  for (let i = 0; i < 3; i++) g.frustum(tf(Math.cos(i * 2.09) * 7, 0, Math.sin(i * 2.09) * 7, 0, 0, Math.cos(i * 2.09) * 0.25), 1.8, 1.8, 30, 4, C(P.metal));
  g.frustum(tf(0, 28, 0), 7, 14, 10, lod ? 6 : 9, C(P.metal), mul(C(P.metal), 1.2), false);
  gl.sway = 1;
  const n = lod ? 3 : 6;
  for (let i = 0; i < n; i++) gl.blade(tf(range(r, -6, 6), 34, range(r, -5, 5), 0, (i / n) * 3.14), range(r, 6, 10), range(r, 12, 22), C(i % 2 ? P.glow : P.accent2), C('#fff4c0'));
  gl.sway = 0;
};
const bones: Builder = (g, _gl, r, P, lod) => {
  const n = lod ? 2 : 4;
  for (let i = 0; i < n; i++) g.frustum(tf(range(r, -10, 10), 1.5, range(r, -8, 8), 0, r() * 6, Math.PI / 2), 1.6, 1.6, range(r, 12, 20), 4, C(P.bone));
  g.blob(tf(range(r, -6, 6), 4, 0), 5, 4.5, 5, lod ? 4 : 6, C(P.bone), 0.1);
};
const statue: Builder = (g, _gl, _r, P, lod) => {
  g.box(I, 40, 22, 36, C(P.stone));
  g.box(tf(0, 22, 0), 30, 6, 28, mul(C(P.stone), 1.08));
  const s = C(P.stone);
  g.frustum(tf(0, 28, 0), 10, 7, 40, lod ? 5 : 7, s);
  g.blob(tf(0, 76, 0), 8, 9, 8, lod ? 4 : 6, s, 0.05);
  g.frustum(tf(-10, 62, 0, 0, 0, 0.6), 3, 2.4, 24, 4, s);
  g.frustum(tf(10, 62, 0, 0, 0, -1.9), 3, 2.4, 22, 4, s);
  if (!lod) g.frustum(tf(-22, 70, 0, 0, 0, 0.1), 1.4, 1.4, 34, 4, C(P.metal));
};
const banner: Builder = (g, gl, _r, P, _lod) => {
  g.frustum(I, 2.4, 2, 120, 5, C(P.metal));
  g.box(tf(12, 112, 0), 28, 2.4, 2.4, C(P.metal));
  g.sway = 0.6;
  const col = C(P.cloth);
  g.blade(tf(14, 112, 0, Math.PI, 0), 24, 60, col, mul(col, 0.7));
  g.sway = 0;
  gl.blob(tf(14, 84, 1.5), 4, 4, 1, 4, C(P.glow));
};

// ───────────────────────── embaixo das plataformas (crescem para baixo) ─────────────────────────

const DOWN = Math.PI;
const root: Builder = (g, _gl, r, P, lod) => {
  g.sway = 0.4;
  const n = lod ? 1 : 3;
  for (let i = 0; i < n; i++) {
    let m = tf(range(r, -8, 8), 0, range(r, -6, 6), DOWN, r() * 6, range(r, -0.3, 0.3));
    let rr = 3;
    for (let k = 0; k < 3; k++) { g.frustum(m, rr, rr * 0.7, 12, 4, C(P.trunk)); m = tmul(m, tf(0, 12, 0, 0, 0, range(r, -0.5, 0.5))); rr *= 0.7; }
  }
  g.sway = 0;
};
const icicle: Builder = (_g, gl, r, _P, lod) => {
  const n = lod ? 1 : 3;
  for (let i = 0; i < n; i++) gl.frustum(tf(range(r, -6, 6), 0, range(r, -4, 4), DOWN), range(r, 2.5, 4.5), 0, range(r, 14, 34), 5, C('#d8f0ff'));
};
const stalactite: Builder = (g, _gl, r, P, lod) => {
  g.frustum(tf(0, 0, 0, DOWN, r() * 6), range(r, 6, 9), 0, range(r, 26, 40), lod ? 4 : 6, C(P.rock), C(P.stone), true, 0.3);
  if (!lod) g.frustum(tf(range(r, 6, 9), 0, 2, DOWN), 4, 0, range(r, 12, 20), 4, C(P.rock));
};
const chain: Builder = (g, _gl, _r, P, lod) => {
  g.sway = 0.5;
  const n = lod ? 4 : 8;
  for (let i = 0; i < n; i++) g.box(tf(0, -i * 5.5 - 5, 0, 0, i % 2 ? Math.PI / 2 : 0), 4, 5, 1.4, C(P.metal));
  g.sway = 0;
};
const vine: Builder = (g, _gl, r, P, lod) => {
  g.sway = 1;
  const n = lod ? 1 : 3;
  for (let i = 0; i < n; i++) {
    const x = range(r, -8, 8), len = range(r, 26, 50);
    g.blade(tf(x, 0, range(r, -4, 4), DOWN, r() * 6), 3, len, C(P.leaf), C(P.leaf2));
    if (!lod) for (let k = 0; k < 3; k++) g.blob(tf(x, -len * (0.3 + k * 0.25), 0), 3, 2, 3, 4, C(P.leaf2), 0.2);
  }
  g.sway = 0;
};
const crystal_under: Builder = (g, gl, r, P, lod) => crystalCluster(g, gl, r, P, lod, 26, P.glow, true);

// ───────────────────────── construções de fundo (marcos) ─────────────────────────

function windows(gl: Geo, r: Rng, P: KitPalette, m: M34, w: number, y0: number, y1: number, z: number, n: number): void {
  for (let i = 0; i < n; i++) if (r() < 0.7) gl.box(tmul(m, tf(range(r, -w / 2 + 6, w / 2 - 6), range(r, y0, y1), z)), 6, 10, 1, C(P.glow));
}
const towerBody = (g: Geo, gl: Geo, r: Rng, P: KitPalette, lod: 0 | 1, x: number, z: number, rad: number, h: number, roof: boolean) => {
  const m = tf(x, 0, z);
  g.frustum(m, rad, rad * 0.92, h, lod ? 6 : 10, C(P.wall), C(P.stone));
  if (roof) g.frustum(tmul(m, tf(0, h, 0)), rad * 1.2, 0, rad * 2.2, lod ? 6 : 10, C(P.roof), mul(C(P.roof), 1.2));
  else for (let i = 0; i < (lod ? 4 : 8); i++) { const a = (i / (lod ? 4 : 8)) * 6.28; g.box(tmul(m, tf(Math.cos(a) * rad, h, Math.sin(a) * rad)), rad * 0.4, rad * 0.35, rad * 0.4, C(P.stone)); }
  for (let k = 0; k < 3; k++) { const a = r() * 1.2 - 0.6; gl.box(tmul(m, tf(Math.sin(a) * rad, h * range(r, 0.35, 0.85), Math.cos(a) * rad, 0, a)), rad * 0.18, rad * 0.3, 1, C(P.glow)); }
};
const castle: Builder = (g, gl, r, P, lod) => {
  g.box(tf(0, 0, -40), 260, 330, 160, C(P.wall), C(P.stone));
  windows(gl, r, P, tf(0, 0, 40), 240, 80, 300, 0, 10);
  for (let i = 0; i < 12; i++) g.box(tf(-120 + i * 22, 330, 40), 12, 18, 12, C(P.stone));
  towerBody(g, gl, r, P, lod, 0, -40, 50, 520, true);
  for (const [x, z, h] of [[-190, 30, 380], [190, 30, 400], [-140, -110, 450], [150, -110, 430]]) towerBody(g, gl, r, P, lod, x, z, 38, h * range(r, 0.85, 1.1), r() < 0.7);
  g.box(tf(-95, 0, 60), 150, 160, 24, C(P.wall), C(P.stone));
  g.box(tf(95, 0, 60), 150, 160, 24, C(P.wall), C(P.stone));
  gl.box(tf(0, 0, 73), 34, 50, 1, C(P.glow));
};
const tower: Builder = (g, gl, r, P, lod) => {
  towerBody(g, gl, r, P, lod, 0, 0, 52, range(r, 380, 460), r() < 0.75);
  if (!lod) { g.sway = 0.7; g.blade(tf(0, 520, 0, 0, 0, 0), 2, 40, C(P.metal)); g.blade(tf(0, 548, 0, 0, 0, 1.4), 22, 34, C(P.cloth)); g.sway = 0; }
};
const ruin_tower: Builder = (g, _gl, r, P, lod) => {
  const h = range(r, 240, 340);
  g.frustum(I, 60, 54, h, lod ? 7 : 12, C(P.stone), C(P.wall), false, 0.05);
  const n = lod ? 5 : 10;
  for (let i = 0; i < n; i++) { const a = (i / n) * 6.28; g.box(tf(Math.cos(a) * 55, h - 4, Math.sin(a) * 55, 0, -a), 30, range(r, 10, 60), 14, C(P.stone)); }
  for (let i = 0; i < 5; i++) g.box(tf(range(r, -100, 100), 0, range(r, 40, 90), r(), r(), r()), range(r, 16, 34), range(r, 12, 22), range(r, 14, 26), C(P.stone));
  if (!lod) { g.sway = 0.7; for (let i = 0; i < 10; i++) { const a = range(r, -0.9, 0.9); g.blade(tf(Math.sin(a) * 58, range(r, h * 0.4, h), Math.cos(a) * 58, Math.PI, a), 8, range(r, 40, 110), C(P.moss), C(P.leaf2)); } g.sway = 0; }
};
const house: Builder = (g, gl, r, P, lod) => {
  const w = range(r, 120, 160), d = 110, h = range(r, 80, 100);
  g.box(I, w, h, d, C(P.wall), C(P.wall));
  if (!lod) for (const x of [-w / 2, w / 2]) g.box(tf(x, 0, d / 2), 8, h, 8, C(P.trunk));
  // telhado: prisma
  const rh = 60, o = 12, y = h;
  const a = [-w / 2 - o, y, d / 2 + o], b = [w / 2 + o, y, d / 2 + o], c = [w / 2 + o, y + rh, 0], dd = [-w / 2 - o, y + rh, 0];
  const e = [-w / 2 - o, y, -d / 2 - o], f = [w / 2 + o, y, -d / 2 - o];
  g.quadF(a, b, c, dd, C(P.roof));
  g.quadF(f, e, dd, c, mul(C(P.roof), 0.8));
  g.tri(b, f, c, C(P.wall), 0.85);
  g.tri(e, a, dd, C(P.wall), 0.85);
  g.box(tf(w * 0.25, y + 20, -10), 16, 60, 16, C(P.stone));
  gl.box(tf(-w * 0.2, 30, d / 2 + 1), 18, 22, 1, C(P.glow));
  gl.box(tf(w * 0.22, 30, d / 2 + 1), 18, 22, 1, C(P.glow));
  g.box(tf(0, 0, d / 2 + 0.5), 22, 44, 1, C(P.trunk));
};
const windmill: Builder = (g, gl, _r, P, lod, rot) => {
  g.frustum(I, 50, 32, 220, lod ? 6 : 10, C(P.wall), C(P.stone));
  g.frustum(tf(0, 220, 0), 38, 0, 50, lod ? 6 : 10, C(P.roof));
  gl.box(tf(0, 60, 48), 12, 20, 1, C(P.glow));
  gl.box(tf(0, 140, 40), 10, 16, 1, C(P.glow));
  // pás (giram em volta do cubo)
  for (let i = 0; i < 4; i++) {
    const m = tf(0, 0, 0, 0, 0, (i * Math.PI) / 2);
    rot.box(tmul(m, tf(0, 0, 0)), 6, 130, 4, C(P.trunk));
    rot.box(tmul(m, tf(12, 30, 0)), 22, 100, 1.5, C('#e8e0d0'));
  }
  rot.blob(I, 10, 10, 10, 6, C(P.trunk));
  return [0, 200, 48];
};
const pyramid: Builder = (g, gl, _r, P, lod) => {
  const steps = lod ? 4 : 9;
  for (let i = 0; i < steps; i++) {
    const k = i / steps, s = 700 * (1 - k), h = 440 / steps;
    g.frustum(tf(0, i * h, 0, 0, Math.PI / 4), s * 0.707, s * 0.707 * (1 - 1 / steps) * 1.02, h + 1, 4, mix(C(P.stone), C(P.wall), k * 0.3), undefined, true);
  }
  gl.box(tf(0, 0, 250), 40, 60, 1, C(P.glow));
};
const obelisk: Builder = (g, gl, r, P, lod) => {
  g.box(I, 80, 20, 80, C(P.stone));
  g.frustum(tf(0, 20, 0, 0, Math.PI / 4), 30, 20, 300, 4, C(P.stone), C(P.wall));
  g.frustum(tf(0, 320, 0, 0, Math.PI / 4), 20, 0, 40, 4, C(P.wall));
  gl.blob(tf(0, 345, 0), 10, 10, 10, 5, C(P.glow));
  if (!lod) for (let i = 0; i < 4; i++) gl.box(tf(0, range(r, 80, 280), 21, 0, 0, 0), 6, 18, 1, C(P.glow));
};
const temple: Builder = (g, gl, r, P, lod) => {
  for (let i = 0; i < 3; i++) g.box(tf(0, i * 14, 0), 420 - i * 30, 14, 240 - i * 30, C(P.stone), C(P.wall));
  const n = lod ? 4 : 6;
  for (let i = 0; i < n; i++) {
    const x = -150 + (300 * i) / (n - 1);
    if (r() < 0.2) { g.frustum(tf(x, 42, 70), 14, 13, range(r, 40, 120), 8, C(P.wall)); continue; }
    g.frustum(tf(x, 42, 70), 14, 13, 190, lod ? 6 : 10, C(P.wall));
    g.frustum(tf(x, 42, -70), 14, 13, 190, lod ? 6 : 10, C(P.wall));
  }
  g.box(tf(0, 232, 0), 350, 22, 190, C(P.stone));
  const a = [-180, 254, 100], b = [180, 254, 100], c = [0, 300, 100];
  g.tri(a, b, c, C(P.stone));
  g.quadF([-180, 254, -100], [-180, 254, 100], [0, 300, 100], [0, 300, -100], mul(C(P.roof), 0.9));
  g.quadF([180, 254, 100], [180, 254, -100], [0, 300, -100], [0, 300, 100], C(P.roof));
  gl.box(tf(0, 42, -20), 40, 90, 1, C(P.glow));
};
const mausoleum: Builder = (g, gl, _r, P, lod) => {
  g.box(I, 240, 16, 180, C(P.stone));
  g.box(tf(0, 16, -10), 180, 150, 140, C(P.wall), C(P.stone));
  for (const x of [-80, -40, 40, 80]) g.frustum(tf(x, 16, 70), 9, 8, 140, lod ? 5 : 8, C(P.stone));
  g.box(tf(0, 156, 20), 210, 16, 120, C(P.stone));
  g.frustum(tf(0, 172, -10, 0, Math.PI / 4), 110, 0, 90, 4, C(P.roof));
  gl.box(tf(0, 16, 61), 36, 70, 1, C(P.glow));
  gl.blob(tf(0, 120, 61), 8, 8, 2, 5, C(P.glow));
  g.box(tf(0, 262, -10), 6, 30, 6, C(P.stone));
  g.box(tf(0, 280, -10), 22, 6, 6, C(P.stone));
};
const float_isle: Builder = (g, _gl, r, P, lod) => {
  // ilha: topo de grama, rocha em cone invertido e raízes penduradas
  g.frustum(tf(0, -6, 0), 230, 220, 8, lod ? 9 : 16, C(P.leaf), C(P.leaf2), true, 0.12);
  g.frustum(tf(0, -6, 0, Math.PI), 226, 40, 120, lod ? 8 : 14, C(P.rock), mul(C(P.rock), 0.8), false, 0.25);
  g.frustum(tf(0, -120, 0, Math.PI), 60, 0, range(r, 120, 220), lod ? 6 : 10, mul(C(P.rock), 0.75), undefined, false, 0.3);
  if (!lod) {
    g.sway = 0.6;
    for (let i = 0; i < 14; i++) { const a = r() * 6.28, d = range(r, 120, 215); g.blade(tf(Math.cos(a) * d, -10, Math.sin(a) * d, Math.PI, a), 6, range(r, 30, 90), C(P.trunk), C(P.leaf)); }
    g.sway = 0;
    for (let i = 0; i < 5; i++) { const a = r() * 6.28, d = range(r, 40, 160); g.blob(tf(Math.cos(a) * d, 4, Math.sin(a) * d), 18, 12, 16, 5, C(P.stone), 0.3, undefined, true); }
  }
};
const crystal_spire: Builder = (g, gl, r, P, lod) => {
  g.blob(tf(0, 20, 0), 90, 40, 80, lod ? 5 : 8, C(P.rock), 0.3, undefined, true);
  const n = lod ? 3 : 7;
  for (let i = 0; i < n; i++) {
    const m = tf(range(r, -50, 50), 10, range(r, -40, 40), range(r, -0.35, 0.35), r() * 6, range(r, -0.35, 0.35));
    gl.crystal(m, range(r, 20, 34) * (i ? 0.7 : 1), (i ? range(r, 160, 320) : 500), mix(C(P.glow), C('#ffffff'), 0.1), C('#ffffff'));
  }
};
const giant_tree: Builder = (g, gl, r, P, lod) => {
  g.sway = 0.03;
  g.frustum(I, 70, 44, 380, lod ? 7 : 12, C(P.trunk), undefined, false, 0.1);
  for (let i = 0; i < (lod ? 3 : 6); i++) g.frustum(tf(0, 6, 0, 0, i * 1.05, 1.25), 26, 8, 120, 6, mul(C(P.trunk), 0.9));
  g.sway = 0.08;
  for (let i = 0; i < (lod ? 2 : 4); i++) g.frustum(tf(0, 300, 0, 0, i * 1.6 + r(), range(r, 0.6, 1)), 18, 6, 220, 5, C(P.trunk));
  canopy(g, r, P, lod, 0, 560, 230, lod ? 4 : 8);
  if (!lod) for (let i = 0; i < 12; i++) { const a = r() * 6.28; gl.blob(tf(Math.cos(a) * range(r, 60, 240), range(r, 440, 700), Math.sin(a) * 160), 4, 4, 4, 4, C(P.glow)); }
};
const volcano_cone: Builder = (g, gl, r, P, lod) => {
  g.frustum(I, 1300, 230, 1500, lod ? 10 : 18, C(P.rock), mul(C(P.rock), 1.2), false, 0.18);
  g.frustum(tf(0, 1500, 0), 230, 190, 30, 14, C(P.dark), undefined, false, 0.1);
  gl.frustum(tf(0, 1490, 0), 200, 200, 2, 14, C(P.accent2), undefined, true);
  // rios de lava descendo
  for (let i = 0; i < (lod ? 3 : 6); i++) {
    const a = range(r, -1.1, 1.1) + Math.PI / 2;
    for (let k = 0; k < 5; k++) {
      const t0 = k / 5, rr = 230 + (1300 - 230) * t0;
      gl.box(tf(Math.cos(a) * rr, 1500 * (1 - t0) - 150, Math.sin(a) * rr, 0.68, -a + Math.PI / 2, (r() - 0.5) * 0.3), range(r, 14, 26), 300, 4, C(k < 2 ? P.accent2 : P.accent));
    }
  }
};

const BUILDERS: Record<KitType, Builder> = {
  tree_oak, tree_birch, tree_pine, tree_pine_snow, tree_dead, tree_willow, tree_palm, tree_mushroom, tree_blossom,
  bush, bush_flower, fern, reeds, cactus: (g, gl, r, P, lod) => {
    const h = range(r, 60, 84), col = C(P.moss);
    g.frustum(I, 9, 8, h, lod ? 6 : 8, col, mul(col, 1.15));
    g.blob(tf(0, h, 0), 8, 6, 8, 5, mul(col, 1.1));
    for (const s of [-1, 1]) {
      if (r() < 0.25) continue;
      const y = range(r, 20, h * 0.6), len = range(r, 18, 34);
      g.frustum(tf(s * 6, y, 0, 0, 0, -s * Math.PI / 2), 5, 5, 14, 6, col);
      g.frustum(tf(s * 19, y - 1, 0), 5, 4.5, len, 6, col);
    }
    if (!lod && r() < 0.6) gl.blob(tf(0, h + 5, 0), 4, 3, 4, 4, C(P.accent));
  },
  grass, flowers, mushrooms: shrooms(false), glow_shroom: shrooms(true),
  rock, boulder, rock_spire, stalagmite, crystal, ice_shard, lava_rock, snow_mound,
  column, column_broken, arch, ruin_wall, tombstone, grave_cross, fence, lantern, brazier, bones, statue, banner,
  root, icicle, stalactite, chain, vine, crystal_under,
  castle, tower, ruin_tower, house, windmill, pyramid, obelisk, temple, mausoleum, float_isle, crystal_spire, giant_tree, volcano_cone,
};

/** Monta uma peça (variação v, nível de detalhe lod) com a paleta da região (só os dados da geometria). */
export function buildKit(type: KitType, env: SceneryTheme, v: number, lod: 0 | 1, bake: Bake | null = null): KitParts {
  const P = PALETTES[env] ?? PALETTES.forest;
  const r = rng(0x9e37 + v * 7919 + type.length * 131 + type.charCodeAt(0) * 17 + type.charCodeAt(type.length - 1));
  const g = new Geo(r), gl = new Geo(r), rot = new Geo(r);
  gl.jitter = 0.03;
  const hub = BUILDERS[type](g, gl, r, P, lod, rot) ?? null;
  return {
    lit: g.count ? g.arrays({ bake }) : null,
    glow: gl.count ? gl.arrays({ ao: false }) : null,
    rotor: rot.count ? rot.arrays({ bake }) : null,
    hub,
  };
}
