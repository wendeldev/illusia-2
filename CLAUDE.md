# Crônicas de Lumen — regras do projeto

- O personagem do jogador SEMPRE veste o equipamento equipado (loja, chefes, inimigos, eventos). Nunca usar uma prancha
  com o personagem já vestido (armadura, halo, asas, arma desenhados) como visual no jogo — nem por raridade, nem só no
  combate. Pranchas novas de personagem/skin entram apenas como corpo base sem equipamento (4×8: parado, andar, correr,
  pular); as peças vão por cima em camadas (`src/game/art/layers.ts`). Se a prancha recebida vier vestida, pedir a
  versão sem equipamento.
  Exceção pedida: **trajes** (slot `costume`, `cs_<nome>`, `assets-src/warrior2/traje-*.png`) são roupas inteiras
  desenhadas do Guerreiro, que só aparecem quando o traje foi obtido (cai dos chefes, um diferente por chefe até ter
  todos) e equipado. Eles usam os mesmos 56 quadros do corpo (`tools/warrior2.py`).
- Build dos sprites: `python3 -I tools/build_sprites.py && python3 -I tools/build_layered.py && python3 -I tools/dress.py`
  (o último pinta armadura, luvas, calças, botas e capuz no corpo do Guerreiro).
  Depois: `python3 -I tools/build_hd.py` (folhas em alta resolução, `public/sprites/hd/` + `src/data/hd.json`; aceita os
  nomes das folhas, ex.: `build_hd.py ground gear`). O jogo usa a folha HD quando ela já carregou e a comum como reserva;
  tamanho, âncoras e animações saem sempre do `atlas.json`. Sem refazer as HD, desenho novo ou mudado não aparece certo.
- Publicação: push no branch dispara o GitHub Actions que publica no GitHub Pages.
- Cada classe usa só a sua arma: Guerreiro espada, Maga cajado, Assassino adaga (`CLASS_WEAPON` em `src/data/gear.ts`).
  Loja, drops, baús e recompensas só oferecem a arma da classe; equipar arma de outra classe é bloqueado.
- Inimigos e chefes: a animação é feita em cima do desenho (dobra, passos, asas, molas) em `src/game/art/enemy-anim.ts`;
  disparos e avisos de ataque em `src/game/art/enemy-fx.ts`. Só desenho: posição, dano e área de acerto ficam no mundo.
- 3D: o núcleo de renderização padrão é o Babylon.js (`src/engine/render3d/babylon/`); o Three.js
  (`src/engine/backdrop3d.ts`) é a reserva (`?engine=three`). Os dois implementam `Renderer3D`
  (`src/engine/render3d/state.ts`); mudanças no que o jogo entrega (`BackdropState`) valem para os dois.
  Testes: `npm run build && npm run test:3d`.
- Mundo procedural 3D: o plano (o que vai onde, regras anti-flutuar/sobrepor, setores, semente) fica em
  `src/game/procgen/` (sem Babylon); o desenho fica em `src/engine/render3d/babylon/world/`. Peças novas: tipo em
  `KitType`/`KIT_SIZE` (`profiles.ts`) + construtor em `kit.ts`. Depois de mexer: `npm run test:world`.
  `?seed=N` muda a composição, `?bg=classic` volta ao cenário antigo. Gameplay e colisões não dependem dele.
- Bugs corrigidos e pendências: `docs/BUGS.md`. Depois de mexer na lógica: `npm run test:bugs` (regressões) e
  `npm run test:fuzz` (jogador automático em todas as fases); toque: `npm run build && npm run test:touch`.
- Inteligência, golpes e hordas dos inimigos: `docs/INIMIGOS.md`. Depois de mexer: `npm run test:bugs`, `npm run test:fuzz`
  e `npm run test:duel` (compara a dificuldade).
