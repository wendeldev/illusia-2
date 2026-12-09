// Testes do 3D da engine no navegador (Playwright + Chromium sem tela).
//
//   npm run build && npm run test:3d
//
// Sobe o jogo compilado (dist/) e confere, sem erros no console:
//  1. jogo no PC com o núcleo Babylon.js (padrão): fases diferentes, cenário, terreno e personagens montados;
//  2. núcleo de reserva Three.js (?engine=three);
//  3. celular Android (Pixel 7) e tablet (Galaxy Tab S4) deitados, com toque;
//  4. WebGL 1 (?webgl1), como em Android antigo;
//  5. ambiente de teste 3D (?lab3d): céu, terreno 2.5D, montanhas e modelos GLB carregados.
// Precisa do pacote "playwright" com o Chromium instalado (npx playwright install chromium).
const { spawn } = require('node:child_process');
const path = require('node:path');

const PORT = 4179;
const URL = `http://localhost:${PORT}/`;
const GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

async function main() {
  const { chromium, devices } = require('playwright');
  const root = path.resolve(__dirname, '..');
  const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'ignore' });
  const results = [];
  try {
    await waitServer();
    const browser = await chromium.launch({ args: GL });

    const open = async (query, ctxOpts = { viewport: { width: 1280, height: 720 } }) => {
      const ctx = await browser.newContext(ctxOpts);
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
      await page.goto(URL + query);
      await page.waitForTimeout(2500);
      return { page, errors, close: () => ctx.close() };
    };

    const game = async (name, query, ctxOpts, expect) => {
      const { page, errors, close } = await open(query, ctxOpts);
      let detail = '';
      try {
        await page.evaluate(() => { const g = window.__game; g.chooseClass('warrior'); g.progress.level = 30; g.ui.close(); g.world.refreshStats(true); });
        for (const st of ['s03', 's23', 's67']) {
          await page.evaluate((s) => window.__game.travel(s), st);
          await page.waitForTimeout(1500);
          for (const k of ['KeyD', 'KeyJ', 'KeyK', 'Space']) { await page.keyboard.press(k); await page.waitForTimeout(120); }
        }
        await page.waitForTimeout(800);
        const info = await page.evaluate(() => {
          const c = window.__game.world.layer3d;
          if (!c) return { core: null };
          const sc = c.scene;
          return {
            core: c.core,
            webgl: c.engine ? c.engine.webGLVersion : 2,
            meshes: sc && sc.getActiveMeshes ? sc.getActiveMeshes().length : -1,
            layers: sc && sc.meshes ? sc.meshes.filter((m) => m.name.startsWith('layer')).length : -1,
            terrain: sc && sc.meshes ? sc.meshes.filter((m) => m.name.startsWith('terrain')).length : -1,
          };
        });
        detail = JSON.stringify(info);
        const fail = expect(info);
        if (fail) errors.push(fail);
      } catch (e) { errors.push(String(e)); }
      await close();
      results.push({ name, ok: errors.length === 0, detail, errors });
    };

    const isBabylon = (gl) => (i) => i.core !== 'babylon' ? `núcleo ${i.core}, esperado babylon`
      : i.webgl !== gl ? `WebGL ${i.webgl}, esperado ${gl}`
        : i.layers < 1 || i.terrain < 1 ? 'cenário/terreno não montados'
          : i.meshes < 5 ? 'poucas malhas ativas' : null;

    await game('PC · Babylon.js', '?debug&engine=auto', undefined, isBabylon(2));
    await game('PC · reserva Three.js', '?debug&engine=three', undefined, (i) => i.core !== 'three' ? `núcleo ${i.core}, esperado three` : null);
    await game('Android · Pixel 7', '?debug&engine=auto', { ...devices['Pixel 7 landscape'] }, isBabylon(2));
    await game('Tablet · Galaxy Tab S4', '?debug&engine=auto', { ...devices['Galaxy Tab S4 landscape'] }, isBabylon(2));
    await game('Android antigo · WebGL 1', '?debug&engine=auto&webgl1', { ...devices['Pixel 7 landscape'] }, isBabylon(1));

    // ambiente de teste 3D
    {
      const { page, errors, close } = await open('?lab3d&debug', { ...devices['Galaxy Tab S4 landscape'] });
      let detail = '';
      try {
        await page.waitForTimeout(4000);
        const info = await page.evaluate(() => {
          const lab = window.__lab;
          const sc = lab.core.scene;
          return {
            ...lab.stats(),
            models: sc.transformNodes.filter((n) => n.name.startsWith('model:')).length,
            mountains: sc.meshes.filter((m) => m.name.startsWith('mount')).length,
            terrain: sc.meshes.filter((m) => m.name.startsWith('terrain')).length,
          };
        });
        detail = JSON.stringify(info);
        if (info.models < 10) errors.push('modelos GLB não carregaram');
        if (info.mountains < 3) errors.push('montanhas não montadas');
        if (info.terrain < 1) errors.push('terreno 2.5D não montado');
      } catch (e) { errors.push(String(e)); }
      await close();
      results.push({ name: 'Ambiente de teste 3D (?lab3d)', ok: errors.length === 0, detail, errors });
    }
    await browser.close();
  } finally {
    server.kill();
  }
  let bad = 0;
  for (const r of results) {
    console.log(`${r.ok ? 'OK  ' : 'FALHOU'} ${r.name}  ${r.detail}`);
    if (!r.ok) { bad++; for (const e of r.errors.slice(0, 5)) console.log('      ' + e); }
  }
  console.log(bad ? `\n${bad} teste(s) falharam` : `\nTodos os ${results.length} testes passaram`);
  process.exit(bad ? 1 : 0);
}

async function waitServer() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(URL); if (r.ok) return; } catch { /* ainda subindo */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('o servidor de teste não subiu (rode npm run build antes)');
}

main().catch((e) => { console.error(e); process.exit(1); });
