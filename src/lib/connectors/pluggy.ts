import "server-only";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { assets } from "@/lib/db/schema";
import { todayInSaoPaulo } from "@/lib/domain/dates";
import { emptyResult, type Connector } from "./base";
import { nubankBatch } from "./nubank-batch";
import { readPluggy, type PluggyConfig } from "./pluggy-client";

const missing = "Faltam as chaves da Pluggy no servidor: PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET e PLUGGY_ITEM_ID.";
const description = "Lê seus RDBs pelo Open Finance, por meio da Pluggy. Se você já lançou esses RDBs à mão, " +
  "exclua os lançamentos: eles contariam em dobro.";

function config(env: Record<string, string | undefined>): PluggyConfig | null {
  const clientId = env.PLUGGY_CLIENT_ID?.trim();
  const clientSecret = env.PLUGGY_CLIENT_SECRET?.trim();
  const itemId = env.PLUGGY_ITEM_ID?.trim();
  return clientId && clientSecret && itemId ? { clientId, clientSecret, itemId } : null;
}

export const validateConfig: Connector["validateConfig"] = (env) =>
  config(env) ? { ok: true } : { ok: false, motivo: missing };

export const getCapabilities: Connector["getCapabilities"] = (env) => {
  const configured = config(env);
  return {
    capacidade: configured ? "disponivel" : "nao_configurado",
    sincronizar: true, importarArquivo: false, lancamentoManual: false,
    instituicoes: ["nubank"], descricao: configured ? description : missing,
  };
};

export const sync: NonNullable<Connector["sync"]> = async ({ db, portfolioId, now }) => {
  const settings = config(process.env);
  if (!settings) return emptyResult(missing);
  const reading = await readPluggy(settings);
  if (!reading.ok) return emptyResult(reading.erro);

  const known = await db.select({
    chave: sql<string>`${assets.sourceId}`, nome: assets.nome, classe: assets.classe, natureza: assets.natureza,
    exposicao: assets.exposicao, moeda: assets.moeda, emissor: assets.emissor, vencimento: assets.vencimento,
    indexador: assets.indexador, percentualIndexador: assets.percentualIndexador,
    spread: assets.spread, taxaContratada: assets.taxaContratada,
  }).from(assets).where(and(
    eq(assets.portfolioId, portfolioId), eq(assets.connectorId, "pluggy"), isNotNull(assets.sourceId),
  ));
  const batch = nubankBatch(reading.investments, known, todayInSaoPaulo(now));
  return { resultado: "sucesso", ...batch, erros: [], metadados: {} };
};
