# 004d — Rentabilidade do Tesouro: telas

## Objetivo

Mostrar os três números na página do título e a taxa contratada na Carteira, e deixar o usuário digitar a taxa exata de cada compra.

## Contexto e decisões relevantes

- docs/decisions.md, 2026-12-29: rentabilidade só no Tesouro Direto. Esta é a task dedicada de que fala a regra 6 do AGENTS.md, e só para essa classe.
- docs/tasks/004c-taxas-tesouro-calculo.md: `treasuryYield` e `formatTreasuryRate`.
- docs/tasks/003b-desconsiderar-telas.md: altera as mesmas páginas. Esta task só começa depois dos merges da 003b e da 004c.

## Guias a ler antes de começar

- docs/agents/dominio.md
- docs/agents/seguranca.md
- docs/agents/banco.md
- docs/agents/convencoes.md

## Arquivos permitidos

- src/lib/db/purchase-rate.ts (criar)
- src/app/(app)/ativos/rate-actions.ts (criar)
- src/app/(app)/ativos/[id]/treasury-panel.tsx (criar)
- src/app/(app)/ativos/[id]/rate-form.tsx (criar)
- src/app/(app)/ativos/[id]/page.tsx (alterar)
- src/app/(app)/carteira/page.tsx (alterar)
- src/components/position-row.tsx (alterar)
- README.md (alterar só a frase que diz que o app não calcula rentabilidade)
- tests/app/treasury-rate.test.ts (criar)

## Contrato

### Gravação

```ts
// src/lib/db/purchase-rate.ts
export function setPurchaseRate(
  db: Db, portfolioId: PortfolioId, transactionId: string, rate: DecimalString | null,
): Promise<boolean>; // false se não for uma compra de Tesouro dessa carteira
```

Altera só `taxaContratada` da movimentação, filtrando por carteira, id, tipo `compra` e classe `tesouro` do ativo.

### Server Action

`savePurchaseRate(transactionId: string, rate: string): Promise<ActionResult>`, no padrão de src/app/(app)/conexoes/price-actions.ts:

1. `requireSession()` primeiro.
2. Na carteira demo: "Disponível na carteira pessoal.".
3. Valida os dois argumentos com zod: a chamada vem do navegador. Id inválido ou compra inexistente: "Compra não encontrada.".
4. Texto vazio grava `null`, e a taxa volta a ser a aproximada. Os outros passam por `parseDecimalInput`, com até 6 casas e entre −50 e 50. Fora disso: "Informe a taxa em % ao ano, como 7,12.".
5. Grava com `runOperation` e chama `revalidatePath("/", "layout")`.
6. Sucesso: "Taxa salva." ou "Taxa removida.".

### Página do título

Só para a classe `tesouro`, uma seção "Rentabilidade" entre as posições e o histórico. Com o título em mais de uma conta, um bloco por conta, com o nome dela. Vale também para posição desconsiderada. Sem posição, a seção não aparece.

Os três números:

| Rótulo | Valor | Texto de apoio |
| --- | --- | --- |
| Taxa contratada | `formatTreasuryRate` da média, com "cerca de" antes se `aproximada` | "Média de N compras", se houver mais de uma |
| Taxa de hoje | `formatTreasuryRate` da taxa atual | A data dela |
| Ganho até agora | R$ e %, com "+" ou "-" | "Desde a compra, antes do imposto" |

Sem o dado, o valor é "Indisponível", e o apoio diz o motivo:

- Taxa contratada: "Falta a taxa de alguma compra." Com histórico incompleto, "As compras registradas não batem com a quantidade atual."
- Taxa de hoje: "Atualize os preços em Conexões.", com link. Na demo, "A carteira demo não tem taxa do dia."
- Ganho, `historico_incompleto`: "As compras registradas não batem com a quantidade atual."
- Ganho, `sem_valor_atual`: "Falta um valor atual da posição."

Abaixo deles, uma nota: "O preço do título sobe e desce com a taxa de hoje, e o ganho pode ficar negativo no caminho. A taxa contratada vale para quem leva o título até o vencimento." Se `temProventos`, acrescentar: "O ganho não inclui os juros já recebidos."

Depois, a lista das compras: data, valor, taxa e origem.

| `origem` | Texto |
| --- | --- |
| `informada` | "Informada por você" |
| `aplicacao` | "Cadastrada na aplicação" |
| `aproximada` | "Aproximada: taxa da manhã na tabela do Tesouro. A exata está no comprovante da compra." |
| `null` | "Sem taxa para esse dia" |

### Edição da taxa

`RateForm`, componente de cliente, em cada compra, com `useReady` e `useTransition`, como `PriceForm`. Botão "Informar taxa" ou "Alterar taxa", que abre um campo de texto (`inputMode="decimal"`), com "Salvar" e "Cancelar". O campo tem rótulo acessível com a data da compra, e já vem com a taxa informada, se houver. O resultado aparece ao lado, com `role="status"` ou `role="alert"`. Não aparece na demo.

A taxa chega ao componente como string e é exibida com vírgula. Nada passa por number.

### Carteira

`PositionRow` ganha `rate?: string`, mostrada em texto pequeno sob o nome do título. A página a calcula com `treasuryYield` só nas posições de Tesouro com `taxaMedia`, com "cerca de" se `aproximada`. Sem taxa, não mostra nada. Nenhum ganho nem percentual novo na Carteira.

## Fora de escopo

- Mudar o cálculo, o schema, os tipos ou a leitura das taxas.
- Visão geral, Movimentações, exportação em CSV e gráficos.
- Rentabilidade de outras classes ou da carteira inteira.

## Critérios de aceite

- [ ] A página de um título com compras e preços mostra os três números, e a de um RDB ou de uma ação não mostra a seção.
- [ ] Digitar a taxa exata tira o "cerca de" daquela compra e muda a média. Apagar volta à aproximada.
- [ ] Sem sessão, a action redireciona antes de ler ou gravar.
- [ ] O id de uma venda, de uma compra de outra classe ou de outra carteira não altera nada e devolve "Compra não encontrada.".
- [ ] Cada falta de dado mostra o próprio motivo, sem "R$ 0,00" nem "0,00%" no lugar.
- [ ] A Carteira mostra a taxa contratada só nos títulos do Tesouro, e nenhum ganho.
- [ ] A 375 px, nos temas claro e escuro, nada sai da tela.
- [ ] A Visão geral está igual.

## Testes obrigatórios

- Action: sem sessão, demo, id inválido, venda, compra de outra classe, compra de outra carteira, taxa ambígua ("7.125"), fora do limite, negativa, vazia e válida, com `revalidatePath`.
- Página do título: os três números; ganho negativo; cada motivo de falta; duas compras com origens diferentes; duas contas; título desconsiderado; demo sem edição; ação e RDB sem a seção.
- Carteira: título com taxa aproximada, com taxa exata e sem taxa.

## Paralelismo

Sequencial após a 003b e a 004c. Pode começar antes do merge da 004b, mas os números reais só aparecem depois dele.
