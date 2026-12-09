// PROCEDURAL WORLD MANAGER — controlador central do mundo procedural.
//
// Coordena os três sistemas de ambiente de cada fase a partir de UMA semente:
//   A. fundo (céu, montanhas/dunas/falésias, nuvens, florestas distantes, construções de fundo, rio, cachoeiras,
//      neblina) — camadas a distâncias reais da câmera, com velocidades de paralaxe próprias;
//   B. plano intermediário (árvores, arbustos, pedras, ruínas, colunas, lápides, lanternas...) e luzes do ambiente —
//      gerado por SETORES ao longo do mapa, só quando a câmera se aproxima (e descartado quando se afasta);
//   C. chão (terreno jogável com colisão — o mesmo de src/game/terrain.ts —, detalhes no topo dos blocos, enfeites
//      embaixo das plataformas, superfícies especiais).
//
// É puro (não depende de biblioteca 3D): o núcleo de renderização (Babylon) pede o plano e desenha; os testes
// (npm run test:world) geram e validam os planos de todas as regiões no Node.
//
// Coordenadas: x e y como no jogo (y para baixo, chão em BASE_GROUND), z = profundidade da cena (0 = plano do jogo,
// negativo = para dentro da tela). Regras de posicionamento (validate.ts confere todas):
//   - nada flutua: cada peça fica apoiada no chão de onde está (chão ao longe, topo do bloco ou ilha);
//   - nada atravessa blocos/plataformas: atrás do plano do jogo as peças ficam fora do volume de cada bloco;
//   - nada dentro de construções, rio, cachoeiras ou lagos; nada encavalado com o vizinho;
//   - o chão ao longe encosta no fundo dos blocos (sem buracos) e as camadas do fundo sobem aos poucos em distância.
import type { Mood, SceneryTheme, TerrainDef, TerrainSeg } from '../../types';
import { generateJungle, generateTerrain, segY, BASE_GROUND } from '../terrain';
import { GLOWING, KIT_SIZE, profileOf, skyFor, type EnvProfile, type FarLayerDef, type FxKind, type KitType, type SkyColors } from './profiles';
import { hash, noise1D, noise2D, pick, range, stream, weighted, WORLD_SEED, type Rng } from './rng';

/** Profundidade do topo do chão jogável e das plataformas (igual ao núcleo 3D). */
export const GROUND_DEPTH = 90;
export const PLAT_DEPTH = 56;
/** Espessura aproximada das plataformas abaixo do topo (px). */
export const PLAT_THICK = 62;
/** Largura de um setor do plano intermediário (px do mundo). */
export const SECTOR = 512;
/** Distância da câmera ao plano do jogo (mesma conta de state.ts: 180 / tan(20°)). */
const CAM_D = 180 / Math.tan((20 * Math.PI) / 180);
/** Altura da câmera em repouso (centro da tela) em y do jogo. */
const CAM_Y = 160 + 180;

export interface PropInst {
  type: KitType;
  x: number;
  /** base (y do jogo, para baixo) */
  y: number;
  z: number;
  s: number;
  rot: number;
  /** cor extra (multiplica as cores da peça) */
  tint?: string;
  /** 0 = detalhado, 1 = simplificado (longe) */
  lod: 0 | 1;
  /** fase do balanço e do brilho */
  phase: number;
  /** pendurada (cresce para baixo a partir de y) */
  hang?: boolean;
}

export interface LightEmitter { x: number; y: number; z: number; color: string; radius: number; flicker: number }
export interface SectorPlan { index: number; x0: number; x1: number; props: PropInst[]; ground: PropInst[]; under: PropInst[]; lights: LightEmitter[] }
export interface FarLayerPlan extends FarLayerDef { seed: number; x0: number; x1: number }
export interface CloudPlan { x: number; y: number; z: number; s: number; speed: number; seed: number }
export interface WaterfallPlan { x: number; z: number; top: number; bottom: number; w: number }
export interface RiverPlan { z0: number; z1: number; y: number; color: string; glow: boolean }
export interface FogBank { x: number; y: number; z: number; w: number; h: number; speed: number; a: number }

export interface WorldInput {
  stageId: string;
  seed: number;
  env: SceneryTheme;
  mood: Mood;
  width: number;
  terrain: { ground: TerrainSeg[]; platforms: TerrainSeg[]; water?: { x0: number; x1: number; y: number; kind?: string }[] };
  /** densidade (1 = normal; celular fraco usa menos) */
  density?: number;
}

export interface WorldPlan {
  seed: number;
  env: SceneryTheme;
  mood: Mood;
  width: number;
  profile: EnvProfile;
  sky: SkyColors;
  /** direção do sol/lua na tela (x de 0 a 1, altura acima do horizonte em px) */
  celestial: { u: number; e: number; kind: 'sun' | 'moon' | 'none' };
  far: FarLayerPlan[];
  landmarks: PropInst[];
  clouds: CloudPlan[];
  waterfalls: WaterfallPlan[];
  river: RiverPlan | null;
  fogBanks: FogBank[];
  fx: [FxKind, number][];
  /** extensão do chão ao longe */
  floor: { x0: number; x1: number; zNear: number; zFar: number };
  /** altura do chão ao longe (y do jogo) em (x, z) */
  floorY(x: number, z: number): number;
  sectorRange: [number, number];
  /** setor i (gerado na primeira vez, depois em cache) */
  sector(i: number): SectorPlan;
  /** tira o setor i do cache (memória); gerado de novo igual se pedido outra vez */
  release?(i: number): void;
  /** setores que a câmera enxerga (com margem) */
  sectorsAround(camX: number, viewW: number, margin?: number): number[];
  /** clima no tempo t (s): vento e intensidade dos efeitos (0..1) */
  weather(t: number): { wind: number; intensity: number; gust: number };
}

/** Faixas de profundidade do plano intermediário. */
const BANDS: { z: [number, number]; scale: number; lod: 0 | 1; step: number; small?: boolean }[] = [
  // emenda: capim e pedrinhas logo atrás dos blocos (esconde a junção do chão jogável com o chão ao longe)
  { z: [-GROUND_DEPTH - 5, -GROUND_DEPTH - 18], scale: 1, lod: 0, step: 22, small: true },
  { z: [-GROUND_DEPTH - 22, -250], scale: 0.62, lod: 0, step: 44 },
  { z: [-250, -720], scale: 1, lod: 0, step: 58 },
  { z: [-720, -1500], scale: 1.25, lod: 1, step: 80 },
];
/** Visão horizontal máxima (tela 960 × 360): meia largura vista na distância d ≈ d · tan(20°) · 2,67. */
const HALF_W_PER_D = Math.tan((20 * Math.PI) / 180) * (960 / 360);

export class ProceduralWorldManager {
  constructor(readonly worldSeed: number = WORLD_SEED) {}

  /** Semente da fase n: com semente do mundo 0, é o próprio n (os mapas de sempre). */
  stageSeed(n: number): number {
    return this.worldSeed ? (hash(this.worldSeed, n) % 999983) + 1 : n;
  }

  /** Sistema C (jogável): terreno com colisão da fase, gerado pela semente e pelas regras da região. */
  terrain(o: { n: number; width: number; theme: SceneryTheme; chestTier: number }): TerrainDef {
    const seed = this.stageSeed(o.n);
    // caverna e cidadela: degraus e escadas; regiões abertas: rampas, lagos, blocos, ilhas e baús
    return o.theme !== 'cave' && o.theme !== 'castle' ? generateJungle(seed, o.width, o.chestTier, o.theme) : generateTerrain(seed, o.width, 1);
  }

  /** Plano completo do ambiente (A + B + C) de uma fase. */
  plan(input: WorldInput): WorldPlan {
    return buildPlan(input);
  }
}

/** Instância global (a campanha e o núcleo 3D usam a mesma). */
export const WORLD = new ProceduralWorldManager();

// ───────────────────────── montagem do plano ─────────────────────────

function buildPlan(inp: WorldInput): WorldPlan {
  const P = profileOf(inp.env);
  const seed = hash(inp.seed, 0x5eed);
  const W = inp.width;
  const density = inp.density ?? 1;
  const B = BASE_GROUND;
  const t = inp.terrain;
  const mood: Mood = inp.env === 'cave' ? 'day' : inp.mood;

  // ── chão ao longe: encosta no fundo dos blocos (z = -GROUND_DEPTH) na altura do chão padrão e vira colinas ──
  const hillN = noise2D(hash(seed, 1));
  const rough = P.floor.rough;
  const river: RiverPlan | null = P.river && !P.void ? (() => {
    const r = stream(seed, 'river');
    const z0 = -range(r, 430, 560);
    return { z0, z1: z0 - range(r, 70, 110), y: B + 8, color: P.river.color, glow: !!P.river.glow };
  })() : null;
  const floorY = (x: number, z: number): number => {
    if (z >= -GROUND_DEPTH) return B;
    const d = -z - GROUND_DEPTH;
    // colinas crescem com a distância (perto é quase plano: encaixa nos blocos)
    const amp = rough * Math.min(1, d / 520) * (18 + d * 0.06);
    let y = B - (hillN(x / 420, z / 380) - 0.42) * amp * 2;
    if (river) {
      // margem do rio: o chão desce até a água
      const mid = (river.z0 + river.z1) / 2, half = (river.z0 - river.z1) / 2;
      const k = Math.abs(z - mid) / (half + 40);
      if (k < 1) y = y + (river.y + 10 - y) * Math.min(1, (1 - k) * 2.2);
    }
    return y;
  };

  // ── céu e astro ──
  const r0 = stream(seed, 'sky');
  const celestial: WorldPlan['celestial'] = P.roof ? { u: 0.5, e: 0, kind: 'none' }
    : { u: range(r0, 0.62, 0.86), e: mood === 'day' ? range(r0, 120, 150) : mood === 'dusk' ? range(r0, 34, 60) : range(r0, 100, 140), kind: mood === 'night' ? 'moon' : 'sun' };

  // ── camadas distantes: cobrem o que a câmera enxerga naquela distância ──
  const far: FarLayerPlan[] = P.far.map((f, i) => {
    const half = (CAM_D - f.z) * HALF_W_PER_D + 400;
    return { ...f, seed: hash(seed, 100 + i), x0: -half, x1: W + half };
  });

  // ── construções de fundo (marcos): ficam entre as camadas, com área reservada ──
  const reserved: { x0: number; x1: number; z0: number; z1: number }[] = [];
  const landmarks: PropInst[] = [];
  const rl = stream(seed, 'landmarks');
  const nL = P.landmarks.n + Math.floor(W / 1400);
  for (let i = 0; i < nL && P.landmarks.list.length; i++) {
    const def = weighted(rl, P.landmarks.list.map((l) => [l, l.w] as const));
    const big = def.type === 'volcano_cone';
    const z = big ? -range(rl, 4600, 5200) : def.type === 'float_isle' ? -range(rl, 900, 3800) : -range(rl, 1500, 3000);
    const half = (CAM_D - z) * HALF_W_PER_D * 0.8;
    const x = big ? W * range(rl, 0.3, 0.7) : range(rl, -half * 0.5, W + half * 0.5);
    const s = range(rl, def.scale[0], def.scale[1]);
    const [sw, , sd] = KIT_SIZE[def.type];
    const box = { x0: x - (sw * s) / 2 - 40, x1: x + (sw * s) / 2 + 40, z0: z + (sd * s) / 2 + 40, z1: z - (sd * s) / 2 - 40 };
    // não encavala com outro marco nem fica dentro do rio
    if (reserved.some((q) => box.x0 < q.x1 && box.x1 > q.x0 && box.z1 < q.z0 && box.z0 > q.z1)) continue;
    if (river && box.z1 < river.z0 && box.z0 > river.z1) continue;
    reserved.push(box);
    const isle = def.type === 'float_isle';
    const y = P.void || isle ? CAM_Y + range(rl, -40, 140) * ((CAM_D - z) / CAM_D) * 0.5 : floorY(x, z) + 6;
    landmarks.push({ type: def.type, x, y, z, s, rot: range(rl, -0.5, 0.5), lod: 0, phase: rl() * 6.28 });
  }

  // ── nuvens (por ângulo de elevação na tela: e px acima do horizonte quando a câmera está parada) ──
  const rc = stream(seed, 'clouds');
  const clouds: CloudPlan[] = [];
  for (let i = 0; i < P.clouds.n; i++) {
    const z = -range(rc, 2600, 7600);
    const half = (CAM_D - z) * HALF_W_PER_D;
    const e = -range(rc, P.clouds.y[0], P.clouds.y[1]);
    clouds.push({ x: range(rc, -half, W + half), y: CAM_Y - e * ((CAM_D - z) / CAM_D), z, s: range(rc, 0.8, 1.6) * ((CAM_D - z) / 3000), speed: P.clouds.speed * range(rc, 0.6, 1.4), seed: hash(seed, 300 + i) });
  }

  // ── cachoeiras: descem das colinas/falésias até o chão ao longe (ou até o mar de nuvens) ──
  const waterfalls: WaterfallPlan[] = [];
  const rw = stream(seed, 'falls');
  const host = far.find((f) => f.kind === 'hills' || f.kind === 'cliffs' || f.kind === 'cave_wall' || f.kind === 'spires' || f.kind === 'mountains');
  for (let i = 0; i < (P.waterfalls ?? 0) && host; i++) {
    const z = Math.max(host.z + 60, -2400);
    const x = range(rw, W * 0.1, W * 0.9);
    const top = P.void ? CAM_Y - range(rw, 260, 380) : B - Math.min(host.height * 0.55, 380) * range(rw, 0.6, 1);
    const bottom = P.void ? CAM_Y + 600 : floorY(x, z) + 4;
    const w = range(rw, 26, 46);
    if (waterfalls.some((q) => Math.abs(q.x - x) < 500)) continue;
    waterfalls.push({ x, z, top, bottom, w });
    reserved.push({ x0: x - w - 30, x1: x + w + 30, z0: z + 80, z1: z - 40 });
  }

  // ── neblina baixa ──
  const rf = stream(seed, 'fog');
  const fogBanks: FogBank[] = [];
  for (let i = 0; i < P.fog.banks; i++) {
    const z = -range(rf, 180, 1400);
    const half = (CAM_D - z) * HALF_W_PER_D;
    fogBanks.push({ x: range(rf, -half, W + half), y: floorY(0, z) - range(rf, 10, 40), z, w: range(rf, 700, 1400), h: range(rf, 70, 140), speed: range(rf, 4, 12) * (rf() < 0.5 ? -1 : 1), a: range(rf, 0.18, 0.34) });
  }

  // ── sistema B/C por setores ──
  const cache = new Map<number, SectorPlan>();
  const maxHalf = (CAM_D - BANDS[BANDS.length - 1].z[1]) * HALF_W_PER_D;
  const sectorRange: [number, number] = [Math.floor(-maxHalf / SECTOR) - 1, Math.ceil((W + maxHalf) / SECTOR)];
  const floraList = P.flora.list.map((f) => [f, f.w] as const);
  const groundList = P.ground.list.map((f) => [f, f.w] as const);

  const sector = (i: number): SectorPlan => {
    const hit = cache.get(i);
    if (hit) return hit;
    const x0 = i * SECTOR, x1 = x0 + SECTOR;
    const sp: SectorPlan = { index: i, x0, x1, props: [], ground: [], under: [], lights: [] };
    const placed: { x: number; z: number; r: number }[] = [];
    const free = (x: number, z: number, r: number) => {
      if (x - r < x0 || x + r > x1) return false; // não cruza a borda do setor (setores vizinhos não se encavalam)
      for (const q of placed) { const dx = q.x - x, dz = (q.z - z) * 0.8; if (dx * dx + dz * dz < (q.r + r) * (q.r + r) * 0.72) return false; }
      for (const q of reserved) if (x + r > q.x0 && x - r < q.x1 && z - r < q.z0 && z + r > q.z1) return false;
      if (river && z + r > river.z1 - 10 && z - r < river.z0 + 10) return false;
      for (const w of waterfalls) if (Math.abs(x - w.x) < w.w + r + 20 && Math.abs(z - w.z) < 120) return false;
      return true;
    };
    const glowLight = (p: PropInst, sizeH: number) => {
      const color = P.lightColors[p.type];
      if (!color || !GLOWING.has(p.type)) return;
      const top = p.hang ? p.y + sizeH * 0.6 : p.y - sizeH * (p.type === 'lantern' ? 0.9 : p.type === 'brazier' ? 1 : 0.6);
      sp.lights.push({ x: p.x, y: top, z: p.z, color, radius: 90 + sizeH * 1.4, flicker: p.type === 'brazier' || p.type === 'lantern' ? 1 : p.type === 'lava_rock' ? 0.5 : 0.2 });
    };

    // B: plano intermediário (chão ao longe ou ilhas)
    if (!P.void) {
      const r = stream(seed, 'flora', i);
      for (const band of BANDS) {
        const steps = Math.round((SECTOR / band.step) * P.flora.density * density);
        for (let k = 0; k < steps; k++) {
          const def = weighted(r, band.small ? groundList : floraList);
          const s = range(r, def.scale[0], def.scale[1]) * band.scale;
          const [sw, sh, sd] = KIT_SIZE[def.type];
          const rad = Math.max(sw, sd) * s * 0.45;
          const x = range(r, x0, x1), z = -range(r, -band.z[0], -band.z[1]);
          if (!free(x, z, rad)) continue;
          // apoiada: base no chão daquele ponto, um pouco enterrada (sem flutuar em encosta)
          const y = Math.max(floorY(x - rad * 0.6, z), floorY(x + rad * 0.6, z), floorY(x, z)) + 2;
          placed.push({ x, z, r: rad });
          const p: PropInst = { type: def.type, x, y, z, s, rot: r() * Math.PI * 2, lod: band.lod, phase: r() * 6.28, tint: def.tint ? pick(r, def.tint) : undefined };
          sp.props.push(p);
          glowLight(p, sh * s);
        }
      }
    } else {
      // ilhas no céu: ilhotas flutuantes com vegetação em cima
      const r = stream(seed, 'islets', i);
      const n = Math.round(2 * density);
      for (let k = 0; k < n; k++) {
        const z = -range(r, 260, 1300), x = range(r, x0 + 80, x1 - 80), s = range(r, 0.22, 0.42) * (1 + (-z) / 1400);
        const rad = KIT_SIZE.float_isle[0] * s * 0.5;
        if (!free(x, z, rad)) continue;
        placed.push({ x, z, r: rad });
        const y = CAM_Y + range(r, -30, 80) * ((CAM_D - z) / CAM_D) * 0.6;
        sp.props.push({ type: 'float_isle', x, y, z, s, rot: r() * 6.28, lod: z < -700 ? 1 : 0, phase: r() * 6.28 });
        // vegetação no topo da ilhota (o topo fica em y; raio útil 60% do raio da ilha)
        const m = 1 + Math.floor(r() * 3);
        for (let j = 0; j < m; j++) {
          const def = weighted(r, floraList);
          const ox = range(r, -rad * 0.5, rad * 0.5);
          sp.props.push({ type: def.type, x: x + ox, y: y + 2, z: z + range(r, -rad * 0.3, rad * 0.3), s: s * range(r, 1.2, 1.8), rot: r() * 6.28, lod: z < -700 ? 1 : 0, phase: r() * 6.28, tint: def.tint ? pick(r, def.tint) : undefined });
        }
      }
    }

    // C: detalhes no topo dos blocos (atrás do plano do jogo, fora de lagos, sem atravessar plataformas)
    const rg = stream(seed, 'ground', i);
    const nG = Math.round((SECTOR / 30) * P.ground.density * density);
    const water = t.water ?? [];
    for (let k = 0; k < nG; k++) {
      const x = range(rg, Math.max(x0, 8), Math.min(x1, W - 8));
      if (x >= x1 || x <= x0) continue;
      const def = weighted(rg, groundList);
      const s = range(rg, def.scale[0], def.scale[1]);
      const [sw, sh, sd] = KIT_SIZE[def.type];
      const rad = Math.max(sw, sd) * s * 0.5, h = sh * s;
      const seg = t.ground.find((g) => x - rad >= g.x0 + 2 && x + rad <= g.x1 - 2);
      if (!seg) continue; // cruzaria a borda de um degrau
      if (water.some((w) => x + rad > w.x0 - 4 && x - rad < w.x1 + 4)) continue;
      let z = -range(rg, 14, GROUND_DEPTH - 8);
      // embaixo de uma plataforma: só se couber, ou vai para trás dela
      let ok = true;
      for (const p of t.platforms) {
        if (x + rad < p.x0 || x - rad > p.x1) continue;
        const bottom = Math.max(segY(p, Math.max(p.x0, x - rad)), segY(p, Math.min(p.x1, x + rad))) - 10 + PLAT_THICK;
        if (seg.y - h >= bottom + 2) continue;
        if (z + rad > -PLAT_DEPTH - 2) {
          const back = -PLAT_DEPTH - rad - 4;
          if (back - rad < -GROUND_DEPTH + 2) { ok = false; break; }
          z = back;
        }
      }
      if (!ok) continue;
      sp.ground.push({ type: def.type, x, y: seg.y + 1, z, s, rot: rg() * 6.28, lod: 0, phase: rg() * 6.28, tint: def.tint ? pick(rg, def.tint) : undefined });
    }

    // C: enfeites embaixo das plataformas (raízes, pingentes, correntes, cristais)
    const ru = stream(seed, 'under', i);
    for (const p of t.platforms) {
      const mid = (p.x0 + p.x1) / 2;
      if (mid < x0 || mid >= x1 || !P.under.length) continue;
      const n = Math.max(1, Math.round((p.x1 - p.x0) / 34));
      for (let k = 0; k < n; k++) {
        if (ru() < 0.35) continue;
        const x = range(ru, p.x0 + 8, p.x1 - 8);
        const type = pick(ru, P.under);
        const bottom = segY(p, x) - 10 + PLAT_THICK - 3;
        const g = groundBelow(t.ground, x);
        let s = range(ru, 0.7, 1.3);
        const len = KIT_SIZE[type][1] * s;
        // não desce até a cabeça de quem anda embaixo
        if (bottom + len > g - 64) s *= Math.max(0, (g - 64 - bottom) / len);
        if (s < 0.3) continue;
        const u: PropInst = { type, x, y: bottom, z: -range(ru, 6, PLAT_DEPTH - 8), s, rot: ru() * 6.28, lod: 0, phase: ru() * 6.28, hang: true };
        sp.under.push(u);
        glowLight(u, KIT_SIZE[type][1] * s);
      }
    }
    cache.set(i, sp);
    return sp;
  };

  const sectorsAround = (camX: number, viewW: number, margin = 1): number[] => {
    const cx = camX + viewW / 2;
    const half = maxHalf * (viewW / 960) + SECTOR * margin;
    const a = Math.max(sectorRange[0], Math.floor((cx - half) / SECTOR)), b = Math.min(sectorRange[1], Math.floor((cx + half) / SECTOR));
    const out: number[] = [];
    for (let i = a; i <= b; i++) out.push(i);
    return out;
  };

  const windN = noise1D(hash(seed, 7));
  const weather = (time: number) => {
    const g = windN(time * 0.07);
    return { wind: P.wind * (0.6 + 0.8 * g), intensity: 0.7 + 0.3 * windN(time * 0.031 + 40), gust: Math.max(0, g - 0.62) * 2.6 };
  };

  const half0 = (CAM_D + 3000) * HALF_W_PER_D;
  return {
    seed, env: inp.env, mood, width: W, profile: P, sky: skyFor(P, mood), celestial,
    far, landmarks, clouds, waterfalls, river, fogBanks, fx: P.fx,
    floor: { x0: -half0, x1: W + half0, zNear: -GROUND_DEPTH, zFar: -3000 },
    floorY, sectorRange, sector, sectorsAround, weather, release: (i: number) => { cache.delete(i); },
  };
}

function groundBelow(ground: TerrainSeg[], x: number): number {
  for (const g of ground) if (x >= g.x0 && x < g.x1) return g.y;
  return ground.length ? ground[ground.length - 1].y : BASE_GROUND;
}

export type { Rng };
