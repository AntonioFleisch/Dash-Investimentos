# 005b — RDB: CDI e saldo numa data passada

## Objetivo

Ler o CDI diário do Banco Central e calcular quanto um depósito em RDB valia, já sem impostos, numa data passada. Nada é gravado nem mostrado nesta task.

## Contexto e decisões relevantes

- docs/decisions.md, 2026-12-28: o saldo do RDB é o líquido. 2026-12-29: os saldos passados do RDB são calculados pelo CDI e marcados como estimados.
- Visão do conjunto: docs/tasks/005-historico-do-patrimonio.md. A fórmula abaixo foi testada com a conexão real.
- **Não use as chaves `PLUGGY_*` do `.env.local` nem chame a Pluggy.** Os testes simulam o `fetch`, também o do Banco Central.

## Guias a ler antes de começar

- docs/agents/dominio.md
- docs/agents/convencoes.md

## Arquivos permitidos

- src/lib/domain/rdb-history.ts (criar)
- src/lib/market/cdi.ts (criar)
- tests/domain/rdb-history.test.ts (criar)
- tests/market/cdi.test.ts (criar)

## Contrato

### Leitura do CDI

```ts
// src/lib/market/cdi.ts
export function readCdi(desde: IsoDate, ate: IsoDate): Promise<CdiRate[]>;
```

`GET https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados?formato=json&dataInicial=23/12/2026&dataFinal=28/12/2026`

```json
[{"data":"23/12/2026","valor":"0.050788"},{"data":"24/12/2026","valor":"0.050788"},{"data":"28/12/2026","valor":"0.050788"}]
```

- `valor` é texto, em percentual ao dia. Só há dias úteis. Sem dias no período, a resposta é 404.
- `cache: "no-store"`, `redirect: "error"` e limite de 10 s. Nenhum dado do usuário vai no pedido além das datas.
- Validar com zod: data real em dd/mm/aaaa, em ordem crescente e sem repetir, e valor no formato `\d+(\.\d+)?`, menor que 1.
- Qualquer falha lança erro sem o corpo da resposta. A série aceita no máximo 10 anos por pedido: período maior também é erro.

### Saldo de um depósito

```ts
// src/lib/domain/rdb-history.ts
export interface CdiRate { data: IsoDate; taxa: DecimalString }

export interface RdbDeposit {
  data: IsoDate;                      // dia do saldo informado
  bruto: DecimalString;               // saldo bruto nesse dia
  emissao: IsoDate | null;
  percentualCdi: DecimalString | null; // "100" ou "107.5"
  aplicacoes: { data: IsoDate; valor: DecimalString }[];
  resgates: { data: IsoDate; valor: DecimalString }[]; // valores brutos
}

export function depositBalance(
  deposito: RdbDeposit, cdi: CdiRate[], data: IsoDate,
): DecimalString | null; // null quando não dá para calcular
```

`fator(a, b)` é o produto de `1 + taxa/100 × percentualCdi/100` nos dias de CDI com `a <= dia < b`. O dia `b` não entra: a taxa de um dia rende até o dia útil seguinte.

Para uma `data` até `deposito.data`:

1. Antes da `emissao`: `"0"`.
2. Se `bruto` é zero e nenhum resgate é posterior a `data`: `"0"`, mesmo sem emissão ou taxa.
3. Sem `emissao`, sem `percentualCdi` ou sem CDI suficiente: `null`. É suficiente quando o primeiro dia da série não passa de 5 dias depois da emissão e o último não fica a mais de 5 dias antes de `deposito.data`.
4. **Bruto na data** = `bruto ÷ fator(data, deposito.data)` + soma, para cada resgate posterior a `data`, de `valor ÷ fator(data, dia do resgate)`. O resgate do próprio dia já saiu.
5. **Lucro** = bruto na data − bruto na data ÷ `fator(emissao, data)`.
6. **IOF** = lucro × percentual da tabela, pelos dias corridos desde a emissão. A partir de 30 dias, zero.
7. **Imposto de renda** = (lucro − IOF) × 22,5% até 180 dias, 20% até 360, 17,5% até 720 e 15% depois.
8. **Líquido** = bruto na data − IOF − imposto, arredondado para centavos só aqui.

IOF, do dia 1 ao 29, em %: 96, 93, 90, 86, 83, 80, 76, 73, 70, 66, 63, 60, 56, 53, 50, 46, 43, 40, 36, 33, 30, 26, 23, 20, 16, 13, 10, 6, 3.

**Conferência.** Quando há `aplicacoes`, o bruto calculado na emissão, somando também os resgates do próprio dia, tem de ficar a até 0,5% da soma delas. Fora disso, o resultado é `null` em todas as datas em que haveria cálculo: a taxa ou os lançamentos não explicam o saldo.

`data` depois de `deposito.data` lança erro.

## Fora de escopo

- Agrupar depósitos, escolher datas e gravar (005d).
- Outros índices: RDB prefixado, Selic ou IPCA fica com `null`.
- Tesouro e CDB de outros bancos importados da B3.

## Critérios de aceite

- [ ] Nenhuma conta passa por number, inclusive as da resposta do Banco Central.
- [ ] Um depósito fictício montado para a frente, com aplicação, dois resgates parciais e CDI variável, volta aos mesmos saldos em todas as datas, com diferença de até um centavo.
- [ ] Os limites de prazo dos impostos caem no dia certo.
- [ ] Nenhum arquivo fora dos quatro da lista foi alterado.

## Testes obrigatórios

- Saldo: antes, no dia e depois da emissão; resgate parcial antes, no dia e depois da data; resgatado por inteiro; resgatado sem taxa nem emissão, antes e depois do último resgate; 100% e 107,5% do CDI; fim de semana e feriado; dias 0, 1, 29, 30, 180, 181, 360, 361, 720 e 721.
- `null`: sem taxa, sem emissão, CDI curto no começo e no fim, conferência acima de 0,5%. Conferência com resgate no dia da aplicação.
- CDI: resposta válida; 404; HTML com 200; data repetida, fora de ordem e impossível; valor número, vazio, negativo e com vírgula; rede e tempo esgotado, sem log e sem o corpo no erro.

## Paralelismo

Pode rodar já, em paralelo com a 005a e com todas as da 004.
