import { afterEach, beforeAll, expect, it, vi } from "vitest";
import type { ConnectorContext } from "@/lib/connectors/base";
import { getConnector } from "@/lib/connectors/registry";
import { runConnector } from "@/lib/connectors/sync-runs";
import { createTestDb } from "../helpers/db";

let ctx: ConnectorContext;
beforeAll(async () => {
  ctx = { db: await createTestDb(), portfolioId: "pessoal", now: new Date("2026-01-01") };
}, 30000);
afterEach(() => vi.restoreAllMocks());

it("valida as credenciais sem alterar a capacidade do Mercado Bitcoin", () => {
  const mb = getConnector("mercado_bitcoin");
  const env = { MB_API_KEY: "teste-chave", MB_API_SECRET: "teste-segredo" };
  expect(mb.validateConfig(env)).toEqual({ ok: true });
  for (const partial of [{}, { ...env, MB_API_KEY: " " }, { ...env, MB_API_SECRET: "" }]) {
    const result = mb.validateConfig(partial);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("teste-");
    expect(mb.getCapabilities(partial)).toEqual(mb.getCapabilities(env));
  }
  expect(mb.getCapabilities(env)).toMatchObject({ capacidade: "nao_implementado", sincronizar: true });
});

it("não consulta o Mercado Bitcoin", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Sem rede"));
  const { result } = await runConnector(ctx, "mercado_bitcoin", "sync");
  expect(fetch).not.toHaveBeenCalled();
  expect(result.resultado).toBe("nao_implementado");
});
