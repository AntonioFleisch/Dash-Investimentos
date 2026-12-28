import "server-only";
import { createHash } from "node:crypto";
import { todayInSaoPaulo } from "@/lib/domain/dates";
import { emptyResult, type Connector } from "./base";
import { readStatement } from "./b3-statement";
import { readWorkbook } from "./b3-workbook";
import { B3_ACCEPTED_EXTENSION, B3_MAX_BYTES } from "./limits";

export const getCapabilities: Connector["getCapabilities"] = () => ({
  capacidade: "disponivel", sincronizar: false, importarArquivo: true, lancamentoManual: false,
  instituicoes: ["rico", "tesouro_direto"], descricao: "Importa os extratos de Movimentação e de Posição da Área do Investidor.",
});

export const importFile: NonNullable<Connector["importFile"]> = async ({ now }, { nome, bytes, dataPosicao }) => {
  if (!nome.toLowerCase().endsWith(B3_ACCEPTED_EXTENSION)) {
    return emptyResult("Envie um arquivo .xlsx.");
  }
  if (bytes.length > B3_MAX_BYTES) return emptyResult("O arquivo excede o limite de 4 MB.");
  const metadados = {
    arquivoHash: createHash("sha256").update(bytes).digest("hex"),
    arquivoNome: Array.from(nome.replaceAll("\0", "")).slice(0, 255).join(""),
    arquivoTamanho: String(bytes.length),
  };
  let sheets;
  try {
    sheets = readWorkbook(bytes);
  } catch {
    return { ...emptyResult("Não foi possível ler o arquivo. Baixe o extrato de novo, em Excel."), metadados };
  }
  return { ...readStatement(sheets, todayInSaoPaulo(now), dataPosicao), metadados };
};
