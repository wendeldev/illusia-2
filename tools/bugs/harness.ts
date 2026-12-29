// Ambiente mínimo para rodar o jogo de verdade (Game + World + Ui) no Node, sem navegador.
// Tem que ser importado antes do jogo: Sfx, Input e Ui usam window/localStorage ao nascer.
type Fn = (e: unknown) => void;

export const store = new Map<string, string>();
export const listeners: Record<string, Fn[]> = {};
const on = (t: string, f: Fn) => { (listeners[t] ??= []).push(f); };
export const fire = (t: string, e: unknown = {}) => (listeners[t] ?? []).forEach((f) => f(e));

const g = globalThis as unknown as Record<string, unknown>;
g.localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
};
g.window = { addEventListener: on, setTimeout, clearTimeout, setInterval, clearInterval, innerWidth: 960, innerHeight: 540, devicePixelRatio: 1 };
g.location = { search: '?debug', origin: 'http://localhost' };
g.document = { addEventListener: on, visibilityState: 'visible', hidden: false, createElement: () => ({ getContext: () => null }) };

export const canvas = { addEventListener: on, setPointerCapture: () => {} } as unknown as HTMLCanvasElement;

/** Contexto 2D que aceita tudo e não desenha nada (para chamar render()). */
export function fakeCtx(): CanvasRenderingContext2D {
  const grad = { addColorStop: () => {} };
  const props: Record<string, unknown> = { globalAlpha: 1 };
  return new Proxy(props, {
    get: (t, k: string) => k in t ? t[k]
      : k === 'measureText' ? (s: string) => ({ width: s.length * 6 })
        : k.startsWith('create') ? () => grad : () => undefined,
    set: (t, k: string, v) => { t[k] = v; return true; },
  }) as unknown as CanvasRenderingContext2D;
}

export const key = (code: string, down = true) => fire(down ? 'keydown' : 'keyup', { code, repeat: false, preventDefault: () => {} });
export const tap = (code: string) => { key(code); key(code, false); };

/** Math.random com semente, para os testes darem sempre o mesmo resultado. */
export function seedRandom(seed: number): void {
  let s = seed >>> 0 || 1;
  Math.random = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
