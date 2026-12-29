import { CLASSES, getItem, hasItem, hasStage, LEGACY_STAGE_IDS } from '../data';
import { STARTER_WEAPON, usableBy } from '../data/gear';
import { expToNext, legacyExpToNext } from './stats';
import type { Slot } from '../types';

const SAVE_KEY = 'lumen-save-v1';
const BROKEN_KEY = 'lumen-save-v1-ilegivel';

export interface Progress {
  level: number;
  exp: number;
  gold: number;
  owned: string[];
  equipped: Partial<Record<Slot, string>>;
  /** true = o traje aparece; false = aparecem as peças de roupa (o último equipado; os bônus dos dois valem) */
  costumeOn?: boolean;
  cleared: string[];
  /** estado das missões: ativa (com contagem) ou entregue */
  quests: Record<string, QuestState>;
  /** estrelas por fase (bits: 1 = vencer, 2 = rapidez, 4 = pouco dano) */
  stars: Record<string, number>;
  /** poderes nos 4 botões, por classe */
  skillSlots?: Record<string, string[]>;
  /** classe escolhida (vazio = ainda não escolheu) */
  classId?: string;
  /** versão do save (2 = nova curva de níveis) */
  version: number;
  /** gemas (só caem de chefes) */
  gems: number;
  /** itens empilháveis: id -> quantidade */
  bag: Record<string, number>;
  /** aprimoramento de cada equipamento (+0 a +10) */
  upgrades: Record<string, number>;
  /** cartas equipadas (2) e runa (1) */
  cards: (string | null)[];
  rune: string | null;
  /** próxima fase começa com evento (Passe de Evento) */
  eventPass?: boolean;
  /** próxima arena com recompensas dobradas (Passe VIP) */
  vipPass?: boolean;
  /** eventos vencidos: chefe -> bits (1 = Difícil, 2 = Épico) */
  eventsCleared?: Record<string, number>;
  /** equipamentos já vistos no inventário (os outros aparecem com o selo "N" de novo) */
  seen?: string[];
  /** estatísticas, missões diárias/semanais e conquistas (src/game/goals.ts) */
  goals?: import('./goals').GoalState;
  /** melhor andar vencido na Torre */
  towerBest?: number;
  /** recompensas do passe de batalha já resgatadas */
  passClaimed?: string[];
}

export interface QuestState {
  status: 'active' | 'done';
  count: number;
}

export function newProgress(): Progress {
  return {
    level: 1,
    exp: 0,
    gold: 60,
    owned: ['training_sword'],
    equipped: { weapon: 'training_sword' },
    cleared: [],
    quests: {},
    stars: {},
    version: 2,
    gems: 0,
    bag: { pot_hp: 3, pot_mp: 2 },
    upgrades: {},
    cards: [null, null],
    rune: null,
  };
}

/** Quanto vale um Prisma (gema arco-íris). */
export const PRISM_GEMS = 5;

type Dict = Record<string, unknown>;
const isObj = (v: unknown): v is Dict => typeof v === 'object' && v !== null && !Array.isArray(v);
const dict = (v: unknown): Dict => (isObj(v) ? v : {});
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const whole = (v: unknown, min: number, def: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.floor(v)) : def);
/** Só as entradas com número finito e não negativo. */
const counts = (v: unknown): Record<string, number> =>
  Object.fromEntries(Object.entries(dict(v)).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]) && e[1] >= 0));

/** Confere campo por campo: um valor inválido volta ao padrão sem derrubar o resto do save. */
function sanitize(raw: Dict): Progress {
  const base = newProgress();
  const p = { ...base, ...raw } as Progress;
  p.level = whole(raw.level, 1, 1);
  p.exp = whole(raw.exp, 0, 0);
  p.gold = whole(raw.gold, 0, 0);
  p.gems = whole(raw.gems, 0, 0);
  p.version = whole(raw.version, 0, 0);
  p.towerBest = whole(raw.towerBest, 0, 0);
  p.owned = Array.isArray(raw.owned) ? strings(raw.owned) : base.owned;
  p.cleared = strings(raw.cleared);
  p.equipped = Object.fromEntries(Object.entries(dict(raw.equipped)).filter((e) => typeof e[1] === 'string'));
  p.quests = Object.fromEntries(Object.entries(dict(raw.quests))
    .filter((e): e is [string, Dict] => isObj(e[1]) && (e[1].status === 'active' || e[1].status === 'done'))
    .map(([id, q]) => [id, { status: q.status as QuestState['status'], count: whole(q.count, 0, 0) }]));
  p.stars = counts(raw.stars);
  p.bag = isObj(raw.bag) ? counts(raw.bag) : raw.bag === undefined ? base.bag : {};
  p.upgrades = counts(raw.upgrades);
  p.cards = Array.isArray(raw.cards) ? [0, 1].map((i) => { const c = (raw.cards as unknown[])[i]; return typeof c === 'string' ? c : null; }) : [null, null];
  p.rune = typeof raw.rune === 'string' ? raw.rune : null;
  p.classId = typeof raw.classId === 'string' ? raw.classId : undefined;
  p.skillSlots = isObj(raw.skillSlots) ? Object.fromEntries(Object.entries(raw.skillSlots).filter((e) => Array.isArray(e[1])).map(([c, ids]) => [c, (ids as unknown[]).map((id) => (typeof id === 'string' ? id : ''))])) : undefined;
  p.eventsCleared = counts(raw.eventsCleared);
  p.costumeOn = typeof raw.costumeOn === 'boolean' ? raw.costumeOn : undefined;
  p.goals = undefined;
  if (isObj(raw.goals)) {
    const g = raw.goals;
    const period = (v: unknown) => (isObj(v) && typeof v.key === 'string' ? { key: v.key, base: counts(v.base), claimed: strings(v.claimed) } : undefined);
    p.goals = { stats: counts(g.stats), ach: strings(g.ach), day: period(g.day), week: period(g.week) };
  }
  return p;
}

export function loadProgress(): Progress {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return newProgress();
    const parsed: unknown = JSON.parse(raw);
    if (!isObj(parsed)) throw new Error('save não é um objeto');
    const p = sanitize(parsed);
    if (p.version < 2) migrateLevels(p);
    // Prismas de versões antigas ficavam na bolsa sem uso nenhum
    if (p.bag.gem_rainbow) { p.gems += p.bag.gem_rainbow * PRISM_GEMS; delete p.bag.gem_rainbow; }
    // capacetes dos sets viraram halos da mesma raridade
    const helm = (id: string) => id.replace(/^ar_\w+?_helmet_(\d)$/, 'hl_$1');
    p.owned = [...new Set(p.owned.map(helm))];
    for (const slot of Object.keys(p.equipped) as Slot[]) { const id = p.equipped[slot]; if (id) p.equipped[slot] = helm(id); }
    p.upgrades = Object.fromEntries(Object.entries(p.upgrades).map(([k, v]) => [helm(k), v]));
    // machados e lanças saíram do jogo (cada classe tem a sua arma): viram espadas da mesma raridade
    const axe = (id: string) => id.replace(/^wp_(axe|spear)_(\d)$/, 'wp_sword_$2');
    p.owned = [...new Set(p.owned.map(axe))];
    for (const slot of Object.keys(p.equipped) as Slot[]) { const id = p.equipped[slot]; if (id) p.equipped[slot] = axe(id); }
    p.upgrades = Object.fromEntries(Object.entries(p.upgrades).map(([k, v]) => [axe(k), v]));
    if (Array.isArray(p.seen)) p.seen = strings(p.seen).map(axe);
    // descarta itens que não existem mais (conteúdo mudou entre versões)
    p.owned = p.owned.filter(hasItem);
    // saves de antes do selo "novo": tudo o que já tinha conta como visto
    p.seen = Array.isArray(p.seen) ? p.seen : [...p.owned];
    p.passClaimed = strings(p.passClaimed);
    // classes que saíram do jogo (Arqueiro, Lutador, Lanceiro): vira Guerreiro
    if (p.classId && !CLASSES.some((c) => c.id === p.classId)) p.classId = 'warrior';
    if (p.skillSlots) p.skillSlots = Object.fromEntries(Object.entries(p.skillSlots).filter(([c]) => CLASSES.some((k) => k.id === c)));
    p.cleared = [...new Set(p.cleared.map((id) => LEGACY_STAGE_IDS[id] ?? id).filter(hasStage))];
    for (const slot of Object.keys(p.equipped) as Slot[]) {
      const id = p.equipped[slot];
      if (!id || !p.owned.includes(id)) delete p.equipped[slot];
    }
    fitWeapon(p);
    return p;
  } catch (err) {
    // começa de novo, mas guarda o texto original: o próximo salvamento apagaria a única cópia
    console.error('Save ilegível; cópia em ' + BROKEN_KEY, err);
    try { if (raw) localStorage.setItem(BROKEN_KEY, raw); } catch { /* sem espaço */ }
    return newProgress();
  }
}

/** Converte o nível de saves antigos para a nova curva mantendo toda a EXP já ganha. */
function migrateLevels(p: Progress): void {
  let total = p.exp;
  for (let l = 1; l < p.level; l++) total += legacyExpToNext(l);
  p.level = 1;
  while (total >= expToNext(p.level)) { total -= expToNext(p.level); p.level++; }
  p.exp = total;
  p.version = 2;
}

export function saveProgress(p: Progress): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(p));
  } catch {
    /* navegador sem armazenamento: o jogo continua, só não salva */
  }
}

/** A arma equipada tem que ser a da classe: senão equipa a melhor arma da classe que o jogador tem
 * (ou a arma inicial da classe). Retorna true se trocou. */
export function fitWeapon(p: Progress): boolean {
  const cls = p.classId ?? 'warrior';
  const cur = p.equipped.weapon;
  if (cur && hasItem(cur) && usableBy(getItem(cur), cls)) return false;
  const mine = p.owned.filter((id) => hasItem(id) && getItem(id).slot === 'weapon' && usableBy(getItem(id), cls));
  const best = mine.sort((a, b) => (getItem(b).atk ?? 0) - (getItem(a).atk ?? 0))[0];
  const starter = STARTER_WEAPON[cls] ?? 'training_sword';
  if (!best && !p.owned.includes(starter)) p.owned.push(starter);
  p.equipped.weapon = best ?? starter;
  return true;
}
