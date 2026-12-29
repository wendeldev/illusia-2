// Campanha: 10 regiões × 10 fases, geradas a partir de regras simples.
// Para mudar a campanha, edite REGIONS (nomes, cenário, inimigos e chefes)
// ou as regras em makeStage().
import { WORLD } from '../game/procgen/manager';
import type { Mood, SceneryTheme, StageDef, WaveDef } from '../types';

export interface RegionDef {
  name: string;
  theme: SceneryTheme;
  /** inimigos comuns, do mais fraco ao mais forte */
  roster: string[];
  /** chefe intermediário (fase 5) */
  elite: string;
  /** chefe da região (fase 10) */
  boss: string;
  /** mini-chefe extra (fase 8) */
  mini?: string;
}

export const REGIONS: RegionDef[] = [
  { name: 'Bosque Sussurrante', theme: 'forest', roster: ['moss_slime', 'shadow_wolf', 'leaf_bat'], elite: 'alpha_wolf', boss: 'moss_guardian' },
  { name: 'Pântano Nebuloso', theme: 'swamp', roster: ['bog_slime', 'marsh_bat', 'swamp_shroom'], elite: 'toad_king', boss: 'plague_shroom' },
  { name: 'Ruínas de Ferro', theme: 'ruins', roster: ['stone_slime', 'sand_jackal', 'rust_golem'], elite: 'iron_sentinel', boss: 'iron_colossus', mini: 'minotaur_warrior' },
  { name: 'Dunas Rubras', theme: 'desert', roster: ['sand_slime', 'dune_hound', 'vulture'], elite: 'scarab', boss: 'golden_jackal' },
  { name: 'Caverna Cinzenta', theme: 'cave', roster: ['crystal_slime', 'cave_bat', 'cave_golem'], elite: 'crystal_golem', boss: 'fungus_king' },
  { name: 'Picos Gelados', theme: 'snow', roster: ['frost_slime', 'snow_wolf', 'ice_golem'], elite: 'yeti', boss: 'frost_ancient' },
  { name: 'Vulcão Ardente', theme: 'volcano', roster: ['magma_slime', 'fire_bat', 'magma_golem'], elite: 'salamander', boss: 'lava_lord' },
  { name: 'Cidadela Sombria', theme: 'castle', roster: ['shadow_slime', 'dread_wolf', 'gargoyle', 'dark_armor'], elite: 'night_knight', boss: 'shadow_beast' },
  { name: 'Ilhas Celestes', theme: 'sky', roster: ['cloud_slime', 'storm_bat', 'sky_golem'], elite: 'griffin', boss: 'storm_emperor' },
  // região nova: vem depois das Ilhas Celestes para não mudar os ids das fases já salvas (s01–s90)
  { name: 'Reino dos Mortos', theme: 'undead', roster: ['grave_skeleton', 'wailing_ghost', 'bone_archer', 'cursed_knight'], elite: 'bone_colossus', boss: 'ancient_lich', mini: 'banshee' },
];

export const STAGES_PER_REGION = 10;

export const stageId = (n: number) => `s${String(n).padStart(2, '0')}`;

/** Ids antigos (versão com 3 fases) → novos, para não perder o progresso salvo. */
export const LEGACY_STAGE_IDS: Record<string, string> = { whisper_woods: 's01', iron_ruins: 's02', gray_cave: 's03' };

function rand(n: number): number {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** Nível base dos monstros na fase n (1..90). */
export function monsterLevel(n: number): number {
  return n <= 5 ? n : n + 2;
}

function moodFor(theme: SceneryTheme, s: number): Mood {
  if (theme === 'cave') return 'day';
  if (theme === 'undead') return s <= 5 ? 'dusk' : 'night';
  if (s <= 4) return 'day';
  if (s <= 7) return 'dusk';
  return 'night';
}

/**
 * Hordas: grupos extras que entram conforme os anteriores caem. A penúltima onda de cada fase é a horda grande;
 * nas regiões mais avançadas as outras ondas também ganham reforço. `tier` = região (0 a 9).
 */
export function hordeFor(roster: string[], tier: number, s: number, w: number, waveCount: number, seed: number): WaveDef['reserves'] {
  const big = w === waveCount - 2;
  const squads = big ? 1 + Math.floor((tier + (s >= 6 ? 2 : 0)) / 5) : tier >= 3 && w % 2 === 1 && w < waveCount - 1 ? 1 : 0;
  if (!squads || (tier === 0 && s === 1)) return undefined;
  const size = Math.min(4, 2 + Math.floor((tier + s / 3) / 4));
  const kinds = Math.min(roster.length, 1 + Math.floor((s + tier) / 2));
  return Array.from({ length: squads }, (_, q) => {
    const counts = new Map<string, number>();
    for (let k = 0; k < size; k++) {
      let id = roster[Math.floor(rand(seed + w * 31 + q * 7 + k) * kinds)];
      if (HEAVY(id) && (counts.get(id) ?? 0) >= 1) id = roster[0];
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return [...counts].map(([enemyId, count]) => ({ enemyId, count }));
  });
}
const HEAVY = (id: string) => id.includes('golem') || id === 'dark_armor' || id === 'cursed_knight';

function makeStage(r: number, s: number): StageDef {
  const region = REGIONS[r];
  const n = r * STAGES_PER_REGION + s; // 1..100
  const width = 1700 + s * 90;
  const depth = region.theme === 'cave' ? 140 : 150;
  const waveCount = 3 + Math.floor((s - 1) / 3); // 3..6
  const waves: WaveDef[] = [];
  const first = 330, last = width - 520;
  for (let w = 0; w < waveCount; w++) {
    const triggerX = Math.round(first + ((last - first) * w) / Math.max(1, waveCount - 1));
    const isFinal = w === waveCount - 1;
    const enemies: WaveDef['enemies'] = [];
    if (isFinal && s === STAGES_PER_REGION) {
      enemies.push({ enemyId: region.boss, count: 1 }, { enemyId: region.roster[0], count: 2 });
    } else if (isFinal && s === 8 && region.mini) {
      enemies.push({ enemyId: region.mini, count: 1 }, { enemyId: region.roster[0], count: 2 });
    } else if (isFinal && s === 5) {
      enemies.push({ enemyId: region.elite, count: 1 }, { enemyId: region.roster[1], count: 2 });
    } else {
      // mistura de inimigos: mais e mais variados conforme avança
      const total = Math.min(8, 3 + Math.floor(s / 3) + Math.floor(r / 3) + (w > 1 ? 1 : 0));
      const kinds = Math.min(region.roster.length, 1 + Math.floor((s + w) / 3));
      const counts = new Map<string, number>();
      for (let k = 0; k < total; k++) {
        const id = region.roster[Math.floor(rand(n * 100 + w * 10 + k) * kinds)];
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      // golens são lentos e fortes: no máximo 2 por onda
      for (const [id, c] of counts) enemies.push({ enemyId: id, count: HEAVY(id) ? Math.min(c, 2) : c });
    }
    waves.push({ triggerX, enemies, reserves: isFinal ? undefined : hordeFor(region.roster, r, s, w, waveCount, n * 131) });
  }
  const isLast = n === REGIONS.length * STAGES_PER_REGION;
  const nextR = Math.floor(n / STAGES_PER_REGION), nextS = (n % STAGES_PER_REGION) + 1;
  const nextLabel = isLast ? 'Vila de Lumen' : `Próxima: ${REGIONS[nextR].name} ${nextR + 1}-${nextS}`;
  return {
    id: stageId(n),
    name: `${region.name} ${r + 1}-${s}`,
    width, depth,
    theme: region.theme,
    // terreno jogável (sistema C) pelo Procedural World Manager: regiões abertas com rampas, lagos (água, lama,
    // areia movediça, gelo ou lava), blocos, ilhas e baús; caverna e cidadela com degraus e escadas.
    // A semente da fase (n, ou misturada com ?seed=) também guia o fundo e o plano intermediário em 3D.
    terrain: WORLD.terrain({ n, width, theme: region.theme, chestTier: Math.min(4, 1 + Math.floor((n - 1) / 20) + (s >= 5 ? 1 : 0)) }),
    seed: WORLD.stageSeed(n),
    mood: moodFor(region.theme, s),
    // nível dos monstros: fases 1–5 = níveis 1–5; depois começa no 8 e sobe 1 por fase
    level: monsterLevel(n),
    power: 1 + (monsterLevel(n) - 1) * 0.105,
    // tempo-limite da estrela de rapidez: cresce com o tamanho, as ondas e os chefes
    parTime: Math.round(30 + waveCount * 20 + width / 100 + (s === STAGES_PER_REGION ? 45 : s === 5 ? 25 : 0)),
    region: r,
    index: n,
    spawn: { x: 90, y: 75 },
    npcs: [],
    portals: [
      { x: 40, y: 75, to: 'lumen', label: 'Voltar à vila' },
      { x: width - 60, y: 75, to: isLast ? 'lumen' : stageId(n + 1), label: nextLabel, requiresClear: true },
    ],
    waves,
  };
}

export const CAMPAIGN: StageDef[] = REGIONS.flatMap((_, r) =>
  Array.from({ length: STAGES_PER_REGION }, (_, i) => makeStage(r, i + 1)));
