// Perfil do aparelho e qualidade gráfica do 3D (celular Android, tablet, PC).
//
// O núcleo começa num nível de qualidade escolhido pelo aparelho e ajusta a resolução sozinho pelo fps medido:
// se ficar lento, desce a resolução (e desliga brilho/sombras); se sobrar folga, volta a subir.

export type QualityTier = 'low' | 'medium' | 'high';

export interface DeviceProfile {
  android: boolean;
  ios: boolean;
  /** tela de toque (celular ou tablet) */
  touch: boolean;
  /** tablet: toque com tela grande (menor lado ≥ 600 px CSS) */
  tablet: boolean;
  /** memória em GB (navegadores Chromium/Android; senão estimada) */
  memory: number;
  cores: number;
  dpr: number;
  tier: QualityTier;
}

export function deviceProfile(): DeviceProfile {
  const nav = typeof navigator !== 'undefined' ? navigator : ({} as Navigator);
  const ua = nav.userAgent ?? '';
  const android = /Android/i.test(ua);
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && (nav.maxTouchPoints ?? 0) > 1);
  const touch = (typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window)) || android || ios;
  const minSide = typeof window !== 'undefined' ? Math.min(window.screen?.width ?? window.innerWidth, window.screen?.height ?? window.innerHeight) : 0;
  const tablet = touch && minSide >= 600;
  const memory = (nav as Navigator & { deviceMemory?: number }).deviceMemory ?? (touch ? 3 : 8);
  const cores = nav.hardwareConcurrency ?? 4;
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  let tier: QualityTier = 'high';
  if (touch) {
    // celular/tablet: forte (≥ 6 GB e 8 núcleos) = alto; médio na maioria; fraco (≤ 3 GB ou ≤ 4 núcleos) = leve
    tier = memory >= 6 && cores >= 8 ? 'high' : 'medium';
    if (memory <= 3 || cores <= 4) tier = 'low';
  } else if (memory <= 2 || cores <= 2) tier = 'low';
  else if (memory <= 4 || cores <= 4) tier = 'medium';
  const forced = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('quality') : null;
  if (forced === 'low' || forced === 'medium' || forced === 'high') tier = forced;
  return { android, ios, touch, tablet, memory, cores, dpr, tier };
}

/** Configuração gráfica de cada nível. */
export interface QualitySettings {
  /** resolução interna máxima (multiplica o tamanho CSS do canvas) */
  maxPixelRatio: number;
  /** brilho (bloom) e acabamento de cinema */
  postFx: boolean;
  /** sombras projetadas (só no ambiente de teste e em aparelhos fortes) */
  shadows: boolean;
  /** máximo de partículas desenhadas */
  particles: number;
  /** luzes dinâmicas dos poderes */
  pointLights: number;
}

export function qualitySettings(tier: QualityTier, p: DeviceProfile): QualitySettings {
  // o fundo é pixel art ampliado: acima de 1,5× não se vê diferença e só gasta placa de vídeo
  const dpr = Math.min(p.dpr, 1.5);
  if (tier === 'low') return { maxPixelRatio: 1, postFx: false, shadows: false, particles: 250, pointLights: 1 };
  if (tier === 'medium') return { maxPixelRatio: Math.min(dpr, p.tablet ? 1.25 : 1.15), postFx: true, shadows: false, particles: 450, pointLights: 2 };
  return { maxPixelRatio: dpr, postFx: true, shadows: !p.touch, particles: 700, pointLights: 3 };
}

/**
 * Resolução adaptável: mede o fps em janelas de 2 s e muda a escala da resolução interna em passos.
 * Abaixo de 45 fps desce; acima de 57 fps (com folga) sobe até o máximo do nível.
 */
export class AdaptiveResolution {
  scale = 1;
  /** fps médio da última janela medida */
  fps = 60;
  private t = 0;
  private n = 0;
  private last = 0;
  private calm = 0;
  constructor(private minScale = 0.6, private onChange: (scale: number) => void = () => {}) {}

  /** Chame uma vez por quadro. Devolve o fps quando fecha uma janela de medida (senão null). */
  tick(now = performance.now()): number | null {
    if (this.last) {
      const dt = now - this.last;
      // aba escondida / pausa longa: não conta
      if (dt < 250) { this.t += dt; this.n++; }
    }
    this.last = now;
    if (this.t < 2000) return null;
    this.fps = (this.n * 1000) / this.t;
    this.t = 0; this.n = 0;
    if (this.fps < 45 && this.scale > this.minScale) {
      this.scale = Math.max(this.minScale, this.scale - 0.15);
      this.calm = 0;
      this.onChange(this.scale);
    } else if (this.fps > 57 && this.scale < 1) {
      // só sobe depois de duas janelas seguidas com folga (evita ficar oscilando)
      if (++this.calm >= 2) { this.scale = Math.min(1, this.scale + 0.1); this.calm = 0; this.onChange(this.scale); }
    } else this.calm = 0;
    return this.fps;
  }
}
