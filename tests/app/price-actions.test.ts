import { redirect } from "next/navigation";
import { createElement } from "react";
import { prerender } from "react-dom/static";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import Connections from "@/app/(app)/conexoes/page";
import { updatePrices } from "@/app/(app)/conexoes/price-actions";
import { PricePanel } from "@/app/(app)/conexoes/price-panel";
import { requireSession } from "@/lib/auth/session";
import { getDb, type Db } from "@/lib/db/client";
import { listPriceSources } from "@/lib/db/price-queries";
import { assets, prices, syncRuns } from "@/lib/db/schema";
import { updateMarketPrices } from "@/lib/market/update-prices";
import { getSelectedPortfolio } from "@/lib/portfolio-selection";
import { createTestDb } from "../helpers/db";

const { revalidatePath } = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...await importOriginal<typeof import("next/navigation")>(), useRouter: () => ({}),
}));
vi.mock("@/lib/auth/session", () => ({ requireSession: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/portfolio-selection", () => ({ getSelectedPortfolio: vi.fn() }));
vi.mock("@/lib/market/update-prices", () => ({ updateMarketPrices: vi.fn() }));

let db: Db;
beforeAll(async () => { db = await createTestDb(); }, 60000);
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getDb).mockReturnValue(db);
  vi.mocked(getSelectedPortfolio).mockResolvedValue("pessoal");
  vi.stubEnv("BRAPI_TOKEN", "");
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function render(panelOnly = false) {
  const page = panelOnly ? createElement(PricePanel, { portfolio: "pessoal" }) : createElement(Connections);
  const { prelude } = await prerender(page);
  return new Response(prelude).text();
}

it("sem sessão, a action e a consulta propagam o redirecionamento antes de acessar dados", async () => {
  for (const call of [updatePrices, () => listPriceSources(db, "pessoal")]) {
    vi.mocked(requireSession).mockImplementationOnce(async () => redirect("/login"));
    await expect(call()).rejects.toThrow("NEXT_REDIRECT");
  }
  expect(getSelectedPortfolio).not.toHaveBeenCalled();
  expect(getDb).not.toHaveBeenCalled();
  expect(updateMarketPrices).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it("recusa a Demo sem consultar fontes", async () => {
  vi.mocked(getSelectedPortfolio).mockResolvedValue("demo");
  expect(await updatePrices()).toEqual({ ok: false, mensagem: "Disponível na carteira pessoal." });
  expect(updateMarketPrices).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});

it.each([
  { gravados: 0, avisos: [], ok: true, mensagem: "Nenhum preço novo." },
  { gravados: 0, avisos: ["Falha"], ok: false, mensagem: "Nenhum preço novo." },
  { gravados: 1, avisos: ["Parcial"], ok: true, mensagem: "1 preço gravado." },
  { gravados: 3, avisos: [], ok: true, mensagem: "3 preços gravados." },
])("retorna $mensagem e revalida o layout", async ({ gravados, avisos, ok, mensagem }) => {
  vi.mocked(updateMarketPrices).mockResolvedValueOnce({ gravados, avisos });
  expect(await updatePrices()).toEqual({ ok, mensagem, avisos });
  expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
});

it("com a Pessoal selecionada e a Demo sem dados, mostra que a carteira demo está vazia", async () => {
  expect(await render()).toContain("A carteira demo está vazia.");
});

it("o painel indica a chave ausente sem expor o valor quando configurada", async () => {
  const html = await render(true);
  expect(html).toContain("Falta a chave da brapi");
  expect(html).toMatch(/<button[^>]* disabled=""[^>]*>.*Atualizar preços<\/button>/);
  vi.stubEnv("BRAPI_TOKEN", "segredo-ficticio");
  expect(await render(true)).not.toMatch(/Falta a chave da brapi|segredo-ficticio/);
});

it("mostra por fonte a data mais recente e a contagem distinta de ativos da Pessoal", async () => {
  const asset = { portfolioId: "pessoal", connectorId: "manual", nome: "Teste", classe: "acao",
    natureza: "renda_variavel", exposicao: "nacional", moeda: "BRL" } as const;
  const ids = await db.insert(assets).values([
    { ...asset, id: crypto.randomUUID() }, { ...asset, id: crypto.randomUUID() },
  ]).returning({ id: assets.id });
  const quote = { fonte: "brapi", moeda: "BRL", valor: "12", data: "2026-12-22" };
  await db.insert(prices).values([
    ...ids.map(({ id }) => ({ ...quote, assetId: id })),
    { ...quote, assetId: ids[0]!.id, data: "2026-12-23" },
  ]);
  expect(await listPriceSources(db, "demo")).toEqual([]);
  expect(await render(true)).toContain("Último preço em 23/12/2026 · 2 ativos");
});

it("mostra os avisos da última execução após recarregar e os oculta na próxima sem avisos", async () => {
  const run = { portfolioId: "pessoal", connectorId: "b3_import", resultado: "sucesso" } as const;
  await db.insert(syncRuns).values({ ...run, id: crypto.randomUUID(), iniciadoEm: new Date("2026-12-22"),
    avisos: ["Linha ignorada", "Outra ocorrência"] });
  for (let i = 0; i < 2; i++) {
    const html = await render();
    expect(html).toContain("Avisos da última execução");
    expect(html).toContain("<li>Linha ignorada</li><li>Outra ocorrência</li>");
  }
  await db.insert(syncRuns).values({ ...run, id: crypto.randomUUID(), iniciadoEm: new Date("2026-12-23") });
  expect(await render()).not.toMatch(/Avisos da última execução|Linha ignorada/);
});
