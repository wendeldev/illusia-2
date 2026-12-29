// Força bruta: um jogador automático atravessa todas as fases com as 3 classes, no jogo de verdade.
//   npm run test:fuzz            (100 fases, 40 andares da Torre, eventos e arena, em 3 formatos de tela)
// Confere a cada passo: nada de NaN, vida/MP dentro do limite, ouro não negativo, ninguém fora do mapa, listas sem
// crescer sem parar; e que nenhuma onda trava (90 s sem ninguém conseguir acertar os inimigos que faltam).
import { canvas, key, seedRandom, store, tap } from './harness';
import { setupCanvas, worldView, VIEW_W } from '../../src/engine/view';
import { Input } from '../../src/engine/input';
import { Game } from '../../src/game/game';
import { REGIONS } from '../../src/data';
import { EVENT_PHASES, MYTHIC_BOSSES } from '../../src/data/mythic';

const DT = 1 / 60;
// argumentos: passo entre fases, semente, fase única
const step = Number(process.argv[2] ?? 1), salt = Number(process.argv[3] ?? 0), only = process.argv[4];
const problems = new Map<string, string[]>();
const report = (k: string, where: string) => { const l = problems.get(k) ?? []; if (l.length < 400) l.push(where); problems.set(k, l); };
let stages = 0;

function screen(w: number, h: number, touch: boolean): void {
  const win = window as unknown as Record<string, unknown>;
  win.innerWidth = w; win.innerHeight = h;
  win.matchMedia = () => ({ matches: touch });
  setupCanvas({ getContext: () => ({}), width: 0, height: 0 } as unknown as HTMLCanvasElement);
}

function run(id: string, cls: string, tag: string, seed: number, ev?: () => void): void {
  seedRandom(seed);
  store.clear();
  const g = new Game(new Input(canvas, (x, y) => ({ x, y })));
  g.ui.close();
  g.chooseClass(cls);
  g.ui.close();
  if (ev) { g.progress.bag.tk_legend = 9; g.progress.bag.tk_myth = 9; g.progress.level = 60; }
  (globalThis as unknown as { __g: Game }).__g = g;
  if (ev) ev(); else g.travel(id);
  g.update(DT);
  const w0 = g.world;
  g.progress.level = (w0.stage.level ?? 1) + 6;
  g.world.refreshStats(true);
  const held = new Set<string>();
  const hold = (c: string, on: boolean) => { if (on !== held.has(c)) { key(c, on); on ? held.add(c) : held.delete(c); } };
  let foeHp = 0, idleT = 0, stuckT = 0, lastX = 0, waveT = 0, waveI = -1, t = 0, dir = 1, jumpT = 0, wander = 0, reported = false;
  const where = () => `${tag} ${id} ${cls}`;
  while (g.world === w0 && t < 900) {
    const w = g.world, p = w.player;
    t += DT;
    if (g.ui.modal) { if (Math.floor(t * 60) % 20 === 0) tap('KeyJ'); }
    // jogador imortal: aqui interessa achar travas, não medir dificuldade
    p.hp = Math.max(p.hp, p.maxHp * 0.6);
    const foes = w.enemies.filter((e) => !e.dead);
    const foe = foes.sort((a, b) => Math.hypot(a.x - p.x, (a.y - p.y) * 2) - Math.hypot(b.x - p.x, (b.y - p.y) * 2))[0];
    let tx = w.cleared ? w.stage.width - 60 : foe ? foe.x : w.stage.width - 60;
    const reach = cls === 'mage' ? 150 : 38;
    const dx = tx - p.x;
    wander -= DT;
    if (wander <= 0) dir = Math.sign(dx) || 1;
    const near = !!foe && wander <= 0 && Math.abs(foe.x - p.x) < reach + foe.radius && Math.abs(foe.y - p.y) < 60;
    // perto mas sem conseguir acertar (inimigo embaixo da rampa, por exemplo): sai de perto e tenta de novo
    const total = foes.reduce((a, e) => a + e.hp, 0);
    if (total !== foeHp || !foe) { foeHp = total; idleT = 0; waveT = 0; } else idleT += DT;
    if (idleT > 5) { idleT = 0; wander = 0.6 + Math.random() * 2; dir = Math.random() < 0.5 ? 1 : -1; }
    if (Math.abs(p.x - lastX) > 6 || near) { stuckT = 0; lastX = p.x; } else stuckT += DT;
    if (stuckT > 6 && wander <= 0) { dir = -dir; wander = 1 + Math.random() * 1.5; stuckT = 0; }
    const ladder = w.terrain.ladders.some((l) => Math.abs(l.x - p.x) < 14 && p.y > l.top + 4 && p.y <= l.bottom + 3);
    const climb = (ladder || p.climbing) && (stuckT > 0.4 || p.climbing) && (w.terrain.groundAt(p.x + dir * 24) < p.y - 40 || (!!foe && foe.y < p.y - 40) || p.climbing);
    const turn = near && !!foe && Math.sign(foe.x - p.x) !== p.facing;
    hold('KeyD', !climb && (near ? turn && foe!.x > p.x : dir > 0 && Math.abs(dx) > 8));
    hold('KeyA', !climb && (near ? turn && foe!.x < p.x : dir < 0 && Math.abs(dx) > 8));
    hold('KeyW', climb);
    const below = !!foe && foe.y > p.y + 40 && Math.abs(dx) < 80;
    hold('KeyS', below && !climb && !p.climbing);
    jumpT -= DT;
    if (!climb && p.onGround && jumpT <= 0 && (stuckT > 0.15 || below || (foe && foe.y < p.y - 40 && Math.abs(dx) < 90))) { tap('Space'); jumpT = 0.4; }
    if (near && Math.random() < 0.2) tap('KeyJ');
    if (near && Math.random() < 0.05) tap(['KeyK', 'KeyL', 'KeyI', 'KeyO'][Math.floor(Math.random() * 4)]);
    if (w.cleared && Math.abs(dx) < 30) tap('KeyE');
    g.update(DT);

    // ── verificações ──
    if (![p.x, p.y, p.vx, p.vy, p.hp, p.mp, w.camX, w.camY].every(Number.isFinite)) { report('NaN no jogador', where()); break; }
    if (p.hp > p.maxHp + 0.01 || p.mp > p.maxMp + 0.01 || p.hp < 0) report('vida/MP fora do limite', where());
    if (g.progress.gold < 0 || g.progress.gems < 0 || !Number.isFinite(g.progress.gold)) report('ouro/gemas inválido', where());
    if (p.x < 0 || p.x > w.stage.width || p.y > w.terrain.groundAt(p.x) + 7) report('jogador fora do mapa', `${where()} ${p.x.toFixed(1)},${p.y.toFixed(1)} chão ${w.terrain.groundAt(p.x)} escada ${p.climbing}`);
    for (const e of w.enemies) {
      if (![e.x, e.y, e.hp, e.atk].every(Number.isFinite)) report('NaN no inimigo', `${where()} ${e.def.id}`);
      else if (!e.dead && e.def.shape !== 'flyer' && e.y > w.terrain.groundAt(e.x) + 40) report('inimigo abaixo do chão', `${where()} ${e.def.id} ${e.x.toFixed(1)},${e.y.toFixed(1)} chão ${w.terrain.groundAt(e.x)}`);
    }
    for (const [k, v] of Object.entries(w)) if (Array.isArray(v) && v.length > 1500) report('lista sem limite', `${where()} ${k}`);
    if (w.waveIndex !== waveI || !w.waveActive) { waveI = w.waveIndex; waveT = 0; reported = false; }
    else waveT += DT;
    if (waveT > 90 && !reported) {
      reported = true;
      worldView(true); const vw = VIEW_W; worldView(false);
      report('onda travada', `${where()} onda ${w.waveIndex + 1} jog ${Math.round(p.x)},${Math.round(p.y)} tela ${Math.round(w.camX)}–${Math.round(w.camX + vw)}: ` + foes.map((e) => `${e.def.id}@${Math.round(e.x)},${Math.round(e.y)}`).join(' '));
      break;
    }
  }
  if (t >= 900) report('fase não termina em 15 min', `${where()} jog ${Math.round(w0.player.x)},${Math.round(w0.player.y)} de ${w0.stage.width}`);
  for (const c of held) key(c, false);
  stages++;
}

const CLS = ['warrior', 'mage', 'assassin'];
const VIEWS: [string, number, number, boolean][] = [['pc', 960, 540, false], ['cel', 844, 390, true], ['4:3', 1024, 768, true]];
for (const [tag, w, h, touch] of VIEWS) {
  screen(w, h, touch);
  for (let n = 1; n <= REGIONS.length * 10; n += step) {
    const id = `s${String(n).padStart(2, '0')}`;
    if (only && only !== id) continue;
    run(id, CLS[(n + salt + VIEWS.findIndex((v) => v[0] === tag)) % 3], tag, n * 7 + w + salt * 1009);
  }
  if (!only) for (let f = 1; f <= 40; f += step) run(`torre-${f}`, CLS[f % 3], tag, f * 13 + w + salt * 1009, () => (globalThis as unknown as { __g: Game }).__g.startTower(f));
  if (!only) MYTHIC_BOSSES.forEach((b, k) => {
    for (let ph = 1; ph <= EVENT_PHASES; ph += step) run(`evento-${b.key}-${ph}`, CLS[(k + ph + salt) % 3], tag, k * 31 + ph * 7 + w + salt * 1009, () => {
      const g = (globalThis as unknown as { __g: Game }).__g;
      g.startEvent(b.key, ph % 2);
      g.eventRun!.phase = ph;
      const priv = g as unknown as { pendingStage: { stage: unknown }; eventStage(): unknown };
      priv.pendingStage.stage = priv.eventStage();
    });
  });
  if (!only) for (let k = 0; k < 12; k += step) run(`arena-${k % 4}`, CLS[(k + salt) % 3], tag, k * 17 + w + salt * 1009, () => {
    const g = (globalThis as unknown as { __g: Game }).__g;
    Object.assign(g.progress.bag, { t_bronze: 1, t_blue: 1, t_purple: 1, t_gold: 1 });
    g.startArena(k % 4);
  });
}
console.log(`${stages} travessias`);
for (const [k, l] of problems) { console.log(`FALHOU ${k}: ${l.length}`); for (const s of [...new Set(l)].slice(0, 14)) console.log('   ' + s); }
if (!problems.size) console.log('Nenhum problema');
process.exit(problems.size ? 1 : 0);
