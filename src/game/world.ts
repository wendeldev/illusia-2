import { getClass, getEnemy, getItem, getNpc, MAP_PORTAL, type ClassDef } from '../data';
import { slotSkills } from './skillslots';
import { autoEquip, EVENT_ITEMS, rollEnemyDrops, type Drop } from './loot';
import { fitForClass } from './wear';
import { bagItem } from '../data/items';
import type { SoundName } from '../engine/audio';
import type { StatKey } from '../data/goals';
import type { Input } from '../engine/input';
import { VIEW_W, VIEW_H } from '../engine/view';
import type { EnemyDef, HumanLook, NpcDef, PortalDef, SkillDef, StageDef } from '../types';
import { drawHuman, OUTLINE } from './art/human';
import { drawMonster } from './art/monsters';
import { glow } from './art/scene3d';
import { dollLook, drawDoll, rigFps, rigFrames, rigPose, type DollPose, type RigAnim } from './art/layers';
import { drawTerrain } from './art/ground';
import { drawCanopy, drawChests, drawDecor, drawWater } from './art/jungle';
import { rollChest } from './loot';
import { drawSprite, drawSpriteH, frameCount, hasSprite, spriteHeight, spritesReady } from '../engine/sprites';
import { Scenery } from './art/scenery';
import type { BackdropState } from '../engine/render3d/state';
import { npcLook, npcPose, playerLook, playerPose, type ActionAnim } from './art/poses';
import { bar, text } from './draw';
import type { Progress } from './progress';
import { DAMAGE_LIMIT, type StageResult } from './stars';
import { calcDamage, computeStats, enemyScale, expToNext, levelPower, type Stats } from './stats';
import { BASE_GROUND, GRAVITY, JUMP_SPEED, moveBody, Terrain, WORLD_H, type PhysBody } from './terrain';

const PLAYER_SPEED = 140;
/** Tempo atordoado ao levar dano (a animação de dano acompanha). */
const HURT_STUN = 0.3;
/** altura do corpo do jogador (para acertos) */
const PLAYER_H = 44;

// Combo do ataque básico: 3 golpes
const COMBO = [
  { mul: 1.0, range: 46, time: 0.22, knock: 60 },
  { mul: 1.1, range: 46, time: 0.22, knock: 60 },
  { mul: 1.7, range: 58, time: 0.36, knock: 200 },
];

export interface WorldHooks {
  openNpc(npc: NpcDef): void;
  changeStage(to: string): void;
  playerDied(): void;
  toast(msg: string): void;
  openMap(): void;
  /** um inimigo foi derrotado (missões) */
  killed(def: EnemyDef): void;
  /** a fase foi vencida (missões) */
  stageCleared(stageId: string): void;
  /** marca sobre o NPC: '!' tem missão nova, '?' missão pronta para entregar */
  questMark(npcId: string): '!' | '?' | null;
  /** resultado da fase (estrelas) */
  stageResult(r: Pick<StageResult, 'stageId' | 'time' | 'par' | 'damage' | 'stars'>): void;
  /** um item foi pego do chão (o jogo guarda no progresso) */
  pickup(d: Drop): void;
  save(): void;
  /** estatísticas (missões e conquistas) */
  stat(key: StatKey, n?: number): void;
  sound(name: SoundName): void;
  vibrate(ms: number): void;
}

interface Body extends PhysBody {
  facing: number;
  radius: number;
  hp: number;
  hitStun: number;
  flash: number;
}

export interface Player extends Body {
  maxHp: number;
  mp: number;
  maxMp: number;
  attackTimer: number;
  /** animação da ação atual (golpe/poder) */
  anim: ActionAnim | null;
  animT: number;
  animDur: number;
  moving: boolean;
  deadAnim: number;
  /** ação agendada (ex.: o Golpe Trovão acerta ao aterrissar) */
  pending: { t: number; run: () => void } | null;
  comboStep: number;
  comboWindow: number;
  cooldowns: Record<string, number>;
  invuln: number;
  dead: boolean;
  deadTimer: number;
  walk: number;
  /** comando apertado durante uma ação, executado assim que possível (deixa o combo fluido) */
  buffered: { kind: 'attack'; count: number } | { kind: 'skill'; skill: SkillDef } | null;
  bufferT: number;
  /** pulo "guardado" e tempo extra para pular logo após sair da beirada */
  jumpBuffer: number;
  coyote: number;
  /** subindo/descendo uma escada */
  climbing: boolean;
  /** animação do poder sendo lançado (atlas) */
  castAnim: string | null;
  castT: number;
  castDur: number;
  /** escudo (reduz dano) e fúria das sombras (mais dano), em segundos */
  shieldT: number;
  empowerT: number;
  /** retomada (pouso) depois de um pulo, em segundos */
  landT: number;
  /** investida/teleporte em andamento */
  dash: { vx: number; t: number; hit: Set<Enemy>; skill: SkillDef } | null;
}

/** Item caído no chão esperando ser pego. */
interface Pickup {
  drop: Drop;
  icon: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  t: number;
  landed: boolean;
}

/** Bônus temporários ganhos com sequência de abates. */
export const BUFFS: Record<string, { name: string; icon: string; color: string }> = {
  atk: { name: 'Fúria (+30% dano)', icon: 'it_buff_atk', color: '#ff6b6b' },
  def: { name: 'Proteção (-30% dano recebido)', icon: 'it_buff_def', color: '#7fc8ff' },
  regen: { name: 'Regeneração', icon: 'it_buff_regen', color: '#8fe07a' },
  speed: { name: 'Velocidade (+30%)', icon: 'it_buff_speed', color: '#ffd36b' },
  crit: { name: 'Precisão (+20% crítico)', icon: 'it_buff_crit', color: '#ffb060' },
  exp: { name: 'Sabedoria (+50% EXP)', icon: 'it_buff_exp', color: '#c49bff' },
  luck: { name: 'Sorte (+50% drops)', icon: 'it_buff_luck', color: '#9ff07a' },
};
const BUFF_TIME = 15;

/** Efeito de poder no mundo: explosão, espinhos, raio, meteoro, nuvem... */
interface Spell {
  name: string;
  x: number;
  /** pés do efeito (chão) */
  y: number;
  ground: number;
  dir: number;
  /** negativo = ainda vai começar (atraso) */
  t: number;
  dur: number;
  hits: number[];
  hitIdx: number;
  radius: number;
  mul: number;
  knock: number;
  color: string;
  /** cai do céu até o chão (meteoro, adaga) */
  falling: boolean;
  landed: boolean;
  /** dano contínuo (nuvem) */
  tick: number;
  tickT: number;
  scale?: number;
}

export interface Enemy extends Body {
  def: EnemyDef;
  state: 'chase' | 'windup' | 'recover' | 'ability' | 'charging';
  /** nível do monstro (define a força) */
  level: number;
  /** atributos já multiplicados pela força da fase */
  maxHp: number;
  atk: number;
  armor: number;
  exp: number;
  gold: number;
  speed: number;
  /** recarga de cada ataque especial */
  abilityCd: number[];
  /** ataque especial em preparo (índice em def.abilities) */
  ability: number;
  enraged: boolean;
  /** alvo marcado no chão (investida, disparo) */
  target: { x: number; y: number } | null;
  chargeVx: number;
  chargeVy: number;
  chargeHit: boolean;
  timer: number;
  dead: boolean;
  deadTimer: number;
  seed: number;
  /** 1→0 logo após golpear (animação de bote) */
  strike: number;
  moving: boolean;
  jumpCd: number;
  /** alterna ataque 1 / ataque 2 dos chefes animados */
  atkAlt: number;
}

interface Projectile {
  x: number;
  y: number;
  dir: number;
  dist: number;
  skill: SkillDef;
  hit: Set<Enemy>;
}

interface EnemyShot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  dist: number;
  range: number;
  atk: number;
  color: string;
  r: number;
  /** desenho do disparo (efeito do chefe) */
  fx?: string;
}

interface FloatText {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
  size: number;
}

interface Particle {
  x: number;
  y: number;
  /** altura acima do chão */
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  gravity: number;
  /** profundidade (modo 3D: a partícula voa também para dentro/fora da tela) */
  d?: number;
  vd?: number;
}

/** Onda de choque no chão (área de poder ou pancada de chefe). */
interface Effect {
  kind: 'ring';
  x: number;
  y: number;
  dir: number;
  radius: number;
  color: string;
  life: number;
  maxLife: number;
}

/** Cor do nível do monstro comparado ao do jogador: cinza = fácil, branco = parelho, laranja/vermelho = perigoso. */
export function levelColor(monster: number, player: number): string {
  const d = monster - player;
  if (d <= -3) return '#a8b0c0';
  if (d <= 1) return '#ffffff';
  if (d <= 4) return '#ffb060';
  return '#ff5f5f';
}

/** Caixa vertical do corpo do monstro (topo/base), para acertos. */
function enemyBox(e: { y: number; radius: number; def: EnemyDef }): { top: number; bottom: number } {
  const r = e.radius;
  if (hasSprite(e.def.sprite)) {
    // com sprite: a caixa acompanha o tamanho do desenho
    const h = spriteHeight(e.def.sprite, e.def.spriteScale) * (e.def.bossAnim ? 0.8 : 0.9);
    const bottom = e.def.shape === 'flyer' ? e.y - 1.8 * r : e.y;
    return { top: bottom - h, bottom };
  }
  switch (e.def.shape) {
    case 'flyer': return { top: e.y - 3.4 * r, bottom: e.y - 1.8 * r };
    case 'golem': return { top: e.y - 2.3 * r, bottom: e.y };
    case 'mushroom': return { top: e.y - 2.6 * r, bottom: e.y };
    case 'beast': return { top: e.y - 1.7 * r, bottom: e.y };
    default: return { top: e.y - 1.8 * r, bottom: e.y };
  }
}

/** Efeito do chefe animado para cada tipo de ataque especial (índice em bfx_<nome>_N). */
const BOSS_FX: Record<string, { shot: number; slam: number; summon: number }> = {
  dragon: { shot: 1, slam: 2, summon: 3 }, red_dragon2: { shot: 1, slam: 2, summon: 3 },
  skeleton_king: { shot: 0, slam: 1, summon: 2 }, golem_elder: { shot: 0, slam: 1, summon: 3 },
  crystal_golem: { shot: 2, slam: 1, summon: 3 }, demoness: { shot: 0, slam: 3, summon: 2 },
  dark_knight: { shot: 1, slam: 3, summon: 2 }, hydra: { shot: 0, slam: 1, summon: 3 }, dark_god: { shot: 0, slam: 3, summon: 1 },
};
/** Chefes básicos/intermediários: efeito de cada ataque (nome completo no atlas). */
const MINI_FX: Record<string, Partial<Record<'shot' | 'slam' | 'summon', string>>> = {
  troll: { slam: 'fxspecial' }, wolf_alpha: { summon: 'fxspecial' }, stone_golem: { slam: 'fxatk3', summon: 'fxspecial' },
  spider: { shot: 'fxspecial', slam: 'fxspecial' }, plant: { shot: 'fxatk3', slam: 'fxspecial' },
  minotaur: { slam: 'fxspecial' }, orc: { slam: 'fxspecial', shot: 'fxspecial' }, serpent: { shot: 'fxatk3', slam: 'fxspecial' },
  fallen_knight: { slam: 'fxspecial' }, dark_mage: { shot: 'fxspecial', slam: 'fxspecial' },
};

function bossFx(def: EnemyDef, kind: 'shot' | 'slam' | 'summon'): string | undefined {
  const mini = def.bossAnim && MINI_FX[def.bossAnim]?.[kind];
  if (mini) return `boss_${def.bossAnim}_${mini}`;
  const m = def.bossAnim && BOSS_FX[def.bossAnim];
  const name = m ? `bfx_${def.bossAnim}_${m[kind]}` : '';
  return name && hasSprite(name) ? name : undefined;
}

export class World {
  /** passos agendados dos poderes */
  private castSteps: { t: number; run: () => void }[] = [];
  player: Player;
  stats: Stats;
  scenery: Scenery;
  terrain: Terrain;
  /** baús abertos (índice → tempo desde que abriu) */
  private chestsOpened = new Map<number, number>();
  camY = 0;
  private prevUp = false;
  npcs: { def: NpcDef; x: number; y: number; look: HumanLook; seed: number }[];
  playerLook: HumanLook;
  enemies: Enemy[] = [];
  private projectiles: Projectile[] = [];
  private pickups: Pickup[] = [];
  /** bônus ativos: nome -> segundos restantes */
  buffs: Record<string, number> = {};
  private streak = 0;
  private streakT = 0;
  /** evento de tesouro ativo nesta fase (nome do item-tema) */
  event: string | null = null;
  private spells: Spell[] = [];
  private enemyShots: EnemyShot[] = [];
  private texts: FloatText[] = [];
  private effects: Effect[] = [];
  private particles: Particle[] = [];
  /** congela o mundo por instantes no impacto (sensação de peso) */
  private hitStop = 0;
  /** botão de interagir apertado durante o congelamento */
  private interactQueued = false;
  /** entrada do chefe (cinema) */
  bossIntro: { name: string; sub: string; t: number; color: string } | null = null;
  /** fase da vida do chefe (1, 2, 3) para avisar a troca */
  private bossPhase = 1;
  private hazardT = 0;
  /** combo de acertos (some depois de 1,8 s sem acertar) */
  private combo = 0;
  private comboT = 0;
  private comboPop = 0;
  private shakeT = 0;
  private shakeDur = 1;
  private shakeMag = 0;
  private shakeX = 0;
  private shakeY = 0;
  /** modo 3D: camada onde personagens, monstros, NPCs e objetos são desenhados (vira uma placa na cena 3D) */
  layer3d: { beginActors(vw: number, vh: number): CanvasRenderingContext2D } | null = null;
  private hurtFlash = 0;
  /** tempo de jogo nesta fase (estrela de rapidez) */
  elapsed = 0;
  /** dano total recebido nesta fase (estrela de pouco dano) */
  damageTaken = 0;
  private soundsThisFrame = new Set<SoundName>();
  camX = 0;
  waveIndex = 0;
  waveActive = false;
  cleared: boolean;
  time = 0;

  constructor(
    public stage: StageDef,
    private progress: Progress,
    private hooks: WorldHooks,
    keep?: { hp: number; mp: number },
  ) {
    this.stats = computeStats(progress);
    this.cleared = stage.waves.length === 0;
    this.terrain = new Terrain(stage.terrain, stage.width);
    this.scenery = new Scenery(stage, this.terrain);
    this.npcs = stage.npcs.map((n, i) => {
      const def = getNpc(n.npcId);
      return { def, x: n.x, y: this.terrain.groundAt(n.x), look: npcLook(def.look), seed: i * 1.7 };
    });
    this.playerLook = playerLook(progress);
    this.player = {
      x: stage.spawn.x, y: this.terrain.groundAt(stage.spawn.x), vx: 0, vy: 0, onGround: true, dropT: 0, facing: 1, radius: 14,
      hp: Math.min(keep?.hp ?? this.stats.maxHp, this.stats.maxHp), maxHp: this.stats.maxHp,
      mp: Math.min(keep?.mp ?? this.stats.maxMp, this.stats.maxMp), maxMp: this.stats.maxMp,
      hitStun: 0, flash: 0, attackTimer: 0, comboStep: 0, comboWindow: 0,
      anim: null, animT: 0, animDur: 1, moving: false, deadAnim: 0, pending: null,
      cooldowns: {}, invuln: 0, dead: false, deadTimer: 0, walk: 0, buffered: null, bufferT: 0, jumpBuffer: 0, coyote: 0, climbing: false, castAnim: null, castT: 0, castDur: 1, shieldT: 0, empowerT: 0, landT: 0, dash: null,
    };
    this.camX = this.cameraTarget();
    this.camY = this.cameraTargetY();
    // eventos de tesouro: chance em fases da campanha (ou garantido pelo Passe de Evento)
    if (stage.index && (progress.eventPass || Math.random() < 0.18)) {
      progress.eventPass = false;
      this.event = EVENT_ITEMS[Math.floor(Math.random() * EVENT_ITEMS.length)];
    }
  }

  /** Posição de um portal (em cima do chão). */
  portalY(portal: PortalDef): number {
    return this.terrain.groundAt(portal.x);
  }

  /** Recalcula atributos depois de trocar equipamento ou subir de nível. */
  refreshStats(fullHeal = false): void {
    const old = this.stats;
    this.stats = computeStats(this.progress);
    this.playerLook = playerLook(this.progress);
    const p = this.player;
    p.maxHp = this.stats.maxHp;
    p.maxMp = this.stats.maxMp;
    if (p.dead) return; // derrotado: a vida só volta na vila
    if (fullHeal) {
      p.hp = p.maxHp;
      p.mp = p.maxMp;
    } else {
      // mantém a proporção: somar a diferença curava de graça ao tirar e pôr a mesma peça
      p.hp = Math.max(1, Math.min(p.maxHp, (p.hp / old.maxHp) * p.maxHp));
      p.mp = Math.min(p.maxMp, (p.mp / old.maxMp) * p.maxMp);
    }
  }

  heal(): void {
    this.player.hp = this.player.maxHp;
    this.player.mp = this.player.maxMp;
  }

  private sound(name: SoundName): void {
    if (this.soundsThisFrame.has(name)) return; // evita somar 5 sons iguais num golpe em área
    this.soundsThisFrame.add(name);
    this.hooks.sound(name);
  }

  private shake(mag: number, dur: number): void {
    if (mag >= this.shakeMag * (this.shakeT / this.shakeDur)) {
      this.shakeMag = mag;
      this.shakeT = dur;
      this.shakeDur = dur;
    }
  }

  private freeze(t: number): void {
    this.hitStop = Math.max(this.hitStop, t);
  }

  private burst(x: number, y: number, z: number, count: number, color: string, speed: number, size = 2.5, gravity = 300): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = speed * (0.4 + Math.random() * 0.8);
      const life = 0.25 + Math.random() * 0.3;
      this.particles.push({
        x, y, z, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.3, vz: Math.random() * speed * 0.9,
        life, maxLife: life, size: size * (0.6 + Math.random() * 0.8), color, gravity,
      });
    }
  }

  /** Uma partícula avulsa (y = chão, z = altura). */
  private emit(x: number, y: number, z: number, vx: number, vz: number, life: number, size: number, color: string, gravity = 0, vy = 0): void {
    if (this.particles.length > 650) return;
    this.particles.push({ x, y, z, vx, vy, vz, life, maxLife: life, size, color, gravity });
  }

  /** Partículas contínuas: poeira, rastro da arma, brilhos dos itens, portais, baús, passos dos inimigos e auras. */
  private ambientFx(dt: number): void {
    const p = this.player, R = Math.random;
    const t = this.time;
    const every = (rate: number) => R() < rate * dt;
    // personagem: poeira ao correr, rastro de luz na arma durante o golpe
    if (p.moving && p.onGround && every(p.dash ? 40 : 14)) {
      this.emit(p.x - p.facing * 8, p.y, 1, -p.facing * (20 + R() * 40), 10 + R() * 25, 0.45, 2.5 + R() * 2, R() < 0.5 ? '#c8b090' : '#a89070', 40);
    }
    if (p.anim && !p.dead) {
      const k = p.animT / p.animDur;
      if (k > 0.15 && k < 0.75) {
        const L = dollLook(this.progress);
        const a = -1.6 + k * 2.6;
        for (let i = 0; i < 2; i++) {
          const r = 18 + R() * 12;
          this.emit(p.x + p.facing * Math.cos(a) * r, p.y, 24 - Math.sin(a) * r, p.facing * 30, 10, 0.28, 2 + R() * 1.5, R() < 0.4 ? '#ffffff' : L.weaponColor, 0);
        }
      }
    }
    // itens raros no chão: brilhinhos subindo; moedas cintilam
    for (const k of this.pickups) {
      if (!k.landed) continue;
      const rare = k.drop.kind === 'gear' || k.drop.kind === 'gems' || (k.drop.kind === 'bag' && /^(chest|key|card|rune|orb|e_|gem|ev_|tk_)/.test(k.drop.id));
      if (rare && every(10)) this.emit(k.x + (R() - 0.5) * 14, k.y, 4 + R() * 6, 0, 30 + R() * 30, 0.8, 1.8, k.drop.kind === 'gear' ? '#ffd36b' : '#c49bff', -10);
      else if (k.drop.kind === 'gold' && every(2)) this.emit(k.x + (R() - 0.5) * 8, k.y, 6 + R() * 6, 0, 8, 0.3, 2.2, '#fff4b0', 0);
    }
    // portais: espiral de luz subindo
    for (const portal of this.stage.portals) {
      if (Math.abs(portal.x - p.x) > VIEW_W) continue;
      if (every(12)) {
        const gy = this.portalY(portal);
        const a = t * 4 + R() * 6.28;
        this.emit(portal.x + Math.cos(a) * 14, gy, 8 + R() * 30, -Math.cos(a) * 8, 25, 0.9, 1.8, this.portalLock(portal) ? '#8a93a8' : R() < 0.5 ? '#9fd3ff' : '#ffffff', -15, Math.sin(a) * 6);
      }
    }
    // baús fechados: brilho dourado
    this.terrain.chests.forEach((c, i) => {
      if (this.chestsOpened.has(i) || Math.abs(c.x - p.x) > VIEW_W) return;
      if (every(6)) this.emit(c.x + (R() - 0.5) * 20, c.y, 4 + R() * 14, 0, 20, 0.7, 1.8, '#ffe08a', -10);
    });
    // inimigos: poeira nos passos; chefes com aura subindo
    for (const e of this.enemies) {
      if (e.dead || Math.abs(e.x - p.x) > VIEW_W) continue;
      if (e.def.shape !== 'flyer' && e.moving && every(e.state === 'charging' ? 30 : 5)) {
        this.emit(e.x - e.facing * e.radius * 0.6, e.y, 1, -e.facing * (15 + R() * 30), 8 + R() * 20, 0.4, 2 + R() * 2, '#b8a080', 40);
      }
      if (e.def.boss && every(14)) {
        const a = R() * 6.28;
        this.emit(e.x + Math.cos(a) * e.radius * 1.1, e.y, R() * e.radius, 0, 30 + R() * 40, 0.9, 2.2, e.def.aura ?? '#ff6a6a', -20, Math.sin(a) * 5);
      }
    }
  }

  /** Faíscas rápidas saindo na direção do golpe (riscos de luz). */
  private sparks(x: number, y: number, z: number, count: number, dir: number, color: string): void {
    for (let i = 0; i < count; i++) {
      const a = (Math.random() - 0.5) * 1.6;
      const sp = 260 + Math.random() * 260;
      const life = 0.12 + Math.random() * 0.16;
      this.particles.push({ x, y, z, vx: dir * Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.2, vz: Math.sin(a) * sp * 0.6 + 40,
        life, maxLife: life, size: 1.6 + Math.random() * 1.4, color: Math.random() < 0.3 ? '#ffffff' : color, gravity: 120 });
    }
  }

  /** Sangue (feras e voadores), gosma (lodos), esporos (cogumelos) ou estilhaços com faíscas (golens). */
  private gore(e: Enemy, x: number, z: number, dir: number, count: number): void {
    const s = e.def.shape;
    const cols = s === 'beast' || s === 'flyer' ? ['#c81e2a', '#8a0f18', '#e0303a']
      : s === 'golem' ? [e.def.color, '#ffb040', '#ffe08a']
      : [e.def.color, '#ffffff'];
    for (let i = 0; i < count; i++) {
      const a = (Math.random() - 0.5) * 2.2;
      const sp = 90 + Math.random() * 180;
      const life = 0.35 + Math.random() * 0.35;
      this.particles.push({ x, y: e.y, z, vx: dir * Math.cos(a) * sp, vy: (Math.random() - 0.5) * 40, vz: 60 + Math.random() * 200,
        life, maxLife: life, size: 2 + Math.random() * 2.2, color: cols[i % cols.length], gravity: s === 'mushroom' ? 60 : 620 });
    }
  }

  private floatText(x: number, y: number, str: string, color: string, size = 13, life = 0.7): void {
    this.texts.push({ x: x + (Math.random() - 0.5) * 10, y, text: str, color, life, maxLife: life, size });
  }

  /** poderes nos 4 botões */
  get slots(): (SkillDef | null)[] {
    return slotSkills(this.progress);
  }

  /** classe do jogador */
  get cls(): ClassDef {
    return getClass(this.progress.classId);
  }

  get boss(): Enemy | undefined {
    return this.enemies.find((e) => e.def.boss && !e.dead);
  }

  // ───────────────────────── atualização ─────────────────────────

  update(dt: number, input: Input, active: boolean): void {
    this.soundsThisFrame.clear();
    this.shakeT = Math.max(0, this.shakeT - dt);
    this.hurtFlash = Math.max(0, this.hurtFlash - dt);
    // menu aberto: o jogo fica pausado (só o relógio dos desenhos e as partículas seguem)
    if (!active && !this.player.dead) {
      this.time += dt;
      this.updateVisuals(dt);
      return;
    }
    // entrada do chefe: o mundo anda em câmera lenta por um instante
    if (this.bossIntro) {
      this.bossIntro.t += dt;
      if (this.bossIntro.t > 2.6) this.bossIntro = null;
      else if (this.bossIntro.t < 1.6) dt *= 0.3;
    }
    if (this.hitStop > 0) {
      this.hitStop -= dt;
      if (active && !this.player.dead) {
        this.readCommands(input);
        // pulo e interação apertados no congelamento do golpe valem assim que ele acaba
        if (input.consume('jump')) this.player.jumpBuffer = 0.14;
        if (input.consume('interact')) this.interactQueued = true;
      }
      return;
    }
    this.time += dt;
    const p = this.player;
    if (active && !this.cleared && !p.dead) this.elapsed += dt;
    p.mp = Math.min(p.maxMp, p.mp + dt * 2.5 + p.maxMp * this.stats.regenMp * dt);
    if (!p.dead) p.hp = Math.min(p.maxHp, p.hp + p.maxHp * (this.stats.regenHp + (this.buffs.regen ? 0.02 : 0)) * dt);
    for (const k in this.buffs) { this.buffs[k] -= dt; if (this.buffs[k] <= 0) delete this.buffs[k]; }
    this.streakT -= dt;
    if (this.streakT <= 0) this.streak = 0;
    this.updatePickups(dt);
    this.updateChests(dt);
    this.updateHazards(dt);
    this.ambientFx(dt);
    // chefe trocando de fase (a cada 1/3 da vida): aviso e tremor
    const bs = this.boss;
    if (bs) {
      const ph = bs.hp / bs.maxHp > 0.66 ? 1 : bs.hp / bs.maxHp > 0.33 ? 2 : 3;
      if (ph > this.bossPhase) { this.bossPhase = ph; this.hooks.toast(ph === 3 ? `${bs.def.name}: fase final!` : `${bs.def.name}: fase ${ph}!`); this.shake(7, 0.5); this.sound('roar'); }
    } else this.bossPhase = 1;
    for (const id in p.cooldowns) p.cooldowns[id] = Math.max(0, p.cooldowns[id] - dt);
    p.flash = Math.max(0, p.flash - dt);
    p.invuln = Math.max(0, p.invuln - dt);
    p.shieldT = Math.max(0, p.shieldT - dt);
    p.empowerT = Math.max(0, p.empowerT - dt);
    p.landT = Math.max(0, p.landT - dt);
    if (p.castAnim) { p.castT += dt; if (p.castT >= p.castDur) p.castAnim = null; }

    if (p.dead) {
      moveBody(p, p.vx * dt, dt, this.terrain, 0, this.stage.width);
      p.vx *= Math.pow(0.01, dt);
      p.deadAnim += dt;
      p.deadTimer -= dt;
      if (p.deadTimer <= 0 && p.deadTimer > -1) {
        p.deadTimer = -1;
        this.hooks.playerDied();
      }
    } else if (active) {
      this.updatePlayer(dt, input);
    }

    for (const e of this.enemies) this.updateEnemy(e, dt);
    this.enemies = this.enemies.filter((e) => !e.dead || e.deadTimer > 0);
    this.separateEnemies();
    this.updateProjectiles(dt);
    this.updateEnemyShots(dt);
    this.updateSpells(dt);

    this.comboT = Math.max(0, this.comboT - dt);
    this.comboPop = Math.max(0, this.comboPop - dt * 5);
    this.updateVisuals(dt);

    this.updateWaves();
    if (!this.waveActive) this.camX += (this.cameraTarget() - this.camX) * Math.min(1, dt * 8);
    this.camY += (this.cameraTargetY() - this.camY) * Math.min(1, dt * 5);
  }

  /** Números, partículas e ondas de choque (continuam com o menu aberto). */
  private updateVisuals(dt: number): void {
    for (const t of this.texts) { t.life -= dt; t.y -= 28 * dt; }
    this.texts = this.texts.filter((t) => t.life > 0);
    for (const pt of this.particles) {
      pt.life -= dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      // profundidade: cada partícula sai numa direção para dentro ou para fora da tela (modo 3D)
      if (pt.vd === undefined) { pt.d = 0; pt.vd = (Math.random() - 0.5) * (Math.abs(pt.vx) + Math.abs(pt.vz) + 40) * 0.9; }
      pt.d! += pt.vd * dt;
      pt.vz -= pt.gravity * dt;
      pt.z = Math.max(0, pt.z + pt.vz * dt);
    }
    this.particles = this.particles.filter((pt) => pt.life > 0);
    for (const fx of this.effects) fx.life -= dt;
    this.effects = this.effects.filter((fx) => fx.life > 0);
  }

  private cameraTarget(): number {
    return Math.max(0, Math.min(this.stage.width - VIEW_W, this.player.x - VIEW_W / 2));
  }

  private cameraTargetY(): number {
    // o chão base fica sempre à vista, mesmo em cima das plataformas mais altas
    return Math.max(BASE_GROUND - VIEW_H + 10, Math.min(WORLD_H - VIEW_H, this.player.y - Math.round(VIEW_H * 0.69)));
  }

  private updatePlayer(dt: number, input: Input): void {
    const p = this.player;
    p.comboWindow -= dt;
    if (p.comboWindow <= 0) p.comboStep = 0;

    const ax = input.axis;
    const free = p.hitStun <= 0 && p.attackTimer <= 0;
    if (p.hitStun > 0) p.hitStun -= dt;
    else if (p.attackTimer > 0) p.attackTimer -= dt;
    const move = free ? ax.x : 0;
    if (free && Math.abs(ax.x) > 0.15) p.facing = Math.sign(ax.x);

    // pulo (com um pouco de tolerância: apertar pouco antes de pousar ou logo após sair da beirada)
    p.coyote = p.onGround ? 0.1 : Math.max(0, p.coyote - dt);
    const up = ax.y < -0.75;
    const upEdge = up && !this.prevUp;
    this.prevUp = up;
    if (this.updateClimb(dt, input, free)) return;
    let jump = input.consume('jump');
    if (upEdge) {
      if (this.nearby()) this.interact();
      else jump = true;
    }
    if (jump) p.jumpBuffer = 0.14;
    p.jumpBuffer -= dt;
    if (p.jumpBuffer > 0 && p.coyote > 0 && p.hitStun <= 0) {
      p.jumpBuffer = 0;
      p.coyote = 0;
      if (ax.y > 0.6 && this.terrain.platformAt(p.x, p.y)) {
        p.dropT = 0.3; // baixo + pulo: desce da plataforma
      } else {
        p.vy = -JUMP_SPEED;
        this.sound('jump');
      }
      p.onGround = false;
    }

    const minX = this.waveActive ? this.camX + 16 : 16;
    const maxX = this.waveActive ? this.camX + VIEW_W - 16 : this.stage.width - 16;
    const wasAir = !p.onGround;
    const dashVx = p.dash ? p.dash.vx : 0;
    moveBody(p, (move * PLAYER_SPEED * (this.buffs.speed ? 1.3 : 1) * this.moveSpeedMul() + p.vx + dashVx) * dt, dt, this.terrain, minX, maxX);
    if (p.dash) this.updateDash(dt);
    if (wasAir && p.onGround) {
      this.sound('land'); p.landT = 0.2;
      // poeira do pouso para os dois lados
      for (let i = 0; i < 10; i++) { const s = i % 2 ? 1 : -1; this.emit(p.x + s * 4, p.y, 1, s * (40 + Math.random() * 60), 10 + Math.random() * 30, 0.45, 2.5 + Math.random() * 2, '#c8b090', 50); }
    }
    p.vx *= Math.pow(0.002, dt);
    p.moving = move !== 0 && p.onGround;
    if (p.moving) p.walk += dt * 11;
    if (p.anim) {
      p.animT += dt;
      if (p.animT >= p.animDur) p.anim = null;
    }
    if (this.castSteps.length) {
      for (const st of this.castSteps) st.t -= dt;
      const due = this.castSteps.filter((st) => st.t <= 0);
      this.castSteps = this.castSteps.filter((st) => st.t > 0);
      if (!p.dead && p.hitStun <= 0) due.forEach((st) => st.run());
      else this.castSteps = [];
    }
    if (p.pending) {
      p.pending.t -= dt;
      if (p.pending.t <= 0) {
        const run = p.pending.run;
        p.pending = null;
        if (!p.dead && p.hitStun <= 0) run();
      }
    }


    this.readCommands(input);
    p.bufferT -= dt;
    if (p.bufferT <= 0) p.buffered = null;
    // o golpe seguinte pode sair um pouco antes do anterior terminar (cancelamento)
    const canAct = p.hitStun <= 0 && p.attackTimer <= 0.06;
    if (canAct && p.buffered) {
      const cmd = p.buffered;
      p.buffered = null;
      if (cmd.kind === 'attack') {
        this.basicAttack();
        // apertos rápidos seguidos viram o combo inteiro
        if (cmd.count > 1) { p.buffered = { kind: 'attack', count: cmd.count - 1 }; p.bufferT = 0.35; }
      }
      else this.useSkill(cmd.skill);
    }
    if (input.consume('interact') || this.interactQueued) { this.interactQueued = false; this.interact(); }
  }

  /** Escada perto dos pés do jogador (ou null). */
  private ladderHere(): { x: number; top: number; bottom: number } | null {
    const p = this.player;
    return this.terrain.ladders.find((l) => Math.abs(p.x - l.x) < 14 && p.y >= l.top - 3 && p.y <= l.bottom + 3) ?? null;
  }

  /** Subir/descer escada: ↑/↓ perto de uma escada. Pulo solta. Retorna true enquanto estiver na escada. */
  private updateClimb(dt: number, input: Input, free: boolean): boolean {
    const p = this.player;
    const ay = input.axis.y;
    const l = this.ladderHere();
    if (!p.climbing) {
      if (!l || !free) return false;
      const wantUp = ay < -0.6 && p.y > l.top + 2;
      const wantDown = ay > 0.6 && p.y <= l.top + 2;
      if (!wantUp && !wantDown) return false;
      p.climbing = true;
      p.x = l.x;
      p.vx = 0;
      p.vy = 0;
    }
    if (!l || p.hitStun > 0) { p.climbing = false; return false; }
    if (input.consume('jump')) {
      p.climbing = false;
      p.vy = -JUMP_SPEED * 0.6;
      p.onGround = false;
      this.sound('jump');
      return false;
    }
    p.x = l.x;
    p.vy = 0;
    p.y = Math.max(l.top, Math.min(l.bottom, p.y + ay * 110 * dt));
    if (Math.abs(ay) > 0.2) p.walk += dt * 8;
    p.moving = false;
    // chegou ao topo subindo, ou ao chão descendo: solta da escada
    if ((p.y <= l.top && ay < -0.2) || (p.y >= l.bottom && ay > 0.2)) {
      p.climbing = false;
      p.onGround = true;
    }
    p.onGround = !p.climbing;
    // ataques não saem na escada, mas os comandos não ficam presos
    input.consume('attack');
    return true;
  }

  private readCommands(input: Input): void {
    const p = this.player;
    if (input.consume('attack')) {
      const queued = p.buffered?.kind === 'attack' ? p.buffered.count : 0;
      p.buffered = { kind: 'attack', count: Math.min(2, queued + 1) };
      p.bufferT = 0.35;
    }
    this.slots.forEach((skill, i) => {
      if (skill && input.consume(`skill${i + 1}` as 'skill1')) { p.buffered = { kind: 'skill', skill }; p.bufferT = 0.35; }
    });
  }

  private basicAttack(): void {
    const p = this.player;
    const step = COMBO[p.comboStep % COMBO.length];
    p.comboStep = (p.comboStep + 1) % COMBO.length;
    p.comboWindow = 0.55;
    const basic = this.cls.basic;
    // duração do golpe: no corpo a corpo `speed` é o multiplicador; nos disparos `speed` é a velocidade do projétil
    const time = step.time * (basic.kind === 'melee' ? basic.speed : basic.rate);
    p.attackTimer = time;
    this.startAnim((['combo0', 'combo1', 'combo2'] as const)[COMBO.indexOf(step)], time + 0.06);
    const finisher = step === COMBO[COMBO.length - 1];
    // som do golpe pela arma: espada corta, adaga estoca, cajado brilha
    const wk = getItem(this.progress.equipped.weapon ?? 'training_sword').weaponKind ?? 'sword';
    this.sound(basic.kind === 'shot' ? 'magic' : wk === 'dagger' ? 'stab' : 'slash');
    if (basic.kind === 'shot') {
      // classes de longe: cada golpe do combo é um disparo (o 3º mais forte)
      this.projectiles.push({
        x: p.x + p.facing * 18, y: p.y - 24, dir: p.facing, dist: 0, hit: new Set(),
        skill: {
          id: 'basic', name: '', description: '', kind: 'projectile', mpCost: 0, cooldown: 0, unlockLevel: 1,
          damageMul: step.mul * 0.9, range: basic.range, radius: finisher ? 12 : 9, speed: basic.speed,
          pierce: finisher, knockback: step.knock * 0.6, color: basic.color, fx: basic.fx,
        },
      });
      return;
    }
    p.vx = p.facing * 40;
    const hits = this.hitFront(step.range * basic.range, step.mul, step.knock, 22, finisher);
    if (hits > 0) {
      this.freeze(finisher ? 0.09 : 0.045);
      if (finisher) { this.shake(4, 0.18); this.sound('heavy'); }
    }
  }

  private useSkill(skill: SkillDef): void {
    const p = this.player;
    if (this.progress.level < skill.unlockLevel) {
      this.hooks.toast(`${skill.name} desbloqueia no nível ${skill.unlockLevel}`);
      return;
    }
    if ((p.cooldowns[skill.id] ?? 0) > 0) return;
    if (p.mp < skill.mpCost) {
      this.hooks.toast('MP insuficiente');
      this.sound('nomp');
      return;
    }
    p.mp -= skill.mpCost;
    p.cooldowns[skill.id] = skill.cooldown * this.stats.cdMul;
    // cartas/orbes/runas aumentam o dano dos poderes
    skill = { ...skill, damageMul: skill.damageMul * this.stats.skillMul };
    this.castPower(skill);
  }

  // ───────────────────────── poderes (prancha de poderes) ─────────────────────────

  private castPower(skill: SkillDef): void {
    const p = this.player;
    const dur = skill.castTime ?? 0.4;
    p.castAnim = skill.id;
    p.castT = 0;
    // anel de energia na cor do poder ao começar a lançar
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      this.emit(p.x + Math.cos(a) * 18, p.y + Math.sin(a) * 5, 2, Math.cos(a) * 40, 50 + Math.random() * 60, 0.55, 2.4, i % 3 ? skill.color : '#ffffff', -30, Math.sin(a) * 10);
    }
    p.castDur = dur;
    p.attackTimer = dur * 0.8;
    p.climbing = false;
    const fx = hasSprite(skill.fx) ? skill.fx! : '';
    // vários passos por poder (efeito visual e dano em tempos diferentes)
    const later = (k: number, run: () => void) => { this.castSteps.push({ t: dur * k, run }); };
    const groundAt = (x: number) => this.terrain.surfacesAt(x).find((y) => y >= p.y - 2) ?? this.terrain.groundAt(x);
    const spell = (o: Partial<Spell> & Pick<Spell, 'x' | 'dur'>): void => {
      const g = o.ground ?? groundAt(o.x);
      this.spells.push({
        name: fx, y: g, ground: g, dir: p.facing, t: 0, hits: [0.1], hitIdx: 0, radius: skill.radius, mul: skill.damageMul,
        knock: skill.knockback, color: skill.color, falling: false, landed: false, tick: 0, tickT: 0, ...o,
      });
    };
    this.sound(skill.color === '#ff9a3c' || skill.color === '#ff7a2a' ? 'wind' : skill.kind === 'melee' ? 'swing' : 'whirl');
    switch (skill.kind) {
      case 'melee':
        later(0.3, () => { if (fx) spell({ x: p.x + p.facing * skill.range * 0.5, ground: p.y, dur: 0.38, hits: [] }); });
        later(0.45, () => {
          const hits = this.hitFront(skill.range, skill.damageMul, skill.knockback, skill.radius, true);
          this.burst(p.x + p.facing * skill.range * 0.6, p.y, 26, 10, skill.color, 200, 2.5);
          if (hits) { this.freeze(0.07); this.shake(4, 0.15); }
        });
        break;
      case 'projectile': {
        const count = skill.count ?? 1;
        later(0.5, () => {
          for (let k = 0; k < count; k++) {
            const dy = (k - (count - 1) / 2) * 13;
            const low = skill.id === 'w_shock' || skill.id === 'm_icestorm';
            this.projectiles.push({ x: p.x + p.facing * 22, y: p.y - (low ? 22 : 26) + dy, dir: p.facing, dist: 0, skill, hit: new Set() });
          }
        });
        break;
      }
      case 'aoe':
        later(0.5, () => {
          for (const e of this.enemies) {
            if (e.dead) continue;
            const b = enemyBox(e);
            const dx = e.x - p.x, dy = (b.top + b.bottom) / 2 - (p.y - PLAYER_H / 2);
            if (dx * dx + dy * dy <= (skill.radius + e.radius) ** 2) this.damageEnemy(e, skill.damageMul, skill.knockback * (Math.sign(dx) || p.facing), true);
          }
          if (fx) spell({ x: p.x, ground: p.y, dur: 0.55, hits: [] });
          else this.effects.push({ kind: 'ring', x: p.x, y: p.y, dir: 1, radius: skill.radius, color: skill.color, life: 0.35, maxLife: 0.35 });
          this.shake(4, 0.2);
          this.freeze(0.06);
          this.burst(p.x, p.y, 20, 18, skill.color, 260, 3, 100);
        });
        break;
      case 'dash':
        if (fx) spell({ x: p.x + p.facing * skill.range * 0.35, ground: p.y, dur: 0.4, hits: [] });
        p.dash = { vx: (p.facing * skill.range) / 0.24, t: 0.24, hit: new Set(), skill };
        p.invuln = Math.max(p.invuln, 0.4);
        p.attackTimer = 0.3;
        break;
      case 'blast':
        later(0.45, () => spell({ x: p.x + p.facing * skill.range, dur: 0.5, hits: [0.12] }));
        break;
      case 'erupt':
        later(0.4, () => {
          for (let k = 0; k < 3; k++) spell({ x: p.x + p.facing * skill.range * (0.35 + k * 0.32), dur: 0.45, t: -k * 0.13, hits: [0.1] });
        });
        break;
      case 'strike': {
        let best: Enemy | null = null;
        for (const e of this.enemies) {
          if (e.dead || Math.abs(e.x - p.x) > skill.range) continue;
          if (!best || Math.abs(e.x - p.x) < Math.abs(best.x - p.x)) best = e;
        }
        const tx = best ? best.x : p.x + p.facing * 120;
        later(0.5, () => { spell({ x: tx, ground: best ? best.y : groundAt(tx), dur: 0.5, hits: [0.1] }); this.shake(5, 0.2); this.sound('thunder'); });
        break;
      }
      case 'rain': {
        const count = skill.count ?? 5;
        later(0.5, () => {
          for (let k = 0; k < count; k++) {
            const x = p.x + p.facing * (40 + ((skill.range - 40) * k) / Math.max(1, count - 1)) + (Math.random() - 0.5) * 24;
            const g = groundAt(x);
            if (fx && frameCount(fx) > 2) spell({ x, ground: g, dur: 0.6, t: -k * 0.12, hits: [0.3] });
            else spell({ x, ground: g, y: g - 230 - Math.random() * 40, dur: 0.4, t: -k * 0.12, hits: [0], falling: true });
          }
        });
        break;
      }
      case 'cloud':
        later(0.5, () => spell({ x: p.x + p.facing * skill.range, dur: skill.duration ?? 5, hits: [], tick: 0.5, tickT: 0.1 }));
        break;
      case 'heal': {
        const amount = Math.round(p.maxHp * 0.4);
        later(0.15, () => { if (fx) spell({ x: p.x, ground: p.y, dur: 0.8, hits: [] }); });
        later(0.5, () => {
          p.hp = Math.min(p.maxHp, p.hp + amount);
          this.floatText(p.x, p.y - 56, `+${amount}`, '#8fe07a', 16, 1);
          this.burst(p.x, p.y, 10, 26, '#8fe07a', 120, 3, -60);
          this.sound('levelup');
        });
        break;
      }
      case 'shield':
        later(0.6, () => { p.shieldT = skill.duration ?? 8; this.sound('levelup'); if (fx) spell({ x: p.x, ground: p.y + 6, dur: 0.8, hits: [], scale: 1.3 }); });
        break;
      case 'empower':
        later(0.6, () => { p.empowerT = skill.duration ?? 8; this.sound('wave'); if (fx) spell({ x: p.x - p.facing * 10, ground: p.y, dur: 0.7, hits: [] }); });
        break;
    }
  }

  /** Efeito visual de chefe parado num ponto (sem dano: o dano é do ataque). */
  private bossEffect(name: string, x: number, y: number, dur: number, dir: number, scale = 1): void {
    this.spells.push({
      name, x, y, ground: y, dir, t: 0, dur, hits: [], hitIdx: 0, radius: 0, mul: 0, knock: 0, color: '#c49bff',
      falling: false, landed: false, tick: 0, tickT: 0, scale,
    });
  }

  private updateDash(dt: number): void {
    const p = this.player, d = p.dash!;
    d.t -= dt;
    for (const e of this.enemies) {
      if (e.dead || d.hit.has(e) || Math.abs(e.x - p.x) > e.radius + 18 || !this.overlapsPlayer(e, 6)) continue;
      d.hit.add(e);
      this.damageEnemy(e, d.skill.damageMul, d.skill.knockback * p.facing, true);
      this.freeze(0.03);
    }
    if (Math.random() < 0.8) this.burst(p.x - p.facing * 12, p.y, 20, 2, d.skill.color, 80, 3, 0);
    if (d.t <= 0) p.dash = null;
  }

  /** Dano em área num ponto (pés em y). */
  private hitArea(x: number, y: number, r: number, mul: number, knock: number, dir: number): number {
    let n = 0;
    for (const e of this.enemies) {
      if (e.dead) continue;
      const b = enemyBox(e);
      if (Math.abs(e.x - x) < r + e.radius && b.bottom > y - r * 1.6 && b.top < y + 10) {
        this.damageEnemy(e, mul, knock * (Math.sign(e.x - x) || dir), true);
        n++;
      }
    }
    return n;
  }

  private updateSpells(dt: number): void {
    for (const s of this.spells) {
      s.t += dt;
      if (s.t < 0) continue;
      if (s.falling && !s.landed) {
        s.y += 560 * dt;
        s.t = 0;
        if (s.y >= s.ground) {
          s.y = s.ground;
          s.landed = true;
          this.hitArea(s.x, s.y, s.radius, s.mul, s.knock, s.dir);
          this.burst(s.x, s.y, 4, 10, s.color, 200, 3, 300);
          this.shake(3, 0.1);
          this.sound('hit');
        }
        continue;
      }
      while (s.hitIdx < s.hits.length && s.t >= s.hits[s.hitIdx]) {
        s.hitIdx++;
        if (this.hitArea(s.x, s.y, s.radius, s.mul, s.knock, s.dir)) this.freeze(0.04);
        this.burst(s.x, s.y, 10, 8, s.color, 180, 2.5);
      }
      if (s.tick > 0) {
        s.tickT -= dt;
        if (s.tickT <= 0) { s.tickT = s.tick; this.hitArea(s.x, s.y, s.radius, s.mul, 0, s.dir); }
      }
    }
    this.spells = this.spells.filter((s) => s.t < s.dur || (s.falling && !s.landed));
  }

  private drawSpells(ctx: CanvasRenderingContext2D): void {
    for (const s of this.spells) {
      if (s.t < 0 && !s.falling) continue;
      if (!s.name) continue;
      const n = frameCount(s.name);
      const h = spriteHeight(s.name);
      let frame: number, alpha = 1, rot = 0, scale = s.scale ?? 1;
      if (s.falling && !s.landed) {
        if (s.t < 0 && s.y === s.ground - 0) continue;
        frame = 0;
        rot = n > 1 ? 0 : Math.PI / 2 * s.dir; // adaga: aponta para baixo
      } else if (s.falling) {
        frame = n - 1;
        alpha = 1 - s.t / s.dur;
        if (n === 1) { scale = 0.8; alpha *= 0.6; }
      } else if (s.tick > 0) {
        frame = n > 4 ? 2 + (Math.floor(this.time * 5) % 2) : n - 1;
        alpha = Math.min(1, s.t * 4, (s.dur - s.t) * 3);
        scale = 1 + Math.sin(this.time * 4) * 0.05;
      } else {
        frame = Math.min(n - 1, (s.t / s.dur) * n * 1.3);
        alpha = Math.min(1, (s.dur - s.t) * 6);
      }
      if (s.falling && !s.landed && s.t < 0) continue;
      glow(ctx, s.x, s.y - h * 0.4, h * 0.8, s.color, 0.25 * alpha);
      drawSprite(ctx, s.name, frame, s.x, s.y - (h * scale) / 2, s.dir, { alpha, rot, scale });
    }
  }

  private startAnim(kind: ActionAnim, dur: number): void {
    const p = this.player;
    p.anim = kind;
    p.animT = 0;
    p.animDur = dur;
  }

  /** Golpe à frente do jogador. Retorna quantos inimigos acertou. */
  private hitFront(range: number, mul: number, knock: number, reach = 22, heavy = false): number {
    const p = this.player;
    let hits = 0;
    const top = p.y - PLAYER_H - reach * 0.5, bottom = p.y + 8;
    for (const e of this.enemies) {
      if (e.dead) continue;
      const dx = (e.x - p.x) * p.facing;
      const b = enemyBox(e);
      if (dx > -12 && dx < range + e.radius && b.top < bottom && b.bottom > top) {
        this.damageEnemy(e, mul, knock * p.facing, heavy);
        hits++;
      }
    }
    return hits;
  }

  private damageEnemy(e: Enemy, mul: number, knock: number, heavy = false): void {
    const crit = Math.random() < this.stats.crit + (this.buffs.crit ? 0.2 : 0);
    const boost = (this.player.empowerT > 0 ? 1.6 : 1) * (this.buffs.atk ? 1.3 : 1);
    const dmg = calcDamage(this.stats.atk, e.armor, mul * boost) * (crit ? 2 : 1);
    e.hp -= dmg;
    e.flash = 0.1;
    const resist = e.def.boss ? 0.15 : 1;
    e.hitStun = e.def.boss ? 0.06 : 0.28;
    e.vx = knock * resist;
    // golpe interrompe o preparo de inimigos comuns (não de chefes)
    if (!e.def.boss && (e.state === 'windup' || e.state === 'ability')) { e.state = 'recover'; e.timer = 0.4; }
    const bodyZ = e.def.shape === 'flyer' ? e.radius * 2.6 : e.radius * 1.2;
    // números: crítico grande e dourado, com "CRÍTICO!" em cima
    this.floatText(e.x, e.y - e.radius * 2.6, `${dmg}`, crit ? '#ffd36b' : heavy ? '#ffe9c0' : '#fff', crit ? 30 : heavy ? 19 : 15, crit ? 1.0 : 0.75);
    if (crit) this.floatText(e.x, e.y - e.radius * 2.6 - 22, 'CRÍTICO!', '#ff7a3a', 12, 1.0);
    // faíscas do golpe + sangue/estilhaços conforme o tipo de inimigo
    const hx = e.x - Math.sign(knock) * e.radius * 0.4;
    this.sparks(hx, e.y, bodyZ, crit ? 18 : heavy ? 12 : 7, Math.sign(knock) || 1, crit ? '#fff2a0' : '#ffffff');
    this.gore(e, hx, bodyZ, Math.sign(knock) || 1, crit ? 16 : heavy ? 10 : 6);
    if (crit || heavy) this.effects.push({ kind: 'ring', x: e.x, y: e.y, dir: 1, radius: e.radius * (crit ? 2.4 : 1.6), color: crit ? '#ffd36b' : '#ffffff', life: 0.25, maxLife: 0.25 });
    // tremor e congelada curta: mais forte no crítico e nos golpes pesados
    if (crit) this.hooks.stat('crits');
    if (crit) { this.sound('crit'); this.shake(8, 0.22); this.freeze(0.1); this.hooks.vibrate(40); }
    else if (heavy) { this.sound('hit'); this.shake(4.5, 0.14); this.freeze(0.06); }
    else { this.sound('hit'); this.shake(2, 0.07); this.freeze(0.03); }
    // contador de combo
    this.combo = this.comboT > 0 ? this.combo + 1 : 1;
    this.comboT = 1.8;
    this.comboPop = 1;
    if (this.combo >= 10 && this.combo % 5 === 0) this.hooks.stat('combo_max', this.combo);
    if (e.hp <= 0) this.killEnemy(e);
  }

  private killEnemy(e: Enemy): void {
    e.dead = true;
    // morte: nuvem de fumaça e explosão de luz (maior nos chefes)
    const big = e.def.boss ? 3 : 1;
    this.burst(e.x, e.y, e.radius, 10 * big, '#9a92a8', 70 * big, 4.5, -30);
    this.burst(e.x, e.y, e.radius, 12 * big, e.def.aura ?? '#fff4c0', 200 * big, 2.4, 60);
    if (e.def.boss) { this.shake(10, 0.6); this.freeze(0.15); }
    this.hooks.stat('kills');
    this.hooks.stat(`kills_${e.def.shape}` as StatKey);
    if (e.def.boss) this.hooks.stat('bosses');
    e.deadTimer = e.def.bossAnim ? 1.1 : 0.5;
    const pr = this.progress;
    const gold = Math.round(e.gold * this.stats.goldMul * (this.event ? 1.5 : 1));
    const exp = Math.round(e.exp * this.stats.expMul * (this.buffs.exp ? 1.5 : 1));
    const recent = this.texts.filter((t) => t.color === '#9ff0a0' && t.life > 0.5).length;
    this.floatText(e.x, e.y - 10 + recent * 12, `+${exp} EXP`, '#9ff0a0', 10, 0.9);
    // moedas e itens saltam do inimigo; o personagem pega passando perto
    this.spawnPickup({ kind: 'gold', amount: gold }, e.x, e.y - 20);
    const luck = this.buffs.luck ? 1.5 : 1;
    for (const d of rollEnemyDrops(e.def, e.level, luck, !!this.event, pr, this.stage.region)) this.spawnPickup(d, e.x, e.y - 20);
    // sequência de abates: a cada 3 seguidos, um bônus temporário
    this.streak++;
    this.streakT = 4;
    if (this.streak % 3 === 0) {
      const keys = Object.keys(BUFFS);
      const k = keys[Math.floor(Math.random() * keys.length)];
      this.buffs[k] = BUFF_TIME;
      this.hooks.toast(`Sequência x${this.streak}! ${BUFFS[k].name}`);
      this.sound('levelup');
      this.burst(this.player.x, this.player.y, 30, 20, BUFFS[k].color, 160, 3, -40);
    }
    this.burst(e.x, e.y, e.radius, e.def.boss ? 60 : 16, e.def.color, e.def.boss ? 320 : 180, e.def.boss ? 4 : 3, 260);
    this.sound('kill');
    this.sound('coin');
    if (e.def.boss) {
      this.freeze(0.3);
      this.shake(12, 0.8);
      this.hooks.vibrate(200);
    }
    for (const d of e.def.drops ?? []) {
      const id = fitForClass(d.itemId, pr.classId);
      if (id && Math.random() < d.chance && !pr.owned.includes(id)) {
        pr.owned.push(id);
        const on = autoEquip(pr, id);
        if (on) this.refreshStats();
        this.hooks.toast(`${on ? 'Equipado' : 'Obtido'}: ${getItem(id).name}`);
      }
    }
    this.gainExp(exp, false);
    this.hooks.killed(e.def);
    this.hooks.save();
  }

  private spawnPickup(drop: Drop, x: number, y: number): void {
    const icon = drop.kind === 'gold' ? (drop.amount > 200 ? 'it_coin_pile' : drop.amount > 40 ? 'it_coins' : 'it_coin')
      : drop.kind === 'gems' ? 'it_' + drop.icon
      : drop.kind === 'gear' ? (getItem(drop.id).icon ?? 'icon_' + drop.id) : 'it_' + drop.id;
    this.pickups.push({ drop, icon, x, y, vx: (Math.random() - 0.5) * 160, vy: -220 - Math.random() * 120, t: 0, landed: false });
  }

  /** Lagos de lava queimam; lama e areia movediça deixam lento (ver moveSpeedMul). */
  private updateHazards(dt: number): void {
    const p = this.player;
    this.hazardT = Math.max(0, this.hazardT - dt);
    const w = this.terrain.water.find((l) => p.x > l.x0 && p.x < l.x1 && p.y >= l.y - 4);
    if (!w || p.dead) return;
    if (w.kind === 'lava' && this.hazardT <= 0) {
      this.hazardT = 0.5;
      const dmg = Math.max(1, Math.round(p.maxHp * 0.05));
      if (p.invuln <= 0) {
        p.hp = Math.max(0, p.hp - dmg);
        this.damageTaken += dmg;
        this.floatText(p.x, p.y - 44, `-${dmg}`, '#ff8a3a', 13);
        this.burst(p.x, p.y, 4, 8, '#ffb040', 120, 2.4, 200);
        this.hurtFlash = 0.2;
        if (p.hp <= 0) { p.hp = 0; p.dead = true; p.deadTimer = 1.2; }
      }
    }
  }

  /** Lama e areia movediça deixam o personagem mais lento. */
  moveSpeedMul(): number {
    const p = this.player;
    const w = this.terrain.water.find((l) => p.x > l.x0 && p.x < l.x1 && p.y >= l.y - 4);
    return w && (w.kind === 'bog' || w.kind === 'quicksand') ? 0.6 : 1;
  }

  /** Baús de tesouro: abrem ao encostar e soltam o conteúdo (como um baú da bolsa). */
  private updateChests(dt: number): void {
    const p = this.player;
    for (const [i, o] of this.chestsOpened) if (o <= 1.2) this.chestsOpened.set(i, o + dt * 1.5);
    if (p.dead) return;
    this.terrain.chests.forEach((c, i) => {
      if (this.chestsOpened.has(i) || Math.abs(p.x - c.x) > 18 || Math.abs(p.y - c.y) > 24) return;
      this.chestsOpened.set(i, 0);
      for (const d of rollChest(c.tier, this.stage.level ?? this.progress.level, this.progress.classId)) this.spawnPickup(d, c.x, c.y - 16);
      this.hooks.toast('Baú aberto!');
      this.hooks.stat('chests');
      this.sound('coin');
    });
  }

  private updatePickups(dt: number): void {
    const p = this.player;
    for (const k of this.pickups) {
      k.t += dt;
      const dx = p.x - k.x, dy = p.y - 18 - k.y;
      const d = Math.hypot(dx, dy);
      if (k.t > 0.5 && !p.dead && d < 90) {
        // ímã: vem até o personagem
        const sp = 260 + (90 - d) * 6;
        k.x += (dx / d) * sp * dt;
        k.y += (dy / d) * sp * dt;
        if (d < 16) { k.t = -1; this.collect(k); }
        continue;
      }
      if (!k.landed) {
        k.vy += 900 * dt;
        k.x += k.vx * dt;
        const g = this.terrain.surfacesAt(k.x).find((y) => y >= k.y - 2) ?? this.terrain.groundAt(k.x);
        k.y += k.vy * dt;
        if (k.vy > 0 && k.y >= g - 8) { k.y = g - 8; k.landed = true; }
      }
    }
    // some depois de 25 s (os valiosos ficam mais)
    this.pickups = this.pickups.filter((k) => k.t >= 0 && k.t < (k.drop.kind === 'gold' ? 25 : 60));
  }

  private collect(k: Pickup): void {
    const d = k.drop;
    if (d.kind === 'bag' && bagItem(d.id)?.kind === 'food') {
      const p = this.player;
      const heal = Math.round(p.maxHp * 0.12);
      p.hp = Math.min(p.maxHp, p.hp + heal);
      this.floatText(p.x, p.y - 50, `+${heal}`, '#8fe07a', 12, 0.8);
      this.sound('coin');
      return;
    }
    this.hooks.pickup(d);
    this.sound('coin');
    const label = d.kind === 'gold' ? `+${d.amount} G` : d.kind === 'gems' ? `+${d.amount} 💎` : '';
    if (label) this.floatText(k.x, k.y - 10, label, d.kind === 'gems' ? '#9fd3ff' : '#ffd36b', 10, 0.8);
  }

  /** Usa uma poção da bolsa. Retorna true se usou. */
  usePotion(id: string): boolean {
    const p = this.player;
    if (p.dead || (this.progress.bag[id] ?? 0) <= 0) return false;
    this.hooks.stat('potions');
    switch (id) {
      case 'pot_hp': p.hp = Math.min(p.maxHp, p.hp + p.maxHp * 0.4); break;
      case 'pot_hp2': p.hp = Math.min(p.maxHp, p.hp + p.maxHp * 0.7); break;
      case 'pot_mp': p.mp = Math.min(p.maxMp, p.mp + p.maxMp * 0.4); break;
      case 'pot_mp2': p.mp = Math.min(p.maxMp, p.mp + p.maxMp * 0.7); break;
      case 'pot_mp3': p.mp = p.maxMp; p.cooldowns = {}; break;
      case 'pot_elixir': p.hp = p.maxHp; p.mp = p.maxMp; break;
      case 'pot_divine': p.hp = p.maxHp; p.mp = p.maxMp; p.invuln = 5; break;
      default: return false;
    }
    this.progress.bag[id]--;
    const c = id.includes('hp') || id === 'pot_elixir' || id === 'pot_divine' ? '#ff6b6b' : '#7fc8ff';
    this.burst(p.x, p.y, 20, 18, c, 120, 3, -60);
    // cruzinhas de cura subindo em volta
    for (let i = 0; i < 14; i++) this.emit(p.x + (Math.random() - 0.5) * 30, p.y, Math.random() * 30, 0, 40 + Math.random() * 40, 1.0, 2.6, i % 2 ? c : '#ffffff', -20);
    this.sound('levelup');
    return true;
  }

  /** Soma experiência e trata a subida de nível (usado por inimigos e recompensas de missão). */
  gainExp(amount: number, save = true): void {
    const pr = this.progress;
    pr.exp += amount;
    let leveled = false;
    const startLevel = pr.level;
    while (pr.exp >= expToNext(pr.level)) {
      pr.exp -= expToNext(pr.level);
      pr.level++;
      leveled = true;
    }
    if (leveled) {
      this.refreshStats(true);
      this.hooks.toast(`Nível ${pr.level}!`);
      this.hooks.stat('level_max', pr.level);
      this.sound('levelup');
      // coluna de luz dourada subindo
      for (let i = 0; i < 40; i++) this.emit(this.player.x + (Math.random() - 0.5) * 20, this.player.y, Math.random() * 10, 0, 90 + Math.random() * 120, 1.2, 2 + Math.random() * 2, i % 3 ? '#ffd36b' : '#ffffff', -30);
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        this.particles.push({
          x: this.player.x + Math.cos(a) * 16, y: this.player.y + Math.sin(a) * 6, z: Math.random() * 10,
          vx: 0, vy: 0, vz: 60 + Math.random() * 60, life: 0.9, maxLife: 0.9, size: 2.5, color: '#ffe9a8', gravity: -40,
        });
      }
      const unlocked = this.cls.skills.find((s) => s.unlockLevel > startLevel && s.unlockLevel <= pr.level);
      if (unlocked) this.hooks.toast(`Novo poder: ${unlocked.name}`);
    }
    if (save) this.hooks.save();
  }

  private updateEnemy(e: Enemy, dt: number): void {
    e.flash = Math.max(0, e.flash - dt);
    e.strike = Math.max(0, e.strike - dt * 4);
    e.moving = false;
    e.vx *= Math.pow(0.003, dt);
    if (e.dead) { e.deadTimer -= dt; this.enemyPhysics(e, 0, dt); return; }
    for (let i = 0; i < e.abilityCd.length; i++) e.abilityCd[i] -= dt;
    if (e.def.enrage && !e.enraged && e.hp < e.maxHp / 2) {
      e.enraged = true;
      e.speed *= 1.35;
      this.hooks.toast(`${e.def.name} está furioso!`);
      this.shake(6, 0.5);
      this.sound('wave');
      this.burst(e.x, e.y, e.radius, 30, '#ff4040', 220, 3);
    }
    const walk = this.enemyBrain(e, dt);
    this.enemyPhysics(e, walk, dt);
  }

  /** Move o inimigo: andarilhos têm gravidade e pulam degraus; voadores voam livres. */
  private enemyPhysics(e: Enemy, walk: number, dt: number): void {
    e.jumpCd -= dt;
    if (e.def.shape === 'flyer') {
      e.x = Math.max(0, Math.min(this.stage.width, e.x + (walk + e.vx) * dt));
      e.y = Math.max(60, Math.min(this.terrain.groundAt(e.x) - 10, e.y + e.vy * dt));
      return;
    }
    const dx = (walk + e.vx) * dt;
    const blocked = moveBody(e, dx, dt, this.terrain, 0, this.stage.width);
    if (blocked && e.onGround && walk !== 0 && e.jumpCd <= 0) {
      // pula o bastante para subir a parede: os blocos de pedra (90 a 102 px) são mais altos que o pulo comum (87 px)
      const wall = e.y - this.terrain.groundAt(e.x + dx);
      e.vy = -Math.max(JUMP_SPEED * 0.85, Math.sqrt(2 * GRAVITY * (wall + 14)));
      e.onGround = false;
      e.jumpCd = 0.8;
    }
  }

  /** Decide o que o inimigo faz neste quadro. Retorna a velocidade horizontal desejada. */
  private enemyBrain(e: Enemy, dt: number): number {
    if (e.def.shape === 'flyer') e.vy = 0;
    if (e.hitStun > 0) { e.hitStun -= dt; return 0; }
    const p = this.player;
    const dx = p.x - e.x, dy = p.y - e.y;
    const d = e.def;
    const locked = e.state === 'windup' || e.state === 'ability' || e.state === 'charging';
    if (!locked) e.facing = Math.sign(dx) || e.facing;
    const sameLevel = this.overlapsPlayer(e, 6);

    if (e.state === 'windup') {
      e.timer -= dt;
      if (e.timer <= 0) {
        const reach = d.attackRange + p.radius;
        if (!p.dead && Math.abs(dx) < reach && Math.sign(dx) === e.facing && this.overlapsPlayer(e, 10)) {
          this.hitPlayer(e);
        }
        e.state = 'recover';
        e.timer = d.attackCooldown * (e.enraged ? 0.6 : 1);
        e.strike = 1;
        e.atkAlt++;
      }
      return 0;
    }
    if (e.state === 'ability') {
      e.timer -= dt;
      if (e.timer <= 0) this.executeAbility(e);
      return 0;
    }
    if (e.state === 'charging') return this.updateCharge(e, dt);
    if (e.state === 'recover') {
      e.timer -= dt;
      if (e.timer <= 0) e.state = 'chase';
    }
    if (p.dead) return 0;
    if (e.state === 'chase' && this.tryAbility(e, dx, dy)) return 0;

    const speed = e.speed * (e.state === 'recover' ? 0.35 : 1);
    const reach = d.attackRange * 0.7 + p.radius;
    if (d.shape === 'flyer') {
      // voa até ficar ao lado do jogador, na altura do peito
      const side = Math.sign(dx || 1);
      const tx = p.x - side * reach, ty = p.y + e.radius * 2.6 - 26 + Math.sin(this.time * 2 + e.seed) * 8;
      const mx = tx - e.x, my = ty - e.y, ml = Math.hypot(mx, my);
      if (ml > 3) {
        e.vy = (my / ml) * speed * 0.8;
        e.moving = true;
        if (e.state === 'chase' && Math.abs(dx) < d.attackRange + p.radius && sameLevel) { e.state = 'windup'; e.timer = d.windup * (e.enraged ? 0.75 : 1); }
        return (mx / ml) * speed;
      }
    } else {
      let walk = Math.abs(dx) > reach ? Math.sign(dx) * speed : 0;
      const plat = this.terrain.platformAt(e.x, e.y);
      // não cai da plataforma à toa (só se o jogador estiver mais embaixo). Fora da tela durante a onda ele desce:
      // o jogador não pode ir até lá e a onda nunca terminaria
      const outside = this.waveActive && (e.x < this.camX || e.x > this.camX + VIEW_W);
      if (plat && walk !== 0 && dy <= 20 && !outside) {
        const nx = e.x + Math.sign(walk) * e.radius;
        if (nx < plat.x0 || nx > plat.x1) walk = 0;
      }
      // jogador mais alto e perto: pula atrás dele
      if (e.onGround && dy < -40 && Math.abs(dx) < 130 && e.jumpCd <= 0) {
        e.vy = -JUMP_SPEED * (0.9 + Math.random() * 0.1);
        e.onGround = false;
        e.jumpCd = 1.3 + Math.random();
      }
      // jogador mais embaixo: desce da plataforma
      if (plat && dy > 40 && Math.abs(dx) < 70) e.dropT = 0.3;
      e.moving = walk !== 0 && e.onGround;
      if (e.state === 'chase' && Math.abs(dx) < d.attackRange + p.radius && sameLevel && e.onGround) {
        e.state = 'windup';
        e.timer = d.windup * (e.enraged ? 0.75 : 1);
        return 0;
      }
      return walk;
    }
    return 0;
  }

  /** O corpo do inimigo está na mesma altura que o do jogador? */
  private overlapsPlayer(e: Enemy, pad: number): boolean {
    const b = enemyBox(e), p = this.player;
    return b.top < p.y + pad && b.bottom > p.y - PLAYER_H - pad;
  }

  /** Começa um ataque especial se algum estiver pronto e fizer sentido agora. */
  private tryAbility(e: Enemy, dx: number, dy: number): boolean {
    const list = e.def.abilities;
    if (!list?.length) return false;
    const adx = Math.abs(dx);
    const start = Math.floor(Math.random() * list.length);
    for (let k = 0; k < list.length; k++) {
      const i = (start + k) % list.length;
      const a = list[i];
      if (e.abilityCd[i] > 0) continue;
      let ok = false;
      switch (a.kind) {
        case 'slam': ok = adx < a.radius * 0.8 && Math.abs(dy) < 50; break;
        case 'charge': ok = adx > (e.def.boss ? 110 : 40) && adx < 460 && Math.abs(dy) < 60; break;
        case 'shoot': ok = adx > 70 && adx < a.range; break;
        case 'summon': ok = this.enemies.filter((o) => !o.dead && !o.def.boss).length < 5; break;
      }
      if (!ok) continue;
      const p = this.player;
      e.state = 'ability';
      e.ability = i;
      e.timer = a.windup * (e.enraged ? 0.75 : 1);
      e.abilityCd[i] = a.cooldown * (e.enraged ? 0.6 : 1);
      e.target = a.kind === 'slam' ? { x: e.x, y: e.y } : { x: p.x, y: p.y };
      if (a.kind === 'charge' || a.kind === 'shoot') e.facing = Math.sign(dx) || e.facing;
      return true;
    }
    return false;
  }

  private executeAbility(e: Enemy): void {
    const a = e.def.abilities![e.ability];
    const p = this.player;
    e.state = 'recover';
    e.timer = e.enraged ? 0.6 : 0.9;
    e.strike = 1;
    switch (a.kind) {
      case 'slam': {
        // onda de choque pelo chão: pega quem estiver perto e na mesma altura (pular desvia!)
        if (!p.dead && Math.abs(p.x - e.x) < a.radius + p.radius && Math.abs(p.y - e.y) < 24) this.hitPlayer(e, a.damageMul);
        this.shake(7, 0.3);
        this.sound('thunder');
        this.effects.push({ kind: 'ring', x: e.x, y: e.y, dir: 1, radius: a.radius, color: '#ff8060', life: 0.4, maxLife: 0.4 });
        this.burst(e.x, e.y, 4, 26, '#c8b090', 240, 3, 260);
        const sfx = bossFx(e.def, 'slam');
        if (sfx) for (const k of [-1, -0.45, 0.45, 1]) this.bossEffect(sfx, e.x + k * a.radius * 0.8, e.y, 0.55, e.facing, Math.abs(k) < 0.5 ? 0.9 : 0.7);
        break;
      }
      case 'charge': {
        const t = e.target ?? { x: p.x, y: p.y };
        const dir = Math.sign(t.x - e.x) || e.facing;
        const dist = Math.abs(t.x - e.x) + 140;
        e.facing = dir;
        e.chargeVx = dir * a.speed;
        e.chargeVy = 0;
        e.chargeHit = false;
        e.state = 'charging';
        e.timer = Math.min(1.5, dist / a.speed);
        this.sound('swing');
        break;
      }
      case 'shoot': {
        const b = enemyBox(e);
        const oy = (b.top + b.bottom) / 2;
        const base = Math.atan2(p.y - PLAYER_H / 2 - oy, p.x - e.x);
        for (let i = 0; i < a.count; i++) {
          const off = a.count > 1 ? (i / (a.count - 1) - 0.5) * a.spread * 2 : 0;
          const ang = base + off;
          this.enemyShots.push({
            x: e.x + e.facing * e.radius * 0.7, y: oy, vx: Math.cos(ang) * a.speed, vy: Math.sin(ang) * a.speed,
            dist: 0, range: a.range, atk: e.atk * a.damageMul, color: a.color, r: 6, fx: bossFx(e.def, 'shot'),
          });
        }
        this.sound('wind');
        break;
      }
      case 'summon': {
        const def = getEnemy(a.enemyId);
        for (let i = 0; i < a.count; i++) {
          const side = i % 2 === 0 ? 1 : -1;
          const mx = Math.max(0, Math.min(this.stage.width, e.x + side * (50 + Math.random() * 30)));
          const m = this.spawnEnemy(def, mx, Math.min(e.y - 30, this.terrain.groundAt(mx)), -side, true);
          this.burst(m.x, m.y, 10, 14, '#c49bff', 140, 2.5);
          const zfx = bossFx(e.def, 'summon');
          if (zfx) this.bossEffect(zfx, m.x, m.y + 30, 0.7, -side, 0.6);
        }
        this.sound('wave');
        break;
      }
    }
  }

  private updateCharge(e: Enemy, dt: number): number {
    const p = this.player;
    const a = e.def.abilities![e.ability];
    e.moving = true;
    e.timer -= dt;
    if (Math.random() < 0.5) this.burst(e.x - e.facing * e.radius, e.y, 2, 1, '#c8b090', 60, 3, 100);
    if (!e.chargeHit && !p.dead && Math.abs(p.x - e.x) < e.radius + p.radius && this.overlapsPlayer(e, 4)) {
      e.chargeHit = true;
      this.hitPlayer(e, a.kind === 'charge' ? a.damageMul : 1);
    }
    const minX = this.waveActive ? this.camX - 20 : 0;
    const maxX = this.waveActive ? this.camX + VIEW_W + 20 : this.stage.width;
    if (e.timer <= 0 || e.x < minX || e.x > maxX) {
      e.x = Math.max(minX, Math.min(maxX, e.x));
      e.state = 'recover';
      e.timer = e.enraged ? 0.7 : 1.1;
      this.shake(3, 0.15);
      return 0;
    }
    return e.chargeVx;
  }

  private updateEnemyShots(dt: number): void {
    const p = this.player;
    for (const sh of this.enemyShots) {
      sh.x += sh.vx * dt;
      sh.y += sh.vy * dt;
      sh.dist += Math.hypot(sh.vx, sh.vy) * dt;
      if (!p.dead && Math.abs(sh.x - p.x) < sh.r + p.radius * 0.8 && sh.y > p.y - PLAYER_H - sh.r && sh.y < p.y + sh.r) {
        this.damagePlayer(sh.atk, Math.sign(sh.vx) || 1, false);
        this.burst(sh.x, sh.y, 16, 10, sh.color, 150, 2.5);
        sh.dist = Infinity;
      }
    }
    this.enemyShots = this.enemyShots.filter((sh) => sh.dist < sh.range && sh.y > -30 && sh.y < this.terrain.groundAt(sh.x) + 4);
  }

  /** Cria um inimigo com atributos ajustados à força da fase. */
  private spawnEnemy(def: EnemyDef, x: number, y: number, facing: number, summoned = false): Enemy {
    // nível: o da fase, às vezes +1; chefe intermediário +2; chefe da região +3
    const base = this.stage.level ?? 1;
    const level = def.boss ? base + (def.hp >= 600 ? 3 : 2) : base + (!summoned && Math.random() < 0.35 ? 1 : 0);
    const pw = levelPower(level);
    // vida, ataque, armadura e recompensas pelo nível (curvas em ENEMY_CURVE, ajustadas pela simulação)
    const sc = enemyScale(def, level);
    const hp = Math.round(sc.hp * (this.stage.hpMul ?? 1));
    const e: Enemy = {
      def, level, x, y, vx: 0, vy: 0, onGround: false, dropT: 0, jumpCd: 0, atkAlt: 0, facing, radius: def.radius, hp, maxHp: hp,
      atk: sc.atk * (this.stage.atkMul ?? 1), armor: sc.armor,
      exp: Math.round(sc.exp), gold: Math.round(sc.gold),
      speed: def.speed * (1 + Math.min(0.3, (pw - 1) * 0.03)),
      hitStun: 0, flash: 0, state: 'chase', timer: 0, dead: false, deadTimer: 0, seed: Math.random() * 10, strike: 0, moving: false,
      abilityCd: (def.abilities ?? []).map((a) => a.cooldown * (0.3 + Math.random() * 0.5)),
      ability: -1, enraged: false, target: null, chargeVx: 0, chargeVy: 0, chargeHit: false,
    };
    this.enemies.push(e);
    return e;
  }

  private hitPlayer(e: Enemy, mul = 1): void {
    this.damagePlayer(e.atk * mul, e.facing, !!e.def.boss);
  }

  private damagePlayer(atk: number, dir: number, heavy: boolean): void {
    const p = this.player;
    if (p.invuln > 0 || p.dead) return;
    let dmg = calcDamage(atk, this.stats.def, 1);
    if (p.shieldT > 0) dmg = Math.max(1, Math.ceil(dmg * 0.3));
    dmg = Math.max(1, Math.round(dmg * this.stats.dmgTaken * (this.buffs.def ? 0.7 : 1)));
    this.damageTaken += Math.min(dmg, Math.max(0, p.hp));
    p.hp -= dmg;
    p.flash = 0.12;
    p.hitStun = HURT_STUN;
    p.attackTimer = 0;
    p.invuln = 0.6;
    p.vx = dir * (heavy ? 260 : 150);
    if (p.onGround) { p.vy = heavy ? -260 : -160; p.onGround = false; }
    this.floatText(p.x, p.y - 44, `-${dmg}`, '#ff6b6b', 15, 0.8);
    this.burst(p.x, p.y, 18, 10, '#e0303a', 180, 2.6, 520);
    this.sparks(p.x, p.y, 18, 6, -dir || -1, '#ffffff');
    this.sound('hurt');
    this.hooks.vibrate(heavy ? 90 : 40);
    this.shake(heavy ? 11 : 6, 0.24);
    this.freeze(0.06);
    this.hurtFlash = 0.35;
    if (p.hp <= 0) {
      p.hp = 0;
      p.dead = true;
      p.deadTimer = 1.2;
    }
  }

  private separateEnemies(): void {
    const list = this.enemies.filter((e) => !e.dead);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        if (Math.abs(b.y - a.y) > 20) continue;
        const dx = b.x - a.x;
        const min = (a.radius + b.radius) * 0.7;
        if (Math.abs(dx) < min) {
          const push = (min - Math.abs(dx)) / 2 * (Math.sign(dx) || 1);
          this.nudge(a, -push);
          this.nudge(b, push);
        }
      }
    }
  }

  /** Empurra o inimigo para o lado sem enfiá-lo numa parede nem para fora do mapa. */
  private nudge(e: Enemy, dx: number): void {
    const x = Math.max(0, Math.min(this.stage.width, e.x + dx));
    if (e.def.shape === 'flyer' || this.terrain.groundAt(x) >= e.y - 6) e.x = x;
  }

  private updateProjectiles(dt: number): void {
    for (const pr of this.projectiles) {
      const step = (pr.skill.speed ?? 400) * dt;
      pr.x += pr.dir * step;
      pr.dist += step;
      for (const e of this.enemies) {
        if (e.dead || pr.hit.has(e)) continue;
        const b = enemyBox(e);
        if (Math.abs(e.x - pr.x) < pr.skill.radius + e.radius && pr.y > b.top - 10 && pr.y < b.bottom + 10) {
          pr.hit.add(e);
          this.damageEnemy(e, pr.skill.damageMul, pr.skill.knockback * pr.dir);
          // impacto do poder: explosão na cor do poder com fumaça
          this.burst(e.x, e.y, pr.y > e.y ? 4 : e.y - pr.y, 14, pr.skill.color, 220, 2.8, 120);
          this.burst(e.x, e.y, Math.max(4, e.y - pr.y), 6, '#d8d8e0', 60, 4, -20);
          this.freeze(0.03);
          if (!pr.skill.pierce) pr.dist = Infinity;
        }
      }
    }
    this.projectiles = this.projectiles.filter((pr) => pr.dist < pr.skill.range);
  }

  private updateWaves(): void {
    if (this.cleared) return;
    if (this.waveActive) {
      if (this.enemies.some((e) => !e.dead)) return;
      this.waveActive = false;
      this.waveIndex++;
      if (this.waveIndex >= this.stage.waves.length) {
        this.cleared = true;
        if (!this.progress.cleared.includes(this.stage.id)) this.progress.cleared.push(this.stage.id);
        this.hooks.stageCleared(this.stage.id);
        const par = this.stage.parTime;
        if (par) {
          const damage = this.damageTaken / this.player.maxHp;
          this.hooks.stageResult({
            stageId: this.stage.id, time: this.elapsed, par, damage,
            stars: [true, this.elapsed <= par, damage <= DAMAGE_LIMIT],
          });
        }
        this.hooks.save();
        this.hooks.toast('Fase concluída! Siga até o portal.');
        // fôlego: recupera parte da vida para seguir direto para a próxima fase
        const p = this.player;
        if (!p.dead) {
          p.hp = Math.min(p.maxHp, p.hp + p.maxHp * 0.35);
          p.mp = Math.min(p.maxMp, p.mp + p.maxMp * 0.5);
        }
      } else {
        this.hooks.toast('Avance →');
      }
      return;
    }
    const wave = this.stage.waves[this.waveIndex];
    if (!wave || this.player.x < wave.triggerX) return;
    this.waveActive = true;
    let n = 0;
    for (const group of wave.enemies) {
      const def = getEnemy(group.enemyId);
      for (let i = 0; i < group.count; i++, n++) {
        const fromLeft = n % 3 === 2 && this.camX > 60;
        const x = fromLeft ? this.camX - 30 - Math.random() * 40 : this.camX + VIEW_W + 30 + Math.random() * 60;
        // aparece no chão ou em cima de uma plataforma; voadores no ar
        const tops = this.terrain.surfacesAt(x);
        let y = Math.random() < 0.3 ? tops[Math.floor(Math.random() * tops.length)] : tops[tops.length - 1];
        if (def.shape === 'flyer') y = this.terrain.groundAt(x) - 70 - Math.random() * 60;
        this.spawnEnemy(def, x, y, fromLeft ? 1 : -1);
      }
    }
    this.sound('wave');
    const bossDef = wave.enemies.map((g) => getEnemy(g.enemyId)).find((d) => d.boss);
    if (bossDef) {
      // entrada do chefe: faixas de cinema, câmera lenta, rugido e nome grande
      this.bossIntro = { name: bossDef.name, sub: bossDef.hp >= 600 ? 'CHEFE DA REGIÃO' : 'CHEFE', t: 0, color: bossDef.aura ?? '#ff6a6a' };
      this.sound('roar');
      this.shake(9, 1.0);
      this.hooks.vibrate(200);
    }
  }

  // ───────────────────────── interação ─────────────────────────

  /** O que está perto o bastante para interagir (NPC ou portal). */
  nearby(): { kind: 'npc'; npc: NpcDef; x: number; y: number } | { kind: 'portal'; portal: PortalDef; x: number; y: number } | null {
    const p = this.player;
    const close = (x: number, y: number) => Math.abs(x - p.x) < 40 && Math.abs(y - p.y) < 40;
    for (const n of this.npcs) if (close(n.x, n.y)) return { kind: 'npc', npc: n.def, x: n.x, y: n.y };
    for (const portal of this.stage.portals) {
      const py = this.portalY(portal);
      if (close(portal.x, py)) return { kind: 'portal', portal, x: portal.x, y: py };
    }
    return null;
  }

  portalLock(portal: PortalDef): string | null {
    if (portal.requiresClear && !this.cleared) return 'Derrote todos os inimigos primeiro';
    if (portal.requiresStage && !this.progress.cleared.includes(portal.requiresStage)) return 'Conclua a fase anterior primeiro';
    return null;
  }

  private interact(): void {
    const target = this.nearby();
    if (!target) return;
    if (target.kind === 'npc') {
      this.player.facing = Math.sign(target.x - this.player.x) || 1;
      this.hooks.openNpc(target.npc);
      return;
    }
    const lock = this.portalLock(target.portal);
    if (lock) this.hooks.toast(lock);
    else if (target.portal.to === MAP_PORTAL) this.hooks.openMap();
    else this.hooks.changeStage(target.portal.to);
  }

  // ───────────────────────── desenho ─────────────────────────

  /** Estado para o fundo em Three.js (modo 3D): câmera e luzes dos poderes, projéteis e tiros. */
  backdropState(): BackdropState {
    const lights: BackdropState['lights'] = [];
    for (const s of this.spells) if (s.name && s.t >= 0) lights.push({ x: s.x, y: s.y - 30, color: s.color, power: 3.5 * Math.max(0, 1 - s.t / s.dur) });
    for (const pr of this.projectiles) lights.push({ x: pr.x, y: pr.y, color: pr.skill.color, power: 2.5 });
    for (const sh of this.enemyShots) lights.push({ x: sh.x, y: sh.y, color: sh.color ?? '#ff8a5a', power: 1.5 });
    lights.sort((a, b) => b.power - a.power);
    return {
      stageId: this.stage.id, stageWidth: this.stage.width, camX: Math.round(this.camX), camY: Math.round(this.camY),
      time: this.time, shakeX: this.shakeX, shakeY: this.shakeY,
      spec: () => this.scenery.backdropSpec(this.stage.width), lights,
      theme: this.stage.theme, seed: this.stage.seed ?? this.stage.index ?? hashId(this.stage.id), env: this.stage.env ?? this.stage.theme, mood: this.stage.mood,
      terrain: { ground: this.terrain.ground, platforms: this.terrain.platforms, water: this.terrain.water },
      particles: this.particles, effects: this.effects, halos: this.halos(),
    };
  }

  /** Halos de luz (modo 3D) dos poderes em cena, projéteis e tiros dos inimigos, na frente dos personagens. */
  private halos(): BackdropState['halos'] {
    const out: BackdropState['halos'] = [];
    for (const s of this.spells) {
      if (!s.name || s.t < 0) continue;
      const k = s.falling && !s.landed ? 0.6 : Math.max(0, 1 - s.t / s.dur);
      out.push({ x: s.x, y: s.y - 28, r: Math.max(30, s.radius * 1.4), color: s.color, a: 0.55 * k });
    }
    for (const pr of this.projectiles) out.push({ x: pr.x, y: pr.y, r: Math.max(22, pr.skill.radius * 2.2), color: pr.skill.color, a: 0.5 });
    for (const sh of this.enemyShots) out.push({ x: sh.x, y: sh.y, r: 22, color: sh.color, a: 0.45 });
    return out;
  }

  render(ctx: CanvasRenderingContext2D): void {
    const s = this.stage;
    const camX = Math.round(this.camX);
    ctx.save();
    if (this.shakeT > 0) {
      const m = this.shakeMag * (this.shakeT / this.shakeDur);
      this.shakeX = (Math.random() * 2 - 1) * m;
      this.shakeY = (Math.random() * 2 - 1) * m;
      ctx.translate(this.shakeX, this.shakeY);
    } else {
      this.shakeX = this.shakeY = 0;
    }
    const camY = Math.round(this.camY);
    this.scenery.drawBackground(ctx, camX, camY, this.time);
    // modo 3D: o terreno é a cena 3D; construções, escadas, portais, objetos e personagens vão para a camada 3D
    const a = this.layer3d ? this.layer3d.beginActors(VIEW_W, VIEW_H) : ctx;
    this.scenery.drawLandmarks(a, camX, camY, this.time);
    if (!this.layer3d) drawTerrain(ctx, this.terrain, s.theme, camX, camY, this.time, this.scenery.props.length + s.width);
    this.scenery.drawFixtures(a, camX, camY, this.time);

    a.save();
    a.translate(-camX, -camY);
    for (const portal of s.portals) this.drawPortal(a, portal);
    drawDecor(a, this.terrain, camX, this.time);
    drawChests(a, this.terrain, this.chestsOpened, camX, this.time);
    for (const e of this.enemies) if (!e.dead && (e.state === 'ability' || e.state === 'charging')) this.drawTelegraph(a, e);
    // objetos do cenário, NPCs, inimigos e por último o jogador
    a.save();
    a.translate(camX, camY);
    for (const prop of this.scenery.props) this.scenery.drawProp(a, prop, camX, camY, this.time);
    a.restore();
    for (const n of this.npcs) this.drawNpc(a, n);
    for (const e of this.enemies) this.drawEnemy(a, e);
    this.drawPlayer(a);
    drawWater(a, this.terrain, camX, WORLD_H + 80, this.time);
    a.restore();

    ctx.save();
    ctx.translate(-camX, -camY);
    this.drawSpells(ctx);
    for (const k of this.pickups) {
      const bob = k.landed ? Math.sin(this.time * 4 + k.x) * 2 : 0;
      const rare = k.drop.kind !== 'gold' && k.drop.kind !== 'bag' || (k.drop.kind === 'bag' && /^(chest|key|card|rune|orb|e_|gem|ev_|pot_mp3|pot_elixir)/.test(k.drop.id));
      if (rare) glow(ctx, k.x, k.y - 6, 22 + Math.sin(this.time * 5) * 3, k.drop.kind === 'gear' ? '#ffd36b' : '#c49bff', 0.45);
      const blink = k.t > 20 && Math.floor(this.time * 8) % 2 === 0;
      if (!blink) drawSpriteH(ctx, k.icon, k.x, k.y + 4 + bob, k.drop.kind === 'gold' ? 14 : 18);
    }

    for (const pr of this.projectiles) {
      const y = pr.y;
      if (Math.random() < 0.6) {
        this.particles.push({ x: pr.x - pr.dir * 8, y: pr.y, z: 0, vx: -pr.dir * 40, vy: 0, vz: (Math.random() - 0.5) * 60,
          life: 0.2, maxLife: 0.2, size: 2.5, color: pr.skill.color, gravity: 0 });
      }
      if (spritesReady()) {
        const fx = pr.skill.fx ?? 'fx_slash';
        if (fx === 'fx_slash') drawSprite(ctx, fx, 0, pr.x, y + 11, pr.dir);
        else if (frameCount(fx) > 1) {
          const n = frameCount(fx);
          // efeitos em 6 quadros: surge (quadro 0) e voa em loop nos quadros do meio; os antigos crescem/giram
          const fr = n >= 6 ? (pr.dist < 25 ? 0 : 1 + (Math.floor(pr.dist / 28) % 3)) : pr.skill.pierce ? (pr.dist / 30) % n : Math.min(n - 1, pr.dist / 40);
          glow(ctx, pr.x, y, 26, pr.skill.color, 0.3);
          drawSprite(ctx, fx, fr, pr.x, y, pr.dir, { scale: pr.skill.count && pr.skill.count > 1 ? 0.6 : 1 });
        }
        else drawSprite(ctx, fx, 0, pr.x, y, pr.dir, { scale: pr.skill.radius >= 14 ? 1.4 : 1 });
      } else {
        ctx.fillStyle = pr.skill.color;
        ctx.beginPath();
        ctx.ellipse(pr.x, y, pr.skill.radius * 1.4, pr.skill.radius * 0.5, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    for (const sh of this.enemyShots) {
      const sy = sh.y + 16;
      if (sh.fx && spritesReady()) {
        glow(ctx, sh.x, sh.y, 26, sh.color, 0.45);
        drawSprite(ctx, sh.fx, 0, sh.x, sh.y, Math.sign(sh.vx) || 1, { scale: 0.55, rot: Math.atan2(sh.vy, Math.abs(sh.vx)) * (Math.sign(sh.vx) || 1) });
        continue;
      }
      glow(ctx, sh.x, sy - 16, sh.r * 3, sh.color, 0.5);
      ctx.fillStyle = sh.color;
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(sh.x, sy - 16, sh.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(sh.x - 2, sy - 18, sh.r * 0.35, 0, Math.PI * 2);
      ctx.fill();
    }
    // modo 3D: partículas, ondas de choque e rastros dos golpes são da cena 3D
    for (const pt of this.layer3d ? [] : this.particles) {
      ctx.globalAlpha = Math.min(1, (pt.life / pt.maxLife) * 1.5);
      ctx.fillStyle = pt.color;
      const sz = pt.size * (0.5 + 0.5 * pt.life / pt.maxLife);
      ctx.fillRect(pt.x - sz / 2, pt.y - pt.z - sz / 2, sz, sz);
    }
    ctx.globalAlpha = 1;
    for (const fx of this.layer3d ? [] : this.effects) {
      const a = fx.life / fx.maxLife;
      ctx.globalAlpha = a;
      ctx.strokeStyle = fx.color;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.ellipse(fx.x, fx.y, fx.radius * (1.2 - a * 0.4), fx.radius * 0.35 * (1.2 - a * 0.4), 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    if (this.terrain.canopy) drawCanopy(ctx, camX, this.time, s.width);
    // primeiro plano, luz e atmosfera (por cima dos personagens, por baixo dos textos)
    this.scenery.drawForeground(ctx, camX, this.time, { x: this.player.x - camX, y: this.player.y - camY });

    ctx.save();
    ctx.translate(-camX, -camY);
    const near = this.nearby();
    if (near && !this.player.dead) {
      const label = near.kind === 'npc' ? `Falar com ${near.npc.name}` : (this.portalLock(near.portal) ? '🔒 ' : '→ ') + near.portal.label;
      text(ctx, label, near.x, near.y - 58, { size: 11, align: 'center', color: '#ffe9a8' });
    }
    for (const t of this.texts) {
      const age = t.maxLife - t.life;
      const big = t.size >= 24;
      const pop = age < 0.12 ? 1 + (1 - age / 0.12) * (big ? 1.1 : 0.6) : 1; // número "salta" ao aparecer
      ctx.globalAlpha = Math.min(1, t.life * 2.5);
      text(ctx, t.text, t.x, t.y, { size: Math.round(t.size * pop), align: 'center', color: t.color });
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    ctx.restore();

    // contador de combo (lado direito da tela)
    if (this.combo >= 3 && this.comboT > 0) {
      const a = Math.min(1, this.comboT * 2);
      const sc = 1 + this.comboPop * 0.5;
      const cx = VIEW_W - 70, cy = VIEW_H * 0.36;
      const col = this.combo >= 30 ? '#ff5fd0' : this.combo >= 15 ? '#ff7a3a' : this.combo >= 8 ? '#ffd36b' : '#ffffff';
      ctx.save();
      ctx.globalAlpha = a;
      glow(ctx, cx, cy, 40 * sc, col, 0.25);
      ctx.translate(cx, cy);
      ctx.scale(sc, sc);
      text(ctx, `${this.combo}`, 0, 0, { size: 30, align: 'center', color: col });
      text(ctx, 'COMBO', 0, 20, { size: 10, align: 'center', color: '#ffe9a8' });
      ctx.restore();
      // barra do tempo restante
      ctx.globalAlpha = a;
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(cx - 24, cy + 28, 48, 3);
      ctx.fillStyle = col; ctx.fillRect(cx - 24, cy + 28, 48 * (this.comboT / 1.8), 3);
      ctx.globalAlpha = 1;
    }
    if (this.hurtFlash > 0) {
      const g = ctx.createRadialGradient(VIEW_W / 2, VIEW_H / 2, VIEW_H * 0.35, VIEW_W / 2, VIEW_H / 2, VIEW_W * 0.65);
      g.addColorStop(0, 'rgba(255,0,0,0)');
      g.addColorStop(1, `rgba(220,20,20,${(this.hurtFlash / 0.35) * 0.55})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }
  }

  private drawPortal(ctx: CanvasRenderingContext2D, portal: PortalDef): void {
    const locked = !!this.portalLock(portal);
    const x = portal.x, y = this.portalY(portal);
    const c = locked ? '#8a8a9a' : '#8fd8ff';
    // base de pedra
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.ellipse(x, y, 20, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#8a8478';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(x, y - 1, 17, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (!locked) glow(ctx, x, y - 26, 46, c, 0.35 + Math.sin(this.time * 3) * 0.08);
    // anéis girando
    for (let k = 0; k < 3; k++) {
      const ph = this.time * (1.5 + k * 0.5) + k * 2;
      ctx.globalAlpha = locked ? 0.35 : 0.85 - k * 0.2;
      ctx.strokeStyle = k === 0 ? '#ffffff' : c;
      ctx.lineWidth = 2.5 - k * 0.6;
      ctx.beginPath();
      ctx.ellipse(x, y - 26, 12 + k * 3 + Math.sin(ph) * 1.5, 24 - k * 2, 0, ph, ph + Math.PI * 1.4);
      ctx.stroke();
    }
    ctx.globalAlpha = locked ? 0.3 : 0.55;
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.ellipse(x, y - 26, 10, 21, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    if (!locked) {
      ctx.fillStyle = '#ffffff';
      for (let k = 0; k < 4; k++) {
        const ph = (this.time * 0.8 + k / 4) % 1;
        ctx.globalAlpha = 1 - ph;
        ctx.fillRect(x + Math.sin(k * 2 + this.time) * 8, y - 6 - ph * 44, 1.6, 1.6);
      }
      ctx.globalAlpha = 1;
    }
  }

  private drawNpc(ctx: CanvasRenderingContext2D, n: World['npcs'][number]): void {
    const gy = n.y;
    const p = this.player;
    const near = Math.abs(p.x - n.x) < 90 && Math.abs(p.y - n.y) < 50;
    const working = n.def.idle === 'hammer' && !near;
    const facing = working ? 1 : p.x < n.x ? -1 : 1;
    if (n.def.idle === 'hammer') {
      // bigorna
      const ax = n.x + 20, ay = gy + 2;
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath();
      ctx.ellipse(ax, ay, 11, 3.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#4a4f5a';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(ax - 4, ay); ctx.lineTo(ax - 2, ay - 6); ctx.lineTo(ax - 9, ay - 9); ctx.lineTo(ax - 9, ay - 12);
      ctx.lineTo(ax + 10, ay - 12); ctx.lineTo(ax + 6, ay - 7); ctx.lineTo(ax + 3, ay - 6); ctx.lineTo(ax + 5, ay);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // faíscas da batida
      const c = (this.time * 1.3 + n.seed) % 1;
      if (working && c > 0.62 && c < 0.72) {
        ctx.fillStyle = '#ffd36b';
        for (let k = 0; k < 5; k++) ctx.fillRect(ax - 2 + Math.cos(k * 1.3) * (c - 0.6) * 90, ay - 13 - Math.abs(Math.sin(k * 2.1)) * (c - 0.6) * 70, 1.6, 1.6);
      }
    }
    if (spritesReady() && hasSprite(n.def.sprite)) {
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.beginPath();
      ctx.ellipse(n.x, gy, 13, 4, 0, 0, Math.PI * 2);
      ctx.fill();
      const bob = 1 + Math.sin(this.time * 2.5 + n.seed) * 0.02;
      drawSprite(ctx, n.def.sprite, 0, n.x, gy + 1, facing, { sy: bob });
    } else {
      drawHuman(ctx, n.x, gy, facing, n.look, npcPose(working ? 'hammer' : n.def.idle === 'hammer' ? 'still' : n.def.idle, this.time, n.seed));
    }
    text(ctx, n.def.name, n.x, gy - 58, { size: 10, align: 'center' });
    const mark = this.hooks.questMark(n.def.id);
    if (mark) {
      const bob = Math.sin(this.time * 4) * 2;
      ctx.fillStyle = mark === '?' ? '#8fe07a' : '#ffd36b';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(n.x, gy - 76 + bob, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      text(ctx, mark, n.x, gy - 75 + bob, { size: 12, align: 'center', color: '#1d1a24', outline: false });
    }
  }

  /** Jogador em pixel art: escolhe a animação pelo estado. */
  private drawPlayerSprite(ctx: CanvasRenderingContext2D): void {
    const p = this.player;
    const L = dollLook(this.progress);
    // animação do rig (as mesmas 10 animações das spritesheets em camadas)
    const frameOf = (t: number, anim: RigAnim) => Math.min(rigFrames(anim) - 1, Math.floor(Math.max(0, t) * rigFrames(anim)));
    let anim: RigAnim = 'idle', i = this.time * rigFps('idle'), charge = 0;
    if (p.dead) { anim = 'death'; i = Math.min(7, p.deadAnim * rigFps('death')); }
    else if (p.castAnim && p.hitStun <= 0) { anim = 'atk3'; const t = p.castT / p.castDur; i = frameOf(t, anim); charge = Math.sin(Math.min(1, t) * Math.PI); }
    else if (p.anim) {
      anim = p.anim === 'combo0' ? 'atk1' : p.anim === 'combo1' ? 'atk2' : 'atk3';
      const t = p.animT / p.animDur;
      i = frameOf(t, anim);
      if (anim === 'atk3' && p.anim !== 'combo2') charge = Math.sin(Math.min(1, t) * Math.PI) * 0.6;
    } else if (p.hitStun > 0) { anim = 'hurt'; i = frameOf(1 - p.hitStun / HURT_STUN, anim); }
    else if (p.climbing) { anim = 'walk'; i = p.walk; }
    else if (!p.onGround) {
      if (p.vy < 0) { anim = 'jump'; i = p.vy < -260 ? 1 : p.vy < -120 ? 2 : 3; }
      else { anim = 'fall'; i = this.time * rigFps('fall'); }
    } else if (p.moving) { anim = p.dash ? 'run' : 'walk'; i = p.walk; }
    else if (p.landT > 0) { anim = 'land'; i = (1 - p.landT / 0.2) * 4; }
    const pose: DollPose = { ...rigPose(L, anim, i), charge, stowed: p.climbing && anim === 'walk' };
    // sombra na superfície embaixo (mesmo pulando)
    const below = this.terrain.surfacesAt(p.x).find((y) => y >= p.y - 1) ?? p.y;
    const lift = below - p.y;
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.ellipse(p.x, below, 13 * Math.max(0.35, 1 - lift / 160), 4 * Math.max(0.35, 1 - lift / 160), 0, 0, Math.PI * 2);
    ctx.fill();
    if (p.shieldT > 0) {
      const a = Math.min(1, p.shieldT) * (0.55 + Math.sin(this.time * 6) * 0.1);
      glow(ctx, p.x, p.y - 24, 46, '#ffe08a', a * 0.6);
      ctx.strokeStyle = `rgba(255,232,140,${a})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y - 24, 26, 32, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    // na escada: vira de um lado para o outro ao subir (mão por mão)
    const face = p.climbing ? (Math.floor(p.walk * 0.6) % 2 ? 1 : -1) : p.facing;
    if (p.empowerT > 0) {
      // sombras repetindo o movimento atrás do personagem
      for (let k = 1; k <= 2; k++) drawDoll(ctx, L, p.x - p.facing * k * 14, p.y + 1, face, 1, { ...pose, alpha: 0.3 / k, flash: true }, this.time);
      glow(ctx, p.x, p.y - 22, 40, '#a06bff', 0.3);
    }
    // rastro da arma no golpe
    if (p.anim && !p.dead) {
      const t = p.animT / p.animDur;
      if (t > 0.15 && t < 0.75) {
        ctx.strokeStyle = L.weaponColor;
        ctx.globalAlpha = 0.45 * Math.sin(((t - 0.15) / 0.6) * Math.PI);
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(p.x + p.facing * 6, p.y - 24, 24, p.facing > 0 ? -1.6 : Math.PI + 1.6, p.facing > 0 ? 0.9 : Math.PI - 0.9, p.facing < 0);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
    drawDoll(ctx, L, p.x, p.y + 1, face, 1, { ...pose, flash: p.flash > 0 }, this.time);
  }

  /** Inimigo em pixel art: um quadro só, animado com quique, preparo, bote e queda. */
  /** Chefe com animação completa: parado, andar/avançar, ataque 1/2/3, dano e morte. */
  private drawBossSprite(ctx: CanvasRenderingContext2D, e: Enemy, windup: number): void {
    const pre = `boss_${e.def.bossAnim}_`;
    const t = this.time + e.seed;
    let anim = 'idle', frame = t * 2, sy = 1 + Math.sin(t * 2.5) * 0.015, ox = 0, alpha = 1;
    if (e.dead) {
      anim = 'death';
      const k = 1 - Math.max(0, e.deadTimer) / 1.1;
      frame = Math.min(frameCount(pre + anim) - 1e-3, k * frameCount(pre + anim) * 1.4);
      alpha = Math.min(1, (1 - k) * 2.5);
    } else if (e.hitStun > 0 || e.flash > 0.05) {
      anim = 'hit'; frame = 0;
    } else if (e.state === 'ability' || e.strike > 0.5 && e.state === 'recover' && e.ability >= 0 && e.timer > 0.5) {
      anim = 'atk3';
      frame = Math.min(frameCount(pre + anim) - 1e-3, windup * frameCount(pre + anim));
    } else if (e.state === 'charging') {
      anim = 'walk'; frame = t * 12; ox = e.facing * 3;
    } else if (e.state === 'windup' || e.strike > 0) {
      anim = e.atkAlt % 2 ? 'atk2' : 'atk1';
      const n = frameCount(pre + anim);
      frame = e.state === 'windup' ? Math.min(n - 1, windup * n * 0.6) : n - 1e-3;
      if (e.strike > 0) ox = e.facing * e.strike * 8;
    } else if (e.moving) {
      anim = 'walk'; frame = t * 4;
    }
    const name = pre + anim;
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(e.x, e.y, e.radius * 1.6, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    drawSprite(ctx, hasSprite(name) ? name : pre + 'idle', frame, e.x + ox, e.y + 2, e.facing, { sy, alpha, flash: e.flash > 0 && !e.dead });
  }

  private drawEnemySprite(ctx: CanvasRenderingContext2D, e: Enemy, windup: number): void {
    const d = e.def;
    const name = d.sprite!;
    const t = this.time + e.seed;
    let sx = 1, sy = 1, ox = 0, oy = 0, rot = 0;
    if (d.shape === 'blob') {
      if (e.moving) { const ph = (t * 2.6) % 1; oy = -Math.sin(ph * Math.PI) * 7; sy = ph < 0.12 || ph > 0.9 ? 0.85 : 1.08; sx = 2 - sy; }
      else { sy = 1 + Math.sin(t * 4) * 0.04; sx = 2 - sy; }
    } else if (d.shape === 'flyer') {
      oy = -e.radius * 1.8 + Math.sin(t * 5) * 4;
      rot = Math.sin(t * 9) * 0.06;
    } else if (e.moving) {
      oy = -Math.abs(Math.sin(t * 10)) * 2.5;
      rot = Math.sin(t * 10) * 0.04;
    } else {
      sy = 1 + Math.sin(t * 2.5) * 0.02;
    }
    if (windup > 0) { sx *= 1 + windup * 0.12; sy *= 1 - windup * 0.12; ox += Math.sin(t * 70) * windup * 1.5; }
    if (e.strike > 0) { ox += e.facing * e.strike * e.radius * 0.7; rot += e.facing * 0.12 * e.strike; }
    let alpha = 1;
    if (e.dead) {
      const k = 1 - Math.max(0, e.deadTimer) / 0.5;
      alpha = 1 - k;
      rot += -e.facing * k * 0.8;
      sy *= 1 - k * 0.3;
    }
    if (d.shape !== 'flyer') {
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.beginPath();
      ctx.ellipse(e.x, e.y, e.radius * 1.1 * (d.spriteScale ?? 1) ** 0.5, 4, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // pernas: quem anda no chão (feras, golens, cogumelos) mexe as patas — a parte de baixo do desenho é cortada em
    // duas metades (pata de trás e da frente) que sobem e avançam alternadas, enquanto o corpo balança
    const legged = !e.dead && (d.shape === 'beast' || d.shape === 'golem' || d.shape === 'mushroom') && (e.moving || e.state === 'charging');
    if (legged) {
      const h = spriteHeight(name, d.spriteScale ?? 1);
      const w = h * 1.6;
      const legH = h * (d.shape === 'beast' ? 0.34 : 0.28);
      const base = e.y + 1;
      const fast = e.state === 'charging' ? 16 : d.shape === 'beast' ? 11 : 7;
      const ph = t * fast;
      const lift = Math.min(7, h * 0.13), stride = Math.min(7, h * 0.12);
      const opts = { scale: d.spriteScale, sx, sy, rot, alpha, flash: e.flash > 0 };
      // corpo (de cima), balançando no ritmo dos passos
      ctx.save();
      ctx.beginPath(); ctx.rect(e.x - w, base - h * 1.6, w * 2, h * 1.6 - legH + 1.5); ctx.clip();
      drawSprite(ctx, name, 0, e.x + ox, base + oy - Math.abs(Math.sin(ph)) * 1.5, e.facing, opts);
      ctx.restore();
      // patas: metade de trás e metade da frente, em fases opostas
      for (const side of [-1, 1]) {
        const k = side < 0 ? ph : ph + Math.PI;
        const dx = Math.cos(k) * stride * e.facing, dy = -Math.max(0, Math.sin(k)) * lift;
        ctx.save();
        ctx.beginPath();
        const x0 = side * e.facing < 0 ? e.x - w : e.x;
        ctx.rect(x0, base - legH, w, legH + 4);
        ctx.clip();
        drawSprite(ctx, name, 0, e.x + ox + dx, base + oy + dy, e.facing, opts);
        ctx.restore();
      }
      return;
    }
    drawSprite(ctx, name, 0, e.x + ox, e.y + oy + 1, e.facing, { scale: d.spriteScale, sx, sy, rot, alpha, flash: e.flash > 0 });
  }

  /** Aviso no chão antes de um ataque especial: dá tempo de fugir. */
  private drawTelegraph(ctx: CanvasRenderingContext2D, e: Enemy): void {
    const a = e.def.abilities?.[e.ability];
    if (!a) return;
    const k = e.state === 'ability' ? Math.min(1, 1 - Math.max(0, e.timer) / a.windup) : 1;
    const gy = e.y;
    ctx.save();
    switch (a.kind) {
      case 'slam': {
        ctx.fillStyle = `rgba(255,60,40,${0.12 + 0.18 * k})`;
        ctx.strokeStyle = 'rgba(255,80,60,0.9)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(e.x, gy, a.radius, a.radius * 0.22, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,60,40,0.3)';
        ctx.beginPath();
        ctx.ellipse(e.x, gy, a.radius * k, a.radius * 0.22 * k, 0, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'charge': {
        if (e.state !== 'ability' || !e.target) break;
        const dir = Math.sign(e.target.x - e.x) || e.facing;
        const ex = e.target.x + dir * 140, ey = gy;
        ctx.fillStyle = `rgba(255,60,40,${0.1 + 0.2 * k})`;
        ctx.strokeStyle = 'rgba(255,80,60,0.8)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(e.x, gy - 26); ctx.lineTo(ex, ey - 26); ctx.lineTo(ex, ey + 2); ctx.lineTo(e.x, gy + 2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        // setas
        ctx.fillStyle = 'rgba(255,90,70,0.8)';
        for (let i = 1; i <= 3; i++) {
          const t = ((i / 4 + this.time * 1.5) % 1);
          const ax = e.x + (ex - e.x) * t, ay = gy - 12;
          ctx.beginPath();
          ctx.moveTo(ax + dir * 8, ay); ctx.lineTo(ax - dir * 4, ay - 6); ctx.lineTo(ax - dir * 4, ay + 6);
          ctx.fill();
        }
        break;
      }
      case 'shoot': {
        const lift = e.def.shape === 'flyer' ? e.radius * 2.6 : e.radius * 1.2;
        glow(ctx, e.x + e.facing * e.radius * 0.7, gy - lift, 14 + 20 * k, a.color, 0.6);
        break;
      }
      case 'summon': {
        ctx.strokeStyle = `rgba(196,155,255,${0.4 + 0.5 * k})`;
        ctx.lineWidth = 2;
        for (const side of [-1, 1]) {
          ctx.beginPath();
          ctx.ellipse(e.x + side * 60, gy, 16 * k + 4, (16 * k + 4) * 0.4, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        break;
      }
    }
    ctx.restore();
  }

  private drawEnemy(ctx: CanvasRenderingContext2D, e: Enemy): void {
    const gy = e.y;
    if (!e.dead && e.def.aura) {
      const pulse = 0.8 + Math.sin(this.time * 3 + e.seed) * 0.2;
      const lift = e.def.shape === 'flyer' ? e.radius * 2.6 : e.radius;
      glow(ctx, e.x, gy - lift, e.radius * 2.4 * pulse, e.enraged ? '#ff3030' : e.def.aura, e.enraged ? 0.45 : 0.3);
    }
    const abilityK = e.state === 'ability' && e.ability >= 0 ? 1 - Math.max(0, e.timer) / e.def.abilities![e.ability].windup : 0;
    const windupK = e.state === 'windup' ? 1 - Math.max(0, e.timer) / e.def.windup : Math.min(1, abilityK);
    if (spritesReady() && e.def.bossAnim && hasSprite(`boss_${e.def.bossAnim}_idle`)) this.drawBossSprite(ctx, e, windupK);
    else if (spritesReady() && hasSprite(e.def.sprite)) this.drawEnemySprite(ctx, e, windupK);
    else drawMonster(ctx, e.def.shape, e.x, gy, e.radius, e.def.color, e.facing, {
      t: this.time + e.seed,
      windup: windupK,
      moving: e.moving,
      strike: e.strike,
      hurt: e.hitStun > 0,
      dying: e.dead ? 1 - Math.max(0, e.deadTimer) / 0.5 : 0,
      flash: e.flash > 0,
    });
    if (e.dead) return;
    const top = gy - enemyBox(e).top + 6;
    if (e.state === 'windup') text(ctx, '!', e.x, gy - top - 6, { size: 16, align: 'center', color: '#ff5050' });
    if (e.state === 'ability') text(ctx, '!!', e.x, gy - top - 8, { size: 20, align: 'center', color: '#ff3030' });
    // vida e nível só do monstro ferido ou perto do jogador (grupos não ficam com etiquetas empilhadas)
    if (!e.def.boss && (e.hp < e.maxHp || Math.abs(e.x - this.player.x) < 90)) {
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(e.x - 17, gy + 5, 34, 6);
      bar(ctx, e.x - 16, gy + 6, 32, 4, e.hp / e.maxHp, e.hp / e.maxHp < 0.35 ? '#ff9a3a' : '#ff5f5f', 'rgba(60,10,10,0.8)');
      text(ctx, `${e.level}`, e.x - 22, gy + 9, { size: 7, align: 'right', color: levelColor(e.level, this.progress.level) });
    }
  }

  private drawPlayer(ctx: CanvasRenderingContext2D): void {
    const p = this.player;
    const blink = !p.dead && p.invuln > 0 && p.anim !== 'thunder' && Math.floor(this.time * 20) % 2 === 0;
    if (blink) return;
    if (spritesReady()) return this.drawPlayerSprite(ctx);
    const pose = playerPose({
      action: p.anim, actionT: p.animT, actionDur: p.animDur, moving: p.moving, walk: p.walk, air: !p.onGround && !p.dead, vy: p.vy,
      hurt: p.hitStun > 0, dead: p.dead, deadAnim: p.deadAnim,
    }, this.time);
    // sombra na superfície embaixo do jogador (mesmo pulando)
    const below = this.terrain.surfacesAt(p.x).find((y) => y >= p.y - 1) ?? p.y;
    pose.bodyY += p.y - below;
    drawHuman(ctx, p.x, below, p.facing, this.playerLook, pose, p.flash > 0);
  }
}

/** Semente estável a partir do id da fase (fases sem semente própria, como a vila). */
function hashId(id: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619) >>> 0;
  return h % 1000003;
}
