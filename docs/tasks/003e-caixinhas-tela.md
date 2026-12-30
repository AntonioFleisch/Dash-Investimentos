# 003e — Caixinhas: tela

## Objetivo

O usuário cria as caixinhas, diz em qual delas está cada depósito do Nubank e vê o saldo de cada uma.

## Contexto e decisões relevantes

- docs/decisions.md, 2026-12-29: caixinhas indicadas pelo usuário e posição desconsiderada.
- docs/tasks/003c-caixinhas-dados.md: as tabelas, `rebuildDepositLines` e `depositLineSourceId`. Esta task só começa depois do merge dela.
- Quem preenche `deposits` é a sincronização, na 003d. Antes dela, a tela mostra o estado sem depósitos. Os testes gravam os depósitos com `persistBatch`.
- Como a pessoa usa: com o app do Nubank aberto numa caixinha, ela procura aqui os depósitos pela data e pelo valor, marca e move. A data é a do dia em que o dinheiro foi guardado.

## Guias a ler antes de começar

- docs/agents/dominio.md
- docs/agents/seguranca.md
- docs/agents/convencoes.md

## Arquivos permitidos

- src/lib/db/box-queries.ts (criar)
- src/app/(app)/conexoes/caixinhas/page.tsx, actions.ts e board.tsx (criar)
- src/app/(app)/conexoes/page.tsx (alterar, só o cartão do Nubank)
- src/components/navigation.tsx (alterar, só para marcar Conexões também nas páginas abaixo dela, como já acontece com Lançamentos)
- tests/app/boxes.test.ts (criar)

## Contrato

### Consultas e gravação

```ts
// src/lib/db/box-queries.ts
export interface BoxOverview {
  leitura: IsoDate | null; // a data mais recente em deposit_balances
  caixinhas: { id: string; nome: string }[];
  linhas: { assetId: string; remuneracao: string; caixinhaId: string | null; desconsiderado: boolean }[];
  depositos: {
    id: string; caixinhaId: string | null; remuneracao: string;
    emissao: IsoDate | null; aplicado: DecimalString | null; saldo: DecimalString;
  }[];
}

export function getBoxOverview(db: Db, portfolioId: PortfolioId): Promise<BoxOverview>;
export function getBoxSummary(db: Db, portfolioId: PortfolioId): Promise<{ depositos: number; semCaixinha: number }>;
export function saveBox(db: Db, portfolioId: PortfolioId, nome: string, id?: string): Promise<void>;
export function deleteBox(db: Db, portfolioId: PortfolioId, id: string): Promise<void>;
export function moveDeposits(
  db: Db, portfolioId: PortfolioId, depositIds: string[], boxId: string | null,
): Promise<string | null>; // o nome da caixinha de destino; nulo em "Sem caixinha"
```

- `remuneracao` é o nome da linha sem caixinha, como "RDB Nubank 100% do CDI".
- Depósito com saldo é o que tem mais que zero na última leitura. Com zero, está resgatado.
- `linhas`: só as que têm algum depósito com saldo.
- `depositos`: todos, com o saldo da última leitura, do mais novo para o mais antigo e, no mesmo dia, do maior valor aplicado para o menor. Sem emissão, no fim.
- `semCaixinha`: depósitos com saldo e sem caixinha. É zero enquanto não existir nenhuma caixinha.
- As consultas começam com `requireSession()`.
- As três gravações rodam numa transação que primeiro bloqueia a carteira em `portfolios`, como `persistBatch`. `moveDeposits` e a mudança de nome terminam com `rebuildDepositLines`.
- `moveDeposits` é tudo ou nada: se um depósito ou a caixinha não existe na carteira, nada muda.
- `deleteBox` só apaga caixinha sem nenhum depósito, nem resgatado, e apaga junto as linhas dela em `assets`. Se uma delas ainda tem saldo ou movimentação, que só podem ser lançados à mão, recusa.
- Recusas usam `ManualError`, que `runOperation` já transforma em mensagem.

### Server Actions

Três, no padrão de src/app/(app)/ativos/actions.ts, com `FormData`: `requireSession()` primeiro, depois a recusa da carteira demo, a validação com zod, a gravação com `runOperation` e `revalidatePath("/", "layout")`.

| Situação | Mensagem |
| --- | --- |
| Carteira demo | Disponível na carteira pessoal. |
| Nome vazio ou com mais de 40 caracteres, sem contar espaços nas pontas | Dê um nome de até 40 caracteres. |
| Nome repetido | Já existe uma caixinha com esse nome. |
| Criou, renomeou ou excluiu | Caixinha criada. / Caixinha renomeada. / Caixinha excluída. |
| Excluir com depósitos | Esta caixinha tem depósitos. Mova todos antes de excluir. |
| Excluir com lançamentos à mão | Exclua antes os lançamentos desta conta/aplicação. |
| Nenhum depósito marcado | Marque ao menos um depósito. |
| Moveu para uma caixinha | 1 depósito movido para Viagem. / 3 depósitos movidos para Viagem. |
| Moveu para "Sem caixinha" | 1 depósito ficou sem caixinha. / 3 depósitos ficaram sem caixinha. |
| Caixinha ou depósito que não existe na carteira | Caixinha não encontrada. / Depósito não encontrado. |

### Conexões

No cartão do Nubank, quando há depósitos no banco, um link com aparência de botão, "Caixinhas", para `/conexoes/caixinhas`. Se `semCaixinha` for maior que zero, um aviso ao lado: "1 depósito sem caixinha" ou "3 depósitos sem caixinha".

### Página

```text
Caixinhas do Nubank                         Referência em 29/12/2026

┌───────────────────────────────────────────────────────────────────┐
│ O Nubank não informa em qual caixinha está cada depósito. Crie as │
│ caixinhas, marque os depósitos e mova. É uma vez por depósito: os │
│ resgates vão junto.                                               │
│ Nome da caixinha                                                  │
│ [ Viagem                        ]  [Criar caixinha]               │
└───────────────────────────────────────────────────────────────────┘
┌───────────────────────────────────────────────────────────────────┐
│ Sem caixinha                                          R$ 1.530,00 │
│ RDB Nubank 100% do CDI                             [Desconsiderar]│
│ [ ] Marcar os 2                                                   │
│ [ ] 12/02/2026                                          R$ 510,00 │
│     R$ 500,00 aplicados                                           │
│ [x] 05/01/2026                                        R$ 1.020,00 │
│     R$ 1.000,00 aplicados                                         │
│ > 3 já resgatados                                                 │
└───────────────────────────────────────────────────────────────────┘
┌───────────────────────────────────────────────────────────────────┐
│ Viagem  [Renomear]                                                │
│ Nenhum depósito ainda.                         [Excluir caixinha] │
└───────────────────────────────────────────────────────────────────┘

  1 depósito marcado    Mover para [ Viagem ▾ ]  [Mover]
```

- **Ordem das seções**: "Sem caixinha" primeiro, se tiver algum depósito, e depois as caixinhas por nome, em pt-BR.
- **Cabeçalho da seção**: nome, soma dos saldos de hoje e uma linha por item de `linhas`, com `DisregardButton`. Se a linha está desconsiderada, "Fora do patrimônio" ao lado do nome dela.
- **Depósito com saldo**: a linha inteira é o rótulo da caixa de marcar. Data, valor aplicado e, à direita, o saldo. Se a seção tem mais de uma remuneração, ela aparece junto do valor aplicado. Sem emissão, "Sem data"; sem valor aplicado, "Valor aplicado não informado".
- **Resgatados**: dentro de `<details>`, fechado, com a frase "Só mudam os meses passados do gráfico e as movimentações." e as mesmas linhas, com "Resgatado" no lugar do saldo.
- **Marcar todos**: uma caixa no alto de cada lista, "Marcar os 12", só para aquela lista.
- **Barra de mover**: presa ao pé da tela enquanto houver depósito marcado, com a contagem, o destino (as caixinhas e "Sem caixinha") e o botão. Depois de mover, as marcas saem, e a barra mostra o resultado com `role="status"` até a próxima marca. O destino escolhido continua.
- **Renomear** troca o título por um campo com "Salvar" e "Cancelar". **Excluir** só aparece na caixinha sem nenhum depósito e não pede confirmação.
- **Sem nenhuma caixinha**, os depósitos aparecem sem as caixas de marcar.
- **Sem depósitos**: "Nenhum depósito do Nubank ainda. Sincronize em Conexões.", com link. Na demo: "Disponível na carteira pessoal." Nos dois casos, o cabeçalho é só o título, sem a data.

A tela usa o que o app já tem: os componentes `PageHeader`, `Button` e `DisregardButton`, e as classes `panel`, `control` e `warning` de src/app/globals.css. Os totais são somados no servidor, em decimal, e chegam prontos ao componente de cliente. Os formulários seguem a regra de `onSubmit` + `startTransition` e ficam desabilitados até `useReady`.

## Fora de escopo

- Adivinhar a caixinha, ter caixinha padrão para depósito novo e dividir um depósito entre duas.
- Mudar a Carteira, a página da aplicação ou as movimentações: elas já mostram o nome da linha.
- Schema, `persistBatch`, a montagem das linhas (003c) e a leitura da Pluggy (003d).

## Critérios de aceite

- [ ] Mover um depósito muda a linha dele na Carteira e nas Movimentações, e a soma do patrimônio com as desconsideradas não muda.
- [ ] Desconsiderar a linha de uma caixinha não muda a outra de mesma taxa.
- [ ] Sem sessão, as três actions redirecionam antes de ler ou gravar.
- [ ] Um depósito ou uma caixinha de outra carteira, ou que não existe, não muda nada, mesmo junto de outros válidos.
- [ ] A carteira demo não lista depósitos, e as actions recusam a chamada.
- [ ] Dá para marcar, escolher o destino e mover só com o teclado, com o foco sempre visível.
- [ ] A 375 px, nos temas claro e escuro, nada sai da tela, e a barra não cobre a última linha da lista.
- [ ] Nenhum percentual de rentabilidade foi criado.
- [ ] `pnpm lint; pnpm typecheck; pnpm test` e o build passam.

## Testes obrigatórios

Com PGlite e dados fictícios.

- **Actions**: sem sessão, demo, cada mensagem da tabela e `revalidatePath` só no sucesso.
- **Consultas**: ordem dos depósitos, soma por seção, resgatado, depósito sem emissão, `semCaixinha` com e sem caixinha criada.
- **Página**: sem depósitos, sem caixinha, com duas caixinhas e resgatados, linha desconsiderada e demo.
- **Conexões**: o link e o aviso, com zero, um e vários depósitos sem caixinha.
- No PR, descrever a conferência da tela em 375 px, nos temas claro e escuro.

## Paralelismo

Sequencial após a 003c. Pode rodar em paralelo com a 003d, a 004d, a 005d e a 005e: nenhum arquivo em comum. O merge pode vir antes ou depois do da 003d.
