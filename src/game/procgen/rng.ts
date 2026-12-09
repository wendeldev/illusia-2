// Aleatoriedade com semente para a geração procedural.
//
// Tudo que o mundo procedural sorteia passa por aqui: a mesma semente sempre dá o mesmo mapa (terreno, fundo,
// vegetação, luzes, clima), e cada sistema tem o seu "fluxo" próprio (stream) — mudar a quantidade de árvores não
// muda a posição das montanhas, por exemplo.

/** Mistura inteiros num hash de 32 bits (bem espalhado). */
export function hash(...n: number[]): number {
  let h = 0x811c9dc5 >>> 0;
  for (const v of n) {
    h ^= Math.floor(v) >>> 0;
    h = Math.imul(h, 0x01000193) >>> 0;
    h ^= h >>> 13;
    h = Math.imul(h, 0x5bd1e995) >>> 0;
    h ^= h >>> 15;
  }
  return h >>> 0;
}

/** Hash de um texto (nome de fluxo, id de fase). */
export function hashStr(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h >>> 0;
}

export type Rng = () => number;

/** Gerador mulberry32: rápido, 32 bits, período 2^32. */
export function rng(seed: number): Rng {
  let s = (seed >>> 0) || 0x9e3779b9;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fluxo independente de uma semente (ex.: stream(seed, 'flora', setor)). */
export function stream(seed: number, tag: string, ...extra: number[]): Rng {
  return rng(hash(seed, hashStr(tag), ...extra));
}

export const range = (r: Rng, a: number, b: number) => a + (b - a) * r();
export const pick = <T>(r: Rng, a: readonly T[]): T => a[Math.floor(r() * a.length) % a.length];

/** Sorteio com pesos: [valor, peso][]. */
export function weighted<T>(r: Rng, list: readonly (readonly [T, number])[]): T {
  let total = 0;
  for (const [, w] of list) total += w;
  let k = r() * total;
  for (const [v, w] of list) { k -= w; if (k <= 0) return v; }
  return list[list.length - 1][0];
}

/** Ruído 1D suave (valor interpolado, 3 oitavas), de 0 a 1. */
export function noise1D(seed: number): (x: number) => number {
  const r = rng(seed);
  const tab = Array.from({ length: 256 }, () => r());
  const v = (x: number) => {
    const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
    return tab[i & 255] * (1 - u) + tab[(i + 1) & 255] * u;
  };
  return (x: number) => v(x) * 0.6 + v(x * 2.1 + 17) * 0.28 + v(x * 4.3 + 41) * 0.12;
}

/** Ruído 2D suave (valor interpolado), de 0 a 1. */
export function noise2D(seed: number): (x: number, y: number) => number {
  const r = rng(seed);
  const tab = Array.from({ length: 512 }, () => r());
  const perm = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
  const at = (x: number, y: number) => tab[(perm[x & 255] + (y & 255)) & 511];
  const v = (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const u = fx * fx * (3 - 2 * fx), w = fy * fy * (3 - 2 * fy);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return (a * (1 - u) + b * u) * (1 - w) + (c * (1 - u) + d * u) * w;
  };
  return (x: number, y: number) => v(x, y) * 0.62 + v(x * 2.03 + 11, y * 2.03 + 7) * 0.26 + v(x * 4.1 + 23, y * 4.1 + 31) * 0.12;
}

/**
 * Semente do mundo: ?seed=N na URL (fica salva) ou 0. Com 0 os mapas são os de sempre (fase n usa a semente n);
 * com outra semente cada fase ganha uma composição nova, mantendo a identidade da região.
 */
export const WORLD_SEED: number = (() => {
  try {
    if (typeof location === 'undefined') return 0;
    const q = new URLSearchParams(location.search).get('seed');
    if (q !== null) {
      const v = q === '' || q === 'random' ? Math.floor(Math.random() * 1e6) : Math.abs(Math.floor(Number(q))) || 0;
      try { localStorage.setItem('lumen-seed', String(v)); } catch { /* sem armazenamento */ }
      return v;
    }
    const saved = Number(localStorage.getItem('lumen-seed') ?? 0);
    return Number.isFinite(saved) ? Math.abs(Math.floor(saved)) : 0;
  } catch {
    return 0;
  }
})();
