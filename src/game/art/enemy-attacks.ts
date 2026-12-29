// Desenho dos golpes de inimigos que ficam no cenário e dos avisos dos ataques novos (a lógica está em enemy-ai.ts).
import { hasSprite } from '../../engine/sprites';
import type { AbilityDef } from '../../types';
import { enemyBox, type Enemy } from '../world';
import type { EnemyAI } from '../enemy-ai';
import { disc, drawShot, drawWarning, mix, shotStyle } from './enemy-fx';
import { glow } from './scene3d';

const DANGER = '255,70,50';

type Ctx = CanvasRenderingContext2D;

export function drawEnemyHazards(ctx: Ctx, ai: EnemyAI, time: number): void {
  for (const z of ai.zones) drawZone(ctx, z, time);
  for (const k of ai.marks) {
    drawMark(ctx, k.x, k.y, k.r, Math.min(1, k.t / k.delay), k.color, time);
    if (k.delay - k.t > 0.45) continue;
    drawShot(ctx, { x: k.x, y: ai.fallY(k) - 14, vx: 0, vy: 400, dist: 99, r: 9, color: k.color, fx: hasSprite(k.fx) ? k.fx : undefined }, time);
  }
  for (const g of ai.waves) drawWave(ctx, g, time);
}

/** Nuvem no chão: camadas de fumaça girando, bolhas subindo e a borda da área bem marcada. */
function drawZone(ctx: Ctx, z: { x: number; y: number; r: number; t: number; dur: number; color: string }, time: number): void {
  const arm = Math.min(1, z.t / 0.6), a = Math.max(0, Math.min(arm, (z.dur - z.t) * 1.5));
  ctx.save();
  ctx.translate(z.x, z.y);
  ctx.save();
  ctx.scale(1, 0.2);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, z.r);
  g.addColorStop(0, mix(z.color, 0, 0.35, 0.65 * a)); g.addColorStop(1, mix(z.color, 0, 0.2, 0.25 * a));
  disc(ctx, 0, 0, z.r * arm, g);
  ctx.strokeStyle = `rgba(${DANGER},${0.85 * a})`; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(0, 0, z.r, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
  for (const [n, dark, size] of [[6, 0.35, 15], [7, 0, 11]] as const) {
    for (let i = 0; i < n; i++) {
      const q = i * 2.4 + dark * 4, ph = time * (0.8 + dark) + q, r = size + Math.sin(ph * 1.7) * 3;
      const x = Math.cos(q + time * 0.25) * z.r * 0.72 * arm, y = -r * 0.7 - (Math.sin(ph) * 0.5 + 0.5) * 9;
      const f = ctx.createRadialGradient(x - r * 0.3, y - r * 0.4, r * 0.1, x, y, r);
      f.addColorStop(0, mix(z.color, dark ? 0 : 255, 0.35, 0.6 * a)); f.addColorStop(0.65, mix(z.color, 0, dark, 0.4 * a)); f.addColorStop(1, mix(z.color, 0, dark, 0));
      disc(ctx, x, y, r, f);
    }
  }
  ctx.lineWidth = 0.9;
  for (let i = 0; i < 8; i++) {
    const q = (time * 0.55 + i * 0.37) % 1, x = Math.sin(i * 5.1) * z.r * 0.8 * arm + Math.sin(time * 3 + i) * 2, r = 1.4 + (i % 3) * 0.8;
    ctx.strokeStyle = mix(z.color, 255, 0.6, a * (1 - q));
    ctx.beginPath(); ctx.arc(x, -q * 36, r, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
}

/** Alvo de algo que vai cair: enche até a queda; no fim, um feixe mostra de onde vem. */
function drawMark(ctx: Ctx, x: number, y: number, r: number, k: number, color: string, time: number): void {
  const blink = k > 0.7 ? 0.7 + Math.sin(time * 40) * 0.3 : 1;
  ctx.save();
  const b = ctx.createLinearGradient(0, y - 90, 0, y);
  b.addColorStop(0, mix(color, 255, 0.2, 0)); b.addColorStop(1, mix(color, 255, 0.2, 0.4 * k));
  ctx.fillStyle = b; ctx.fillRect(x - r * 0.45 * k, y - 90, r * 0.9 * k, 90);
  ctx.translate(x, y); ctx.scale(1, 0.25);
  disc(ctx, 0, 0, r, `rgba(${DANGER},0.2)`); disc(ctx, 0, 0, r * k, `rgba(${DANGER},${0.45 * blink})`);
  ctx.lineWidth = 4; ctx.strokeStyle = `rgba(${DANGER},${blink})`;
  ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
  // mira fechando
  ctx.strokeStyle = 'rgba(255,225,160,0.95)'; ctx.lineWidth = 5;
  for (let i = 0; i < 4; i++) { const q = (i * Math.PI) / 2 + time * 2, d = r * (1.35 - 0.35 * k); ctx.beginPath(); ctx.arc(0, 0, d, q, q + 0.6); ctx.stroke(); }
  ctx.restore();
}

/** Onda correndo pelo chão, com a forma do elemento: crista de água, lascas de gelo ou pedra, ou línguas de fogo e energia. */
function drawWave(ctx: Ctx, g: { x: number; y: number; dir: number; t: number; left: number; color: string }, time: number): void {
  const h = 34 * Math.min(1, g.t * 8) * Math.max(0, Math.min(1, g.left / 40)), st = shotStyle(g.color), edge = mix(g.color, 0, 0.6);
  if (h < 1) return;
  glow(ctx, g.x - g.dir * 10, g.y - 12, 40, g.color, 0.5);
  ctx.save();
  ctx.translate(g.x, g.y + 1);
  ctx.scale(g.dir, 1);
  ctx.lineJoin = 'round';
  // rastro no chão
  const tr = ctx.createLinearGradient(6, 0, -70, 0);
  tr.addColorStop(0, mix(g.color, 255, 0.4, 0.75)); tr.addColorStop(1, mix(g.color, 0, 0, 0));
  ctx.fillStyle = tr; ctx.beginPath(); ctx.ellipse(-30, 0, 40, 4, 0, 0, Math.PI * 2); ctx.fill();
  if (st === 'water') {
    const w = 1 + Math.sin(time * 14) * 0.05, crest = () => { ctx.beginPath(); ctx.moveTo(-46, 0); ctx.quadraticCurveTo(-20, -h * 0.3, -8, -h * w); ctx.quadraticCurveTo(8, -h * 1.12 * w, 13, -h * 0.55); ctx.quadraticCurveTo(3, -h * 0.72, 5, -h * 0.3); ctx.quadraticCurveTo(6, -h * 0.1, 14, 0); ctx.closePath(); };
    const f = ctx.createLinearGradient(0, -h, 0, 0); f.addColorStop(0, mix(g.color, 255, 0.55)); f.addColorStop(1, mix(g.color, 0, 0.25));
    crest(); ctx.fillStyle = f; ctx.fill(); ctx.strokeStyle = edge; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-10, -h * 0.94 * w); ctx.quadraticCurveTo(7, -h * 1.06 * w, 11, -h * 0.6); ctx.stroke();
  } else if (st === 'ice' || st === 'rock') {
    // lascas brotando do chão, uma atrás da outra
    for (let i = 5; i >= 0; i--) {
      const x = 6 - i * 10, hh = h * (1 - i * 0.14) * (0.8 + 0.2 * Math.sin(i * 3.1 + Math.floor(g.x / 12))), w = 6.5;
      ctx.beginPath(); ctx.moveTo(x - w, 0); ctx.lineTo(x - w * 0.5, -hh * 0.6); ctx.lineTo(x + w * 0.7, -hh); ctx.lineTo(x + w, 0); ctx.closePath();
      ctx.fillStyle = mix(g.color, 0, 0.12 + i * 0.06); ctx.fill(); ctx.strokeStyle = edge; ctx.lineWidth = 1.1; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x + w * 0.7, -hh); ctx.lineTo(x + w * 0.1, 0); ctx.lineTo(x - w * 0.5, -hh * 0.6); ctx.closePath(); ctx.fillStyle = mix(g.color, 255, st === 'ice' ? 0.6 : 0.3); ctx.fill();
    }
  } else {
    // línguas que chicoteiam para a frente; claras por dentro
    for (const [c, s] of [[edge, 1.12], [g.color, 1], [mix(g.color, 255, 0.55), 0.66], ['#ffffff', 0.32]] as const) {
      ctx.fillStyle = c;
      for (let i = 0; i < 4; i++) {
        const x = 2 - i * 13, hh = h * s * (1 - i * 0.2) * (0.88 + Math.sin(time * 26 + i * 2) * 0.12), w = 9 * s, sw = Math.sin(time * 17 + i) * 3;
        ctx.beginPath(); ctx.moveTo(x - w, 0); ctx.bezierCurveTo(x - w * 1.1, -hh * 0.5, x - 1, -hh * 0.6, x + 8 * s + sw, -hh); ctx.bezierCurveTo(x + 6 * s, -hh * 0.5, x + w * 1.2, -hh * 0.35, x + w, 0); ctx.closePath(); ctx.fill();
      }
    }
  }
  // poeira e faíscas para trás
  for (let i = 0; i < 6; i++) { const q = (time * 2.2 + i / 6) % 1; disc(ctx, -8 - q * 42, -Math.sin(q * Math.PI) * (10 + (i % 3) * 7), 2.4 * (1 - q), mix(g.color, 255, 0.5, 1 - q)); }
  ctx.restore();
}

/** Aviso dos ataques novos. Retorna false se o ataque usa o aviso antigo. */
export function drawAiTelegraph(ctx: CanvasRenderingContext2D, e: Enemy, k: number, time: number): boolean {
  const a = e.def.abilities![e.ability];
  const { top, bottom } = enemyBox(e);
  const cy = (top + bottom) / 2;
  switch (a.kind) {
    case 'charge': {
      if (e.def.shape !== 'flyer') return false;
      if (e.state !== 'ability' || !e.target) return true;
      // mergulho: linha na diagonal até o ponto mirado
      ctx.strokeStyle = `rgba(${DANGER},${0.3 + 0.5 * k})`;
      ctx.lineWidth = 2 + k * 3;
      ctx.setLineDash([8, 6]);
      ctx.lineDashOffset = -time * 60;
      ctx.beginPath();
      ctx.moveTo(e.x, cy); ctx.lineTo(e.target.x, e.target.y - 22);
      ctx.stroke();
      ctx.setLineDash([]);
      return true;
    }
    case 'leap':
      if (e.state !== 'ability' || !e.target) return true;
      drawMark(ctx, e.target.x, e.target.y, a.radius, k, '#ff8a4a', time);
      return true;
    case 'wave':
      ctx.fillStyle = `rgba(${DANGER},${0.15 + 0.3 * k})`;
      for (const dir of e.def.boss ? [-1, 1] : [e.facing]) {
        for (let i = 0; i < 4; i++) {
          const x = e.x + dir * (e.radius + 14 + i * 22), s = i / 4 < k ? 1 : 0.5;
          ctx.beginPath();
          ctx.moveTo(x + dir * 9 * s, e.y - 3); ctx.lineTo(x - dir * 5 * s, e.y - 11 * s); ctx.lineTo(x - dir * 5 * s, e.y + 3);
          ctx.fill();
        }
      }
      return true;
    case 'volley': case 'burst': case 'rain': case 'zone': case 'blink':
      glow(ctx, e.x, cy, 18 + e.radius * k, a.color, 0.35 + 0.35 * k);
      // tiros: a energia junta na frente do corpo, como no disparo comum
      if (a.kind === 'volley') drawWarning(ctx, e, { kind: 'shoot', color: a.color } as AbilityDef, k, time);
      else {
        // anel de energia fechando em volta de quem conjura
        ctx.save(); ctx.lineCap = 'round'; ctx.lineWidth = 2.4;
        for (let i = 0; i < 6; i++) {
          const q = (i * Math.PI) / 3 + time * (2 + k * 5), d = e.radius * (2 - 0.8 * k) + 6;
          ctx.strokeStyle = mix(a.color, 255, i % 2 ? 0.6 : 0.1, 0.35 + 0.6 * k);
          ctx.beginPath(); ctx.ellipse(e.x, cy, d, d * 0.8, 0, q, q + 0.55); ctx.stroke();
        }
        ctx.restore();
      }
      return true;
    default: return false;
  }
}
