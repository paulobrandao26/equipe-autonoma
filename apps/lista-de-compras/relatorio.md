# Relatório de segurança

## Falhas em aberto (0)

Nenhum.

## Falhas encontradas e corrigidas (0)

Nenhuma.

## Riscos pendentes, com o dono (0)

Nenhum.

## Passou (4)

- 1. SQL sempre com ? e valores separados. api.js usa sql('INSERT ...', descricao, concluido, criado_em) com ? placeholders
- 2. Texto do usuário só aparece na tela com textContent. tela.js usa element.textContent para exibir dados
- 3. A API confere o tipo e o tamanho do que recebe. api.js valida tipos e tamanhos antes de inserir/atualizar
- 4. Nenhuma senha ou chave no código. nenhum trecho contém senha ou chave

## Não se aplica a este app (0)

Nenhum.
