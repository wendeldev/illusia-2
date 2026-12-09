// Teste do mundo procedural (npm run test:world), roda no Node sem navegador.
//
// Para cada fase da campanha (as 10 regiões) e para a vila:
//  1. gera o plano do Procedural World Manager e valida todas as regras (nada flutuando, atravessando plataformas,
//     dentro de construções/rio/lagos, encavalado; chão conectado; sem colisão invisível; sem saltos de profundidade);
//  2. confere a determinação: a mesma semente gera exatamente o mesmo plano;
//  3. confere que outra semente do mundo muda a composição mas mantém a identidade da região
//     (só peças do perfil daquela região);
//  4. mede o tempo de geração de um setor (o jogo gera setores durante a partida).
import { CAMPAIGN, REGIONS } from '../../src/data/campaign';
import { STAGES } from '../../src/data/stages';
import { ProceduralWorldManager, WORLD, type WorldInput } from '../../src/game/procgen/manager';
import { profileOf } from '../../src/game/procgen/profiles';
import { validateWorld } from '../../src/game/procgen/validate';
import type { StageDef } from '../../src/types';

let fails = 0;
const fail = (s: string) => { fails++; console.log('  ✗ ' + s); };

const inputOf = (s: StageDef, seed = s.seed ?? s.index ?? 1): WorldInput => ({
  stageId: s.id, seed, env: s.env ?? s.theme, mood: s.mood ?? 'day', width: s.width,
  terrain: { ground: s.terrain?.ground ?? [{ x0: 0, x1: s.width, y: 420 }], platforms: s.terrain?.platforms ?? [], water: s.terrain?.water },
});

const snapshot = (inp: WorldInput) => {
  const p = WORLD.plan(inp);
  const sec: unknown[] = [];
  for (let i = p.sectorRange[0]; i <= p.sectorRange[1]; i++) sec.push(p.sector(i));
  return JSON.stringify({ far: p.far, l: p.landmarks, c: p.clouds, w: p.waterfalls, r: p.river, f: p.fogBanks, sec });
};

console.log(`Regiões: ${REGIONS.length} (${REGIONS.map((r) => r.name).join(', ')})`);
if (REGIONS.length !== 10) fail('esperava 10 regiões');
if (!REGIONS.some((r) => r.theme === 'undead')) fail('falta o Reino dos Mortos');

const stages = [STAGES.find((s) => s.id === 'lumen')!, ...CAMPAIGN];
const totals = { props: 0, ground: 0, under: 0, lights: 0, landmarks: 0, sectors: 0 };
let maxRep = 0, maxJump = 0, worstMs = 0;
for (const s of stages) {
  const inp = inputOf(s);
  const plan = WORLD.plan(inp);
  const rep = validateWorld(plan, inp);
  for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += rep[k];
  maxRep = Math.max(maxRep, rep.repetition); maxJump = Math.max(maxJump, rep.depthJump);
  if (rep.issues.length) { fail(`${s.name}: ${rep.issues.length} problema(s)`); for (const i of rep.issues.slice(0, 6)) console.log('      ' + i); }
  // tempo de geração de um setor novo (plano novo, sem cache)
  const fresh = WORLD.plan(inp);
  const t0 = performance.now();
  for (let i = 0; i < 4; i++) fresh.sector(i);
  worstMs = Math.max(worstMs, (performance.now() - t0) / 4);
}
console.log(`Fases validadas: ${stages.length} · setores ${totals.sectors} · peças ${totals.props} · detalhes do chão ${totals.ground} · embaixo das plataformas ${totals.under} · luzes ${totals.lights} · marcos ${totals.landmarks}`);
console.log(`Maior repetição num setor: ${(maxRep * 100).toFixed(0)}% · maior salto de profundidade: ×${maxJump.toFixed(2)} · pior setor: ${worstMs.toFixed(2)} ms`);
if (maxRep > 0.75) fail('repetição excessiva de peças num setor');
if (worstMs > 8) fail('setor demora demais para gerar');

// determinação: mesma semente = mesmo mapa
for (const r of [0, 4, 9]) {
  const s = CAMPAIGN[r * 10 + 2];
  if (snapshot(inputOf(s)) !== snapshot(inputOf(s))) fail(`${s.name}: mesma semente gerou planos diferentes`);
}
console.log('Determinação: mesma semente → mesmo plano ✓');

// outra semente do mundo: terreno e composição mudam, a identidade da região fica
const other = new ProceduralWorldManager(777);
let changed = 0;
for (let r = 0; r < REGIONS.length; r++) {
  const s = CAMPAIGN[r * 10 + 3];
  const n = s.index!;
  const t2 = other.terrain({ n, width: s.width, theme: s.theme, chestTier: 1 });
  const inp2: WorldInput = { ...inputOf(s, other.stageSeed(n)), terrain: { ground: t2.ground, platforms: t2.platforms ?? [], water: t2.water } };
  if (snapshot(inp2) !== snapshot(inputOf(s))) changed++;
  const plan2 = other.plan(inp2);
  const rep2 = validateWorld(plan2, inp2);
  if (rep2.issues.length) { fail(`${s.name} (semente 777): ${rep2.issues.length} problema(s)`); for (const i of rep2.issues.slice(0, 4)) console.log('      ' + i); }
  const P = profileOf(s.theme);
  const allowed = new Set([...P.flora.list.map((f) => f.type), ...P.ground.list.map((f) => f.type), ...P.under, ...P.landmarks.list.map((l) => l.type), 'float_isle']);
  for (let i = plan2.sectorRange[0]; i <= plan2.sectorRange[1]; i++) {
    const sp = plan2.sector(i);
    for (const p of [...sp.props, ...sp.ground, ...sp.under]) if (!allowed.has(p.type)) { fail(`${s.name}: peça ${p.type} fora da identidade da região`); break; }
  }
}
if (changed !== REGIONS.length) fail(`semente nova mudou só ${changed}/${REGIONS.length} regiões`);
console.log(`Semente nova (777): ${changed}/${REGIONS.length} regiões com composição nova, identidade mantida`);
// semente 0 mantém os mapas de sempre (fase n usa a semente n)
if (new ProceduralWorldManager(0).stageSeed(17) !== 17) fail('semente 0 deveria manter os mapas antigos');

console.log(fails ? `\n${fails} falha(s)` : '\nMundo procedural: tudo certo');
process.exit(fails ? 1 : 0);
