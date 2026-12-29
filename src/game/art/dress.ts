// Roupa do Guerreiro: cada peça equipada é pintada no próprio corpo, quadro a quadro, com as cores dela
// (regiões e tons de src/data/dress.json, gerado por tools/dress.py). O quadro vestido fica guardado: só é montado
// na primeira vez que aparece com aquela combinação de peças.
import DATA from '../../data/dress.json';
import { spriteSource } from '../../engine/sprites';

interface DressFrame { w: number; h: number; body: number[]; hood: number[]; head: [number, number]; neck: [number, number] }
const D = DATA as unknown as { regions: string[]; tones: number; frames: DressFrame[]; ramps: Record<string, [string, string]>;
  /** Maga e Assassino: um capuz só (a cabeça não muda) e o lugar dele em cada quadro */
  heads: Record<string, { w: number; h: number; hood: number[]; at: [number, number][]; gloves: number[][]; head: [number, number] }>;
};

/** Peças de roupa do corpo (nome do desenho de cada uma) e o capuz/elmo. */
export interface Outfit { armor?: string; arms?: string; pants?: string; boots?: string; hood?: string }

type RGB = [number, number, number];
/** capuzes e elmos clássicos: 5 tons do tecido/metal, 5 do enfeite e o que vai em cima */
const HOODS: Record<string, { ramp: [string, string]; top?: 'tip' | 'horns' | 'crown' }> = {
  cloth_hood: { ramp: ['1c1030' + '3d2563' + '5c3a8c' + '7d54b4' + 'a67fd6', '4a2208' + '9a4a12' + 'd9771f' + 'f29a3c' + 'ffc878'], top: 'tip' },
  iron_helm: { ramp: ['171b24' + '3f4858' + '69768a' + '98a6b8' + 'd5dee8', '3a2708' + '7a5a18' + 'ab8428' + 'd2ab48' + 'f2d888'] },
  horned_helm: { ramp: ['191a1c' + '45484a' + '6e7370' + '9ca19a' + 'd8dbcf', '2c2a0a' + '5e5a1c' + '8c8630' + 'b8b04c' + 'e2da86'], top: 'horns' },
  crown_helm: { ramp: ['4a4660' + '8d88a8' + 'bdb8d2' + 'e2dff0' + 'ffffff', '4a2a06' + 'a86c14' + 'e0a52a' + 'ffd35c' + 'fff0b0'], top: 'crown' },
};
export const isHood = (icon: string): boolean => icon in HOODS;

/** 5 tons → cor do tom t (0..1), com degraus suaves (continua pixel art) */
function shade(ramp: RGB[], t: number): RGB {
  const v = Math.min(1, Math.max(0, t)) * (ramp.length - 1), i = Math.min(ramp.length - 2, Math.floor(v)), f = v - i;
  return [0, 1, 2].map((k) => Math.round(ramp[i][k] * (1 - f) + ramp[i + 1][k] * f)) as RGB;
}
const parse = (hex: string): RGB[] => Array.from({ length: hex.length / 6 }, (_, i) => [0, 2, 4].map((k) => parseInt(hex.substr(i * 6 + k, 2), 16)) as RGB);
const table = (hex: string): RGB[] => { const r = parse(hex); return Array.from({ length: D.tones }, (_, i) => shade(r, i / (D.tones - 1))); };

/** De que peça e de qual das duas cores (0 = principal, 1 = enfeite) sai cada região. */
const FROM: Record<string, [keyof Outfit, 0 | 1]> = {
  chest: ['armor', 0], shoulder: ['armor', 0], sash: ['armor', 1], belt: ['armor', 1],
  arm: ['arms', 0], hand: ['arms', 0], pants: ['pants', 0], boot: ['boots', 0], cuff: ['boots', 1], hood: ['hood', 0], hoodTrim: ['hood', 1],
};

const HORN = ['l....', 'ml...', 'mml..', 'dmml.', '.dmm.', '..dm.'];
/** ponta do capuz de pano, caída para trás */
const TIP = ['...kkkkk.', '.kkmmmllk', 'kdmmmmmll', 'kddmmmmmm', 'kdddmmmmm', '.kddkdmmm', '..kk.kddm', '......kkd'];
const CROWN = ['.l..l..l.', '.l..l..l.', 'mllmllmlm', 'mmmmmmmmm', 'dmmdmmdmm'];

const cache = new Map<string, HTMLCanvasElement>();
/** quadros guardados: o corpo tem 56; o limite cobre algumas trocas de peça sem acumular memória */
const LIMIT = 240;

/** Quadro `fi` do corpo já vestido (mesmo tamanho do quadro). Nulo enquanto a prancha não carregou. */
export function dressedFrame(body: string, fi: number, o: Outfit, white = false): HTMLCanvasElement | null {
  const key = `${body}|${fi}|${o.armor ?? ''}|${o.arms ?? ''}|${o.pants ?? ''}|${o.boots ?? ''}|${o.hood ?? ''}|${white ? 1 : 0}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const F = D.frames[fi], src = spriteSource(body, fi);
  if (!F || !src) return null;
  const c = document.createElement('canvas');
  c.width = F.w; c.height = F.h;
  const g = c.getContext('2d');
  if (!g) return null;
  g.drawImage(src.img, src.x, src.y, src.w, src.h, 0, 0, F.w, F.h);
  if (white) {
    const from = dressedFrame(body, fi, o);
    if (from) { g.clearRect(0, 0, F.w, F.h); g.drawImage(from, 0, 0); }
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, F.w, F.h);
  } else {
    const im = g.getImageData(0, 0, F.w, F.h);
    const colors = D.regions.map((name) => {
      const [slot, side] = FROM[name], icon = o[slot];
      const ramp = !icon ? undefined : slot === 'hood' ? HOODS[icon]?.ramp : D.ramps[icon];
      return ramp ? table(ramp[side]) : null;
    });
    const paint = (runs: number[], solid: boolean) => {
      let at = 0;
      for (let i = 0; i < runs.length; i += 2) {
        const n = runs[i], v = runs[i + 1];
        const ramp = v ? colors[Math.floor((v - v % D.tones) / D.tones) - 1] : null;
        if (ramp) {
          const [r, gr, b] = ramp[v % D.tones];
          for (let k = at; k < at + n; k++) {
            im.data[k * 4] = r; im.data[k * 4 + 1] = gr; im.data[k * 4 + 2] = b;
            if (solid) im.data[k * 4 + 3] = 255;
          }
        }
        at += n;
      }
    };
    paint(F.body, false);
    if (o.hood) paint(F.hood, true);
    g.putImageData(im, 0, 0);
  }
  return keep(key, c);
}

function keep(key: string, c: HTMLCanvasElement): HTMLCanvasElement {
  if (cache.size >= LIMIT) cache.delete(cache.keys().next().value as string);
  cache.set(key, c);
  return c;
}
/** Cópia do desenho de uma peça, alterada por `edit` (guardada). Nula enquanto a prancha não carregou. */
function edited(key: string, name: string, edit: (d: Uint8ClampedArray, w: number, h: number) => void): HTMLCanvasElement | null {
  const hit = cache.get(key);
  if (hit) return hit;
  const src = spriteSource(name);
  if (!src) return null;
  const c = document.createElement('canvas');
  c.width = src.w; c.height = src.h;
  const g = c.getContext('2d');
  if (!g) return null;
  g.drawImage(src.img, src.x, src.y, src.w, src.h, 0, 0, src.w, src.h);
  const im = g.getImageData(0, 0, src.w, src.h);
  edit(im.data, src.w, src.h);
  g.putImageData(im, 0, 0);
  return keep(key, c);
}

/** Ícone da peça clássica que tem cores próprias (senão, nada). */
export const dyeOf = (icon: string): string | undefined => (D.ramps[icon] && !/^g[sb]_/.test(icon) ? icon : undefined);

/** Peça do set tingida com as cores de uma peça clássica (Maga e Assassino). */
export function dyedPiece(name: string, dye: string): HTMLCanvasElement | null {
  return edited(`${name}<${dye}`, name, (d) => {
    const [main, trim] = D.ramps[dye].map(table);
    for (let i = 0; i < d.length; i += 4) {
      if (!d[i + 3]) continue;
      const hi = Math.max(d[i], d[i + 1], d[i + 2]), lo = Math.min(d[i], d[i + 1], d[i + 2]);
      const t = Math.round(((0.35 * d[i] + 0.5 * d[i + 1] + 0.15 * d[i + 2]) / 255) * (D.tones - 1));
      const c = (hi > 60 && hi - lo > hi * 0.35 ? trim : main)[t];
      d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2];
    }
  });
}

/** Ícone de arma clássica pronto para a mão: preenche a parte da lâmina que ficou vazada no recorte do ícone. */
export function solidIcon(name: string): HTMLCanvasElement | null {
  return edited(`solid|${name}`, name, (d, w, h) => {
    const out = new Uint8Array(w * h), q: number[] = [];
    const visit = (x: number, y: number) => {
      const k = y * w + x;
      if (x < 0 || y < 0 || x >= w || y >= h || out[k] || d[k * 4 + 3] >= 128) return;
      out[k] = 1; q.push(k);
    };
    for (let x = 0; x < w; x++) { visit(x, 0); visit(x, h - 1); }
    for (let y = 0; y < h; y++) { visit(0, y); visit(w - 1, y); }
    while (q.length) { const k = q.pop()!, x = k % w, y = (k - x) / w; visit(x - 1, y); visit(x + 1, y); visit(x, y - 1); visit(x, y + 1); }
    for (let k = 0; k < w * h; k++) if (!out[k] && d[k * 4 + 3] < 128) { d[k * 4] = 232; d[k * 4 + 1] = 236; d[k * 4 + 2] = 244; d[k * 4 + 3] = 255; }
  });
}

/** Luvas da Maga e do Assassino, pintadas nas mãos do quadro com as cores da peça; (ox, oy) = canto do quadro. */
export function drawGloves(ctx: CanvasRenderingContext2D, body: string, cls: string, icon: string, fi: number, ox: number, oy: number, white: boolean): void {
  const runs = D.heads[cls]?.gloves[fi], ramp = D.ramps[icon], src = spriteSource(body, fi);
  if (!runs || !ramp || !src) return;
  const key = `gloves|${cls}|${fi}|${icon}|${white ? 1 : 0}`;
  let c = cache.get(key);
  if (!c) {
    c = document.createElement('canvas');
    c.width = src.w; c.height = src.h;
    const g = c.getContext('2d');
    if (!g) return;
    const main = table(ramp[0]);
    for (let i = 0, at = 0; i < runs.length; at += runs[i], i += 2) {
      if (!runs[i + 1]) continue;
      g.fillStyle = white ? '#ffffff' : `rgb(${main[runs[i + 1] % D.tones].join(',')})`;
      for (let k = at; k < at + runs[i]; k++) g.fillRect(k % src.w, Math.floor(k / src.w), 1, 1);
    }
    keep(key, c);
  }
  ctx.drawImage(c, ox, oy);
}

/** Capuz/elmo clássico na cabeça da Maga ou do Assassino; (ox, oy) = canto do quadro do corpo. */
export function drawHeadHood(ctx: CanvasRenderingContext2D, cls: string, icon: string, fi: number, ox: number, oy: number, white: boolean): void {
  const h = D.heads[cls], look = HOODS[icon];
  if (!h || !look) return;
  const key = `hood|${cls}|${icon}|${white ? 1 : 0}`;
  let c = cache.get(key);
  if (!c) {
    c = document.createElement('canvas');
    c.width = h.w; c.height = h.h;
    const g = c.getContext('2d');
    if (!g) return;
    const ramps = look.ramp.map(table), trimAt = (D.regions.indexOf('hoodTrim') + 1) * D.tones;
    for (let i = 0, at = 0; i < h.hood.length; at += h.hood[i], i += 2) {
      const v = h.hood[i + 1];
      if (!v) continue;
      g.fillStyle = white ? '#ffffff' : `rgb(${ramps[v >= trimAt ? 1 : 0][v % D.tones].join(',')})`;
      for (let k = at; k < at + h.hood[i]; k++) g.fillRect(k % h.w, Math.floor(k / h.w), 1, 1);
    }
    keep(key, c);
  }
  const [dx, dy] = h.at[fi] ?? [0, 0];
  ctx.drawImage(c, ox + dx, oy + dy);
  stampTop(ctx, icon, ox + dx + h.head[0], oy + dy + h.head[1], white);
}

/** Ponta, chifres ou coroa em cima do capuz/elmo; (ox, oy) = canto do quadro no contexto. */
export function drawHoodTop(ctx: CanvasRenderingContext2D, icon: string, fi: number, ox: number, oy: number, white: boolean): void {
  const F = D.frames[fi];
  if (F) stampTop(ctx, icon, ox + F.head[0], oy + F.head[1], white);
}
function stampTop(ctx: CanvasRenderingContext2D, icon: string, hx: number, hy: number, white: boolean): void {
  const h = HOODS[icon];
  if (!h?.top) return;
  const trim = parse(h.top === 'horns' ? '4a3a28' + '8a7454' + 'c8b48c' + 'ece0c0' + 'fffaf0' : h.ramp[1]);
  const ramp = h.top === 'tip' ? parse(h.ramp[0]) : trim;
  const tone: Record<string, RGB> = { k: ramp[0], d: ramp[1], m: ramp[2], l: ramp[3] };
  const put = (rows: string[], x: number, y: number, flip: boolean) => rows.forEach((row, j) => [...row].forEach((ch, i) => {
    if (ch === '.') return;
    ctx.fillStyle = white ? '#ffffff' : `rgb(${tone[ch].join(',')})`;
    ctx.fillRect(x + (flip ? row.length - 1 - i : i), y + j, 1, 1);
  }));
  const x = Math.round(hx), y = Math.round(hy);
  if (h.top === 'tip') put(TIP, x - 15, y + 1, false);
  else if (h.top === 'crown') put(CROWN, x - 4, y - 3, false);
  else { put(HORN, x - 11, y - 2, false); put(HORN, x + 7, y - 2, true); }
}

/** Gola da capa (meio dos ombros) no quadro. */
export const capeAnchor = (fi: number): [number, number] => D.frames[fi]?.neck ?? [0, 0];
