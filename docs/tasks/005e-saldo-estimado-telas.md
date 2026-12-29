# 005e — Saldo estimado: telas

## Objetivo

Dizer no gráfico da Visão geral e no histórico da aplicação quando um valor foi calculado, e não lido.

## Contexto e decisões relevantes

- docs/decisions.md, 2026-12-29: os saldos passados do RDB são calculados pelo CDI e marcados como estimados.
- docs/tasks/005c-saldo-estimado-dados.md: `patrimonyPoint` devolve `estimado`, e `Snapshot` tem `estimado`. Esta task só começa depois do merge dela.

## Guias a ler antes de começar

- docs/agents/dominio.md
- docs/agents/convencoes.md

## Arquivos permitidos

- src/app/(app)/page.tsx (alterar)
- src/components/charts.tsx (alterar — só `HistoryChart`)
- src/app/(app)/ativos/[id]/history.tsx (alterar)
- tests/app/estimated-balance.test.ts (criar)

## Contrato

### Visão geral

- A dica do ponto mostra "Avaliação parcial", "Saldo estimado" ou "Avaliação parcial, com saldo estimado".
- Só o ponto parcial tem o marcador colorido, no gráfico e na dica, como hoje. O estimado aparece na dica e numa nota sob o gráfico, quando houver algum no período: "Alguns meses usam saldos do Nubank calculados pelo CDI."
- A legenda "Avaliação parcial" continua só quando houver ponto parcial.
- "Variação no mês" e "Em 12 meses" não mudam.

### Página da aplicação

No painel "Saldos informados", quando houver saldo estimado, uma nota sob o gráfico: "Os saldos até 28/02/2026 foram calculados pelo CDI, já sem impostos.", com a data do último estimado. Se um saldo lido vencer o empate na mesma data, aquele dia não conta como estimado.

## Fora de escopo

- Calcular ou gravar saldos, e mudar a avaliação.
- Carteira, Instituições, Movimentações e CSV: usam a data de hoje, que não tem saldo estimado.

## Critérios de aceite

- [ ] Um mês com saldo estimado mostra o valor, a dica e a nota. Sem nenhum estimado, as duas telas ficam iguais às de hoje.
- [ ] Um mês parcial e estimado mostra os dois avisos.
- [ ] Nenhuma tela chama de "informado" um saldo calculado sem a nota ao lado.
- [ ] A 375 px, nos temas claro e escuro, nada sai da tela.

## Testes obrigatórios

- Visão geral: só estimado, só parcial, os dois e nenhum.
- Página da aplicação: com e sem estimado, e lido na mesma data do estimado.

## Paralelismo

Sequencial após a 005c. Pode rodar em paralelo com a 005d e a 004d: nenhum arquivo em comum.
