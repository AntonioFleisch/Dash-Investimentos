# 005 — Histórico do patrimônio

## Objetivo

Completar os meses passados do gráfico "Evolução do patrimônio", que hoje só tem o ponto das leituras mais recentes.

## Por que faltam meses

O gráfico já tem um ponto por mês, mas só desenha o mês em que o app sabe o valor de alguma posição. As movimentações antigas estão importadas. Falta quanto cada posição valia.

| Aplicação | O que preenche o passado | Código novo |
| --- | --- | --- |
| Tesouro Direto | "Atualizar preços", que já baixa o histórico desde a primeira compra | nenhum |
| Ações, FIIs, ETFs e BDRs | Um extrato de Posição da B3 por mês | enviar vários de uma vez (005a) |
| RDB do Nubank | Cálculo a partir dos depósitos, dos resgates e do CDI | 005b a 005e |

## O que se sabe das fontes

Conferido em 2026-12-29, com arquivos e conexão reais:

- Extratos mensais de Posição são lidos pela importação atual sem mudança. Com um por mês, todos os meses das aplicações da B3 ficam completos.
- A Pluggy informa o saldo bruto de hoje de cada depósito, a data de emissão, o percentual do CDI e os resgates dos últimos 12 meses. Não informa saldo de datas passadas.
- O CDI diário é público, na série 12 do SGS do Banco Central, em percentual ao dia, como texto.
- Partindo do saldo bruto de hoje e voltando no tempo pelo CDI, o valor no dia da aplicação bateu com o valor aplicado, com diferença máxima de 0,05%. O líquido calculado para hoje bateu com o informado, com diferença máxima de 0,004%.

## Tasks

| Task | Conteúdo | Quando |
| --- | --- | --- |
| [005a](005a-envio-de-varios-extratos.md) | Enviar vários extratos, com a data tirada do nome | já |
| [005b](005b-calculo-do-rdb.md) | Leitura do CDI e cálculo do saldo de um depósito numa data | já, em paralelo com a 005a |
| [005c](005c-saldo-estimado-dados.md) | Coluna `estimado`, migration e avaliação | depois do merge da 004a |
| [005d](005d-historico-do-nubank.md) | Gerar os saldos passados ao sincronizar | depois dos merges da 005b, da 005c e da 003d |
| [005e](005e-saldo-estimado-telas.md) | Mostrar o que é estimado | depois do merge da 005c, em paralelo com a 005d |

A 005d espera a [003d](003d-caixinhas-sincronizacao.md) porque o cálculo é feito uma vez só e grava o saldo de cada depósito, que é o que permite separar as caixinhas também nos meses passados.

Nenhuma delas altera arquivo da 004b, da 004c ou da 004d.

## Limite conhecido

O cálculo do RDB cobre os 12 meses anteriores à leitura. Antes disso faltam os resgates, e o saldo sairia menor do que foi. O gráfico pode mostrar um degrau no primeiro mês calculado.

## Critérios de aceite da 005

- [ ] O usuário escolhe 12 arquivos chamados `jan24.xlsx` a `dez24.xlsx`, vê as datas preenchidas e envia todos com um clique.
- [ ] Depois disso e de sincronizar o Nubank, os últimos 12 meses do gráfico têm valor.
- [ ] O que foi calculado aparece como estimado, e nunca substitui um saldo lido.
