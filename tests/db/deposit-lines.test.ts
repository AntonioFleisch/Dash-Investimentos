import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { beforeAll, beforeEach, expect, it } from "vitest";
import type { ImportBatch } from "@/lib/connectors/base";
import { persistBatch } from "@/lib/connectors/persist-batch";
import type { Db } from "@/lib/db/create";
import { rebuildDepositLines } from "@/lib/db/deposit-lines";
import {
  accounts, assets, boxes, deposits, positionSnapshots, syncRuns, transactions,
} from "@/lib/db/schema";
import type { PortfolioDataset } from "@/lib/domain/types";
import { valuePortfolio } from "@/lib/domain/valuation";
import { createTestDb } from "../helpers/db";

let db: Db;
const portfolioId = "pessoal";
const origin = { portfolioId, connectorId: "pluggy", syncRunId: randomUUID() } as const;
const first = "2026-01-10";
const second = "2026-02-10";
const a = randomUUID();
const b = randomUUID();
const travel = randomUUID();
const reserve = randomUUID();
const base = { conta: "conta", ativo: "rdb" };
const asset = {
  chave: "rdb", nome: "RDB", classe: "rdb", natureza: "renda_fixa", exposicao: "nacional", moeda: "BRL",
} as const;

beforeAll(async () => {
  db = await createTestDb();
  await db.insert(syncRuns).values({ ...origin, id: origin.syncRunId, iniciadoEm: new Date(), resultado: "sucesso" });
}, 60000);

beforeEach(async () => {
  await db.execute(sql`truncate transactions, position_snapshots, deposit_balances, deposits, boxes, accounts, assets, prices`);
  await db.insert(boxes).values([{ id: travel, portfolioId, nome: "Viagem" }, { id: reserve, portfolioId, nome: "Reserva" }]);
});

function batch(): ImportBatch {
  return {
    contas: [{ chave: base.conta, institutionId: "nubank", descricao: "Teste", custodiante: null }],
    ativos: [asset], precos: [],
    depositos: [a, b].map((chave) => ({ ...base, chave, caixinhaId: null, emissao: first, aplicado: "10" })),
    transacoes: [a, b].map((deposito, index) => ({
      ...base, deposito, sourceRef: `aporte|1${index}`, tipo: "aporte", data: first,
      valor: "10", moeda: "BRL", quantidade: null, precoUnitario: null, taxas: null,
    })),
    posicoes: [first, second].flatMap((data) => [a, b].map((deposito) => ({
      ...base, deposito, data, quantidade: null, saldoInformado: deposito === a ? "11" : "12",
    }))),
  };
}

const save = (lote: ImportBatch) => db.transaction((tx) => persistBatch(tx, origin, lote));
async function rebuild() {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select id from portfolios where id = ${portfolioId} for no key update`);
    return rebuildDepositLines(tx, portfolioId);
  });
}

async function valuation(data: string) {
  const dataset = {
    portfolioId, accounts: await db.select().from(accounts), assets: await db.select().from(assets),
    transactions: await db.select().from(transactions), snapshots: await db.select().from(positionSnapshots),
    prices: [], institutions: [],
  } as PortfolioDataset;
  return valuePortfolio(dataset, data);
}

async function lines() {
  return db.select({ source: assets.sourceId, data: positionSnapshots.data, saldo: positionSnapshots.saldoInformado })
    .from(positionSnapshots).innerJoin(assets, eq(assets.id, positionSnapshots.assetId))
    .orderBy(assets.sourceId, positionSnapshots.data);
}

it("separa, transfere e devolve os depósitos com todo o histórico", async () => {
  await save(batch());
  const original = await lines();
  const originalTrades = await db.select().from(transactions).orderBy(transactions.id);
  await db.update(deposits).set({ boxId: travel }).where(eq(deposits.id, a));
  await db.update(deposits).set({ boxId: reserve }).where(eq(deposits.id, b));
  expect(await rebuild()).toBe(2);
  expect(await valuation(second)).toMatchObject({ patrimonio: "23", parcial: false });
  expect(await lines()).toEqual(expect.arrayContaining([
    expect.objectContaining({ source: `rdb|${travel}`, data: first, saldo: "11.0000000000" }),
    expect.objectContaining({ source: `rdb|${reserve}`, data: second, saldo: "12.0000000000" }),
  ]));
  await db.update(deposits).set({ boxId: travel });
  expect(await rebuild()).toBe(1);
  const [line] = await db.select().from(assets).where(eq(assets.sourceId, `rdb|${travel}`));
  expect(await lines()).toEqual(original.map((s) => ({ ...s, source: line!.sourceId })));
  expect(await db.select().from(transactions)).toMatchObject([{ assetId: line!.id }, { assetId: line!.id }]);
  await db.update(deposits).set({ boxId: null });
  await rebuild();
  expect(await lines()).toEqual(original);
  expect(await db.select().from(transactions).orderBy(transactions.id)).toEqual(originalTrades);
  expect(await db.$count(assets)).toBe(3);
});

it("reassocia lançamentos idênticos pela ordem sem duplicar", async () => {
  const lote = batch();
  lote.transacoes.pop();
  await save(lote);
  lote.depositos!.reverse();
  lote.transacoes.push({ ...lote.transacoes[0]!, sourceRef: "aporte|11" });
  lote.transacoes[0]!.deposito = b;
  expect(await save(lote)).toMatchObject({ novas: 1, existentes: 1 });
  expect(await db.select().from(transactions).orderBy(transactions.sourceRef)).toMatchObject([
    { depositId: b }, { depositId: a },
  ]);
  lote.depositos!.reverse();
  lote.transacoes.reverse();
  expect(await save(lote)).toMatchObject({ novas: 0, existentes: 2 });
  expect(await db.$count(transactions)).toBe(2);
});

it("herda as marcas anteriores à chamada e acompanha a renomeação", async () => {
  const lote = batch();
  lote.ativos.push({ ...asset, chave: "outro", desconsiderado: true });
  lote.depositos![1]!.ativo = "outro";
  lote.depositos!.forEach((d) => { d.caixinhaId = travel; });
  await save(lote);
  const marked = () => db.select().from(assets).where(sql`right(source_id, 36) = ${travel}`).orderBy(assets.sourceId);
  expect(await marked()).toMatchObject([{ desconsiderado: true }, { desconsiderado: false }]);
  await db.update(boxes).set({ nome: "Férias" }).where(eq(boxes.id, travel));
  lote.ativos.push({ ...asset, chave: "terceiro", desconsiderado: true });
  lote.depositos!.push({ ...lote.depositos![0]!, chave: randomUUID(), ativo: "terceiro" });
  await save(lote);
  expect(await marked()).toMatchObject([
    { nome: "Férias: RDB", desconsiderado: true }, { nome: "Férias: RDB", desconsiderado: false },
    { desconsiderado: false },
  ]);
  await db.update(assets).set({ desconsiderado: true }).where(sql`right(source_id, 36) = ${travel}`);
  lote.ativos.push({ ...asset, chave: "ultimo" });
  lote.depositos!.push({ ...lote.depositos![0]!, chave: randomUUID(), ativo: "ultimo" });
  await save(lote);
  expect((await marked()).map((x) => x.desconsiderado)).toEqual([true, true, true, true]);
});

it.each([first, second])("marca saldo desconhecido em %s e preserva a outra data", async (unknown) => {
  const lote = batch();
  for (const p of lote.posicoes) {
    if (p.deposito === a && p.data === unknown) p.saldoInformado = null;
    if (p.deposito === b) p.estimado = true;
  }
  await save(lote);
  expect(await valuation(unknown)).toMatchObject({ parcial: true });
  expect(await valuation(unknown === first ? second : first)).toMatchObject({ parcial: false, patrimonio: "23" });
  expect(await db.select().from(positionSnapshots).where(eq(positionSnapshots.data, unknown)))
    .toMatchObject([{ quantidade: "0.000000000000000000", saldoInformado: null, estimado: true }]);
});

it.each(["vazia", "nova", "anterior", "sem emissão"])("trata lançamento antigo na linha %s", async (mode) => {
  const lote = batch();
  const old = { ...lote.transacoes[0]!, deposito: undefined, sourceRef: "antigo", data: first };
  lote.transacoes = [old];
  lote.posicoes = lote.posicoes.filter((p) => p.data === second);
  for (const d of lote.depositos!) {
    d.emissao = mode === "sem emissão" ? null : mode === "nova" ? second : first;
    if (mode === "vazia") d.caixinhaId = travel;
  }
  await save(lote);
  const zero = mode === "vazia" || mode === "nova";
  expect(await db.$count(positionSnapshots, eq(positionSnapshots.data, first))).toBe(zero ? 1 : 0);
  expect(await valuation("2026-01-31")).toMatchObject({ parcial: !zero });
  expect(await valuation("2026-02-28")).toMatchObject({ parcial: false });
});

it("preserva saldo manual na mesma conta", async () => {
  await save(batch());
  const [row] = await db.select().from(positionSnapshots);
  await db.insert(positionSnapshots).values({ ...row!, id: randomUUID(), connectorId: "manual", saldoInformado: "35" });
  await rebuild();
  expect(await db.select().from(positionSnapshots).where(eq(positionSnapshots.connectorId, "manual")))
    .toMatchObject([{ saldoInformado: "35.0000000000" }]);
});
