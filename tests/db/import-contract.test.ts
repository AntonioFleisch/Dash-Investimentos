import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import type { Db } from "@/lib/db/create";
import { savePrices } from "@/lib/db/save-prices";
import { accounts, assets, prices, syncRuns, type NewAsset } from "@/lib/db/schema";
import { createTestDb } from "../helpers/db";

let db: Db;
const origin = { portfolioId: "pessoal", connectorId: "b3_import" };
const asset = {
  ...origin, id: randomUUID(), nome: "Teste", natureza: "renda_variavel",
  classe: "acao", exposicao: "nacional", moeda: "BRL",
} satisfies NewAsset;

beforeAll(async () => { db = await createTestDb(); }, 30000);
afterEach(() => vi.restoreAllMocks());

const key = { ...origin, sourceId: "chave" };
const accepted = [
  key,
  { ...key, connectorId: "mercado_bitcoin" },
  { ...key, portfolioId: "demo" },
  { ...origin, sourceId: null },
  { ...origin, sourceId: null },
];

it("restringe a chave da conta por carteira e conector e aceita chaves nulas", async () => {
  const account = { institutionId: "rico", descricao: "Conta" };
  await db.insert(accounts).values(accepted.map((row) => ({ ...account, ...row })));
  await expect(db.insert(accounts).values({ ...account, ...key })).rejects.toMatchObject({
    cause: { code: "23505", constraint: "accounts_portfolio_id_connector_id_source_id_unique" },
  });
});

it("restringe a chave do ativo por carteira e conector e aceita chaves nulas", async () => {
  await db.insert(assets).values(accepted.map((row) => ({ ...asset, ...row, id: randomUUID() })));
  await expect(db.insert(assets).values({ ...asset, ...key, id: randomUUID() })).rejects.toMatchObject({
    cause: { code: "23505", constraint: "assets_portfolio_id_connector_id_source_id_unique" },
  });
});

it("inicia avisos com lista vazia e preserva vírgula e aspas", async () => {
  const id = randomUUID();
  const [run] = await db.insert(syncRuns).values({
    ...origin, id, iniciadoEm: new Date(), resultado: "em_processamento",
  }).returning();
  expect(run?.avisos).toEqual([]);
  const avisos = ['Linha 3, tipo "desconhecido"'];
  await db.update(syncRuns).set({ avisos }).where(eq(syncRuns.id, id));
  const [saved] = await db.select().from(syncRuns).where(eq(syncRuns.id, id));
  expect(saved?.avisos).toEqual(avisos);
});

it("savePrices ignora a lista vazia", async () => {
  const insert = vi.spyOn(db, "insert");
  await savePrices(db, []);
  expect(insert).not.toHaveBeenCalled();
});

it("savePrices atualiza valor e moeda apenas da mesma data, fonte e ativo", async () => {
  const assetId = randomUUID();
  await db.insert(assets).values({ ...asset, id: assetId });
  const price = {
    assetId, data: "2026-01-01", fonte: "b3", valor: "10.0000000000", moeda: "BRL",
    taxaCompra: null, taxaVenda: null,
  };
  const otherDate = { ...price, data: "2026-01-02" };
  const otherSource = { ...price, fonte: "brapi" };
  const updated = { ...price, valor: "12.3456789012", moeda: "USD" };
  await savePrices(db, [price, otherDate, otherSource]);
  await savePrices(db, [updated]);
  expect(await db.select().from(prices).where(eq(prices.assetId, assetId))
    .orderBy(prices.data, prices.fonte)).toEqual([updated, otherSource, otherDate]);
});

it("savePrices grava 501 preços em dois blocos", async () => {
  const assetId = randomUUID();
  await db.insert(assets).values({ ...asset, id: assetId });
  const rows = Array.from({ length: 501 }, (_, i) => ({
    assetId, data: new Date(Date.UTC(2024, 0, i + 1)).toISOString().slice(0, 10),
    fonte: "tesouro", valor: "1.0000000000", moeda: "BRL", taxaCompra: null, taxaVenda: null,
  }));
  const insert = vi.spyOn(db, "insert");
  await savePrices(db, rows);
  expect(insert).toHaveBeenCalledTimes(2);
  expect(await db.select().from(prices).where(eq(prices.assetId, assetId))
    .orderBy(prices.data)).toEqual(rows);
});

it("savePrices completa as taxas do mesmo preço e aceita taxas negativas e zero", async () => {
  const assetId = randomUUID();
  await db.insert(assets).values({ ...asset, id: assetId, classe: "tesouro", natureza: "renda_fixa" });
  const price = { assetId, data: "2026-01-01", fonte: "tesouro", valor: "1000", moeda: "BRL" };
  const read = () => db.select().from(prices).where(eq(prices.assetId, assetId));

  await savePrices(db, [price]);
  expect(await read()).toMatchObject([{ taxaCompra: null, taxaVenda: null }]);

  await savePrices(db, [{ ...price, taxaCompra: "0", taxaVenda: "-0.03" }]);
  expect(await read()).toMatchObject([{ taxaCompra: "0.000000", taxaVenda: "-0.030000" }]);
});
