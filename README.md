# Crônicas de Lumen (nome provisório)

RPG de ação 2D para navegador, feito para **celular e PC**: abre no navegador, sem instalar nada.
Inspirado no gênero dos RPGs de ação mobile antigos, com conteúdo **original**.

## Rodar

```bash
npm install
npm run dev      # abre em http://localhost:5173 (com --host, dá para abrir no celular pela mesma rede Wi-Fi)
npm run build    # gera a versão final em dist/ (pode hospedar em qualquer site estático, ex.: GitHub Pages)
```

Para depurar, abra com `?debug` e use `window.__game` no console.

## Modo 3D — núcleo Babylon.js (padrão)

O jogo abre em 3D por padrão. Para o modo 2D (mais leve), abra com `?2d` no endereço
(ex.: `https://wendeldev.github.io/illusia-2/?2d`); sem WebGL o jogo também fica em 2D.

O 3D da engine passa por um contrato único (`src/engine/render3d/state.ts`, interface `Renderer3D`): a cada quadro o
mundo entrega o estado da cena (câmera, cenário, terreno, luzes dos poderes, partículas) e desenha personagens num
canvas 2D pedido com `beginActors()`. Dois núcleos implementam esse contrato:

- **Babylon.js** (`src/engine/render3d/babylon/`) — o núcleo padrão:
  - `core.ts`: `Engine`, `Scene`, câmera em perspectiva (o plano do jogo coincide com a tela), luz ambiente, sol
    pela hora do dia, 3 luzes dos poderes, neblina de profundidade, brilho (bloom) e acabamento de cinema;
  - `terrain25d.ts`: terreno 2.5D em blocos (frente, topo e laterais) a partir dos segmentos das fases, lagos,
    gerador de terreno procedural (`generateTerrain25D`) e cordilheiras procedurais (`createMountainRange`);
  - `models.ts`: modelos **GLB/glTF 2.0** com cache e instâncias (`ModelLibrary`); o carregador glTF só é baixado
    quando um modelo é pedido;
  - `assets.ts`: texturas das pranchas, blocos em potência de 2 e geometria juntada em lotes;
  - `lab.ts`: ambiente de teste 3D.
- **Three.js** (`src/engine/backdrop3d.ts`) — reserva: abra com `?engine=three`. Também entra sozinho se o Babylon
  não conseguir iniciar. `?engine=auto` volta ao padrão (a escolha pelo endereço fica salva no aparelho).

O que aparece na cena (nos dois núcleos):
- **Fundo**: céu, panorama, nuvens, fileira de árvores/ruínas e névoa a distâncias reais da câmera (a paralaxe vem
  da perspectiva). Poderes, projéteis e tiros dos chefes acendem um brilho colorido no cenário ao fundo.
- **Terreno**: cada degrau do chão e cada plataforma é um bloco com espessura; lagos (água, pântano, areia movediça,
  gelo e lava) são superfícies deitadas com ondas.
- **Personagens, monstros, NPCs, objetos, escadas e portais**: desenhados pelo mesmo código 2D numa camada própria
  (`World.layer3d`), que entra na cena por cima do terreno e é iluminada pelas luzes dos poderes.
- **Efeitos**: partículas que voam também em profundidade, ondas de choque no chão e halos de luz nos poderes.
- Os desenhos dos poderes, números, textos e menus continuam no canvas 2D, por cima, com o fundo transparente.

**Celular e tablet** (`src/engine/render3d/quality.ts`): o núcleo escolhe um nível de qualidade pelo aparelho
(memória, núcleos, toque, tela) — leve, médio ou alto — e ajusta a resolução interna sozinho pelo fps (desce abaixo
de 45 fps, sobe com folga). Funciona em WebGL 2 e, em Android antigo, em WebGL 1 (`?webgl1` força, para teste).
Texturas que repetem são em potência de 2, malhas do cenário são juntadas e congeladas, e o contexto WebGL perdido
(troca de app no Android) é recuperado. `?quality=low|medium|high` força um nível.

No menu do personagem o botão **✨** escolhe o brilho: **Auto** (desliga se o aparelho ficar abaixo de 40 fps),
**Alto** (sempre ligado) ou **Leve** (sempre desligado). A escolha fica salva no aparelho.

### Mundo procedural 3D (fundo, meio e chão)

No Babylon.js o cenário de cada fase é montado por um **gerenciador de mundo procedural**
(`src/game/procgen/manager.ts`, sem dependência de motor gráfico) e desenhado por `src/engine/render3d/babylon/world/`:

- **Fundo:** céu por hora do dia, sol/lua com halo, estrelas, aurora (gelo), raios de sol, nuvens 3D que andam,
  cordilheiras e morros em camadas (parallax real pela profundidade), florestas, castelos, torres, moinhos, rio,
  cachoeiras animadas, mar de nuvens (ilhas), teto e paredes da caverna, bancos de névoa.
- **Meio:** árvores, moitas, flores, capim, pedras, ruínas, colunas, lápides, cristais, cogumelos, cactos etc.,
  em faixas de profundidade; nada flutua, nada entra no rio, em marcos ou em construções, nem atravessa plataformas.
  Peças balançam ao vento (shader), cristais/lava/tochas brilham e acendem luzes reais.
- **Chão:** o terreno 2.5D do jogo (colisões do jogo, sem mudança) com chão ao longe que se liga a ele, saias
  das plataformas, sombras de contato e superfícies especiais (lava, gelo, neve, areia, brejo, nuvem).
- **Partículas por região:** folhas, pétalas, vaga-lumes, pólen, neve, brasas, cinzas, fumaça, esporos, poeira,
  almas, faíscas, bolhas, gotas, neblina.
- **Setores de 512 px:** carregados do centro da tela para fora, descarregados ao sair da vista; as peças de cada
  setor viram poucas malhas (perto com luz por pixel, meio/longe com luz assada) e o longe usa versões mais simples.
- **Semente:** a mesma semente gera o mesmo mapa. `?seed=123` troca a composição de todas as fases mantendo a
  identidade de cada região (`?seed=random` sorteia; `?seed=0` volta ao padrão). Fica salva no aparelho.
- `?bg=classic` volta ao cenário em camadas antigo. A reserva Three.js continua com o cenário clássico.
- Perfis das regiões (cores, flora, marcos, névoa, partículas, vento): `src/game/procgen/profiles.ts`.
- `npm run test:world` valida as 101 fases (vila + 100): chão contínuo, nada flutuando/enterrado/sobreposto,
  nada dentro de plataformas, rio ou marcos, saltos de profundidade, repetição, determinismo da semente e tempo
  de geração por setor.

### Ambiente de teste 3D

Abra com `?lab3d` (ex.: `https://wendeldev.github.io/illusia-2/?lab3d`): céu, chão, terreno 2.5D procedural,
lagos, três cordilheiras procedurais, árvores, moitas e pedras em GLB (`public/models/`, gerados por
`npm run models`), sol com sombras (nos aparelhos que aguentam) e botões de dia, entardecer e noite. Arrastar anda
e gira a câmera; pinça ou roda do mouse aproxima. O painel mostra fps, versão do WebGL, nível de qualidade e
resolução.

### Testes do 3D

`npm run build && npm run test:3d` abre o jogo num Chromium sem tela e confere, sem erros no console: Babylon.js no
PC (mundo procedural nas 10 regiões, semente nova e cenário clássico), reserva Three.js, Android (Pixel 7), tablet
(Galaxy Tab S4), WebGL 1 e o ambiente de teste com os modelos GLB.
Precisa do pacote `playwright` com o Chromium instalado.

## Controles

| | PC | Celular |
|---|---|---|
| Andar | A/D ou ←/→ | direcional virtual (metade esquerda da tela) |
| Pular | Espaço, W ou ↑ | botão ▲ |
| Descer de uma plataforma | S + Espaço | direcional para baixo + ▲ |
| Subir/descer escada | W/S ou ↑/↓ perto da escada | direcional para cima/baixo |
| Atacar (combo de 3 golpes) | J | ⚔ |
| Poderes 1 a 4 | K, L, I, O | botões coloridos |
| Falar / entrar no portal | E (ou ↑ perto) | ✋ |
| Menu (atributos e equipamentos) | M | ☰ |

O jogo é de **plataforma lateral**: chão com degraus de alturas diferentes e plataformas flutuantes
(sobe-se por baixo e pousa-se em cima). O terreno de cada fase é gerado em `src/game/terrain.ts`
e desenhado em `src/game/art/ground.ts` (um estilo por região).

No celular dá para "Adicionar à tela inicial": o jogo abre em tela cheia e funciona offline (PWA).
O progresso é salvo automaticamente no navegador.

## Sprites (pixel art)

As pranchas originais ficam em `assets-src/`. O script `tools/build_sprites.py` recorta cada desenho, remove o
fundo, gera variações de cor e monta as folhas `public/sprites/*.webp` + `src/data/atlas.json`. No fim, cada sprite
ganha a própria paleta de 256 cores e as folhas são salvas em WebP sem perdas (cerca de 8 MB no total, contra
19 MB em PNG). Para trocar ou acrescentar sprites: edite as listas `SINGLE` e `VARIANTS` no script e rode
`python3 -I tools/build_sprites.py` (e depois `python3 -I tools/build_layered.py`). Qual sprite cada inimigo usa
fica em `SPRITES` (`src/data/enemies.ts`).

## Classes

3 classes jogáveis, escolhidas no primeiro jogo e trocáveis na vila (☰ → ⚔ Classe): Guerreiro (equilibrado),
Maga (magias de longe, muito MP) e Assassino (rápido, crítico alto). Cada uma tem atributos, ataque básico e
8 poderes em `src/data/classes.ts`. Saves de classes que saíram (Arqueiro, Lutador, Lanceiro) viram Guerreiro.

## Poderes

Guerreiro, Maga e Assassino têm 8 poderes cada, com ícone (prancha `assets-src/sheet-powers.png`, recortada por
`tools/powers_cells.py`) e efeito próprio. 4 vão nos botões; troque em ☰ → ✦ Trocar poderes (alguns
desbloqueiam com o nível). Teclado: K, L, I, O. Dados em `src/data/classes.ts`.

### Efeitos dos poderes

Pranchas `assets-src/fx-<classe>.png` (Guerreiro, Maga e Assassino; 8 poderes × 6 quadros, recortadas por
`tools/fx_cells.py`): cada poder mostra a sua animação (`fx2_<poder>`): cortes, investida, projéteis,
explosões, chuvas, círculos, escudo, cura e clone.

## Chefes

O chefe final de cada região usa a prancha `assets-src/sheet-bosses.png` (recortada por `tools/boss_cells.py`):
parado, andar/avançar, ataques 1 e 2 (alternados), ataque 3 (especial), dano e morte, e os efeitos nos
disparos, pancadas e invocações. Bosque: Golem Ancião · Pântano: Rei Esqueleto · Ruínas: Cavaleiro Sombrio ·
Dunas: Demonessa Carmesim · Caverna: Golem de Cristal · Neve: Hidra das Profundezas · Vulcão: Dragão Rubro ·
Cidadela: Dragão Negro · Ilhas Celestes: Deus das Trevas. Mapa em `BOSS_ANIMS` (`src/data/enemies.ts`).

Chefes da fase 5 (prancha `assets-src/sheet-minibosses.png`, `tools/miniboss_cells.py`): Lobo Alfa, Planta Carnívora,
Golem de Pedra, Serpente Gigante, Aranha Gigante, Troll Bruto, Orc Comandante, Cavaleiro Caído e Mago Sombrio;
Minotauro Guerreiro na fase 3-8. Mapa em `MINI_BOSSES` (`src/data/enemies.ts`).

## Itens, baús e recompensas

Prancha `assets-src/sheet-items.png` (recortada por `tools/item_cells.py`). Regras em `src/game/loot.ts`, catálogo em `src/data/items.ts`.
- **Drops**: itens saltam dos inimigos e o personagem pega passando perto. Inimigos comuns: poções, baús e chaves
  do nível deles, materiais, orbes, coletáveis, comida e (raramente) equipamentos. **Gemas só de chefes**; Mana Rara e
  Elixir também. Equipamento melhor que o atual é equipado sozinho.
- **Baús** (madeira → angelical) abrem com a chave do mesmo nível ou maior (Bolsa → Itens).
- **Sequência de abates**: a cada 3 abates seguidos, um bônus temporário de 15 s.
- **Eventos de tesouro**: 18% das fases (ou com o Passe de Evento): drops +50% e itens raros de evento.
- **Orbes, cartas (2) e runa (1)**: bônus permanentes; cada classe aproveita alguns mais (★).
- **Coleção**: álbum de coletáveis e itens de evento, com bônus de ataque e vida.
- **Ferreira**: abas Equipamentos, Materiais (poções, chaves, materiais, tíquetes) e Aprimorar (+1 a +10).
- **Arena dos Chefes** (mapa do mundo): gasta um tíquete, enfrenta um chefe no seu nível e dá gemas e baús.
- **Novos espaços**: luvas e botas; a arma +4 ou mais brilha. (As asas saíram do jogo.)

## Eventos: chefes Lendários e Míticos

Botão **Eventos** na tela principal (ou tecla N). Precisa de tíquete: **Tíquete Lendário** (Titã de Cristal,
Valquíria, Hidra Abissal) ou **Tíquete Mítico** (Dragão Infernal, Rei Lich, Demônio do Abismo, Arcanjo Caído).
Os tíquetes são vendidos por gemas na ferreira e às vezes caem dos chefes.
- Cada chefe tem cenário próprio, horda própria e **8 fases** (Guardião nas fases 4 e 7, chefe na 8).
- **40 minutos** para vencer as 8 fases (cronômetro no topo). Se o tempo acabar ou o personagem cair, o evento falha.
- Dificuldade **Difícil** ou **Épico** (monstros de nível mais alto, mais vida e ataque).
- Recompensa: o set (5 peças + arma preferida) da classe escolhida: Lendário/Difícil → **Lendário**,
  Lendário/Épico e Mítico/Difícil → **Divino**, Mítico/Épico → **Celestial**.
Dados em `src/data/mythic.ts`; prancha em `assets-src/sheet-mythic-*.png` (`tools/mythic_cells.py`).

## Equipamento em camadas e raridades

8 raridades: Comum, Incomum, Raro, Épico, Lendário, Mítico, Divino (e Celestial, só de eventos). Espaços:
arma, halo, armadura, braços, calças, botas, capa, aura e acessório.
O personagem é um boneco em camadas ("layered sprites", `src/game/art/layers.ts`): o corpo base sem
equipamento da prancha (`pd_<classe>`) e, por cima, cada peça equipada no lugar do corpo: aura,
capa, calças, botas, armadura, braços, arma na mão e o halo flutuando acima da cabeça. A posição de cabeça, pescoço,
quadril, mãos e pés de cada quadro é medida por `tools/anatomy.py` (`src/data/paperdoll.json`). Golpes e poderes
movem a arma e o corpo. Itens antigos aparecem com a peça do set da classe na mesma raridade. Sets (armadura, braços, calças e capa): 3 peças = +6%, 4 peças = +15% (mais com raridade; 1,5× no set da própria
classe). Arma preferida da classe: +25% no ataque da arma. A loja tem categorias (espadas, machados, lanças,
adagas, cajados, halos, armaduras, braços, calças, capas, botas, auras); Mítico e Divino
custam gemas. Catálogo gerado em `src/data/gear.ts`.

## Corpos das classes

**Regra: o personagem sempre veste o que está equipado.** Cada classe tem só um corpo base sem equipamento
(Guerreiro `assets-src/sheet-hero-white.png`, Maga `sheet-body-mage.png`, Assassino `sheet-body-assassin.png`; 4×8: parado,
andar, correr e pular, recortados por `tools/hero_white.py`), e todas as peças equipadas (halo, armadura, luvas, calças,
botas, capa, aura e arma — da loja, de chefes, de inimigos ou de eventos) são desenhadas por cima, em camadas, em
todos os quadros (anatomia em `src/data/paperdoll.json`). Ataque, dano e morte usam o rig de `tools/rig.py` sobre o mesmo
corpo. Pranchas com o personagem já vestido (armadura, halo ou arma desenhados) **não** entram no jogo como visual:
ficam só como referência em `assets-src/*-sets/` e `assets-src/*-combat/`. Uma prancha nova de personagem ou skin deve ser
o corpo sem equipamento.

**Armas por classe:** Guerreiro usa espada, Maga cajado e Assassino adaga (`CLASS_WEAPON`, `usableBy` em
`src/data/gear.ts`). A loja mostra só a arma da classe; drops e baús só sorteiam a arma da classe; arma de outra classe
aparece apagada na bolsa e não pode ser equipada. Ao trocar de classe, equipa a melhor arma da nova classe (ou a inicial:
Espada de Treino, Cajado Comum, Adaga Comum). Machados e lanças saíram do jogo (saves antigos: viram espadas da mesma raridade).

**Pegada das armas** (`src/data/grip.json`): o punho da frente medido em cada quadro do corpo e de cada traje e o ponto
do cabo em cada tipo de arma. A arma gira em torno do punho e a mão é desenhada de novo por cima do cabo. Espada em
guarda à frente, cajado seguro pelo meio da haste, adaga baixa parado e invertida (lâmina para trás) correndo e pulando;
na escada a arma vai para as costas. Os ângulos por animação ficam em `weapon_rig` (`tools/rig.py` → `src/data/rig.json`).
Prancha nova de corpo, traje ou arma: medir a pegada de novo em `grip.json`.

**Tamanhos padrão** (`SIZE` e `HALO_BOX` em `src/game/art/layers.ts`, em px da tela, iguais nas 3 classes e nas 8
raridades): personagem 56 px de altura; espada, machado, lança e cajado 42 px de comprimento (adaga 30);
aura 52×20; halo cabe numa caixa de 34×24, centrado no rosto e 3 px acima do cabelo. Aura e capa só aparecem
quando o item foi ganho e equipado (o personagem novo começa só com a espada de treino).

## Guerreiro novo e trajes

O Guerreiro usa o corpo de `assets-src/warrior2/` (`tools/warrior2.py`): 56 quadros desenhados — parado, andar,
correr, pular, ataque, dano e morte (rig `combat_rig` em `tools/rig.py`). Começa sem roupa; armadura,
luvas, calças, botas e capuz/elmo equipados são **pintados no próprio corpo**, quadro a quadro, com as cores da peça
(`tools/dress.py` separa as regiões e as cores → `src/data/dress.json`; `src/game/art/dress.ts` monta e guarda o quadro
vestido). A capa é o desenho da peça preso nos ombros. Peça ou corpo novo: rodar `python3 -I tools/dress.py` depois do
build dos sprites. Com traje **e** peças equipados aparece o último que o jogador equipou (`costumeOn` no save); os bônus
dos dois valem sempre.

**Todo item equipável aparece, e cada um do seu jeito, nas 3 classes** (`test:bugs` confere item por item). Espadas
clássicas usam o próprio ícone na mão; armaduras, luvas e botas clássicas usam as cores do ícone; capuz e elmos clássicos
aparecem na cabeça no lugar do halo; colares ficam no peito e anéis no punho da frente. Na Maga e no Assassino as luvas
são pintadas nas mãos. Só cai item que a classe pode usar (`fitForClass` em `src/game/wear.ts`: espada fixa de monstro
ou missão vira a arma da classe de força mais próxima). **Trajes** (`cs_*`, espaço "Traje"): 7 roupas
inteiras desenhadas (Camponês, Ovelha, Chifres, Pistoleiro, Guarda da Chama, Príncipe, Dourada das Nuvens). Todo chefe
solta, para o Guerreiro, um traje que o jogador ainda não tem; com todos, os repetidos viram ouro (e podem ser vendidos na bolsa). Com
traje, a coroa (halo) não aparece; a espada continua na mão.

## Metas, Torre e combate

- **Metas** (botão 🏆 ou tecla T, `src/data/goals.ts` + `src/game/goals.ts`): 4 missões diárias e 3 semanais sorteadas
  pelo dia/semana (as mesmas para todos), 22 conquistas permanentes. Tudo é medido por `progress.goals.stats`
  (abates por tipo, chefes, críticos, combo, fases, 3 estrelas, sem dano, baús, ouro, Torre, nível, trajes).
- **Torre Infinita** (aba Torre nas Metas): andares sem fim; cada andar usa uma região (gira), nível sobe 1,7 por
  andar, chefe a cada 5. Recorde em `progress.towerBest`; primeira vez em cada andar dá gemas.
- **Chefes:** entrada de cinema (faixas pretas, câmera lenta, rugido, nome grande) e barra em 3 fases.
- **Clima:** folhas (bosque, vila, céu), chuva com relâmpagos (pântano), areia (deserto), cinzas (cidadela), neve e
  brasas; vaga-lumes nas fases de noite.
- **Regiões abertas** usam o terreno de rampas/lagos/ilhas com o enfeite e o líquido da região: lama (pântano, deixa
  lento), areia movediça (deserto, deixa lento), gelo, lava (queima 5% da vida por meio segundo).
- **Som:** música na tela de título, sons de menu (abrir, fechar, comprar, equipar, conquista), golpe por arma.
- **Botões de toque:** direcional e botões com aro dourado, efeito ao apertar e recarga em anel.

## Fases de selva (Bosque Sussurrante)

As 10 fases do Bosque Sussurrante usam `generateJungle` (`src/game/terrain.ts`): lagos rasos no chão, morros com
rampas (anda-se subindo e descendo; `TerrainSeg.y1`), blocos altos de pedra com escada, ilhas flutuantes em 2–3 andares
(algumas de areia com pedras, `kind: 'sand'`), um deque alto com rampa de descida, flores/plantas/pedras espalhadas,
baús de tesouro no alto (abrem ao encostar e soltam itens como um baú da bolsa) e cipós com moitas penduradas no alto
da tela (`src/game/art/jungle.ts`). Tudo com a arte que o jogo já tinha, nos modos 2D e 3D.

## Passe de Batalha

Botão **Passe** (abaixo de Eventos) ou tecla **P**. Recompensas por nível do personagem (`src/data/pass.ts`), com os
ícones da prancha `assets-src/sheet-pass.png` (`tools/pass_cells.py`):
- **Grátis:** resgata quando o personagem chega no nível (consumíveis NV2–6, 500 XP NV3–10, materiais raros NV7, item
  raro NV8, tíquetes NV12–13, anel +10 ataque NV14, amuleto +12 defesa NV15, aura de caveira NV25, materiais raros e
  botas/luvas de fogo NV26, armadura de fogo NV27, armas de luz branca e neon negra NV40, arma neon violeta NV45).
- **Com gemas:** exige o nível e custa gemas por recompensa (500 XP NV3–10, tíquetes NV12–13, aura de chifre NV25, tíquete
  mítico e botas/luvas de vaca NV26, macacão de vaca NV27, arma neon verde NV40, arma neon esmeralda NV45).
- Armas e peças são da classe do jogador (espada, cajado ou adaga; armadura e luvas do set da classe). As peças vestíveis
  são feitas das peças do jogo (`tools/pass_skins.py`), então encaixam no corpo como as outras. Itens do passe não
  aparecem na loja nem nos drops (`passOnly`). Resgatados ficam em `progress.passClaimed`.

## Inventário

Bolsa (🎒 ou G) no visual da prancha `assets-src/sheet-inventory.png` (recortada por `tools/ui_cells.py`):
abas Equipamento, Itens, Materiais, Cartas/Orbes e Coleção. Em Equipamento: o personagem com os 11 espaços,
o inventário com filtros (tudo, armas, armaduras, halos, acessórios, auras), bordas por raridade, selos
**E** (equipado) e **N** (novo), setas verde/vermelha comparando com o equipado, páginas e Organizar
(por raridade ou por tipo). O painel de detalhes mostra os atributos com a diferença para o item equipado e os
botões Equipar/Desequipar e Vender (metade do preço). Toque duplo num item também equipa.

## Spritesheets em camadas (spritesheets/)

`python3 -I tools/build_layered.py` gera, para Guerreiro, Mago e Assassino, uma spritesheet PNG por camada:
corpo, cabelo, rosto, halo, armadura, luvas, calças, botas, capa e arma (peças nas 8 raridades).
- Quadros de **128×128**, pés sempre no ponto (64, 112), fundo transparente, sem suavização.
- 8 colunas × 10 linhas, uma linha por animação: Idle (4), Andar (8), Correr (8), Pular (4), Cair (4),
  Ataque 1 (6), Ataque 2 (6), Ataque 3 (8), Dano (4), Morte (8).
- Todas as camadas têm os mesmos quadros, tamanho, ordem e alinhamento: troca-se armadura ou arma sem mudar a animação.
- Ordem de desenho e dados das animações (fps, repetição) em `spritesheets/layers.json`; `preview.png`/`preview.gif` de cada classe
  e `spritesheets/preview_all.png` mostram tudo junto.
- **Halo** (auréola, no espaço da cabeça, prancha `assets-src/sheet-halos.png`): o mesmo para as 4 classes —
  Comum branco, Incomum verde, Raro azul com asinhas, Épico roxo com asas, Lendário dourado, Mítico vermelho
  flamejante, Divino celestial com asas e cristais (e Celestial, só de eventos). Cada um tem 4 quadros de brilho
  e flutua logo acima da cabeça de cada quadro da animação. Prévia ampliada: `python3 -I tools/halo_preview.py`
  → `spritesheets/halo_check.png`.
- O movimento vem de `tools/rig.py`, que também gera `src/data/rig.json`: o jogo anima o personagem com o mesmo rig.

## Campanha

100 fases em 10 regiões (10 fases cada): Bosque Sussurrante, Pântano Nebuloso, Ruínas de Ferro,
Dunas Rubras, Caverna Cinzenta, Picos Gelados, Vulcão Ardente, Cidadela Sombria, Ilhas Celestes e
Reino dos Mortos (s91–s100: esqueletos, fantasmas, arqueiros de osso, cavaleiros amaldiçoados, Banshee, Colosso
de Ossos e o chefe Lich Ancestral).
A fase 5 de cada região tem um chefe intermediário e a fase 10, o chefe da região.
Na vila, o portal do portão abre o **mapa do mundo**; vencer uma fase libera a próxima.

Chefes e alguns inimigos têm ataques especiais, sempre com aviso no chão antes:
pancada (círculo vermelho), investida (faixa com setas), disparos, chamar ajudantes e fúria (abaixo de 50% de vida).

- Regiões, inimigos de cada região e chefes: `src/data/campaign.ts` (`REGIONS`)
- Regras de geração das fases (ondas, largura, força): `makeStage()` no mesmo arquivo
- Ataques especiais de cada inimigo: `abilities` em `src/data/enemies.ts`

## Missões e música

- **Missões:** a Capitã Ivy (história: os 9 chefes), o Curandeiro Taro (caçadas) e a Ferreira Brida
  (materiais, com equipamentos de recompensa). `!` sobre o NPC = missão nova; `?` = pronta para entregar.
  As missões ficam em `src/data/quests.ts`; o andamento aparece no canto da tela e em ☰ → 📜 Missões.
- **Música:** cada região tem uma trilha própria e os chefes têm uma trilha mais intensa. É composta
  em tempo real pelo navegador (`src/engine/music.ts`); as "partituras" ficam em `src/data/music.ts`.
  Som e música podem ser desligados separadamente no menu.

## Níveis

Cada monstro tem nível (aparece embaixo dele). Fases 1–5: monstros nível 1–5; a partir da fase 6
começam no nível 8 e sobem 1 por fase (fase 90 = nível 92). Alguns vêm 1 nível acima; o chefe
intermediário tem +2 e o chefe da região +3. A cor compara com o seu nível: cinza = fácil,
branco = parelho, laranja/vermelho = perigoso. Regra em `monsterLevel()` (`src/data/campaign.ts`).

## Balanceamento

`npm run sim` roda `tools/sim/balance.ts`: um jogador típico passa uma vez por cada uma das 90 fases, ganha a EXP e o
ouro dos monstros, compra o melhor set que couber e enfrenta os eventos. A tabela mostra, por fase e classe: nível do
jogador × nível dos monstros, tempo para derrotar um comum e o chefe, e quantos golpes o jogador aguenta. Metas:
nível do jogador perto do nível dos monstros; comum cai em 1–2 s e o jogador aguenta 15–25 golpes; chefe da região em
20–45 s, jogador aguenta 5–10 golpes; eventos de 1 a 2,5 minutos no chefe. As curvas ficam em `ENEMY_CURVE` e
`enemyScale` (`src/game/stats.ts`), usadas pelo jogo e pela simulação; dano em `baseDamage` (a defesa reduz em
proporção, A²/(A + 0,9·D)); dificuldade dos eventos em `DIFFICULTIES` (`src/data/mythic.ts`).

## Estrelas

Cada fase tem 3 estrelas: ★ vencer, ★ vencer dentro do tempo-limite e ★ perder no máximo 50% da vida.
O cronômetro e o dano aparecem no canto superior direito durante a fase. As estrelas conquistadas
ficam salvas (somam entre tentativas) e cada estrela nova dá ouro de bônus. O mapa mostra as estrelas
de cada fase e o total por região. Tempo-limite: `parTime` em `src/data/campaign.ts`; limite de dano:
`DAMAGE_LIMIT` em `src/game/stars.ts`.

## Estrutura

```
src/
  data/        ← CONTEÚDO (editar aqui para criar fases, poderes, itens, NPCs)
    stages.ts      vila (NPCs, construções) + campanha
    campaign.ts    as 9 regiões e a geração das 90 fases
    classes.ts     classes e os 8 poderes de cada uma
    equipment.ts   armas, armaduras, elmos, acessórios
    enemies.ts     inimigos, chefes e itens que deixam cair
    npcs.ts        NPCs: diálogo, loja ou cura
  engine/      ← tela (escala para qualquer aparelho) e controles (teclado/mouse/toque)
  game/        ← regras: combate, ondas, progresso, interface
  types.ts     ← formato de cada tipo de conteúdo
```

O conteúdo é verificado ao iniciar (`validateContent`): se uma fase apontar para um inimigo ou item
que não existe, o erro aparece no console com o nome do que falta.

## Próximos passos sugeridos

- Arte própria (sprites) no lugar das formas provisórias (`src/game/draw.ts`)
- PvP online (precisa de um servidor)
