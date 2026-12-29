import { beforeAll, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { requireSession } from "@/lib/auth/session";
import { DEMO_ANCHOR_DATE } from "@/lib/connectors/demo";
import { deleteDemoPortfolio, replaceDemoPortfolio } from "@/lib/connectors/demo-seed";
import { createAccount, createAsset, createTransaction } from "@/lib/connectors/manual";
import { accountInput, assetInput, transactionInput } from "@/lib/connectors/manual-schemas";
import type { Db } from "@/lib/db/create";
import * as queries from "@/lib/db/queries";
import { assets, portfolios, prices, syncRuns, transactions } from "@/lib/db/schema";
import { valuePortfolio } from "@/lib/domain/valuation";
import { createTestDb } from "../helpers/db";

vi.mock("@/lib/auth/session", () => ({ requireSession: vi.fn() }));
let db: Db;

beforeAll(async () => {
  db = await createTestDb();
}, 30000);

it("todas as queries exigem sessão antes do primeiro acesso ao banco", async () => {
  const get = vi.fn(() => { throw new Error("Acesso indevido"); });
  const blocked = new Proxy(db, { get });
  vi.mocked(requireSession).mockRejectedValue(new Error("Sem sessão"));
  for (const query of Object.values(queries)) {
    await expect(query(blocked, "pessoal", DEMO_ANCHOR_DATE)).rejects.toThrow("Sem sessão");
  }
  expect(get).not.toHaveBeenCalled();
  vi.mocked(requireSession).mockReset();
});

it("isola carteiras com o mesmo ticker, repete o seed e apaga apenas a demo", async () => {
  vi.mocked(requireSession).mockResolvedValue({ expiresAt: new Date() });
  const account = await createAccount(db, accountInput.parse({ institutionId: "rico", descricao: "Conta" }));
  const stock = await createAsset(db, assetInput.parse({
    nome: "Ação pessoal", ticker: "DEMO3", classe: "acao", natureza: "renda_variavel", exposicao: "nacional",
  }));
  await createTransaction(db, transactionInput.parse({
    accountId: account.id, assetId: stock.id, data: "2025-01-01", tipo: "compra", quantidade: "1", valor: "1",
  }));
  await db.insert(prices).values({ assetId: stock.id, data: "2025-01-01", valor: "1", moeda: "BRL", fonte: "manual" });
  const personal = () => queries.getPortfolioDataset(db, "pessoal", DEMO_ANCHOR_DATE);
  const before = await personal();
  expect(before.assets).toHaveLength(1);
  expect(before.prices).toHaveLength(1);
  expect(await queries.listInstitutions(db)).toHaveLength(4);
  const now = new Date();
  const demoMovements = () => db.select({ hash: transactions.hash, syncRunId: transactions.syncRunId })
    .from(transactions).where(eq(transactions.portfolioId, "demo")).orderBy(transactions.hash);
  const counts = await replaceDemoPortfolio(db, now);
  const originalHashes = (await demoMovements()).map((t) => t.hash);
  const first = await queries.getPortfolioDataset(db, "demo", DEMO_ANCHOR_DATE);
  expect(first.assets.find((a) => a.ticker === stock.ticker)?.id).toBeDefined();
  expect(valuePortfolio(first, DEMO_ANCHOR_DATE).parcial).toBe(false);
  expect(await personal()).toEqual(before);
  expect(await replaceDemoPortfolio(db, now)).toEqual(counts);
  const second = await queries.getPortfolioDataset(db, "demo", DEMO_ANCHOR_DATE);
  const runs = await db.select().from(syncRuns).where(eq(syncRuns.portfolioId, "demo"));
  expect(runs).toHaveLength(1);
  expect(runs[0]).toMatchObject({ resultado: "sucesso", connectorId: "demo" });
  const movements = await demoMovements();
  expect(movements.map((t) => t.hash)).toEqual(originalHashes);
  expect(new Set(originalHashes).size).toBe(counts.transacoes);
  expect(movements.every((t) => t.syncRunId === runs[0]!.id)).toBe(true);
  expect(second.snapshots).toHaveLength(counts.snapshots);
  expect(second.prices).toHaveLength(counts.precos);
  expect(typeof second.prices[0]!.valor).toBe("string");
  expect(await personal()).toEqual(before);

  const cutoff = "2025-02-01";
  const early = await queries.getPortfolioDataset(db, "demo", cutoff);
  for (const field of ["prices", "transactions", "snapshots"] as const) {
    expect(early[field].length).toBeGreaterThan(0);
    expect(early[field].length).toBeLessThan(second[field].length);
    expect(early[field].every((row) => row.data <= cutoff)).toBe(true);
  }
  const overview = await queries.getConnectorOverview(db, "demo");
  expect(overview).toHaveLength(5);
  expect(overview.find((o) => o.connector.id === "demo")?.status.ultimoSucesso).toEqual(runs[0]);
  await deleteDemoPortfolio(db);
  expect(await personal()).toEqual(before);
  expect(await queries.getPortfolioDataset(db, "demo", DEMO_ANCHOR_DATE)).toMatchObject({
    accounts: [], assets: [], prices: [], transactions: [], snapshots: [],
  });
  expect(await db.select().from(syncRuns)).toHaveLength(0);
  expect(await db.select().from(portfolios)).toHaveLength(2);
}, 30000);

it("restaura a carteira demo inteira se falhar a inserção de preços", async () => {
  await replaceDemoPortfolio(db, new Date());
  const read = () => Promise.all([
    db.query.accounts.findMany({ orderBy: (t) => t.id }),
    db.query.assets.findMany({ orderBy: (t) => t.id }),
    db.select().from(syncRuns).orderBy(syncRuns.id),
    db.select().from(transactions).orderBy(transactions.id),
    db.query.positionSnapshots.findMany({ orderBy: (t) => t.id }),
    db.select().from(prices).orderBy(prices.assetId, prices.data, prices.fonte),
  ]);
  const before = await read();

  await db.execute(`
    CREATE FUNCTION fail_price() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'Falha nos preços';
    END;
    $$
  `);
  try {
    await db.execute(`
      CREATE TRIGGER reject_price BEFORE INSERT ON prices
      FOR EACH ROW EXECUTE FUNCTION fail_price()
    `);
    await expect(replaceDemoPortfolio(db, new Date()))
      .rejects.toMatchObject({ cause: { message: "Falha nos preços" } });
    expect(await read()).toEqual(before);
  } finally {
    await db.execute("DROP TRIGGER IF EXISTS reject_price ON prices");
    await db.execute("DROP FUNCTION fail_price()");
  }
}, 30000);

it("getPortfolioDataset devolve a marca de desconsiderado gravada no ativo", async () => {
  vi.mocked(requireSession).mockResolvedValue({ expiresAt: new Date() });
  const asset = await createAsset(db, assetInput.parse({
    nome: "Reserva", classe: "rdb", natureza: "renda_fixa", exposicao: "nacional", indexador: "cdi",
  }));
  await db.update(assets).set({ desconsiderado: true }).where(eq(assets.id, asset.id));
  const ds = await queries.getPortfolioDataset(db, "pessoal", DEMO_ANCHOR_DATE);
  expect(ds.assets.find((a) => a.id === asset.id)?.desconsiderado).toBe(true);
});

it("getPortfolioDataset devolve as três taxas do Tesouro como strings decimais", async () => {
  vi.mocked(requireSession).mockResolvedValue({ expiresAt: new Date() });
  const account = await createAccount(db, accountInput.parse({ institutionId: "rico", descricao: "Conta" }));
  const asset = await createAsset(db, assetInput.parse({
    nome: "Tesouro IPCA+", classe: "tesouro", natureza: "renda_fixa", exposicao: "nacional", indexador: "ipca",
  }));
  const data = "2025-01-02";
  const purchase = await createTransaction(db, transactionInput.parse({
    accountId: account.id, assetId: asset.id, data, tipo: "compra", quantidade: "1", valor: "1000",
  }));
  await db.update(transactions).set({ taxaContratada: "7.12" }).where(eq(transactions.id, purchase.id));
  await db.insert(prices).values({
    assetId: asset.id, data, valor: "1000", moeda: "BRL", fonte: "tesouro", taxaCompra: "7.10", taxaVenda: "7.22",
  });

  const ds = await queries.getPortfolioDataset(db, "pessoal", data);
  expect(ds.transactions.find((t) => t.id === purchase.id)?.taxaContratada).toBe("7.120000");
  expect(ds.prices.find((p) => p.assetId === asset.id)).toMatchObject({
    taxaCompra: "7.100000", taxaVenda: "7.220000",
  });
});

it("getPortfolioDataset devolve a marca de saldo estimado", async () => {
  vi.mocked(requireSession).mockResolvedValue({ expiresAt: new Date() });
  const { positionSnapshots } = await import("@/lib/db/schema");
  const account = await createAccount(db, accountInput.parse({ institutionId: "nubank", descricao: "Conta" }));
  const asset = await createAsset(db, assetInput.parse({
    nome: "RDB", classe: "rdb", natureza: "renda_fixa", exposicao: "nacional", indexador: "cdi",
  }));
  const data = "2025-01-31";
  await db.insert(positionSnapshots).values({
    id: crypto.randomUUID(), portfolioId: "pessoal", accountId: account.id, assetId: asset.id,
    connectorId: "manual", data, saldoInformado: "100", estimado: true,
  });

  const ds = await queries.getPortfolioDataset(db, "pessoal", data);
  expect(ds.snapshots.find((s) => s.assetId === asset.id)?.estimado).toBe(true);
});
