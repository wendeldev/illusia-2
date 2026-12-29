// Animação dos inimigos e chefes. Os desenhos têm um quadro só (inimigos) ou poucos (chefes); a fluidez vem daqui:
// o corpo dobra, estica, pisa e bate asas em cima do desenho, com molas que dão peso, preparo e continuação aos golpes.
// Só desenha: não muda posição, dano nem área de acerto.
import { drawSprite, drawWarped, frameCount, hasSprite, spriteHeight, type Warp } from '../../engine/sprites';
import type { Enemy } from '../world';

/** Memória da animação de cada inimigo entre um quadro e outro. */
interface Rig {
  t: number; x: number; y: number;
  /** velocidade suavizada (px/s) e distância andada (passos no ritmo do chão, sem deslizar) */
  vx: number; vy: number; dist: number;
  /** molas: inclinação (fração da altura, + = para a frente) e altura do corpo (1 = normal) */
  lean: number; leanV: number; tall: number; tallV: number;
  ground: boolean; hurt: boolean;
  /** 1→0 ao surgir ou reaparecer */
  appear: number;
  /** quadro anterior do chefe, para passar de um ao outro sem salto */
  name: string; frame: number; prev: string; prevFrame: number; fade: number;
  trail: { x: number; y: number; t: number }[];
}
const rigs = new WeakMap<Enemy, Rig>();

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** começa devagar, passa um pouco do ponto e volta */
const ease = (k: number) => 1 - Math.pow(1 - clamp(k, 0, 1), 3);

function rigOf(e: Enemy, time: number): Rig {
  let r = rigs.get(e);
  if (!r) {
    r = { t: time, x: e.x, y: e.y, vx: 0, vy: 0, dist: e.seed * 20, lean: 0, leanV: 0, tall: 1, tallV: 0, ground: e.onGround, hurt: false,
      appear: 1, name: '', frame: 0, prev: '', prevFrame: 0, fade: 0, trail: [] };
    rigs.set(e, r);
  }
  return r;
}

interface Pose { lean: number; tall: number; ox: number; oy: number; rot: number; shake: number; ghosts: boolean; alpha: number; thin: number }

/** Para onde as molas puxam em cada situação. */
function target(e: Enemy, r: Rig, time: number, windup: number): Pose {
  const o: Pose = { lean: 0, tall: 1, ox: 0, oy: 0, rot: 0, shake: 0, ghosts: false, alpha: 1, thin: 1 };
  const t = time + e.seed, big = e.def.boss ? 0.6 : 1;
  const state = e.state as string;
  const fwd = clamp((r.vx * e.facing) / Math.max(40, e.speed), -1.5, 2.5);
  o.lean = 0.07 * fwd + Math.sin(t * 2.2) * 0.012;
  o.tall = 1 + Math.sin(t * 2.6) * 0.018;
  if (state === 'windup') {
    // recua e abaixa; no fim já começa a ir
    const k = ease(windup), go = clamp((windup - 0.8) / 0.2, 0, 1);
    o.lean = (-0.2 * k + 0.3 * go) * big; o.tall = 1 - 0.1 * k; o.ox = -e.radius * 0.28 * k * (1 - go); o.shake = k * 0.6;
  } else if (state === 'ability') {
    const kind = e.def.abilities?.[e.ability]?.kind as string | undefined, k = ease(windup);
    if (kind === 'summon' || kind === 'rain' || kind === 'zone') { o.tall = 1 + 0.12 * k; o.lean = Math.sin(t * 9) * 0.03 * k; o.oy = -4 * k; } // ergue-se
    else if (kind === 'shoot' || kind === 'volley' || kind === 'burst') { o.lean = -0.2 * k * big; o.tall = 1 + 0.05 * k; o.shake = k; } // puxa o ar
    else if (kind === 'blink') { o.thin = 1 - 0.75 * k; o.tall = 1 + 0.25 * k; o.alpha = 1 - 0.8 * k; }
    else if (kind === 'charge') { o.lean = 0.14 * k * big; o.tall = 1 - 0.16 * k; o.ox = -e.radius * 0.4 * k; o.shake = k; }
    else { o.tall = 1 - 0.2 * k; o.lean = -0.08 * k; o.shake = k * 0.8; } // pancada, salto, onda: agacha e junta força
  } else if (state === 'charging') { o.lean = 0.24 * big; o.tall = 0.95; o.ghosts = true; }
  else if (state === 'dodge') { o.lean = -0.24; o.tall = 0.96; o.ghosts = true; }
  else if (state === 'guard') { o.lean = -0.1; o.tall = 0.9; }
  else if (state === 'leaping') o.ghosts = true;
  if (e.hitStun > 0) { o.lean = -0.18 * big; o.tall = 0.95; o.shake = 0; }
  if (!e.onGround && e.def.shape !== 'flyer' && !e.dead) {
    // no ar: estica subindo e descendo, encolhe no alto
    o.tall = 0.94 + Math.min(0.22, Math.abs(e.vy) / 1900); o.lean += 0.08 * Math.sign(fwd) * Math.min(1, Math.abs(fwd));
  }
  if (e.strike > 0 && e.hitStun <= 0) {
    // golpe: vai rápido e volta devagar
    const s = e.strike * e.strike;
    o.lean += 0.4 * s * big; o.ox += e.radius * 0.95 * s * big; o.tall *= 1 - 0.06 * s;
  }
  return o;
}

function step(e: Enemy, r: Rig, time: number, o: Pose): void {
  let dt = time - r.t;
  if (dt <= 0) return;
  dt = Math.min(dt, 0.05);
  r.t = time;
  const dx = e.x - r.x, dy = e.y - r.y;
  if (Math.abs(dx) > 70 || Math.abs(dy) > 90) { r.appear = 1; r.trail.length = 0; } // sumiu e reapareceu
  else {
    const k = 1 - Math.exp(-dt * 14);
    r.vx += (dx / dt - r.vx) * k; r.vy += (dy / dt - r.vy) * k;
    r.dist += Math.abs(dx);
  }
  r.x = e.x; r.y = e.y;
  r.appear = Math.max(0, r.appear - dt * 4);
  r.fade = Math.max(0, r.fade - dt / 0.06);
  // impulsos: pouso e pancada recebida
  if (e.onGround && !r.ground) r.tallV -= 3.6;
  r.ground = e.onGround;
  const hurt = e.hitStun > 0 || e.flash > 0.05;
  if (hurt && !r.hurt) { r.leanV += (Math.sign(e.vx * e.facing) || -1) * (e.def.boss ? 1.2 : 2.6); r.tallV -= e.def.boss ? 0.8 : 1.8; }
  r.hurt = hurt;
  const n = dt > 0.02 ? 3 : 2, h = dt / n;
  for (let i = 0; i < n; i++) {
    r.leanV += ((o.lean - r.lean) * 260 - r.leanV * 19) * h; r.lean += r.leanV * h;
    r.tallV += ((o.tall - r.tall) * 300 - r.tallV * 18) * h; r.tall += r.tallV * h;
  }
  r.lean = clamp(r.lean, -0.45, 0.5); r.tall = clamp(r.tall, 0.62, 1.4);
  const last = r.trail[r.trail.length - 1];
  if (!last || time - last.t > 0.035) { r.trail.push({ x: e.x, y: e.y, t: time }); if (r.trail.length > 4) r.trail.shift(); }
}

/** Quadro da prancha do chefe para o que ele está fazendo. */
function bossFrame(e: Enemy, r: Rig, time: number, windup: number): [string, number] {
  const pre = `boss_${e.def.bossAnim}_`, state = e.state as string, combo = (e as { comboStep?: number }).comboStep;
  const n = (a: string) => Math.max(1, frameCount(pre + a));
  const last = (a: string, k: number): [string, number] => [a, Math.min(n(a) - 1, Math.floor(clamp(k, 0, 1) * n(a)))];
  if (e.dead) return last('death', (1 - Math.max(0, e.deadTimer) / 1.1) * 1.4);
  if (e.hitStun > 0 || (e.flash > 0.05 && state === 'chase')) return ['hit', 0];
  if (state === 'ability') return last('atk3', windup);
  if (state === 'recover' && e.strike > 0.35 && e.ability >= 0 && !e.atkAlt) return last('atk3', 1);
  if (state === 'charging' || state === 'leaping') return ['walk', Math.floor(r.dist / 26) % n('walk')];
  if (state === 'windup' || e.strike > 0.1) {
    const step2 = combo ?? e.atkAlt - (state === 'windup' ? 0 : 1);
    const a = combo === 2 ? 'atk3' : Math.abs(step2) % 2 ? 'atk2' : 'atk1';
    return state === 'windup' ? last(a, windup * 0.7) : last(a, 1);
  }
  if (e.moving) return ['walk', Math.floor(r.dist / Math.max(16, e.radius * 0.8)) % n('walk')];
  return ['idle', Math.floor((time + e.seed) * 2) % n('idle')];
}

function shadow(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, a: number): void {
  ctx.fillStyle = `rgba(0,0,0,${a})`;
  ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
}

/** Desenha o inimigo ou chefe com o desenho dele. `ground` = chão embaixo dele (para a sombra no salto). */
export function drawEnemyArt(ctx: CanvasRenderingContext2D, e: Enemy, time: number, windup: number, ground: number): void {
  const d = e.def, r = rigOf(e, time), o = target(e, r, time, windup), t = time + e.seed;
  step(e, r, time, o);
  const boss = !!d.bossAnim && hasSprite(`boss_${d.bossAnim}_idle`);
  let name = d.sprite!, frame = 0;
  if (boss) {
    const [a, f] = bossFrame(e, r, time, windup);
    name = `boss_${d.bossAnim}_${a}`;
    if (!hasSprite(name)) name = `boss_${d.bossAnim}_idle`;
    frame = f;
    if (r.name && (r.name !== name || r.frame !== frame)) { r.prev = r.name; r.prevFrame = r.frame; r.fade = 1; }
    r.name = name; r.frame = frame;
  }
  const scale = boss ? 1 : d.spriteScale ?? 1, H = spriteHeight(name, scale);
  let sy = r.tall, sx = Math.pow(r.tall, -0.75), ox = o.ox * e.facing, oy = o.oy, rot = 0, alpha = o.alpha;
  const w: Warp = { bend: r.lean * H };
  if (o.shake) ox += Math.sin(t * 75) * o.shake * 1.4;

  if (e.dead) {
    const k = clamp(1 - Math.max(0, e.deadTimer) / (boss ? 1.1 : 0.5), 0, 1);
    w.bend = 0;
    if (boss) alpha = Math.min(1, (1 - k) * 2.5);
    else if (d.shape === 'blob') { sy = 1 - 0.8 * ease(k * 1.4); sx = 1 + 0.7 * ease(k * 1.4); alpha = Math.min(1, (1 - k) * 2.2); } // desmancha
    else {
      // cai de costas, quica e some
      const fall = k < 0.55 ? ease(k / 0.55) : 1 - Math.sin(((k - 0.55) / 0.45) * Math.PI) * 0.06;
      rot = -e.facing * fall * 1.25; sy = 1 - fall * 0.12; sx = 1; oy = -Math.sin(Math.min(1, k / 0.5) * Math.PI) * 7 - fall * e.radius * 0.6 - (d.shape === 'flyer' ? e.radius * 1.8 * (1 - k) : 0);
      alpha = Math.min(1, (1 - k) * 2.2);
    }
  } else if (d.shape === 'flyer') {
    const lift = boss ? 0 : e.radius * 1.8;
    const busy = e.state !== 'chase', beat = t * (busy ? 17 : 11);
    w.flap = Math.sin(beat) * H * (boss ? 0.05 : 0.13);
    oy += -lift + Math.sin(t * 3) * 3 - Math.cos(beat) * 1.6;
    rot = clamp(r.vx / 420, -0.3, 0.3) + e.facing * r.lean * 0.5;
    w.bend = 0;
    if (e.strike > 0) oy += e.strike * e.strike * 10;
  } else if (!boss && e.onGround) {
    const go = clamp(Math.abs(r.vx) / 45, 0, 1);
    if (d.shape === 'blob') {
      // pulinhos: achata no chão, estica no ar
      const c = Math.abs(Math.sin(r.dist / Math.max(9, e.radius * 0.95)));
      oy -= c * 9 * go; sy *= 1 + go * (c * 0.26 - 0.14); sx = Math.pow(sy, -0.9);
      w.bend! += Math.sin(t * 5) * H * 0.03 * (1 - go);
    } else {
      const run = e.state === 'charging' || (e.state as string) === 'dodge' ? 1.5 : 1;
      const heavy = d.shape === 'golem', ph = r.dist / Math.max(7, H * (heavy ? 0.17 : 0.15) * run);
      const legs = d.shape === 'beast' || heavy || d.shape === 'mushroom';
      oy -= Math.abs(Math.sin(ph)) * (heavy ? 1.6 : 2.6) * go;
      w.bend! += Math.sin(ph) * H * (heavy ? 0.045 : 0.02) * go;
      if (legs && go > 0.05) {
        const stride = H * 0.15 * go * run, up = H * 0.12 * go, hip = d.shape === 'beast' ? 0.42 : 0.34;
        w.legs = { hip, back: [Math.cos(ph) * stride, Math.max(0, Math.sin(ph)) * up], front: [-Math.cos(ph) * stride, Math.max(0, -Math.sin(ph)) * up] };
      }
    }
  } else if (boss && e.moving) {
    const ph = r.dist / Math.max(12, e.radius * 0.7);
    oy -= Math.abs(Math.sin(ph)) * 2.4; w.bend! += Math.sin(ph) * H * 0.02;
  }
  if (r.appear > 0 && !e.dead) { const k = r.appear * r.appear; sx *= 1 - 0.7 * k; sy *= 1 + 0.3 * k; alpha *= 1 - 0.85 * k; }
  sx *= o.thin;

  if (d.shape !== 'flyer') {
    const up = clamp((ground - e.y) / 150, 0, 0.7);
    shadow(ctx, e.x, ground, e.radius * (boss ? 1.6 : 1.1 * Math.sqrt(scale)) * (1 - up), (boss ? 6 : 4) * (1 - up), (boss ? 0.3 : 0.22) * (1 - up) * alpha);
  }
  const y = e.y + (boss ? 2 : 1) + oy;
  // vultos no avanço, no salto e no desvio
  if (o.ghosts && !e.dead) r.trail.forEach((g, i) => {
    if (Math.abs(g.x - e.x) + Math.abs(g.y - e.y) < 6) return;
    drawSprite(ctx, name, frame, g.x + ox, g.y + (y - e.y), e.facing, { scale, sx, sy, rot, alpha: 0.08 + 0.05 * i });
  });
  const opts = { scale, sx, sy, rot, alpha, flash: e.flash > 0 && !e.dead };
  drawWarped(ctx, name, frame, e.x + ox, y, e.facing, opts, w);
  if (boss && r.fade > 0 && !e.dead && hasSprite(r.prev)) drawWarped(ctx, r.prev, r.prevFrame, e.x + ox, y, e.facing, { ...opts, alpha: alpha * r.fade * 0.6, flash: false }, w);
  if ((e.state as string) === 'guard' && !e.dead) {
    // defesa: arco de luz na frente do corpo
    ctx.save();
    ctx.lineCap = 'round';
    const cy = d.shape === 'flyer' ? e.y - e.radius * 2.6 : e.y - H * 0.48;
    ctx.globalCompositeOperation = 'source-over';
    // contorno escuro por baixo: aparece também em fundo claro (Dunas, Picos)
    for (const [lw, c, a] of [[8, '20,50,110', 0.4], [5, '70,150,255', 0.85], [2, '240,250,255', 1]] as const) {
      ctx.strokeStyle = `rgba(${c},${a * (0.88 + Math.sin(t * 12) * 0.12)})`; ctx.lineWidth = lw;
      ctx.beginPath(); ctx.ellipse(e.x, cy, Math.max(e.radius * 1.25, H * 0.45), H * 0.52, 0, e.facing > 0 ? -1 : Math.PI - 1, e.facing > 0 ? 1 : Math.PI + 1); ctx.stroke();
    }
    ctx.restore();
  }
}
