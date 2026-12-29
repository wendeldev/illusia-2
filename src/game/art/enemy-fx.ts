// Poderes dos inimigos: disparos com forma própria pela cor (fogo, gelo, veneno, sombra, luz, água, pedra) e os
// avisos no chão antes dos ataques especiais. Só desenho; quem decide o ataque e a área é o mundo.
import { drawSprite, spritesReady } from '../../engine/sprites';
import type { AbilityDef } from '../../types';
import type { Enemy } from '../world';
import { glow } from './scene3d';

type Ctx = CanvasRenderingContext2D;
export type ShotStyle = 'fire' | 'ice' | 'poison' | 'shadow' | 'light' | 'water' | 'rock';

const styles = new Map<string, ShotStyle>();
/** A cor do disparo diz de que ele é feito. */
export function shotStyle(color: string): ShotStyle {
  let s = styles.get(color);
  if (s) return s;
  const [r, g, b] = rgb(color), hi = Math.max(r, g, b), lo = Math.min(r, g, b), c = hi - lo;
  const h = !c ? 0 : 60 * (hi === r ? ((g - b) / c + 6) % 6 : hi === g ? (b - r) / c + 2 : (r - g) / c + 4);
  if (c < hi * 0.22) s = hi > 215 ? 'light' : 'rock';
  else if (h < 40 || h >= 335) s = 'fire';
  else if (h < 62) s = 'light';
  else if (h < 160) s = 'poison';
  else if (h < 205) s = 'ice';
  else if (h < 248) s = 'water';
  else s = 'shadow';
  styles.set(color, s);
  return s;
}
function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1, 7), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}
/** Cor puxada para o branco (to = 255) ou para o preto (0). */
export const mix = (hex: string, to: number, k: number, a = 1): string => {
  const [r, g, b] = rgb(hex).map((v) => Math.round(v + (to - v) * k));
  return `rgba(${r},${g},${b},${a})`;
};
export const disc = (ctx: Ctx, x: number, y: number, r: number, fill: string | CanvasGradient) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); };

export interface ShotArt { x: number; y: number; vx: number; vy: number; dist: number; r: number; color: string; fx?: string }

/** Disparo de inimigo ou chefe, com cauda na direção do voo. */
export function drawShot(ctx: Ctx, sh: ShotArt, time: number): void {
  const { color: c, r } = sh, ang = Math.atan2(sh.vy, sh.vx), born = Math.min(1, sh.dist / 26), t = time * 1 + sh.r;
  const style = shotStyle(c), R = r * (0.55 + 0.45 * born);
  glow(ctx, sh.x, sh.y, R * 4.2, c, 0.5);
  ctx.save();
  ctx.translate(sh.x, sh.y);
  ctx.rotate(ang);
  // cauda: afina e some para trás
  const len = Math.min(sh.dist, style === 'rock' ? 18 : 34) * (0.9 + Math.sin(t * 30) * 0.1);
  if (len > 2) {
    const g = ctx.createLinearGradient(0, 0, -len, 0);
    g.addColorStop(0, mix(c, 255, 0.35, 0.8)); g.addColorStop(0.4, mix(c, 255, 0, 0.45)); g.addColorStop(1, mix(c, 255, 0, 0));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(0, -R * 0.95); ctx.quadraticCurveTo(-len * 0.4, -R * 0.7, -len, Math.sin(t * 24) * 2); ctx.quadraticCurveTo(-len * 0.4, R * 0.7, 0, R * 0.95); ctx.fill();
  }
  if (sh.fx && spritesReady()) {
    ctx.rotate(-ang);
    ctx.restore();
    const dir = Math.sign(sh.vx) || 1;
    drawSprite(ctx, sh.fx, 0, sh.x, sh.y, dir, { scale: 0.58 * (0.6 + 0.4 * born) * (1 + Math.sin(t * 18) * 0.05), rot: Math.atan2(sh.vy, Math.abs(sh.vx)) * dir });
    return;
  }
  ctx.lineJoin = 'round';
  const edge = mix(c, 0, 0.62), light = mix(c, 255, 0.7);
  const ball = (rr: number) => {
    const g = ctx.createRadialGradient(rr * 0.25, -rr * 0.3, rr * 0.1, 0, 0, rr);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.35, light); g.addColorStop(0.75, c); g.addColorStop(1, mix(c, 0, 0.3));
    disc(ctx, 0, 0, rr, g);
    ctx.strokeStyle = edge; ctx.lineWidth = 0.9; ctx.stroke();
  };
  switch (style) {
    case 'ice': {
      // lasca de gelo facetada
      const k = R * 1.15, path = (s: number) => { ctx.beginPath(); ctx.moveTo(k * 1.9 * s, 0); ctx.lineTo(k * 0.2, -k * 0.75 * s); ctx.lineTo(-k * 1.5 * s, -k * 0.2 * s); ctx.lineTo(-k * 1.1 * s, k * 0.35 * s); ctx.lineTo(k * 0.1, k * 0.7 * s); ctx.closePath(); };
      path(1); ctx.fillStyle = c; ctx.fill(); ctx.strokeStyle = edge; ctx.lineWidth = 1; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(k * 1.8, 0); ctx.lineTo(k * 0.2, -k * 0.65); ctx.lineTo(-k * 1.3, -k * 0.12); ctx.closePath(); ctx.fillStyle = mix(c, 255, 0.72); ctx.fill();
      break;
    }
    case 'poison': {
      // bolha que treme, com gotas atrás
      ctx.save(); ctx.scale(1 + Math.sin(t * 16) * 0.12, 1 - Math.sin(t * 16) * 0.12); ball(R * 1.1); ctx.restore();
      for (let i = 1; i <= 3; i++) disc(ctx, -R * (0.8 + i * 1.1), Math.sin(t * 11 + i * 2) * R * 0.6, R * (0.42 - i * 0.09), mix(c, 255, 0.25, 0.85));
      break;
    }
    case 'shadow': {
      // núcleo escuro com anel girando
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R * 1.2);
      g.addColorStop(0, '#120418'); g.addColorStop(0.55, mix(c, 0, 0.6)); g.addColorStop(1, c);
      disc(ctx, 0, 0, R * 1.05, g);
      ctx.strokeStyle = light; ctx.lineWidth = 1.3;
      for (const a of [0, Math.PI]) { ctx.beginPath(); ctx.ellipse(0, 0, R * 1.5, R * 0.8, t * 5, a + t * 9, a + t * 9 + 1.9); ctx.stroke(); }
      break;
    }
    case 'light': {
      // estrela de quatro pontas
      ctx.rotate(t * 7);
      const star = (a: number, b: number, fill: string) => { ctx.beginPath(); for (let i = 0; i < 8; i++) { const q = (i * Math.PI) / 4, rr = i % 2 ? b : a; ctx.lineTo(Math.cos(q) * rr, Math.sin(q) * rr); } ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); };
      star(R * 1.9, R * 0.62, edge); star(R * 1.65, R * 0.52, c); star(R, R * 0.38, '#ffffff');
      break;
    }
    case 'water': {
      ctx.beginPath(); ctx.moveTo(-R * 2, 0); ctx.quadraticCurveTo(-R * 0.4, -R * 1.2, R * 0.6, -R * 0.75); ctx.arc(R * 0.5, 0, R * 0.8, -1.4, 1.4); ctx.quadraticCurveTo(-R * 0.4, R * 1.2, -R * 2, 0);
      ctx.fillStyle = c; ctx.fill(); ctx.strokeStyle = edge; ctx.lineWidth = 0.9; ctx.stroke();
      disc(ctx, R * 0.6, -R * 0.3, R * 0.28, 'rgba(255,255,255,0.9)');
      break;
    }
    case 'rock': {
      ctx.rotate(sh.dist / 16);
      ctx.beginPath(); for (let i = 0; i < 7; i++) { const q = (i / 7) * Math.PI * 2, rr = R * (1.15 + 0.22 * Math.sin(i * 2.7)); ctx.lineTo(Math.cos(q) * rr, Math.sin(q) * rr); } ctx.closePath();
      ctx.fillStyle = c; ctx.fill(); ctx.strokeStyle = edge; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-R * 0.7, -R * 0.4); ctx.lineTo(0, -R * 0.9); ctx.lineTo(R * 0.6, -R * 0.4); ctx.lineTo(-R * 0.1, -R * 0.15); ctx.closePath(); ctx.fillStyle = mix(c, 255, 0.35); ctx.fill();
      break;
    }
    default: {
      // bola de fogo: língua clara por dentro
      const flick = 1 + Math.sin(t * 40) * 0.12;
      ctx.beginPath(); ctx.moveTo(-R * 2.6 * flick, 0); ctx.quadraticCurveTo(-R * 0.6, -R * 1.5, R * 0.5, -R); ctx.arc(R * 0.2, 0, R, -1.3, 1.3); ctx.quadraticCurveTo(-R * 0.6, R * 1.5, -R * 2.6 * flick, 0);
      const g = ctx.createLinearGradient(R, 0, -R * 2.4, 0); g.addColorStop(0, '#ffe9a0'); g.addColorStop(0.4, c); g.addColorStop(1, mix(c, 0, 0.35, 0.2));
      ctx.fillStyle = g; ctx.fill();
      disc(ctx, R * 0.3, 0, R * 0.62, '#fff6d8');
    }
  }
  ctx.restore();
}

/** Aviso antes de um ataque especial: mostra onde ele pega e quanto falta (k de 0 a 1). */
export function drawWarning(ctx: Ctx, e: Enemy, a: AbilityDef, k: number, time: number): void {
  const gy = e.y, blink = k > 0.75 ? 0.75 + Math.sin(time * 40) * 0.25 : 1;
  ctx.save();
  switch (a.kind) {
    case 'slam': {
      // área: enche do meio para fora, com rachaduras abrindo no chão
      ctx.translate(e.x, gy); ctx.scale(1, 0.24);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, a.radius);
      g.addColorStop(0, 'rgba(255,190,90,0.05)'); g.addColorStop(0.8, `rgba(255,70,40,${0.14 + 0.2 * k})`); g.addColorStop(1, `rgba(255,60,40,${0.3 + 0.25 * k})`);
      disc(ctx, 0, 0, a.radius, g);
      disc(ctx, 0, 0, a.radius * k, `rgba(255,90,50,${0.28 * blink})`);
      ctx.strokeStyle = `rgba(255,120,80,${0.95 * blink})`; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 0, a.radius, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = `rgba(255,220,140,${0.85 * k})`; ctx.lineWidth = 4;
      for (let i = 0; i < 9; i++) {
        const q = (i / 9) * Math.PI * 2 + e.seed, L = a.radius * k * (0.7 + 0.3 * Math.sin(i * 5 + e.seed));
        ctx.beginPath(); ctx.moveTo(Math.cos(q) * L * 0.25, Math.sin(q) * L * 0.25);
        ctx.lineTo(Math.cos(q + 0.16) * L * 0.6, Math.sin(q + 0.16) * L * 0.6); ctx.lineTo(Math.cos(q - 0.05) * L, Math.sin(q - 0.05) * L); ctx.stroke();
      }
      break;
    }
    case 'charge': {
      if (e.state !== 'ability' || !e.target) break;
      // faixa por onde ele vai passar, com setas correndo cada vez mais rápido
      const dir = Math.sign(e.target.x - e.x) || e.facing, L = Math.abs(e.target.x - e.x) + 140;
      ctx.translate(e.x, gy); ctx.scale(dir, 1);
      const g = ctx.createLinearGradient(0, 0, L, 0);
      g.addColorStop(0, `rgba(255,70,40,${0.38 * blink})`); g.addColorStop(0.8, `rgba(255,70,40,${0.16 * blink})`); g.addColorStop(1, 'rgba(255,70,40,0)');
      ctx.fillStyle = g; ctx.fillRect(0, -24, L, 26);
      ctx.fillStyle = `rgba(255,150,90,${0.9 * blink})`; ctx.fillRect(0, 0, L * k, 2.2);
      ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (let i = 0; i < 5; i++) {
        const q = (i / 5 + time * (0.6 + k)) % 1, x = q * L;
        ctx.strokeStyle = `rgba(255,200,130,${Math.sin(q * Math.PI) * 0.8})`;
        ctx.beginPath(); ctx.moveTo(x - 6, -19); ctx.lineTo(x + 3, -11); ctx.lineTo(x - 6, -3); ctx.stroke();
      }
      break;
    }
    case 'shoot': {
      // a energia é puxada para a boca/mão e a bola cresce
      const lift = e.def.shape === 'flyer' ? e.radius * 2.6 : e.radius * 1.2, x = e.x + e.facing * e.radius * 0.8, y = gy - lift;
      glow(ctx, x, y, 12 + 26 * k, a.color, 0.35 + 0.4 * k);
      for (let i = 0; i < 10; i++) {
        const q = (i * 0.618 + time * 1.9) % 1, d = (1 - q) * (24 + 14 * (i % 3)), ang = i * 2.4 + time;
        ctx.strokeStyle = mix(a.color, 255, 0.5, q * 0.9); ctx.lineWidth = 1.6; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x + Math.cos(ang) * d, y + Math.sin(ang) * d); ctx.lineTo(x + Math.cos(ang) * (d + 6 * q), y + Math.sin(ang) * (d + 6 * q)); ctx.stroke();
      }
      disc(ctx, x, y, 1.5 + 6 * k, mix(a.color, 255, 0.15)); disc(ctx, x, y, 0.8 + 3.4 * k, '#ffffff');
      break;
    }
    case 'summon': {
      // círculos com runas girando, de onde os ajudantes saem
      for (const side of [-1, 1]) {
        ctx.save(); ctx.translate(e.x + side * 60, gy); ctx.scale(1, 0.36);
        const R = 8 + 20 * k;
        disc(ctx, 0, 0, R, `rgba(150,90,230,${0.28 * k})`);
        ctx.strokeStyle = `rgba(214,180,255,${0.4 + 0.6 * k})`; ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.stroke();
        ctx.lineWidth = 1.8; ctx.setLineDash([5, 4]); ctx.lineDashOffset = -time * 40 * side;
        ctx.beginPath(); ctx.arc(0, 0, R * 0.72, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
        ctx.beginPath(); for (let i = 0; i <= 3; i++) { const q = (i * Math.PI * 2) / 3 + time * 1.5 * side; ctx.lineTo(Math.cos(q) * R * 0.7, Math.sin(q) * R * 0.7); } ctx.stroke();
        ctx.restore();
        const g = ctx.createLinearGradient(0, gy, 0, gy - 46 * k); g.addColorStop(0, `rgba(190,140,255,${0.5 * k})`); g.addColorStop(1, 'rgba(190,140,255,0)');
        ctx.fillStyle = g; ctx.fillRect(e.x + side * 60 - R * 0.7, gy - 46 * k, R * 1.4, 46 * k);
      }
      break;
    }
  }
  ctx.restore();
}
