// Validação do mundo procedural: confere as regras do Procedural World Manager num plano já gerado.
//
// Usado pelos testes (npm run test:world) em todas as regiões e em várias sementes, e pelo ambiente de teste 3D.
// Cada problema vira uma linha legível; um plano bom não tem nenhum.
import type { TerrainSeg } from '../../types';
import { segY } from '../terrain';
import { GROUND_DEPTH, PLAT_DEPTH, PLAT_THICK, type PropInst, type WorldInput, type WorldPlan } from './manager';
import { KIT_SIZE } from './profiles';

export interface WorldReport {
  issues: string[];
  sectors: number;
  props: number;
  ground: number;
  under: number;
  lights: number;
  landmarks: number;
  /** maior razão entre distâncias de camadas vizinhas do fundo (mudança brusca de profundidade se > 3,2) */
  depthJump: number;
  /** maior fração de peças do mesmo tipo num setor (repetição) */
  repetition: number;
}

const box = (p: PropInst) => {
  const [w, h, d] = KIT_SIZE[p.type];
  const hw = (w * p.s) / 2, hd = (d * p.s) / 2, hh = h * p.s;
  return { x0: p.x - hw, x1: p.x + hw, z0: p.z + hd, z1: p.z - hd, top: p.hang ? p.y : p.y - hh, bottom: p.hang ? p.y + hh : p.y };
};

export function validateWorld(plan: WorldPlan, input: WorldInput): WorldReport {
  const issues: string[] = [];
  const t = input.terrain;
  const say = (s: string) => { if (issues.length < 60) issues.push(s); };
  let props = 0, ground = 0, under = 0, lights = 0, sectors = 0, repetition = 0;

  // terreno conectado: chão contínuo de 0 até a largura, sem buracos nem trechos vazios
  const g = [...t.ground].sort((a, b) => a.x0 - b.x0);
  if (!g.length || g[0].x0 > 0.5) say('chão não começa em x=0');
  for (let i = 1; i < g.length; i++) if (Math.abs(g[i].x0 - g[i - 1].x1) > 0.5) say(`buraco no chão entre ${g[i - 1].x1} e ${g[i].x0}`);
  if (g.length && g[g.length - 1].x1 < input.width - 0.5) say('chão não chega ao fim da fase');
  // colisão visível: toda superfície com colisão tem largura (vira bloco 3D); nada de colisão invisível
  for (const s of [...t.ground, ...t.platforms]) if (!(s.x1 > s.x0)) say(`superfície sem largura em ${s.x0}`);

  const solids: { x0: number; x1: number; z0: number; z1: number; top: (x: number) => number; bottom: (x: number) => number; what: string }[] = [];
  for (const s of t.ground) solids.push({ x0: s.x0, x1: s.x1, z0: 0, z1: -GROUND_DEPTH, top: () => s.y, bottom: () => 1e9, what: 'bloco do chão' });
  // plataforma: o volume acompanha a rampa (topo e fundo inclinados)
  const at = (p: TerrainSeg, x: number) => segY(p, Math.max(p.x0, Math.min(p.x1, x)));
  for (const p of t.platforms) solids.push({ x0: p.x0, x1: p.x1, z0: 0, z1: -PLAT_DEPTH, top: (x) => at(p, x) - 10, bottom: (x) => at(p, x) - 10 + PLAT_THICK, what: 'plataforma' });
  const hits = (b: ReturnType<typeof box>, ignoreGroundTop = false) => {
    for (const s of solids) {
      if (b.x1 <= s.x0 + 0.5 || b.x0 >= s.x1 - 0.5 || b.z1 >= s.z0 - 0.5 || b.z0 <= s.z1 + 0.5) continue;
      const top = Math.min(s.top(b.x0), s.top(b.x1), s.top((b.x0 + b.x1) / 2));
      if (ignoreGroundTop && s.what === 'bloco do chão') {
        // peça apoiada no topo do bloco: só é problema se entrar no bloco (base abaixo do topo além de uns px)
        if (b.bottom > top + 6) return s.what;
        continue;
      }
      const bottom = Math.max(s.bottom(b.x0), s.bottom(b.x1));
      if (b.bottom > top + 1 && b.top < bottom) return s.what;
    }
    return null;
  };

  const [a, b] = plan.sectorRange;
  for (let i = a; i <= b; i++) {
    const sp = plan.sector(i);
    sectors++;
    const counts = new Map<string, number>();
    // B: apoiado no chão ao longe, fora do rio, sem encavalar
    for (let k = 0; k < sp.props.length; k++) {
      const p = sp.props[k];
      props++;
      counts.set(p.type, (counts.get(p.type) ?? 0) + 1);
      if (!plan.profile.void) {
        // apoio: o chão sob a base (centro e beiradas) não pode ficar abaixo dela; e não pode afundar demais
        const rad = Math.max(KIT_SIZE[p.type][0], KIT_SIZE[p.type][2]) * p.s * 0.45;
        const fy = Math.max(plan.floorY(p.x, p.z), plan.floorY(p.x - rad * 0.6, p.z), plan.floorY(p.x + rad * 0.6, p.z));
        if (p.y < fy - 0.5) say(`${p.type} flutuando em x=${p.x | 0} z=${p.z | 0} (${(fy - p.y).toFixed(1)} px)`);
        if (p.y > plan.floorY(p.x, p.z) + 6 + rad * 0.4) say(`${p.type} enterrado em x=${p.x | 0} z=${p.z | 0}`);
      }
      if (p.z > -GROUND_DEPTH - 4) say(`${p.type} do plano intermediário dentro do chão jogável (z=${p.z | 0})`);
      const bx = box(p);
      if (plan.river && bx.z1 < plan.river.z0 && bx.z0 > plan.river.z1 && p.type !== 'float_isle') say(`${p.type} dentro do rio em x=${p.x | 0}`);
      for (const l of plan.landmarks) {
        const lb = box(l);
        if (bx.x1 > lb.x0 && bx.x0 < lb.x1 && bx.z1 < lb.z0 && bx.z0 > lb.z1) say(`${p.type} dentro de ${l.type} em x=${p.x | 0}`);
      }
      if (p.x - 0.01 < sp.x0 || p.x + 0.01 > sp.x1) say(`${p.type} fora do setor ${i}`);
    }
    // pares encavalados (mesma faixa), só entre peças do chão ao longe
    for (let k = 0; k < sp.props.length; k++) for (let j = k + 1; j < sp.props.length; j++) {
      const p = sp.props[k], q = sp.props[j];
      if (plan.profile.void) break;
      const rp = Math.max(KIT_SIZE[p.type][0], KIT_SIZE[p.type][2]) * p.s * 0.45, rq = Math.max(KIT_SIZE[q.type][0], KIT_SIZE[q.type][2]) * q.s * 0.45;
      const dx = p.x - q.x, dz = (p.z - q.z) * 0.8;
      if (dx * dx + dz * dz < (rp + rq) * (rp + rq) * 0.5) say(`${p.type} encavalado com ${q.type} em x=${p.x | 0}`);
    }
    for (const c of counts.values()) if (sp.props.length >= 8) repetition = Math.max(repetition, c / sp.props.length);
    // C: detalhes no topo dos blocos
    for (const p of sp.ground) {
      ground++;
      const seg = groundSeg(t.ground, p.x);
      if (!seg || Math.abs(p.y - 1 - seg.y) > 0.01) say(`${p.type} do chão fora do topo em x=${p.x | 0}`);
      if (p.z > -8 || p.z < -GROUND_DEPTH) say(`${p.type} do chão fora da faixa de profundidade (z=${p.z | 0})`);
      if ((t.water ?? []).some((w) => p.x > w.x0 && p.x < w.x1)) say(`${p.type} dentro do lago em x=${p.x | 0}`);
      const what = hits(box(p), true);
      if (what) say(`${p.type} do chão atravessa ${what} em x=${p.x | 0}`);
    }
    // C: embaixo das plataformas
    for (const p of sp.under) {
      under++;
      const host = t.platforms.find((q) => p.x >= q.x0 && p.x <= q.x1 && Math.abs(segY(q, p.x) - 10 + PLAT_THICK - 3 - p.y) < 0.5);
      if (!host) say(`${p.type} pendurado sem plataforma em x=${p.x | 0}`);
      if (p.z > 0 || p.z < -PLAT_DEPTH) say(`${p.type} pendurado fora da plataforma (z=${p.z | 0})`);
      const gy = groundSeg(t.ground, p.x)?.y ?? 420;
      if (box(p).bottom > gy - 60) say(`${p.type} pendurado baixo demais em x=${p.x | 0}`);
    }
    lights += sp.lights.length;
  }
  // marcos: apoiados (ou ilhas no ar) e sem encavalar
  for (let i = 0; i < plan.landmarks.length; i++) {
    const l = plan.landmarks[i];
    if (!plan.profile.void && l.type !== 'float_isle') {
      const fy = plan.floorY(l.x, l.z);
      if (l.y < fy - 1) say(`${l.type} flutuando em x=${l.x | 0}`);
    }
    for (let j = i + 1; j < plan.landmarks.length; j++) {
      const p = box(l), q = box(plan.landmarks[j]);
      if (p.x1 > q.x0 && p.x0 < q.x1 && p.z1 < q.z0 && p.z0 > q.z1) say(`${l.type} encavalado com ${plan.landmarks[j].type}`);
    }
  }
  // profundidade: camadas do fundo em ordem, sem saltos bruscos
  const D = 494.5;
  const dists = [GROUND_DEPTH, 250, 720, 1500, ...plan.far.map((f) => -f.z), ...plan.landmarks.map((l) => -l.z)].map((z) => z + D).sort((p, q) => p - q);
  let depthJump = 1;
  for (let i = 1; i < dists.length; i++) depthJump = Math.max(depthJump, dists[i] / dists[i - 1]);
  if (depthJump > 3.2) say(`mudança brusca de profundidade no fundo (×${depthJump.toFixed(2)})`);
  return { issues, sectors, props, ground, under, lights, landmarks: plan.landmarks.length, depthJump, repetition };
}

function groundSeg(ground: TerrainSeg[], x: number): TerrainSeg | undefined {
  return ground.find((g) => x >= g.x0 && x < g.x1);
}
