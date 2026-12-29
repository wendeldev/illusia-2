// Regressões que só aparecem no navegador (toque de verdade, tela cheia, som em segundo plano, memória):
//   npm run build && npm run test:touch
const { spawn } = require('node:child_process');
const path = require('node:path');
const PORT = 4181, URL = `http://localhost:${PORT}/`;
const GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

(async () => {
  const { chromium, devices } = require('playwright');
  const server = spawn(process.execPath, [path.resolve(__dirname, '../../node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort'], { cwd: path.resolve(__dirname, '../..'), stdio: 'ignore' });
  let bad = 0;
  const check = (name, ok, info = '') => { if (!ok) bad++; console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${info ? '  ' + info : ''}`); };
  let browser;
  try {
    for (let i = 0; ; i++) {
      try { if ((await fetch(URL)).ok) break; } catch { /* subindo */ }
      if (i > 60) throw new Error('servidor não subiu (rode npm run build antes)');
      await new Promise((r) => setTimeout(r, 250));
    }
    browser = await chromium.launch({ args: GL });
    const open = async (query) => {
      const page = await (await browser.newContext({ ...devices['Pixel 7 landscape'] })).newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(URL + query);
      await page.waitForFunction(() => window.__game);
      await page.waitForTimeout(1500);
      return { page, errors };
    };

    // ── toque: tela cheia, som e botões ──
    {
      const { page, errors } = await open('?debug&2d');
      await page.evaluate(() => { const g = window.__game; g.chooseClass('warrior'); g.ui.close(); });
      const size = page.viewportSize();
      await page.touchscreen.tap(size.width * 0.6, size.height * 0.45);
      await page.waitForTimeout(600);
      const first = await page.evaluate(() => ({ full: !!document.fullscreenElement, audio: window.__game.sfx.ctx?.state }));
      check('1º toque liga a tela cheia', first.full);
      check('1º toque liga o som', first.audio === 'running', first.audio);
      const tapButton = async (action) => {
        const pos = await page.evaluate((a) => {
          const b = window.__game.ui.input.buttons.find((q) => q.action === a);
          const w = innerWidth, h = innerHeight, vw = Math.round(Math.max(640, Math.min(960, (w / h) * 360))), s = Math.min(w / vw, h / 360);
          return { x: (w - vw * s) / 2 + b.x * s, y: (h - 360 * s) / 2 + b.y * s };
        }, action);
        await page.touchscreen.tap(pos.x, pos.y);
        await page.waitForTimeout(250);
        const kind = await page.evaluate(() => { const k = window.__game.ui.modal?.kind; window.__game.ui.close(); return k; });
        await page.waitForTimeout(100);
        return kind;
      };
      const menu = await tapButton('menu'), bag = await tapButton('bag');
      check('☰ abre o menu e 🎒 abre a bolsa', menu === 'menu' && bag === 'bag', `${menu} / ${bag}`);
      if (process.argv[2]) await page.screenshot({ path: process.argv[2] });
      // segundo plano: som para e volta, progresso salvo
      const back = await page.evaluate(async () => {
        const g = window.__game, set = (h) => { Object.defineProperty(document, 'hidden', { value: h, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); };
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        g.progress.gold = 4321;
        set(true); await wait(300);
        const off = g.sfx.ctx.state, gold = JSON.parse(localStorage.getItem('lumen-save-v1')).gold;
        set(false); await wait(300);
        return { off, on: g.sfx.ctx.state, gold };
      });
      check('segundo plano: som para, volta depois e o jogo é salvo', back.off === 'suspended' && back.on === 'running' && back.gold === 4321, JSON.stringify(back));
      check('sem erros na página', !errors.length, errors.join(' | '));
    }

    // ── nitidez: com o fps bom (nada muda a resolução depois), o canvas 3D tem que cobrir a tela ──
    for (const quality of ['low', 'medium', 'high']) {
      const { page } = await open(`?debug&quality=${quality}`);
      await page.waitForFunction(() => window.__game.world.layer3d, null, { timeout: 20000 });
      const r = await page.evaluate(async () => {
        window.__game.world.layer3d.adaptive.tick = () => 60;
        await new Promise((ok) => setTimeout(ok, 1500));
        const c = document.getElementById('bg3d');
        return { tela: Math.round(innerHeight * devicePixelRatio), jogo: c.height, escala: window.__game.world.layer3d.adaptive.scale };
      });
      check(`imagem nítida no celular (${quality})`, r.jogo >= Math.min(r.tela, 550), JSON.stringify(r));
    }

    // ── memória: trocar de fase muitas vezes não acumula recursos 3D ──
    {
      const { page, errors } = await open('?debug&engine=auto');
      await page.waitForFunction(() => window.__game.world.layer3d, null, { timeout: 20000 });
      await page.evaluate(() => { const g = window.__game; g.chooseClass('warrior'); g.ui.close(); });
      const lap = async () => {
        for (const s of ['s03', 's13', 's47', 's67', 's93']) {
          await page.evaluate((id) => window.__game.travel(id), s);
          await page.waitForTimeout(700);
        }
        return page.evaluate(() => { const c = window.__game.world.layer3d.scene; return { malhas: c.meshes.length, materiais: c.materials.length, texturas: c.textures.length, geometrias: c.geometries.length, luzes: c.lights.length }; });
      };
      await lap();
      const a = await lap();
      await lap(); await lap();
      const b = await lap();
      check('trocar de fase 25 vezes não acumula recursos 3D', Object.keys(a).every((k) => b[k] <= a[k] * 1.15 + 6), `${JSON.stringify(a)} → ${JSON.stringify(b)}`);
      check('sem erros na página (3D)', !errors.length, errors.join(' | '));
    }
  } catch (e) { bad++; console.error(e); } finally { await browser?.close(); server.kill(); }
  process.exit(bad ? 1 : 0);
})();
