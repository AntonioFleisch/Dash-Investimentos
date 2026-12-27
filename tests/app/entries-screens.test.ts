import { createElement, type ComponentProps } from "react";
import { prerender } from "react-dom/static";
import { beforeAll, expect, it, vi } from "vitest";
import { Entries } from "@/app/(app)/lancamentos/entries";
import { getDb } from "@/lib/db/client";
import { accounts, assets, positionSnapshots, transactions } from "@/lib/db/schema";
import { createTestDb } from "../helpers/db";

const { get } = vi.hoisted(() => ({ get: vi.fn(() => ({ value: "pessoal" })) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({ requireSession: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ getDb: vi.fn() }));

const edit = crypto.randomUUID();

beforeAll(async () => {
  const db = await createTestDb();
  vi.mocked(getDb).mockReturnValue(db);
  const origin = { portfolioId: "pessoal", connectorId: "manual" };
  const accountId = crypto.randomUUID();
  const assetId = crypto.randomUUID();
  await db.insert(accounts).values({ ...origin, id: accountId, descricao: "Conta teste", institutionId: "rico" });
  await db.insert(assets).values({
    ...origin, id: assetId, nome: "Aplicação exterior", classe: "rdb", natureza: "renda_fixa",
    exposicao: "internacional", moeda: "USD",
  });
  const entry = { ...origin, accountId, assetId, data: "2026-03-25" };
  await db.insert(positionSnapshots).values({ ...entry, id: crypto.randomUUID(), saldoInformado: "1234.56" });
  await db.insert(transactions).values({
    ...entry, id: edit, tipo: "provento", moeda: "USD", valor: "17.89", fluxo: "nenhum",
    hash: crypto.randomUUID(), sourceRef: crypto.randomUUID(),
  });
}, 60000);

async function entries(props: ComponentProps<typeof Entries> = {}) {
  const { prelude } = await prerender(createElement(Entries, props));
  return (await new Response(prelude).text()).replaceAll("<!-- -->", "");
}

it("lista o saldo na moeda da aplicação em USD", async () => {
  const page = await entries({ section: "saldos" });
  expect(page).toContain("USD 1.234,56");
  expect(page).not.toContain("R$");
});

it("preserva USD no campo oculto moeda ao editar", async () => {
  const page = await entries({ section: "movimentacoes", edit });
  const field = page.match(/<input\b[^>]*\bname="moeda"[^>]*>/)?.[0];
  expect(field).toContain('type="hidden"');
  expect(field).toContain('value="USD"');
});

it("edita provento sem preço unitário nem taxas", async () => {
  const page = await entries({ section: "movimentacoes", edit });
  expect(page).toContain("Valor líquido");
  expect(page).toContain('name="valor"');
  expect(page).not.toContain('name="precoUnitario"');
  expect(page).not.toContain('name="taxas"');
});

it("oculta os lançamentos pessoais na Demo", async () => {
  get.mockReturnValueOnce({ value: "demo" });
  const page = await entries();
  expect(page).toContain("Lançamentos manuais só na carteira pessoal.");
  expect(page).not.toContain("Conta teste");
  expect(page).not.toContain("Aplicação exterior");
  expect(page).not.toContain("1.234,56");
  expect(page).not.toContain("17,89");
});
