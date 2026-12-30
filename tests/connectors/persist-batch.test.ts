import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { PglitePreparedQuery } from "drizzle-orm/pglite";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { emptyResult, type ConnectorContext, type ConnectorResult, type ImportBatch } from "@/lib/connectors/base";
import { describeImport, persistBatch } from "@/lib/connectors/persist-batch";
import { getConnector } from "@/lib/connectors/registry";
import { runConnector } from "@/lib/connectors/sync-runs";
import type { Db } from "@/lib/db/create";
import { accounts, assets, boxes, deposits, depositBalances, positionSnapshots, prices, syncRuns, transactions } from "@/lib/db/schema";
import { transactionHash } from "@/lib/domain/identity";
import { createTestDb } from "../helpers/db";

let db: Db;
const now = new Date("2026-01-20T12:00:00Z");
const origin = { portfolioId: "pessoal", connectorId: "b3_import" } as const;
const data = "2026-01-10";

beforeAll(async () => { db = await createTestDb(); }, 60000);
beforeEach(async () => {
  await db.execute(sql`truncate deposit_balances, deposits, boxes, transactions, position_snapshots, prices, accounts, assets, sync_runs`);
});
afterEach(() => vi.restoreAllMocks());

function batch(): ImportBatch {
  return {
    contas: [{ chave: "a", institutionId: "rico", custodiante: "Corretora", descricao: "Conta" }],
    ativos: [{
      chave: "x", nome: "Teste", ticker: "TEST3", classe: "acao", natureza: "renda_variavel",
      exposicao: "nacional", moeda: "BRL",
    }],
    transacoes: [{
      conta: "a", ativo: "x", sourceRef: "ref1", tipo: "compra", data, quantidade: "1",
      precoUnitario: "15", valor: "15", taxas: null, moeda: "BRL",
    }],
    posicoes: [{ conta: "a", ativo: "x", data, quantidade: "1", saldoInformado: null }],
    precos: [{ ativo: "x", data, valor: "15", moeda: "BRL", fonte: "b3" }],
  };
}

function run(lote: ImportBatch, extra: Partial<ConnectorResult> = {}) {
  const ctx: ConnectorContext = { db, portfolioId: "pessoal", now };
  vi.spyOn(getConnector("b3_import"), "importFile").mockResolvedValueOnce({
    ...emptyResult(), resultado: "sucesso", lote, ...extra,
  });
  return runConnector(ctx, "b3_import", { file: { nome: "teste.xlsx", bytes: new Uint8Array([1]), tamanho: 1 } });
}

async function saved(id: string) {
  return (await db.select().from(syncRuns).where(eq(syncRuns.id, id)))[0];
}

async function counts() {
  return Promise.all([accounts, assets, transactions, positionSnapshots, prices].map((table) => db.$count(table)));
}

it("reimporta sem duplicar e preserva movimentações idênticas com referências distintas", async () => {
  const lote = batch();
  lote.transacoes.push({ ...lote.transacoes[0]!, sourceRef: "ref2" });
  const first = await run(lote);
  expect(first.gravacao).toEqual({ novas: 2, existentes: 0, posicoes: 1, precos: 1, repetidos: [] });
  expect(await counts()).toEqual([1, 1, 2, 1, 1]);
  const second = await run(lote);
  expect(second.gravacao).toEqual({ ...first.gravacao, novas: 0, existentes: 2 });
  expect(await counts()).toEqual([1, 1, 2, 1, 1]);
  expect(await db.$count(syncRuns)).toBe(2);
  for (const row of await db.select().from(transactions)) {
    expect(row).toMatchObject({
      fluxo: "nenhum", syncRunId: first.syncRunId,
      hash: transactionHash({ connectorId: "b3_import", accountId: row.accountId, sourceRef: row.sourceRef }),
    });
  }
});

it("soma movimentações, posições e preços mesmo na repetição e zera o lote com erro", async () => {
  const lote = batch();
  lote.precos.push({ ...lote.precos[0]!, data: "2026-01-11" });
  for (let i = 0; i < 2; i++) {
    const { syncRunId } = await run(lote);
    expect(await saved(syncRunId)).toMatchObject({ resultado: "sucesso", registrosProcessados: 4 });
  }
  const failed = await run(lote, { resultado: "erro", erros: ["Erro no arquivo.", "Outro."], avisos: ["Linha 2."] });
  expect(failed.gravacao).toBeNull();
  expect(await saved(failed.syncRunId)).toMatchObject({
    resultado: "erro", erro: "Erro no arquivo.", registrosProcessados: 0, avisos: ["Linha 2."],
  });
});

it("em períodos sobrepostos só cria a nova referência e atualiza a posição e o preço da mesma data", async () => {
  await run(batch());
  const lote = batch();
  lote.contas[0]!.descricao = "Alterada";
  lote.transacoes[0]!.valor = "17";
  lote.transacoes.push({ ...lote.transacoes[0]!, data: "2026-01-11", sourceRef: "ref2" });
  lote.posicoes[0]!.quantidade = "2";
  lote.posicoes[0]!.saldoInformado = "34";
  lote.precos[0]!.valor = "17";
  expect((await run(lote)).gravacao).toMatchObject({ novas: 1, existentes: 1 });
  expect(await db.select().from(accounts)).toMatchObject([{ descricao: "Conta", sourceId: "a" }]);
  expect(await db.select().from(transactions).orderBy(transactions.data)).toMatchObject([
    { valor: "15.0000000000" }, { valor: "17.0000000000" },
  ]);
  expect(await db.select().from(positionSnapshots)).toMatchObject([{
    quantidade: "2.000000000000000000", saldoInformado: "34.0000000000",
  }]);
  expect(await db.select().from(prices)).toMatchObject([{ valor: "17.0000000000" }]);
});

it("completa campos nulos sem substituir dados e preserva o ativo de classe diferente", async () => {
  const lote = batch();
  const asset = lote.ativos[0]!;
  asset.classe = "cdb";
  asset.natureza = "renda_fixa";
  asset.ticker = null;
  asset.spread = "0";
  await run(lote);
  Object.assign(asset, {
    nome: "Outro", ticker: "TEST4", mercado: "BR", isin: "TESTE", emissor: "Banco",
    vencimento: "2028-12-31", indexador: "cdi", taxaContratada: "10", percentualIndexador: "100", spread: "1",
  });
  await run(lote);
  const savedAssets = await db.select().from(assets);
  expect(savedAssets).toMatchObject([{
    nome: "Teste", ticker: "TEST4", mercado: "BR", isin: "TESTE", emissor: "Banco", classe: "cdb",
    vencimento: "2028-12-31", indexador: "cdi", taxaContratada: "10.000000", percentualIndexador: "100.000000",
    spread: "0.000000",
  }]);
  const other = batch();
  other.ativos[0]!.emissor = "Outro";
  expect((await run(other)).result.resultado).toBe("sucesso");
  expect(await db.select().from(assets)).toEqual(savedAssets);
});

it("não preenche nem campos nulos se a classe for diferente", async () => {
  await run(batch());
  const lote = batch();
  lote.ativos[0]!.classe = "fii";
  lote.ativos[0]!.isin = "OUTRO";
  await run(lote);
  expect(await db.select().from(assets)).toMatchObject([{ classe: "acao", isin: null }]);
});

it("grava mais de mil movimentações em blocos, inclusive sem ativo", async () => {
  const lote = batch();
  lote.transacoes = Array.from({ length: 1001 }, (_, i) => ({
    ...lote.transacoes[0]!, sourceRef: String(i), tipo: "aporte", ativo: null, quantidade: null, precoUnitario: null,
  }));
  expect((await run(lote)).gravacao?.novas).toBe(1001);
  expect(await db.$count(transactions, eq(transactions.fluxo, "externo"))).toBe(1001);
});

const invalid: [string, (lote: ImportBatch) => void][] = [
  ["conta repetida", (b) => b.contas.push(b.contas[0]!)],
  ["ativo repetido", (b) => b.ativos.push(b.ativos[0]!)],
  ["referência repetida na conta", (b) => b.transacoes.push({ ...b.transacoes[0]!, data: "2026-01-11" })],
  ["posição repetida", (b) => b.posicoes.push(b.posicoes[0]!)],
  ["preço repetido", (b) => b.precos.push(b.precos[0]!)],
  ["conta ausente na movimentação", (b) => { b.transacoes[0]!.conta = "outra"; }],
  ["ativo ausente na movimentação", (b) => { b.transacoes[0]!.ativo = "outro"; }],
  ["conta ausente na posição", (b) => { b.posicoes[0]!.conta = "outra"; }],
  ["ativo ausente na posição", (b) => { b.posicoes[0]!.ativo = "outro"; }],
  ["ativo ausente no preço", (b) => { b.precos[0]!.ativo = "outro"; }],
  ["classificação inválida", (b) => { b.ativos[0]!.natureza = "cripto"; }],
  ["movimentação inválida", (b) => { b.transacoes[0]!.quantidade = "-1"; }],
];

it.each(invalid)("recusa antes da escrita: %s", async (_, change) => {
  const lote = batch();
  change(lote);
  const insert = vi.spyOn(db, "insert");
  await expect(persistBatch(db, { ...origin, syncRunId: randomUUID() }, lote)).rejects.toThrow(/no lote/);
  expect(insert).not.toHaveBeenCalled();
  expect(await counts()).toEqual([0, 0, 0, 0, 0]);
});

it.each(["prices", "sync_runs"])("desfaz o lote se falhar a escrita em %s e permite nova tentativa", async (table) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await db.execute(sql`create function fail_import() returns trigger language plpgsql as $$
    begin raise exception 'detalhe privado 7812'; end $$`);
  await db.execute(table === "prices"
    ? sql`create trigger reject_batch before insert on prices for each row execute function fail_import()`
    : sql`create trigger reject_batch before update on sync_runs for each row
        when (new.resultado = 'sucesso') execute function fail_import()`);
  try {
    const response = await run(batch(), { avisos: ["Linha 2."] });
    const row = await saved(response.syncRunId);
    const message = "Não foi possível gravar os dados. Nada foi alterado.";
    expect(response).toMatchObject({ gravacao: null, result: { resultado: "erro", erros: [message] } });
    expect(row).toMatchObject({
      resultado: "erro", erro: message, registrosProcessados: 0, finalizadoEm: expect.any(Date), avisos: ["Linha 2."],
    });
    expect(await counts()).toEqual([0, 0, 0, 0, 0]);
    expect(log.mock.calls).toEqual([["Falha ao gravar a importação.", "P0001"]]);
    expect(JSON.stringify([response, row])).not.toContain("detalhe privado");
  } finally {
    await db.execute(sql`drop trigger reject_batch on ${sql.identifier(table)}`);
    await db.execute(sql`drop function fail_import()`);
  }
  expect((await run(batch())).result.resultado).toBe("sucesso");
  expect(await counts()).toEqual([1, 1, 1, 1, 1]);
});

it("encerra só execuções da carteira iniciadas há mais de 15 minutos", async () => {
  const pending = (minutes: number, portfolioId = "pessoal") => ({
    id: randomUUID(), portfolioId, connectorId: "mercado_bitcoin", resultado: "em_processamento" as const,
    iniciadoEm: new Date(now.getTime() - minutes * 60_000),
  });
  const old = pending(16);
  const others = [pending(15), pending(14), pending(16, "demo")];
  await db.insert(syncRuns).values([old, ...others]);
  await run(batch());
  expect(await saved(old.id)).toMatchObject({
    resultado: "erro", erro: "Execução interrompida.", finalizadoEm: now, registrosProcessados: 0,
  });
  for (const row of others) {
    expect(await saved(row.id)).toMatchObject({ resultado: "em_processamento", finalizadoEm: null });
  }
});

it("avisa uma vez por ticker de outra fonte com movimentação ou posição na mesma carteira", async () => {
  const manual = batch();
  manual.ativos[0]!.ticker = " test3 ";
  manual.ativos.push({ ...manual.ativos[0]!, chave: "y", ticker: "TEST4" },
    { ...manual.ativos[0]!, chave: "z", ticker: "TEST5" });
  manual.posicoes[0]!.ativo = "y";
  const syncRunId = randomUUID();
  await db.insert(syncRuns).values({ ...origin, connectorId: "manual", id: syncRunId, iniciadoEm: now, resultado: "sucesso" });
  await db.transaction((tx) => persistBatch(tx, { ...origin, connectorId: "manual", syncRunId }, manual));
  const demo = batch();
  demo.ativos[0]!.ticker = "TEST5";
  demo.transacoes = [];
  await db.transaction((tx) => persistBatch(tx, { portfolioId: "demo", connectorId: "demo", syncRunId }, demo));

  const lote = batch();
  lote.ativos.push({ ...lote.ativos[0]!, chave: "y", ticker: " test4 " },
    { ...lote.ativos[0]!, chave: "z", ticker: "TEST5" }, { ...lote.ativos[0]!, chave: "w", ticker: "test3" });
  const response = await run(lote, { avisos: ["Linha 3."] });
  expect(response.gravacao?.repetidos).toEqual(["TEST3", "TEST4"]);
  expect(response.result.avisos).toEqual([
    "Linha 3.",
    "Também há lançamentos de outra fonte para TEST3, TEST4. Se forem os mesmos investimentos, exclua os manuais: eles contam em dobro.",
  ]);
  expect((await saved(response.syncRunId))?.avisos).toEqual(response.result.avisos);
});

it("descreve só os itens presentes com singular, plural e avisos", () => {
  const none = { novas: 0, existentes: 0, posicoes: 0, precos: 0 };
  expect(describeImport(none, 0)).toBe("Importação concluída, sem nada para gravar.");
  expect(describeImport({ ...none, novas: 1, precos: 1 }, 1))
    .toBe("Importação concluída: 1 movimentação nova, 1 preço. Há 1 aviso.");
  expect(describeImport({ ...none, existentes: 2, posicoes: 2 }, 0))
    .toBe("Importação concluída: 2 movimentações já existiam, 2 posições.");
  expect(describeImport({ novas: 2, existentes: 1, posicoes: 1, precos: 3 }, 2))
    .toBe("Importação concluída: 2 movimentações novas, 1 movimentação já existia, 1 posição, 3 preços. Há 2 avisos.");
});

it("preserva a marca de desconsiderado e atualiza o saldo na reimportação", async () => {
  const lote = batch();
  lote.posicoes[0]!.saldoInformado = "15";
  await run(lote);
  const [asset] = await db.select().from(assets);
  expect(asset?.desconsiderado).toBe(false);
  await db.update(assets).set({ desconsiderado: true }).where(eq(assets.id, asset!.id));

  lote.posicoes[0]!.saldoInformado = "18";
  await run(lote);
  expect(await db.select().from(assets)).toMatchObject([{ id: asset!.id, desconsiderado: true }]);
  expect(await db.select().from(positionSnapshots)).toMatchObject([{
    assetId: asset!.id, saldoInformado: "18.0000000000",
  }]);
});

it("preserva a taxa contratada da compra ao reimportar o mesmo lote", async () => {
  const lote = batch();
  lote.ativos[0]!.classe = "tesouro";
  lote.ativos[0]!.natureza = "renda_fixa";
  lote.ativos[0]!.ticker = null;
  await run(lote);
  const [purchase] = await db.select().from(transactions);
  expect(purchase?.taxaContratada).toBeNull();
  await db.update(transactions).set({ taxaContratada: "7.12" }).where(eq(transactions.id, purchase!.id));

  expect((await run(lote)).gravacao).toMatchObject({ novas: 0, existentes: 1 });
  expect(await db.select().from(transactions)).toMatchObject([{
    id: purchase!.id, taxaContratada: "7.120000",
  }]);
});

it("substitui o saldo estimado pelo lido na mesma data e remove a marca", async () => {
  const lote = batch();
  const balance = { conta: "a", ativo: "x", data, quantidade: null, saldoInformado: "15" };
  lote.posicoes = [{ ...balance, estimado: true }];
  await run(lote);
  expect(await db.select().from(positionSnapshots)).toMatchObject([
    { saldoInformado: "15.0000000000", estimado: true },
  ]);

  lote.posicoes = [{ ...balance, saldoInformado: "18" }];
  await run(lote);
  expect(await db.select().from(positionSnapshots)).toMatchObject([
    { saldoInformado: "18.0000000000", estimado: false },
  ]);
});

it("grava estimado como false quando o lote omite a marca", async () => {
  await run(batch());
  expect(await db.select().from(positionSnapshots)).toMatchObject([{ estimado: false }]);
});

function depositBatch(): ImportBatch {
  const lote = batch();
  const chave = randomUUID();
  lote.precos = [];
  lote.depositos = [{ conta: "a", ativo: "x", chave, caixinhaId: null, emissao: null, aplicado: null }];
  lote.transacoes[0]!.deposito = chave;
  lote.posicoes[0] = { conta: "a", ativo: "x", deposito: chave, data, quantidade: null, saldoInformado: "15" };
  return lote;
}

it("preenche dados uma vez e preserva conta e caixinha ao mudar a aplicação", async () => {
  const lote = depositBatch();
  const boxId = randomUUID();
  await db.insert(boxes).values({ id: boxId, portfolioId: origin.portfolioId, nome: "Teste" });
  const deposit = lote.depositos![0]!;
  deposit.caixinhaId = boxId;
  await run(lote);
  const [initial] = await db.select().from(deposits);
  lote.contas.push({ ...lote.contas[0]!, chave: "b" });
  lote.ativos.push({ ...lote.ativos[0]!, chave: "y" });
  Object.assign(deposit, { conta: "b", ativo: "y", caixinhaId: null, emissao: data, aplicado: "10" });
  await run(lote);
  const [updated] = await db.select().from(deposits);
  expect(updated!.assetId).not.toBe(initial!.assetId);
  expect(updated).toMatchObject({ accountId: initial!.accountId, boxId, emissao: data, aplicado: "10.0000000000" });
  Object.assign(deposit, { emissao: "2026-01-01", aplicado: "20" });
  await run(lote);
  expect(await db.select().from(deposits)).toEqual([updated]);
});

it("liga o lançamento antigo e preserva o vínculo quando o depósito sai do lote", async () => {
  const lote = depositBatch();
  const { syncRunId } = await run(batch());
  const save = (input: ImportBatch) => db.transaction((tx) => persistBatch(tx, { ...origin, syncRunId }, input));
  const first = await save(lote);
  expect(first).toMatchObject({ novas: 0, existentes: 1, posicoes: 1 });
  const [linked] = await db.select().from(transactions);
  expect(linked!.depositId).toBe(lote.depositos![0]!.chave);
  const other = depositBatch();
  other.posicoes[0]!.saldoInformado = "0";
  other.posicoes.push({ ...lote.posicoes[0]!, saldoInformado: "21", estimado: true });
  other.contas.push({ ...lote.contas[0]!, chave: "b" });
  other.posicoes.push({ ...batch().posicoes[0]!, conta: "b" });
  const next = await save(other);
  expect(next).toMatchObject({ novas: 0, existentes: 1, posicoes: 2 });
  expect(await db.select().from(transactions)).toEqual([linked]);
  expect(await db.select().from(depositBalances).where(eq(depositBalances.depositId, linked!.depositId!)))
    .toMatchObject([{ saldo: "21.0000000000", estimado: true }]);
  expect(await db.select().from(positionSnapshots).where(eq(positionSnapshots.accountId, linked!.accountId)))
    .toMatchObject([{ saldoInformado: "21.0000000000", estimado: true }]);
});

const invalidDeposits: [string, (lote: ImportBatch) => void][] = [
  ["depósito repetido", (b) => b.depositos!.push(b.depositos![0]!)],
  ["conta ausente", (b) => { b.depositos![0]!.conta = "outra"; }],
  ["ativo ausente", (b) => { b.depositos![0]!.ativo = "outro"; }],
  ["depósito ausente na movimentação", (b) => { b.transacoes[0]!.deposito = randomUUID(); }],
  ["posição sem depósito", (b) => { delete b.posicoes[0]!.deposito; }],
  ["posição repetida", (b) => b.posicoes.push(b.posicoes[0]!)],
];

it.each(invalidDeposits)("recusa antes da escrita no lote com depósitos: %s", async (_, change) => {
  const lote = depositBatch();
  change(lote);
  const insert = vi.spyOn(db, "insert");
  await expect(persistBatch(db, { ...origin, syncRunId: randomUUID() }, lote)).rejects.toThrow(/no lote/);
  expect(insert).not.toHaveBeenCalled();
  expect(await counts()).toEqual([0, 0, 0, 0, 0]);
  expect(await db.$count(deposits)).toBe(0);
  expect(await db.$count(depositBalances)).toBe(0);
});
it("mantém o número de consultas na segunda leitura de um bloco de movimentações", async () => {
  const { syncRunId } = await run(batch());
  const queries = vi.spyOn(PglitePreparedQuery.prototype, "execute");
  async function secondRead(size: number) {
    const lote = depositBatch();
    const movement = lote.transacoes[0]!;
    lote.transacoes = Array.from({ length: size }, (_, index) => ({
      ...movement, sourceRef: `bloco-${size}-${index}`,
    }));
    const save = () => db.transaction((tx) => persistBatch(tx, { ...origin, syncRunId }, lote));
    await save();
    queries.mockClear();
    const result = await save();
    expect(result).toMatchObject({ novas: 0, existentes: size });
    return queries.mock.calls.length;
  }

  const small = await secondRead(2);
  expect(small).toBeGreaterThan(0);
  expect(await secondRead(50)).toBe(small);
});