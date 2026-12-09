// Ambiente de teste 3D do núcleo Babylon.js (abra o jogo com ?lab3d).
//
// Usa o mesmo núcleo do jogo (BabylonCore) para validar, num aparelho real (Android, tablet, PC):
// céu, chão, terreno 2.5D procedural, montanhas procedurais, árvores/pedras em GLB, luz do sol com sombras,
// neblina, água, e a resolução adaptável. Mostra fps, nível de qualidade e versão do WebGL.
//
// Controles: arrastar (dedo ou mouse) anda para os lados; arrastar na vertical gira a câmera em volta do
// cenário (mostra o volume 3D); pinça ou roda do mouse aproxima; botões na tela trocam a hora do dia.
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Scene } from '@babylonjs/core/scene';
import { spritesReady } from '../../sprites';
import { DIST } from '../state';
import { BabylonCore } from './core';
import type { ModelPlacement } from './models';
import { buildTerrain25D, createMountainRange, generateTerrain25D, seeded } from './terrain25d';

const WIDTH = 3600;
const BASE_Y = 300;
/** metros (modelos) → px lógicos do jogo */
const M = 30;

type Mood = 'day' | 'dusk' | 'night';
const MOODS: Record<Mood, { sky: [string, string, string]; fog: string; sun: string; sunI: number; amb: number }> = {
  day: { sky: ['#3d7fd6', '#7fb6ec', '#d8eefc'], fog: '#cfe6f8', sun: '#fff4e0', sunI: 0.75, amb: 0.62 },
  dusk: { sky: ['#3a3d78', '#c0687a', '#ffc58a'], fog: '#f0b58c', sun: '#ffb070', sunI: 0.7, amb: 0.5 },
  night: { sky: ['#070b1e', '#16224a', '#2c3c70'], fog: '#26345e', sun: '#8a9cff', sunI: 0.35, amb: 0.38 },
};

export interface Lab3D { core: BabylonCore; stats(): { fps: number; meshes: number; drawCalls: number; tier: string; webgl: number; scale: number } }

export async function startLab3D(canvas: HTMLCanvasElement): Promise<Lab3D> {
  canvas.style.display = 'block';
  const core = new BabylonCore(canvas, { sandbox: true });
  const { scene, camera, sun, ambient } = core;
  // pranchas do jogo (texturas dos blocos do terreno)
  while (!spritesReady()) await new Promise((r) => setTimeout(r, 50));

  // ── céu, neblina e luz ──
  const setMood = (m: Mood) => {
    const c = MOODS[m];
    core.setSky(...c.sky);
    scene.fogMode = Scene.FOGMODE_LINEAR;
    scene.fogColor = Color3.FromHexString(c.fog);
    scene.fogStart = DIST * 2.5;
    scene.fogEnd = DIST * 14;
    sun.diffuse = Color3.FromHexString(c.sun);
    sun.intensity = c.sunI;
    ambient.intensity = c.amb;
    ambient.groundColor = Color3.FromHexString(c.fog).scale(0.5);
  };
  setMood('day');
  sun.direction = new Vector3(0.45, -0.75, -0.5).normalize();

  // ── terreno 2.5D procedural (mesmo formato das fases) ──
  const t = generateTerrain25D(1234, WIDTH, { baseY: BASE_Y, lakes: 2 });
  const terrain = buildTerrain25D(scene, core.bank, t, 'forest', { maxLights: 5 });
  for (const m of terrain.root.getChildMeshes()) m.receiveShadows = !!core.shadows;

  // ── chão ao longe (gramado que vai até as montanhas) ──
  const floor = CreateGround('floor', { width: WIDTH + 6000, height: 3200, subdivisions: 1 }, scene);
  floor.position.set(WIDTH / 2, -BASE_Y - 30, -1700);
  const fm = new StandardMaterial('floorMat', scene);
  fm.diffuseColor = Color3.FromHexString('#4f8f3c');
  fm.specularColor = Color3.Black();
  floor.material = fm;
  floor.receiveShadows = !!core.shadows;
  floor.isPickable = false;
  floor.freezeWorldMatrix();

  // ── montanhas procedurais em três faixas de profundidade ──
  const ranges: [number, number, number, string][] = [[-900, 260, 11, '#5e7a5a'], [-1700, 420, 23, '#5b6478'], [-2800, 640, 37, '#6a7390']];
  for (const [z, h, seed, rock] of ranges) {
    createMountainRange(scene, { seed, x0: -2500, x1: WIDTH + 2500, baseY: -BASE_Y - 30, height: h, z, depth: h * 1.2, rock, segments: 140, name: 'mount' + seed });
  }

  // ── árvores, moitas e pedras em GLB ──
  const r = seeded(77);
  const base = './models/';
  const groundAt = (x: number) => t.ground.find((g) => x >= g.x0 && x < g.x1)?.y ?? BASE_Y;
  const inWater = (x: number) => (t.water ?? []).some((w) => x > w.x0 - 30 && x < w.x1 + 30);
  const place = (list: ModelPlacement[], url: string) => core.models.placeMany(url, list);
  const front: { pine: ModelPlacement[]; round: ModelPlacement[]; rock: ModelPlacement[]; bush: ModelPlacement[] } = { pine: [], round: [], rock: [], bush: [] };
  for (let x = 60; x < WIDTH; x += 70 + r() * 90) {
    if (inWater(x)) continue;
    // fileira em cima do chão do jogo, atrás do plano em que o herói anda (z negativo = para dentro da tela)
    const z = -30 - r() * 55, y = -groundAt(x);
    const k = r();
    const at: ModelPlacement = { x, y, z, scale: M * (0.7 + r() * 0.5), rotY: r() * Math.PI * 2 };
    if (k < 0.35) front.pine.push(at);
    else if (k < 0.6) front.round.push(at);
    else if (k < 0.8) front.bush.push({ ...at, scale: M * (0.8 + r() * 0.4) });
    else front.rock.push({ ...at, scale: M * (0.6 + r() * 0.5) });
  }
  // bosque ao fundo, no gramado
  const far: ModelPlacement[] = [];
  for (let i = 0; i < 90; i++) far.push({ x: -800 + r() * (WIDTH + 1600), y: -BASE_Y - 30, z: -250 - r() * 1100, scale: M * (1 + r() * 0.8), rotY: r() * 6.28, castShadow: false });
  const loaded = await Promise.allSettled([
    place(front.pine, base + 'tree_pine.glb'), place(front.round, base + 'tree_round.glb'),
    place(front.bush, base + 'bush.glb'), place(front.rock, base + 'rock.glb'),
    place(far.filter((_, i) => i % 2 === 0), base + 'tree_pine.glb'), place(far.filter((_, i) => i % 2 === 1), base + 'tree_round.glb'),
  ]);
  const failed = loaded.filter((l) => l.status === 'rejected');
  if (failed.length) console.error('Modelos GLB não carregaram', failed);

  // ── câmera 2.5D: anda para os lados, gira em volta e aproxima ──
  const cam = { x: 400, yaw: 0, pitch: 0.12, zoom: 1, auto: true };
  const ctrl = { down: false, lx: 0, ly: 0, pinch: 0 };
  const touches = new Map<number, { x: number; y: number }>();
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', (e) => {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    ctrl.down = true; ctrl.lx = e.clientX; ctrl.ly = e.clientY; cam.auto = false;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    const prev = touches.get(e.pointerId);
    if (!prev) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) {
      const [a, b] = [...touches.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (ctrl.pinch) cam.zoom = Math.max(0.45, Math.min(1.8, cam.zoom * (ctrl.pinch / d)));
      ctrl.pinch = d;
      return;
    }
    const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    cam.x -= dx * 1.6 * cam.zoom;
    cam.yaw = Math.max(-0.9, Math.min(0.9, cam.yaw - dx * 0.0012));
    cam.pitch = Math.max(-0.05, Math.min(0.75, cam.pitch + dy * 0.003));
  });
  const up = (e: PointerEvent) => { touches.delete(e.pointerId); if (touches.size < 2) ctrl.pinch = 0; ctrl.down = touches.size > 0; };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', (e) => { cam.zoom = Math.max(0.45, Math.min(1.8, cam.zoom * (e.deltaY > 0 ? 1.1 : 0.9))); e.preventDefault(); }, { passive: false });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'a') { cam.x -= 60; cam.auto = false; }
    if (e.key === 'ArrowRight' || e.key === 'd') { cam.x += 60; cam.auto = false; }
  });

  // ── painel: fps, qualidade, hora do dia ──
  const hud = document.createElement('div');
  hud.style.cssText = 'position:fixed;left:8px;top:8px;z-index:10;font:12px/1.4 system-ui,sans-serif;color:#fff;background:rgba(10,12,24,.65);padding:8px 10px;border-radius:8px;max-width:calc(100vw - 32px)';
  const info = document.createElement('div');
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;gap:6px;margin-top:6px;flex-wrap:wrap';
  for (const [m, label] of [['day', 'Dia'], ['dusk', 'Entardecer'], ['night', 'Noite']] as [Mood, string][]) {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = 'font:inherit;padding:6px 10px;border-radius:6px;border:0;background:#2c3f7a;color:#fff;min-height:32px';
    b.onclick = () => setMood(m);
    row.appendChild(b);
  }
  const back = document.createElement('a');
  back.textContent = 'Voltar ao jogo';
  back.href = location.pathname;
  back.style.cssText = 'color:#ffd36b;align-self:center;margin-left:4px';
  row.appendChild(back);
  hud.append(info, row);
  document.body.appendChild(hud);

  const webgl = core.engine.webGLVersion;
  const stats = () => ({
    fps: Math.round(core.engine.getFps()),
    meshes: scene.getActiveMeshes().length,
    drawCalls: (core.engine as unknown as { _drawCalls?: { current: number } })._drawCalls?.current ?? 0,
    tier: core.profile.tier,
    webgl,
    scale: core.adaptive.scale,
  });

  let last = performance.now(), hudT = 0;
  core.engine.runRenderLoop(() => {
    const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (cam.auto) cam.x += dt * 60;
    if (cam.x > WIDTH - 300) cam.x = 300;
    if (cam.x < 100) cam.x = 100;
    // câmera orbitando em volta do ponto que olha (no plano do jogo, um pouco acima do chão)
    const target = new Vector3(cam.x, -BASE_Y + 90, -40);
    const d = DIST * cam.zoom;
    camera.position.set(
      target.x + Math.sin(cam.yaw) * Math.cos(cam.pitch) * d,
      target.y + Math.sin(cam.pitch) * d,
      target.z + Math.cos(cam.yaw) * Math.cos(cam.pitch) * d,
    );
    camera.setTarget(target);
    const tx = terrain.water[0]?.diffuseTexture as { uOffset: number } | null;
    if (tx) tx.uOffset = (now / 20000) % 1;
    core.frame(true);
    if ((hudT += dt) > 0.5) {
      hudT = 0;
      const s = stats();
      info.textContent = `Babylon.js · WebGL ${s.webgl} · ${s.fps} fps · qualidade ${s.tier} · resolução ${Math.round(s.scale * 100)}% · ${s.meshes} malhas`;
    }
  });
  // malhas extras (modelos) não precisam de recálculo de bounding a cada quadro
  scene.meshes.forEach((m: AbstractMesh) => { m.isPickable = false; });
  return { core, stats };
}
