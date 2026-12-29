// Inteligência dos inimigos: quem ataca e quem cerca, desvio, defesa, sequências de golpes, fases dos chefes e os
// golpes que deixam algo no cenário (ondas no chão, chuva, nuvens). O World cuida da física, do dano e do desenho.
//
// Quanto mais avançada a fase, mais esperto o inimigo: tudo sai de `smarts()` (0 a 1).
import type { AbilityDef, EnemyDef } from '../types';
import { getEnemy } from '../data';
import { VIEW_W } from '../engine/view';
import { GRAVITY, JUMP_SPEED, segY } from './terrain';
import { bossFx, enemyBox, PLAYER_H, type Enemy, type World } from './world';

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Esperteza de 0 a 1 pelo nível da fase. Chefe intermediário e chefe da região ficam acima dos comuns. */
export function smarts(stageLevel: number, def: EnemyDef): number {
  const k = clamp((stageLevel - 1) / 101, 0, 1);
  return Math.min(1, 0.15 + 0.85 * Math.pow(k, 0.75) + (def.boss ? (def.hp >= 600 ? 0.25 : 0.15) : 0));
}

/** O que cada esperteza sabe fazer. */
export function tactics(iq: number) {
  return {
    /** quantos comuns atacam ao mesmo tempo; os outros cercam */
    attackers: 2 + Math.round(iq),
    dodge: lerp(0.1, 0.55, iq),
    dodgeCd: lerp(5, 2.4, iq),
    /** segundos até reagir ao golpe do jogador */
    react: lerp(0.22, 0.09, iq),
    /** golpes seguidos do ataque básico */
    combo: iq < 0.28 ? 1 : iq < 0.65 ? 2 : 3,
    /** golpes levados em seguida até escapar */
    escape: Math.round(lerp(7, 4, iq)),
    /** quanto antecipa o movimento do jogador */
    lead: iq * 0.8,
    windup: lerp(1, 0.8, iq),
    cooldown: lerp(1.05, 0.9, iq),
  };
}

/** Memória de cada inimigo. */
export interface Mind {
  iq: number;
  /** velocidade atual, suavizada (acelera e freia em vez de mudar de repente) */
  walk: number;
  /** tem a vez de atacar */
  token: boolean;
  tokenT: number;
  /** lado do jogador em que quer ficar (-1 esquerda, 1 direita) */
  side: number;
  slot: number;
  dodgeCd: number;
  dodgeVx: number;
  dodgeVy: number;
  reactT: number;
  react: 'back' | 'jump' | 'guard' | null;
  /** último golpe do jogador já avaliado */
  seen: number;
  shots: WeakSet<object>;
  hits: number;
  hitsT: number;
  comboMax: number;
  feint: boolean;
  /** disparos que faltam na rajada */
  volley: number;
  /** ataques especiais que o chefe ainda emenda antes de abrir a guarda */
  chain: number;
  lastAbility: number;
  strafe: number;
  strafeT: number;
  lastState: Enemy['state'] | null;
  lastTimer: number;
}

export function newMind(iq: number): Mind {
  return {
    iq, walk: 0, token: false, tokenT: 0, side: 0, slot: 0, dodgeCd: 1 + Math.random() * 2, dodgeVx: 0, dodgeVy: 0,
    reactT: 0, react: null, seen: -1, shots: new WeakSet(), hits: 0, hitsT: 0, comboMax: 0, feint: false, volley: 0,
    chain: 0, lastAbility: -1, strafe: 0, strafeT: 0, lastState: null, lastTimer: 0,
  };
}

interface GroundWave { x: number; y: number; dir: number; speed: number; left: number; atk: number; color: string; hit: boolean; t: number }
interface Mark { x: number; y: number; t: number; delay: number; atk: number; color: string; fx?: string; r: number }
interface Zone { x: number; y: number; r: number; t: number; dur: number; tick: number; atk: number; color: string }

/** Golpe especial que este inimigo já sabe usar (pela esperteza e pela fase do chefe). */
export function unlocked(a: AbilityDef, iq: number, phase: number): boolean {
  return iq >= (a.iq ?? 0) && phase >= (a.phase ?? 1);
}

const BUSY = new Set<Enemy['state']>(['windup', 'ability', 'charging', 'leaping']);
const FAR = new Set<AbilityDef['kind']>(['shoot', 'volley', 'zone', 'wave']);
const KNIGHTS = new Set(['iron_sentinel', 'night_knight', 'iron_colossus']);

export class EnemyAI {
  waves: GroundWave[] = [];
  marks: Mark[] = [];
  zones: Zone[] = [];
  /** cada golpe ou poder do jogador soma 1: os inimigos reagem a cada um uma vez só */
  attackId = 0;
  private pvx = 0;
  private lastX = NaN;
  private planT = 0;
  /** próximo golpe à distância de um comum: o grupo se reveza em vez de encher a tela de tiros */
  private nextShot = 0;

  constructor(private w: World) {}

  // ───────────────────────── grupo ─────────────────────────

  /** Uma vez por quadro: acompanha o jogador e decide quem ataca, quem cerca e de que lado. */
  begin(dt: number): void {
    const p = this.w.player;
    if (Number.isFinite(this.lastX)) this.pvx += (clamp((p.x - this.lastX) / dt, -400, 400) - this.pvx) * Math.min(1, dt * 8);
    this.lastX = p.x;
    this.planT -= dt;
    if (this.planT <= 0) { this.planT = 0.25; this.plan(); }
  }

  private plan(): void {
    const p = this.w.player;
    const mobs = this.w.enemies.filter((e) => !e.dead && !e.def.boss);
    if (!mobs.length) return;
    const iq = Math.max(...mobs.map((e) => e.mind.iq));
    // com chefe em cena os ajudantes atacam menos, para a luta continuar legível
    const max = Math.max(1, tactics(iq).attackers - (this.w.boss ? 1 : 0));
    const now = this.w.time;
    const score = (e: Enemy) => Math.abs(e.x - p.x) + Math.abs(e.y - p.y) * 1.5
      - (BUSY.has(e.state) ? 1000 : 0) - (e.mind.token && now - e.mind.tokenT < 3 ? 120 : 0) + (e.mind.token && now - e.mind.tokenT > 6 ? 300 : 0);
    const order = [...mobs].sort((a, b) => score(a) - score(b));
    let left = 0, right = 0;
    order.forEach((e, i) => {
      const m = e.mind, token = i < max;
      if (token !== m.token) { m.token = token; m.tokenT = now; }
      m.slot = Math.max(0, i - max);
      // cerco: mantém o lado em que está, mas quem sobra num lado cheio dá a volta
      let side = Math.sign(e.x - p.x) || 1;
      if (m.iq > 0.2 || i > 1) { if (side > 0 && right > left) side = -1; else if (side < 0 && left > right) side = 1; }
      if (side > 0) right++; else left++;
      m.side = side;
    });
  }

  // ───────────────────────── cada inimigo ─────────────────────────

  /** Guarda a duração total sempre que o estado ou o cronômetro recomeça (a animação acompanha o tempo real). */
  trackDuration(e: Enemy): void {
    const m = e.mind;
    if (e.state !== m.lastState || e.timer > m.lastTimer) e.stateDur = Math.max(0.01, e.timer);
    m.lastState = e.state;
    m.lastTimer = e.timer;
  }

  /** Decide o que o inimigo faz neste quadro. Retorna a velocidade horizontal desejada. */
  think(e: Enemy, dt: number): number {
    const w = this.w, p = w.player, m = e.mind, d = e.def, T = tactics(m.iq);
    if (d.shape === 'flyer') e.vy = 0;
    m.dodgeCd -= dt;
    m.hitsT -= dt;
    if (m.hitsT <= 0) m.hits = 0;
    if (e.hitStun > 0) { e.hitStun -= dt; m.walk = 0; return 0; }
    const dx = p.x - e.x, dy = p.y - e.y, adx = Math.abs(dx);
    if (e.state === 'chase' || e.state === 'recover') e.facing = Math.sign(dx) || e.facing;
    if (!p.dead) this.watch(e, dt, dx, T);

    switch (e.state) {
      case 'windup': return this.windup(e, dt, dx, T);
      case 'ability':
        e.timer -= dt;
        if (e.timer <= 0) this.execute(e);
        return 0;
      case 'charging': return this.charge(e, dt);
      case 'leaping': return this.leap(e, dt);
      case 'dodge':
        e.timer -= dt;
        e.moving = true;
        if (d.shape === 'flyer') e.vy = m.dodgeVy;
        if (e.timer <= 0) { e.state = 'chase'; m.walk = 0; }
        return this.edge(e, m.dodgeVx);
      case 'guard':
        e.timer -= dt;
        e.facing = Math.sign(dx) || e.facing;
        // fim da defesa: contra-ataca se o jogador ficou perto
        if (e.timer <= 0) { e.state = 'chase'; if (!p.dead && adx < d.attackRange + p.radius && w.overlapsPlayer(e, 6)) this.startWindup(e, 0.7); }
        return 0;
      case 'recover':
        e.timer -= dt;
        if (e.timer <= 0) e.state = 'chase';
        break;
      case 'chase': break;
    }
    if (p.dead) return this.ease(e, 0, dt);
    if (e.state === 'chase' && this.tryAbility(e, dx, dy)) return 0;
    const inReach = adx < d.attackRange + p.radius && w.overlapsPlayer(e, 6);
    if (e.state === 'chase' && inReach && (m.token || d.boss || adx < d.attackRange * 0.6) && (e.onGround || d.shape === 'flyer')) {
      this.startWindup(e, 1);
      return 0;
    }
    return d.shape === 'flyer' ? this.fly(e, dt) : this.walk(e, dt, dx, dy);
  }

  private ease(e: Enemy, walk: number, dt: number): number {
    e.mind.walk += (walk - e.mind.walk) * Math.min(1, dt * 9);
    if (Math.abs(e.mind.walk) < 4 && walk === 0) e.mind.walk = 0;
    e.moving = Math.abs(e.mind.walk) > 8 && (e.onGround || e.def.shape === 'flyer');
    return e.mind.walk;
  }

  /** Distância do jogador em que este inimigo quer estar agora. */
  private wantedGap(e: Enemy, dt: number): number {
    const m = e.mind, d = e.def;
    const reach = d.attackRange * 0.7 + this.w.player.radius;
    m.strafeT -= dt;
    if (m.strafeT <= 0) { m.strafeT = 0.6 + Math.random() * 1.1; m.strafe = Math.random(); }
    if (d.boss) {
      // depois de atacar o chefe às vezes abre distância e volta
      return e.state === 'recover' && d.shape !== 'golem' ? reach + 50 + m.strafe * 70 : reach;
    }
    if (d.shape === 'mushroom' && (d.abilities ?? []).some((a) => a.kind === 'shoot' || a.kind === 'volley')) return 120 + m.strafe * 60;
    if (e.state === 'recover') return reach + (d.shape === 'beast' ? 70 : 25) + m.strafe * 30;
    if (m.token) return reach;
    // cerca de longe, indo e voltando, à espera da vez
    return 88 + Math.min(4, m.slot) * 26 + m.strafe * 46;
  }

  private walk(e: Enemy, dt: number, dx: number, dy: number): number {
    const w = this.w, p = w.player, m = e.mind, adx = Math.abs(dx);
    const side = e.def.boss ? -Math.sign(dx) || 1 : m.side || -Math.sign(dx) || 1;
    let goal = p.x + side * this.wantedGap(e, dt);
    const [lo, hi] = this.bounds();
    goal = clamp(goal, lo + e.radius, hi - e.radius);
    const off = goal - e.x;
    // corre quando está longe; quem tem a vez chega mais decidido
    const haste = (adx > 230 ? 1.35 : 1) * (e.state === 'recover' ? 0.75 : m.token || e.def.boss ? 1 + m.iq * 0.25 : 0.9);
    let walk = Math.abs(off) > 6 ? Math.sign(off) * e.speed * haste * Math.min(1, Math.abs(off) / 26 + 0.25) : 0;
    const plat = w.terrain.platformAt(e.x, e.y);
    // não cai da plataforma à toa (só se o jogador estiver mais embaixo). Fora da tela durante a onda ele desce:
    // o jogador não pode ir até lá e a onda nunca terminaria
    const outside = w.waveActive && (e.x < w.camX || e.x > w.camX + VIEW_W);
    if (plat && walk !== 0 && dy <= 20 && !outside) {
      const nx = e.x + Math.sign(walk) * e.radius;
      if (nx < plat.x0 || nx > plat.x1) { walk = 0; m.walk = 0; }
    }
    if (e.onGround && e.jumpCd <= 0) {
      // jogador mais alto e perto: pula atrás dele; dando a volta: salta por cima
      if (dy < -40 && adx < 130) this.hop(e, 0.9 + Math.random() * 0.1);
      else if (m.token && Math.sign(-dx) !== side && adx < 46 && adx > 20 && e.def.shape !== 'golem' && !e.def.boss) this.hop(e, 0.75);
    }
    // jogador mais embaixo: desce da plataforma
    if (plat && dy > 40 && adx < 70) e.dropT = 0.3;
    return this.ease(e, walk, dt);
  }

  private hop(e: Enemy, k: number): void {
    e.vy = -JUMP_SPEED * k;
    e.onGround = false;
    e.jumpCd = 1.3 + Math.random();
  }

  /** Voadores: quem tem a vez desce até o peito do jogador; os outros rondam por cima. */
  private fly(e: Enemy, dt: number): number {
    const p = this.w.player, m = e.mind, t = this.w.time + e.seed;
    const chest = p.y + e.radius * 2.6 - 26;
    let tx: number, ty: number;
    if (e.state === 'chase' && (m.token || e.def.boss)) {
      tx = p.x - Math.sign(p.x - e.x || 1) * (e.def.attackRange * 0.7 + p.radius);
      ty = chest + Math.sin(t * 2) * 8;
    } else {
      tx = p.x + Math.cos(t * 1.1) * (90 + m.slot * 22) + m.side * 25;
      ty = chest - 62 - m.slot * 8 + Math.sin(t * 2.2) * 22;
    }
    const [lo, hi] = this.bounds();
    tx = clamp(tx, lo + e.radius, hi - e.radius);
    const mx = tx - e.x, my = ty - e.y, ml = Math.hypot(mx, my);
    if (ml <= 3) return this.ease(e, 0, dt);
    const speed = e.speed * (1 + m.iq * 0.2) * Math.min(1, ml / 24 + 0.2);
    e.vy = (my / ml) * speed * 0.8;
    return this.ease(e, (mx / ml) * speed, dt);
  }

  /** Limites da área de luta (a tela durante a onda, senão o mapa). */
  private bounds(): [number, number] {
    const w = this.w;
    return w.waveActive ? [w.camX, w.camX + VIEW_W] : [0, w.stage.width];
  }

  /** Impede que recuos e saltos levem o inimigo para fora da área de luta. */
  private edge(e: Enemy, vx: number): number {
    const [lo, hi] = this.bounds();
    return (vx < 0 && e.x < lo + e.radius) || (vx > 0 && e.x > hi - e.radius) ? 0 : vx;
  }

  // ───────────────────────── golpe básico ─────────────────────────

  private startWindup(e: Enemy, k: number): void {
    const T = tactics(e.mind.iq), m = e.mind;
    e.comboStep = 0;
    m.comboMax = Math.floor(Math.random() * T.combo + (e.def.boss ? 0.6 : 0.25));
    m.feint = m.iq > 0.45 && e.def.shape !== 'golem' && Math.random() < 0.14;
    m.walk = 0;
    e.state = 'windup';
    e.timer = Math.max(0.28, e.def.windup * T.windup * k * (e.enraged ? 0.8 : 1));
  }

  private windup(e: Enemy, dt: number, dx: number, T: ReturnType<typeof tactics>): number {
    const w = this.w, p = w.player, d = e.def, m = e.mind;
    e.timer -= dt;
    if (e.timer > 0) return 0;
    if (m.feint) { m.feint = false; this.dodge(e, 'back', 0.22); return 0; }
    const reach = d.attackRange + p.radius;
    const step = e.comboStep;
    if (!p.dead && Math.abs(dx) < reach && Math.sign(dx) === e.facing && w.overlapsPlayer(e, 10)) {
      w.hitPlayer(e, step === 0 ? 1 : step === 1 ? 0.65 : 0.9);
    }
    e.strike = 1;
    e.atkAlt++;
    // sequência: avança e bate de novo se o jogador continua por perto
    if (step < m.comboMax && step < 2 && !p.dead && Math.abs(dx) < reach + 55 && Math.abs(p.y - e.y) < 60) {
      e.comboStep = step + 1;
      e.facing = Math.sign(dx) || e.facing;
      e.vx = e.facing * clamp(Math.abs(dx) * 4, 90, 260);
      e.timer = Math.max(0.3, d.windup * (step === 1 ? 0.75 : 0.6));
      return 0;
    }
    e.state = 'recover';
    e.timer = d.attackCooldown * (e.enraged ? 0.6 : 1) * T.cooldown;
    return 0;
  }

  // ───────────────────────── desvio e defesa ─────────────────────────

  /** Observa os golpes e projéteis do jogador e reage com um pequeno atraso. */
  private watch(e: Enemy, dt: number, dx: number, T: ReturnType<typeof tactics>): void {
    const w = this.w, p = w.player, m = e.mind;
    const guards = e.def.shape === 'golem' && (!e.def.boss || KNIGHTS.has(e.def.id));
    const heavy = guards || (e.def.shape === 'golem' && !!e.def.boss) || e.def.shape === 'mushroom';
    const free = e.state === 'chase' || e.state === 'recover' || (e.state === 'windup' && m.iq > 0.6 && !e.def.boss);
    const chance = T.dodge * (e.def.boss ? 0.6 : guards ? 0.65 : 1);
    if (m.seen !== this.attackId) {
      m.seen = this.attackId;
      const facing = Math.sign(e.x - p.x) === p.facing;
      if (this.attackId > 0 && facing && Math.abs(dx) < e.radius + 95 && w.overlapsPlayer(e, 20)) this.plot(e, guards ? 'guard' : heavy ? null : 'back', free, chance, T.react);
    }
    for (const pr of w.projectiles) {
      const gap = (e.x - pr.x) * pr.dir;
      if (gap < 0 || gap > 150 || m.shots.has(pr)) continue;
      const b = enemyBox(e);
      if (pr.y < b.top - 10 || pr.y > b.bottom + 10) continue;
      m.shots.add(pr);
      this.plot(e, guards ? 'guard' : heavy ? null : 'jump', free, chance, T.react * 0.5);
    }
    if (m.react) {
      m.reactT -= dt;
      if (m.reactT <= 0) { const r = m.react; m.react = null; if (free) this.dodge(e, r, 0.3); }
    }
  }

  private plot(e: Enemy, kind: Mind['react'], free: boolean, chance: number, delay: number): void {
    const m = e.mind;
    if (!kind || !free || m.react || m.dodgeCd > 0 || Math.random() > chance) return;
    if (e.def.shape !== 'flyer' && !e.onGround) return;
    m.react = kind;
    m.reactT = delay;
  }

  private dodge(e: Enemy, kind: 'back' | 'jump' | 'guard', dur: number): void {
    const p = this.w.player, m = e.mind, T = tactics(m.iq);
    m.dodgeCd = T.dodgeCd * (0.8 + Math.random() * 0.5);
    m.walk = 0;
    const away = Math.sign(e.x - p.x) || -e.facing;
    if (kind === 'guard') { e.state = 'guard'; e.timer = lerp(0.6, 0.9, m.iq); e.facing = -away; return; }
    e.state = 'dodge';
    e.timer = dur;
    const flyer = e.def.shape === 'flyer';
    if (kind === 'jump') {
      m.dodgeVx = -away * 60;
      m.dodgeVy = -230;
      e.timer = flyer ? 0.3 : 0.5;
      if (!flyer) { e.vy = -JUMP_SPEED * 0.92; e.onGround = false; }
    } else {
      // os mais espertos às vezes passam por trás do jogador em vez de recuar
      const through = !e.def.boss && m.iq > 0.55 && Math.random() < 0.35;
      m.dodgeVx = through ? -away * 430 : away * 300;
      m.dodgeVy = flyer ? -170 : 0;
      if (through) e.timer = Math.min(0.42, (Math.abs(p.x - e.x) + 55) / 430);
      if (!flyer) { e.vy = through ? -330 : -210; e.onGround = false; }
    }
    this.w.burst(e.x, e.y, 2, 6, '#c8b090', 90, 2.4, 100);
  }

  /** Quanto do dano passa. Defendendo de frente, pouco; golpe pesado quebra a defesa. */
  guardMul(e: Enemy, knock: number, heavy: boolean): number {
    if (e.state !== 'guard' || knock === 0 || Math.sign(knock) === e.facing) return 1;
    if (heavy) {
      e.state = 'recover';
      e.timer = 1;
      this.w.floatText(e.x, e.y - e.radius * 2.6 - 18, 'DEFESA QUEBRADA', '#ffb060', 11, 0.8);
      return 0.8;
    }
    this.w.floatText(e.x, e.y - e.radius * 2.6 - 18, 'BLOQUEIO', '#9fd3ff', 11, 0.6);
    return 0.35;
  }

  /** Depois de levar dano: interrompe o que fazia ou, se apanhou demais em seguida, escapa. */
  hurt(e: Enemy): void {
    const m = e.mind;
    m.hits++;
    m.hitsT = 1.1;
    if (e.state === 'guard') { e.hitStun = 0; e.vx *= 0.3; return; }
    if (e.def.boss) return;
    m.volley = 0;
    if (e.state === 'windup' || e.state === 'ability' || e.state === 'leaping' || e.state === 'dodge') { e.state = 'recover'; e.timer = 0.4; }
    if (m.hits >= tactics(m.iq).escape && m.dodgeCd <= 0 && e.def.shape !== 'mushroom' && m.iq > 0.3) {
      m.hits = 0;
      e.hitStun = 0;
      this.dodge(e, e.def.shape === 'golem' ? 'guard' : 'back', 0.32);
    }
  }

  // ───────────────────────── ataques especiais ─────────────────────────

  /** Onde o jogador deve estar daqui a t segundos (os mais espertos antecipam melhor). */
  private aimX(e: Enemy, t: number): number {
    const [lo, hi] = this.bounds();
    return clamp(this.w.player.x + this.pvx * t * tactics(e.mind.iq).lead, lo + 20, hi - 20);
  }

  /** Escolhe o ataque especial que mais faz sentido agora, evitando repetir o último. */
  private tryAbility(e: Enemy, dx: number, dy: number): boolean {
    const w = this.w, list = e.def.abilities, m = e.mind;
    if (!list?.length) return false;
    const ranged = e.def.shape === 'mushroom';
    if (!e.def.boss) {
      if (!m.token && !ranged) return false;
      const busy = w.enemies.filter((o) => !o.dead && !o.def.boss && (o.state === 'ability' || o.state === 'charging' || o.state === 'leaping')).length;
      if (busy >= (m.iq > 0.5 ? 2 : 1)) return false;
    }
    // fora da tela ninguém ataca: o jogador não veria o aviso
    if (w.waveActive && (e.x < w.camX || e.x > w.camX + VIEW_W)) return false;
    const adx = Math.abs(dx), air = !w.player.onGround;
    let best = -1, bestScore = 0;
    list.forEach((a, i) => {
      if (e.abilityCd[i] > 0 || !unlocked(a, m.iq, e.phase)) return;
      if (!e.def.boss && w.time < this.nextShot && FAR.has(a.kind)) return;
      let s = 0;
      switch (a.kind) {
        case 'slam': if (adx < a.radius * 0.8 && Math.abs(dy) < 50) s = air ? 0.4 : 1.4; break;
        case 'charge': if (adx > (e.def.boss ? 110 : 40) && adx < 460 && Math.abs(dy) < (e.def.shape === 'flyer' ? 130 : 60)) s = 1; break;
        case 'leap': if (adx > 60 && adx < a.range && e.onGround && Math.abs(dy) < 100) s = 1; break;
        case 'shoot': case 'volley': if (adx > 70 && adx < a.range) s = air ? 1.2 : 0.9; break;
        case 'burst': if (adx < 220) s = 0.9; break;
        case 'wave': if (adx > 40 && adx < a.range && Math.abs(dy) < 40 && e.onGround) s = air ? 0.4 : 1.1; break;
        case 'rain': if (adx < 420) s = 1; break;
        case 'zone': if (adx < 260 && !this.zones.some((z) => Math.abs(z.x - w.player.x) < z.r)) s = 1; break;
        case 'blink': if (adx > 90 && adx < 460 && w.player.onGround) s = 1.1; break;
        case 'summon': if (w.enemies.filter((o) => !o.dead && !o.def.boss).length < 5) s = 1; break;
      }
      if (s <= 0) return;
      s *= (i === m.lastAbility ? 0.35 : 1) * (0.5 + Math.random());
      if (s > bestScore) { bestScore = s; best = i; }
    });
    if (best < 0) return false;
    const a = list[best], T = tactics(m.iq);
    if (!e.def.boss && FAR.has(a.kind)) this.nextShot = w.time + (w.boss ? 3.2 : 2);
    e.state = 'ability';
    e.ability = best;
    m.lastAbility = best;
    m.walk = 0;
    m.volley = a.kind === 'volley' ? a.count : 0;
    e.timer = Math.max(0.4, a.windup * T.windup * (e.enraged ? 0.8 : 1));
    e.abilityCd[best] = a.cooldown * T.cooldown * (e.enraged ? 0.65 : 1);
    const p = w.player;
    e.target = a.kind === 'slam' ? { x: e.x, y: e.y } : { x: a.kind === 'charge' || a.kind === 'leap' ? this.aimX(e, 0.35) : p.x, y: p.y };
    if (a.kind !== 'slam' && a.kind !== 'summon') e.facing = Math.sign(dx) || e.facing;
    return true;
  }

  /** Volta à luta depois de um especial. Chefes emendam outro golpe conforme a fase, e só então abrem a guarda. */
  private finish(e: Enemy, rest: number): void {
    const m = e.mind;
    e.state = 'recover';
    e.timer = rest * (e.enraged ? 0.7 : 1);
    if (!e.def.boss) return;
    if (m.chain > 0 && Math.random() < 0.2 + m.iq * 0.3) {
      m.chain--;
      e.timer = 0.3;
      // libera um golpe diferente do último
      const i = (e.def.abilities ?? []).findIndex((a, k) => k !== m.lastAbility && a.kind !== 'summon' && unlocked(a, m.iq, e.phase) && e.abilityCd[k] < 2.5);
      if (i >= 0) e.abilityCd[i] = 0;
    } else {
      m.chain = e.phase - 1;
      e.timer += 0.35;
    }
  }

  private execute(e: Enemy): void {
    const w = this.w, p = w.player, m = e.mind;
    const a = e.def.abilities![e.ability];
    e.strike = 1;
    switch (a.kind) {
      case 'slam':
        this.shock(e, a.radius, a.damageMul);
        this.finish(e, 0.9);
        break;
      case 'charge': {
        const t = e.target ?? { x: p.x, y: p.y };
        const dir = Math.sign(t.x - e.x) || e.facing;
        const dist = Math.abs(t.x - e.x) + 140;
        e.facing = dir;
        e.chargeVx = dir * a.speed;
        // voadores mergulham na diagonal até a altura do peito
        const down = t.y + e.radius * 2.6 - 26 - e.y;
        e.chargeVy = e.def.shape === 'flyer' ? clamp(down / Math.max(0.25, Math.abs(t.x - e.x) / a.speed), -260, 260) : 0;
        e.chargeHit = false;
        e.state = 'charging';
        e.timer = Math.min(1.5, dist / a.speed);
        w.sound('swing');
        break;
      }
      case 'leap': {
        const tx = this.aimX(e, 0.5);
        const rise = Math.max(0, e.y - w.terrain.groundAt(tx));
        const h = Math.max(rise + 30, a.height);
        const flight = Math.sqrt((2 * h) / GRAVITY) * 2;
        e.facing = Math.sign(tx - e.x) || e.facing;
        e.vy = -Math.sqrt(2 * GRAVITY * h);
        e.onGround = false;
        e.chargeVx = clamp((tx - e.x) / flight, -520, 520);
        e.chargeHit = false;
        e.state = 'leaping';
        e.timer = 2.2;
        w.sound('swing');
        w.burst(e.x, e.y, 2, 10, '#c8b090', 140, 2.6, 200);
        break;
      }
      case 'shoot':
        this.fire(e, a.count, a.spread, a.speed, a.damageMul, a.color, a.range);
        w.sound('wind');
        this.finish(e, 0.9);
        break;
      case 'volley':
        e.facing = Math.sign(p.x - e.x) || e.facing;
        this.fire(e, 1, 0, a.speed, a.damageMul, a.color, a.range);
        w.sound('wind');
        if (--m.volley > 0) e.timer = 0.26;
        else this.finish(e, 0.9);
        break;
      case 'burst': {
        const { top, bottom } = enemyBox(e);
        const y = (top + bottom) / 2, off = Math.random() * Math.PI;
        for (let i = 0; i < a.count; i++) this.shot(e, e.x, y, off + (i / a.count) * Math.PI * 2, a.speed, a.damageMul, a.color, a.range);
        w.sound('magic');
        w.shake(5, 0.25);
        this.finish(e, 1.1);
        break;
      }
      case 'wave': {
        for (const dir of e.def.boss ? [-1, 1] : [e.facing]) {
          this.waves.push({ x: e.x + dir * e.radius, y: e.y, dir, speed: a.speed, left: a.range, atk: e.atk * a.damageMul, color: a.color, hit: false, t: 0 });
        }
        w.sound('thunder');
        w.shake(5, 0.25);
        w.burst(e.x, e.y, 4, 16, a.color, 200, 2.8, 260);
        this.finish(e, 1);
        break;
      }
      case 'rain':
        for (let i = 0; i < a.count; i++) {
          // a primeira cai onde o jogador vai estar, as outras fecham os lados
          const x = clamp(this.aimX(e, 0.8) + (i ? (i % 2 ? 1 : -1) * Math.ceil(i / 2) * a.gap : 0), 10, w.stage.width - 10);
          const y = w.terrain.surfacesAt(x).find((s) => s >= p.y - 4) ?? w.terrain.groundAt(x);
          this.marks.push({ x, y, t: 0, delay: 0.85 + i * 0.13, atk: e.atk * a.damageMul, color: a.color, r: 26, fx: bossFx(e.def, 'shot') });
        }
        w.sound('wave');
        this.finish(e, 1);
        break;
      case 'zone': {
        const x = this.aimX(e, 0.4);
        const y = w.terrain.surfacesAt(x).find((s) => s >= p.y - 4) ?? w.terrain.groundAt(x);
        if (this.zones.length >= 4) this.zones.shift();
        this.zones.push({ x, y, r: a.radius, t: 0, dur: a.duration, tick: 0, atk: e.atk * a.damageMul, color: a.color });
        w.sound('wind');
        this.finish(e, 0.8);
        break;
      }
      case 'blink': {
        w.burst(e.x, e.y, e.radius, 18, a.color, 160, 3, -20);
        const [lo, hi] = this.bounds();
        const gap = e.radius + p.radius + 14;
        // atrás do jogador; se não couber, do outro lado
        let x = p.x - p.facing * gap;
        if (x < lo + e.radius || x > hi - e.radius) x = p.x + p.facing * gap;
        e.x = clamp(x, lo + 4, hi - 4);
        e.y = e.def.shape === 'flyer' ? p.y + e.radius * 2.6 - 26 : w.terrain.surfacesAt(e.x).find((s) => s >= p.y - 4) ?? w.terrain.groundAt(e.x);
        e.vx = e.vy = 0;
        e.facing = Math.sign(p.x - e.x) || 1;
        w.burst(e.x, e.y, e.radius, 18, a.color, 160, 3, -20);
        w.sound('magic');
        this.startWindup(e, 1);
        e.timer = Math.max(0.42, e.timer * 0.8);
        break;
      }
      case 'summon': {
        const def = getEnemy(a.enemyId);
        for (let i = 0; i < a.count; i++) {
          const side = i % 2 === 0 ? 1 : -1;
          const mx = clamp(e.x + side * (50 + Math.random() * 30), 0, w.stage.width);
          const s = w.spawnEnemy(def, mx, Math.min(e.y - 30, w.terrain.groundAt(mx)), -side, true);
          w.burst(s.x, s.y, 10, 14, '#c49bff', 140, 2.5);
          const fx = bossFx(e.def, 'summon');
          if (fx) w.bossEffect(fx, s.x, s.y + 30, 0.7, -side, 0.6);
        }
        w.sound('wave');
        this.finish(e, 0.9);
        break;
      }
    }
  }

  /** Onda de choque em volta: pega quem estiver perto e na mesma altura (pular desvia!). */
  private shock(e: Enemy, radius: number, mul: number): void {
    const w = this.w, p = w.player;
    if (!p.dead && Math.abs(p.x - e.x) < radius + p.radius && Math.abs(p.y - e.y) < 24) w.hitPlayer(e, mul);
    w.shake(e.def.boss ? 7 : 4, 0.3);
    w.sound('thunder');
    w.effects.push({ kind: 'ring', x: e.x, y: e.y, dir: 1, radius, color: '#ff8060', life: 0.4, maxLife: 0.4 });
    w.burst(e.x, e.y, 4, e.def.boss ? 26 : 14, '#c8b090', 240, 3, 260);
    const fx = bossFx(e.def, 'slam');
    if (fx) for (const k of [-1, -0.45, 0.45, 1]) w.bossEffect(fx, e.x + k * radius * 0.8, e.y, 0.55, e.facing, Math.abs(k) < 0.5 ? 0.9 : 0.7);
  }

  private fire(e: Enemy, count: number, spread: number, speed: number, mul: number, color: string, range: number): void {
    const p = this.w.player, b = enemyBox(e);
    const y = (b.top + b.bottom) / 2, x = e.x + e.facing * e.radius * 0.7;
    const tx = this.aimX(e, Math.abs(p.x - e.x) / speed);
    const base = Math.atan2(p.y - PLAYER_H / 2 - y, tx - x);
    for (let i = 0; i < count; i++) this.shot(e, x, y, base + (count > 1 ? (i / (count - 1) - 0.5) * spread * 2 : 0), speed, mul, color, range);
  }

  private shot(e: Enemy, x: number, y: number, ang: number, speed: number, mul: number, color: string, range: number): void {
    this.w.enemyShots.push({ x, y, vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed, dist: 0, range, atk: e.atk * mul, color, r: 6, fx: bossFx(e.def, 'shot') });
  }

  private touch(e: Enemy, mul: number): void {
    const p = this.w.player;
    if (e.chargeHit || p.dead || Math.abs(p.x - e.x) >= e.radius + p.radius || !this.w.overlapsPlayer(e, 4)) return;
    e.chargeHit = true;
    this.w.hitPlayer(e, mul);
  }

  private charge(e: Enemy, dt: number): number {
    const w = this.w, a = e.def.abilities![e.ability];
    e.moving = true;
    e.timer -= dt;
    if (e.def.shape === 'flyer') {
      // passou do ponto mirado: volta a subir
      if (e.target && (e.x - e.target.x) * Math.sign(e.chargeVx) > 0) e.chargeVy = -150;
      e.vy = e.chargeVy;
    }
    if (Math.random() < 0.5) w.burst(e.x - e.facing * e.radius, e.y, 2, 1, '#c8b090', 60, 3, 100);
    this.touch(e, a.kind === 'charge' ? a.damageMul : 1);
    const minX = w.waveActive ? w.camX - 20 : 0;
    const maxX = w.waveActive ? w.camX + VIEW_W + 20 : w.stage.width;
    if (e.timer <= 0 || e.x < minX || e.x > maxX) {
      e.x = clamp(e.x, minX, maxX);
      w.shake(3, 0.15);
      this.finish(e, 1);
      return 0;
    }
    return e.chargeVx;
  }

  private leap(e: Enemy, dt: number): number {
    const a = e.def.abilities![e.ability];
    e.timer -= dt;
    e.moving = false;
    this.touch(e, 0.8);
    if (e.onGround || e.timer <= 0) {
      if (e.onGround && a.kind === 'leap') this.shock(e, a.radius, a.damageMul);
      this.finish(e, 0.9);
      return 0;
    }
    return this.edge(e, e.chargeVx);
  }

  // ───────────────────────── golpes que ficam no cenário ─────────────────────────

  update(dt: number): void {
    const w = this.w, p = w.player, t = w.terrain;
    for (const g of this.waves) {
      const step = g.speed * dt;
      g.x += g.dir * step;
      g.left -= step;
      g.t += dt;
      // corre pela superfície: desce degraus e para em paredes
      const plat = t.platforms.find((s) => g.x >= s.x0 && g.x <= s.x1 && Math.abs(segY(s, g.x) - g.y) < 8);
      const y = plat ? segY(plat, g.x) : t.groundAt(g.x);
      if (y < g.y - 34) { g.left = 0; w.burst(g.x, g.y, 6, 8, g.color, 140, 2.5); continue; }
      g.y = y;
      if (!g.hit && !p.dead && Math.abs(g.x - p.x) < 12 + p.radius * 0.6 && p.y > g.y - 16 && p.y < g.y + 10) {
        g.hit = true;
        w.damagePlayer(g.atk, g.dir, false);
      }
    }
    this.waves = this.waves.filter((g) => g.left > 0 && g.x > 0 && g.x < w.stage.width);
    for (const k of this.marks) {
      k.t += dt;
      if (k.t < k.delay) continue;
      if (!p.dead && Math.abs(k.x - p.x) < k.r + p.radius * 0.5 && p.y > k.y - 40 && p.y < k.y + 12) w.damagePlayer(k.atk, Math.sign(p.x - k.x) || 1, false);
      w.burst(k.x, k.y, 4, 12, k.color, 190, 2.8, 260);
      w.shake(3, 0.12);
      w.sound('hit');
    }
    this.marks = this.marks.filter((k) => k.t < k.delay);
    for (const z of this.zones) {
      z.t += dt;
      z.tick -= dt;
      if (z.t > 0.6 && z.tick <= 0 && !p.dead && Math.abs(z.x - p.x) < z.r && p.y > z.y - 34 && p.y < z.y + 12) {
        z.tick = 0.9;
        w.damagePlayer(z.atk, Math.sign(p.x - z.x) || 1, false);
      }
    }
    this.zones = this.zones.filter((z) => z.t < z.dur);
  }

  /** Fim da onda: nada continua machucando. */
  clear(): void {
    this.waves = [];
    this.marks = [];
    this.zones = [];
  }

  /** Luzes para a cena 3D. */
  lights(): { x: number; y: number; r: number; color: string; a: number }[] {
    return [
      ...this.waves.map((g) => ({ x: g.x, y: g.y - 12, r: 30, color: g.color, a: 0.5 })),
      ...this.marks.map((k) => ({ x: k.x, y: this.fallY(k), r: 26, color: k.color, a: 0.5 })),
      ...this.zones.map((z) => ({ x: z.x, y: z.y - 14, r: z.r, color: z.color, a: 0.25 * Math.min(1, z.dur - z.t) })),
    ];
  }

  fallY(k: Mark): number {
    return k.y - 240 * clamp((k.delay - k.t) / 0.45, 0, 1);
  }
}
