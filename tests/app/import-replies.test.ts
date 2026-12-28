import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { syncConnector } from "@/app/(app)/conexoes/actions";
import { POST } from "@/app/(app)/conexoes/b3/upload/route";
import { requireSession } from "@/lib/auth/session";
import { emptyResult, type ConnectorResult } from "@/lib/connectors/base";
import { B3_MAX_BYTES } from "@/lib/connectors/limits";
import { getConnector } from "@/lib/connectors/registry";
import { getDb, type Db } from "@/lib/db/client";
import { createTestDb } from "../helpers/db";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ requireSession: vi.fn() }));
vi.mock("@/lib/portfolio-selection", () => ({ getSelectedPortfolio: async () => "pessoal" }));
vi.mock("@/lib/db/client", () => ({ getDb: vi.fn() }));

let db: Db;
beforeAll(async () => { db = await createTestDb(); }, 60000);
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getDb).mockReturnValue(db);
});
afterEach(() => vi.restoreAllMocks());

const filename = "extrato-privado-9123.xlsx";

function upload(size = 1) {
  const body = new FormData();
  body.set("arquivo", new File([new Uint8Array(size)], filename));
  return POST(new Request("http://localhost/conexoes/b3/upload", { method: "POST", body }));
}

function sync() {
  const form = new FormData();
  form.set("connectorId", "mercado_bitcoin");
  return syncConnector(form);
}

function success(): ConnectorResult {
  const result = emptyResult();
  result.resultado = "sucesso";
  result.avisos = ["Linha 2."];
  result.lote.ativos.push({
    chave: "x", nome: "Teste", classe: "acao", natureza: "renda_variavel", exposicao: "nacional", moeda: "BRL",
  });
  result.lote.precos.push({ ativo: "x", data: "2026-01-05", moeda: "BRL", valor: "10", fonte: "b3" });
  return result;
}

function captureLogs() {
  return (["error", "log", "warn", "info", "debug"] as const).map((key) =>
    vi.spyOn(console, key).mockImplementation(() => {}));
}

it("responde ao upload com a contagem gravada e de avisos", async () => {
  vi.spyOn(getConnector("b3_import"), "importFile").mockResolvedValueOnce(success());
  const response = await upload();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({ resultado: "sucesso", mensagem: "Importação concluída: 1 preço. Há 1 aviso." });
});

it.each([[0, 400], [B3_MAX_BYTES + 1, 413]])("recusa %i bytes com HTTP %i sem registrar o nome", async (size, status) => {
  const logs = captureLogs();
  const connector = vi.spyOn(getConnector("b3_import"), "importFile");
  expect((await upload(size)).status).toBe(status);
  expect(connector).not.toHaveBeenCalled();
  for (const log of logs) expect(log).not.toHaveBeenCalled();
});

it("devolve o erro do conector sem registrar o nome do arquivo", async () => {
  const logs = captureLogs();
  vi.spyOn(getConnector("b3_import"), "importFile").mockResolvedValueOnce(emptyResult("Formato inválido."));
  const response = await upload();
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ resultado: "erro", mensagem: "Formato inválido." });
  for (const log of logs) expect(log).not.toHaveBeenCalled();
});

it("protege o nome nos logs e na resposta se o conector lançar uma exceção", async () => {
  const logs = captureLogs();
  vi.spyOn(getConnector("b3_import"), "importFile").mockRejectedValueOnce(new Error(filename));
  const response = await upload();
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ resultado: "erro", mensagem: "Não foi possível executar o conector." });
  for (const log of logs) expect(log).not.toHaveBeenCalled();
});

it("informa a falha de gravação sem expor dados do lote inválido", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const result = success();
  result.lote.ativos = [];
  vi.spyOn(getConnector("b3_import"), "importFile").mockResolvedValueOnce(result);
  const response = await upload();
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({
    resultado: "erro", mensagem: "Não foi possível gravar os dados. Nada foi alterado.",
  });
  expect(log.mock.calls).toEqual([["Falha ao gravar a importação.", ""]]);
});

it("sincroniza e revalida o layout inteiro após gravar", async () => {
  vi.spyOn(getConnector("mercado_bitcoin"), "sync").mockResolvedValueOnce(success());
  expect(await sync()).toEqual({ ok: true, mensagem: "Importação concluída: 1 preço. Há 1 aviso." });
  expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
});

it("devolve a primeira mensagem do conector quando a sincronização falha", async () => {
  vi.spyOn(getConnector("mercado_bitcoin"), "sync").mockResolvedValueOnce(emptyResult("Consulta indisponível."));
  expect(await sync()).toEqual({ ok: false, mensagem: "Consulta indisponível." });
  expect(revalidatePath).toHaveBeenCalledWith("/conexoes");
});

it("sem sessão, as duas entradas redirecionam antes de executar o conector", async () => {
  const b3 = vi.spyOn(getConnector("b3_import"), "importFile");
  const mb = vi.spyOn(getConnector("mercado_bitcoin"), "sync");
  for (const action of [upload, sync]) {
    vi.mocked(requireSession).mockImplementationOnce(async () => redirect("/login"));
    await expect(action()).rejects.toThrow("NEXT_REDIRECT");
  }
  expect(b3).not.toHaveBeenCalled();
  expect(mb).not.toHaveBeenCalled();
  expect(getDb).not.toHaveBeenCalled();
});
