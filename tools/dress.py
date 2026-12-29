#!/usr/bin/env python3
"""
Roupa do Guerreiro pintada no próprio corpo: separa cada quadro de pd_warrior em regiões (peito, ombro, braço, mão,
calça, cinto, bota, cano da bota, capuz) e guarda o tom de cada pixel; o jogo pinta cada região com as cores da peça
equipada (src/game/art/dress.ts). Assim a roupa acompanha todos os quadros sem precisar de desenho novo.

  python3 -I tools/dress.py            grava src/data/dress.json   (depois de tools/build_sprites.py)
  python3 -I tools/dress.py regioes.png    também grava uma prancha para conferir as regiões
"""
import json
import os
import re
import sys
from collections import deque

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ATLAS = json.load(open(os.path.join(ROOT, 'src', 'data', 'atlas.json')))
GRIP = json.load(open(os.path.join(ROOT, 'src', 'data', 'grip.json')))
PD = json.load(open(os.path.join(ROOT, 'src', 'data', 'paperdoll.json')))
SHEETS = {k: Image.open(os.path.join(ROOT, 'public', 'sprites', v + '.webp')).convert('RGBA') for k, v in ((0, 'atlas'), (4, 'items'), (5, 'mythic'))}
# a ordem é o código da região (1..) em dress.json e em dress.ts
REGIONS = ['chest', 'shoulder', 'arm', 'hand', 'sash', 'belt', 'pants', 'boot', 'cuff', 'hood', 'hoodTrim']
# quadros caídos (52-55), medidos à mão: até que coluna vai o corpo e até onde vai a bota (coluna, linha de cima)
FALL = {52: (19, 4, 21), 53: (20, 5, 16), 54: (22, 4, 12), 55: (23, 4, 12)}
# pés que a cor sozinha não separa da calça: caixa da bota no quadro (x0, y0, x1, y1)
BOOTS = {19: (0, 22, 6, 40), 41: (12, 32, 26, 40), 44: (18, 32, 34, 40), 51: (0, 24, 6, 34)}
CODE = {n: i + 1 for i, n in enumerate(REGIONS)}
TONES = 8


def sprite(name, i=0):
    f = ATLAS[name]['frames'][i]
    return SHEETS[ATLAS[name].get('sheet', 0)].crop((f[0], f[1], f[0] + f[2], f[1] + f[3]))


def neighbors(y, x, H, W):
    for i in (-1, 0, 1):
        for j in (-1, 0, 1):
            if (i or j) and 0 <= y + i < H and 0 <= x + j < W:
                yield y + i, x + j


def flood(mask, seeds):
    """Distância (em passos) de cada pixel de `mask` até as sementes; -1 = não alcança."""
    H, W = mask.shape
    D = np.full((H, W), -1)
    q = deque()
    for y, x in seeds:
        D[y, x] = 0
        q.append((y, x))
    while q:
        y, x = q.popleft()
        for u, v in neighbors(y, x, H, W):
            if mask[u, v] and D[u, v] < 0:
                D[u, v] = D[y, x] + 1
                q.append((u, v))
    return D


def comps(mask):
    left, out = mask.copy(), []
    while left.any():
        y, x = np.argwhere(left)[0]
        c = flood(left, [(y, x)]) >= 0
        out.append(c)
        left &= ~c
    return out


def hull(mask):
    """Contorno convexo preenchido."""
    pts = sorted((int(x), int(y)) for y, x in np.argwhere(mask))

    def half(ps):
        h = []
        for p in ps:
            while len(h) > 1 and (h[-1][0] - h[-2][0]) * (p[1] - h[-2][1]) - (h[-1][1] - h[-2][1]) * (p[0] - h[-2][0]) <= 0:
                h.pop()
            h.append(p)
        return h[:-1]
    poly = half(pts) + half(pts[::-1])
    H, W = mask.shape
    Y, X = np.mgrid[0:H, 0:W]
    inside = np.ones((H, W), bool)
    for (x0, y0), (x1, y1) in zip(poly, poly[1:] + poly[:1]):
        inside &= (x1 - x0) * (Y - y0) - (y1 - y0) * (X - x0) >= -0.5
    return inside


def regions(i):
    a = np.asarray(sprite('pd_warrior', i)).astype(int)
    H, W = a.shape[:2]
    r, g, b, al = (a[..., k] for k in range(4))
    mx, mn = a[..., :3].max(2), a[..., :3].min(2)
    s = (mx - mn) / np.maximum(mx, 1)
    lum = 0.35 * r + 0.5 * g + 0.15 * b
    op = al > 60
    Y, X = np.mgrid[0:H, 0:W]
    down = i in FALL   # caído no chão
    # venda dos olhos: a faixa escura e cinza mais larga da cabeça
    dark = op & (mx < 72) & (mx - mn < 22)
    band = [dark[max(0, y - 1):y + 2, W // 3:].sum() for y in range(H)]
    y0, y1 = (H // 2, H - 3) if down else (3, int(H * 0.55))
    eye = max(range(y0, y1), key=lambda y: band[y])
    ex = X[eye][dark[eye] & (X[eye] >= W // 3)]
    ex0, ex1 = int(ex.min()), int(ex.max())
    hair = op & (r > 1.75 * g) & (r > 1.5 * b) & (r > 60) & (s > 0.5)
    HM = max(comps(hair), key=lambda c: c.sum())
    skin = op & (r > 150) & (r > g + 18) & (g >= b - 2) & (s < 0.62) & ~hair
    # rosto: pele logo abaixo da venda, na largura dela
    low_eye = eye
    while low_eye < H - 1 and low_eye - eye < 6 and band[low_eye + 1] >= band[eye] * 0.55:
        low_eye += 1
    # a venda é inclinada: a borda da frente do capuz fica na coluna mais à esquerda dela (igual em todos os quadros)
    if i not in FALL:
        ex0 = min(int(X[y][dark[y] & (X[y] >= W // 3)].min()) for y in range(eye, low_eye + 1) if band[y] >= band[eye] * 0.7)
        ex0 = max(ex0, ex1 - 10)   # sombra do cabelo atrás da venda não conta
    chin = eye + 2
    for y in range(eye + 2, min(H, eye + 9)):
        row = skin[y]
        if row[ex0:ex1 + 1].sum() >= 3 and not (y > eye + 4 and row.sum() > (ex1 - ex0) * 1.35):
            chin = y
        elif y > eye + 4:
            break
    if down:
        body = op & ~HM & ((X < FALL[i][0]) | ((i == 52) & (X < 27) & (Y >= 23)))
    else:
        chin = max(chin, min(low_eye + 5, H - 1))
        HM |= op & (Y <= eye - 3) & ~((Y > eye - 5) & skin)
        body = op & ~HM & (Y > eye + 2) & ~((Y <= chin) & (X >= ex0 - 2))
        body &= flood(op & ~HM & (Y > chin - 6), [tuple(p) for p in np.argwhere(body & (Y > chin + 3))[:1]]) >= 0
    strong = body & (r > 165) & (r - b > 38) & (s < 0.62)
    white = body & (mx > 120) & (s < 0.25) & (al > 200) & (True if down else Y < chin + 12)
    cs = comps(white)
    sash = max(cs, key=lambda c: c.sum()) if cs else np.zeros((H, W), bool)
    if sash.sum() < 4:
        sash[:] = False
    strong &= ~sash
    big = [c for c in comps(strong) if c.sum() >= 5]
    strong = np.any(big, axis=0) if big else strong & False
    near = strong.copy()
    for y, x in np.argwhere(body & ~strong & ~sash & (r > 105) & (r - b > 34)):
        if any(strong[u, v] for u, v in neighbors(y, x, H, W)):
            near[y, x] = True
    # tronco: escuros acima da linha de baixo da faixa são sombra/contorno da pele, não calça
    waist = (int(np.argwhere(sash)[:, 0].max()) if sash.any() else chin + 6)
    limb = near | sash
    D0 = flood(limb, [tuple(p) for p in np.argwhere(sash)]) if sash.any() else np.where(near, 6, -1)
    if not down:
        for y, x in np.argwhere(body & ~limb & (Y <= waist - 1)):
            if any(limb[u, v] for u, v in neighbors(y, x, H, W)):
                limb[y, x] = True
    low = body & ~limb
    boot = low & (r - b >= 33) & (r >= 64)
    B = np.zeros((H, W), bool)
    for y, x in np.argwhere(low):
        w = (slice(max(0, y - 1), y + 2), slice(max(0, x - 1), x + 2))
        B[y, x] = boot[w].sum() * 1.15 >= (low & ~boot)[w].sum()
    keep = np.zeros((H, W), bool)
    for c in comps(B):
        cy = np.argwhere(c)[:, 0].mean()
        if c.sum() >= 9 and (down or cy > waist + (H - waist) * 0.35):
            keep |= c
    B = keep
    # a sola e o contorno em volta da bota também são bota
    for _ in range(2):
        for y, x in np.argwhere(low & ~B & (lum < 62)):
            n = [(u, v) for u, v in neighbors(y, x, H, W)]
            if sum(B[u, v] for u, v in n) >= 3 or (y >= H - 2 and any(B[u, v] for u, v in n)):
                B[y, x] = True
    if i in BOOTS:
        bx0, by0, bx1, by1 = BOOTS[i]
        B |= low & (X >= bx0) & (X <= bx1) & (Y >= by0) & (Y <= by1)
    # a bota inteira, com contorno e sombra: tudo o que é perna na caixa de cada bota
    if not down:
        for c in comps(B):
            ys, xs = np.nonzero(c)
            B |= low & (Y > ys.min()) & (Y <= ys.max() + 2) & (X >= xs.min() - 2) & (X <= xs.max() + 2)
    out = np.zeros((H, W), int)
    out[low & ~B] = CODE['pants']
    out[B] = CODE['boot']
    if not down:   # fios de cabelo soltos perto da nuca não são calça
        for c in comps(out == CODE['pants']):
            if np.argwhere(c)[:, 0].max() < waist:
                out[c] = 0
    if down:
        _, bx, by = FALL[i]
        out[low] = CODE['pants']
        out[low & (X < bx) & (Y >= by)] = CODE['boot']
        out[low & (X >= FALL[i][0] - 5)] = CODE['arm']
    # braços: distância da faixa do peito separa peito, ombro, antebraço e mão
    seeds = [tuple(p) for p in np.argwhere(sash)]
    D = flood(limb, seeds) if seeds else np.where(limb, 5, -1)
    fx, fy = GRIP['fist']['warrior'][i]
    fist = (X + 0.5 - fx) ** 2 + (Y + 0.5 - fy) ** 2 <= 3.3 ** 2
    for c in comps(limb & ~sash):
        d = np.where(c, D, -1)
        far = d.max()
        for y, x in np.argwhere(c):
            k = d[y, x]
            n = 'arm' if k < 0 else 'chest' if k <= 2 else 'shoulder' if k <= 6 else 'arm'
            if far >= 9 and k >= far - 3 and not down:
                n = 'hand'
            out[y, x] = CODE[('shoulder' if x < FALL[i][0] - 5 else 'arm') if down else n]
    if i < 52:
        out[limb & ~sash & fist] = CODE['hand']
    out[sash] = CODE['sash']
    upper = np.isin(out, [CODE[n] for n in ('chest', 'shoulder', 'sash')])
    for y, x in np.argwhere(out == CODE['pants']):
        if not down and y <= waist + 2 and any(upper[u, v] for u, v in neighbors(y, x, H, W)):
            out[y, x] = CODE['belt']
    pants = out == CODE['pants']
    for y, x in np.argwhere(out == CODE['boot']):
        if y > 0 and pants[y - 1, x]:
            out[y, x] = CODE['cuff']
    # tom 0..7 dentro da faixa de luz de cada tipo de superfície
    combat = i >= 32
    span = {'chest': (45, 215), 'shoulder': (45, 215), 'arm': (45, 215), 'hand': (45, 215), 'sash': (90, 225),
            'belt': (20, 75), 'pants': (20, 122 if not combat else 112), 'boot': (15, 150 if not combat else 112), 'cuff': (15, 80)}
    tone = np.zeros((H, W), int)
    for n, (lo, hi) in span.items():
        m = out == CODE[n]
        tone[m] = np.clip(np.round((lum[m] - lo) / (hi - lo) * (TONES - 1)), 0, TONES - 1)
    # capuz: contorno convexo do cabelo, aberto no rosto
    hood = np.zeros((H, W), int)
    htone = np.zeros((H, W), int)
    open_ = ((Y >= eye - 2) & (X >= ex0 - 1)) if not down else ((dark | skin) & (X >= FALL[i][0] + 3) & (Y >= eye - 3))
    hm = hull(HM & (Y <= chin + 1)) & ~open_ if not down else HM
    hy, hx = np.argwhere(hm).mean(0)
    rad = max(1, np.sqrt(hm.sum() / 3.14))
    for y, x in np.argwhere(hm):
        ns = list(neighbors(y, x, H, W))
        edge = len(ns) < 8 or any(not hm[u, v] and not open_[u, v] for u, v in ns)
        rim = any(open_[u, v] and op[u, v] for u, v in ns)
        ball = 0.62 - 0.32 * ((y - hy) + 0.45 * (x - hx) * -1) / rad
        fold = (lum[y, x] - 95) / 330 if HM[y, x] else -0.08
        hood[y, x] = CODE['hoodTrim'] if rim else CODE['hood']
        htone[y, x] = 0 if edge and not rim else int(np.clip(round((ball + fold) * (TONES - 1)), 1, TONES - 1))
    top = int(np.argwhere(hm)[:, 0].min())
    tx = float(np.argwhere(hm & (Y <= top + 1))[:, 1].mean())
    # gola da capa: meio dos ombros, na altura do queixo
    sh = np.argwhere(np.isin(out, [CODE['chest'], CODE['shoulder'], CODE['sash']]))
    neck = [round(float(sh[:, 1].mean()), 1), int(sh[:, 0].min())] if len(sh) else [W / 2, chin + 1]
    return {'code': out, 'tone': tone, 'hood': hood, 'htone': htone, 'head': [round(tx, 1), top], 'neck': neck, 'size': (W, H), 'span': span}


def rle(code, tone):
    """Linha a linha, em pares [repetições, região × TONES + tom]; 0 = vazio."""
    v = np.where(code > 0, code * TONES + tone, 0).ravel().tolist()
    out, k = [], 0
    while k < len(v):
        n = 1
        while k + n < len(v) and v[k + n] == v[k]:
            n += 1
        out += [n, v[k]]
        k += n
    if out[-1] == 0:
        out = out[:-2]
    return out


def ramp(name):
    """Cores da peça: 5 tons da cor principal e 5 do enfeite (a segunda cor), do escuro ao claro."""
    import colorsys
    a = np.asarray(sprite(name)).reshape(-1, 4)
    px = [tuple(int(c) for c in p[:3]) for p in a if p[3] > 180]
    hsv = [colorsys.rgb_to_hsv(*(c / 255 for c in p)) for p in px]
    fam = lambda h, s, v: 'grey' if s < 0.22 or (v < 0.2) else int(((h * 360 + 20) % 360) // 40)
    votes = {}
    for p, (h, s, v) in zip(px, hsv):
        if v > 0.3:
            votes[fam(h, s, v)] = votes.get(fam(h, s, v), 0) + (0.45 if fam(h, s, v) == 'grey' else 1)
    order = sorted(votes, key=lambda k: -votes[k])

    def tones(f):
        c = sorted((p for p, q in zip(px, hsv) if fam(*q) == f), key=lambda p: 0.35 * p[0] + 0.5 * p[1] + 0.15 * p[2])
        n = len(c)
        return [[round(float(np.mean([p[k] for p in c[int(n * lo):max(int(n * lo) + 1, int(n * hi))]]))) for k in range(3)]
                for lo, hi in ((0, 0.12), (0.12, 0.35), (0.35, 0.6), (0.6, 0.85), (0.85, 1))]
    main = tones(order[0])
    dark = [round(c * 0.3) for c in main[1]]
    main = [dark] + main[1:]
    second = next((f for f in order[1:] if votes[f] >= max(4, votes[order[0]] * 0.06)), None)
    trim = tones(second) if second is not None else [main[1], main[2], main[3], main[4], main[4]]
    hexa = lambda t: ''.join('%02x%02x%02x' % tuple(c) for c in t)
    return [hexa(main), hexa([[round(c * 0.4) for c in trim[1]]] + trim[1:])]


# capuz da Maga e do Assassino: a cabeça é a mesma em todos os quadros, só muda de lugar. No quadro 0 (medido à mão):
# coluna de trás, linha de baixo e abertura do rosto (x0, y0, x1, y1); e a parte da cabeça usada para achá-la nos outros
HEADS = {'mage': (8, 19, (19, 7, 31, 24), (16, 35, 19)), 'assassin': (4, 27, (14, 13, 31, 34), (12, 35, 26))}


def head_codes(cls):
    return head_hood(cls, True)


def head_hood(cls, raw=False):
    n = 'pd_' + cls
    back, chin, (ox0, oy0, ox1, oy1), (mx0, mx1, mh) = HEADS[cls]
    ref = np.asarray(sprite(n)).astype(int)
    H, W = ref.shape[:2]
    Y, X = np.mgrid[0:H, 0:W]
    lum = 0.35 * ref[..., 0] + 0.5 * ref[..., 1] + 0.15 * ref[..., 2]
    face = ((X - (ox0 + ox1) / 2) / ((ox1 - ox0) / 2)) ** 2 + ((Y - (oy0 + oy1) / 2) / ((oy1 - oy0) / 2)) ** 2 <= 1
    hm = hull((ref[..., 3] > 60) & (Y <= chin) & (X >= back)) & ~face & ((X - back) + (chin - Y) >= 5)
    hy, hx = np.argwhere(hm).mean(0)
    rad = np.sqrt(hm.sum() / 3.14)
    code, tone = np.zeros((H, W), int), np.zeros((H, W), int)
    for y, x in np.argwhere(hm):
        ns = list(neighbors(y, x, H, W))
        rim = any(face[u, v] for u, v in ns)
        edge = len(ns) < 8 or any(not hm[u, v] and not face[u, v] for u, v in ns)
        ball = 0.62 - 0.32 * ((y - hy) - 0.45 * (x - hx)) / rad
        code[y, x] = CODE['hoodTrim'] if rim else CODE['hood']
        tone[y, x] = 0 if edge and not rim else int(np.clip(round((ball + (lum[y, x] - 150) / 500) * (TONES - 1)), 1, TONES - 1))
    if raw:
        return code
    at = []
    for i in range(len(ATLAS[n]['frames'])):
        a = np.asarray(sprite(n, i)).astype(int)
        best = (1e9, 0, 0)
        for dy in range(-4, 5):
            for dx in range(-8, 16):
                y0 = max(0, -dy)
                if x_out(mx0 + dx, mx1 + dx, a.shape[1]) or mh + dy > a.shape[0]:
                    continue
                e = np.abs(a[y0 + dy:mh + dy, mx0 + dx:mx1 + dx] - ref[y0:mh, mx0:mx1]).mean()
                best = min(best, (e, dx, dy))
        at.append([best[1], best[2]])
    top = int(np.argwhere(hm)[:, 0].min())
    return {'w': W, 'h': H, 'hood': rle(code, tone), 'at': at, 'gloves': [gloves(cls, i) for i in range(len(at))], 'head': [round(float(np.argwhere(hm & (Y <= top + 1))[:, 1].mean()), 1), top]}


def glove_codes(cls, i):
    return gloves(cls, i, True)


def gloves(cls, i, raw=False):
    """Luvas da Maga e do Assassino: a pele em volta do punho da frente (grip.json) e da mão de trás (paperdoll.json)."""
    a = np.asarray(sprite('pd_' + cls, i)).astype(int)
    H, W = a.shape[:2]
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    Y, X = np.mgrid[0:H, 0:W]
    skin = (a[..., 3] > 60) & (r > 95) & (r > g + 14) & (g > b - 4) & (b > r * 0.34) & (b < g + 4)
    P = PD[cls][i]
    fx, fy = GRIP['fist'][cls][i]
    m = skin & ((X + 0.5 - fx) ** 2 + (Y + 0.5 - fy) ** 2 <= 4.4 ** 2)
    # mão de trás: a ponta de pele mais afastada da frente, na faixa das mãos
    reach = skin & (Y >= P['neck'] + 2) & (Y <= P['hips'][1] + (5 if cls == 'mage' else 3)) & (X < fx - 7) & (X <= P['hips'][0] + 1)
    reach = max(comps(reach), key=lambda c: c.sum()) if reach.any() else reach
    if reach.sum() >= 6 and (cls, i) != ('assassin', 19):   # nesse quadro só o pé está atrás
        ys, xs = np.nonzero(reach)
        k = np.argmax(ys * 1.0 - xs * 0.9)
        m |= skin & (Y >= P['neck'] + 2) & ((X - xs[k] - 1.5) ** 2 + (Y - ys[k] + 1.5) ** 2 <= 4.2 ** 2)
    lum = 0.35 * r + 0.5 * g + 0.15 * b
    # contorno escuro colado na luva acompanha a cor dela
    code = np.where(m, CODE['hand'], 0)
    if raw:
        return code
    tone = np.clip(np.round((lum - 60) / 170 * (TONES - 1)), 0, TONES - 1).astype(int)
    return rle(code, tone)


def x_out(a, b, w):
    return a < 0 or b > w


def main():
    frames = [regions(i) for i in range(len(ATLAS['pd_warrior']['frames']))]
    names = sorted(n for n in ATLAS if n.startswith('gb_') or (n.startswith('gs_') and n.rsplit('_', 1)[1] in ('armor', 'arms', 'pants')))
    # peças clássicas: as cores do próprio ícone
    eq = open(os.path.join(ROOT, 'src', 'data', 'equipment.ts')).read()
    for i, slot in re.findall(r"\{ id: '(\w+)'[^\n]*?slot: '(armor|boots|gloves)'", eq):
        icon = re.search(r"id: '%s'[^\n]*icon: '(\w+)'" % i, eq)
        names.append(icon.group(1) if icon else 'icon_' + i)
    data = {'regions': REGIONS, 'tones': TONES,
            'frames': [{'w': f['size'][0], 'h': f['size'][1], 'body': rle(f['code'], f['tone']), 'hood': rle(f['hood'], f['htone']),
                        'head': f['head'], 'neck': f['neck']} for f in frames],
            'heads': {c: head_hood(c) for c in HEADS},
            # luvas do set com as cores da armadura do mesmo set (o desenho das luvas tem pele do braço no meio)
            'ramps': {n: ramp(re.sub(r'_arms$', '_armor', n)) for n in names}}
    path = os.path.join(ROOT, 'src', 'data', 'dress.json')
    json.dump(data, open(path, 'w'), separators=(',', ':'))
    print('ok →', path, os.path.getsize(path) // 1024, 'KB')
    if len(sys.argv) > 1:
        cols = [(0, 0, 0), (255, 140, 60), (200, 60, 30), (255, 220, 160), (255, 255, 255), (255, 255, 0), (0, 255, 255), (60, 90, 255),
                (60, 200, 60), (180, 255, 120), (190, 60, 220), (255, 120, 255)]
        Z, cw, ch = 4, 340, 190
        o = Image.new('RGB', (cw * 7, ch * 8), (40, 60, 52))
        for i, f in enumerate(frames):
            W, H = f['size']
            for k, src in enumerate((f['code'], f['hood'])):
                im = Image.new('RGB', (W, H))
                for y, x in np.argwhere(src > 0):
                    im.putpixel((int(x), int(y)), cols[src[y, x]])
                o.paste(im.resize((W * Z, H * Z), 0), (i % 7 * cw + k * 170, i // 7 * ch))
        o.save(sys.argv[1])


if __name__ == '__main__':
    main()
