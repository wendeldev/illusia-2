// Personagem em camadas ("layered sprites"), como na prancha de camadas: corpo base sem equipamento
// e cada peça vestida por cima, no lugar certo do corpo (a anatomia de cada quadro vem de
// tools/anatomy.py → src/data/paperdoll.json). Ordem: aura, capa, corpo, calças,
// botas, armadura, braços, halo e arma na mão.
import { getItem } from '../../data';
import { PREFERRED, RARITY_COLORS, RARITY_KEYS, SET_OF } from '../../data/gear';
import GRIP from '../../data/grip.json';
import PD from '../../data/paperdoll.json';
import RIG from '../../data/rig.json';
import { drawFit, frameCount, frameRect, hasSprite } from '../../engine/sprites';
import type { Slot } from '../../types';
import type { Progress } from '../progress';
import { capeAnchor, drawHoodTop, dressedFrame, isHood, type Outfit } from './dress';
import { glow } from './scene3d';

interface Anatomy {
  W: number; H: number; head: number[]; neck: number; hips: number[]; feet: number[]; hands: number[]; hand_y: number;
  /** oval do rosto (cx, cy, rx, ry) e pescoço do quadro 0 */
  oval: number[]; neck0: number;
}
/** Pegada: punho da frente em cada quadro (px do quadro), raio do punho e ponto do cabo em cada tipo de arma (fração do desenho). */
const G = GRIP as unknown as { fistR: Record<string, number>; grip: Record<string, [number, number]>; fist: Record<string, [number, number][]> };
const ANAT = PD as unknown as Record<string, Anatomy[]>;

/** Altura do personagem no jogo (px lógicos). */
export const DOLL_H = 56;
const HALO_FPS = 5;
/** Caixa de todos os halos (px da tela) e o espaço entre o halo e o topo do cabelo. */
const HALO_BOX = { w: 34, h: 24, gap: 3 };
/** Auras em formato (passe): tamanho na tela (px) e altura do centro (fração do corpo, a partir do topo). */
const AURA_SHAPED: Record<string, { size: number; y: number }> = { gau_skull: { size: 72, y: 0.22 }, gau_horns: { size: 58, y: 0.2 } };
/** Tamanhos padrão na tela (px), iguais para todas as classes e raridades. */
const SIZE = {
  /** comprimento da arma (diagonal do desenho): espada, machado, lança e cajado; adaga */
  weapon: 42, dagger: 30, sword: 30,
  /** aura no chão */
  auraW: 52, auraH: 20,
};

/** Caixa do halo no quadro do corpo (px do quadro) e o quadro de animação do halo.
 * Todos os halos cabem na mesma caixa (HALO_BOX, px da tela) e ficam logo acima do topo do cabelo, centrados
 * no rosto — iguais nas 3 classes e nas 8 raridades. `g` = px do quadro por px da tela. */
export function haloBox(A: { head: number[]; oval?: number[] }, name: string, time: number, g = 1): [number, number, number, number, number] {
  const hf = Math.floor(time * HALO_FPS) % Math.max(1, frameCount(name));
  const f = frameRect(name, hf);
  const [hx0, hy0, hx1] = A.head;
  const bw = HALO_BOX.w * g, bh = HALO_BOX.h * g;
  const k = f ? Math.min(bw / f[0], bh / f[1]) : 1;
  const w = f ? f[0] * k : bw, h = f ? f[1] * k : bh * 0.5;
  const cx = A.oval ? A.oval[0] : (hx0 + hx1) / 2;
  const bottom = hy0 - HALO_BOX.gap * g + Math.sin(time * 2.4) * 0.8;
  return [cx - w / 2, bottom - h, cx + w / 2, bottom, hf];
}

export interface DollLook {
  body: string; cls: string;
  /** halo (auréola) no espaço da cabeça */
  helmet?: string; haloColor: string; armor?: string; arms?: string; pants?: string; cape?: string; boots?: string;
  aura?: string; auraColor: string;
  /** capuz/elmo clássico, pintado na cabeça (só no Guerreiro) */
  hood?: string;
  /** traje (roupa inteira desenhada, mesmos quadros do corpo): esconde corpo, roupas e halo */
  costume?: string;
  weapon: string; weaponKind: string; weaponColor: string; weaponRarity: number; weaponUp: number;
}

export interface DollPose {
  frame: number;
  /** inclinação do corpo (rad), deslocamento e achatamento */
  rot?: number; ox?: number; oy?: number; sy?: number;
  /** deslocamento do rig, em px da prancha (antes da escala) */
  dx?: number; dy?: number;
  /** ângulo da arma (rad, 0 = como no desenho) */
  weapon?: number;
  /** arma guardada nas costas (mãos ocupadas, como na escada) */
  stowed?: boolean;
  /** estocada: a haste corre dentro da mão, na direção da arma (px) */
  thrust?: number;
  alpha?: number; flash?: boolean;
  /** brilho na ponta da arma (poderes) */
  charge?: number;
}

const rarityOf = (p: Progress, slot: Slot) => { const id = p.equipped[slot]; return id ? getItem(id).rarity ?? 0 : -1; };

/** Nome da peça desenhada para o espaço (itens antigos usam a peça do set da classe na mesma raridade). */
function piece(p: Progress, slot: Slot, setCls: string, part: string): string | undefined {
  const id = p.equipped[slot];
  if (!id) return undefined;
  const e = getItem(id);
  const ic = e.icon ?? '';
  if (ic.startsWith('gs_') && hasSprite(ic)) return ic;
  const name = `gs_${setCls}_${RARITY_KEYS[Math.min(7, e.rarity ?? 0)]}_${part}`;
  return hasSprite(name) ? name : undefined;
}
/** Halo do espaço da cabeça: halo_<raridade> (capacetes antigos viram o halo da mesma raridade). */
function halo(p: Progress): string | undefined {
  const id = p.equipped.helmet;
  if (!id) return undefined;
  const e = getItem(id);
  const name = e.icon?.startsWith('halo_') ? e.icon : `halo_${RARITY_KEYS[Math.min(7, e.rarity ?? 0)]}`;
  return hasSprite(name) ? name : undefined;
}

function generic(p: Progress, slot: Slot, prefix: string): string | undefined {
  const id = p.equipped[slot];
  if (!id) return undefined;
  const e = getItem(id);
  const ic = e.icon ?? '';
  if (ic.startsWith(prefix + '_') && hasSprite(ic)) return ic;
  const name = `${prefix}_${RARITY_KEYS[Math.min(7, e.rarity ?? 0)]}`;
  return hasSprite(name) ? name : undefined;
}

/** Peças que o traje cobre. */
const CLOTHES: Slot[] = ['armor', 'gloves', 'pants', 'boots', 'cape', 'helmet'];
export const isClothes = (slot: Slot): boolean => CLOTHES.includes(slot);
/** Com traje e peças equipados aparece o último que o jogador equipou (`costumeOn`); jogos salvos de antes dessa
 * escolha mostram as peças, se houver alguma. */
export function costumeShown(p: Progress): boolean {
  return !!p.equipped.costume && (p.costumeOn === true || !CLOTHES.some((s) => p.equipped[s]));
}

function costumeOf(p: Progress): string | undefined {
  const id = p.equipped.costume;
  if (!id || !costumeShown(p) || (p.classId ?? 'warrior') !== 'warrior') return undefined;
  const ic = getItem(id).icon;
  return ic && hasSprite(ic) ? ic : undefined;
}

export function dollLook(p: Progress): DollLook {
  const classId = p.classId ?? 'warrior';
  const cls = SET_OF[classId] ?? 'warrior';
  const wid = p.equipped.weapon;
  const we = wid ? getItem(wid) : null;
  const wr = Math.max(0, we?.rarity ?? 0);
  const kind = we?.weaponKind ?? (PREFERRED[classId] ?? ['sword'])[0];
  // capuzes e elmos clássicos aparecem como são no Guerreiro (nas outras classes, o halo da mesma raridade)
  const hood = cls === 'warrior' && isHood(p.equipped.helmet ?? '') ? p.equipped.helmet : undefined;
  const weapon = we?.icon?.startsWith('gw_') && hasSprite(we.icon) ? we.icon : `gw_${kind}_${RARITY_KEYS[Math.min(7, wr)]}`;
  return {
    body: `pd_${cls}`, cls,
    helmet: hood ? undefined : halo(p), hood, haloColor: RARITY_COLORS[Math.max(0, rarityOf(p, 'helmet'))], armor: piece(p, 'armor', cls, 'armor'), arms: piece(p, 'gloves', cls, 'arms'),
    pants: piece(p, 'pants', cls, 'pants'), cape: piece(p, 'cape', cls, 'cape'), boots: generic(p, 'boots', 'gb'),
    aura: generic(p, 'aura', 'gau'),
    costume: costumeOf(p),
    auraColor: RARITY_COLORS[Math.max(0, rarityOf(p, 'aura'))],
    weapon, weaponKind: kind, weaponColor: RARITY_COLORS[wr], weaponRarity: wr,
    weaponUp: p.upgrades?.[wid ?? ''] ?? 0,
  };
}

/** Desenha o personagem com os pés em (x, y). `k` = escala extra (telas de menu). */
export function drawDoll(ctx: CanvasRenderingContext2D, L: DollLook, x: number, y: number, facing: number, k: number, pose: DollPose, time: number): void {
  const frames = ANAT[L.cls];
  if (!frames) return;
  const fi = Math.max(0, Math.floor(pose.frame)) % frames.length;
  const A = frames[fi];
  const fr = frameRect(L.body, fi);
  if (!fr) return;
  const s = (DOLL_H / frames[0].H) * k;
  const ax = fr[2], ay = fr[3];
  // coordenadas da anatomia (canto do quadro) → relativas aos pés
  const X = (v: number) => v - ax, Y = (v: number) => v - ay;
  const [hl, hr] = A.hands;
  // asas e aura com tamanho fixo (a largura entre as mãos muda a cada quadro da passada)
  const span0 = frames[0].hands[1] - frames[0].hands[0];
  // px do quadro por px da tela (antes do zoom k): tamanhos padrão iguais para todas as classes
  const g = frames[0].H / DOLL_H;
  const [hx0, hy0, hx1] = A.hips;
  const cx = X((hx0 + hx1) / 2);
  const neck = Y(A.neck);
  const [fx0, fy0, fx1, fy1] = A.feet;
  const handY = Y(A.hand_y);
  const fl = !!pose.flash;

  // brilho da arma aprimorada / rara e aura (no chão, sem girar com o corpo)
  if (L.weaponUp >= 4 || L.weaponRarity >= 3) {
    const up = L.weaponUp;
    const c = up >= 10 ? '#ff5fd0' : up >= 7 ? '#ffd36b' : L.weaponColor;
    glow(ctx, x, y - DOLL_H * 0.45 * k, (28 + up * 2 + Math.sin(time * 4) * 3) * k, c, 0.14 + up * 0.02);
  }
  ctx.save();
  ctx.translate(x + (pose.ox ?? 0) * facing * k, y + (pose.oy ?? 0) * k);
  if (pose.alpha !== undefined) ctx.globalAlpha *= pose.alpha;
  ctx.scale(facing * s, s);
  ctx.translate(pose.dx ?? 0, pose.dy ?? 0);
  ctx.imageSmoothingEnabled = s < 1;
  // aura: centrada nos pés do personagem (x = 0), em perspectiva — metade de trás antes do corpo, da frente depois
  const auraOn = !!L.aura && Math.abs(pose.rot ?? 0) < 0.3;
  if (auraOn) {
    const shaped = AURA_SHAPED[L.aura!];
    if (shaped) {
      // aura em formato (caveira, chifres): desenho atrás do corpo, na altura do peito/cabeça
      const pulse = 1 + Math.sin(time * 3) * 0.06;
      const sz = shaped.size * g * pulse, ay0 = Y(A.H * shaped.y);
      const prev = ctx.globalCompositeOperation;
      ctx.globalCompositeOperation = 'lighter';
      drawFit(ctx, L.aura!, -sz / 2, ay0 - sz / 2, sz / 2, ay0 + sz / 2, 'contain', 'mid');
      ctx.globalCompositeOperation = prev;
    }
    auraFx(ctx, 0, 0, SIZE.auraW * g, A.H, L.auraColor, time, 'back');
  }
  if (pose.rot) ctx.rotate(pose.rot);
  if (pose.sy && pose.sy !== 1) ctx.scale(1, pose.sy);
  if (pose.stowed) drawStowed(ctx, L, cx, neck, g, fl);
  // capa (balançando)
  if (L.cape && !L.costume && L.cls === 'warrior') {
    // caído no chão ele está por cima da capa
    if (fi < 52) {
    // capa do Guerreiro: presa nos ombros de cada quadro; abre para trás na passada e na corrida
    const [nx, ny] = capeAnchor(fi);
    const back = fi >= 16 && fi < 32 ? 0.5 : fi >= 8 && fi < 16 ? 0.22 : 0.1;
    const h = Math.min(frames[0].H * 0.5, Math.max(8, -Y(ny) - 1));
    ctx.save();
    ctx.translate(X(nx) - 2, Y(ny));
    ctx.transform(1, 0, -back - Math.sin(time * 4) * 0.05, 1, 0, 0);
    drawFit(ctx, L.cape, -9.5, -1, 9.5, h, 'fill', 'top', 0, fl);
    ctx.restore();
    }
  } else if (L.cape && !L.costume) {
    const sway = 1 + Math.sin(time * 4) * 0.06;
    const c0 = cx - 3;
    ctx.save();
    ctx.translate(c0, neck); ctx.scale(sway, 1); ctx.translate(-c0, -neck);
    drawFit(ctx, L.cape, c0 - span0 * 0.46, neck - 1, c0 + span0 * 0.46, Y(fy0) - 1, 'fill', 'top', 0, fl);
    ctx.restore();
  }
  const cr = L.costume ? frameRect(L.costume, fi) : null;
  const drawBody = () => {
  // corpo base; com capacete: cabelo cortado pela borda do capacete, rosto e pele, e o capacete por cima
  if (L.costume && cr) {
    // traje: a roupa inteira desenhada no lugar do corpo (os pés no mesmo ponto)
    drawFit(ctx, L.costume, -cr[2], -cr[3], cr[0] - cr[2], cr[1] - cr[3], 'fill', 'top', fi, fl);
  } else if (L.cls === 'warrior') {
    // Guerreiro: a roupa é pintada no próprio corpo e acompanha todos os quadros
    const o: Outfit = { armor: L.armor, arms: L.arms, pants: L.pants, boots: L.boots, hood: L.hood };
    const im = o.armor || o.arms || o.pants || o.boots || o.hood ? dressedFrame(L.body, fi, o) : null;
    if (im) {
      ctx.drawImage(im, -ax, -ay, fr[0], fr[1]);
      const wh = fl ? dressedFrame(L.body, fi, o, true) : null;
      if (wh) { const a = ctx.globalAlpha; ctx.globalAlpha = a * 0.85; ctx.drawImage(wh, -ax, -ay, fr[0], fr[1]); ctx.globalAlpha = a; }
      if (L.hood && fi < 52) drawHoodTop(ctx, L.hood, fi, -ax, -ay, fl);
    } else drawFit(ctx, L.body, -ax, -ay, fr[0] - ax, fr[1] - ay, 'fill', 'top', fi, fl);
  } else {
  drawFit(ctx, L.body, -ax, -ay, fr[0] - ax, fr[1] - ay, 'fill', 'top', fi, fl);
  if (L.pants) drawFit(ctx, L.pants, X(hx0) - 3, Y(hy0) - 1, X(hx1) + 3, Y(fy0) + 1, 'fill', 'top', 0, fl);
  if (L.boots) drawFit(ctx, L.boots, X(fx0) - 1, Y(fy0) - 4, X(fx1) + 1, Y(fy1) + 1, 'fill', 'top', 0, fl);
  if (L.armor) drawFit(ctx, L.armor, cx - span0 * 0.5, neck - 2, cx + span0 * 0.5, Y(hy0) + 3, 'fill', 'top', 0, fl);
  if (L.arms) drawFit(ctx, L.arms, X(hl) - 1, handY - 6, X(hr) + 1, handY + 2, 'fill', 'top', 0, fl);
  }
  };
  drawBody();
  // halo flutuando acima da cabeça (brilho por cima, sem esconder o cabelo)
  // (na queda da morte o halo some aos poucos, em vez de girar com o corpo)
  const haloA = Math.max(0, Math.cos(pose.rot ?? 0) * 1.6 - 0.6);
  if (L.helmet && haloA > 0 && !L.costume && !(L.cls === 'warrior' && fi >= 50)) {
    const [h0, h1, h2, h3, hf] = haloBox(A, L.helmet, time, g);
    const bx = [X(h0), Y(h1), X(h2), Y(h3)];
    const a0 = ctx.globalAlpha;
    ctx.globalAlpha = a0 * haloA;
    glow(ctx, (bx[0] + bx[2]) / 2, (bx[1] + bx[3]) / 2, (bx[2] - bx[0]) * 0.55, L.haloColor, 0.22);
    drawFit(ctx, L.helmet, bx[0], bx[1], bx[2], bx[3], 'fill', 'top', hf, fl);
    ctx.globalAlpha = a0;
  }
  // arma na mão da frente: o cabo passa por dentro do punho e os dedos fecham por cima
  const wr = frameRect(L.weapon);
  // caído no chão no fim da morte: sem a arma em pé
  if (wr && !pose.stowed && !(L.cls === 'warrior' && fi >= 52)) {
    const [ww, wh] = weaponSize(L, wr, g);
    const [gx, gy] = G.grip[L.weaponKind] ?? G.grip.sword;
    // o traje tem desenho próprio: o punho dele não fica no mesmo ponto do corpo
    const [px, py] = (cr && G.fist[L.costume!]?.[fi]) || G.fist[L.cls][fi];
    const hx = cr ? px - cr[2] : X(px), hy = cr ? py - cr[3] : Y(py);
    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(pose.weapon ?? 0);
    if (pose.thrust) { const d = Math.hypot(ww, wh); ctx.translate((pose.thrust * ww) / d, (-pose.thrust * wh) / d); }
    drawFit(ctx, L.weapon, -ww * gx, -wh * gy, ww * (1 - gx), wh * (1 - gy), 'fill', 'top', 0, fl);
    if (pose.charge) glow(ctx, ww * (0.84 - gx), wh * (0.13 - gy), 18 * pose.charge, L.weaponColor, 0.5 * pose.charge);
    ctx.restore();
    // dedos: só o punho do corpo (com luva ou traje) de novo, por cima do cabo (as sombras transparentes não precisam)
    if (pose.alpha === undefined) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(hx, hy, G.fistR[L.cls] ?? 2.7, 0, Math.PI * 2);
      ctx.clip();
      drawBody();
      ctx.restore();
    }
  }
  if (auraOn) {
    // a frente do anel e as faíscas passam na frente do corpo (desfaz a rotação/achatamento do corpo)
    ctx.save();
    if (pose.sy && pose.sy !== 1) ctx.scale(1, 1 / pose.sy);
    if (pose.rot) ctx.rotate(-pose.rot);
    auraFx(ctx, 0, 0, SIZE.auraW * g, A.H, L.auraColor, time, 'front');
    ctx.restore();
  }
  ctx.restore();
}

/** Tamanho da arma em px do quadro: todas com o mesmo comprimento na tela (diagonal do desenho, do cabo à ponta). */
function weaponSize(L: DollLook, wr: number[], g: number): [number, number] {
  const len = (L.weaponKind === 'dagger' ? SIZE.dagger : L.cls === 'warrior' ? SIZE.sword : SIZE.weapon) * g;
  const sc = len / Math.hypot(wr[0], wr[1]);
  return [wr[0] * sc, wr[1] * sc];
}

/** Arma presa nas costas, atrás do corpo: cabo acima do ombro e ponta para baixo (o cajado fica com a joia para cima). */
function drawStowed(ctx: CanvasRenderingContext2D, L: DollLook, cx: number, neck: number, g: number, fl: boolean): void {
  const wr = frameRect(L.weapon);
  if (!wr) return;
  const [ww, wh] = weaponSize(L, wr, g);
  ctx.save();
  const staff = L.weaponKind === 'staff';
  ctx.translate(cx - (staff ? 9 : 6) * g, neck + (staff ? -8 : 2) * g);
  ctx.rotate(staff ? -Math.PI * 0.42 : Math.PI * 0.5);
  drawFit(ctx, L.weapon, -ww / 2, -wh / 2, ww / 2, wh / 2, 'fill', 'top', 0, fl);
  ctx.restore();
}

// ── rig das animações (o mesmo das spritesheets em spritesheets/, gerado por tools/build_layered.py) ──
interface RigBody { f: number; dx: number; dy: number; sy: number; rot: number }
interface RigWeapon { w: number; t: number }
const R = RIG as unknown as {
  anims: [string, number][]; fps: Record<string, number>; loop: string[];
  body: Record<string, Record<string, RigBody[]>>; weapon: Record<string, Record<string, RigWeapon[]>>; styleOf: Record<string, string>;
};
export type RigAnim = 'idle' | 'walk' | 'run' | 'jump' | 'fall' | 'land' | 'atk1' | 'atk2' | 'atk3' | 'hurt' | 'death';
const RIG_COUNT: Record<string, number> = Object.fromEntries(R.anims);

/** Quantos quadros a animação tem e a velocidade (quadros por segundo). */
export function rigFrames(anim: RigAnim): number { return RIG_COUNT[anim] ?? 1; }
export function rigFps(anim: RigAnim): number { return R.fps[anim] ?? 10; }

/** Pose do quadro `i` da animação (corpo pela classe, arma pelo estilo da arma equipada). */
export function rigPose(L: DollLook, anim: RigAnim, i: number): DollPose {
  const B = R.body[L.cls];
  const body = B?.[anim] ?? B?.idle ?? R.body.warrior.idle;
  const n = body.length;
  const k = ((Math.floor(i) % n) + n) % n;
  const b = body[k];
  const style = R.styleOf[L.weaponKind] ?? 'slash';
  const ws = R.weapon[style] ?? R.weapon.slash;
  const w = ws[anim]?.[k] ?? ws.idle?.[k % 4] ?? { w: 0, t: 0 };
  return { frame: b.f, dx: b.dx, dy: b.dy, sy: b.sy, rot: (b.rot * Math.PI) / 180, weapon: (w.w * Math.PI) / 180, thrust: w.t };
}

/** Personagem parado com tudo o que está equipado (telas de equipamento e de eventos). */
export function drawDollIdle(ctx: CanvasRenderingContext2D, p: Progress, x: number, y: number, facing: number, k: number, time: number): void {
  const L = dollLook(p);
  drawDoll(ctx, L, x, y, facing, k, rigPose(L, 'idle', time * rigFps('idle')), time);
}

/** Aura em 3D: disco de luz no chão em perspectiva, dois anéis de runas girando, colunas de luz e faíscas subindo.
 * 'back' = metade de trás (antes do corpo); 'front' = metade da frente (depois do corpo). */
function auraFx(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string, t: number, part: 'back' | 'front'): void {
  const rx = w / 2, ry = rx * 0.32;
  const prev = ctx.globalCompositeOperation;
  const a0 = ctx.globalAlpha;
  ctx.globalCompositeOperation = 'lighter';
  const pulse = 0.85 + Math.sin(t * 3) * 0.15;
  // meia elipse (de trás: ângulos π..2π, de frente: 0..π)
  const arc = (r: number, lw: number, alpha: number, dash: number[], rot: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, ry / rx);
    ctx.strokeStyle = color;
    ctx.globalAlpha = a0 * alpha;
    ctx.lineWidth = lw;
    ctx.setLineDash(dash);
    ctx.lineDashOffset = -rot * r;
    ctx.beginPath();
    if (part === 'back') ctx.arc(0, 0, r, Math.PI, Math.PI * 2);
    else ctx.arc(0, 0, r, 0, Math.PI);
    ctx.stroke();
    ctx.restore();
  };
  if (part === 'back') {
    // disco de luz no chão
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx * 1.15);
    g.addColorStop(0, color); g.addColorStop(0.55, color); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = a0 * 0.4 * pulse;
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, rx * 1.15, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    // coluna de luz subindo
    const cg = ctx.createLinearGradient(0, y, 0, y - h * 1.1);
    cg.addColorStop(0, color); cg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = a0 * 0.24 * pulse;
    ctx.fillStyle = cg;
    ctx.fillRect(x - rx * 0.75, y - h * 1.1, rx * 1.5, h * 1.1);
  }
  // anéis de runas (o de dentro gira ao contrário)
  arc(rx * 0.95, 2.2, 1, [6, 3, 1, 3], t * 1.2);
  arc(rx * 1.02, 4, 0.25 * pulse, [], 0);
  arc(rx * 0.68, 1.4, 0.8, [2, 4], -t * 2);
  // faíscas subindo em espiral (as de trás ficam mais fracas)
  for (let k = 0; k < 22; k++) {
    const life = (t * 0.55 + k / 22) % 1;
    const ang = k * 2.4 + t * 1.5;
    const front = Math.sin(ang) > 0;
    if (front !== (part === 'front')) continue;
    const px = x + Math.cos(ang) * rx * (0.85 - life * 0.35);
    const py = y + Math.sin(ang) * ry * (0.85 - life * 0.35) - life * h * 0.95;
    ctx.globalAlpha = a0 * (1 - life) * (front ? 0.95 : 0.55);
    ctx.fillStyle = k % 3 ? color : '#ffffff';
    const sz = (2 + (k % 3) * 0.6) * (1 - life * 0.5);
    ctx.fillRect(px - sz / 2, py - sz / 2, sz, sz);
  }
  ctx.globalAlpha = a0;
  ctx.globalCompositeOperation = prev;
}
