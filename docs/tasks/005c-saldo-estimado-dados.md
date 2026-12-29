# 005c — Saldo estimado: dados e avaliação

## Objetivo

Marcar no banco que um saldo foi calculado, e não lido, e levar essa marca até a posição e o ponto do gráfico. Nenhum saldo estimado é criado e nenhuma tela muda nesta task.

## Contexto e decisões relevantes

- docs/decisions.md, 2026-12-29: os saldos passados do RDB são calculados pelo CDI e marcados como estimados.
- Visão do conjunto: docs/tasks/005-historico-do-patrimonio.md.
- A migration desta task é a 0006. Comece só depois do merge da 004a, que cria a 0005.

## Guias a ler antes de começar

- docs/agents/dominio.md
- docs/agents/banco.md
- docs/agents/convencoes.md

## Arquivos permitidos

- src/lib/db/schema.ts (alterar)
- drizzle/0006_*.sql, drizzle/meta/0006_snapshot.json e drizzle/meta/_journal.json (gerados)
- src/lib/domain/types.ts (alterar)
- src/lib/domain/valuation.ts (alterar)
- src/lib/domain/series.ts (alterar)
- src/lib/connectors/base.ts (alterar)
- src/lib/connectors/persist-batch.ts (alterar)
- src/lib/connectors/demo.ts (só `estimado: false` no saldo criado)
- tests/domain/series.test.ts (alterar só a linha que compara `patrimonyPoint` inteiro, no teste "mantém zero confirmado depois de um resgate que encerra a posição", e acrescentar casos)
- tests/domain/valuation.test.ts, tests/connectors/persist-batch.test.ts, tests/db/queries.test.ts (acrescentar casos)

## Contrato

### Banco

Em `position_snapshots`: `estimado: boolean("estimado").notNull().default(false)`.

Gerar com `pnpm db:generate --name saldo_estimado`. O SQL deve ter só um `ADD COLUMN`. Não edite as migrations anteriores.

### Tipos

- `Snapshot` e `ImportedPosition` ganham `estimado?: boolean`. Ausente vale `false`.
- `PositionValuation` ganha `estimada?: boolean`, presente e `true` só quando o valor da posição vem de um saldo estimado.
- O retorno de `patrimonyPoint` ganha `estimado: boolean`: alguma posição considerada está `estimada`.

### Gravação

No conflito, `persistBatch` atualiza também `estimado` com o valor de `excluded`. Assim, um saldo lido na mesma data substitui o estimado e apaga a marca.

### Avaliação

Só `valueFixedIncome` muda, no ponto em que o valor sai do saldo. Tesouro avaliado por quantidade e preço nunca é estimado. A escolha do saldo mais recente e os alertas continuam iguais.

## Fora de escopo

- Calcular saldos (005b e 005d) e mostrar a marca (005e).
- Aplicar a migration no Neon: é feita fora do PR, com autorização do usuário, antes do merge.

## Critérios de aceite

- [ ] A migration cria só a coluna, com `false` nas linhas que já existem.
- [ ] Com o saldo mais recente estimado, a posição tem valor e `estimada: true`. Com um saldo lido mais novo, a marca some.
- [ ] Posição desconsiderada com saldo estimado não marca o ponto do gráfico.
- [ ] Gravar um saldo lido na mesma data do estimado troca o valor e a marca.
- [ ] Nos testes que já existiam, só mudou a linha indicada.

## Testes obrigatórios

- valuation: os dois casos do saldo mais recente e o Tesouro com preço.
- series: ponto com e sem saldo estimado, e com a posição desconsiderada.
- persist-batch: estimado e depois lido na mesma data; lote sem o campo grava `false`.
- queries: a marca chega ao dataset.

## Paralelismo

Sequencial após a 004a. Pode rodar em paralelo com a 004b, a 004c, a 004d, a 005a e a 005b.
