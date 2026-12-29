# 004c — Rentabilidade do Tesouro: cálculo

## Objetivo

Calcular a taxa contratada, a taxa de hoje e o ganho de uma posição do Tesouro Direto, em funções puras. Nenhuma tela muda nesta task.

## Contexto e decisões relevantes

- docs/decisions.md, 2026-12-29: rentabilidade só no Tesouro Direto.
- docs/tasks/004-rentabilidade-tesouro.md e docs/tasks/004a-taxas-tesouro-dados.md (tipos). Esta task só começa depois do merge da 004a.
- `averageCost`, em src/lib/domain/positions.ts, já define o custo médio do app: compras antes de vendas no mesmo dia, e a venda reduz o custo na proporção da quantidade vendida. As mesmas regras valem aqui.

## Guias a ler antes de começar

- docs/agents/dominio.md
- docs/agents/convencoes.md

## Arquivos permitidos

- src/lib/domain/treasury.ts (criar)
- tests/domain/treasury.test.ts (criar)

## Contrato

```ts
export interface TreasuryPurchase {
  transactionId: string;
  data: IsoDate;
  valor: DecimalString | null;   // valor da compra, sem descontar vendas
  taxa: DecimalString | null;    // % ao ano
  origem: "informada" | "aplicacao" | "aproximada" | null; // null quando não há taxa
}

export interface TreasuryYield {
  compras: TreasuryPurchase[];   // da mais recente para a mais antiga
  taxaMedia: DecimalString | null;
  aproximada: boolean;           // alguma taxa usada na média é aproximada
  taxaAtual: { valor: DecimalString; data: IsoDate } | null;
  custo: DecimalString | null;
  ganho: { valor: DecimalString; percentual: DecimalString } | null;
  motivo: "historico_incompleto" | "sem_valor_atual" | null; // por que não há ganho
  temProventos: boolean;
}

export function treasuryYield(
  ds: PortfolioDataset, position: PositionValuation, refDate: IsoDate,
): TreasuryYield;

export function formatTreasuryRate(
  taxa: DecimalString, asset: Pick<Asset, "nome" | "indexador">,
): string;
```

`position` é a de um ativo da classe `tesouro`, vinda de `valuePortfolio` na mesma data. Só contam movimentações da conta e do ativo dela, até `refDate`.

### Compras da posição atual

- `compras` traz as compras feitas depois da última vez em que a quantidade chegou a zero.
- Uma venda reduz todas as compras anteriores na mesma proporção.
- O histórico é completo quando todas as quantidades e valores estão preenchidos, não há `transferencia`, `evento_corporativo` nem `ajuste_manual`, nenhuma venda passa do que havia, e o que restou das compras é igual a `position.quantidade`.
- Com histórico incompleto, `compras` lista todas as compras até a data, e `custo` e `ganho` são `null`, com `motivo: "historico_incompleto"`.

### Taxa contratada de cada compra

A primeira que existir:

1. `informada`: `taxaContratada` da movimentação.
2. `aplicacao`: a cadastrada no ativo. É `taxaContratada` se o indexador for `prefixado`, e `spread` nos outros.
3. `aproximada`: `taxaCompra` do preço de fonte `tesouro` do dia da compra ou, sem ele, do dia anterior mais próximo, até 5 dias antes. Linha com `taxaCompra` nula não serve.

Zero e negativo são taxas válidas: compare com `null`, nunca por valor falso.

### Taxa média

- Média das taxas, ponderada pela parte de cada compra (valor mais taxas) que ainda está na carteira.
- `null` se faltar a taxa de uma das compras ou se o histórico for incompleto.
- Exceção: com histórico incompleto, se todas as compras tiverem origem `aplicacao`, a média é a taxa cadastrada.
- `aproximada` é `false` quando `taxaMedia` é `null`.

### Taxa de hoje

`taxaVenda` do preço de fonte `tesouro` mais recente até `refDate` que a tenha, com a data dele.

### Ganho

- `custo`: soma da parte das compras (valor mais taxas) que ainda está na carteira. Com histórico completo, é igual a `averageCost` × quantidade.
- `ganho.valor` = `position.valor` − `custo`. `ganho.percentual` = ganho ÷ custo × 100. Não é anualizado, e é antes do imposto.
- `motivo: "sem_valor_atual"` quando `position.valor` é `null` ou quando a posição tem o alerta `movimentacao_apos_saldo`. Nesse caso, o valor não inclui as últimas compras, e o ganho sairia errado.
- Se os dois motivos valerem, vence `historico_incompleto`. Custo zero conta como histórico incompleto.
- `temProventos`: há movimentação `provento` do ativo na conta. O ganho não a soma.

Sem arredondar: isso é da exibição.

### Texto da taxa

`formatTreasuryRate` usa duas casas e vírgula:

| Título | Exemplo |
| --- | --- |
| indexador `ipca` | `IPCA + 7,12% a.a.` |
| indexador `selic` | `Selic + 0,05% a.a.` |
| indexador `prefixado` | `12,30% a.a.` |
| nome com "IGPM" (qualquer indexador fora os três acima) | `IGP-M + 5,00% a.a.` |
| outros | `7,12% a.a. (indexador não informado)` |

Taxa negativa troca o sinal: `IPCA - 0,10% a.a.`. O sinal é o do número já arredondado, para nunca sair `IPCA - 0,00% a.a.`.

## Fora de escopo

- Telas, banco, leitura de fontes e mudanças em `valuePortfolio`.
- Rentabilidade anualizada, real (acima da inflação) ou depois do imposto.
- Outras classes de ativo.

## Critérios de aceite

- [ ] Nenhuma conta passa por number.
- [ ] Com histórico completo, `custo` é igual a `averageCost` × quantidade, com e sem venda parcial.
- [ ] Ganho negativo sai com o sinal, no valor e no percentual.
- [ ] Os dois motivos de falta de ganho são distinguidos, e nunca sai ganho calculado com histórico incompleto.
- [ ] Nenhum arquivo fora dos dois da lista foi alterado.

## Testes obrigatórios

- Taxa: as três origens e a prioridade entre elas; compra em dia sem preço; preço a 5 e a 6 dias; taxa zero e taxa negativa; `taxaCompra` nula no dia da compra.
- Média: duas compras de valores diferentes, conferida à mão; venda parcial entre duas compras; compra depois de zerar a posição, que não conta as antigas; uma compra sem taxa.
- Ganho: positivo, negativo, com taxas na compra; quantidade que não bate; transferência, ajuste e evento; posição sem valor; alerta `movimentacao_apos_saldo`; os dois motivos juntos.
- Taxa de hoje: o preço mais recente é de outra fonte ou não tem taxa; preço depois de `refDate`.
- Duas contas com o mesmo título: uma não interfere na outra.
- Texto: todas as linhas da tabela, negativo e negativo que arredonda para zero.

## Paralelismo

Pode rodar em paralelo com a 004b e a 003b. Sequencial após a 004a.
