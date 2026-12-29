// Mede a dificuldade com um jogador automático que ataca, recua e pula os golpes avisados (acerta parte das vezes):
//   npm run test:duel [semente]
// Por fase: tempo, dano recebido (em vidas inteiras) e inimigos na tela ao mesmo tempo.
import { canvas, key, seedRandom, store, tap } from './harness';
import { Input } from '../../src/engine/input';
import { Game } from '../../src/game/game';
import { setFor } from '../../src/data/gear';
import { getItem } from '../../src/data';

const DT = 1 / 60, SEEDS = 4, salt = Number(process.argv[2] ?? 0);
console.log('fase\tclasse\ttempo(s)\tpar(s)\tvidas perdidas\tmáx. na tela\tderrotados\tms por quadro');
for (const n of [2, 5, 7, 10, 17, 20, 35, 40, 57, 60, 77, 80, 97, 100]) for (const cls of ['warrior', 'mage', 'assassin']) {
  let time = 0, lost = 0, most = 0, kills = 0, cpu = 0, frames = 0, par = 0;
  for (let k = 0; k < SEEDS; k++) {
    seedRandom(n * 97 + k * 13 + salt * 1009);
    store.clear();
    const g = new Game(new Input(canvas, (x, y) => ({ x, y })));
    g.ui.close(); g.chooseClass(cls); g.ui.close();
    g.travel(`s${String(n).padStart(2, '0')}`); g.update(DT);
    const w = g.world, p = w.player;
    g.progress.level = w.stage.level!;
    for (const id of setFor(cls, Math.min(5, Math.floor(n / 14)))) { const e = getItem(id); g.progress.owned.push(id); g.progress.equipped[e.slot] = id; }
    w.refreshStats(true);
    par = w.stage.parTime!;
    const held = new Set<string>();
    const hold = (c: string, on: boolean) => { if (on !== held.has(c)) { key(c, on); on ? held.add(c) : held.delete(c); } };
    const judged = new WeakMap<object, string>();
    let back = 0, t = 0, lastX = 0, stuck = 0, prev = new Set<object>();
    while (!w.cleared && t < 500 && g.world === w) {
      t += DT;
      if (p.hp < p.maxHp * 0.5) p.hp = p.maxHp;
      const foes = w.enemies.filter((e) => !e.dead);
      const on = foes.filter((e) => e.x > w.camX - 20 && e.x < w.camX + 700).length;
      most = Math.max(most, on);
      const now = new Set<object>(w.enemies.filter((e) => e.dead)); for (const e of now) if (!prev.has(e)) kills++; prev = now;
      const foe = foes.sort((a, b) => Math.hypot(a.x - p.x, (a.y - p.y) * 2) - Math.hypot(b.x - p.x, (b.y - p.y) * 2))[0];
      const dx = (foe ? foe.x : w.stage.width) - p.x, reach = cls === 'mage' ? 150 : 38;
      let jump = false;
      for (const e of foes) {
        if (Math.abs(e.x - p.x) > 170 || e.timer > 0.16) continue;
        const id = `${e.state}${e.atkAlt}`;
        if (e.state !== 'windup' && e.state !== 'ability' || judged.get(e) === id) continue;
        judged.set(e, id);
        const r = Math.random();
        if (e.state === 'windup' ? r < 0.45 : r < 0.6) { if (e.state === 'windup') back = 0.3; else jump = true; }
      }
      for (const g2 of (w as unknown as { ai?: { waves: { x: number }[] } }).ai?.waves ?? []) if (Math.abs(g2.x - p.x) < 45 && !judged.has(g2)) { judged.set(g2, ''); if (Math.random() < 0.6) jump = true; }
      back -= DT;
      const near = !!foe && Math.abs(dx) < reach + foe.radius && Math.abs(foe.y - p.y) < 60;
      stuck = Math.abs(p.x - lastX) > 4 || near ? 0 : stuck + DT; if (stuck === 0) lastX = p.x;
      const ladder = p.climbing || (stuck > 0.4 && w.terrain.ladders.some((l) => Math.abs(l.x - p.x) < 14 && p.y > l.top + 4));
      const dir = back > 0 ? -Math.sign(dx) : Math.sign(dx);
      const go = back > 0 || !near || Math.sign(dx) !== p.facing;
      hold('KeyD', !ladder && go && dir > 0); hold('KeyA', !ladder && go && dir < 0); hold('KeyW', ladder);
      hold('KeyS', !!foe && foe.y > p.y + 40 && Math.abs(dx) < 80 && !ladder);
      if (p.onGround && (jump || (stuck > 0.15 && !ladder && Math.floor(t * 60) % 24 === 0) || (foe && foe.y < p.y - 40 && Math.abs(dx) < 90 && Math.floor(t * 60) % 30 === 0) || (held.has('KeyS') && Math.floor(t * 60) % 30 === 0))) tap('Space');
      if (stuck > 5) { back = 1; stuck = 0; }
      if (near && back <= 0 && Math.random() < 0.15) tap('KeyJ');
      if (near && Math.random() < 0.03) tap(['KeyK', 'KeyL', 'KeyI', 'KeyO'][Math.floor(Math.random() * 4)]);
      const c0 = performance.now(); g.update(DT); cpu += performance.now() - c0; frames++;
      if (g.ui.modal) g.ui.close();
    }
    for (const c of held) key(c, false);
    time += w.elapsed; lost += w.damageTaken / p.maxHp;
  }
  console.log([n, cls, (time / SEEDS).toFixed(0), par, (lost / SEEDS).toFixed(2), most, (kills / SEEDS).toFixed(0), (cpu / frames).toFixed(3)].join('\t'));
}
