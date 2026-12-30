# 005d — Saldos passados do Nubank ao sincronizar

## Objetivo

Na primeira sincronização depois desta task, gravar os saldos de fim de mês de cada depósito do Nubank nos 12 meses anteriores, marcados como estimados.

## Contexto e decisões relevantes

- docs/decisions.md, 2026-12-28 (RDB do Nubank) e 2026-12-29 (saldos calculados pelo CDI).
- docs/tasks/002g-nubank-open-finance.md: o que a Pluggy devolve.
- docs/tasks/003c-caixinhas-dados.md e docs/tasks/003d-caixinhas-sincronizacao.md: cada depósito tem o próprio saldo em `deposit_balances`, e as linhas da Carteira são refeitas pela soma deles. Nunca grave direto em `position_snapshots`.
- docs/tasks/005b-calculo-do-rdb.md: `readCdi` e `depositBalance`. docs/tasks/005c-saldo-estimado-dados.md: a marca `estimado`.
- Esta task só começa depois dos merges da 003d, da 005b e da 005c.
- Um protótipo deste contrato, com a conexão real e banco em memória, calculou todos os depósitos em todas as datas, sem mês parcial, e a soma das linhas foi igual à dos depósitos.
- **Não use as chaves `PLUGGY_*` do `.env.local` nem chame a Pluggy ou o Banco Central nos testes.** A conferência com dados reais é feita pelo Claude Code, na revisão.

## Guias a ler antes de começar

- docs/agents/dominio.md
- docs/agents/banco.md
- docs/agents/seguranca.md
- docs/agents/convencoes.md

## Arquivos permitidos

- src/lib/connectors/nubank-history.ts (criar)
- src/lib/connectors/pluggy-client.ts (alterar — só o campo `amount` da aplicação)
- src/lib/connectors/pluggy.ts (alterar)
- tests/connectors/nubank-history.test.ts (criar)
- tests/connectors/pluggy.test.ts, tests/connectors/nubank-batch.test.ts (acrescentar casos; nos dados de teste, incluir `amount` onde faltar)

## Contrato

### Leitura

`PluggyInvestment` ganha `amount`, o saldo bruto, obrigatório e com a mesma validação de `balance`. `amount` já está entre os campos lidos pelo texto original.

### Quando calcular

Em `sync`, depois de montar o lote de hoje:

1. Se algum depósito da carteira já tem saldo estimado em `deposit_balances`, não faz nada. O cálculo acontece uma vez só, porque depois faltariam os resgates que saíram da janela de 12 meses.
2. `leitura` é a data mais recente entre as aplicações, a mesma do lote. `inicio` é `addMonths(leitura, -12)`.
3. `fim` é a data do primeiro saldo lido em `deposit_balances` ou, se não houver, `leitura`.
4. As datas são `inicio` e cada fim de mês depois dele, todas antes de `fim` e nenhuma antes da emissão mais antiga entre os depósitos. Sem datas, ou se nenhum depósito tem emissão, não faz nada nem consulta o Banco Central. É o caso dos testes de `sync` que já existem.
5. `readCdi` dessa emissão até `leitura`. Se a série vem vazia, começa mais de 5 dias depois da emissão ou termina mais de 5 dias antes de `leitura`, vale como falha: `depositBalance` devolveria nulo para tudo, e o passo 1 impediria uma nova tentativa.

### Cálculo

```ts
// src/lib/connectors/nubank-history.ts
export function nubankHistory(
  investments: PluggyInvestment[], depositos: ImportedDeposit[], leitura: IsoDate,
  cdi: CdiRate[], datas: IsoDate[],
): { posicoes: ImportedPosition[]; faltando: number };
```

- `depositos` é o do lote de hoje. Só as aplicações que estão nele entram, e `conta`, `ativo` e `emissao` vêm dele.
- Cada depósito é um `RdbDeposit`: `bruto` é `amount`, `data` é `leitura`, `aplicacoes` são os `BUY` e `resgates` os `SELL`. O dia dos lançamentos são os dez primeiros caracteres de `date`. Não use o `date` da aplicação: a Pluggy pode atrasar uma delas, e `depositBalance` lança erro para uma data depois dele.
- `percentualCdi` é `rate` quando `rateType` é `CDI` e não há `fixedAnnualRate` diferente de zero. Senão, `null`.
- Lançamento de outro tipo ou sem `amount` num depósito: nenhuma data dele pode ser calculada.
- Uma posição por depósito e data, com `deposito`, `quantidade: null` e `estimado: true`. Nenhuma antes da emissão. Depois de resgatado, zero.
- Quando `depositBalance` devolve `null`, a posição vai com `saldoInformado: null` e soma 1 em `faltando`. Assim, a linha fica sem avaliação nessa data, e o mês aparece como parcial, em vez de mostrar uma soma incompleta.

As posições entram em `lote.posicoes`, na mesma gravação do saldo de hoje.

### Avisos

| Situação | Aviso |
| --- | --- |
| Calculou | "Os saldos do Nubank de 10/03/2025 a 28/02/2026 foram calculados pelo CDI." |
| `faltando` maior que zero | "1 saldo antigo do Nubank não pôde ser calculado." ou "3 saldos antigos do Nubank não puderam ser calculados." |
| `readCdi` falhou ou a série veio incompleta | "Não foi possível calcular os saldos antigos do Nubank, porque o CDI do Banco Central não estava disponível. Sincronize de novo mais tarde." |

A falha do CDI não impede a gravação do saldo de hoje. Como nada estimado foi gravado, a próxima sincronização tenta de novo.

## Fora de escopo

- Meses antes de `inicio`, outros índices e recalcular saldos já gravados.
- Telas (005e) e schema (005c).

## Critérios de aceite

- [ ] A primeira sincronização grava o saldo de hoje como lido e os anteriores como estimados. A segunda não chama o Banco Central.
- [ ] Com o banco já tendo saldos lidos, os estimados ficam todos antes do primeiro deles, e os lidos não mudam.
- [ ] Com o Banco Central fora do ar ou com a série incompleta, o saldo de hoje é gravado, o aviso aparece, nada estimado fica no banco, e a próxima sincronização tenta de novo.
- [ ] Um depósito resgatado no meio do ano conta nos meses em que existia e não conta depois.
- [ ] A soma das linhas numa data é igual à soma dos depósitos, calculada à mão no teste, com e sem caixinhas.
- [ ] Trocar um depósito de caixinha depois do cálculo leva junto os saldos estimados dele.
- [ ] Chaves, código da conexão e respostas não aparecem em aviso, erro ou log.

## Testes obrigatórios

- `nubankHistory`: dois depósitos; depósito novo no meio; resgate total e parcial; depósito sem taxa, antes e depois do último resgate; depósito sem emissão; lançamento de tipo desconhecido; aplicação que não está em `depositos`, ignorada.
- `sync`, com banco em memória: primeira e segunda execução; banco com saldos lidos; falha do CDI, série vazia e série que acaba 6 dias antes da leitura, cada uma com nova tentativa; aplicação com `date` anterior a um dos fins de mês; todos os depósitos emitidos depois do último fim de mês e nenhum com emissão, os dois sem consultar o Banco Central; primeiro saldo lido há mais de 12 meses, sem datas a calcular.

## Paralelismo

Sequencial após a 003d, a 005b e a 005c. Pode rodar em paralelo com a 003e, a 004d e a 005e.
