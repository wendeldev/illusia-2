#!/usr/bin/env python3
"""
Folhas em alta resolução (public/sprites/hd/*.webp + src/data/hd.json), usadas no lugar das folhas comuns quando já
carregaram. O tamanho no jogo, as âncoras e as animações não mudam: só há mais pixels por quadro.

- heróis e trajes: refeitos dos desenhos originais (assets-src), que têm 3 a 4 vezes mais detalhe que o quadro do jogo;
- heróis: máscara com as regiões da roupa (tools/dress.py) na mesma resolução, para pintar as peças equipadas;
- cenário, inimigos, chefes e equipamentos: ampliados 2× com contorno firme;
- chão: texturas grandes, costuradas a partir dos blocos, sem emenda e sem repetição evidente.

  python3 -I tools/build_hd.py      (depois de build_sprites.py e dress.py)
"""
import json
import os
import sys
from multiprocessing import Pool

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
import dress as DR          # noqa: E402
import hero_white as HWH    # noqa: E402
import warrior2 as W2       # noqa: E402

OUT = os.path.join(ROOT, 'public', 'sprites', 'hd')
FILES = {0: 'atlas', 1: 'scenery', 2: 'powers', 3: 'bosses', 4: 'items', 5: 'mythic'}
SHEETS = {k: Image.open(os.path.join(ROOT, 'public', 'sprites', v + '.webp')).convert('RGBA') for k, v in FILES.items()}
ATLAS = json.load(open(os.path.join(ROOT, 'src', 'data', 'atlas.json')))
HERO, TRAJE = 4, 3
META = {}


def cell(name, i):
    d = ATLAS[name]
    f = d['frames'][i]
    return SHEETS[d.get('sheet', 0)].crop((f[0], f[1], f[0] + f[2], f[1] + f[3]))


def gauss(ch, r):
    """Desfoque gaussiano em ponto flutuante (o do PIL só aceita 8 bits)."""
    n = int(np.ceil(r * 3))
    g = np.exp(-np.arange(-n, n + 1) ** 2 / (2 * r * r))
    g /= g.sum()
    p = np.pad(np.asarray(ch, np.float32), n, 'edge')
    p = sum(v * np.roll(p, i - n, 0) for i, v in enumerate(g))
    p = sum(v * np.roll(p, i - n, 1) for i, v in enumerate(g))
    return p[n:-n, n:-n].astype(np.float32)


def zoom(ch, w, h, how=Image.BICUBIC):
    return np.asarray(Image.fromarray(ch.astype(np.float32)).resize((w, h), how))


def enlarge(im, k=2):
    """Amplia com contorno firme: Lanczos + nitidez, sem passar das cores vizinhas (não cria halo em volta)."""
    a = np.asarray(im.convert('RGBA')).astype(np.float32) / 255
    H, W = a.shape[:2]
    p = np.pad(a, ((2, 2), (2, 2), (0, 0)), 'edge')
    al = p[..., 3]
    # cor dos pixels transparentes = média dos vizinhos opacos (a borda não escurece)
    rgb, w = p[..., :3] * al[..., None], al.copy()
    for _ in range(2):
        q, v = rgb.copy(), w.copy()
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                q += np.roll(rgb, (dy, dx), (0, 1)) * 0.05
                v += np.roll(w, (dy, dx), (0, 1)) * 0.05
        rgb, w = q, v
    col = np.where(al[..., None] > 0.9, p[..., :3], rgb / np.maximum(w[..., None], 1e-4))
    h2, w2 = col.shape[0] * k, col.shape[1] * k
    out = np.zeros((h2, w2, 4), np.float32)
    for c in range(3):
        big = zoom(col[..., c], w2, h2, Image.LANCZOS)
        soft = np.asarray(Image.fromarray(big).resize((w2 // k, h2 // k), Image.BOX).resize((w2, h2), Image.BICUBIC))
        lo = np.min([np.roll(col[..., c], (dy, dx), (0, 1)) for dy in (-1, 0, 1) for dx in (-1, 0, 1)], 0)
        hi = np.max([np.roll(col[..., c], (dy, dx), (0, 1)) for dy in (-1, 0, 1) for dx in (-1, 0, 1)], 0)
        out[..., c] = np.clip(big + 0.7 * (big - soft), zoom(lo, w2, h2, Image.NEAREST), zoom(hi, w2, h2, Image.NEAREST))
    e = np.clip(zoom(al, w2, h2) * 1.0, 0, 1)
    hard = np.clip((e - 0.28) / 0.44, 0, 1)
    solid = ((al == 0) | (al > 0.95)).mean() > 0.9     # névoa e brilho ficam suaves
    out[..., 3] = hard if solid else e
    b = 2 * k
    return Image.fromarray((np.clip(out[b:b + H * k, b:b + W * k], 0, 1) * 255 + 0.5).astype(np.uint8))


def save(pack, scale, items, mask=None, quality=90):
    """items: (nome, quadro, imagem); empacota por altura."""
    items = sorted(items, key=lambda t: -t[2].size[1])
    W = 2048 if sum(im.size[0] * im.size[1] for _, _, im in items) > 1.2e6 else 1024
    x = y = row = 0
    pos, frames = [], {}
    for n, i, im in items:
        w, h = im.size
        if x + w + 4 > W:
            x, y, row = 0, y + row + 4, 0
        pos.append((x, y))
        frames.setdefault(n, {})[i] = [x, y, w, h]
        x += w + 4
        row = max(row, h)
    sheet = Image.new('RGBA', (W, y + row))
    for (n, i, im), p in zip(items, pos):
        sheet.paste(im, p)
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, pack + '.webp')
    sheet.save(path, 'WEBP', quality=quality, alpha_quality=100, method=6)
    size = os.path.getsize(path)
    if mask:
        m = Image.new('RGB', sheet.size)
        for (n, i, _), p in zip(items, pos):
            m.paste(mask[(n, i)], p)
        mp = os.path.join(OUT, pack + '_mask.webp')
        m.save(mp, 'WEBP', lossless=True, method=6, quality=100)
        size += os.path.getsize(mp)
    META[pack] = {'k': scale, 'frames': {n: [f[i] for i in sorted(f)] for n, f in frames.items()}, **({'mask': 1} if mask else {})}
    print(f'{pack}: {sheet.size[0]}x{sheet.size[1]}, {len(items)} quadros, {size // 1024} KB')


# ── regiões da roupa em alta resolução ──
def upsample(code, lowrgb, hi, skip=()):
    """Leva o mapa de regiões do quadro do jogo para o desenho grande: vale a região mais próxima, desempatada pela
    cor (a costura entre duas regiões cai onde a cor muda)."""
    h, w = hi.shape[:2]
    op = hi[..., 3] > 40
    best, out = np.full((h, w), -1e9, np.float32), np.zeros((h, w), int)
    for r in [0] + [int(v) for v in np.unique(code) if v]:
        m = (code == r).astype(np.float32)
        near = zoom(gauss(m, 0.7), w, h, Image.BILINEAR)
        if near.max() <= 0:
            continue
        den = gauss(m, 1.3)
        d = np.zeros((h, w), np.float32)
        for c in range(3):
            num = gauss(lowrgb[..., c] * m, 1.3)
            d += (zoom(num / np.maximum(den, 1e-3), w, h, Image.BILINEAR) - hi[..., c]) ** 2
        score = np.where(near > 0.06, np.log(near + 1e-3) * 1.6 - np.sqrt(d) / 45, -1e8)
        win = score > best
        best[win], out[win] = score[win], r
    out[~op] = 0
    return out


def smooth(m, w, h):
    """Máscara 0/1 ampliada com contorno redondo."""
    b = gauss(np.pad(m, 3), 0.8)
    kx, ky = w // m.shape[1], h // m.shape[0]
    return zoom(b, b.shape[1] * kx, b.shape[0] * ky)[3 * ky:3 * ky + h, 3 * kx:3 * kx + w] > 0.5


def inner(m, n):
    """Distância até a borda, até n (0 = na borda)."""
    d, cur = np.zeros(m.shape, int), m.copy()
    for _ in range(n):
        p = np.pad(cur, 1)
        cur = cur & p[:-2, 1:-1] & p[2:, 1:-1] & p[1:-1, :-2] & p[1:-1, 2:]
        d += cur
    return d


def lum(a):
    return 0.35 * a[..., 0] + 0.5 * a[..., 1] + 0.15 * a[..., 2]


def hood_mask(hood, hi, center, rad, contrast):
    """Capuz: (1 = tecido, 2 = barra do rosto) e o tom. Luz de cima, dobras do cabelo por baixo e contorno fino."""
    h, w = hi.shape[:2]
    k = w // hood.shape[1]
    m = smooth(hood > 0, w, h)
    face = smooth((hood == 0) & (np.pad(hood, 1)[2:, 1:-1] + np.pad(hood, 1)[:-2, 1:-1] + np.pad(hood, 1)[1:-1, :-2] + np.pad(hood, 1)[1:-1, 2:] > 0), w, h)
    trim = zoom((hood == DR.CODE['hoodTrim']).astype(np.float32), w, h, Image.BILINEAR) > 0.42
    Y, X = np.mgrid[0:h, 0:w]
    cy, cx = center
    t = 0.62 - 0.32 * ((Y / k - cy) - 0.45 * (X / k - cx)) / rad
    fold = gauss(lum(hi), 1.6)
    t = t + np.where(hi[..., 3] > 200, np.clip((fold - 110) / contrast, -0.16, 0.2), -0.04)
    d = inner(m, 3)
    t = np.where((d < 2) & ~trim, 0.02, np.where((d < 3) & ~trim, t * 0.6, t))
    return np.where(m, np.where(trim, 2, 1), 0), np.clip(t, 0, 1), face


def bake(body, tone, hood, htone):
    """R = região do corpo + 16 × capuz (1 tecido, 2 barra); G = tom do corpo; B = tom do capuz."""
    return Image.fromarray(np.stack([body + 16 * hood, tone * 255, htone * 255], 2).round().astype(np.uint8))


LOW = lambda n, i: np.asarray(cell(n, i)).astype(int)


def warrior():
    low = LOW
    fr = [im for im, _, _ in W2.load_body(HERO)]
    mask = {}
    for i, im in enumerate(fr):
        f, hi = DR.regions(i), np.asarray(im).astype(int)
        code = upsample(f['code'], low('pd_warrior', i), hi)
        L, tone = lum(hi), np.zeros(code.shape)
        for n, (a, b) in f['span'].items():
            m = code == DR.CODE[n]
            tone[m] = np.clip((L[m] - a) / (b - a), 0, 1)
        hd = f['hood']
        cy, cx = np.argwhere(hd > 0).mean(0)
        hm, ht, _ = hood_mask(hd, hi, (cy, cx), np.sqrt((hd > 0).sum() / 3.14), 330)
        mask[('pd_warrior', i)] = bake(code, tone, hm, ht)
    save('warrior', HERO, [('pd_warrior', i, im) for i, im in enumerate(fr)], mask)


def caster(cls):
    low = LOW
    n = 'pd_' + cls
    fr = [im for im, _, _ in HWH.load(cls, HERO)]
    ref = np.asarray(fr[0]).astype(int)
    code0 = DR.head_codes(cls)
    cy, cx = np.argwhere(code0 > 0).mean(0)
    hm0, ht0, _ = hood_mask(code0, ref, (cy, cx), np.sqrt((code0 > 0).sum() / 3.14), 420)
    mask = {}
    at = DRESS['heads'][cls]['at']
    for i, im in enumerate(fr):
        hi = np.asarray(im).astype(int)
        h, w = hi.shape[:2]
        g = upsample(DR.glove_codes(cls, i), low(n, i), hi)
        tone = np.where(g > 0, np.clip((lum(hi) - 45) / 190, 0, 1), 0)
        hm, ht = np.zeros((h, w), int), np.zeros((h, w))
        dx, dy = (v * HERO for v in at[i])
        H0, W0 = hm0.shape
        y0, y1, x0, x1 = max(0, dy), min(h, H0 + dy), max(0, dx), min(w, W0 + dx)
        hm[y0:y1, x0:x1], ht[y0:y1, x0:x1] = hm0[y0 - dy:y1 - dy, x0 - dx:x1 - dx], ht0[y0 - dy:y1 - dy, x0 - dx:x1 - dx]
        mask[(n, i)] = bake(g, tone, hm, ht)
    save(cls, HERO, [(n, i, im) for i, im in enumerate(fr)], mask)


def trajes():
    for t, f in W2.load_trajes(TRAJE).items():
        save('traje_' + t, TRAJE, [(f'pd_warrior_traje_{t}', i, im) for i, (im, _, _) in enumerate(f)])


# ── chão: costura de retalhos (image quilting) ──
def seam(cost):
    """Caminho vertical de menor custo."""
    H, W = cost.shape
    acc, back = cost.copy(), np.zeros((H, W), int)
    for y in range(1, H):
        for x in range(W):
            a, b = max(0, x - 1), min(W, x + 2)
            j = a + int(np.argmin(acc[y - 1, a:b]))
            back[y, x], acc[y, x] = j, acc[y, x] + acc[y - 1, j]
    path = [int(np.argmin(acc[-1]))]
    for y in range(H - 1, 0, -1):
        path.append(back[y, path[-1]])
    return path[::-1]


def blend(dst, src, ov):
    """Junta src à direita de dst com ov colunas em comum, cortando onde as duas são mais parecidas."""
    a, b = dst[:, -ov:], src[:, :ov]
    cut = seam(((a - b) ** 2).sum(2) + 1e-3)
    m = np.arange(ov)[None] >= np.array(cut)[:, None]
    return np.concatenate([dst[:, :-ov], np.where(m[..., None], b, a), src[:, ov:]], 1)


def ring(strip, width, ov):
    """Fecha a faixa: o fim emenda no começo (repete sem marca)."""
    out = strip[:, :width + ov]
    a, b = out[:, width:width + ov], out[:, :ov]
    cut = seam(((a - b) ** 2).sum(2) + 1e-3)
    m = np.arange(ov)[None] >= np.array(cut)[:, None]
    return np.concatenate([np.where(m[..., None], b, a), out[:, ov:width]], 1)


def strip(src, width, piece, ov, rnd):
    """Faixa com a altura do desenho, feita de pedaços sorteados dele (e espelhados) que combinam na emenda."""
    pool = [src, src[:, ::-1]]
    W = src.shape[1]
    out = pool[0][:, :piece]
    last = 0
    while out.shape[1] < width + ov:
        best = None
        for _ in range(40):
            p, x = rnd.integers(2), int(rnd.integers(0, W - piece + 1))
            q = pool[p][:, x:x + piece]
            e = ((out[:, -ov:] - q[:, :ov]) ** 2).mean() * (1.35 if (p, x // 6) == last else 1)
            if best is None or e < best[0]:
                best = (e, q, (p, x // 6))
        last = best[2]
        out = blend(out, best[1], ov)
    return ring(out, width, ov)


def quilt(band, width, n, ov, piece, rnd):
    """Textura grande que repete sem emenda na horizontal e na vertical, feita de n faixas de retalhos de `band`."""
    t = lambda a: a.transpose(1, 0, 2)
    rows = [strip(band, width, piece, piece // 3, rnd) for _ in range(n)]
    acc = t(rows[0])
    for r in rows[1:]:
        best = min((np.roll(r, int(s), 1) for s in rnd.integers(0, width, 24)), key=lambda q: ((acc[:, -ov:] - t(q)[:, :ov]) ** 2).mean())
        acc = blend(acc, t(best), ov)
    acc = t(ring(acc, acc.shape[1] - ov, ov))
    acc[..., 3] = 255
    return enlarge(Image.fromarray(acc.clip(0, 255).astype(np.uint8)))


def fill_gaps(a, flat=False):
    """O recorte do bloco vazou as juntas escuras entre as pedras e, às vezes, uma pedra inteira. Junta fina: volta a cor
    de sombra. Buraco grande: recebe as pedras de outra altura do mesmo bloco. flat = também fecha as falhas de baixo."""
    op = a[..., 3] > 128
    below = np.maximum.accumulate(op[::-1], 0)[::-1]
    if flat:
        last = int(np.nonzero(op.any(1))[0].max())
        below = np.arange(len(a))[:, None] <= last - 1
    hole = (np.maximum.accumulate(op, 0) & below) & ~op
    dark = a[op][:, :3]
    dark = dark[np.argsort(dark.sum(1))[:max(1, len(dark) // 12)]].mean(0) * 0.8
    big = hole.copy()
    for grow in (False, False, True, True, True):          # abre a forma: sobra só o que tem mais de 4 px de largura
        p = np.pad(big, 1)
        around = (p[:-2, 1:-1], p[2:, 1:-1], p[1:-1, :-2], p[1:-1, 2:])
        big = (big | np.logical_or.reduce(around)) & hole if grow else big & np.logical_and.reduce(around)
    out = a.copy()
    out[hole] = (*dark, 255)
    for y, x in np.argwhere(big):
        for dy, dx in ((17, 0), (21, 0), (13, 0), (25, 0), (0, 23), (0, -23), (0, 34), (0, -34), (0, 45), (0, -45)):
            v, u = y - dy, x + dx
            if (v > len(a) * 0.2 or not dy) and v >= 0 and 0 <= u < a.shape[1] and op[v, u]:
                out[y, x] = (*a[v, u][:3], 255)
                break
    return out


def level_top(a):
    """Blocos com dentes em cima (ameias) deixavam o chão com buracos: sobe as colunas baixas até a linha do topo."""
    op = a[..., 3] > 128
    first = np.where(op.any(0), op.argmax(0), len(a))
    top, n = int(np.percentile(first, 10)), len(a) // 2
    a = a.copy()
    for x, f in enumerate(first):
        if f <= top + 2:
            continue
        if f > top + 24:      # coluna vazia (vão entre dois pilares): repete a vizinha cheia mais próxima
            good = np.nonzero(first <= top + 24)[0]
            u = int(good[np.abs(good - x).argmin()])
            a[:, x], f = a[:, u], first[u]
        a[top:top + n, x] = a[f:f + n, x]
    return a


BLOCKS_USED = ('b_brick', 'b_carved', 'b_carved2', 'b_grass', 'b_grass2', 'b_ice', 'b_lava', 'b_lava2', 'b_moss', 'b_purple', 'b_purple2',
               'b_purplebrick', 'b_sand', 'b_snowbrick')    # os de PX_TILES (src/game/art/ground.ts)


def ground():
    items = []
    for n in BLOCKS_USED:
        rnd = np.random.default_rng(len(n) * 7 + ord(n[2]))
        carved = n in ('b_carved', 'b_carved2')
        full = fill_gaps(level_top(np.asarray(cell(n, 0)).astype(np.float32)), not carved)
        H, W = full.shape[:2]
        src = full[:, 3:W - 3]
        # topo com a borda recortada: 3 blocos de largura; os entalhados mantêm o desenho inteiro
        top = np.concatenate([full, full[:, ::-1], full], 1) if carved else strip(src, W * 3, 46, 16, rnd)
        items.append((n + '_top', 0, enlarge(Image.fromarray(top.clip(0, 255).astype(np.uint8)))))
        body = np.asarray(cell(n + '_fill', 0)).astype(np.float32) if n + '_fill' in ATLAS else src[H // 2:H - 9]
        body = body.copy()
        body[lum(body) < 34, 3] = 0       # vãos pretos do recorte
        body = fill_gaps(np.pad(body, ((1, 1), (0, 0), (0, 0)), constant_values=255))[1:-1]
        items.append((n + '_body', 0, quilt(body, W * 3, 8, max(5, body.shape[0] // 3), 40, rnd)))
        # superfície vista de cima: as linhas do topo do bloco (grama, neve, areia, pedra), sem a borda recortada
        y0 = int(np.argmax((src[..., 3] > 200).mean(1) > 0.97))
        band = src[y0:y0 + 15].copy()
        op = band[..., 3] > 200
        mean = band[op][:, :3].mean(0)
        band[~op] = (*mean, 255)
        band[..., :3] = mean + (band[..., :3] - mean) * 0.55      # de cima as sombras da borda não aparecem
        items.append((n + '_surf', 0, quilt(band, W * 3, 13, 6, 26, rnd)))
    save('ground', 2, items, quality=92)


def solid_blade(im):
    """Espadas clássicas: a parte clara da lâmina ficou vazada no recorte do ícone; preenche antes de ampliar."""
    a = np.asarray(im).copy()
    H, W = a.shape[:2]
    out = np.zeros((H + 2, W + 2), bool)
    free = np.pad(a[..., 3] < 128, 1, constant_values=True)
    q = [(0, 0)]
    out[0, 0] = True
    while q:
        y, x = q.pop()
        for u, v in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
            if 0 <= u < H + 2 and 0 <= v < W + 2 and free[u, v] and not out[u, v]:
                out[u, v] = True
                q.append((u, v))
    a[free[1:-1, 1:-1] & ~out[1:-1, 1:-1]] = (232, 236, 244, 255)
    return Image.fromarray(a)


def drop_strays(im):
    """Tira pedaços do desenho vizinho da prancha: manchas soltas, pequenas e cortadas na beira do quadro."""
    a = np.asarray(im).copy()
    free, parts = a[..., 3] > 40, []
    H, W = free.shape
    for y0, x0 in np.argwhere(free):
        if not free[y0, x0]:
            continue
        free[y0, x0] = False
        q, seen = [(y0, x0)], []
        while q:
            y, x = q.pop()
            seen.append((y, x))
            for v in range(max(0, y - 1), min(H, y + 2)):
                for u in range(max(0, x - 1), min(W, x + 2)):
                    if free[v, u]:
                        free[v, u] = False
                        q.append((v, u))
        parts.append(np.array(seen))
    big = max((len(p) for p in parts), default=0)
    for p in parts:
        edge = (p[:, 1] == 0).any() or (p[:, 1] == W - 1).any() or (p[:, 0] == H - 1).any()
        if edge and len(p) < big * 0.12:
            a[p[:, 0], p[:, 1]] = 0
    # o risco solto embaixo fazia o chefe flutuar: o que sobrou desce até o chão
    rows = np.nonzero((a[..., 3] > 40).any(1))[0]
    if len(rows) and 2 < H - 1 - rows.max():
        a = np.roll(a, H - 1 - rows.max(), 0)
    return Image.fromarray(a)


def rest(only):
    packs = {'scene': [], 'gear': [], 'enemies': [], 'bosses': [], 'mythic': [], 'fx': []}
    for n, d in ATLAS.items():
        s = d.get('sheet', 0)
        if n.startswith(('pano_', 'mont_', 'ui_', 'ps_', 'pd_', 'gwb_', 'gwf_', 'b_', 'tile_')) or s == 4:
            continue
        if s == 1:
            p = 'scene'
        elif s == 3:
            p = 'bosses'
        elif n.startswith(('mye_', 'boss_my')):
            p = 'mythic'
        elif n.startswith('fx2_'):
            p = 'fx'
        elif n.startswith(('gs_', 'gb_', 'gw_', 'halo_', 'gau_', 'icon_', 'ic_')):
            p = 'gear'
        else:
            p = 'enemies'
        if p != only:
            continue
        for i in range(len(d['frames'])):
            im = cell(n, i)
            if n.startswith('icon_') and n.endswith(('sword', 'blade', 'saber', 'fang', 'edge')):
                im = solid_blade(im)
            if n.startswith(('boss_', 'mye_')):
                im = drop_strays(im)
            packs[p].append((n, i, enlarge(im)))
    save(only, 2, packs[only], quality=88)


DRESS = json.load(open(os.path.join(ROOT, 'src', 'data', 'dress.json')))
JOBS = {'warrior': warrior, 'mage': lambda: caster('mage'), 'assassin': lambda: caster('assassin'), 'trajes': trajes, 'ground': ground,
        **{p: (lambda p=p: rest(p)) for p in ('scene', 'gear', 'enemies', 'bosses', 'mythic', 'fx')}}


def run(job):
    META.clear()
    JOBS[job]()
    return dict(META)


if __name__ == '__main__':
    path = os.path.join(ROOT, 'src', 'data', 'hd.json')
    only = [a for a in sys.argv[1:] if a in JOBS]      # ex.: build_hd.py ground gear → refaz só essas folhas
    meta = json.load(open(path)) if only else {}
    with Pool() as pool:
        for m in pool.imap(run, only or list(JOBS), 1):
            meta.update(m)
    json.dump(dict(sorted(meta.items())), open(path, 'w'), separators=(',', ':'))
