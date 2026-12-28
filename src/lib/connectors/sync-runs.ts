import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq, lt } from "drizzle-orm";
import type { Db } from "@/lib/db/create";
import { syncRuns, type SyncRunRow } from "@/lib/db/schema";
import type { ConnectorId, PortfolioId } from "@/lib/domain/types";
import { emptyResult, type ConnectorContext, type ConnectorResult, type UploadedFile } from "./base";
import { persistBatch, type BatchResult } from "./persist-batch";
import { CONNECTORS, getConnector } from "./registry";

export interface ConnectorStatus {
  connectorId: ConnectorId;
  ultimaTentativa: SyncRunRow | null;
  ultimoSucesso: SyncRunRow | null;
  erroRecente: string | null;
  registrosProcessados: number | null;
}

const failure = "Não foi possível executar o conector.";

const saveFailure = "Não foi possível gravar os dados. Nada foi alterado.";

function postgresCode(error: unknown) {
  const cause = error instanceof Error && error.cause ? error.cause : error;
  if (typeof cause !== "object" || !cause || !("code" in cause)) return "";
  return typeof cause.code === "string" && /^[0-9A-Z]{5}$/.test(cause.code) ? cause.code : "";
}

export async function runConnector(
  ctx: ConnectorContext, connectorId: ConnectorId, action: "sync" | { file: UploadedFile },
): Promise<{ syncRunId: string; result: ConnectorResult; gravacao: BatchResult | null }> {
  await ctx.db.update(syncRuns).set({
    resultado: "erro", erro: "Execução interrompida.", finalizadoEm: ctx.now, registrosProcessados: 0,
  }).where(and(
    eq(syncRuns.portfolioId, ctx.portfolioId), eq(syncRuns.resultado, "em_processamento"),
    lt(syncRuns.iniciadoEm, new Date(ctx.now.getTime() - 15 * 60_000)),
  ));

  const syncRunId = randomUUID();
  await ctx.db.insert(syncRuns).values({
    id: syncRunId, connectorId, portfolioId: ctx.portfolioId,
    iniciadoEm: ctx.now, resultado: "em_processamento",
  });

  let result: ConnectorResult;
  try {
    const connector = getConnector(connectorId);
    const run = action === "sync" ? connector.sync?.(ctx) : connector.importFile?.(ctx, action.file);
    result = run ? await run : emptyResult("Ação indisponível para este conector.");
  } catch {
    result = emptyResult(failure);
  }
  const { arquivoHash, arquivoNome } = result.metadados;
  const metadata = {
    arquivoHash, arquivoNome,
    arquivoTamanho: arquivoHash && action !== "sync" ? action.file.bytes.length : null,
  };
  if (result.resultado === "sucesso") {
    const { lote, avisos } = result;
    try {
      return await ctx.db.transaction(async (tx) => {
        const gravacao = await persistBatch(tx, { portfolioId: ctx.portfolioId, connectorId, syncRunId }, lote);
        const warnings = [...avisos];
        if (gravacao.repetidos.length) {
          warnings.push(`Também há lançamentos de outra fonte para ${gravacao.repetidos.join(", ")}. ` +
            "Se forem os mesmos investimentos, exclua os manuais: eles contam em dobro.");
        }
        await tx.update(syncRuns).set({
          ...metadata, resultado: "sucesso", finalizadoEm: new Date(), avisos: warnings,
          registrosProcessados: lote.transacoes.length + lote.posicoes.length + lote.precos.length,
        }).where(eq(syncRuns.id, syncRunId));
        return { syncRunId, result: { ...result, avisos: warnings }, gravacao };
      });
    } catch (error) {
      console.error("Falha ao gravar a importação.", postgresCode(error));
      result = { ...result, resultado: "erro", erros: [saveFailure] };
    }
  }
  await ctx.db.update(syncRuns).set({
    ...metadata, resultado: result.resultado, finalizadoEm: new Date(), avisos: result.avisos,
    registrosProcessados: 0, erro: result.resultado === "erro" ? result.erros[0] ?? failure : null,
  }).where(eq(syncRuns.id, syncRunId));
  return { syncRunId, result, gravacao: null };
}

const latestFirst = [desc(syncRuns.iniciadoEm), desc(syncRuns.id)];

export async function listSyncRuns(db: Db, portfolioId: PortfolioId, limit: number): Promise<SyncRunRow[]> {
  return db.select().from(syncRuns).where(eq(syncRuns.portfolioId, portfolioId))
    .orderBy(...latestFirst).limit(limit);
}

export async function getConnectorStatuses(db: Db, portfolioId: PortfolioId): Promise<ConnectorStatus[]> {
  const latest = (successOnly: boolean) => db.selectDistinctOn([syncRuns.connectorId]).from(syncRuns)
    .where(and(eq(syncRuns.portfolioId, portfolioId), successOnly ? eq(syncRuns.resultado, "sucesso") : undefined))
    .orderBy(syncRuns.connectorId, ...latestFirst);
  const [attempts, successes] = await Promise.all([latest(false), latest(true)]);
  return Object.values(CONNECTORS).map(({ id }) => {
    const ultimaTentativa = attempts.find((run) => run.connectorId === id) ?? null;
    return {
      connectorId: id, ultimaTentativa,
      ultimoSucesso: successes.find((run) => run.connectorId === id) ?? null,
      erroRecente: ultimaTentativa?.erro ?? null,
      registrosProcessados: ultimaTentativa?.registrosProcessados ?? null,
    };
  });
}
