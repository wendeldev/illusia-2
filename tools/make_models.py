"""Gera modelos 3D low-poly originais em GLB (glTF 2.0 binário) para o núcleo Babylon.js.

Saída em public/models/:
  tree_pine.glb   pinheiro (tronco + 3 cones de folhagem)
  tree_round.glb  árvore de copa redonda (tronco + copa facetada)
  rock.glb        pedra facetada
  bush.glb        moita

Cada modelo é uma malha só, com sombreado chapado (normais por face) e cores por vértice (COLOR_0), em metros, com a
base em y = 0. Uso: python3 -I tools/make_models.py
"""
import json
import math
import random
import struct
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "public" / "models"


def hexrgb(h):
    """Cor CSS (sRGB) → valor linear, que é o que o glTF espera nas cores por vértice."""
    h = h.lstrip("#")
    return [(int(h[i:i + 2], 16) / 255) ** 2.2 for i in (0, 2, 4)]


class MeshBuilder:
    def __init__(self):
        self.pos, self.nrm, self.col = [], [], []

    def tri(self, a, b, c, color, jitter=0.0, rnd=None):
        ux, uy, uz = (b[i] - a[i] for i in range(3))
        vx, vy, vz = (c[i] - a[i] for i in range(3))
        n = (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
        ln = math.sqrt(sum(x * x for x in n)) or 1
        n = tuple(x / ln for x in n)
        k = 1 + (rnd.uniform(-jitter, jitter) if rnd else 0)
        col = [min(1, max(0, x * k)) for x in color]
        for p in (a, b, c):
            self.pos.append(p)
            self.nrm.append(n)
            self.col.append(col)

    def quad(self, a, b, c, d, color, **kw):
        self.tri(a, b, c, color, **kw)
        self.tri(a, c, d, color, **kw)

    def cone(self, y0, y1, r, segs, color, rnd, tilt=0.0):
        """Cone de folhagem (base em y0, ponta em y1), com fundo."""
        tip = (rnd.uniform(-tilt, tilt), y1, rnd.uniform(-tilt, tilt))
        ring = []
        for i in range(segs):
            a = 2 * math.pi * i / segs + rnd.uniform(-0.15, 0.15)
            rr = r * rnd.uniform(0.85, 1.1)
            ring.append((math.cos(a) * rr, y0 + rnd.uniform(-0.08, 0.08), math.sin(a) * rr))
        for i in range(segs):
            p, q = ring[i], ring[(i + 1) % segs]
            self.tri(p, tip, q, color, jitter=0.12, rnd=rnd)
            self.tri(q, (0, y0 + 0.1, 0), p, [x * 0.6 for x in color], rnd=rnd)

    def cylinder(self, y0, y1, r0, r1, segs, color, rnd):
        for i in range(segs):
            a0, a1 = 2 * math.pi * i / segs, 2 * math.pi * (i + 1) / segs
            p0 = (math.cos(a0) * r0, y0, math.sin(a0) * r0)
            p1 = (math.cos(a1) * r0, y0, math.sin(a1) * r0)
            q0 = (math.cos(a0) * r1, y1, math.sin(a0) * r1)
            q1 = (math.cos(a1) * r1, y1, math.sin(a1) * r1)
            self.quad(p0, q0, q1, p1, color, jitter=0.08, rnd=rnd)

    def blob(self, cx, cy, cz, r, color, rnd, squash=1.0, detail=1, noise=0.18):
        """Icosfera deformada (copa, pedra, moita)."""
        t = (1 + 5 ** 0.5) / 2
        v = [(-1, t, 0), (1, t, 0), (-1, -t, 0), (1, -t, 0), (0, -1, t), (0, 1, t), (0, -1, -t), (0, 1, -t),
             (t, 0, -1), (t, 0, 1), (-t, 0, -1), (-t, 0, 1)]
        f = [(0, 11, 5), (0, 5, 1), (0, 1, 7), (0, 7, 10), (0, 10, 11), (1, 5, 9), (5, 11, 4), (11, 10, 2), (10, 7, 6),
             (7, 1, 8), (3, 9, 4), (3, 4, 2), (3, 2, 6), (3, 6, 8), (3, 8, 9), (4, 9, 5), (2, 4, 11), (6, 2, 10),
             (8, 6, 7), (9, 8, 1)]
        v = [tuple(x / math.sqrt(sum(y * y for y in p)) for x in p) for p in v]
        for _ in range(detail):
            cache, nf = {}, []

            def mid(i, j):
                key = (min(i, j), max(i, j))
                if key not in cache:
                    p = [(v[i][k] + v[j][k]) / 2 for k in range(3)]
                    ln = math.sqrt(sum(x * x for x in p))
                    v.append(tuple(x / ln for x in p))
                    cache[key] = len(v) - 1
                return cache[key]
            for a, b, c in f:
                ab, bc, ca = mid(a, b), mid(b, c), mid(c, a)
                nf += [(a, ab, ca), (b, bc, ab), (c, ca, bc), (ab, bc, ca)]
            f = nf
        k = [1 + rnd.uniform(-noise, noise) for _ in v]
        pts = [(cx + p[0] * r * k[i], cy + p[1] * r * squash * k[i], cz + p[2] * r * k[i]) for i, p in enumerate(v)]
        for a, b, c in f:
            # mais claro em cima, mais escuro embaixo (luz do céu)
            h = (pts[a][1] + pts[b][1] + pts[c][1]) / 3 - cy
            shade = 0.82 + 0.3 * max(-1, min(1, h / (r * squash)))
            self.tri(pts[a], pts[c], pts[b], [x * shade for x in color], jitter=0.1, rnd=rnd)


def pine(seed=1):
    rnd = random.Random(seed)
    m = MeshBuilder()
    m.cylinder(0, 1.3, 0.22, 0.16, 7, hexrgb("#6b4a2b"), rnd)
    greens = ["#2f6b3a", "#3b7f45", "#4b9452"]
    for i, (y0, y1, r) in enumerate([(0.9, 2.8, 1.35), (1.9, 3.7, 1.05), (2.9, 4.6, 0.72)]):
        m.cone(y0, y1, r, 9, hexrgb(greens[i]), rnd, tilt=0.08)
    return m


def round_tree(seed=2):
    rnd = random.Random(seed)
    m = MeshBuilder()
    m.cylinder(0, 1.6, 0.26, 0.18, 7, hexrgb("#7a5532"), rnd)
    m.blob(0, 2.7, 0, 1.45, hexrgb("#4f9a3f"), rnd, squash=0.85, detail=1)
    m.blob(0.75, 2.35, 0.3, 0.8, hexrgb("#5aa846"), rnd, squash=0.9, detail=1)
    m.blob(-0.7, 2.45, -0.25, 0.85, hexrgb("#478c39"), rnd, squash=0.9, detail=1)
    return m


def rock(seed=3):
    rnd = random.Random(seed)
    m = MeshBuilder()
    m.blob(0, 0.42, 0, 0.75, hexrgb("#8b8f98"), rnd, squash=0.6, detail=1, noise=0.22)
    m.blob(0.55, 0.25, 0.2, 0.38, hexrgb("#7b7f88"), rnd, squash=0.7, detail=0, noise=0.2)
    return m


def bush(seed=4):
    rnd = random.Random(seed)
    m = MeshBuilder()
    for dx, dz, r in [(0, 0, 0.6), (0.5, 0.15, 0.45), (-0.5, -0.1, 0.48)]:
        m.blob(dx, r * 0.75, dz, r, hexrgb("#3f8a3a"), rnd, squash=0.8, detail=1)
    return m


def write_glb(mesh, path, name):
    n = len(mesh.pos)
    pos = b"".join(struct.pack("<3f", *p) for p in mesh.pos)
    nrm = b"".join(struct.pack("<3f", *p) for p in mesh.nrm)
    col = b"".join(struct.pack("<4f", *c, 1.0) for c in mesh.col)
    blob = pos + nrm + col
    mn = [min(p[i] for p in mesh.pos) for i in range(3)]
    mx = [max(p[i] for p in mesh.pos) for i in range(3)]
    gltf = {
        "asset": {"version": "2.0", "generator": "Lumen make_models.py"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": name}],
        "meshes": [{"name": name, "primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1, "COLOR_0": 2}, "material": 0}]}],
        "materials": [{"name": name + "_mat", "doubleSided": True, "pbrMetallicRoughness": {"baseColorFactor": [1, 1, 1, 1], "metallicFactor": 0, "roughnessFactor": 1}}],
        "buffers": [{"byteLength": len(blob)}],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": len(pos), "target": 34962},
            {"buffer": 0, "byteOffset": len(pos), "byteLength": len(nrm), "target": 34962},
            {"buffer": 0, "byteOffset": len(pos) + len(nrm), "byteLength": len(col), "target": 34962},
        ],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": n, "type": "VEC3", "min": mn, "max": mx},
            {"bufferView": 1, "componentType": 5126, "count": n, "type": "VEC3"},
            {"bufferView": 2, "componentType": 5126, "count": n, "type": "VEC4"},
        ],
    }
    js = json.dumps(gltf, separators=(",", ":")).encode()
    js += b" " * ((4 - len(js) % 4) % 4)
    blob += b"\0" * ((4 - len(blob) % 4) % 4)
    total = 12 + 8 + len(js) + 8 + len(blob)
    with open(path, "wb") as f:
        f.write(struct.pack("<4sII", b"glTF", 2, total))
        f.write(struct.pack("<I4s", len(js), b"JSON") + js)
        f.write(struct.pack("<I4s", len(blob), b"BIN\0") + blob)
    return n


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for name, fn in [("tree_pine", pine), ("tree_round", round_tree), ("rock", rock), ("bush", bush)]:
        n = write_glb(fn(), OUT / f"{name}.glb", name)
        print(f"{name}.glb: {n // 3} triângulos, {(OUT / f'{name}.glb').stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
