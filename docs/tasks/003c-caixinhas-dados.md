# 003c — Caixinhas: depósitos no banco

## Objetivo

Guardar cada depósito do Nubank com o próprio saldo e montar as linhas da carteira pela soma deles, separadas por caixinha. Nenhuma tela muda, e a sincronização só passa a usar isto na 003d.

## Contexto e decisões relevantes

- docs/decisions.md, 2026-12-29: caixinhas indicadas pelo usuário, saldo por depósito e id da Pluggy.
- Visão do conjunto: docs/tasks/003-desconsiderar-e-caixinhas.md.
- docs/tasks/005c-saldo-estimado-dados.md: a marca `estimado`. Esta task só começa depois do merge dela.
- Hoje `nubankBatch` soma os depósitos de mesma remuneração, e o banco só guarda a soma. Uma "linha" é uma aplicação em `assets`, com movimentações e saldos.
- Um protótipo deste contrato, com a conexão real e banco em memória, fechou com o total da Pluggy, não duplicou movimentação e ligou cada uma ao depósito certo.

## Guias a ler antes de começar

- docs/agents/dominio.md
- docs/agents/banco.md
- docs/agents/convencoes.md

## Arquivos permitidos

- src/lib/db/schema.ts (alterar)
- drizzle/0007_*.sql, drizzle/meta/0007_snapshot.json e drizzle/meta/_journal.json (gerados)
- src/lib/db/deposit-lines.ts (criar)
- src/lib/connectors/base.ts (alterar)
- src/lib/connectors/persist-batch.ts (alterar)
- src/lib/connectors/demo.ts (alterar, só `depositId: null` nas movimentações: o tipo da linha do banco exige o campo)
- tests/db/deposit-lines.test.ts (criar)
- tests/connectors/persist-batch.test.ts (acrescentar casos e incluir as tabelas novas no `truncate`)
- tests/app/b3-upload.test.ts (alterar, só o `truncate`)

O `truncate` desses dois testes lista as tabelas, e o Postgres recusa limpar `accounts` sem limpar também quem aponta para ela.

## Contrato

### Banco

```ts
export const boxes = pgTable("boxes", {
  id: uuid("id").primaryKey().defaultRandom(),
  portfolioId: portfolioId(),
  nome: text("nome").notNull(),
}, (t) => [unique().on(t.portfolioId, t.id), unique().on(t.portfolioId, t.nome)]);

// id é o da aplicação na Pluggy; asset_id, a linha sem caixinha.
export const deposits = pgTable("deposits", {
  id: uuid("id").primaryKey(),
  portfolioId: portfolioId(),
  accountId: uuid("account_id").notNull(),
  assetId: uuid("asset_id").notNull(),
  boxId: uuid("box_id"),
  emissao: date("emissao", { mode: "string" }),
  aplicado: money("aplicado"),
}, (t) => [
  unique().on(t.portfolioId, t.id),
  foreignKey({ columns: [t.portfolioId, t.accountId], foreignColumns: [accounts.portfolioId, accounts.id] }),
  foreignKey({ columns: [t.portfolioId, t.assetId], foreignColumns: [assets.portfolioId, assets.id] }),
  foreignKey({ columns: [t.portfolioId, t.boxId], foreignColumns: [boxes.portfolioId, boxes.id] }),
]);

// saldo nulo: o depósito existia nessa data, e o valor não é conhecido.
export const depositBalances = pgTable("deposit_balances", {
  depositId: uuid("deposit_id").notNull().references(() => deposits.id),
  data: businessDate(),
  saldo: money("saldo"),
  estimado: boolean("estimado").notNull().default(false),
}, (t) => [
  primaryKey({ columns: [t.depositId, t.data] }),
  check("deposit_balances_saldo", sql`${t.saldo} >= 0`),
]);
```

`transactions` ganha `depositId: uuid("deposit_id")`, nulo, com chave estrangeira por `(portfolio_id, deposit_id)`.

Gerar com `pnpm db:generate --name caixinhas_nubank`. O SQL só cria as três tabelas, a coluna e as restrições. Não edite as migrations anteriores.

### Lote

```ts
export interface ImportedDeposit {
  chave: string;              // id da aplicação na Pluggy
  conta: string;
  ativo: string;              // a linha sem caixinha
  emissao: IsoDate | null;
  aplicado: DecimalString | null;
  caixinhaId: string | null;  // só vale para depósito que ainda não está no banco
}
```

`ImportBatch` ganha `depositos?: ImportedDeposit[]`. `ImportedTransaction` e `ImportedPosition` ganham `deposito?: string`, com a `chave` do depósito.

### Gravação, em `persistBatch`

Lote sem `depositos` grava exatamente como hoje. Com `depositos`:

1. **Validação**, antes de escrever: `chave` única; conta e aplicação do depósito presentes no lote; movimentação só cita depósito que está em `depositos`. A posição pode citar um que só está no banco. Posição sem `deposito` não pode ser de uma conta que tem depósito no lote: a regra 5 das linhas a apagaria. A regra de posição única passa a incluir o depósito.
2. **Depósito que já existe**: `asset_id` recebe o do lote. `emissao` e `aplicado` só são preenchidos se estavam nulos. `box_id` e `account_id` não mudam, porque a caixinha é escolha do usuário.
3. **Movimentação que já existe** (mesmo `hash`): só `deposit_id` pode mudar. Ele recebe o depósito do lote se estava nulo ou se aponta para um depósito que está em `depositos`. Nos outros casos fica como está: é a conexão refeita, em que todos os ids mudam. A troca é necessária porque a ordem entre lançamentos idênticos muda de uma leitura para outra.
4. **Posição com `deposito`** vai para `deposit_balances`, e não para `position_snapshots`. Na mesma data, substitui o saldo e a marca `estimado`.
5. No fim, na mesma transação, chama `rebuildDepositLines`.

`novas` e `existentes` contam como hoje. `posicoes` conta as posições sem depósito mais o número que `rebuildDepositLines` devolve.

### Linhas da carteira

```ts
// src/lib/db/deposit-lines.ts

// source_id da linha de um depósito, para consultas que juntam deposits e assets.
export const depositLineSourceId: SQL<string>;

// Chame numa transação que já bloqueou a carteira em portfolios, como persistBatch.
export function rebuildDepositLines(tx: Db, portfolioId: PortfolioId): Promise<number>;
```

As linhas são sempre refeitas a partir de `deposits`, `deposit_balances` e `boxes`:

1. **Qual linha.** Depósito sem caixinha fica na aplicação dele (`deposits.asset_id`). Com caixinha, fica em outra aplicação, com `source_id` igual ao da primeira, mais `|`, mais o id da caixinha.
2. **Linha de caixinha que falta** é criada com os dados da primeira. O nome é o da caixinha, dois-pontos e o da primeira: `Viagem: RDB Nubank 100% do CDI`. O nome acompanha a caixinha quando ela é renomeada.
3. **Desconsiderar.** A linha criada nasce desconsiderada se todas as outras linhas da mesma caixinha estão. Só contam as que já existiam antes desta chamada, e não as criadas junto. Se não há nenhuma, vale a marca da linha sem caixinha do depósito. Sem isso, indicar a caixinha devolveria ao patrimônio o que o usuário já tirou.
4. **Movimentações** com depósito ficam ligadas à linha dele.
5. **Saldos.** Apaga de `position_snapshots` os saldos das contas que têm depósito, só os do mesmo conector da conta, e grava de novo: para cada linha e data, a soma dos saldos dos depósitos. `estimado` é verdadeiro se algum deles for. Se o saldo de algum é nulo, a linha é gravada nessa data com `quantidade` zero e `saldo_informado` nulo. Assim ela sai sem avaliação, e o mês, como parcial. Sem esse registro, a avaliação repetiria o saldo anterior da linha, sem aviso.
6. **Movimentação sem depósito** desse conector: a linha dela recebe saldo zero na data da última, se nenhum depósito da linha foi emitido até essa data. Depósito sem emissão conta como emitido antes. São lançamentos gravados antes da 003d que saíram dos 12 meses que a Pluggy informa. Sem o zero, todos os meses seguintes ficariam parciais.
7. Devolve quantas linhas têm saldo na data mais recente de `deposit_balances`, inclusive zero.

Linha de caixinha que ficou vazia continua em `assets`, sem saldo nem movimentação. Ela não aparece na Carteira e guarda a escolha de desconsiderar.

## Fora de escopo

- Mudar a leitura da Pluggy ou `nubankBatch` (003d), criar telas (003e) e calcular saldos passados (005d).
- Aplicar a migration no Neon: é feita fora do PR, com autorização do usuário, antes do merge.

## Critérios de aceite

- [ ] Dois depósitos da mesma aplicação em caixinhas diferentes viram duas linhas, e a soma é a de antes.
- [ ] Trocar um depósito de caixinha e refazer as linhas corrige também os saldos das datas passadas e a linha das movimentações dele.
- [ ] Tirar todos os depósitos das caixinhas devolve as linhas, os saldos e as movimentações do começo.
- [ ] Repetir o lote com os depósitos em outra ordem não cria movimentação.
- [ ] Um lançamento idêntico que entra antes na lista fica com o depósito dele, e o antigo continua com o seu.
- [ ] Movimentação gravada sem depósito é ligada ao depósito na primeira gravação que o traz.
- [ ] Um saldo desconhecido numa data deixa o mês parcial, em vez de repetir o anterior.
- [ ] Um saldo lançado à mão na mesma conta continua no banco.
- [ ] Nenhum teste existente mudou, fora o `truncate` dos dois arquivos.
- [ ] Nenhum valor passa por number.
- [ ] `pnpm lint; pnpm typecheck; pnpm test` passam.

## Testes obrigatórios

Com PGlite e dados fictícios.

- **deposit-lines**: os cinco primeiros critérios; as três situações da regra de desconsiderar e duas linhas criadas juntas, vindas de linhas com marcas diferentes; nome depois de renomear a caixinha; `estimado` com um só depósito estimado; saldo nulo numa data, com `valuePortfolio` parcial nela e a outra data intacta, com e sem saldo anterior; movimentação antiga sem depósito, com `valuePortfolio` completo no mês seguinte, numa linha vazia e numa com depósito mais novo, e sem o zero quando o depósito da linha já existia; saldo lançado à mão.
- **persist-batch**: `emissao` e `aplicado` preenchidos uma vez só; `box_id` preservado; movimentação de depósito ausente do lote continua nele; saldo da mesma data substituído; cada recusa da validação, sem nada gravado; contagens do resultado.

## Paralelismo

Sequencial após a 005c. Pode rodar em paralelo com a 004d e a 005e: nenhum arquivo em comum. A 003d e a 003e dependem do merge desta.
