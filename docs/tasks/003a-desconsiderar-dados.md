# 003a — Desconsiderar posições: dados e cálculo

## Objetivo

Guardar em cada ativo se ele deve ficar fora do patrimônio e aplicar isso em todos os cálculos da carteira. Nenhuma tela muda nesta task.

## Contexto e decisões relevantes

- docs/decisions.md, 2026-12-29: posição desconsiderada.
- Visão do conjunto: docs/tasks/003-desconsiderar-e-caixinhas.md.
- `persistBatch` atualiza só as colunas que lista em `set`. A coluna nova não entra lá, e por isso a importação preserva a escolha do usuário.

## Guias a ler antes de começar

- docs/agents/dominio.md
- docs/agents/banco.md
- docs/agents/convencoes.md

## Arquivos permitidos

- src/lib/db/schema.ts (alterar)
- drizzle/0004_*.sql, drizzle/meta/0004_snapshot.json e drizzle/meta/_journal.json (gerados)
- src/lib/domain/types.ts (alterar)
- src/lib/domain/valuation.ts (alterar)
- src/lib/domain/filters.ts (alterar)
- src/lib/domain/series.ts (alterar)
- src/lib/connectors/demo.ts (alterar, só `desconsiderado: false` em `asset()`: o tipo da linha do banco exige o campo)
- tests/domain/valuation.test.ts, tests/domain/filters.test.ts, tests/domain/series.test.ts (acrescentar casos)
- tests/connectors/persist-batch.test.ts, tests/db/queries.test.ts (acrescentar casos)

## Contrato

### Banco

Em `assets`: `desconsiderado: boolean("desconsiderado").notNull().default(false)`.

Gerar com `pnpm db:generate --name ativo_desconsiderado`. O SQL deve ter só o `ALTER TABLE "assets" ADD COLUMN`. Não edite as migrations anteriores.

### Tipos

- `Asset` ganha `desconsiderado?: boolean`. Ausente vale `false`, para não mudar a carteira demo nem os dados de teste.
- `PortfolioValuation` ganha `desconsideradas: PositionValuation[]`.

`getPortfolioDataset` já lê todas as colunas de `assets`: não precisa mudar.

### Cálculo

- `valuePortfolio` avalia todos os ativos como hoje. As posições de ativo desconsiderado vão para `desconsideradas`, na ordem em que foram avaliadas, e não entram em `posicoes`, `patrimonio`, `parcial` nem `porAgrupamento`. A posição encerrada continua fora das duas listas.
- A escolha vale para qualquer data: os meses passados também mudam.
- O saldo em conta não muda. As movimentações do ativo desconsiderado continuam no cálculo do caixa, porque o dinheiro da compra saiu da conta de verdade.
- `applyFilters` devolve `desconsideradas` sem filtrar.
- `firstDataDate` ignora movimentações e saldos de ativo desconsiderado. Sem isso, o gráfico começaria com meses de R$ 0,00. Movimentação sem ativo continua contando.

## Fora de escopo

- Telas, Server Actions e textos.
- Desconsiderar uma conta, uma parte da posição ou um período.
- Aplicar a migration no Neon: é feita fora do PR, com autorização do usuário, antes do merge.

## Critérios de aceite

- [ ] Com um ativo desconsiderado, `patrimonio` é a soma das outras posições, e o ativo aparece em `desconsideradas` com o mesmo valor que tinha antes.
- [ ] Uma posição desconsiderada sem avaliação não deixa a carteira parcial.
- [ ] O saldo em conta é igual com o ativo considerado ou desconsiderado.
- [ ] A série de patrimônio e a variação ignoram o ativo desconsiderado em todas as datas.
- [ ] Reimportar um lote com o ativo mantém `desconsiderado = true` e grava o saldo novo.
- [ ] A migration cria a coluna com `false` nas linhas que já existem.
- [ ] Nenhum teste existente foi alterado, só acrescentado.

## Testes obrigatórios

- valuation: duas posições, uma desconsiderada, com os totais e as duas listas; desconsiderada sem saldo, com `parcial` falso; compra em conta com caixa, com o mesmo saldo em conta nos dois casos; desconsiderada e encerrada, fora das duas listas.
- filters: `applyFilters` mantém `desconsideradas`.
- series: `firstDataDate` com o dado mais antigo num ativo desconsiderado, com todos desconsiderados (`null`) e com movimentação sem ativo.
- persist-batch: a segunda gravação do mesmo ativo preserva a marca.
- queries: `getPortfolioDataset` devolve a marca gravada no banco.

## Paralelismo

Sequencial: a 003b depende do merge desta.
