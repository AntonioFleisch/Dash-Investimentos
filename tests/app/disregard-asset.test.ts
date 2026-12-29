import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createElement, type ReactNode } from "react";
import { prerender } from "react-dom/static";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import AssetPage from "@/app/(app)/ativos/[id]/page";
import { setDisregarded } from "@/app/(app)/ativos/actions";
import Portfolio from "@/app/(app)/carteira/page";
import Overview from "@/app/(app)/page";
import { requireSession } from "@/lib/auth/session";
import { getDb, type Db } from "@/lib/db/client";
import { accounts, assets, positionSnapshots } from "@/lib/db/schema";
import { getSelectedPortfolio } from "@/lib/portfolio-selection";
import { createTestDb } from "../helpers/db";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", async (original) => ({
  ...await original<typeof import("next/navigation")>(), useRouter: () => ({}), usePathname: () => "/carteira",
}));
vi.mock("@/lib/auth/session", () => ({ requireSession: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/portfolio-selection", () => ({ getSelectedPortfolio: vi.fn() }));

const reserve = crypto.randomUUID();
const deposit = crypto.randomUUID();
const demo = crypto.randomUUID();
const missing = { ok: false, mensagem: "Ativo não encontrado." };
let db: Db;

beforeAll(async () => {
  db = await createTestDb();
  const personal = { portfolioId: "pessoal", connectorId: "manual", accountId: crypto.randomUUID() };
  const example = { portfolioId: "demo", connectorId: "demo", accountId: crypto.randomUUID() };
  await db.insert(accounts).values([personal, example].map(({ accountId, ...origin }) => ({
    ...origin, id: accountId, descricao: "Principal", institutionId: "nubank",
  })));
  const fixed = { natureza: "renda_fixa", exposicao: "nacional", moeda: "BRL", classe: "rdb" } as const;
  await db.insert(assets).values([
    { ...fixed, portfolioId: "pessoal", connectorId: "manual", id: reserve, nome: "Reserva" },
    { ...fixed, portfolioId: "pessoal", connectorId: "manual", id: deposit, nome: "Depósito", classe: "cdb" },
    { ...fixed, portfolioId: "demo", connectorId: "demo", id: demo, nome: "Exemplo" },
  ]);
  const data = "2026-10-10";
  await db.insert(positionSnapshots).values([
    { ...personal, data, id: crypto.randomUUID(), assetId: reserve, saldoInformado: "123.45" },
    { ...personal, data, id: crypto.randomUUID(), assetId: deposit, saldoInformado: "300" },
    { ...example, data, id: crypto.randomUUID(), assetId: demo, saldoInformado: "40" },
  ]);
}, 60000);

beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(getDb).mockReturnValue(db);
  vi.mocked(getSelectedPortfolio).mockResolvedValue("pessoal");
  await db.update(assets).set({ desconsiderado: false });
});

async function html(element: ReactNode) {
  const { prelude } = await prerender(element);
  return (await new Response(prelude).text()).replaceAll("<!-- -->", "");
}

function wallet(filters = {}) {
  return html(createElement(Portfolio, { searchParams: Promise.resolve(filters) }));
}

function overview() {
  return html(createElement(Overview, { searchParams: Promise.resolve({ alocacao: "classe" }) }));
}

function assetPage(id: string) {
  return html(createElement(AssetPage, { params: Promise.resolve({ id }) }));
}

it("redireciona sem sessão antes de selecionar a carteira ou abrir o banco", async () => {
  vi.mocked(requireSession).mockImplementationOnce(async () => redirect("/login"));
  await expect(setDisregarded(reserve, true)).rejects.toThrow("NEXT_REDIRECT");
  expect(getSelectedPortfolio).not.toHaveBeenCalled();
  expect(getDb).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("recusa a Demo e não oferece o botão em nenhuma das duas telas", async () => {
  vi.mocked(getSelectedPortfolio).mockResolvedValue("demo");
  expect(await setDisregarded(demo, true)).toEqual({ ok: false, mensagem: "Disponível na carteira pessoal." });
  expect(getDb).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
  const page = await assetPage(demo);
  expect(page).toContain("Exemplo");
  expect(page).not.toMatch(/Desconsiderar|Voltar a considerar/);
  await db.update(assets).set({ desconsiderado: true }).where(eq(assets.id, demo));
  const list = await wallet();
  expect(list).toContain("Exemplo");
  expect(list).not.toContain("Voltar a considerar");
});

it("valida o UUID e exige um booleano sem coerção", async () => {
  expect(await setDisregarded("inválido", true)).toEqual(missing);
  // @ts-expect-error O navegador pode enviar uma string no lugar do booleano.
  expect(await setDisregarded(reserve, "false")).toEqual(missing);
  expect(getDb).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("não altera nem distingue um ativo de outra carteira de um inexistente", async () => {
  expect(await setDisregarded(demo, true)).toEqual(missing);
  expect(await setDisregarded(crypto.randomUUID(), true)).toEqual(missing);
  expect(await db.select().from(assets).where(eq(assets.desconsiderado, true))).toEqual([]);
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("desconsidera e restaura no patrimônio, na tabela e na alocação, revalidando nos dois sentidos", async () => {
  expect(await setDisregarded(reserve, true)).toEqual({ ok: true, mensagem: "Posição desconsiderada." });
  expect(revalidatePath).toHaveBeenNthCalledWith(1, "/", "layout");
  const [main, excluded] = (await wallet()).split("<h2>Desconsideradas</h2>");
  expect(main).toContain("R$ 300,00");
  expect(main).not.toContain("Reserva");
  expect(excluded).toContain("Não entram no patrimônio, nos gráficos nem nos percentuais.");
  expect(excluded).toContain(`href="/ativos/${reserve}">Reserva</a>`);
  expect(excluded).toMatch(/Nubank.*R\$ 123,45.*Voltar a considerar/);
  expect(excluded).not.toMatch(/%|total/i);
  expect(await wallet({ classe: "acao" })).toContain("Reserva");

  const home = await overview();
  expect(home).toMatch(/Patrimônio total.*?R\$ 300,00.*?href="\/carteira">1 posição desconsiderada/);
  expect(home).toMatch(/Alocação.*CDB.*100,00%/);
  expect(home).not.toMatch(/RDB|Reserva/);
  const detail = await assetPage(reserve);
  expect(detail).toContain("Desconsiderada: fora do patrimônio, dos gráficos e dos percentuais. Os dados continuam sendo atualizados.");
  expect(detail).toMatch(/Valor total<\/p><h2[^>]*>R\$ 123,45/);
  expect(detail).toContain("Voltar a considerar");

  expect(await setDisregarded(reserve, false)).toEqual({ ok: true, mensagem: "Posição de volta ao patrimônio." });
  expect(revalidatePath).toHaveBeenNthCalledWith(2, "/", "layout");
  const restored = await wallet();
  expect(restored).toMatch(/R\$ 423,45.*<table.*Reserva.*<\/table>/);
  expect(restored).not.toContain("Desconsideradas");
  expect(await overview()).toMatch(/R\$ 423,45.*Alocação.*RDB/);
  expect(await assetPage(reserve)).toContain("Desconsiderar");
});

it("mantém o acesso às posições quando todas estão desconsideradas", async () => {
  await setDisregarded(reserve, true);
  await setDisregarded(deposit, true);
  const list = await wallet();
  const home = await overview();
  for (const page of [list, home]) {
    expect(page).toContain("Todas as posições estão desconsideradas.");
    expect(page).not.toMatch(/Esta carteira ainda não tem posições|Patrimônio total/);
  }
  expect(list.match(/Voltar a considerar/g)).toHaveLength(2);
  expect(home).toContain('href="/carteira">2 posições desconsideradas');
});
