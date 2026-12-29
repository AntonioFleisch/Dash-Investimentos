# 005d — Saldos passados do Nubank ao sincronizar

## Objetivo

Na primeira sincronização depois desta task, gravar os saldos de fim de mês dos RDBs do Nubank nos 12 meses anteriores, marcados como estimados.

## Contexto e decisões relevantes

- docs/decisions.md, 2026-12-28 (RDB do Nubank) e 2026-12-29 (saldos calculados pelo CDI).
- docs/tasks/002g-nubank-open-finance.md: o que a Pluggy devolve e como os depósitos são agrupados.
- docs/tasks/005b-calculo-do-rdb.md: `readCdi` e `depositBalance`. docs/tasks/005c-saldo-estimado-dados.md: a marca `estimado`. Esta task só começa depois dos merges das duas.
- **Não use as chaves `PLUGGY_*` do `.env.local` nem chame a Pluggy ou o Banco Central nos testes.** A conferência com dados reais é feita pelo Claude Code, na revisão.

## Guias a ler antes de começar

- docs/agents/dominio.md
- docs/agents/banco.md
- docs/agents/seguranca.md
- docs/agents/convencoes.md

## Arquivos permitidos

- src/lib/connectors/nubank-history.ts (criar)
- src/lib/connectors/nubank-batch.ts (alterar — só para exportar o filtro e o agrupamento que já existem)
- src/lib/connectors/pluggy-client.ts (alterar — só o campo `amount` da aplicação)
- src/lib/connectors/pluggy.ts (alterar)
- tests/connectors/nubank-history.test.ts (criar)
- tests/connectors/pluggy.test.ts, tests/connectors/nubank-batch.test.ts (acrescentar casos; nos dados de teste, incluir `amount`)

## Contrato

### Leitura

`PluggyInvestment` ganha `amount`, o saldo bruto, obrigatório e com a mesma validação de `balance`. `amount` já está entre os campos lidos pelo texto original.

### Quando calcular

Em `sync`, depois de montar o lote de hoje:

1. Se a carteira já tem algum saldo estimado do conector `pluggy`, não faz nada. O cálculo acontece uma vez só, porque depois faltariam os resgates que saíram da janela de 12 meses.
2. `leitura` é a data mais recente entre as aplicações, a mesma do lote. `inicio` é `addMonths(leitura, -12)`.
3. `fim` é a data do primeiro saldo lido desse conector no banco ou, se não houver, `leitura`.
4. As datas são `inicio` e cada fim de mês depois dele, todas antes de `fim`. Sem datas, não faz nada.
5. `readCdi` da emissão mais antiga entre os depósitos até `leitura`.

### Cálculo

```ts
// src/lib/connectors/nubank-history.ts
export function nubankHistory(
  investments: PluggyInvestment[], cdi: CdiRate[], datas: IsoDate[],
): { posicoes: ImportedPosition[]; faltando: number };
```

- Mesmo filtro e mesma `chave` de aplicação de `nubankBatch`, sem copiar a regra.
- Cada aplicação da Pluggy é um `RdbDeposit`: `bruto` é `amount`, `data` é o dia de `date` em São Paulo, `emissao` é o dia de `issueDate` em São Paulo, `aplicacoes` são os `BUY` e `resgates` os `SELL`. O dia dos lançamentos são os dez primeiros caracteres de `date`.
- `percentualCdi` é `rate` quando `rateType` é `CDI` e não há `fixedAnnualRate` diferente de zero. Senão, `null`.
- Lançamento de outro tipo ou sem `amount` num depósito: nenhuma data dele pode ser calculada.
- O saldo do grupo numa data é a soma dos depósitos. Se um deles for `null`, o grupo fica sem saldo nessa data e soma 1 em `faltando`.
- Grupo sem nenhum depósito emitido até a data não gera linha nem conta em `faltando`. Se já houve depósito e todos foram resgatados, a linha é gravada com zero.
- Linhas com `conta: "nubank"`, `quantidade: null` e `estimado: true`.

As linhas entram em `lote.posicoes`, na mesma gravação do saldo de hoje.

### Avisos

| Situação | Aviso |
| --- | --- |
| Calculou | "Os saldos do Nubank de 10/03/2025 a 28/02/2026 foram calculados pelo CDI." |
| `faltando` maior que zero | "1 saldo antigo do Nubank não pôde ser calculado." ou "3 saldos antigos do Nubank não puderam ser calculados." |
| `readCdi` falhou | "Não foi possível calcular os saldos antigos do Nubank, porque o Banco Central não respondeu. Sincronize de novo mais tarde." |

A falha do CDI não impede a gravação do saldo de hoje. Como nada estimado foi gravado, a próxima sincronização tenta de novo.

## Fora de escopo

- Meses antes de `inicio`, outros índices e recalcular saldos já gravados.
- Telas (005e) e schema (005c).

## Critérios de aceite

- [ ] A primeira sincronização grava o saldo de hoje como lido e os anteriores como estimados. A segunda não chama o Banco Central.
- [ ] Com o banco já tendo saldos lidos, os estimados ficam todos antes do primeiro deles, e os lidos não mudam.
- [ ] Com o Banco Central fora do ar, o saldo de hoje é gravado, e o aviso aparece.
- [ ] Um depósito resgatado no meio do ano conta nos meses em que existia e não conta depois.
- [ ] A soma dos grupos numa data é igual à soma dos depósitos, calculada à mão no teste.
- [ ] Chaves, código da conexão e respostas não aparecem em aviso, erro ou log.

## Testes obrigatórios

- `nubankHistory`: dois grupos; depósito novo no meio; resgate total e parcial; grupo que zera; depósito sem taxa, antes e depois do último resgate; lançamento de tipo desconhecido; aplicação que não é RDB, ignorada.
- `sync`, com banco em memória: primeira e segunda execução; banco com saldos lidos; falha do CDI e nova tentativa; primeiro saldo lido há mais de 12 meses, sem datas a calcular.

## Paralelismo

Sequencial após a 005b e a 005c. Pode rodar em paralelo com a 005a, a 005e e a 004d.
