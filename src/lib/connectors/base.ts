import type { Db } from "@/lib/db/create";
import type { NewAsset } from "@/lib/db/schema";
import type {
  ConnectorId, InstitutionId, IsoDate, PortfolioId, Price, PriceSource, Snapshot, TipoMovimentacao, Transaction,
} from "@/lib/domain/types";

export type Capacidade = "nao_implementado" | "nao_configurado" | "disponivel";
export type SyncResultado = "em_processamento" | "sucesso" | "erro" | "nao_implementado";
export interface ConnectorCapabilities {
  capacidade: Capacidade;
  sincronizar: boolean;
  importarArquivo: boolean;
  lancamentoManual: boolean;
  instituicoes: InstitutionId[];
  descricao: string;
}

export interface ImportedAccount {
  chave: string;
  institutionId: InstitutionId;
  custodiante: string | null;
  descricao: string;
}
export type ImportedAsset = { chave: string } &
  Omit<NewAsset, "id" | "portfolioId" | "connectorId" | "sourceId">;
export type ImportedTransaction = {
  conta: string;
  ativo: string | null;
  sourceRef: string;
  tipo: Exclude<TipoMovimentacao, "transferencia">;
} & Pick<Transaction, "data" | "quantidade" | "precoUnitario" | "valor" | "taxas" | "moeda">;
export type ImportedPosition = { conta: string; ativo: string } &
  Pick<Snapshot, "data" | "quantidade" | "saldoInformado" | "estimado">;
export type ImportedPrice = { ativo: string; fonte: PriceSource } &
  Pick<Price, "data" | "valor" | "moeda">;

export interface ImportBatch {
  contas: ImportedAccount[];
  ativos: ImportedAsset[];
  transacoes: ImportedTransaction[];
  posicoes: ImportedPosition[];
  precos: ImportedPrice[];
}

export interface ConnectorResult {
  resultado: Exclude<SyncResultado, "em_processamento">;
  lote: ImportBatch;
  avisos: string[];
  erros: string[];
  metadados: Record<string, string>;
}

export interface ConnectorContext { db: Db; portfolioId: PortfolioId; now: Date }
export interface UploadedFile { nome: string; tamanho: number; bytes: Uint8Array; dataPosicao?: IsoDate }
export interface Connector {
  id: ConnectorId;
  nome: string;
  validateConfig(env: Record<string, string | undefined>): { ok: true } | { ok: false; motivo: string };
  getCapabilities(env: Record<string, string | undefined>): ConnectorCapabilities;
  sync?(ctx: ConnectorContext): Promise<ConnectorResult>;
  importFile?(ctx: ConnectorContext, file: UploadedFile): Promise<ConnectorResult>;
}

export function emptyResult(error?: string): ConnectorResult {
  return {
    resultado: error ? "erro" : "nao_implementado",
    lote: { contas: [], ativos: [], transacoes: [], posicoes: [], precos: [] },
    avisos: [], erros: error ? [error] : [], metadados: {},
  };
}
