# 002g — RDB do Nubank pelo Open Finance

## Objetivo
Trazer os RDBs do Nubank para a carteira Pessoal com o botão Sincronizar, em Conexões. O app lê, sem poder alterar nada, a cópia que a Pluggy recebe do Nubank pelo Open Finance.

## Contexto e decisões relevantes
- Spec-mãe: docs/tasks/002-fontes-reais.md. Decisões de 2026-12-28 em docs/decisions.md.
- Gravar, não duplicar, registrar a execução e mostrar avisos já existem (`runConnector` e `persistBatch`). Esta task lê, converte e liga o botão.
- O formato abaixo foi conferido numa conexão real em 2026-12-28. Um protótipo deste contrato, com a mesma conexão e banco em memória, fechou com o total da Pluggy e não duplicou nada na segunda leitura.
- **Não use as chaves `PLUGGY_*` do `.env.local` nem chame a Pluggy**: os dados são reais. Os testes simulam o `fetch` com dados fictícios. A conferência com a conexão real é feita pelo Claude Code, na revisão.

## Guias a ler antes de começar
- docs/agents/dominio.md
- docs/agents/banco.md
- docs/agents/seguranca.md
- docs/agents/convencoes.md

## Arquivos permitidos
- src/lib/connectors/pluggy-client.ts, nubank-batch.ts e pluggy.ts (criar)
- src/lib/connectors/registry.ts (alterar)
- src/lib/domain/types.ts (alterar — só `ConnectorId`)
- src/lib/domain/valuation.ts (alterar — só a seção 5)
- src/lib/db/schema.ts (alterar — só `connectors.tipo`)
- drizzle/0003_conector_nubank.sql e drizzle/meta (gerar)
- src/app/(app)/conexoes/actions.ts, page.tsx e forms.tsx (alterar — em forms.tsx, só `SyncForm`)
- .env.example e README.md (alterar)
- tests/connectors/pluggy.test.ts, tests/connectors/nubank-batch.test.ts e tests/db/connector-migration.test.ts (criar)
- tests/domain/valuation.test.ts, tests/app/conexoes-actions.test.ts e tests/app/connections-screens.test.ts (só acrescentar testes)
- tests/app/position-row.test.ts, tests/app/forms-ready.test.ts, tests/db/schema.test.ts e tests/db/queries.test.ts (alterar — só os quatro testes da seção 8)

## O que a Pluggy devolve
Base: `https://api.pluggy.ai`. Documentação: [autenticação](https://docs.pluggy.ai/en/docs/authentication.md), [estados da conexão](https://docs.pluggy.ai/en/docs/connections/item-lifecycle.md), [aplicações](https://docs.pluggy.ai/en/docs/products/investments.md) e [lançamentos](https://docs.pluggy.ai/en/docs/products/investment-transactions.md).

| Pedido | O que usar da resposta |
| --- | --- |
| `POST /auth`, com `{ clientId, clientSecret }` em JSON | `apiKey`, que vai no cabeçalho `X-API-KEY` dos outros pedidos |
| `GET /items/{id}` | `status` da conexão |
| `GET /v2/investments?itemId={id}` | `{ results, next }`, com as aplicações |
| `GET /v2/investments/{id}/transactions` | `{ results, next }`, com os lançamentos de uma aplicação |

- `next` é nulo na última página. Nas outras, é um texto que começa com `?`, pronto para colar no mesmo caminho.
- **Lista vazia não quer dizer saldo zero.** Para uma conexão que não existe, `/items/{id}` responde 400 ou 404, mas `/v2/investments` responde 200 com lista vazia. Quando a autorização vence, as listas também vêm vazias.
- A Pluggy atualiza a cópia uma vez por dia, e o app não consegue adiantar isso.

**Aplicação.** Cada depósito é uma, e as já resgatadas continuam na lista.

| Campo | Conteúdo |
| --- | --- |
| `id` | UUID. Muda se a conexão for refeita |
| `type`, `subtype` | `FIXED_INCOME` e `CDB`. Não existe subtipo RDB |
| `balance`, `currencyCode` | saldo líquido, já sem imposto de renda e IOF (0 se resgatada), e `BRL` |
| `date` | dia e hora do saldo, em UTC |
| `issuer`, `issuerCNPJ` | emissor. O CNPJ da Nu Financeira é 30.680.829/0001-43 |
| `rateType`, `rate`, `fixedAnnualRate` | índice (`CDI`), percentual do índice (`100`) e taxa fixa ao ano |
| `issueDate`, `gracePeriodDate`, `dueDate` | emissão, fim da carência e vencimento |

O `amount` da aplicação é o saldo bruto e não é usado: o app do Nubank mostra o líquido. Uma aplicação resgatada pode vir sem `subtype`, emissor, taxa e datas.

**Lançamento.**

| Campo | Conteúdo |
| --- | --- |
| `type` | `BUY` (aplicação) ou `SELL` (resgate) |
| `date` | o dia, sempre à meia-noite em UTC: `2026-03-09T00:00:00.000Z` |
| `amount` | valor bruto |
| `expenses` | nulo ou `{ incomeTax, iof }`, também com nulos |

- Só vêm os lançamentos dos últimos 12 meses, e não há saldo de datas passadas.
- Há lançamentos legítimos idênticos no mesmo dia.
- A conexão real só tinha RDB em % do CDI com resgate diário. Outros índices, prazos e emissores seguem a documentação.

## Contrato

### 1. Banco e registro
- `ConnectorId` ganha `"pluggy"`. No registry, "Nubank (Open Finance)", entre a B3 e o Mercado Bitcoin.
- `connectors.tipo` passa de enum para `text`, e `connectorTipo` sai do schema. Gerar com `pnpm db:generate --name conector_nubank` e acrescentar ao fim do arquivo gerado:
```sql
--> statement-breakpoint
INSERT INTO connectors (id, tipo) VALUES ('pluggy', 'pluggy') ON CONFLICT DO NOTHING;
```
- **Não use `ALTER TYPE … ADD VALUE`.** O Drizzle aplica todas as migrations pendentes numa transação só, e o Postgres não deixa usar nela um valor de enum recém-criado. Nos testes passaria, porque o banco nasce vazio; no Neon falharia.

### 2. pluggy-client.ts, a leitura
```ts
export interface PluggyConfig { clientId: string; clientSecret: string; itemId: string }
export type PluggyReading = { ok: true; investments: PluggyInvestment[] } | { ok: false; erro: string };
export function readPluggy(config: PluggyConfig): Promise<PluggyReading>
```
- `PluggyInvestment` traz os campos da tabela e `movements`, os lançamentos dela. Validar com zod só os campos usados. `balance` da aplicação é obrigatório.
- Ordem: chave, conexão, aplicações e, com no máximo 6 pedidos ao mesmo tempo, os lançamentos de cada uma. Ler todas as páginas.
- Um prazo só, de 45 s, para a leitura inteira. Sem novas tentativas.
- Todo pedido com `cache: "no-store"` e `redirect: "error"`, sempre para a base acima. Só o `/auth` é POST. Nunca pedir contas, cartões, transações bancárias nem identidade.
- O código da conexão entra no endereço com `encodeURIComponent`, e o `id` de cada aplicação só depois de validado como UUID.
- Números do JSON pelo texto original (`context.source`, como em src/lib/market/brapi.ts), sem passar por number.
- A `apiKey` fica só na memória. Chaves, código da conexão e corpo de resposta nunca vão para erro, aviso, log ou banco.

| Situação | Erro |
| --- | --- |
| 401 ou 403, com `codeDescription` igual a `CLIENT_SECRET_EXPIRED` | "O segredo da Pluggy venceu. Gere outro no Pluggy Passport e troque PLUGGY_CLIENT_SECRET." |
| Outro 401 ou 403 | "A Pluggy recusou as chaves do app. Confira PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET." |
| 400 ou 404 em `/items/{id}` | "A Pluggy não encontrou a conexão do Nubank. Confira PLUGGY_ITEM_ID." |
| 429 | "A Pluggy pediu para esperar. Tente de novo em alguns minutos." |
| `status` `UPDATING` | "A Pluggy está atualizando o Nubank agora. Tente de novo em alguns minutos." |
| `status` `OUTDATED` | "A última atualização do Nubank na Pluggy falhou. Ela tenta de novo todos os dias." |
| Outro `status` diferente de `UPDATED` | "A autorização do Nubank não está ativa. Renove no Pluggy Passport." |
| Nenhuma aplicação na lista | "A Pluggy não trouxe nenhuma aplicação do Nubank. Nada foi gravado." |
| Rede, prazo, outro código HTTP ou resposta fora do formato | "Não foi possível ler o Nubank na Pluggy. Tente de novo mais tarde." |

### 3. nubank-batch.ts, a conversão
```ts
export function nubankBatch(
  investments: PluggyInvestment[], known: ImportedAsset[], today: IsoDate,
): { lote: ImportBatch; avisos: string[] }
```
Função pura. Entram as aplicações `FIXED_INCOME` em BRL com `subtype` `CDB` ou nulo. As outras ficam fora, com aviso.

- **Conta**: uma, com `chave` e `institutionId` iguais a `nubank`, `custodiante` e `descricao` "Nubank".
- **Aplicação no app**: uma para cada combinação de produto, remuneração e vencimento, somando os depósitos iguais.
  - Produto: RDB, classe `rdb`, se o CNPJ do emissor é o da Nu Financeira ou não veio. Senão, CDB, classe `cdb`.
  - Vencimento: nulo quando há resgate diário (`gracePeriodDate` não é depois de `issueDate`) ou quando `dueDate` não veio. Senão, o dia de `dueDate` em São Paulo.
  - Remuneração, com zero tratado como ausente:

    | `rateType` e `rate` | `fixedAnnualRate` | `indexador` | Nome |
    | --- | --- | --- | --- |
    | `CDI`, 107.5 | ausente | `cdi` | RDB Nubank 107,5% do CDI |
    | `SELIC`, 100 | ausente | `selic` | RDB Nubank 100% da Selic |
    | `IPCA`, 100 | 6.25 | `ipca` | RDB Nubank 100% do IPCA + 6,25% ao ano |
    | `IPCA`, sem percentual | 6.25 | `ipca` | RDB Nubank IPCA + 6,25% ao ano |
    | outro índice, 100 | ausente | `outros` | RDB Nubank 100% de IGPM |
    | sem índice | 12.5 | `prefixado` | RDB Nubank 12,5% ao ano |
    | sem índice | ausente | `desconhecido` | RDB Nubank sem a taxa informada |

  - Com vencimento, o nome termina em ", vence em 02/06/2027". No CDB, começa com "CDB" e o nome do emissor.
  - `percentualIndexador` recebe `rate`. A taxa fixa vai para `spread` quando há índice e para `taxaContratada` quando não há. `emissor` é o `issuer`; natureza renda fixa, exposição nacional, BRL.
  - `chave`: produto (`rdb` ou `cdb:` + CNPJ), índice, percentual, taxa fixa e vencimento, separados por `|`, com texto vazio no que falta e os decimais normalizados (`100.0` vira `100`). Exemplo: `rdb|CDI|100||`. Ela fica gravada no banco e não pode mudar depois.
- **Saldo**: a soma exata dos `balance` do grupo, em `saldoInformado`, com `quantidade` nula. Todas as posições da leitura têm a mesma data: a mais recente entre os `date` das aplicações, no dia de São Paulo.
- **Aplicação que sumiu**: `known` traz o que este conector já gravou na carteira. O que não veio nesta leitura entra no lote com saldo zero. A lista é completa, e o saldo antigo continuaria somando, por exemplo quando a taxa de um depósito muda e ele troca de grupo.
- **Movimentações**: `BUY` é `aporte` e `SELL` é `resgate`, ligados à aplicação. `valor` é o `amount`; `taxas` é imposto de renda mais IOF, ou nulo se der zero; `quantidade` e `precoUnitario` são nulos. Outro `type`, ou lançamento sem `amount`, fica fora, com aviso.
- **Data da movimentação**: os dez primeiros caracteres de `date`. Converter para São Paulo daria a véspera.
- **`sourceRef`**: `tipo|data|valor|ordem`, como `resgate|2026-02-10|50.55|1`. A ordem conta os lançamentos com o mesmo tipo, data e valor na leitura inteira. Não usar os IDs da Pluggy, que mudam se a conexão for refeita, nem a aplicação, que pode mudar de grupo.

**Avisos**, com singular e plural:
- `2 aplicações do Nubank que não são RDB nem CDB em reais ficaram de fora.`
- `3 lançamentos do tipo INTEREST ficaram de fora.`, um aviso por tipo.
- `O saldo mais novo que a Pluggy tem é de 03/03/2026.`, quando ele tem mais de 5 dias.

### 4. pluggy.ts, o conector
- Lê `PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET` e `PLUGGY_ITEM_ID`, sem os espaços das pontas.
- Capacidade: `disponivel` com as três, senão `nao_configurado`. `sincronizar: true`, instituição `nubank`.
- Descrição com as chaves: "Lê seus RDBs pelo Open Finance, por meio da Pluggy. Se você já lançou esses RDBs à mão, exclua os lançamentos: eles contariam em dobro.".
- Sem as chaves, a descrição, o motivo de `validateConfig` e o erro de `sync` são o mesmo texto: "Faltam as chaves da Pluggy no servidor: PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET e PLUGGY_ITEM_ID.".
- `sync`: ler a Pluggy; buscar em `assets` as aplicações do conector `pluggy` na carteira; converter. Sem as chaves, nenhum pedido é feito.

### 5. valuation.ts, renda fixa encerrada
Em `valueFixedIncome`, a posição cujo saldo mais recente é zero passa a `zerada` e sai da Carteira, desde que não tenha quantidade positiva nem movimentação depois desse saldo. Vale para toda renda fixa. Hoje ela fica para sempre na lista, com R$ 0,00. A regra que já existe para o Tesouro com quantidade zero não muda: comprado e vendido por inteiro depois do saldo zero, ele continua saindo da Carteira.

### 6. Tela
- `SyncForm` recebe `connectorId`. A página mostra o formulário em todo conector com `sincronizar: true`, desabilitado na Demo e quando a capacidade é `nao_configurado`. Na Demo, o conector novo também mostra "Disponível na carteira pessoal.".
- `syncConnector` aceita `mercado_bitcoin` e `pluggy`. O que o Mercado Bitcoin mostra não muda.

### 7. .env.example e README
- `.env.example`: as três variáveis, com o comentário "Chaves opcionais da Pluggy para ler os RDBs do Nubank. O app funciona com estes campos vazios.".
- README, introdução: "Ainda não há sincronização com corretora de cripto nem cálculo de rentabilidade." no lugar da frase que começa com "Ainda não há importação".
- README, seção 4: incluir as três na lista das que podem ficar vazias.
- README, fim da seção 7: "As chaves `PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET` e `PLUGGY_ITEM_ID` são opcionais e servem para ler os RDBs do Nubank. No [Pluggy Passport](https://meu.pluggy.ai), conecte o Nubank, abra **Acesso à API**, libere essa conexão e copie os três valores. O segredo vence em 180 dias. A Pluggy guarda uma cópia de tudo o que você autorizar no Nubank, inclusive conta e cartão. O app só pede as aplicações."

### 8. Testes existentes que mudam
Só estes quatro:
- position-row.test.ts, "distingue zero confirmado…": incluir um aporte no RDB depois do saldo zero. As conferências continuam iguais.
- forms-ready.test.ts, "desabilita Sincronizar antes da hidratação": passar `connectorId`.
- schema.test.ts, "aplica as migrations e cria os dados de referência": acrescentar `pluggy` à lista de conectores.
- queries.test.ts, "isola carteiras com o mesmo ticker…": o total de conectores passa de 4 para 5. O de instituições continua 4.

## Fora de escopo
- Conta, cartão, outros produtos e outras instituições da Pluggy, inclusive a Rico.
- Sincronização agendada e webhooks.
- Calcular o saldo de datas passadas. Os meses antes da primeira leitura aparecem como parciais, regra que já existe para movimentação sem saldo.
- base.ts, persist-batch.ts, sync-runs.ts e os arquivos da B3.

## Critérios de aceite
- [ ] Sincronizar de novo não cria movimentação, mesmo com todos os IDs trocados e as listas em outra ordem.
- [ ] Dois lançamentos idênticos no mesmo dia entram; um terceiro, que aparece depois, entra uma vez.
- [ ] A soma das posições é igual à soma dos `balance` que entram em toda leitura aceita: também quando muda a taxa de um depósito, quando um resgatado perde os dados e quando um grupo inteiro some.
- [ ] Lista vazia, conexão fora de `UPDATED`, erro de chave, 429, prazo esgotado e resposta fora do formato: o erro da tabela, e contas, aplicações, movimentações e saldos como estavam.
- [ ] Um lançamento de `2026-03-09T00:00:00.000Z` fica em 09/03. Um saldo de `2026-03-10T01:30:00.000Z` também.
- [ ] A migration passa num banco novo e num banco com dados que parou na 0002.
- [ ] Sem as chaves: "Não configurado", botão desabilitado e nenhum pedido.
- [ ] Todo pedido vai para `https://api.pluggy.ai`, inclusive quando `next` aponta para outro endereço, que é recusado.
- [ ] RDB com saldo zero sai da Carteira. Com movimentação depois do saldo zero, continua nela, com o alerta.
- [ ] Nenhum valor passa por number. Nenhuma chave ou corpo de resposta em erro, aviso, log ou banco.
- [ ] Só os quatro testes da seção 8 foram alterados.
- [ ] `pnpm lint; pnpm typecheck; pnpm test` e o build passam.

## Testes obrigatórios
Dados fictícios. O `fetch` simulado devolve texto JSON, para conferir que os dígitos chegam iguais ao banco. Nas aplicações com saldo, `amount` e `balance` vêm diferentes, para o teste falhar se o app usar o bruto.
- **pluggy.test.ts**, com PGlite e `runConnector`: os critérios de repetição, soma, erro e data; páginas nas duas listas; cada linha da tabela de erros; falha no meio dos lançamentos, sem gravar nada.
- **nubank-batch.test.ts**: cada linha da tabela de remuneração, com nome e `chave`; vencimento; CDB de outro emissor; cada aviso; `known` ausente da leitura.
- **connector-migration.test.ts**: aplicar até a 0002 numa cópia da pasta drizzle, gravar uma conta e aplicar a 0003.
- **valuation**, **conexoes-actions** e **connections-screens**: a seção 5, o conector novo na action e o cartão com e sem chaves.
- No PR, descrever a conferência da tela em 375 px, nos temas claro e escuro.

## Paralelismo
Pode começar já, em paralelo com os ajustes da 002d. O único arquivo em comum é forms.tsx, em componentes diferentes (aqui `SyncForm`, lá `UploadForm`), e a junção foi testada sem conflito. O merge vem depois do da 002d.
A sessão trabalha na própria pasta (git worktree a partir de `origin/main`). Não precisa de `.env.local` nem de banco. Não rode migrations nem seed: a 0003 é aplicada na dev e na main do Neon antes do merge, com autorização do usuário.
