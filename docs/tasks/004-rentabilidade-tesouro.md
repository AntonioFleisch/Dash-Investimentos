# 004 — Rentabilidade do Tesouro Direto

## Objetivo

Mostrar em cada título do Tesouro Direto três números: a taxa contratada, a taxa de hoje e o ganho até agora.

| Número | O que é | De onde vem |
| --- | --- | --- |
| Taxa contratada | O que o título paga se for levado até o vencimento, como "IPCA + 7,12% a.a." | Tabela do Tesouro no dia da compra (aproximada) ou digitada pelo usuário (exata) |
| Taxa de hoje | A taxa a que o mesmo título é negociado agora | Tabela do Tesouro, dia mais recente |
| Ganho até agora | Valor atual menos o custo do que ainda está na carteira, em R$ e em % | Movimentações e avaliação que o app já tem |

Os três aparecem na página do título. A Carteira mostra só a taxa contratada.

## O que se sabe da fonte

Conferido na tabela pública inteira em 2026-12-29 (180.218 linhas, a mesma que o app já baixa para os preços):

- As colunas "Taxa Compra Manha" e "Taxa Venda Manha" vêm sempre preenchidas, em % ao ano, com vírgula e duas casas.
- Há taxas negativas, e são legítimas.
- "0,00" é legítimo no Tesouro Selic. Só não é taxa quando o "PU Compra Manha" da mesma linha também é "0,00".
- O preço que o app usa acompanha a coluna de venda. Por isso a taxa de hoje é a de venda, e a contratada é a de compra.
- A tabela traz a taxa da manhã. A compra sai pela taxa do momento, que pode ser um pouco diferente. O extrato da B3 não informa a taxa.

## Tasks

| Task | Conteúdo | Quando |
| --- | --- | --- |
| [004a](004a-taxas-tesouro-dados.md) | Colunas, migration, tipos e gravação | já; pode rodar junto com a 003b |
| [004b](004b-taxas-tesouro-leitura.md) | Ler as taxas da tabela e completar os preços já gravados | depois do merge da 004a |
| [004c](004c-taxas-tesouro-calculo.md) | Cálculo dos três números, em funções puras | depois do merge da 004a, em paralelo com a 004b |
| [004d](004d-taxas-tesouro-telas.md) | Página do título, Carteira e edição da taxa exata | depois dos merges da 003b e da 004c |

## Critérios de aceite da 004

- [ ] Depois de "Atualizar preços", um título com compras importadas mostra os três números.
- [ ] A taxa exata digitada pelo usuário substitui a aproximada e continua lá depois de reimportar o extrato.
- [ ] Quando falta dado, a tela diz o que falta e não mostra um número errado.
- [ ] Nenhuma outra classe, nem a Visão geral, ganhou número de rentabilidade.
