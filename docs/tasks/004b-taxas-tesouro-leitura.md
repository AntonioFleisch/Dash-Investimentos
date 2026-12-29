# 004b — Rentabilidade do Tesouro: leitura das taxas

## Objetivo

"Atualizar preços" passa a gravar também as taxas de compra e de venda do Tesouro, inclusive nos dias cujo preço já estava gravado sem elas.

## Contexto e decisões relevantes

- docs/decisions.md, 2026-12-29: rentabilidade só no Tesouro Direto.
- docs/tasks/004-rentabilidade-tesouro.md: o que foi conferido na tabela.
- docs/tasks/004a-taxas-tesouro-dados.md: colunas e `savePrices`. Esta task só começa depois do merge dela.

## Guias a ler antes de começar

- docs/agents/dominio.md
- docs/agents/convencoes.md

## Arquivos permitidos

- src/lib/market/tesouro.ts (alterar)
- src/lib/market/update-prices.ts (alterar)
- tests/market/market-prices.test.ts (alterar o auxiliar `line` e as linhas esperadas, e acrescentar casos)

## Contrato

### Leitura do arquivo

`TreasuryPrice` ganha `taxaCompra: DecimalString | null` e `taxaVenda: DecimalString`.

As colunas 4 e 5 são "Taxa Compra Manha" e "Taxa Venda Manha"; a 6 é "PU Compra Manha".

- Formato das taxas: `-?\d{1,6},\d{2}`. Fora dele, o mesmo erro de formato inesperado que já vale para o preço.
- Trocar a vírgula por ponto. Nunca passar por number.
- `taxaCompra` é `null` só quando ela e o "PU Compra Manha" são "0,00": naquele dia não havia venda ao investidor. "0,00" com preço de compra é taxa legítima.
- `taxaVenda` é gravada como vem.

O filtro atual não muda: a linha só entra se o "PU Base Manha" for maior que zero.

### Preços já gravados sem taxa

Hoje a atualização continua do último preço e pula o título que já está em dia. Os preços gravados antes desta task ficariam sem taxa para sempre.

- `listTargets` informa se o título tem algum preço de fonte `tesouro` com `taxaVenda` nula.
- Se tiver, a leitura recomeça de 10 dias antes do primeiro lançamento, como na primeira vez, mesmo que o último preço seja de ontem ou de hoje.
- Se o download parar no limite de tempo, as linhas mais antigas continuam sem taxa, e a próxima atualização tenta de novo. O aviso de histórico incompleto já existe e basta.

As linhas gravadas levam `taxaCompra` e `taxaVenda`. As da brapi não mudam.

## Fora de escopo

- Mudar o limite de 40 s, a origem do arquivo ou os textos dos avisos.
- Calcular ou mostrar as taxas.

## Critérios de aceite

- [ ] Um preço novo do Tesouro é gravado com as duas taxas.
- [ ] Com preços antigos sem taxa e o último de ontem, a atualização baixa o arquivo e completa todos eles.
- [ ] Depois de completar, a atualização seguinte volta a pular o título, sem baixar o arquivo.
- [ ] Taxa negativa e taxa "0,00" com preço de compra são gravadas como vieram.
- [ ] Os testes que já existiam mudaram só no auxiliar `line` e nas linhas esperadas.

## Testes obrigatórios

- Leitura: taxas positivas, negativas e "0,00" com e sem preço de compra; taxa vazia, com ponto e com texto, que são recusadas.
- Atualização: os três casos de preço já gravado (sem taxa, parte sem taxa e completo), contando as chamadas à fonte; interrupção por tempo seguida de nova tentativa.

## Paralelismo

Pode rodar em paralelo com a 004c e a 003b. Sequencial após a 004a.
