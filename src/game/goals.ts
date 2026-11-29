// Estatísticas do jogador, missões diárias/semanais e conquistas (estado salvo no progresso).
import { ACHIEVEMENTS, DAILY_POOL, dayKey, MAX_STATS, pickGoals, weekKey, WEEKLY_POOL, type Goal, type GoalReward, type StatKey } from '../data/goals';
import type { Progress } from './progress';

export type GoalKind = 'daily' | 'weekly' | 'ach';

interface Period { key: string; base: Record<string, number>; claimed: string[] }

export interface GoalState {
  stats: Record<string, number>;
  day?: Period;
  week?: Period;
  ach: string[];
}

export function goalState(p: Progress): GoalState {
  p.goals ??= { stats: {}, ach: [] };
  p.goals.stats ??= {};
  p.goals.ach ??= [];
  return p.goals;
}

/** Soma (ou guarda o maior, nas estatísticas "max") e avisa se alguma meta ficou pronta agora. */
export function addStat(p: Progress, key: StatKey, n = 1): boolean {
  const g = goalState(p);
  const before = readyCount(p);
  if (MAX_STATS.has(key)) g.stats[key] = Math.max(g.stats[key] ?? 0, n);
  else g.stats[key] = (g.stats[key] ?? 0) + n;
  return readyCount(p) > before;
}

/** Começa o dia/semana novos (as missões contam a partir daqui). */
export function refreshPeriods(p: Progress): void {
  const g = goalState(p);
  const dk = dayKey(), wk = weekKey();
  if (g.day?.key !== dk) g.day = { key: dk, base: { ...g.stats }, claimed: [] };
  if (g.week?.key !== wk) g.week = { key: wk, base: { ...g.stats }, claimed: [] };
}

export function goalsOf(kind: GoalKind): Goal[] {
  if (kind === 'daily') return pickGoals(DAILY_POOL, 4, dayKey());
  if (kind === 'weekly') return pickGoals(WEEKLY_POOL, 3, weekKey());
  return ACHIEVEMENTS;
}

/** Quanto já foi feito da meta (no período, para missões; no total, para conquistas). */
export function goalValue(p: Progress, goal: Goal, kind: GoalKind): number {
  refreshPeriods(p);
  const g = goalState(p);
  const cur = g.stats[goal.stat] ?? 0;
  if (kind === 'ach' || MAX_STATS.has(goal.stat)) return cur;
  const per = kind === 'daily' ? g.day! : g.week!;
  return cur - (per.base[goal.stat] ?? 0);
}

export function isClaimed(p: Progress, goal: Goal, kind: GoalKind): boolean {
  const g = goalState(p);
  if (kind === 'ach') return g.ach.includes(goal.id);
  return (kind === 'daily' ? g.day : g.week)?.claimed.includes(goal.id) ?? false;
}

export function isReady(p: Progress, goal: Goal, kind: GoalKind): boolean {
  return !isClaimed(p, goal, kind) && goalValue(p, goal, kind) >= goal.target;
}

/** Metas prontas para resgatar (selo no botão). */
export function readyCount(p: Progress): number {
  let n = 0;
  for (const k of ['daily', 'weekly', 'ach'] as GoalKind[]) for (const goal of goalsOf(k)) if (isReady(p, goal, k)) n++;
  return n;
}

/** Ouro das missões cresce com o nível (as gemas e tíquetes não). */
export function scaledReward(p: Progress, goal: Goal, kind: GoalKind): GoalReward {
  const r = goal.reward;
  return kind === 'ach' || !r.gold ? r : { ...r, gold: Math.round(r.gold * (1 + p.level * 0.08)) };
}

export function markClaimed(p: Progress, goal: Goal, kind: GoalKind): void {
  const g = goalState(p);
  if (kind === 'ach') g.ach.push(goal.id);
  else (kind === 'daily' ? g.day! : g.week!).claimed.push(goal.id);
}
