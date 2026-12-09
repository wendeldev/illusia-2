// Modelos 3D (GLB / glTF 2.0) no núcleo Babylon.js.
//
// O carregador de glTF só é baixado na primeira vez que um modelo é pedido (o jogo não paga por ele se não usar).
// Cada arquivo é carregado uma vez (AssetContainer em cache) e cada uso cria uma cópia leve (instâncias que
// compartilham geometria e materiais) — dá para espalhar dezenas de árvores sem pesar no celular.
import type { AssetContainer, InstantiatedEntries } from '@babylonjs/core/assetContainer';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';

export interface ModelPlacement {
  /** posição na cena (x para a direita, y para cima, z para fora da tela) */
  x: number; y: number; z: number;
  /** escala uniforme (o modelo vem em metros; o jogo mede em px lógicos) */
  scale?: number;
  /** giro em torno do eixo vertical (radianos) */
  rotY?: number;
  /** projetar sombra (quando o nível de qualidade tem sombras) */
  castShadow?: boolean;
}

export interface PlacedModel { root: TransformNode; meshes: AbstractMesh[]; dispose(): void }

let loaderReady: Promise<void> | null = null;
/** Registra o carregador glTF/GLB (só uma vez, sob demanda). */
export function ensureGltfLoader(): Promise<void> {
  loaderReady ??= import('@babylonjs/loaders/glTF/2.0').then(() => undefined);
  return loaderReady;
}

export class ModelLibrary {
  private cache = new Map<string, Promise<AssetContainer>>();
  /** chamado para cada malha nova (o núcleo usa para sombras e luzes) */
  onMesh: (m: AbstractMesh, p: ModelPlacement) => void = () => {};
  constructor(private scene: Scene) {}

  /** Carrega um .glb/.gltf (url relativa ao jogo) e guarda em cache. */
  load(url: string): Promise<AssetContainer> {
    let p = this.cache.get(url);
    if (!p) {
      p = ensureGltfLoader().then(async () => {
        const { LoadAssetContainerAsync } = await import('@babylonjs/core/Loading/sceneLoader');
        const c = await LoadAssetContainerAsync(url, this.scene);
        // os materiais vêm em PBR; sem mapa de ambiente ficam escuros: luz difusa simples é suficiente aqui
        for (const m of c.materials) {
          const pbr = m as unknown as { environmentIntensity?: number; directIntensity?: number; metallic?: number | null; roughness?: number | null };
          if ('directIntensity' in pbr) {
            pbr.environmentIntensity = 0;
            pbr.directIntensity = 1.25;
          }
          m.freeze();
        }
        return c;
      });
      p.catch(() => this.cache.delete(url));
      this.cache.set(url, p);
    }
    return p;
  }

  /** Coloca uma cópia do modelo na cena. */
  async place(url: string, at: ModelPlacement): Promise<PlacedModel> {
    const c = await this.load(url);
    const e: InstantiatedEntries = c.instantiateModelsToScene((n) => n, false, { doNotInstantiate: false });
    const root = new TransformNode('model:' + url, this.scene);
    for (const r of e.rootNodes) r.parent = root;
    root.position = new Vector3(at.x, at.y, at.z);
    root.scaling.setAll(at.scale ?? 1);
    root.rotation.y = at.rotY ?? 0;
    const meshes = root.getChildMeshes(false);
    for (const m of meshes) { m.isPickable = false; this.onMesh(m, at); }
    root.computeWorldMatrix(true);
    for (const m of meshes) m.freezeWorldMatrix();
    return { root, meshes, dispose: () => e.dispose() };
  }

  /** Coloca várias cópias de uma vez. */
  placeMany(url: string, list: ModelPlacement[]): Promise<PlacedModel[]> {
    return Promise.all(list.map((p) => this.place(url, p)));
  }

  dispose(): void {
    for (const p of this.cache.values()) p.then((c) => c.dispose()).catch(() => {});
    this.cache.clear();
  }
}
