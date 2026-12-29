# 004a — Rentabilidade do Tesouro: dados

## Objetivo

Criar as colunas e os tipos das taxas do Tesouro e fazer `savePrices` gravá-las. Nenhuma tela, leitura de fonte ou cálculo muda nesta task.

## Contexto e decisões relevantes

- docs/decisions.md, 2026-12-29: rentabilidade só no Tesouro Direto.
- Visão do conjunto: docs/tasks/004-rentabilidade-tesouro.md.
- `persistBatch` não altera movimentação que já existe. Por isso a taxa digitada pelo usuário sobrevive à reimportação.

## Guias a ler antes de começar

- docs/agents/dominio.md
- docs/agents/banco.md
- docs/agents/convencoes.md

## Arquivos permitidos

- src/lib/db/schema.ts (alterar)
- drizzle/0005_*.sql, drizzle/meta/0005_snapshot.json e drizzle/meta/_journal.json (gerados)
- src/lib/domain/types.ts (alterar)
- src/lib/db/save-prices.ts (alterar)
- src/lib/connectors/demo.ts (só `taxaContratada: null` na movimentação criada por `record()`)
- tests/db/import-contract.test.ts (alterar os dois testes de `savePrices` que comparam a linha inteira e acrescentar casos)
- tests/connectors/persist-batch.test.ts, tests/db/queries.test.ts (acrescentar casos)

## Contrato

### Banco

Três colunas, todas com o auxiliar `rate()` que já existe e aceitando nulo:

| Tabela | Coluna | Significado |
| --- | --- | --- |
| `prices` | `taxaCompra: rate("taxa_compra")` | Taxa de compra da manhã, em % ao ano |
| `prices` | `taxaVenda: rate("taxa_venda")` | Taxa de venda da manhã, em % ao ano |
| `transactions` | `taxaContratada: rate("taxa_contratada")` | Taxa exata da compra, digitada pelo usuário |

Gerar com `pnpm db:generate --name taxas_tesouro`. O SQL deve ter só três `ALTER TABLE … ADD COLUMN`. Não edite as migrations anteriores. Não crie `check` de sinal: há taxas negativas legítimas.

### Tipos

Campos opcionais, para não mudar os dados de teste. Ausente vale `null`.

- `Price`: `taxaCompra?: DecimalString | null` e `taxaVenda?: DecimalString | null`.
- `Transaction`: `taxaContratada?: DecimalString | null`.
- `Asset`: `taxaContratada?: DecimalString | null` e `spread?: DecimalString | null`. As colunas já existem no banco.

`getPortfolioDataset` já lê todas as colunas: não precisa mudar.

### Gravação

No conflito, `savePrices` atualiza também `taxaCompra` e `taxaVenda` com o valor de `excluded`.

## Fora de escopo

- Ler as taxas do arquivo do Tesouro (004b), calcular (004c) e mostrar (004d).
- Aplicar a migration no Neon: é feita fora do PR, com autorização do usuário, antes do merge.

## Critérios de aceite

- [ ] A migration tem só as três colunas novas, e as linhas existentes ficam com `null`.
- [ ] Gravar de novo o preço da mesma data preenche as taxas que estavam nulas.
- [ ] Reimportar um lote mantém a `taxaContratada` gravada numa movimentação.
- [ ] `getPortfolioDataset` devolve as três colunas como string.
- [ ] Nos testes que já existiam, só mudaram os dois de `savePrices`, e só para incluir as colunas novas.

## Testes obrigatórios

- import-contract: preço gravado sem taxas e depois com elas; taxa negativa.
- persist-batch: movimentação com `taxaContratada` preenchida, depois da segunda gravação do mesmo lote.
- queries: as três colunas no dataset.

## Paralelismo

Pode rodar em paralelo com a 003b: nenhum arquivo em comum. A 004b e a 004c dependem do merge desta.
