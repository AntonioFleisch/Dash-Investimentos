import { createHash } from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import type { ConnectorContext, UploadedFile } from "@/lib/connectors/base";
import { B3_MAX_BYTES } from "@/lib/connectors/limits";
import { CONNECTORS } from "@/lib/connectors/registry";
import { listSyncRuns, runConnector } from "@/lib/connectors/sync-runs";
import { positionSnapshots, transactions } from "@/lib/db/schema";
import { createTestDb } from "../helpers/db";

let ctx: ConnectorContext;
beforeAll(async () => {
  ctx = { db: await createTestDb(), portfolioId: "pessoal", now: new Date("2026-01-01") };
}, 30000);
afterEach(() => vi.restoreAllMocks());

it("declara a capacidade e as instituições da B3", () => {
  expect(CONNECTORS.b3_import.getCapabilities({})).toMatchObject({
    importarArquivo: true, instituicoes: ["rico", "tesouro_direto"], capacidade: "disponivel",
  });
});

function upload(nome: string, bytes = new Uint8Array([1, 2, 3])): UploadedFile {
  return { nome, bytes, tamanho: bytes.length };
}

it.each(["teste.xls", "teste.csv", "teste"])("recusa %s", async (nome) => {
  const { result } = await runConnector(ctx, "b3_import", { file: upload(nome) });
  expect(result).toMatchObject({ resultado: "erro", erros: ["Envie um arquivo .xlsx."] });
});

it("valida os bytes reais mesmo com tamanho declarado incorreto", async () => {
  const file = { ...upload("teste.xlsx", new Uint8Array(B3_MAX_BYTES + 1)), tamanho: 1 };
  const { result } = await runConnector(ctx, "b3_import", { file });
  expect(result).toMatchObject({ resultado: "erro", erros: ["O arquivo excede o limite de 4 MB."] });
});

it("registra somente metadados de um arquivo no limite e não escreve no disco", async ({ onTestFinished }) => {
  const spies = [
    vi.spyOn(fs, "writeFile"), vi.spyOn(fs, "writeFileSync"), vi.spyOn(fs.promises, "writeFile").mockResolvedValue(undefined),
    vi.spyOn(fs, "createWriteStream"),
  ];
  syncBuiltinESMExports();
  onTestFinished(syncBuiltinESMExports); // Depois de restoreAllMocks no afterEach.
  const file = upload("../" + "a".repeat(260) + ".XLSX", new Uint8Array(B3_MAX_BYTES));
  const arquivoHash = createHash("sha256").update(file.bytes).digest("hex");
  const arquivoNome = file.nome.slice(0, 255);
  const { result, syncRunId } = await runConnector({ ...ctx, now: new Date("2026-01-02") }, "b3_import", { file });
  for (const spy of spies) expect(spy.mock.calls.length).toBe(0);
  expect(result.resultado).toBe("erro");
  expect(result.metadados).toEqual({ arquivoHash, arquivoNome, arquivoTamanho: String(B3_MAX_BYTES) });
  expect((await listSyncRuns(ctx.db, "pessoal", 1))[0]).toMatchObject({
    id: syncRunId, resultado: "erro", arquivoHash, arquivoNome, arquivoTamanho: B3_MAX_BYTES,
    registrosProcessados: 0, finalizadoEm: expect.any(Date),
  });
  expect(await ctx.db.select().from(transactions)).toHaveLength(0);
  expect(await ctx.db.select().from(positionSnapshots)).toHaveLength(0);
});
