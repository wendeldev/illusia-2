// Missões diárias, semanais e conquistas. Tudo é medido pelas estatísticas do jogador (progress.stats):
// as missões contam a diferença desde o começo do dia/semana; as conquistas contam o total da conta.

/** Estatísticas contadas pelo jogo. As marcadas com "max" guardam o maior valor (não somam). */
export type StatKey =
  | 'kills' | 'kills_beast' | 'kills_golem' | 'kills_blob' | 'kills_flyer' | 'kills_mushroom'
  | 'bosses' | 'crits' | 'stages' | 'perfect' | 'nodmg' | 'chests' | 'gold' | 'potions' | 'events'
  | 'tower_floors' | 'combo_max' | 'tower_max' | 'level_max' | 'costumes';
export const MAX_STATS = new Set<StatKey>(['combo_max', 'tower_max', 'level_max', 'costumes']);

export interface GoalReward { gold?: number; gems?: number; bag?: [string, number][] }

export interface Goal {
  id: string;
  name: string;
  /** texto curto do objetivo */
  desc: string;
  stat: StatKey;
  target: number;
  reward: GoalReward;
  icon: string;
}

/** Missões diárias: 4 sorteadas por dia (as mesmas para o dia todo). Ouro escala com o nível. */
export const DAILY_POOL: Goal[] = [
  { id: 'd_kills', name: 'Caçada do dia', desc: 'Derrote 40 inimigos', stat: 'kills', target: 40, reward: { gold: 300, gems: 3 }, icon: 'it_coins' },
  { id: 'd_beast', name: 'Matilha', desc: 'Derrote 15 lobos ou feras', stat: 'kills_beast', target: 15, reward: { gold: 250, gems: 2 }, icon: 'it_coins' },
  { id: 'd_slime', name: 'Limpeza', desc: 'Derrote 15 lodos', stat: 'kills_blob', target: 15, reward: { gold: 250, gems: 2 }, icon: 'it_coins' },
  { id: 'd_golem', name: 'Quebra-pedras', desc: 'Derrote 6 golens', stat: 'kills_golem', target: 6, reward: { gold: 300, gems: 3 }, icon: 'it_coins' },
  { id: 'd_fly', name: 'Céu limpo', desc: 'Derrote 12 voadores', stat: 'kills_flyer', target: 12, reward: { gold: 250, gems: 2 }, icon: 'it_coins' },
  { id: 'd_crit', name: 'Golpes certeiros', desc: 'Acerte 30 críticos', stat: 'crits', target: 30, reward: { gold: 200, gems: 3 }, icon: 'it_coins' },
  { id: 'd_stages', name: 'Aventureiro', desc: 'Vença 3 fases', stat: 'stages', target: 3, reward: { gold: 350, gems: 3 }, icon: 'it_coins' },
  { id: 'd_boss', name: 'Caça ao chefe', desc: 'Derrote 1 chefe', stat: 'bosses', target: 1, reward: { gold: 400, gems: 4 }, icon: 'it_coins' },
  { id: 'd_chest', name: 'Tesouros', desc: 'Abra 2 baús', stat: 'chests', target: 2, reward: { gold: 250, gems: 2 }, icon: 'it_coins' },
  { id: 'd_tower', name: 'Escalada', desc: 'Vença 3 andares da Torre', stat: 'tower_floors', target: 3, reward: { gold: 300, gems: 4 }, icon: 'it_coins' },
];

/** Missões semanais: 3 sorteadas por semana, com recompensas maiores. */
export const WEEKLY_POOL: Goal[] = [
  { id: 'w_kills', name: 'Exterminador', desc: 'Derrote 400 inimigos', stat: 'kills', target: 400, reward: { gold: 2500, gems: 25 }, icon: 'it_coin_pile' },
  { id: 'w_boss', name: 'Matador de chefes', desc: 'Derrote 8 chefes', stat: 'bosses', target: 8, reward: { gems: 30, bag: [['tk_legend', 1]] }, icon: 'it_coin_pile' },
  { id: 'w_perfect', name: 'Perfeição', desc: 'Faça 5 fases com 3 estrelas', stat: 'perfect', target: 5, reward: { gold: 2000, gems: 20 }, icon: 'it_coin_pile' },
  { id: 'w_nodmg', name: 'Intocável', desc: 'Vença 3 fases sem levar dano', stat: 'nodmg', target: 3, reward: { gems: 35 }, icon: 'it_coin_pile' },
  { id: 'w_stages', name: 'Viajante', desc: 'Vença 20 fases', stat: 'stages', target: 20, reward: { gold: 3000, gems: 20 }, icon: 'it_coin_pile' },
  { id: 'w_crit', name: 'Mestre do crítico', desc: 'Acerte 300 críticos', stat: 'crits', target: 300, reward: { gold: 2000, gems: 25 }, icon: 'it_coin_pile' },
];

/** Conquistas: para sempre, uma vez cada. */
export const ACHIEVEMENTS: Goal[] = [
  { id: 'a_kill1', name: 'Primeiro sangue', desc: 'Derrote 1 inimigo', stat: 'kills', target: 1, reward: { gold: 100 }, icon: 'it_coin' },
  { id: 'a_kill100', name: 'Caçador', desc: 'Derrote 100 inimigos', stat: 'kills', target: 100, reward: { gems: 10 }, icon: 'it_coin' },
  { id: 'a_kill1000', name: 'Lenda da caça', desc: 'Derrote 1.000 inimigos', stat: 'kills', target: 1000, reward: { gems: 50 }, icon: 'it_coin' },
  { id: 'a_kill5000', name: 'Flagelo dos monstros', desc: 'Derrote 5.000 inimigos', stat: 'kills', target: 5000, reward: { gems: 150 }, icon: 'it_coin' },
  { id: 'a_boss1', name: 'Primeiro chefe', desc: 'Derrote 1 chefe', stat: 'bosses', target: 1, reward: { gems: 10 }, icon: 'it_coin' },
  { id: 'a_boss25', name: 'Domador de chefes', desc: 'Derrote 25 chefes', stat: 'bosses', target: 25, reward: { gems: 60, bag: [['tk_legend', 1]] }, icon: 'it_coin' },
  { id: 'a_boss100', name: 'Pesadelo dos chefes', desc: 'Derrote 100 chefes', stat: 'bosses', target: 100, reward: { gems: 200, bag: [['tk_myth', 1]] }, icon: 'it_coin' },
  { id: 'a_crit100', name: 'Olho de águia', desc: 'Acerte 100 críticos', stat: 'crits', target: 100, reward: { gems: 15 }, icon: 'it_coin' },
  { id: 'a_crit1000', name: 'Golpe perfeito', desc: 'Acerte 1.000 críticos', stat: 'crits', target: 1000, reward: { gems: 60 }, icon: 'it_coin' },
  { id: 'a_combo20', name: 'Sequência', desc: 'Faça um combo de 20', stat: 'combo_max', target: 20, reward: { gems: 15 }, icon: 'it_coin' },
  { id: 'a_combo50', name: 'Furacão', desc: 'Faça um combo de 50', stat: 'combo_max', target: 50, reward: { gems: 40 }, icon: 'it_coin' },
  { id: 'a_perfect10', name: 'Estrelado', desc: 'Faça 10 fases com 3 estrelas', stat: 'perfect', target: 10, reward: { gems: 30 }, icon: 'it_coin' },
  { id: 'a_nodmg', name: 'Sem um arranhão', desc: 'Vença uma fase sem levar dano', stat: 'nodmg', target: 1, reward: { gems: 20 }, icon: 'it_coin' },
  { id: 'a_lv10', name: 'Aprendiz', desc: 'Chegue ao nível 10', stat: 'level_max', target: 10, reward: { gold: 1000 }, icon: 'it_coin' },
  { id: 'a_lv30', name: 'Veterano', desc: 'Chegue ao nível 30', stat: 'level_max', target: 30, reward: { gems: 40 }, icon: 'it_coin' },
  { id: 'a_lv60', name: 'Herói de Lumen', desc: 'Chegue ao nível 60', stat: 'level_max', target: 60, reward: { gems: 100 }, icon: 'it_coin' },
  { id: 'a_chest20', name: 'Caçador de tesouros', desc: 'Abra 20 baús', stat: 'chests', target: 20, reward: { gems: 25 }, icon: 'it_coin' },
  { id: 'a_gold', name: 'Rico', desc: 'Junte 100.000 de ouro', stat: 'gold', target: 100000, reward: { gems: 40 }, icon: 'it_coin' },
  { id: 'a_tower10', name: 'Alpinista', desc: 'Chegue ao andar 10 da Torre', stat: 'tower_max', target: 10, reward: { gems: 40 }, icon: 'it_coin' },
  { id: 'a_tower30', name: 'Senhor da Torre', desc: 'Chegue ao andar 30 da Torre', stat: 'tower_max', target: 30, reward: { gems: 120, bag: [['tk_myth', 1]] }, icon: 'it_coin' },
  { id: 'a_costumes', name: 'Guarda-roupa', desc: 'Junte os 7 trajes do Guerreiro', stat: 'costumes', target: 7, reward: { gems: 80 }, icon: 'it_coin' },
  { id: 'a_events', name: 'Desafiante', desc: 'Vença 3 eventos de chefe', stat: 'events', target: 3, reward: { gems: 60 }, icon: 'it_coin' },
];

/** Dia e semana atuais (hora local). */
export function dayKey(d = new Date()): string {
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}
export function weekKey(d = new Date()): string {
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const monday = new Date(t.getTime() - ((t.getDay() + 6) % 7) * 86400000);
  return 'w' + dayKey(monday);
}

/** Sorteio fixo pelo dia/semana: as mesmas missões para todo mundo naquele período. */
export function pickGoals(pool: Goal[], n: number, key: string): Goal[] {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const list = [...pool];
  const out: Goal[] = [];
  while (out.length < n && list.length) {
    h = (h * 1103515245 + 12345) >>> 0;
    out.push(list.splice(h % list.length, 1)[0]);
  }
  return out;
}
