// Ponto de entrada do 3D da engine: escolhe e cria o núcleo de renderização.
//
// - Babylon.js é o núcleo padrão;
// - Three.js continua disponível como reserva (?engine=three) e entra sozinho se o Babylon falhar ao iniciar;
// - a escolha por endereço fica salva no aparelho (?engine=auto volta ao padrão).
// As bibliotecas só são baixadas quando o modo 3D é usado.
import type { Render3DCoreName, Renderer3D } from './state';

export type { BackdropState, Render3DCoreName, Renderer3D } from './state';

const KEY = 'lumen-engine';

/** Núcleo pedido: endereço (?engine=babylon|three|auto) > escolha salva > Babylon. */
export function preferredCore(): Render3DCoreName {
  let pick: string | null = null;
  try {
    const q = new URLSearchParams(location.search).get('engine');
    if (q === 'babylon' || q === 'three') { localStorage.setItem(KEY, q); pick = q; }
    else if (q === 'auto') localStorage.removeItem(KEY);
    pick ??= localStorage.getItem(KEY);
  } catch { /* armazenamento bloqueado: usa o padrão */ }
  return pick === 'three' ? 'three' : 'babylon';
}

async function create(core: Render3DCoreName, canvas: HTMLCanvasElement): Promise<Renderer3D> {
  if (core === 'three') {
    const { Backdrop3D } = await import('../backdrop3d');
    return new Backdrop3D(canvas);
  }
  const { BabylonCore } = await import('./babylon/core');
  return new BabylonCore(canvas);
}

/**
 * Cria o núcleo 3D. Se o preferido falhar (driver antigo, extensão ausente), tenta o outro num canvas novo
 * (um canvas que já teve contexto WebGL não pode ser reaproveitado por outra biblioteca).
 */
export async function createRenderer3D(canvas: HTMLCanvasElement): Promise<Renderer3D> {
  const first = preferredCore();
  try {
    return await create(first, canvas);
  } catch (err) {
    console.warn(`Núcleo 3D ${first} indisponível; usando o outro`, err);
    const fresh = canvas.cloneNode(false) as HTMLCanvasElement;
    canvas.replaceWith(fresh);
    return create(first === 'babylon' ? 'three' : 'babylon', fresh);
  }
}
