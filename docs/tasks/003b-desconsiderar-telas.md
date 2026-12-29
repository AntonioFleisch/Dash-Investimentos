# 003b — Desconsiderar posições: telas

## Objetivo

O usuário desconsidera uma posição na página do ativo, vê na Carteira o que está desconsiderado e pode desfazer nos dois lugares.

## Contexto e decisões relevantes

- docs/decisions.md, 2026-12-29: posição desconsiderada.
- docs/tasks/003a-desconsiderar-dados.md: a coluna `desconsiderado` e a lista `desconsideradas`. Esta task só começa depois do merge dela.

## Guias a ler antes de começar

- docs/agents/seguranca.md
- docs/agents/banco.md
- docs/agents/convencoes.md

## Arquivos permitidos

- src/lib/db/disregard-asset.ts (criar)
- src/app/(app)/ativos/actions.ts (criar)
- src/components/disregard-button.tsx (criar)
- src/app/(app)/ativos/[id]/page.tsx (alterar)
- src/app/(app)/carteira/page.tsx (alterar)
- src/app/(app)/page.tsx (alterar)
- tests/app/disregard-asset.test.ts (criar)

## Contrato

### Gravação

```ts
// src/lib/db/disregard-asset.ts
export function setAssetDisregarded(
  db: Db, portfolioId: PortfolioId, assetId: string, disregarded: boolean,
): Promise<boolean>; // false se o ativo não existe nessa carteira
```

Altera só `desconsiderado`, filtrando por carteira e id.

### Server Action

`setDisregarded(assetId: string, disregarded: boolean): Promise<ActionResult>`, no padrão de src/app/(app)/conexoes/price-actions.ts:

1. `requireSession()` primeiro.
2. Na carteira demo: "Disponível na carteira pessoal.".
3. Valida os dois argumentos com zod (`z.uuid()` e `z.boolean()`): a chamada vem do navegador. Argumento inválido ou ativo inexistente: "Ativo não encontrado.".
4. Grava com `runOperation` e chama `revalidatePath("/", "layout")`.
5. Sucesso: "Posição desconsiderada." ou "Posição de volta ao patrimônio.".

### Botão

`DisregardButton`, componente de cliente, com `useReady` e `useTransition`, como `PriceForm`. Texto "Desconsiderar" ou "Voltar a considerar", e "Salvando…" durante o envio. Sem janela de confirmação, porque a ação se desfaz com um clique. O erro aparece ao lado, com `role="alert"`. Não aparece na carteira demo.

### Página do ativo

- As posições saem de `posicoes` e `desconsideradas` juntas: a página de um ativo desconsiderado continua mostrando o valor.
- Botão junto do título da página.
- Se desconsiderado, um aviso acima dos detalhes: "Desconsiderada: fora do patrimônio, dos gráficos e dos percentuais. Os dados continuam sendo atualizados."

### Carteira

- Depois da tabela, uma seção "Desconsideradas", só quando houver alguma, com nome (link para o ativo), instituição, valor e o botão "Voltar a considerar". Texto da seção: "Não entram no patrimônio, nos gráficos nem nos percentuais."
- Ela não segue os filtros nem mostra percentual ou total.
- Aparece também quando não sobra nenhuma posição considerada. Nesse caso, no lugar de `EmptyPortfolio`, a página diz "Todas as posições estão desconsideradas."

### Visão geral

- Sob o patrimônio, quando houver: "1 posição desconsiderada" ou "N posições desconsideradas", com link para `/carteira`.
- Se tudo estiver desconsiderado (`firstDataDate` nulo, com alguma em `desconsideradas`), a mesma frase da Carteira no lugar de `EmptyPortfolio`.

Movimentações e a exportação em CSV não mudam: continuam mostrando tudo.

## Fora de escopo

- Mudar o cálculo, o schema ou os tipos.
- Caixinhas do Nubank (003c).

## Critérios de aceite

- [ ] Desconsiderar tira a posição da tabela, do patrimônio e da alocação, e a mostra em "Desconsideradas". Voltar a considerar desfaz tudo.
- [ ] Sem sessão, a action redireciona antes de ler ou gravar.
- [ ] O id de um ativo de outra carteira não altera nada e devolve "Ativo não encontrado.".
- [ ] A página do ativo desconsiderado mostra o valor, o aviso e o botão para desfazer.
- [ ] A carteira demo não mostra o botão, e a action recusa a chamada.
- [ ] A 375 px, nos temas claro e escuro, nada sai da tela.
- [ ] Nenhum percentual de rentabilidade foi criado.

## Testes obrigatórios

- Action: sem sessão, demo, argumento inválido, ativo de outra carteira, sucesso nos dois sentidos com `revalidatePath`.
- Telas: Carteira, Visão geral e página do ativo com uma posição desconsiderada; Carteira e Visão geral com todas; demo sem botão.

## Paralelismo

Sequencial após a 003a.
