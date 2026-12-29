# Inteligência dos inimigos

Código em `src/game/enemy-ai.ts` (decisões e golpes), repertório em `src/data/enemies.ts`, hordas em `hordeFor()`
(`src/data/campaign.ts`), desenho dos golpes no cenário em `src/game/art/enemy-attacks.ts`.

## Como a dificuldade cresce

`smarts()` dá a cada inimigo uma esperteza de 0 a 1 pelo nível da fase (chefe intermediário +0,15, chefe da região +0,25).
`tactics()` transforma isso em: quantos atacam ao mesmo tempo (2 a 3), chance e tempo de reação do desvio, tamanho da
sequência de golpes (1 a 3), quanto antecipam o jogador e a pausa entre ataques. Para deixar tudo mais fácil ou mais
difícil, mexa só em `tactics()`.

- **Grupo:** quem tem a vez ataca; os outros cercam pelos dois lados e se revezam. Golpes à distância também se revezam.
- **Desvio:** recuo, salto sobre o projétil, passagem para trás do jogador. Golens e cavaleiros defendem de frente; golpe
  pesado (3º do combo ou poder) quebra a defesa.
- **Repertório:** `iq` no golpe = esperteza mínima; `phase` = só a partir da 2ª ou 3ª fase da vida do chefe.
- **Hordas:** `reserves` na onda. O próximo grupo entra quando sobram 2 inimigos, então o máximo na tela não subiu (8). O
  reforço tem 65% da vida e 70% do ataque. A recompensa total da onda não muda: é dividida entre mais inimigos.

## Medida

`npm run test:duel`: jogador automático nas 3 classes, 4 partidas por fase, com equipamento do nível da fase. "Vidas" é
quantas barras de vida ele perde na fase inteira. Serve para comparar versões, não para prever um jogador real.

| Fase | Vidas perdidas antes | depois | Tempo antes (s) | depois | Limite da estrela (s) |
|---|---|---|---|---|---|
| 1-2 | 0,0 | 0,0 | 22 | 24 | 109 |
| 1-5 | 0,2 | 0,3 | 107 | 34 | 157 |
| 1-7 | 0,3 | 0,6 | 41 | 46 | 153 |
| 1-10 | 0,9 | 1,5 | 68 | 74 | 221 |
| 2-7 | 0,8 | 0,9 | 58 | 56 | 153 |
| 2-10 | 1,7 | 1,5 | 80 | 90 | 221 |
| 4-5 | 0,7 | 1,1 | 38 | 48 | 157 |
| 4-10 | 2,4 | 3,9 | 80 | 99 | 221 |
| 6-7 | 0,4 | 1,0 | 56 | 62 | 153 |
| 6-10 | 1,4 | 1,6 | 69 | 81 | 221 |
| 8-7 | 1,1 | 1,9 | 56 | 70 | 153 |
| 8-10 | 1,4 | 3,0 | 107 | 99 | 221 |
| 10-7 | 2,2 | 4,8 | 68 | 100 | 153 |
| 10-10 | 5,7 | 9,4 | 107 | 154 | 221 |

Todas terminam dentro do tempo da estrela na média das classes. O custo da simulação ficou em torno de 0,01 ms por
quadro no computador de teste. Nada foi medido em um celular real.
