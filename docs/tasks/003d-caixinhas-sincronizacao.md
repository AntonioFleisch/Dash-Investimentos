# 003d — Caixinhas: sincronização por depósito

## Objetivo

Sincronizar o Nubank passa a gravar cada depósito com o saldo dele, em vez da soma por remuneração. Sem caixinha indicada, a Carteira continua igual.

## Contexto e decisões relevantes

- docs/decisions.md, 2026-12-28 (RDB do Nubank) e 2026-12-29 (caixinhas).
- docs/tasks/002g-nubank-open-finance.md: o que a Pluggy devolve e como cada aplicação é identificada.
- docs/tasks/003c-caixinhas-dados.md: `depositos` no lote e a montagem das linhas. Esta task só começa depois do merge dela.
- **Não use as chaves `PLUGGY_*` do `.env.local` nem chame a Pluggy**: os dados são reais. A conferência com a conexão real é feita pelo Claude Code, na revisão.

## Guias a ler antes de começar

- docs/agents/dominio.md
- docs/agents/seguranca.md
- docs/agents/convencoes.md

## Arquivos permitidos

- src/lib/connectors/pluggy-client.ts (alterar, só `amountOriginal`)
- src/lib/connectors/nubank-batch.ts (alterar)
- src/lib/connectors/pluggy.ts (alterar)
- tests/connectors/nubank-batch.test.ts e tests/connectors/pluggy.test.ts (acrescentar casos; alterar só o que está em "Testes existentes que mudam")

## Contrato

### Leitura

`PluggyInvestment` ganha `amountOriginal`, opcional: o que resta do valor aplicado depois de resgates parciais. No depósito já resgatado, ele vem zero.

**Ele chega com restos de ponto flutuante, com até 14 casas decimais.** A validação aceita qualquer número, e o que estiver fora de zero a 1e18 vale como ausente: depois de resgates parciais, o resto pode ficar um pouco abaixo de zero. Com a validação de `balance`, um único depósito assim derrubaria a leitura inteira. Como os outros valores, é lido pelo texto original, sem passar por number.

### Conversão

```ts
export interface KnownDeposit {
  id: string;
  emissao: IsoDate | null;
  caixinhaId: string | null;
  ativo: ImportedAsset; // a linha sem caixinha
}

export function nubankBatch(
  investments: PluggyInvestment[], known: KnownDeposit[], today: IsoDate,
): { lote: ImportBatch; avisos: string[] };
```

O filtro de aplicações, `assetFor`, `sourceRef` e os avisos não mudam. Muda o que sai no lote:

- **`depositos`**, um por aplicação que entra:

  | Campo | Valor |
  | --- | --- |
  | `chave` | o `id` da Pluggy |
  | `ativo` | a linha que `assetFor` já monta. Se a leitura veio sem índice e sem taxa, e o depósito é conhecido, a linha gravada: o resgatado pode perder esses dados |
  | `emissao` | o dia de `issueDate` em São Paulo; sem ela, o dia do primeiro `BUY`; senão, nulo |
  | `aplicado` | a soma dos `BUY`; sem nenhum, `amountOriginal` arredondado a centavos; se ele falta ou o arredondado é zero, nulo |
  | `caixinhaId` | nulo, fora o caso de "Conexão refeita" |

- **`transacoes`** ganham `deposito`.
- **`posicoes`**: uma por depósito, com `deposito`, o `balance` dele e a data mais recente da leitura, inclusive quando é zero. Um depósito conhecido que não veio na leitura entra só aqui, com zero, porque a lista da Pluggy é completa.
- **`ativos`**: as linhas citadas por `depositos` e `posicoes`.

### Conexão refeita

Se o usuário refizer a conexão na Pluggy, todos os ids mudam. Um depósito que não está em `known` recebe a caixinha dos conhecidos que sumiram da leitura e têm a mesma linha e a mesma emissão, desde que todos eles estejam na mesma caixinha. Na dúvida, fica sem caixinha.

### Conector

`sync` busca em `deposits` os depósitos da carteira, cada um com a linha sem caixinha, no lugar da busca atual em `assets`.

### Efeito na primeira sincronização

Os saldos do Nubank gravados antes desta task são apagados, porque somavam os depósitos (regra 5 das linhas, na 003c). Até a 005d, esses dias aparecem como parciais no gráfico. Ela calcula só os fins de mês, e esses dias passam a repetir o último.

### Testes existentes que mudam

| Teste | Mudança |
| --- | --- |
| nubank-batch, "separa CDB por emissor e vencimento…" | os saldos passam a ser um por depósito: `["10", "10", "10"]` |
| nubank-batch, "zera o grupo ausente…" | `known` passa a ser um depósito. Confere que o ausente vale zero e que o resgatado sem dados continua na linha gravada |
| pluggy, "lê páginas nas duas listas…" | sai a exigência de o banco não ter os ids: agora `deposits` os guarda. Eles continuam fora de `sync_runs`, e a busca por `fictici` e `corpo-privado` fica |
| pluggy, "preserva o banco na falha…" | `state()` inclui `deposits` e `deposit_balances`. Nos casos de `balance` nulo e de id inválido, os lançamentos dessas aplicações passam a ter resposta vazia. Hoje o teste passa só porque o pedido seguinte não existe, mesmo sem a validação |

## Fora de escopo

- `amount`, saldos passados e CDI (005d). Telas (003e). Schema, `persistBatch` e as linhas (003c).
- Avisar na sincronização sobre depósito sem caixinha: a tela mostra isso na hora (003e).

## Critérios de aceite

- [ ] Sem caixinha, a Carteira tem as mesmas linhas e valores de antes desta task, e a soma é a dos `balance`.
- [ ] Sincronizar de novo, com a lista em outra ordem, não cria movimentação.
- [ ] Num banco com movimentações gravadas antes desta task, a primeira sincronização liga ao depósito todas as que vêm na leitura e não cria nenhuma.
- [ ] Com todos os ids trocados, nada duplica, a soma não muda, e a caixinha se mantém quando não há dúvida.
- [ ] Um `amountOriginal` com 14 casas não impede a leitura, e o valor aplicado aparece com centavos.
- [ ] Um depósito em caixinha, depois de resgatado, continua na caixinha.
- [ ] Os ids da Pluggy não aparecem em aviso, erro, log nem em `sync_runs`. Chaves e código da conexão não aparecem em lugar nenhum.
- [ ] `pnpm lint; pnpm typecheck; pnpm test` passam.

## Testes obrigatórios

Com dados fictícios e `fetch` simulado, que devolve texto JSON.

- **nubank-batch**: cada linha da tabela de `depositos`, com `amountOriginal` de resto positivo e negativo perto de zero; dois depósitos iguais; conhecido ausente; conexão refeita com uma candidata, com duas na mesma caixinha e com duas em caixinhas diferentes.
- **pluggy**, com PGlite e `runConnector`: os seis primeiros critérios. As caixinhas são gravadas direto no banco pelo teste.

## Paralelismo

Sequencial após a 003c. Pode rodar em paralelo com a 003e, a 004d e a 005e: nenhum arquivo em comum. A 005d depende do merge desta.
