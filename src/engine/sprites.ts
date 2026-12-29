// Sprites em pixel art (atlas gerado por tools/build_sprites.py a partir de assets-src/).
// Enquanto a imagem não carrega, o jogo usa os desenhos vetoriais como reserva.
import atlasData from '../data/atlas.json';
import hdData from '../data/hd.json';

/** [x, y, largura, altura, âncoraX, âncoraY] no atlas */
type Frame = [number, number, number, number, number, number];

interface SpriteDef {
  /** escala para o tamanho no jogo */
  scale: number;
  /** para onde o desenho olha: 1 = direita, -1 = esquerda */
  faces: number;
  frames: Frame[];
  /** cores do céu acima de um panorama [topo, logo abaixo] */
  sky?: [string, string];
  /** 1 = prancha de cenário (public/sprites/scenery.webp) */
  sheet?: number;
}

const ATLAS = atlasData as unknown as Record<string, SpriteDef>;

let img: HTMLImageElement | null = null;
let white: HTMLCanvasElement | null = null;
let scenery: HTMLImageElement | null = null;
let powers: HTMLImageElement | null = null;
let powersWhite: HTMLCanvasElement | null = null;
let bosses: HTMLImageElement | null = null;
let bossesWhite: HTMLCanvasElement | null = null;
let itemsImg: HTMLImageElement | null = null;
let mythic: HTMLImageElement | null = null;
let mythicWhite: HTMLCanvasElement | null = null;

const sheetOf = (d: SpriteDef): HTMLImageElement | null => (d.sheet === 1 ? scenery : d.sheet === 2 ? powers : d.sheet === 3 ? bosses : d.sheet === 4 ? itemsImg : d.sheet === 5 ? mythic : img);

function whiteCopy(im: HTMLImageElement): HTMLCanvasElement | null {
  const c = document.createElement('canvas');
  c.width = im.width;
  c.height = im.height;
  const g = c.getContext('2d');
  if (!g) return null;
  g.drawImage(im, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, c.width, c.height);
  return c;
}

// ── folhas em alta resolução (tools/build_hd.py) ──
// Cada quadro tem k vezes a largura e a altura do quadro comum: tamanho no jogo, âncoras e animações não mudam. A folha
// só é baixada quando algo dela aparece; até chegar (ou se falhar), vale a comum.
interface HdPack { k: number; frames: Record<string, [number, number, number, number][]>; mask?: 1 }
interface HdSheet { state: 'loading' | 'ready' | 'failed'; img?: HTMLImageElement; mask?: HTMLImageElement }
const HD = hdData as unknown as Record<string, HdPack>;
const hdPackOf = new Map<string, string>();
for (const [pack, p] of Object.entries(HD)) for (const n of Object.keys(p.frames)) hdPackOf.set(n, pack);
const hdSheets = new Map<string, HdSheet>();
/** celular com pouca memória: só heróis, equipamentos e cenário em alta resolução */
const LITTLE_MEMORY = typeof navigator !== 'undefined' && ((navigator as { deviceMemory?: number }).deviceMemory ?? 4) <= 2;
const HEAVY = new Set(['enemies', 'bosses', 'mythic', 'fx']);

function wantHd(pack: string): HdSheet {
  let s = hdSheets.get(pack);
  if (s) return s;
  s = { state: 'loading' };
  hdSheets.set(pack, s);
  const sheet = s;
  if (typeof Image === 'undefined' || (LITTLE_MEMORY && HEAVY.has(pack))) { sheet.state = 'failed'; return sheet; }
  const load = (file: string) => new Promise<HTMLImageElement>((ok, no) => {
    const im = new Image();
    im.onload = () => ok(im);
    im.onerror = no;
    im.src = `./sprites/hd/${file}.webp`;
  });
  Promise.all([load(pack), HD[pack].mask ? load(pack + '_mask') : undefined]).then(([im, mask]) => {
    sheet.img = im; sheet.mask = mask; sheet.state = 'ready';
  }, () => { sheet.state = 'failed'; });
  return sheet;
}

interface Hd { img: HTMLImageElement; mask?: HTMLImageElement; k: number; f: [number, number, number, number] }
/** Quadro em alta resolução, se a folha já chegou (senão começa a baixar). */
function hdFrame(name: string, i: number): Hd | null {
  const pack = hdPackOf.get(name);
  if (!pack) return null;
  const s = wantHd(pack);
  return s.state === 'ready' ? { img: s.img!, mask: s.mask, k: HD[pack].k, f: HD[pack].frames[name][i] } : null;
}

/** As folhas do cenário já chegaram (ou falharam)? O fundo 3D é montado uma vez por fase e espera por elas. */
export function sceneHdSettled(): boolean {
  return ['ground', 'scene'].every((p) => wantHd(p).state !== 'loading');
}

/** Máscara das roupas do quadro em alta resolução (ver tools/build_hd.py). */
export function hdMask(name: string, frame: number): { img: HTMLImageElement; x: number; y: number; w: number; h: number } | null {
  const h = hdFrame(name, frame);
  return h?.mask ? { img: h.mask, x: h.f[0], y: h.f[1], w: h.f[2], h: h.f[3] } : null;
}

/**
 * Textura do chão em alta resolução, em potência de 2 e sem emenda: 'top' = faixa da frente com a borda recortada,
 * 'body' = recheio, 'surf' = superfície vista de cima. `blocks` = largura em blocos; `aspect` = altura/largura.
 */
export function groundTexture(name: string, part: 'top' | 'body' | 'surf'): { canvas: HTMLCanvasElement; blocks: number; aspect: number } | null {
  const h = hdFrame(`${name.replace(/_fill$/, '')}_${part}`, 0);
  if (!h) return null;
  const [x, y, w, hh] = h.f;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = part === 'top' ? 128 : 256;
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(h.img, x, y, w, hh, 0, 0, c.width, c.height);
  return { canvas: c, blocks: 3, aspect: hh / w };
}

/** Cópias brancas (piscar ao levar dano) dos quadros em alta resolução usados há pouco. */
const hdWhites = new Map<string, HTMLCanvasElement>();
function hdWhite(name: string, i: number, h: Hd): HTMLCanvasElement {
  const key = name + '|' + i;
  let c = hdWhites.get(key);
  if (!c) {
    c = document.createElement('canvas');
    c.width = h.f[2]; c.height = h.f[3];
    const g = c.getContext('2d')!;
    g.drawImage(h.img, h.f[0], h.f[1], h.f[2], h.f[3], 0, 0, h.f[2], h.f[3]);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, c.width, c.height);
    if (hdWhites.size >= 48) hdWhites.delete(hdWhites.keys().next().value as string);
    hdWhites.set(key, c);
  }
  return c;
}

/** Prancha de cenário carregada? */
export function sceneryReady(): boolean {
  return !!scenery;
}
let ready = false;

export function loadSprites(): Promise<void> {
  for (const p of ['ground', 'scene', 'gear']) wantHd(p); // sempre usadas
  const sc = new Image();
  sc.onload = () => { scenery = sc; };
  sc.src = './sprites/scenery.webp';
  const pw = new Image();
  pw.onload = () => { powers = pw; powersWhite = whiteCopy(pw); };
  pw.src = './sprites/powers.webp';
  const bs = new Image();
  bs.onload = () => { bosses = bs; bossesWhite = whiteCopy(bs); };
  bs.src = './sprites/bosses.webp';
  const it = new Image();
  it.onload = () => { itemsImg = it; };
  it.src = './sprites/items.webp';
  const my = new Image();
  my.onload = () => { mythic = my; mythicWhite = whiteCopy(my); };
  my.src = './sprites/mythic.webp';
  return new Promise((resolve) => {
    const im = new Image();
    im.onload = () => {
      img = im;
      // versão toda branca (piscar ao levar dano)
      const c = document.createElement('canvas');
      c.width = im.width;
      c.height = im.height;
      const g = c.getContext('2d');
      if (g) {
        g.drawImage(im, 0, 0);
        g.globalCompositeOperation = 'source-in';
        g.fillStyle = '#ffffff';
        g.fillRect(0, 0, c.width, c.height);
        white = c;
      }
      ready = true;
      resolve();
    };
    im.onerror = () => resolve();
    im.src = './sprites/atlas.webp';
  });
}

export function spritesReady(): boolean {
  return ready;
}

export function hasSprite(name: string | undefined): name is string {
  return !!name && !!ATLAS[name];
}

export function frameCount(name: string): number {
  return ATLAS[name]?.frames.length ?? 0;
}

/** Altura no jogo (px lógicos) do 1º quadro. */
export function spriteHeight(name: string, mul = 1): number {
  const d = ATLAS[name];
  return d ? d.frames[0][3] * d.scale * mul : 0;
}

export interface SpriteOpts {
  scale?: number;
  /** achatamento (squash & stretch) */
  sx?: number;
  sy?: number;
  rot?: number;
  alpha?: number;
  flash?: boolean;
  /** pinta faixas do corpo (fração da altura a partir do topo: [de, até, cor, força]) — roupas em camadas */
  tint?: [number, number, string, number][];
}

let tintCanvas: HTMLCanvasElement | null = null;

/** Desenha o quadro com os pés em (x, y). `facing` = 1 direita, -1 esquerda. */
export function drawSprite(ctx: CanvasRenderingContext2D, name: string, frame: number, x: number, y: number, facing: number, o: SpriteOpts = {}): void {
  const d = ATLAS[name];
  const sheet = d && sheetOf(d);
  if (!d || !sheet) return;
  const fi = Math.max(0, Math.floor(frame)) % d.frames.length;
  const f = d.frames[fi];
  const hd = hdFrame(name, fi);
  const [sx, sy, sw, sh] = hd ? hd.f : f;
  const from = hd ? hd.img : sheet;
  const s = d.scale * (o.scale ?? 1);
  const flip = facing === d.faces ? 1 : -1;
  ctx.save();
  ctx.translate(x, y);
  if (o.rot) ctx.rotate(o.rot);
  ctx.scale(s * flip * (o.sx ?? 1), s * (o.sy ?? 1));
  if (o.alpha !== undefined) ctx.globalAlpha *= o.alpha;
  // pixel art ampliado fica nítido sem suavização; reduzido fica melhor suavizado
  ctx.imageSmoothingEnabled = !!hd || Math.abs(s) < 1;
  ctx.drawImage(from, sx, sy, sw, sh, -f[4], -f[5], f[2], f[3]);
  if (o.tint?.length) {
    // cópia do quadro pintada só onde há pixels (source-atop), depois por cima do original
    tintCanvas ??= document.createElement('canvas');
    const tc = tintCanvas;
    if (tc.width < sw || tc.height < sh) { tc.width = Math.max(tc.width, sw); tc.height = Math.max(tc.height, sh); }
    const t = tc.getContext('2d')!;
    t.clearRect(0, 0, sw, sh);
    t.globalCompositeOperation = 'source-over';
    t.drawImage(from, sx, sy, sw, sh, 0, 0, sw, sh);
    t.globalCompositeOperation = 'source-atop';
    for (const [a, b, c, k] of o.tint) {
      t.globalAlpha = k;
      t.fillStyle = c;
      t.fillRect(0, sh * a, sw, sh * (b - a));
    }
    t.globalAlpha = 1;
    t.globalCompositeOperation = 'source-over';
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(tc, 0, 0, sw, sh, -f[4], -f[5], f[2], f[3]);
  }
  const wh = d.sheet === 2 ? powersWhite : d.sheet === 3 ? bossesWhite : d.sheet === 5 ? mythicWhite : d.sheet === 1 || d.sheet === 4 ? null : white;
  if (o.flash && wh) {
    ctx.globalAlpha *= 0.85;
    if (hd) ctx.drawImage(hdWhite(name, fi, hd), -f[4], -f[5], f[2], f[3]);
    else ctx.drawImage(wh, f[0], f[1], f[2], f[3], -f[4], -f[5], f[2], f[3]);
  }
  ctx.restore();
}

/** Desenha o quadro inteiro esticado no retângulo (blocos de terreno). */
export function drawTile(ctx: CanvasRenderingContext2D, name: string, x: number, y: number, w: number, h: number): void {
  const d = ATLAS[name];
  const sheet = d && sheetOf(d);
  if (!d || !sheet) return;
  const f = d.frames[0];
  ctx.drawImage(sheet, f[0], f[1], f[2], f[3], x, y, w, h);
}

/** Proporção altura/largura do 1º quadro. */
export function tileAspect(name: string): number {
  const d = ATLAS[name];
  return d ? d.frames[0][3] / d.frames[0][2] : 1;
}

/** Desenha com uma altura final em px (objetos de cenário), pés em (x, y). */
export function drawSpriteH(ctx: CanvasRenderingContext2D, name: string, x: number, y: number, height: number, facing = 1, o: SpriteOpts = {}): boolean {
  const d = ATLAS[name];
  if (!d || !sheetOf(d)) return false;
  drawSprite(ctx, name, 0, x, y, facing, { ...o, scale: (o.scale ?? 1) * height / (d.frames[0][3] * d.scale) });
  return true;
}

/** Tamanho original (px) do 1º quadro. */
export function frameSize(name: string): [number, number] {
  const f = ATLAS[name]?.frames[0];
  return f ? [f[2], f[3]] : [0, 0];
}

/** Desenha um pedaço (sx, sy, sw, sh, em px do quadro) esticado no retângulo de destino. */
export function drawSub(ctx: CanvasRenderingContext2D, name: string, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number): void {
  const d = ATLAS[name];
  const sheet = d && sheetOf(d);
  if (!d || !sheet || sw <= 0 || sh <= 0) return;
  const f = d.frames[0], hd = hdFrame(name, 0);
  const smooth = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = !!hd; // ampliado em pixel art: sem borrão
  if (hd) ctx.drawImage(hd.img, hd.f[0] + sx * hd.k, hd.f[1] + sy * hd.k, sw * hd.k, sh * hd.k, dx, dy, dw, dh);
  else ctx.drawImage(sheet, f[0] + sx, f[1] + sy, sw, sh, dx, dy, dw, dh);
  ctx.imageSmoothingEnabled = smooth;
}

export function panoSky(name: string): [string, string] {
  return ATLAS[name]?.sky ?? ['#6aa8e8', '#9fd0f0'];
}

/**
 * Desenha o quadro encaixado na caixa (x0,y0)-(x1,y1), no sistema de coordenadas atual do contexto
 * (boneco em camadas). `fill` estica; `contain` mantém a proporção. `align` posiciona na vertical.
 */
export function drawFit(
  ctx: CanvasRenderingContext2D, name: string, x0: number, y0: number, x1: number, y1: number,
  mode: 'fill' | 'contain' = 'contain', align: 'top' | 'mid' | 'bottom' = 'mid', frame = 0, flash = false,
): void {
  const d = ATLAS[name];
  const sheet = d && sheetOf(d);
  if (!d || !sheet) return;
  const fi = Math.max(0, Math.floor(frame)) % d.frames.length;
  const f = d.frames[fi];
  const bw = x1 - x0, bh = y1 - y0;
  let w = bw, h = bh;
  if (mode === 'contain') { const s = Math.min(bw / f[2], bh / f[3]); w = f[2] * s; h = f[3] * s; }
  const dx = x0 + (bw - w) / 2;
  const dy = align === 'top' ? y0 : align === 'bottom' ? y1 - h : y0 + (bh - h) / 2;
  const hd = hdFrame(name, fi);
  const smooth = ctx.imageSmoothingEnabled;
  if (hd) { ctx.imageSmoothingEnabled = true; ctx.drawImage(hd.img, ...hd.f, dx, dy, w, h); }
  else ctx.drawImage(sheet, f[0], f[1], f[2], f[3], dx, dy, w, h);
  const wh = d.sheet === 5 ? mythicWhite : null;
  if (flash && (hd || wh)) {
    const a = ctx.globalAlpha;
    ctx.globalAlpha = a * 0.85;
    if (hd) ctx.drawImage(hdWhite(name, fi, hd), dx, dy, w, h);
    else ctx.drawImage(wh!, f[0], f[1], f[2], f[3], dx, dy, w, h);
    ctx.globalAlpha = a;
  }
  ctx.imageSmoothingEnabled = smooth;
}

/** Tamanho (px da prancha) e âncora do quadro. */
export function frameRect(name: string, frame = 0): [number, number, number, number] | null {
  const f = ATLAS[name]?.frames[Math.max(0, Math.floor(frame)) % ATLAS[name].frames.length];
  return f ? [f[2], f[3], f[4], f[5]] : null;
}

/** Imagem da prancha e recorte de um quadro; `k` = px da imagem por px do quadro comum (alta resolução). Nulo enquanto a prancha não carregou. */
export function spriteSource(name: string, frame = 0): { img: HTMLImageElement; x: number; y: number; w: number; h: number; k: number } | null {
  const d = ATLAS[name];
  const sheet = d && sheetOf(d);
  if (!d || !sheet) return null;
  const fi = Math.max(0, Math.floor(frame)) % d.frames.length;
  const f = d.frames[fi], hd = hdFrame(name, fi);
  if (hd) return { img: hd.img, x: hd.f[0], y: hd.f[1], w: hd.f[2], h: hd.f[3], k: hd.k };
  return { img: sheet, x: f[0], y: f[1], w: f[2], h: f[3], k: 1 };
}
