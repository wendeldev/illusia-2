// Perfis procedurais das regiões: a "identidade" de cada ambiente.
//
// Cada perfil diz o que o gerenciador (manager.ts) pode sortear e com que cores: céu por hora do dia, neblina, sol,
// camadas do fundo (montanhas, dunas, falésias...), construções de fundo, vegetação e objetos intermediários,
// detalhes do chão, enfeites embaixo das plataformas, efeitos do ar (folhas, neve, brasas...), luzes do ambiente e
// clima. Sementes diferentes mudam a composição; o perfil garante que o Bosque continua Bosque e o Vulcão, Vulcão.
import type { Mood, SceneryTheme } from '../../types';

/** Peças do kit 3D (geradas por código no núcleo de renderização). */
export type KitType =
  // vegetação
  | 'tree_oak' | 'tree_birch' | 'tree_pine' | 'tree_pine_snow' | 'tree_dead' | 'tree_willow' | 'tree_palm' | 'tree_mushroom' | 'tree_blossom'
  | 'bush' | 'bush_flower' | 'fern' | 'reeds' | 'cactus' | 'grass' | 'flowers' | 'mushrooms' | 'glow_shroom'
  // pedras e minerais
  | 'rock' | 'boulder' | 'rock_spire' | 'stalagmite' | 'crystal' | 'ice_shard' | 'lava_rock' | 'snow_mound'
  // construções pequenas e decoração
  | 'column' | 'column_broken' | 'arch' | 'ruin_wall' | 'tombstone' | 'grave_cross' | 'fence' | 'lantern' | 'brazier' | 'bones' | 'statue' | 'banner'
  // embaixo das plataformas
  | 'root' | 'icicle' | 'stalactite' | 'chain' | 'vine' | 'crystal_under'
  // construções de fundo (marcos)
  | 'castle' | 'tower' | 'ruin_tower' | 'house' | 'windmill' | 'pyramid' | 'obelisk' | 'temple' | 'mausoleum' | 'float_isle' | 'crystal_spire' | 'giant_tree' | 'volcano_cone';

export type FarKind = 'mountains' | 'hills' | 'dunes' | 'spires' | 'cliffs' | 'cave_wall' | 'volcanic' | 'cloud_sea' | 'forest_band' | 'walls';

export type FxKind = 'leaves' | 'petals' | 'fireflies' | 'pollen' | 'snow' | 'embers' | 'ash' | 'smoke' | 'spores' | 'dust' | 'wisps' | 'sparkles' | 'mist' | 'bubbles' | 'drips';

export type SkyColors = [top: string, mid: string, horizon: string];

export interface FarLayerDef { kind: FarKind; z: number; height: number; color: string; top?: string; jag?: number }
export interface FloraDef { type: KitType; w: number; scale: [number, number]; tint?: string[] }
export interface LandmarkDef { type: KitType; w: number; scale: [number, number] }

export interface EnvProfile {
  id: SceneryTheme;
  name: string;
  sky: Partial<Record<Mood, SkyColors>> & { day: SkyColors };
  /** sol/lua: cor e intensidade por hora (o resto sai da hora do dia) */
  sun: string;
  /** céu fechado (caverna) */
  roof?: boolean;
  /** sem chão ao longe (ilhas no céu): o fundo é um mar de nuvens */
  void?: boolean;
  stars: boolean;
  aurora?: boolean;
  /** raios de luz entre as árvores/nuvens */
  rays?: boolean;
  clouds: { n: number; color: string; y: [number, number]; speed: number; dark?: boolean };
  fog: { color?: string; start: number; end: number; banks: number };
  far: FarLayerDef[];
  landmarks: { n: number; list: LandmarkDef[] };
  /** chão ao longe: cor perto e longe, ondulação */
  floor: { near: string; far: string; rough: number; spots?: string };
  /** rio ao fundo e cachoeiras nas falésias */
  river?: { color: string; glow?: boolean };
  waterfalls?: number;
  flora: { density: number; list: FloraDef[] };
  /** detalhes no topo do chão (atrás do plano do jogo) */
  ground: { density: number; list: FloraDef[] };
  /** embaixo das plataformas */
  under: KitType[];
  fx: [FxKind, number][];
  /** cores das luzes do ambiente (lanternas, cristais, lava...) por peça */
  lightColors: Partial<Record<KitType, string>>;
  wind: number;
  /** cor da "pele" do topo dos blocos (borda iluminada, neve, musgo) */
  edge?: string;
  /** superfície especial no topo (brilho de gelo, rachaduras de lava...) */
  surface?: 'ice' | 'lava' | 'sand' | 'moss' | 'snow' | 'bog' | 'cloud' | 'bones';
}

const T = (type: KitType, w: number, scale: [number, number] = [0.85, 1.2], tint?: string[]): FloraDef => ({ type, w, scale, tint });
const L = (type: KitType, w: number, scale: [number, number] = [0.9, 1.2]): LandmarkDef => ({ type, w, scale });

export const PROFILES: Record<SceneryTheme, EnvProfile> = {
  village: {
    id: 'village', name: 'Vila de Lumen',
    sky: { day: ['#3f86dc', '#8cc2f0', '#e6f4ff'] },
    sun: '#fff1d6', stars: false, rays: true,
    clouds: { n: 9, color: '#ffffff', y: [-200, -60], speed: 6 },
    fog: { start: 2.2, end: 18, banks: 0 },
    far: [
      { kind: 'mountains', z: -6200, height: 900, color: '#7d94c4', top: '#f2f6ff', jag: 1.1 },
      { kind: 'hills', z: -2600, height: 260, color: '#5f9e5a' },
      { kind: 'forest_band', z: -1500, height: 120, color: '#3f7a46' },
    ],
    landmarks: { n: 7, list: [L('house', 5), L('windmill', 2), L('tower', 1), L('giant_tree', 1)] },
    floor: { near: '#5aa64a', far: '#8ab866', rough: 0.6, spots: '#e8d060' },
    river: { color: '#4aa0e8' }, waterfalls: 0,
    flora: { density: 1, list: [T('tree_oak', 4), T('tree_blossom', 2), T('bush_flower', 3), T('bush', 2), T('fence', 2, [1, 1]), T('lantern', 1, [1, 1]), T('rock', 1)] },
    ground: { density: 1, list: [T('grass', 6), T('flowers', 4), T('rock', 1, [0.4, 0.6])] },
    under: ['root', 'vine'],
    fx: [['petals', 0.5], ['pollen', 0.6]],
    lightColors: { lantern: '#ffcf7a' }, wind: 0.8, edge: '#9be070', surface: 'moss',
  },
  forest: {
    id: 'forest', name: 'Bosque Sussurrante',
    sky: { day: ['#2f78d0', '#7cbcec', '#dff2ea'], dusk: ['#36366e', '#c46a6e', '#ffc68a'], night: ['#060b1c', '#122244', '#28406a'] },
    sun: '#fff0c8', stars: true, rays: true,
    clouds: { n: 8, color: '#ffffff', y: [-230, -80], speed: 5 },
    fog: { start: 1.6, end: 13, banks: 3 },
    far: [
      { kind: 'mountains', z: -6800, height: 1050, color: '#6c86b8', top: '#e6eefc', jag: 1.2 },
      { kind: 'hills', z: -3200, height: 380, color: '#3f7050' },
      { kind: 'forest_band', z: -2000, height: 200, color: '#2c5e3c' },
      { kind: 'forest_band', z: -1250, height: 170, color: '#2f6a3a' },
    ],
    landmarks: { n: 4, list: [L('giant_tree', 3), L('ruin_tower', 1), L('arch', 1, [1.6, 2.2])] },
    floor: { near: '#3f8a3a', far: '#4e7a4a', rough: 1, spots: '#7ab84a' },
    river: { color: '#3a8ee0' }, waterfalls: 2,
    flora: { density: 1.35, list: [T('tree_oak', 6), T('tree_birch', 2), T('tree_pine', 3), T('bush', 4), T('fern', 4), T('boulder', 1), T('rock', 2), T('mushrooms', 1, [0.8, 1.1])] },
    ground: { density: 1.3, list: [T('grass', 7), T('flowers', 4), T('fern', 2, [0.5, 0.7]), T('mushrooms', 1, [0.5, 0.7]), T('rock', 1, [0.35, 0.55])] },
    under: ['root', 'vine', 'root'],
    fx: [['leaves', 1], ['pollen', 0.6], ['fireflies', 0.5]],
    lightColors: { glow_shroom: '#8affd0' }, wind: 1, edge: '#8fe060', surface: 'moss',
  },
  swamp: {
    id: 'swamp', name: 'Pântano Nebuloso',
    sky: { day: ['#4a6a6a', '#8aa89a', '#c8d8c0'], dusk: ['#2e3048', '#7a6070', '#c8a890'], night: ['#070d10', '#142224', '#24383a'] },
    sun: '#e8f0c0', stars: true,
    clouds: { n: 10, color: '#c8d4c8', y: [-200, -90], speed: 3, dark: true },
    fog: { color: '#8aa090', start: 1.1, end: 8, banks: 6 },
    far: [
      { kind: 'hills', z: -4200, height: 420, color: '#3e5446' },
      { kind: 'forest_band', z: -2200, height: 230, color: '#2c4034' },
      { kind: 'forest_band', z: -1300, height: 180, color: '#34483a' },
    ],
    landmarks: { n: 4, list: [L('ruin_tower', 2), L('giant_tree', 2), L('house', 1, [0.8, 1])] },
    floor: { near: '#4a5a32', far: '#56664a', rough: 0.45, spots: '#6a7a3a' },
    river: { color: '#6a7a30', glow: true }, waterfalls: 0,
    flora: { density: 1.2, list: [T('tree_willow', 5), T('tree_dead', 3), T('reeds', 5), T('glow_shroom', 3), T('mushrooms', 2), T('rock', 1), T('fern', 2)] },
    ground: { density: 1.2, list: [T('reeds', 4, [0.5, 0.8]), T('grass', 4), T('mushrooms', 3, [0.5, 0.7]), T('glow_shroom', 2, [0.4, 0.6])] },
    under: ['root', 'vine', 'vine'],
    fx: [['spores', 1], ['fireflies', 0.8], ['mist', 1], ['bubbles', 0.5]],
    lightColors: { glow_shroom: '#b88aff', lantern: '#d0ff8a' }, wind: 0.5, edge: '#7a8a40', surface: 'bog',
  },
  ruins: {
    id: 'ruins', name: 'Ruínas de Ferro',
    sky: { day: ['#4a7cc0', '#a0b8d0', '#f0dcc0'], dusk: ['#3a3058', '#b0605a', '#ffb878'], night: ['#0a0a18', '#1c1c36', '#3a3050'] },
    sun: '#ffe4b8', stars: true, rays: true,
    clouds: { n: 7, color: '#fff4e8', y: [-220, -80], speed: 7 },
    fog: { color: '#d8c8b0', start: 1.8, end: 14, banks: 2 },
    far: [
      { kind: 'mountains', z: -6400, height: 820, color: '#8a7a80', top: '#d8c8c0', jag: 0.9 },
      { kind: 'spires', z: -3400, height: 520, color: '#8a6a58' },
      { kind: 'walls', z: -1800, height: 200, color: '#7a6a62' },
    ],
    landmarks: { n: 6, list: [L('ruin_tower', 3), L('temple', 2), L('arch', 2, [1.5, 2.2]), L('obelisk', 1), L('castle', 1, [0.7, 0.9])] },
    floor: { near: '#7a8a4a', far: '#9a8a6a', rough: 0.7, spots: '#a09070' },
    river: { color: '#4a8ad0' }, waterfalls: 1,
    flora: { density: 1, list: [T('column_broken', 4), T('column', 2), T('ruin_wall', 3), T('arch', 1), T('statue', 1), T('tree_oak', 2), T('bush', 3), T('rock', 3), T('boulder', 1)] },
    ground: { density: 1, list: [T('grass', 5), T('rock', 3, [0.35, 0.6]), T('flowers', 1), T('column_broken', 1, [0.3, 0.45])] },
    under: ['root', 'chain', 'vine'],
    fx: [['dust', 0.8], ['leaves', 0.3]],
    lightColors: { brazier: '#ffa040', lantern: '#ffcf7a' }, wind: 0.7, edge: '#a0a060',
  },
  desert: {
    id: 'desert', name: 'Dunas Rubras',
    sky: { day: ['#3a7ad0', '#90bce0', '#f8dca8'], dusk: ['#3a2a50', '#d0603a', '#ffb060'], night: ['#0a0818', '#20183a', '#4a2a40'] },
    sun: '#fff0c0', stars: true,
    clouds: { n: 4, color: '#fff0e0', y: [-240, -140], speed: 9 },
    fog: { color: '#f0c890', start: 2, end: 16, banks: 1 },
    far: [
      { kind: 'spires', z: -6000, height: 760, color: '#b0604a', top: '#e09070' },
      { kind: 'dunes', z: -3000, height: 300, color: '#d8905a' },
      { kind: 'dunes', z: -1600, height: 170, color: '#e0a060' },
    ],
    landmarks: { n: 5, list: [L('pyramid', 3), L('obelisk', 2), L('temple', 1, [0.8, 1]), L('ruin_tower', 1)] },
    floor: { near: '#e0a868', far: '#d89a60', rough: 0.9, spots: '#c08048' },
    waterfalls: 0,
    flora: { density: 0.7, list: [T('cactus', 4), T('tree_palm', 3), T('rock', 3), T('boulder', 2), T('bones', 1), T('column_broken', 1)] },
    ground: { density: 0.8, list: [T('rock', 3, [0.3, 0.55]), T('bones', 1, [0.5, 0.7]), T('grass', 2, [0.6, 0.8], ['#b8a050'])] },
    under: ['root', 'chain'],
    fx: [['dust', 1.4]],
    lightColors: { brazier: '#ffb040' }, wind: 1.3, edge: '#f0c080', surface: 'sand',
  },
  cave: {
    id: 'cave', name: 'Caverna Cinzenta',
    sky: { day: ['#06060c', '#0c0c18', '#16142a'] },
    sun: '#a0b0ff', stars: false, roof: true,
    clouds: { n: 0, color: '#000000', y: [0, 0], speed: 0 },
    fog: { color: '#0b0a16', start: 1.2, end: 7, banks: 2 },
    far: [
      { kind: 'cave_wall', z: -1900, height: 900, color: '#2a2838' },
      { kind: 'spires', z: -1100, height: 420, color: '#34304a' },
    ],
    landmarks: { n: 5, list: [L('crystal_spire', 4), L('ruin_tower', 1, [0.7, 0.9])] },
    floor: { near: '#3a3648', far: '#2a2838', rough: 0.8, spots: '#4a4660' },
    river: { color: '#2a6ad0', glow: true }, waterfalls: 2,
    flora: { density: 1.1, list: [T('stalagmite', 5), T('crystal', 4), T('rock', 3), T('boulder', 1), T('glow_shroom', 2), T('mushrooms', 1)] },
    ground: { density: 1.1, list: [T('rock', 3, [0.3, 0.55]), T('crystal', 2, [0.35, 0.55]), T('glow_shroom', 1, [0.4, 0.6]), T('stalagmite', 1, [0.3, 0.45])] },
    under: ['stalactite', 'crystal_under', 'stalactite'],
    fx: [['sparkles', 1], ['drips', 0.7], ['dust', 0.3]],
    lightColors: { crystal: '#7ae8ff', glow_shroom: '#ff8ac8', crystal_spire: '#8ad8ff' }, wind: 0, edge: '#5a5670',
  },
  snow: {
    id: 'snow', name: 'Picos Gelados',
    sky: { day: ['#4a86d0', '#a0cef0', '#eef8ff'], dusk: ['#2a3470', '#9070a8', '#f0c0c8'], night: ['#040a1a', '#0e1e40', '#203a68'] },
    sun: '#f4f8ff', stars: true, aurora: true,
    clouds: { n: 8, color: '#f4f8ff', y: [-220, -70], speed: 8 },
    fog: { color: '#dceaf8', start: 1.6, end: 12, banks: 2 },
    far: [
      { kind: 'mountains', z: -6600, height: 1350, color: '#8aa0c8', top: '#ffffff', jag: 1.5 },
      { kind: 'mountains', z: -3600, height: 720, color: '#7088b0', top: '#f4f8ff', jag: 1.3 },
      { kind: 'forest_band', z: -1700, height: 170, color: '#3a5a6a', top: '#e8f4ff' },
    ],
    landmarks: { n: 4, list: [L('tower', 2), L('crystal_spire', 2, [0.8, 1.1]), L('castle', 1, [0.6, 0.8])] },
    floor: { near: '#e8f2fc', far: '#d0e0f0', rough: 0.9, spots: '#c0d4ec' },
    river: { color: '#9ad4ff', glow: false }, waterfalls: 1,
    flora: { density: 1.1, list: [T('tree_pine_snow', 7), T('snow_mound', 3), T('ice_shard', 2), T('rock', 2), T('boulder', 1)] },
    ground: { density: 0.9, list: [T('snow_mound', 3, [0.3, 0.5]), T('ice_shard', 1, [0.3, 0.5]), T('rock', 2, [0.3, 0.5]), T('grass', 1, [0.5, 0.7], ['#a0b0a0'])] },
    under: ['icicle', 'icicle', 'root'],
    fx: [['snow', 1.6], ['sparkles', 0.3]],
    lightColors: { ice_shard: '#bfe8ff', lantern: '#ffd08a' }, wind: 1.2, edge: '#ffffff', surface: 'snow',
  },
  volcano: {
    id: 'volcano', name: 'Vulcão Ardente',
    sky: { day: ['#3a1a1a', '#8a3a2a', '#e08050'], dusk: ['#2a0e14', '#7a2a24', '#d06030'], night: ['#0e0408', '#2a0a10', '#5a1a18'] },
    sun: '#ffb080', stars: false,
    clouds: { n: 9, color: '#5a3a3a', y: [-230, -100], speed: 4, dark: true },
    fog: { color: '#6a2a20', start: 1.4, end: 10, banks: 2 },
    far: [
      { kind: 'volcanic', z: -6400, height: 1250, color: '#3a2224', top: '#ff6a2a' },
      { kind: 'spires', z: -3200, height: 560, color: '#2e1c1e' },
      { kind: 'hills', z: -1700, height: 220, color: '#3a2420' },
    ],
    landmarks: { n: 4, list: [L('volcano_cone', 1, [1, 1.2]), L('obelisk', 2), L('ruin_tower', 2), L('crystal_spire', 1, [0.7, 0.9])] },
    floor: { near: '#3a2a26', far: '#2e2222', rough: 1, spots: '#ff6a20' },
    river: { color: '#ff6a10', glow: true }, waterfalls: 1,
    flora: { density: 0.9, list: [T('lava_rock', 4), T('rock_spire', 3), T('tree_dead', 2, [0.8, 1.1], ['#2a1a18']), T('boulder', 2), T('brazier', 1, [1, 1]), T('bones', 1)] },
    ground: { density: 0.9, list: [T('lava_rock', 3, [0.3, 0.5]), T('rock', 3, [0.3, 0.5]), T('bones', 1, [0.5, 0.7])] },
    under: ['stalactite', 'chain', 'root'],
    fx: [['embers', 1.6], ['ash', 0.9], ['smoke', 0.6]],
    lightColors: { lava_rock: '#ff7a2a', brazier: '#ff9a3a', volcano_cone: '#ff5a1a' }, wind: 0.6, edge: '#ff8a3a', surface: 'lava',
  },
  castle: {
    id: 'castle', name: 'Cidadela Sombria',
    sky: { day: ['#1a1430', '#3a2a58', '#6a4a7a'], dusk: ['#140c24', '#4a2240', '#8a3a4a'], night: ['#06040e', '#140c24', '#2a1838'] },
    sun: '#c0a0ff', stars: true,
    clouds: { n: 8, color: '#4a3a5a', y: [-220, -90], speed: 6, dark: true },
    fog: { color: '#2a1e3a', start: 1.4, end: 10, banks: 3 },
    far: [
      { kind: 'spires', z: -6200, height: 1100, color: '#2a2238', top: '#4a3a5a' },
      { kind: 'walls', z: -2800, height: 420, color: '#2e2840' },
      { kind: 'walls', z: -1500, height: 260, color: '#363048' },
    ],
    landmarks: { n: 5, list: [L('castle', 3, [1, 1.3]), L('tower', 3), L('mausoleum', 1)] },
    floor: { near: '#3a3448', far: '#2e2a3a', rough: 0.5, spots: '#4a4460' },
    waterfalls: 0,
    flora: { density: 1, list: [T('column', 3), T('statue', 2), T('banner', 2, [1, 1]), T('brazier', 2, [1, 1]), T('fence', 2, [1, 1]), T('tree_dead', 2, [0.8, 1.1], ['#1e1a28']), T('rock', 1)] },
    ground: { density: 0.8, list: [T('rock', 3, [0.3, 0.5]), T('bones', 1, [0.5, 0.7]), T('column_broken', 1, [0.3, 0.45])] },
    under: ['chain', 'chain', 'stalactite'],
    fx: [['embers', 0.5], ['mist', 0.6], ['wisps', 0.3]],
    lightColors: { brazier: '#c07aff', lantern: '#c49bff', banner: '#a070ff' }, wind: 0.6, edge: '#6a5a8a',
  },
  sky: {
    id: 'sky', name: 'Ilhas Celestes',
    sky: { day: ['#2a6ad8', '#78b4f4', '#e8f4ff'], dusk: ['#3a3a80', '#d07aa0', '#ffd0a0'], night: ['#060a24', '#142a5a', '#3a4a8a'] },
    sun: '#fffaf0', stars: true, rays: true, void: true,
    clouds: { n: 14, color: '#ffffff', y: [-240, 120], speed: 10 },
    fog: { color: '#e8f0ff', start: 2, end: 16, banks: 0 },
    far: [
      { kind: 'cloud_sea', z: -800, height: 0, color: '#f4f8ff' },
      { kind: 'mountains', z: -7000, height: 700, color: '#a8c0f0', top: '#ffffff', jag: 0.8 },
    ],
    landmarks: { n: 9, list: [L('float_isle', 6), L('temple', 2, [0.7, 0.9]), L('tower', 1, [0.8, 1])] },
    floor: { near: '#7ac860', far: '#a0d880', rough: 0.3 },
    waterfalls: 2,
    flora: { density: 0.6, list: [T('tree_blossom', 3), T('tree_oak', 2), T('bush_flower', 3), T('column', 2), T('crystal', 1, [0.6, 0.9])] },
    ground: { density: 1, list: [T('grass', 5), T('flowers', 4), T('crystal', 1, [0.3, 0.45])] },
    under: ['root', 'vine', 'crystal_under'],
    fx: [['petals', 0.6], ['sparkles', 0.8], ['pollen', 0.4]],
    lightColors: { crystal: '#ffe08a', crystal_under: '#bfe0ff' }, wind: 1.4, edge: '#a8f080', surface: 'cloud',
  },
  undead: {
    id: 'undead', name: 'Reino dos Mortos',
    sky: { day: ['#1a2a2a', '#3a5048', '#6a8070'], dusk: ['#141c24', '#34403e', '#6a7a60'], night: ['#040808', '#0c1a18', '#1e3430'] },
    sun: '#b0ffd0', stars: true,
    clouds: { n: 10, color: '#4a5a54', y: [-220, -80], speed: 4, dark: true },
    fog: { color: '#3a5048', start: 1.1, end: 8, banks: 6 },
    far: [
      { kind: 'spires', z: -6200, height: 980, color: '#1e2a2a', top: '#3a4a48' },
      { kind: 'hills', z: -3000, height: 340, color: '#24302e' },
      { kind: 'forest_band', z: -1600, height: 190, color: '#1e2826' },
    ],
    landmarks: { n: 5, list: [L('mausoleum', 3), L('castle', 1, [0.8, 1]), L('ruin_tower', 2), L('obelisk', 1)] },
    floor: { near: '#3a4a3e', far: '#2a3830', rough: 0.6, spots: '#5a6a50' },
    river: { color: '#3aff9a', glow: true }, waterfalls: 0,
    flora: { density: 1.2, list: [T('tombstone', 6), T('grave_cross', 3), T('tree_dead', 4, [0.9, 1.3], ['#2a2a26']), T('fence', 2, [1, 1]), T('lantern', 1, [1, 1]), T('bones', 2), T('statue', 1)] },
    ground: { density: 1.1, list: [T('bones', 3, [0.5, 0.7]), T('tombstone', 2, [0.35, 0.5]), T('grass', 3, [0.6, 0.9], ['#5a6a50']), T('glow_shroom', 1, [0.35, 0.5])] },
    under: ['root', 'chain', 'vine'],
    fx: [['wisps', 1.2], ['mist', 1.2], ['fireflies', 0.4]],
    lightColors: { lantern: '#7affb0', glow_shroom: '#7affb0', mausoleum: '#7affb0' }, wind: 0.5, edge: '#5a7a60', surface: 'bones',
  },
};

/** Peças que acendem (ganham luz e brilho). */
export const GLOWING: ReadonlySet<KitType> = new Set<KitType>(['lantern', 'brazier', 'crystal', 'glow_shroom', 'lava_rock', 'crystal_under', 'ice_shard', 'crystal_spire', 'volcano_cone', 'mausoleum', 'banner']);

/** Tamanho aproximado de cada peça em escala 1 (largura, altura, profundidade) em px do mundo — usado na validação. */
export const KIT_SIZE: Record<KitType, [number, number, number]> = {
  tree_oak: [110, 190, 110], tree_birch: [70, 200, 70], tree_pine: [80, 210, 80], tree_pine_snow: [84, 220, 84], tree_dead: [90, 170, 90],
  tree_willow: [130, 180, 130], tree_palm: [110, 200, 110], tree_mushroom: [100, 140, 100], tree_blossom: [110, 170, 110],
  bush: [60, 40, 60], bush_flower: [60, 42, 60], fern: [44, 34, 44], reeds: [30, 50, 30], cactus: [44, 80, 44], grass: [22, 14, 22],
  flowers: [22, 16, 22], mushrooms: [26, 22, 26], glow_shroom: [30, 34, 30],
  rock: [44, 30, 40], boulder: [90, 70, 80], rock_spire: [50, 140, 50], stalagmite: [40, 110, 40], crystal: [40, 60, 40], ice_shard: [36, 70, 36],
  lava_rock: [48, 30, 44], snow_mound: [70, 26, 60],
  column: [30, 150, 30], column_broken: [32, 80, 32], arch: [140, 170, 34], ruin_wall: [160, 90, 26], tombstone: [24, 32, 10], grave_cross: [26, 44, 8],
  fence: [90, 30, 6], lantern: [16, 60, 16], brazier: [26, 46, 26], bones: [30, 10, 24], statue: [40, 100, 36], banner: [30, 120, 10],
  root: [24, 34, 24], icicle: [10, 34, 10], stalactite: [16, 40, 16], chain: [6, 46, 6], vine: [10, 50, 10], crystal_under: [16, 26, 16],
  castle: [700, 620, 300], tower: [140, 520, 140], ruin_tower: [150, 380, 150], house: [180, 170, 150], windmill: [160, 300, 140],
  pyramid: [700, 440, 700], obelisk: [70, 360, 70], temple: [420, 300, 240], mausoleum: [260, 260, 200], float_isle: [460, 360, 360],
  crystal_spire: [160, 520, 160], giant_tree: [420, 760, 420], volcano_cone: [2600, 1500, 1800],
};

export function profileOf(theme: SceneryTheme): EnvProfile {
  return PROFILES[theme] ?? PROFILES.forest;
}

/** Céu de um perfil numa hora do dia (o que faltar sai do dia, escurecido/esquentado). */
export function skyFor(p: EnvProfile, mood: Mood): SkyColors {
  const own = p.sky[mood];
  if (own) return own;
  if (mood === 'day') return p.sky.day;
  return mood === 'dusk' ? ['#2a2a5a', '#b0607a', '#ffb080'] : ['#05081a', '#0e1a38', '#1e2c58'];
}
