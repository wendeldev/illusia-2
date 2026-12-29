// Testes de regressão dos bugs corrigidos (docs/BUGS.md). Rodam o jogo de verdade no Node:
//   npm run test:bugs
import { canvas, fakeCtx, fire, key, seedRandom, store, tap } from './harness';
import { Input } from '../../src/engine/input';
import { Game } from '../../src/game/game';
import { AdaptiveResolution, internalRatio, qualitySettings } from '../../src/engine/render3d/quality';
import { ENEMIES, EQUIPMENT, getEnemy, getItem, getStage, QUESTS, STAGES } from '../../src/data';
import { bagItem } from '../../src/data/items';
import { TRACKS } from '../../src/data/music';
import { rollChest, rollEnemyDrops } from '../../src/game/loot';
import { fitForClass } from '../../src/game/wear';
import { STARTER_WEAPON, usableBy } from '../../src/data/gear';
import { dollLook } from '../../src/game/art/layers';
import { loadProgress, newProgress, type Progress } from '../../src/game/progress';
import { computeStats } from '../../src/game/stats';
import { World, type Enemy } from '../../src/game/world';
import { newMind, smarts, tactics, unlocked } from '../../src/game/enemy-ai';
import { REGIONS } from '../../src/data/campaign';
import type { EnemyDef } from '../../src/types';

const DT = 1 / 60, SAVE = 'lumen-save-v1';
let failed = 0;
const only = process.argv[2];
function test(name: string, fn: () => void): void {
  if (only && !name.includes(only)) return;
  seedRandom(7);
  store.clear();
  try { fn(); console.log('OK     ' + name); } catch (e) { failed++; console.log('FALHOU ' + name + '\n         ' + (e as Error).message.split('\n')[0]); }
}
function ok(cond: unknown, msg: string): void { if (!cond) throw new Error(msg); }

function game(save?: Partial<Progress>): Game {
  if (save) store.set(SAVE, JSON.stringify({ ...newProgress(), classId: 'warrior', ...save }));
  const g = new Game(new Input(canvas, (x, y) => ({ x, y })));
  if (!g.progress.classId) g.chooseClass('warrior');
  g.ui.close();
  return g;
}
const run = (g: Game, secs: number) => { for (let t = 0; t < secs; t += DT) g.update(DT); };
function go(g: Game, id: string): World { g.travel(id); g.update(DT); return g.world; }
type Spawner = { spawnEnemy(def: EnemyDef, x: number, y: number, facing: number, summoned?: boolean): Enemy };
const spawn = (w: World, id: string, x: number, y: number) => (w as unknown as Spawner).spawnEnemy(getEnemy(id), x, y, -1, true);
const saved = () => JSON.parse(store.get(SAVE) ?? 'null') as Progress;

test('menu aberto pausa o mundo: inimigo não anda nem bate', () => {
  const g = game(); const w = go(g, 's01');
  const e = spawn(w, 'shadow_wolf', w.player.x + 60, 420);
  run(g, 0.2);
  g.ui.openBag();
  const hp = w.player.hp, x = e.x;
  run(g, 8);
  ok(w.player.hp === hp, `perdeu ${Math.round(hp - w.player.hp)} de vida com a bolsa aberta`);
  ok(e.x === x, 'o inimigo andou com a bolsa aberta');
});

test('tirar e pôr a mesma peça não cura', () => {
  const g = game({ level: 20, owned: ['training_sword', 'ar_warrior_armor_3', 'ar_warrior_cape_3'], equipped: { weapon: 'training_sword', armor: 'ar_warrior_armor_3', cape: 'ar_warrior_cape_3' } });
  const p = g.world.player;
  p.hp = p.maxHp * 0.2; p.mp = p.maxMp * 0.2;
  const hp = p.hp, mp = p.mp;
  for (let i = 0; i < 10; i++) { g.unequip('armor'); g.equip('ar_warrior_armor_3'); g.unequip('cape'); g.equip('ar_warrior_cape_3'); }
  ok(p.hp <= hp + 1, `vida foi de ${Math.round(hp)} para ${Math.round(p.hp)}`);
  ok(p.mp <= mp + 1, `MP foi de ${Math.round(mp)} para ${Math.round(p.mp)}`);
});

test('peça melhor ainda aumenta a vida na mesma proporção', () => {
  const g = game({ level: 20, owned: ['training_sword', 'ar_warrior_armor_3'] });
  const p = g.world.player;
  g.equip('ar_warrior_armor_3');
  ok(Math.abs(p.hp - p.maxHp) < 1, 'com a vida cheia, continua cheia');
});

test('um campo inválido no save não apaga o resto', () => {
  const good = { ...newProgress(), classId: 'mage', level: 42, gold: 9999, cleared: ['s01', 's02'] } as unknown as Record<string, unknown>;
  for (const [k, v] of [['cleared', null], ['owned', null], ['equipped', null], ['quests', null], ['stars', null], ['bag', 'x'], ['owned', [null, 3, 'training_sword']], ['goals', 5], ['upgrades', 7], ['skillSlots', 3]] as const) {
    store.set(SAVE, JSON.stringify({ ...good, [k]: v }));
    const p = loadProgress();
    ok(p.level === 42 && p.gold === 9999 && p.classId === 'mage', `campo ${k} = ${JSON.stringify(v)} zerou o progresso (nível ${p.level})`);
    computeStats(p);
    const g = game(); run(g, 0.1); g.ui.render(fakeCtx());
  }
});

test('números inválidos no save viram valores válidos', () => {
  store.set(SAVE, JSON.stringify({ ...newProgress(), classId: 'mage', level: null, exp: 'abc', gold: -50, gems: null, bag: { pot_hp: -3, pot_mp: null } }));
  const p = loadProgress();
  ok(p.level >= 1 && p.exp === 0 && p.gold === 0 && p.gems === 0, `nível ${p.level} exp ${p.exp} ouro ${p.gold} gemas ${p.gems}`);
  ok(!(p.bag.pot_hp < 0) && Number.isFinite(p.bag.pot_mp ?? 0), 'bolsa com quantidade inválida');
});

test('save ilegível é guardado numa cópia, não destruído', () => {
  store.set(SAVE, '{"level":42,"gold":99');
  const g = game();
  g.save();
  ok([...store.entries()].some(([k, v]) => k !== SAVE && v.includes('"level":42')), 'o texto original do save sumiu');
});

test('pulo apertado durante o congelamento do golpe não se perde', () => {
  const g = game(); const w = go(g, 's01');
  run(g, 0.1);
  (w as unknown as { hitStop: number }).hitStop = 0.05;
  tap('Space');
  let up = false;
  for (let i = 0; i < 12; i++) { g.update(DT); if (w.player.vy < 0) up = true; }
  ok(up, 'o personagem não pulou');
});

test('Prisma (gema arco-íris) vale 5 gemas', () => {
  const g = game();
  g.applyDrop({ kind: 'bag', id: 'gem_rainbow', n: 1 }, true);
  ok(g.progress.gems === 5, `gemas: ${g.progress.gems}`);
  const old = game({ gems: 1, bag: { gem_rainbow: 2 } });
  ok(old.progress.gems === 11 && !old.progress.bag.gem_rainbow, `save antigo com 2 Prismas: ${old.progress.gems} gemas`);
});

test('Passe de Evento e Passe VIP já ativos não são gastos de novo', () => {
  const g = game({ bag: { t_key: 2, t_vip: 2 } });
  for (const id of ['t_key', 't_key', 't_vip', 't_vip']) g.useBagItem(id);
  ok(g.progress.bag.t_key === 1 && g.progress.bag.t_vip === 1, `sobrou ${g.progress.bag.t_key} e ${g.progress.bag.t_vip}`);
});

test('item pego do chão é salvo na hora', () => {
  const g = game(); const w = go(g, 's01');
  (w as unknown as { spawnPickup(d: unknown, x: number, y: number): void }).spawnPickup({ kind: 'gear', id: 'cs_ovelha' }, w.player.x + 20, 400);
  run(g, 3);
  ok(g.progress.owned.includes('cs_ovelha'), 'o item não foi pego');
  ok(saved().owned.includes('cs_ovelha'), 'o item não está no save: fechar o app perderia');
});

test('app indo para segundo plano salva o jogo', () => {
  const g = game();
  g.progress.gold = 12345;
  (document as unknown as { visibilityState: string; hidden: boolean }).visibilityState = 'hidden';
  (document as unknown as { hidden: boolean }).hidden = true;
  fire('visibilitychange');
  (document as unknown as { visibilityState: string; hidden: boolean }).visibilityState = 'visible';
  (document as unknown as { hidden: boolean }).hidden = false;
  ok(saved()?.gold === 12345, 'não salvou');
});

test('app em segundo plano com o dedo no botão: o botão não fica preso', () => {
  const g = game();
  g.input.buttons = [{ action: 'attack', x: 800, y: 400, r: 30, label: '' } as unknown as (typeof g.input.buttons)[number]];
  g.input.buttonsEnabled = true;
  fire('pointerdown', { pointerType: 'touch', pointerId: 7, clientX: 800, clientY: 400, preventDefault: () => {} });
  ok(g.input.held('attack'), 'o toque não apertou o botão');
  fire('blur');
  ok(!g.input.held('attack'), 'o botão continuou apertado');
});

test('imagem nítida no celular: resolução interna sai dos pixels reais da tela', () => {
  const w = window as unknown as { devicePixelRatio: number };
  const old = w.devicePixelRatio;
  try {
    for (const tier of ['low', 'medium', 'high'] as const) for (const [cw, ch, dpr] of [[861, 280, 3], [904, 407, 3], [844, 390, 3], [1280, 800, 2]]) {
      w.devicePixelRatio = dpr;
      const p = { android: true, ios: false, touch: true, tablet: ch >= 600, memory: 4, cores: 8, dpr, tier };
      const q = qualitySettings(tier, p), r = internalRatio(q, p, cw, ch);
      ok(r >= q.maxPixelRatio && r <= dpr, `${tier} ${cw}x${ch}: razão ${r}`);
      ok(ch * r >= 550, `${tier} ${cw}x${ch}: só ${Math.round(ch * r)} linhas para ${ch * dpr} da tela`);
    }
  } finally { w.devicePixelRatio = old; }
});

/** Roda a resolução adaptável por `secs` segundos com um fps que depende da escala. */
function adapt(a: AdaptiveResolution, clock: { t: number }, secs: number, fps: (scale: number) => number): number {
  const end = clock.t + secs * 1000;
  let sharp = 0, n = 0;
  while (clock.t < end) { clock.t += 1000 / fps(a.scale); a.tick(clock.t); n++; if (a.scale >= 0.99) sharp++; }
  return sharp / n;
}

test('fps preso a 30 (economia de bateria, processador): a imagem não fica borrada à toa', () => {
  const a = new AdaptiveResolution(0.3), c = { t: 1 };
  const sharp = adapt(a, c, 300, () => 30);
  ok(sharp > 0.85, `nítida em só ${Math.round(sharp * 100)}% do tempo`);
});

test('placa de vídeo lenta: a resolução ainda desce, mesmo trocando de fase no meio da medida', () => {
  const gpu = (k: number) => (s: number) => Math.min(60, k / (s * s));
  const a = new AdaptiveResolution(0.3), c = { t: 1 };
  adapt(a, c, 60, gpu(15));
  ok(a.scale < 0.65, `escala ${a.scale}`);
  const b = new AdaptiveResolution(0.3), d = { t: 1 };
  adapt(b, d, 3, gpu(40));
  adapt(b, d, 60, gpu(12));
  ok(b.scale < 0.65, `trocando de fase: escala ${b.scale}`);
});

test('↑ e E no mesmo quadro não pulam uma fase do evento', () => {
  const g = game({ level: 30, bag: { tk_legend: 1 } });
  g.startEvent('valkyrie', 0); g.update(DT);
  const w = g.world;
  w.cleared = true; w.player.x = w.stage.width - 60;
  g.update(DT);
  key('KeyW'); key('KeyE');
  g.update(DT);
  key('KeyW', false); key('KeyE', false);
  ok(g.eventRun?.phase === 2, `foi para a fase ${g.eventRun?.phase}`);
});

test('traje do Guerreiro não dá bônus para outra classe', () => {
  const base = { level: 10, classId: 'mage', owned: ['wp_staff_0', 'cs_ovelha'], equipped: { weapon: 'wp_staff_0' } };
  const a = computeStats({ ...newProgress(), ...base }), b = computeStats({ ...newProgress(), ...base, equipped: { weapon: 'wp_staff_0', costume: 'cs_ovelha' } });
  ok(a.atk === b.atk && a.def === b.def && a.maxHp === b.maxHp, `Maga com traje: vida ${a.maxHp} → ${b.maxHp}`);
});

test('subir de nível depois de morrer não enche a vida do derrotado', () => {
  const g = game(); const w = go(g, 's01');
  w.player.dead = true; w.player.hp = 0; w.player.deadTimer = 1;
  w.gainExp(5000);
  ok(w.player.hp === 0, `morto com ${w.player.hp} de vida`);
});

test('botão ☰ do celular/PC aparece e abre o menu; 🎒 abre a bolsa', () => {
  const g = game();
  g.update(DT);
  const drawn: string[] = [];
  const ctx = fakeCtx();
  (ctx as unknown as Record<string, unknown>).fillText = (s: string) => { drawn.push(s); };
  g.ui.render(ctx);
  ok(drawn.includes('☰'), '☰ não é desenhado');
  const input = (g.ui as unknown as { input: Input }).input;
  const at = (a: string) => { const b = input.buttons.find((q) => q.action === a)!; input.taps = [{ x: b.x, y: b.y }]; g.update(DT); const k = g.ui.modal?.kind; g.ui.close(); g.ui.render(ctx); return k; };
  const menu = at('menu'), bag = at('bag');
  ok(menu === 'menu' && bag === 'bag', `☰ abre ${menu}, 🎒 abre ${bag}`);
});

test('inimigos não são empurrados para dentro dos blocos de pedra', () => {
  const g = game(); const w = go(g, 's06'); // bloco de 1775 a 2007
  w.player.x = 1500;
  const list = Array.from({ length: 6 }, (_, i) => spawn(w, 'moss_slime', 2012 + i, 420));
  for (let i = 0; i < 30; i++) {
    g.update(DT);
    for (const e of list) ok(e.y <= w.terrain.groundAt(e.x) + 8, `lodo em ${e.x.toFixed(0)},${e.y.toFixed(0)} dentro do bloco (topo ${w.terrain.groundAt(e.x)})`);
  }
});

for (const [stage, id, x, y, cam] of [['s06', 'moss_slime', 2030, 420, 1458], ['s06', 'moss_slime', 2030, 372, 1458], ['s26', 'rust_golem', 2040, 420, 1457], ['s81', 'cloud_slime', 1640, 372, 936], ['s81', 'cloud_slime', 1700, 420, 936], ['s40', 'sand_slime', 2070, 420, 1414]] as const) {
  test(`onda: ${id} atrás do bloco em ${stage} (y ${y}) alcança a tela`, () => {
    const g = game(); const w = go(g, stage);
    const lim = stage === 's81' ? 1576 : cam + 492;
    w.player.x = lim - 40; w.player.y = w.terrain.groundAt(w.player.x);
    w.camX = cam; w.waveActive = true;
    const e = spawn(w, id, x, y);
    let t = 0;
    for (; t < 40 && e.x > lim + 20; t += DT) { w.player.hp = w.player.maxHp; w.player.x = Math.min(lim - 16, Math.max(cam + 16, w.player.x)); w.camX = cam; g.update(DT); }
    ok(e.x <= lim + 20, `depois de 40 s continua em ${e.x.toFixed(0)},${e.y.toFixed(0)}, fora da tela (até ${lim})`);
  });
}

test('peças equipadas aparecem no Guerreiro; entre traje e peças vale o último equipado', () => {
  const pieces = { armor: 'ar_warrior_armor_4', gloves: 'iron_gauntlets', pants: 'ar_warrior_pants_2', boots: 'leather_boots', cape: 'ar_warrior_cape_3', helmet: 'cloth_hood' };
  const owned = ['training_sword', 'cs_principe', ...Object.values(pieces)];
  const g = game({ owned, equipped: { weapon: 'training_sword', costume: 'cs_principe', ...pieces } });
  const look = () => dollLook(g.progress);
  const L = look();
  ok(L.armor && L.arms && L.pants && L.boots && L.cape && L.hood === 'cloth_hood', `faltam peças: ${JSON.stringify(L)}`);
  ok(!L.costume, 'save antigo com peças e traje deve mostrar as peças');
  g.equip('cs_principe'); ok(look().costume, 'equipar o traje mostra o traje');
  ok(saved().costumeOn === true && loadProgress().costumeOn === true, 'a escolha fica salva');
  g.equip('cloth_hood'); ok(!look().costume, 'equipar uma peça volta a mostrar as peças');
  for (const s of ['armor', 'gloves', 'pants', 'boots', 'cape', 'helmet'] as const) g.unequip(s);
  ok(look().costume, 'só com o traje, ele aparece');
});

test('todo item que a classe veste muda o personagem, e cada um do seu jeito', () => {
  for (const cls of ['warrior', 'mage', 'assassin']) {
    const look = (id?: string) => {
      const p = newProgress(); p.classId = cls; p.equipped = { weapon: STARTER_WEAPON[cls] };
      if (id) p.equipped[getItem(id).slot] = id;
      return JSON.stringify(dollLook(p));
    };
    const base = look(), seen = new Map<string, string>();
    for (const e of EQUIPMENT) {
      if (!usableBy(e, cls) || e.id === STARTER_WEAPON[cls]) continue;
      const l = look(e.id);
      ok(l !== base, `${cls}: ${e.id} não aparece`);
      ok(!seen.has(l), `${cls}: ${e.id} fica igual a ${seen.get(l)}`);
      seen.set(l, e.id);
    }
  }
});

test('só cai e só se ganha item que a classe pode equipar', () => {
  for (const cls of ['warrior', 'mage', 'assassin']) {
    const p = newProgress(); p.classId = cls;
    let gear = 0;
    for (let i = 0; i < 1500; i++) {
      const lv = 1 + (i % 110);
      for (const d of [...rollEnemyDrops(getEnemy(['moss_guardian', 'alpha_wolf', 'ancient_lich'][i % 3]), lv, 1.5, true, p, 0), ...rollChest(i % 7, lv, cls)])
        if (d.kind === 'gear') { gear++; ok(usableBy(getItem(d.id), cls), `${cls} recebeu ${d.id}`); }
    }
    ok(gear > 500, `poucos equipamentos: ${gear}`);
    for (const e of ENEMIES) for (const d of e.drops ?? []) { const id = fitForClass(d.itemId, cls); ok(id && usableBy(getItem(id), cls), `${cls}: ${d.itemId} de ${e.id}`); }
    for (const q of QUESTS) if (q.reward.item) { const id = fitForClass(q.reward.item, cls); ok(id && usableBy(getItem(id), cls), `${cls}: missão ${q.id}`); }
  }
});

test('dados: toda fase tem música e todo item sorteado existe', () => {
  for (const s of STAGES) ok(TRACKS[s.theme], `sem música: ${s.theme}`);
  const p = newProgress(); p.classId = 'mage';
  const ids = ['moss_slime', 'alpha_wolf', 'moss_guardian', 'ancient_lich'];
  for (let i = 0; i < 4000; i++) {
    const lv = 1 + (i % 110);
    for (const d of [...rollEnemyDrops(getEnemy(ids[i % 4]), lv, 1.5, true, p, 0), ...rollChest(i % 7, lv, 'mage')]) {
      if (d.kind === 'bag') ok(bagItem(d.id), `item inexistente ${d.id}`);
      if (d.kind === 'gear') getItem(d.id);
      if ('amount' in d) ok(d.amount > 0 && Number.isInteger(d.amount), `quantia ${d.amount}`);
    }
  }
  ok(getStage('s100').portals.length === 2, 's100');
});

// ── inteligência dos inimigos ──

/** Coloca um inimigo com a esperteza dada perto do jogador, com a luta já valendo. */
function foe(w: World, id: string, dx: number, iq: number): Enemy {
  const e = spawn(w, id, w.player.x + dx, w.terrain.groundAt(w.player.x + dx));
  e.mind = newMind(iq);
  e.mind.dodgeCd = 0;
  return e;
}

test('IA: a esperteza cresce com a fase e o chefe final é o mais esperto', () => {
  const lvls = [1, 10, 30, 60, 102].map((l) => smarts(l, getEnemy('shadow_wolf')));
  ok(lvls.every((v, i) => !i || v > lvls[i - 1]), `não cresce: ${lvls}`);
  ok(smarts(12, getEnemy('moss_guardian')) > smarts(12, getEnemy('shadow_wolf')), 'chefe igual ao comum');
  ok(tactics(1).combo > tactics(0.15).combo && tactics(1).dodge > tactics(0.15).dodge, 'táticas não mudam');
});

test('IA: inimigo esperto desvia mais que o do começo', () => {
  const count = (iq: number) => {
    let n = 0;
    for (let k = 0; k < 60; k++) {
      const g = game(); const w = go(g, 's01');
      const e = foe(w, 'shadow_wolf', 85, iq); e.abilityCd = e.abilityCd.map(() => 99);
      run(g, 0.1); w.player.facing = 1; tap('KeyJ');
      for (let t = 0; t < 0.5; t += DT) { g.update(DT); if (e.state === 'dodge') { n++; break; } }
    }
    return n;
  };
  const low = count(0.15), high = count(1);
  ok(high >= low * 2 && high > 15, `desvios: ${low} no começo, ${high} no fim`);
});

test('IA: a defesa segura o golpe leve de frente, não o pesado nem o das costas', () => {
  const g = game(); const w = go(g, 's01');
  const e = foe(w, 'rust_golem', 60, 1); e.facing = -1;
  e.state = 'guard'; ok(w.ai.guardMul(e, 60, false) < 0.5, 'golpe leve passou');
  ok(w.ai.guardMul(e, -60, false) === 1, 'defendeu pelas costas');
  ok(w.ai.guardMul(e, 200, true) > 0.5 && (e.state as string) === 'recover', 'golpe pesado não quebrou a defesa');
});

test('IA: nem todos atacam juntos, e os outros cercam pelos dois lados', () => {
  const g = game({ level: 60 }); const w = go(g, 's35');
  for (let i = 0; i < 7; i++) foe(w, 'dune_hound', 90 + i * 25, 0.6);
  let left = false;
  for (let t = 0; t < 6; t += DT) {
    w.player.hp = w.player.maxHp; g.update(DT);
    const mobs = w.enemies.filter((e) => !e.dead);
    ok(mobs.filter((e) => e.mind.token).length <= tactics(0.7).attackers, 'atacantes demais');
    if (mobs.some((e) => e.x < w.player.x - 20)) left = true;
  }
  ok(left, 'ninguém deu a volta');
});

test('IA: todo golpe especial de todo inimigo executa e termina', () => {
  for (const def of ENEMIES) (def.abilities ?? []).forEach((a, i) => {
    const g = game({ level: 50 }); const w = go(g, 's01');
    const e = foe(w, def.id, 110, 1); e.phase = 3;
    e.state = 'ability'; e.ability = i; e.timer = 0.05; e.target = { x: w.player.x, y: w.player.y };
    e.mind.volley = a.kind === 'volley' ? a.count : 0;
    e.abilityCd = e.abilityCd.map(() => 99); let done = false;
    for (let t = 0; t < 5 && !done; t += DT) { w.player.hp = w.player.maxHp; w.player.invuln = 1; g.update(DT); done = e.state === 'recover' || e.state === 'chase'; }
    ok(done, `${def.id} travou em ${a.kind} (${e.state})`);
    ok(Number.isFinite(e.x) && Number.isFinite(e.y) && e.y <= w.terrain.groundAt(e.x) + 8, `${def.id} saiu do mapa em ${a.kind}`);
    g.world.render(fakeCtx());
  });
});

test('IA: pular desvia da onda no chão; parado leva dano', () => {
  const hit = (jump: boolean) => {
    const g = game({ level: 50 }); const w = go(g, 's01'); const p = w.player;
    run(g, 0.1); const hp = p.hp;
    w.ai.waves.push({ x: p.x + 60, y: p.y, dir: -1, speed: 210, left: 260, atk: 20, color: '#fff', hit: false, t: 0 });
    run(g, 0.1); if (jump) tap('Space'); run(g, 0.7);
    return p.hp < hp;
  };
  ok(hit(false) && !hit(true), 'a onda ignora o pulo ou não acerta');
});

test('IA: chefe guarda golpes para a 2ª e a 3ª fase', () => {
  for (const r of REGIONS) {
    const list = getEnemy(r.boss).abilities!;
    const n = [1, 2, 3].map((ph) => list.filter((a) => unlocked(a, 1, ph)).length);
    ok(n[0] < n[1] && n[1] < n[2], `${r.boss}: ${n}`);
  }
});

test('horda: grupos entram aos poucos, a tela não enche e a recompensa da onda não muda', () => {
  const g = game({ level: 80 }); const w = go(g, 's77');
  const wave = w.stage.waves.find((x) => (x.reserves?.length ?? 0) > 0)!;
  const cost = (gs: { enemyId: string; count: number }[]) => gs.reduce((a, x) => a + getEnemy(x.enemyId).exp * x.count, 0);
  const count = (gs: { count: number }[]) => gs.reduce((a, x) => a + x.count, 0);
  const total = count(wave.enemies) + wave.reserves!.reduce((a, x) => a + count(x), 0);
  w.stage = { ...w.stage, waves: [{ ...wave, triggerX: 0 }] };
  let most = 0, exp = 0; const seen = new Set<Enemy>();
  for (let t = 0; t < 60 && !w.cleared; t += DT) {
    w.player.hp = w.player.maxHp; g.update(DT);
    const alive = w.enemies.filter((e) => !e.dead); most = Math.max(most, alive.length);
    for (const e of alive) if (!seen.has(e)) { seen.add(e); exp += e.def.exp * e.rewardMul; }
    if (alive.length && Math.floor(t * 60) % 60 === 0) { alive[0].dead = true; alive[0].deadTimer = 0; }
  }
  ok(w.cleared && seen.size === total, `entraram ${seen.size} de ${total}`);
  ok(most <= Math.max(count(wave.enemies), 6), `${most} vivos ao mesmo tempo`);
  ok(Math.abs(exp - cost(wave.enemies)) < 1, `EXP ${exp} em vez de ${cost(wave.enemies)}`);
});

console.log(failed ? `\n${failed} teste(s) falharam` : '\nTodos os testes passaram');
process.exit(failed ? 1 : 0);
