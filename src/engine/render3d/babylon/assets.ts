// Texturas e geometria em lote para o núcleo Babylon.js.
// - pranchas do jogo (atlas .webp) viram texturas com filtro de pixel art;
// - blocos do terreno viram texturas repetíveis em potência de 2 (funciona até em WebGL 1 de Android antigo);
// - placas (quads) e faces de bloco com a mesma textura são juntadas numa malha só (poucas chamadas de desenho).
import { Constants } from '@babylonjs/core/Engines/constants';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { Scene } from '@babylonjs/core/scene';
import { groundTexture, spriteSource } from '../../sprites';

/** Cache de texturas por cena. */
export class TextureBank {
  private atlases = new Map<HTMLImageElement, Texture>();
  private tiles = new Map<string, Texture>();
  private grounds = new Map<string, { tex: Texture; blocks: number; aspect: number }>();
  private misc = new Map<string, Texture>();
  constructor(private scene: Scene) {}

  /** Textura de uma prancha inteira, feita da imagem que o jogo já carregou (não baixa de novo). */
  atlas(img: HTMLImageElement): Texture {
    let t = this.atlases.get(img);
    if (!t) {
      const tex = new DynamicTexture('atlas:' + (img.currentSrc || img.src).split('/').pop(), { width: img.naturalWidth || img.width, height: img.naturalHeight || img.height },
        this.scene, false, /\/hd\//.test(img.src) ? Constants.TEXTURE_BILINEAR_SAMPLINGMODE : Constants.TEXTURE_NEAREST_LINEAR);
      const g = tex.getContext() as unknown as CanvasRenderingContext2D;
      g.clearRect(0, 0, img.width, img.height);
      g.drawImage(img, 0, 0);
      tex.update(true, true);
      tex.wrapU = tex.wrapV = Texture.CLAMP_ADDRESSMODE;
      tex.hasAlpha = true;
      t = tex;
      this.atlases.set(img, t);
    }
    return t;
  }

  /**
   * Textura repetível de um bloco do atlas. 'side': o desenho do bloco; 'top': superfície vista de cima, feita com
   * pixels sorteados das linhas de cima do bloco (grama, neve, areia, pedra...).
   * Sempre em potência de 2 (64×64 ou 64×128): repetição funciona em qualquer celular.
   */
  tile(name: string, mode: 'side' | 'top'): Texture | null {
    const key = name + ':' + mode;
    const hit = this.tiles.get(key);
    if (hit) return hit;
    const src = spriteSource(name);
    if (!src) return null;
    const tmp = document.createElement('canvas');
    tmp.width = src.w; tmp.height = src.h;
    const g0 = tmp.getContext('2d', { willReadFrequently: true })!;
    g0.drawImage(src.img, src.x, src.y, src.w, src.h, 0, 0, src.w, src.h);
    const W = 64;
    const H = mode === 'top' ? 64 : pot((src.h / src.w) * W);
    const tex = new DynamicTexture('tile:' + key, { width: W, height: H }, this.scene, false, Constants.TEXTURE_NEAREST_SAMPLINGMODE);
    const g = tex.getContext() as unknown as CanvasRenderingContext2D;
    g.imageSmoothingEnabled = false;
    if (mode === 'top') {
      const band = g0.getImageData(0, 0, src.w, Math.max(2, Math.round(src.h * 0.4)));
      const solid: number[] = [];
      for (let i = 0; i < band.data.length; i += 4) if (band.data[i + 3] > 200) solid.push(i);
      const out = g.createImageData(W, H);
      let seed = 7;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      // pixels em blocos de 2×2: o grão fica parecido com o do desenho original (64 px ≈ 48 px do bloco)
      for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
        const j = solid.length ? solid[Math.floor(rnd() * solid.length)] : 0;
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const i = ((y + dy) * W + x + dx) * 4;
          out.data[i] = band.data[j]; out.data[i + 1] = band.data[j + 1]; out.data[i + 2] = band.data[j + 2]; out.data[i + 3] = 255;
        }
      }
      g.putImageData(out, 0, 0);
    } else {
      g.clearRect(0, 0, W, H);
      g.drawImage(tmp, 0, 0, W, H);
    }
    tex.update(true);
    tex.wrapU = tex.wrapV = Texture.WRAP_ADDRESSMODE;
    tex.hasAlpha = mode === 'side';
    this.tiles.set(key, tex);
    return tex;
  }

  /** Textura do chão em alta resolução (ver groundTexture): filtrada, nítida de perto e sem cintilar de longe. */
  ground(name: string, part: 'top' | 'body' | 'surf'): { tex: Texture; blocks: number; aspect: number } | null {
    const key = `hd:${name}:${part}`;
    const hit = this.grounds.get(key);
    if (hit) return hit;
    const src = groundTexture(name, part);
    if (!src) return null;
    const tex = new DynamicTexture(key, { width: src.canvas.width, height: src.canvas.height }, this.scene, true, Constants.TEXTURE_TRILINEAR_SAMPLINGMODE);
    (tex.getContext() as unknown as CanvasRenderingContext2D).drawImage(src.canvas, 0, 0);
    tex.update(true);
    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = part === 'top' ? Texture.CLAMP_ADDRESSMODE : Texture.WRAP_ADDRESSMODE;
    tex.anisotropicFilteringLevel = 4;
    tex.hasAlpha = part === 'top';
    const made = { tex, blocks: src.blocks, aspect: src.aspect };
    this.grounds.set(key, made);
    this.tiles.set(key, tex);
    return made;
  }

  /** Textura desenhada por código (brilho radial, anel, ondinhas, céu...). */
  drawn(key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, opts: { wrap?: boolean; alpha?: boolean } = {}): Texture {
    const hit = this.misc.get(key);
    if (hit) return hit;
    const tex = new DynamicTexture('fx:' + key, { width: w, height: h }, this.scene, false, Constants.TEXTURE_BILINEAR_SAMPLINGMODE);
    const g = tex.getContext() as unknown as CanvasRenderingContext2D;
    g.clearRect(0, 0, w, h);
    draw(g);
    tex.update(true);
    tex.wrapU = tex.wrapV = opts.wrap ? Texture.WRAP_ADDRESSMODE : Texture.CLAMP_ADDRESSMODE;
    tex.hasAlpha = opts.alpha ?? true;
    this.misc.set(key, tex);
    return tex;
  }

  /** Brilho radial branco (centro forte, borda transparente). */
  radial(): Texture {
    return this.drawn('radial', 128, 128, (g) => {
      const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      r.addColorStop(0, 'rgba(255,255,255,1)');
      r.addColorStop(0.35, 'rgba(255,255,255,0.45)');
      r.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = r;
      g.fillRect(0, 0, 128, 128);
    });
  }

  /** Anel da onda de choque. */
  ring(): Texture {
    return this.drawn('ring', 128, 128, (g) => {
      const r = g.createRadialGradient(64, 64, 40, 64, 64, 64);
      r.addColorStop(0, 'rgba(255,255,255,0)');
      r.addColorStop(0.35, 'rgba(255,255,255,1)');
      r.addColorStop(0.75, 'rgba(255,255,255,0.6)');
      r.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = r;
      g.fillRect(0, 0, 128, 128);
    });
  }

  /** Ondinhas dos lagos (faixas claras que andam). */
  water(): Texture {
    return this.drawn('water', 64, 32, (g) => {
      g.fillStyle = '#b0b0b0'; g.fillRect(0, 0, 64, 32);
      g.fillStyle = '#ffffff';
      for (let k = 0; k < 14; k++) g.fillRect((k * 23) % 64, (k * 7) % 32, 6 + (k % 3) * 4, 1);
    }, { wrap: true, alpha: false });
  }

  dispose(): void {
    for (const m of [this.atlases, this.tiles, this.misc] as Map<unknown, Texture>[]) { m.forEach((t) => t.dispose()); m.clear(); }
    this.grounds.clear();
  }
}

function pot(n: number): number {
  return Math.max(16, Math.min(256, 2 ** Math.round(Math.log2(Math.max(1, n)))));
}

/**
 * Acumula retângulos (4 cantos cada) para virar uma malha só.
 * Cantos: cima-esq, cima-dir, baixo-esq, baixo-dir, em coordenadas da cena (y para cima).
 */
export class QuadBatch {
  private pos: number[] = [];
  private uv: number[] = [];
  private col: number[] = [];
  private idx: number[] = [];
  get empty(): boolean { return this.idx.length === 0; }

  add(corners: number[][], uv: number[][], shade?: [number, number]): void {
    const base = this.pos.length / 3;
    for (const c of corners) this.pos.push(c[0], c[1], c[2]);
    for (const t of uv) this.uv.push(t[0], t[1]);
    const [a, b] = shade ?? [1, 1];
    this.col.push(a, a, a, 1, a, a, a, 1, b, b, b, 1, b, b, b, 1);
    this.idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  }

  /** Placa de um quadro do atlas com canto de cima à esquerda em (x, y) e y para baixo (como no 2D). */
  addSprite(src: { img: HTMLImageElement; x: number; y: number; w: number; h: number }, x: number, y: number, w: number, h: number, flip = false, z = 0): void {
    const W = src.img.width, H = src.img.height;
    let u0 = src.x / W, u1 = (src.x + src.w) / W;
    if (flip) [u0, u1] = [u1, u0];
    // meio texel para dentro: sem "sangrar" pixels do quadro vizinho do atlas
    const v0 = 1 - (src.y + src.h - 0.5) / H, v1 = 1 - (src.y + 0.5) / H;
    this.add([[x, -y, z], [x + w, -y, z], [x, -(y + h), z], [x + w, -(y + h), z]], [[u0, v1], [u1, v1], [u0, v0], [u1, v0]]);
  }

  build(name: string, scene: Scene, opts: { colors?: boolean } = {}): Mesh {
    const vd = new VertexData();
    vd.positions = this.pos;
    vd.indices = this.idx;
    vd.uvs = this.uv;
    if (opts.colors) vd.colors = this.col;
    const normals: number[] = [];
    VertexData.ComputeNormals(this.pos, this.idx, normals);
    vd.normals = normals;
    const m = new Mesh(name, scene);
    vd.applyToMesh(m, false);
    return m;
  }
}
