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
  /** resolução interna de base (multiplica o tamanho CSS do canvas); no toque, ver internalRatio */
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

/** Pixels desenhados por quadro que cada nível aguenta no celular (720p ≈ 0,9 milhão; 1080p ≈ 2,1 milhões). */
const PIXEL_BUDGET: Record<QualityTier, number> = { low: 1.0e6, medium: 1.6e6, high: 2.4e6 };

/**
 * Resolução interna (multiplica o tamanho CSS do canvas) para uma tela de cssW × cssH.
 * No toque ela sai dos pixels reais da tela: contar em pixels CSS dava ~280 linhas esticadas para 840 num celular
 * com densidade 3 (jogo borrado, principalmente com a barra do navegador aberta). Nunca passa da densidade da tela
 * nem fica abaixo do valor fixo do nível.
 */
export function internalRatio(q: QualitySettings, p: DeviceProfile, cssW: number, cssH: number): number {
  if (!p.touch) return q.maxPixelRatio;
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : p.dpr;
  return Math.max(q.maxPixelRatio, Math.min(dpr, Math.sqrt(PIXEL_BUDGET[p.tier] / Math.max(1, cssW * cssH))));
}

/**
 * Resolução adaptável: mede o fps em janelas de 2 s e muda a escala da resolução interna em passos.
 * Abaixo de 45 fps desce; acima de 57 fps (com folga) sobe até o máximo do nível.
 * Só fica baixa se isso deixar o jogo mais rápido: se o limite for outro (processador, economia de bateria a 30 fps),
 * baixar só borraria a imagem, então volta para a resolução de antes e espera para tentar de novo.
 */
export class AdaptiveResolution {
  scale = 1;
  /** fps médio da última janela medida */
  fps = 60;
  private t = 0;
  private n = 0;
  private last = 0;
  private calm = 0;
  /** descida em teste: escala e fps de antes dela, e quantos passos já deu sem ganho */
  private trial: { scale: number; fps: number; steps: number } | null = null;
  /** conferindo a volta: escala e fps de quando estava baixa (a cena pode ter mudado no meio do teste) */
  private verify: { scale: number; fps: number } | null = null;
  /** janelas até poder descer de novo depois de uma descida que não ajudou */
  private wait = 0;
  private backoff = 15;
  constructor(private minScale = 0.6, private onChange: (scale: number) => void = () => {}) {}

  /**
   * Chame uma vez por quadro. hold: ainda há brilho para desligar antes de mexer na resolução (abaixo de 40 fps).
   * Devolve o fps quando fecha uma janela de medida (senão null).
   */
  tick(now = performance.now(), hold = false): number | null {
    if (this.last) {
      const dt = now - this.last;
      // aba escondida / pausa longa: não conta
      if (dt < 500) { this.t += dt; this.n++; }
    }
    this.last = now;
    if (this.t < 2000) return null;
    this.fps = (this.n * 1000) / this.t;
    this.t = 0; this.n = 0;
    if (hold && this.fps < 40) return this.fps;
    if (this.wait > 0) this.wait--;
    if (this.verify) {
      const low = this.verify;
      this.verify = null;
      if (this.fps < 45 && this.fps < low.fps * 0.9) {
        // voltar piorou: a resolução pesa, sim. Fica na baixa e segue descendo dali se precisar
        this.backoff = 15;
        this.set(low.scale);
        return this.fps;
      }
      this.wait = this.backoff;
      this.backoff = Math.min(120, this.backoff * 2);
    }
    const helped = !!this.trial && this.fps >= this.trial.fps * 1.1;
    if (helped) { this.trial = null; this.backoff = 15; }
    if (this.fps < 45) {
      this.calm = 0;
      const stuck = !!this.trial && (this.trial.steps >= 2 || this.scale <= this.minScale);
      if (this.trial && stuck) {
        // dois passos sem ganho: a resolução não é o problema
        const back = this.trial.scale;
        this.trial = null;
        this.verify = { scale: this.scale, fps: this.fps };
        this.set(back);
      } else if (this.scale > this.minScale && this.wait <= 0) {
        this.trial ??= { scale: this.scale, fps: this.fps, steps: 0 };
        this.trial.steps++;
        this.set(Math.max(this.minScale, this.scale - 0.15));
      }
    } else {
      this.trial = null;
      if (this.fps > 57 && this.scale < 1) {
        // só sobe depois de duas janelas seguidas com folga (evita ficar oscilando)
        if (++this.calm >= 2) { this.calm = 0; this.set(Math.min(1, this.scale + 0.1)); }
      } else this.calm = 0;
    }
    return this.fps;
  }

  private set(scale: number): void {
    this.scale = scale;
    this.onChange(scale);
  }
}
