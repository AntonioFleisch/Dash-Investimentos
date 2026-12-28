import { createElement, type ReactElement } from "react";
import { prerender } from "react-dom/static";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import Institutions from "@/app/(app)/instituicoes/page";
import Overview from "@/app/(app)/page";
import { getDb } from "@/lib/db/client";
import { accounts, assets, positionSnapshots } from "@/lib/db/schema";
import { createTestDb } from "../helpers/db";

vi.mock("@/lib/auth/session", () => ({ requireSession: async () => ({ expiresAt: new Date() }) }));
vi.mock("@/lib/db/client", () => ({ getDb: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "pessoal" }) }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/instituicoes" }));

beforeAll(async () => {
  const db = await createTestDb();
  vi.mocked(getDb).mockReturnValue(db);
  const origin = { portfolioId: "pessoal", connectorId: "manual" };
  const rico = crypto.randomUUID();
  const nubank = crypto.randomUUID();
  const assetId = crypto.randomUUID();
  await db.insert(accounts).values([
    { ...origin, id: rico, descricao: "Principal", institutionId: "rico" },
    { ...origin, id: nubank, descricao: "Reserva", institutionId: "nubank" },
  ]);
  await db.insert(assets).values({
    ...origin, id: assetId, nome: "Aplicação", classe: "rdb", natureza: "renda_fixa", exposicao: "nacional", moeda: "BRL",
  });
  await db.insert(positionSnapshots).values([
    { ...origin, id: crypto.randomUUID(), assetId, accountId: rico, data: "2026-10-20", saldoInformado: "300" },
    { ...origin, id: crypto.randomUUID(), assetId, accountId: nubank, data: "2026-10-10", saldoInformado: "100" },
  ]);
}, 60000);

beforeEach(() => {
  vi.setSystemTime(new Date("2026-11-25T12:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

async function html(element: ReactElement) {
  const { prelude } = await prerender(element);
  return (await new Response(prelude).text()).replaceAll("<!-- -->", "");
}

function overview() {
  return html(createElement(Overview, { searchParams: Promise.resolve({}) }));
}

it("sinaliza apenas o saldo de 46 dias no total e em Maiores posições", async () => {
  const page = await overview();
  expect(page).toContain("1 posição desatualizada · desde 10/10/2026");
  const cell = page.match(/<td[^>]*>R\$ 100,00.*?<\/td>/)?.[0];
  expect(cell).toContain("Desatualizado · 10/10/2026");
  expect(page).not.toContain("Desatualizado · 20/10/2026");
});

it("usa a data mais antiga no aviso de várias posições", async () => {
  vi.setSystemTime(new Date("2026-12-10T12:00:00Z"));
  const page = await overview();
  expect(page).toContain("2 posições desatualizadas · desde 10/10/2026");
  expect(page).toContain("Desatualizado · 20/10/2026");
  expect(page).toContain("Desatualizado · 10/10/2026");
});

it("não exibe avisos com saldos de até 45 dias", async () => {
  vi.setSystemTime(new Date("2026-11-24T12:00:00Z"));
  const page = await overview();
  expect(page).toContain("R$ 400,00");
  expect(page).not.toMatch(/desatualiz/i);
});

it("distingue os cartões fora do filtro e preserva seus links", async () => {
  const page = await html(createElement(Institutions, { searchParams: Promise.resolve({ agrupamento: "rico" }) }));
  expect(page).toContain("R$ 300,00");
  expect(page).not.toContain("R$ 100,00");
  expect(page).not.toContain("Sem posições");
  expect(page.match(/Fora do filtro/g)).toHaveLength(3);
  expect(page.match(/da carteira · 1 posição/g)).toHaveLength(1);
  expect(page).not.toContain("0 posições");
  expect(page).toContain('href="/carteira?agrupamento=nubank"');
});

it("sem filtro de instituição, mantém valores e cartões sem posições", async () => {
  const page = await html(createElement(Institutions, { searchParams: Promise.resolve({}) }));
  expect(page).not.toContain("Fora do filtro");
  expect(page).toContain("R$ 300,00");
  expect(page).toContain("R$ 100,00");
  expect(page.match(/Sem posições/g)).toHaveLength(2);
  expect(page.match(/0 posições/g)).toHaveLength(2);
});
