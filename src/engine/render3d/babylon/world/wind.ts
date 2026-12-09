// Vento: plugin de material que balança copas, folhas, capim, chamas e bandeiras direto na placa de vídeo.
//
// O peso de cada vértice vem do alfa da cor do vértice (geo.ts: 0 na base, até 1 nas pontas). A fase sai da
// posição de cada instância (árvores vizinhas não balançam juntas). Força e rajadas vêm do clima do
// Procedural World Manager; o tempo anda pelo delta de cada quadro.
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage';
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase';
import type { Material } from '@babylonjs/core/Materials/material';
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer';

export class WindPlugin extends MaterialPluginBase {
  time = 0;
  strength = 1;
  gust = 0;
  /** amplitude em px do mundo no topo (chamas tremem rápido e pouco: use speed alto) */
  amp = 7;
  speed = 1;

  constructor(material: Material) {
    super(material, 'LumenWind', 200, { LUMEN_WIND: false });
    this._enable(true);
  }

  override isCompatible(shaderLanguage: ShaderLanguage): boolean {
    return shaderLanguage === ShaderLanguage.GLSL;
  }

  override prepareDefines(defines: Record<string, unknown>): void {
    defines.LUMEN_WIND = true;
  }

  override getClassName(): string {
    return 'LumenWindPlugin';
  }

  override getUniforms(): { ubo: { name: string; size: number; type: string }[]; vertex: string } {
    return {
      ubo: [{ name: 'lumenWind', size: 4, type: 'vec4' }],
      vertex: `#ifdef LUMEN_WIND
uniform vec4 lumenWind;
#endif`,
    };
  }

  override bindForSubMesh(ubo: UniformBuffer): void {
    ubo.updateFloat4('lumenWind', this.time * this.speed, this.strength, this.gust, this.amp);
  }

  override getCustomCode(shaderType: string): { [pointName: string]: string } | null {
    if (shaderType !== 'vertex') return null;
    return {
      CUSTOM_VERTEX_UPDATE_WORLDPOS: `
#if defined(LUMEN_WIND) && defined(VERTEXCOLOR)
  {
    float lwK = color.a;
    // fase pela posição da peça (instâncias) ou pela do vértice, bem suave (malhas juntadas por setor)
    vec3 lwO = finalWorld[3].xyz + worldPos.xyz * 0.35;
    float lwS = length(finalWorld[1].xyz);
    float lwP = lumenWind.x * 1.6 + lwO.x * 0.011 + lwO.z * 0.017;
    float lwW = sin(lwP) * 0.55 + sin(lwP * 2.37 + 1.3) * 0.25 + sin(lwP * 5.1 + worldPos.y * 0.05) * 0.08 + lumenWind.z * 0.7;
    worldPos.x += lwW * lumenWind.y * lwK * lumenWind.w * lwS;
    worldPos.z += cos(lwP * 1.21 + 0.7) * lumenWind.y * lwK * lumenWind.w * 0.35 * lwS;
    worldPos.y -= abs(lwW) * lumenWind.y * lwK * lumenWind.w * 0.12 * lwS;
  }
#endif
`,
    };
  }
}
