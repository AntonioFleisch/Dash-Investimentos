import "server-only";
import type { ConnectorId } from "@/lib/domain/types";
import type { Connector } from "./base";
import * as b3 from "./b3-import";
import * as pluggy from "./pluggy";
import * as mb from "./mercado-bitcoin";

const institutions = ["rico", "tesouro_direto", "nubank", "mercado_bitcoin"];

export const CONNECTORS: Readonly<Record<ConnectorId, Connector>> = {
  demo: {
    id: "demo", nome: "Dados de demonstração",
    validateConfig: () => ({ ok: true }),
    getCapabilities: () => ({
      capacidade: "disponivel", sincronizar: false, importarArquivo: false, lancamentoManual: false,
      instituicoes: [...institutions], descricao: "Dados fictícios recriados pelo comando pnpm db:seed.",
    }),
  },
  manual: {
    id: "manual", nome: "Lançamentos manuais",
    validateConfig: () => ({ ok: true }),
    getCapabilities: () => ({
      capacidade: "disponivel", sincronizar: false, importarArquivo: false, lancamentoManual: true,
      instituicoes: [...institutions], descricao: "Cadastre contas, aplicações, movimentações e saldos na carteira pessoal.",
    }),
  },
  b3_import: {
    id: "b3_import", nome: "Importação de arquivos B3",
    validateConfig: () => ({ ok: true }),
    getCapabilities: b3.getCapabilities,
    importFile: b3.importFile,
  },
  pluggy: {
    id: "pluggy", nome: "Nubank (Open Finance)",
    validateConfig: pluggy.validateConfig,
    getCapabilities: pluggy.getCapabilities,
    sync: pluggy.sync,
  },
  mercado_bitcoin: {
    id: "mercado_bitcoin", nome: "Mercado Bitcoin",
    validateConfig: mb.validateConfig,
    getCapabilities: mb.getCapabilities,
    sync: mb.sync,
  },
};

export function getConnector(id: ConnectorId): Connector {
  return CONNECTORS[id];
}
