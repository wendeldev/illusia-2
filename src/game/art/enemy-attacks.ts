// Desenho dos golpes de inimigos que ficam no cenário e dos avisos dos ataques novos (a lógica está em enemy-ai.ts).
import { drawSprite, hasSprite, spritesReady } from '../../engine/sprites';
import { enemyBox, type Enemy } from '../world';
import type { EnemyAI } from '../enemy-ai';
import { glow } from './scene3d';

const DANGER = '255,70,50';

export function drawEnemyHazards(ctx: CanvasRenderingContext2D, ai: EnemyAI, time: number): void {
  for (const z of ai.zones) {
    const arm = Math.min(1, z.t / 0.6), a = Math.min(arm, (z.dur - z.t) * 1.5);
    ctx.strokeStyle = `rgba(${DANGER},${0.7 * a})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(z.x, z.y, z.r, z.r * 0.2, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = z.color;
    for (let i = 0; i < 7; i++) {
      const ph = time * 0.9 + i * 0.9;
      ctx.globalAlpha = 0.45 * a;
      ctx.beginPath();
      ctx.arc(z.x + Math.cos(i * 2.4) * z.r * 0.75 * arm, z.y - 10 - (Math.sin(ph) * 0.5 + 0.5) * 14, 10 + Math.sin(ph * 1.7) * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  for (const k of ai.marks) {
    const g = Math.min(1, k.t / k.delay);
    ctx.fillStyle = `rgba(${DANGER},${0.15 + 0.3 * g})`;
    ctx.strokeStyle = `rgba(${DANGER},0.9)`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(k.x, k.y, k.r, k.r * 0.25, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(k.x, k.y, k.r * g, k.r * 0.25 * g, 0, 0, Math.PI * 2);
    ctx.fill();
    if (k.delay - k.t > 0.45) continue;
    const y = ai.fallY(k) - 14;
    glow(ctx, k.x, y, 26, k.color, 0.5);
    if (spritesReady() && hasSprite(k.fx)) { drawSprite(ctx, k.fx, 0, k.x, y, 1, { scale: 0.6, rot: Math.PI / 2 }); continue; }
    ctx.fillStyle = k.color;
    ctx.beginPath();
    ctx.moveTo(k.x, y + 14); ctx.lineTo(k.x - 6, y - 6); ctx.lineTo(k.x, y - 22); ctx.lineTo(k.x + 6, y - 6);
    ctx.closePath();
    ctx.fill();
  }
  for (const g of ai.waves) {
    const h = 32 * Math.min(1, g.t * 8) * Math.min(1, g.left / 40);
    glow(ctx, g.x - g.dir * 10, g.y - 12, 38, g.color, 0.6);
    for (let i = 0; i < 4; i++) {
      const x = g.x - g.dir * i * 11, hh = h * (1 - i * 0.22) * (0.85 + Math.sin(time * 30 + i * 2) * 0.15);
      ctx.fillStyle = i % 2 ? '#ffffff' : g.color;
      ctx.globalAlpha = 0.9 - i * 0.2;
      ctx.beginPath();
      ctx.moveTo(x - 8, g.y + 1); ctx.lineTo(x + g.dir * 7, g.y - hh); ctx.lineTo(x + 8, g.y + 1);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}

/** Escudo da defesa, na frente do inimigo. */
export function drawGuard(ctx: CanvasRenderingContext2D, e: Enemy, time: number): void {
  if (e.state !== 'guard' || e.dead) return;
  const { top, bottom } = enemyBox(e);
  const x = e.x + e.facing * e.radius * 0.9, y = (top + bottom) / 2, h = (bottom - top) * 0.55;
  ctx.save();
  glow(ctx, x, y, h * 1.3, '#9fd3ff', 0.5);
  ctx.strokeStyle = `rgba(190,225,255,${0.75 + Math.sin(time * 20) * 0.15})`;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.ellipse(x, y, 8, h, 0, e.facing > 0 ? -Math.PI / 2 : Math.PI / 2, e.facing > 0 ? Math.PI / 2 : Math.PI * 1.5);
  ctx.stroke();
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
      ctx.strokeStyle = `rgba(${DANGER},0.85)`;
      ctx.fillStyle = `rgba(${DANGER},${0.1 + 0.2 * k})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(e.target.x, e.target.y, a.radius, a.radius * 0.22, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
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
      return true;
    default: return false;
  }
}
