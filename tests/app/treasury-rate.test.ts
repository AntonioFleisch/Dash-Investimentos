import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createElement, type ReactNode } from "react";
import { prerender } from "react-dom/static";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import AssetPage from "@/app/(app)/ativos/[id]/page";
import { savePurchaseRate, savePurchaseRateForm } from "@/app/(app)/ativos/rate-actions";
import Portfolio from "@/app/(app)/carteira/page";
import { requireSession } from "@/lib/auth/session";
import { getDb, type Db } from "@/lib/db/client";
import { accounts, assets, prices, transactions } from "@/lib/db/schema";
import { getSelectedPortfolio } from "@/lib/portfolio-selection";
import { createTestDb } from "../helpers/db";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", async (original) => ({
  ...await original<typeof import("next/navigation")>(), useRouter: () => ({}), usePathname: () => "/carteira",
}));
vi.mock("@/lib/auth/session", () => ({ requireSession: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/portfolio-selection", () => ({ getSelectedPortfolio: vi.fn() }));

const personal = { portfolioId: "pessoal", connectorId: "manual" };
const demo = { portfolioId: "demo", connectorId: "demo" };
const main = crypto.randomUUID();
const reserve = crypto.randomUUID();
const example = crypto.randomUUID();
const bond = crypto.randomUUID();
const other = crypto.randomUUID();
const empty = crypto.randomUUID();
const stock = crypto.randomUUID();
const rdb = crypto.randomUUID();
const missing = { ok: false, mensagem: "Compra não encontrada." };
const data = "2026-01-02";
const quote = { assetId: bond, data, fonte: "tesouro", moeda: "BRL", valor: "12", taxaCompra: "6", taxaVenda: "9" };

function purchase(assetId: string, accountId = main, origin = personal) {
  const id = crypto.randomUUID();
  return {
    ...origin, id, assetId, accountId, data, tipo: "compra" as const, fluxo: "nenhum" as const,
    quantidade: "10", valor: "100", moeda: "BRL", sourceRef: id, hash: id,
  };
}

const first = purchase(bond);
const second = { ...purchase(bond), taxaContratada: "8" };
const sale = { ...purchase(bond), tipo: "venda" as const, quantidade: "-1" };
const share = purchase(stock);
const deposit = purchase(rdb);
const foreign = purchase(other, example, demo);
let db: Db;

beforeAll(async () => {
  db = await createTestDb();
  const account = { ...personal, institutionId: "rico", descricao: "Principal" };
  await db.insert(accounts).values([
    { ...account, id: main }, { ...account, id: reserve, descricao: "Reserva" },
    { ...account, ...demo, id: example },
  ]);
  const fixed = {
    ...personal, natureza: "renda_fixa", exposicao: "nacional", moeda: "BRL",
    classe: "tesouro", indexador: "prefixado", nome: "Título",
  } as const;
  await db.insert(assets).values([
    { ...fixed, id: bond }, { ...fixed, id: empty, nome: "Sem posição" },
    { ...fixed, ...demo, id: other }, { ...fixed, id: rdb, classe: "rdb", nome: "RDB" },
    { ...fixed, id: stock, classe: "acao", natureza: "renda_variavel", indexador: null, nome: "Ação" },
  ]);
}, 60000);

beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(getDb).mockReturnValue(db);
  vi.mocked(getSelectedPortfolio).mockResolvedValue("pessoal");
  await db.update(assets).set({ desconsiderado: false, taxaContratada: null });
  await db.delete(prices);
  await db.delete(transactions);
  await db.insert(transactions).values([first, second, share, deposit, foreign]);
  await db.insert(prices).values(quote);
});

async function html(element: ReactNode) {
  const { prelude } = await prerender(element);
  return (await new Response(prelude).text()).replaceAll("<!-- -->", "");
}

function page(id = bond) {
  return html(createElement(AssetPage, { params: Promise.resolve({ id }) }));
}

function wallet() {
  return html(createElement(Portfolio, { searchParams: Promise.resolve({}) }));
}

it("redireciona as duas entradas sem sessão antes de consultar a carteira", async () => {
  vi.mocked(requireSession).mockImplementation(async () => redirect("/login"));
  await expect(savePurchaseRate(first.id, "7")).rejects.toThrow("NEXT_REDIRECT");
  await expect(savePurchaseRateForm(new FormData())).rejects.toThrow("NEXT_REDIRECT");
  vi.mocked(requireSession).mockReset();
  expect(getSelectedPortfolio).not.toHaveBeenCalled();
  expect(getDb).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("recusa a demo antes de abrir o banco e oculta a edição", async () => {
  vi.mocked(getSelectedPortfolio).mockResolvedValue("demo");
  expect(await savePurchaseRate(foreign.id, "7")).toEqual({ ok: false, mensagem: "Disponível na carteira pessoal." });
  expect(getDb).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
  const result = await page(other);
  expect(result).toContain("A carteira demo não tem taxa do dia.");
  expect(result).not.toMatch(/Informar taxa|Alterar taxa/);
});

it("recusa id inválido, inexistente, venda, outra classe e outra carteira sem alterar linhas", async () => {
  await db.insert(transactions).values(sale);
  const before = await db.select().from(transactions);
  for (const id of ["inválido", crypto.randomUUID(), sale.id, share.id, deposit.id, foreign.id]) {
    expect(await savePurchaseRate(id, "7")).toEqual(missing);
  }
  expect(await db.select().from(transactions)).toEqual(before);
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("rejeita ambiguidade, limites, excesso de casas e argumentos sem texto", async () => {
  for (const input of ["7.125", "50,000001", "-51", "1,1234567", "1,0000000", "abc"]) {
    expect(await savePurchaseRate(first.id, input)).toEqual({ ok: false, mensagem: "Informe a taxa em % ao ano, como 7,12." });
  }
  // @ts-expect-error O navegador pode enviar um objeto.
  expect((await savePurchaseRate(first.id, {})).ok).toBe(false);
  expect(getDb).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});

it.each([["-50", "-50.000000"], ["50", "50.000000"], ["-0,123456", "-0.123456"]])(
  "grava %s sem perder precisão e revalida o layout", async (input, stored) => {
    expect(await savePurchaseRate(first.id, input)).toEqual({ ok: true, mensagem: "Taxa salva." });
    const [row] = await db.select().from(transactions).where(eq(transactions.id, first.id));
    expect(row?.taxaContratada).toBe(stored);
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
  },
);

it("salva pelo formulário, muda a média e restaura a aproximação ao apagar", async () => {
  const form = new FormData();
  form.set("transactionId", first.id);
  form.set("rate", "7,12");
  expect(await savePurchaseRateForm(form)).toEqual({ ok: true, mensagem: "Taxa salva." });
  expect(await page()).toContain("7,56% a.a.");
  expect(await wallet()).not.toContain("cerca de");
  expect(await wallet()).toContain("7,56% a.a.");
  expect(await savePurchaseRate(first.id, "")).toEqual({ ok: true, mensagem: "Taxa removida." });
  expect(await page()).toContain("cerca de 7,00% a.a.");
  expect(await wallet()).toContain("cerca de 7,00% a.a.");
  expect(revalidatePath).toHaveBeenCalledTimes(2);
  expect(revalidatePath).toHaveBeenLastCalledWith("/", "layout");
});

it("mostra as três medidas, a data, duas origens, os botões e a nota de juros", async () => {
  await db.insert(transactions).values({ ...purchase(bond), tipo: "provento", quantidade: null });
  const result = await page();
  for (const text of [
    "Rentabilidade", "Taxa contratada", "cerca de 7,00% a.a.", "Média de 2 compras",
    "Taxa de hoje", "9,00% a.a.", "02/01/2026", "Ganho até agora", "+R$ 40,00 (+20,00%)",
    "Desde a compra, antes do imposto", "R$ 100,00", "6,00% a.a.", "8,00% a.a.",
    "Informada por você", "Aproximada: taxa da manhã na tabela do Tesouro. A exata está no comprovante da compra.",
    "Informar taxa", "Alterar taxa", "O ganho não inclui os juros já recebidos.",
  ]) expect(result).toContain(text);
  expect(await wallet()).not.toContain("Ganho até agora");
});

it("mostra perda com sinal nas duas unidades", async () => {
  await db.update(prices).set({ valor: "9" });
  expect(await page()).toContain("-R$ 20,00 (-10,00%)");
});

it("distingue falta de taxa da compra e do dia, com link, sem perder o ganho", async () => {
  await db.update(prices).set({ taxaCompra: null, taxaVenda: null });
  const result = await page();
  expect(result).toContain("Falta a taxa de alguma compra.");
  expect(result).toContain("Sem taxa para esse dia");
  expect(result).toMatch(/Atualize os preços em <a [^>]*href="\/conexoes"[^>]*>Conexões<\/a>\./);
  expect(result).toContain("+R$ 40,00 (+20,00%)");
  expect(result).not.toContain("0,00% a.a.");
  expect(await wallet()).not.toContain("% a.a.");
});

it("explica a falta de valor atual sem exibir ganho zero", async () => {
  await db.delete(prices);
  const result = await page();
  expect(result).toContain("Falta um valor atual da posição.");
  expect(result).toContain("Indisponível");
  expect(result).not.toContain("R$ 0,00");
});

it("explica o histórico incompleto tanto na média quanto no ganho", async () => {
  await db.insert(transactions).values({ ...sale, data: "2026-01-01" });
  const result = await page();
  expect(result.match(/As compras registradas não batem com a quantidade atual\./g)).toHaveLength(2);
  expect(result).not.toContain("R$ 0,00");
});

it("separa as contas de um título desconsiderado e identifica a taxa da aplicação", async () => {
  await db.insert(transactions).values(purchase(bond, reserve));
  await db.update(assets).set({ desconsiderado: true, taxaContratada: "5" }).where(eq(assets.id, bond));
  const result = await page();
  expect(result).toMatch(/Rentabilidade.*Principal.*Reserva/);
  expect(result).toContain("Cadastrada na aplicação");
  expect(result).toContain("5,00% a.a.");
  expect(result).toContain("6,50% a.a.");
});

it("oculta a seção em ação, RDB e título sem posição", async () => {
  for (const id of [stock, rdb, empty]) expect(await page(id)).not.toContain("Rentabilidade");
  expect((await wallet()).match(/% a\.a\./g)).toHaveLength(1);
});
