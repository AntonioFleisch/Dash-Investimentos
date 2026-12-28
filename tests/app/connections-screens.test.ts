import { readFileSync } from "node:fs";
import { createElement } from "react";
import { prerender } from "react-dom/static";
import { beforeAll, expect, it, vi } from "vitest";
import Connections from "@/app/(app)/conexoes/page";
import { getDb } from "@/lib/db/client";
import { syncRuns } from "@/lib/db/schema";
import { createTestDb } from "../helpers/db";

vi.mock("@/lib/auth/session", () => ({ requireSession: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ getDb: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "pessoal" }) }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

beforeAll(async () => {
  const db = await createTestDb();
  vi.mocked(getDb).mockReturnValue(db);
  await db.insert(syncRuns).values({
    id: crypto.randomUUID(), portfolioId: "demo", connectorId: "demo", resultado: "sucesso",
    iniciadoEm: new Date("2026-11-30T15:00:00Z"), registrosProcessados: 37,
  });
}, 60000);

async function connectorBlock(title: string) {
  const { prelude } = await prerender(createElement(Connections));
  const page = await new Response(prelude).text();
  const block = page.match(/<section\b[^>]*>[\s\S]*?<\/section>/g)?.find((s) => s.includes("<h2>" + title + "</h2>"));
  expect(block).toBeDefined();
  return block!;
}

it("mostra a execução da Demo com a carteira pessoal selecionada", async () => {
  const demo = await connectorBlock("Dados de demonstração");
  expect(demo).toContain(">Sucesso<");
  expect(demo).toContain(">37<");
  expect(demo).toContain("30/11/2026");
  expect(demo).not.toContain("Nunca");
});

it("oferece o link manual sem resultado, datas ou Nunca", async () => {
  const manual = await connectorBlock("Lançamentos manuais");
  expect(manual).toContain('href="/lancamentos"');
  expect(manual).not.toMatch(/Último resultado|Última tentativa|Último sucesso|Nunca|Sem execução|Registros processados|Erro recente/);
});

it("envia o arquivo da B3 com redirect manual", () => {
  // O prerender não dispara submit. Restrinja a verificação às opções do fetch do upload.
  const source = readFileSync("src/app/(app)/conexoes/forms.tsx", "utf8");
  const options = source.match(/fetch\(\s*["']\/conexoes\/b3\/upload["']\s*,\s*\{([^}]*)\}/)?.[1];
  expect(options).toMatch(/\bredirect\s*:\s*["']manual["']/);
});

it.each([false, true])("mostra o cartão e a ação do Nubank com configuração %s", async (configured) => {
  vi.stubEnv("PLUGGY_CLIENT_ID", "teste");
  vi.stubEnv("PLUGGY_CLIENT_SECRET", configured ? "ficticio" : "  ");
  vi.stubEnv("PLUGGY_ITEM_ID", "conexao-ficticia");
  try {
    const card = await connectorBlock("Nubank (Open Finance)");
    expect(card).toContain(configured ? ">Disponível<" : ">Não configurado<");
    expect(card).toContain(configured ? "eles contariam em dobro." : "Faltam as chaves da Pluggy no servidor");
    expect(card).toContain('name="connectorId" value="pluggy"');
    expect(card).toContain("Sincronizar");
    if (!configured) expect(card).toMatch(/<button\b[^>]* disabled=""/);
    expect(card).not.toContain("conexao-ficticia");
  } finally {
    vi.unstubAllEnvs();
  }
});
