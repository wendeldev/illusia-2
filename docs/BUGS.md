# Caça aos bugs: Crônicas de Lumen

Base: `ccr-a2dd84f8-nm7dvl` em `c382b04`. Cada bug foi reproduzido no código original antes da correção.
Nada mudou em balanceamento, história, arte ou mecânicas. Saves existentes continuam abrindo.

P0: trava o jogo ou perde progresso. P1: atrapalha toda partida. P2: atrapalha às vezes. P3: detalhe.

## Corrigidos

| Prior. | O que o jogador percebia | Causa | Correção | Teste |
|---|---|---|---|---|
| P0 | A onda não terminava e a fase travava | O inimigo ficava preso atrás de um bloco de pedra, fora da tela: o pulo não vencia a altura do bloco | `src/game/world.ts`: a força do pulo sai da altura da parede; fora da tela, o inimigo também desce de plataformas | `test:bugs` (onda), `test:fuzz` |
| P0 | O jogo voltava ao nível 1 | Um único campo inválido no save, ou um save ilegível, descartava tudo | `src/game/progress.ts`: valida campo a campo; save ilegível é copiado para `lumen-save-v1-ilegivel` | `test:bugs` (save) |
| P0 | Itens pegos no fim da fase sumiam ao fechar o app | O jogo não salvava ao pegar item nem ao ir para segundo plano | `src/game/game.ts`: salva nos dois casos | `test:bugs`, `test:touch` |
| P1 | O personagem apanhava com a bolsa ou o menu aberto | O mundo continuava rodando atrás do menu | `src/game/world.ts`: com menu aberto, só as animações visuais seguem | `test:bugs` |
| P1 | Tirar e pôr uma peça enchia a vida | A vida ganhava a diferença ao equipar e não a perdia ao tirar | `src/game/world.ts`: mantém a proporção de vida e MP | `test:bugs` |
| P1 | O pulo ou a interação às vezes não respondia durante o golpe | O toque era descartado no congelamento do impacto | `src/game/world.ts`: guarda o comando e executa em seguida | `test:bugs` |
| P1 | O botão ☰ não aparecia, e no PC a 🎒 abria o menu | A tela usava "o último botão da lista", que passou a ser a bolsa | `src/game/ui.ts`: procura cada botão pela ação | `test:bugs` |
| P2 | A música seguia tocando com o app em segundo plano | Ninguém pausava o som | `src/engine/audio.ts`, `src/game/game.ts` | `test:touch` |
| P2 | O Prisma (5 gemas) não dava nada | Era guardado como item sem uso | `src/game/progress.ts`: vira 5 gemas, inclusive os já guardados | `test:bugs` |
| P2 | Usar um passe já ativo gastava outro à toa | Faltava verificar se já estava ativo | `src/game/game.ts` | `test:bugs` |
| P2 | ↑ e E juntos pulavam uma fase do evento | A troca de fase era pedida duas vezes | `src/game/game.ts`: ignora o segundo pedido | `test:bugs` |
| P2 | Inimigos entravam nos blocos de pedra | A separação entre inimigos não olhava as paredes | `src/game/world.ts`; o mesmo erro existia nos ajudantes invocados pelos chefes | `test:bugs`, `test:fuzz` |
| P2 | O traje do Guerreiro dava bônus à Maga e ao Assassino | Os atributos não conferiam a classe do item | `src/game/stats.ts` | `test:bugs` |
| P1 | Personagem, chão e cenário borrados no celular (o HUD ficava nítido) | A resolução interna era contada em pixels CSS: 280 linhas esticadas para 840 numa tela de densidade 3. O canvas também nascia escondido, com 300×150, e continuava assim se a tela não girasse e o fps fosse bom. Além disso, com o fps baixo ela caía ainda mais, mesmo quando isso não deixava o jogo mais rápido | `src/engine/render3d/quality.ts`: a resolução sai dos pixels reais da tela, com limite por nível de aparelho, e só fica baixa se o fps melhorar; `babylon/core.ts` e `backdrop3d.ts` usam a mesma conta | `test:bugs` (3 testes), `test:touch` (3 testes) |
| P3 | Subir de nível depois de morrer enchia a vida do derrotado | A vida era recalculada mesmo com o personagem morto | `src/game/world.ts` | `test:bugs` |
| P3 | Botão de toque ficava desenhado como apertado ao voltar para o jogo | O botão não era solto ao perder o foco (a direção já era) | `src/engine/input.ts`: `releaseAll()` | `test:bugs` |

## Antes e depois

| | Antes | Depois |
|---|---|---|
| `test:bugs` (24 testes da primeira rodada) | 17 falham | 24 passam |
| Ondas travadas no `test:fuzz` | 9 em 624 travessias | 0 em 1.872 travessias (3 sementes) |
| `test:touch` | falha em segundo plano | passa |
| `build`, `test:world`, `test:3d` (8 verificações) | passam | passam |
| Tamanho do JS | 1.678 KB | 1.681 KB |

O `test:fuzz` usa um jogador automático nas 100 fases, em 40 andares da Torre, nos eventos e na arena, em três
formatos de tela. "Onda travada" quer dizer 90 s sem nenhum dano.
O `npm run sim` usa sorteio sem semente e varia entre execuções do mesmo código, então não serve de comparação exata.

## Dúvidas para o Wendel (nada foi mudado)

1. O Brasão da Ascensão diz valer 3 orbes e o Orbe Prismático diz valer 5, mas cada um conta como 1 no aprimoramento.
   Além disso, nenhum inimigo solta esses itens.
2. Não há saída voluntária do evento nem da arena. É de propósito?
3. As missões de coleta (como o mapa rasgado da Ivy) só aparecem depois de terminar todas as anteriores do mesmo NPC.
4. A Ivy fala em 9 regiões, mas o jogo tem 10, e o Reino dos Mortos não tem missão.
5. Itens deixados no chão se perdem ao sair pelo portal.
6. Os baús das fases voltam a cada entrada, e chefes que invocam ajudantes permitem ganhar experiência sem limite.
7. ~~Trajes que só o Guerreiro usa caem para todas as classes.~~ Resolvido: Maga e Assassino recebem um equipamento da classe.
8. O contador "N / 100" da bolsa não limita nada.

## Suspeitas não confirmadas

- Tela cheia e som no primeiro toque: funcionaram no Chromium. Falta conferir em um Android real.
- O cache do service worker não apaga arquivos de versões antigas e pode ocupar espaço com o tempo.
- Em telas muito largas (barra do navegador aberta), as laterais ficam fora da área do HUD e aparecem com outro tom.

## Não testado

- Nenhum aparelho Android real: o toque foi simulado no Chromium.
- FPS, aquecimento e bateria em celular. A imagem nítida desenha mais pixels; se o aparelho não aguentar, a resolução desce.
- Safari e iPhone.

## Como repetir

```
npm run test:bugs
npm run test:fuzz
npm run build && npm run test:touch
```
