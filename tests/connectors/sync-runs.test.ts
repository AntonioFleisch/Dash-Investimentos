import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { emptyResult, type ConnectorContext } from "@/lib/connectors/base";
import { CONNECTORS } from "@/lib/connectors/registry";
import { getConnectorStatuses, runConnector } from "@/lib/connectors/sync-runs";
import { connectors, syncRuns } from "@/lib/db/schema";
import { createTestDb } from "../helpers/db";

let ctx: ConnectorContext;
beforeAll(async () => {
  ctx = { db: await createTestDb(), portfolioId: "pessoal", now: new Date("2026-01-01") };
}, 30000);
afterEach(() => vi.restoreAllMocks());

it("mantém o registry alinhado às FKs e as capacidades de Demo e Manual", async () => {
  const ids = (await ctx.db.select().from(connectors)).map((c) => c.id).sort();
  expect(Object.keys(CONNECTORS).sort()).toEqual(ids);
  expect(CONNECTORS.demo.getCapabilities({})).toMatchObject({ capacidade: "disponivel", sincronizar: false });
  expect(CONNECTORS.manual.getCapabilities({})).toMatchObject({ capacidade: "disponivel", lancamentoManual: true });
});

it("não conta stubs ou falhas como sucesso", async () => {
  const sync = vi.spyOn(CONNECTORS.mercado_bitcoin, "sync").mockResolvedValueOnce(emptyResult());
  await runConnector(ctx, "mercado_bitcoin", "sync");
  const status = async () => (await getConnectorStatuses(ctx.db, "pessoal"))
    .find((s) => s.connectorId === "mercado_bitcoin")!;
  expect((await status()).ultimaTentativa?.resultado).toBe("nao_implementado");
  sync.mockRejectedValueOnce(new Error("detalhe privado"));
  const failure = await runConnector({ ...ctx, now: new Date("2026-01-03") }, "mercado_bitcoin", "sync");
  expect(failure.result.resultado).toBe("erro");
  expect(JSON.stringify(failure)).not.toContain("privado");
  expect((await status()).erroRecente).toBeTruthy();
  expect(JSON.stringify(await status())).not.toContain("privado");
  expect((await getConnectorStatuses(ctx.db, "pessoal")).every((s) => !s.ultimoSucesso)).toBe(true);
  const id = randomUUID();
  await ctx.db.insert(syncRuns).values([
    { id, portfolioId: "pessoal", connectorId: "mercado_bitcoin", iniciadoEm: new Date("2025-12-01"), resultado: "sucesso" },
    { id: randomUUID(), portfolioId: "demo", connectorId: "mercado_bitcoin", iniciadoEm: new Date("2026-01-04"), resultado: "sucesso" },
  ]);
  expect((await status()).ultimoSucesso?.id).toBe(id);
  expect((await status()).ultimaTentativa?.id).toBe(failure.syncRunId);
});
