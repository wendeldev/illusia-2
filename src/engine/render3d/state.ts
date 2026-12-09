// Contrato entre o jogo e o núcleo de renderização 3D.
//
// O jogo (World) não sabe qual biblioteca desenha a cena: a cada quadro ele entrega um BackdropState (câmera, cenário,
// terreno, luzes dos poderes, partículas...) e desenha personagens/objetos num canvas 2D pedido com beginActors().
// Qualquer núcleo que implemente Renderer3D serve: Babylon.js (padrão) ou Three.js (reserva).
import type { BackdropSpec } from '../../game/art/scenery';
import type { SceneryTheme, TerrainSeg } from '../../types';

export interface BackdropLight { x: number; y: number; color: string; power: number }

export interface WaterSurface { x0: number; x1: number; y: number; kind?: string }

export interface BackdropState {
  stageId: string;
  stageWidth: number;
  camX: number;
  camY: number;
  time: number;
  shakeX: number;
  shakeY: number;
  spec: () => BackdropSpec;
  lights: BackdropLight[];
  theme: SceneryTheme;
  /** semente da geração procedural da fase (mesma semente = mesmo ambiente) */
  seed?: number;
  /** ambiente 3D (normalmente igual ao tema; eventos podem usar outro) */
  env?: SceneryTheme;
  /** hora do dia da fase */
  mood?: 'day' | 'dusk' | 'night';
  terrain: { ground: TerrainSeg[]; platforms: TerrainSeg[]; water?: WaterSurface[] };
  /** partículas: x, y (chão), z (altura), d (profundidade), vida, tamanho, cor */
  particles: { x: number; y: number; z: number; d?: number; life: number; maxLife: number; size: number; color: string }[];
  /** ondas de choque (anel no chão) */
  effects: { kind: 'ring'; x: number; y: number; dir: number; radius: number; color: string; life: number; maxLife: number }[];
  /** halos de luz na frente dos personagens (poderes, projéteis, tiros) */
  halos: { x: number; y: number; r: number; color: string; a: number }[];
}

export type Render3DCoreName = 'babylon' | 'three';

/** O que o laço principal e o mundo esperam de um núcleo 3D. */
export interface Renderer3D {
  readonly core: Render3DCoreName;
  /** pronto para desenhar (pranchas carregadas) */
  ready(): boolean;
  /** desenha um quadro da cena com o estado do mundo */
  render(st: BackdropState): void;
  /** canvas 2D limpo da camada dos personagens (vw × vh px lógicos do mundo visível) */
  beginActors(vw: number, vh: number): CanvasRenderingContext2D;
  /** brilho: true/false força; null = automático pelo fps */
  setBloom(on: boolean | null): void;
  dispose?(): void;
}

/** Geometria comum aos núcleos: o plano do jogo (z = 0) coincide com a tela vista pela câmera. */
export const FOV = 40;
export const DIST = (360 / 2) / Math.tan((FOV / 2) * Math.PI / 180);
/** Camada com paralaxe p (0..1, 1 = anda junto com o chão) fica em z = -DIST · (1/p − 1). */
export const depthOf = (p: number): number => -DIST * (1 / p - 1);
export const CAM_REST = 160;
export const MAX_LIGHTS = 3;
export const MAX_PARTICLES = 700;
export const MAX_FX = 24;
/** Profundidade do topo dos blocos (para dentro da tela) e fundo do chão. */
export const GROUND_D = 90;
export const PLAT_D = 56;
export const WORLD_BOTTOM = 580;
