import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readCdi } from "@/lib/market/cdi";

const request = vi.fn<typeof fetch>();
const read = () => readCdi("2026-12-23", "2026-12-28");
const failure = "Não foi possível ler o CDI do Banco Central.";
const row = { data: "23/12/2026", valor: "0.050788" };

beforeEach(() => {
  request.mockReset();
  vi.stubGlobal("fetch", request);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("CDI diário do Banco Central", () => {
  it("envia só as datas e o formato, preserva os dígitos e não preenche lacunas", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const precise = "0.999999999999999999999";
    request.mockResolvedValue(Response.json([
      row, { data: "24/12/2026", valor: "0" }, { data: "28/12/2026", valor: precise },
    ]));
    expect(await read()).toEqual([
      { data: "2026-12-23", taxa: row.valor }, { data: "2026-12-24", taxa: "0" },
      { data: "2026-12-28", taxa: precise },
    ]);
    expect(timeout).toHaveBeenCalledWith(10_000);
    expect(request).toHaveBeenCalledExactlyOnceWith(
      "https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados?formato=json&dataInicial=23/12/2026&dataFinal=28/12/2026",
      { cache: "no-store", redirect: "error", signal: timeout.mock.results[0]?.value },
    );
  });

  it("admite dez anos e rejeita um dia a mais antes do pedido", async () => {
    request.mockResolvedValue(Response.json([row]));
    await expect(readCdi("2016-12-23", "2026-12-23")).resolves.toHaveLength(1);
    await expect(readCdi("2016-12-23", "2026-12-24")).rejects.toThrow();
    expect(request).toHaveBeenCalledOnce();
  });

  it.each([
    ["repetida", [row, row]],
    ["fora de ordem", [{ ...row, data: "24/12/2026" }, row]],
    ["impossível", [{ ...row, data: "29/02/2026" }]],
    ["sem zero à esquerda", [{ ...row, data: "3/12/2026" }]],
    ["em ISO", [{ ...row, data: "2026-12-23" }]],
  ] as const)("recusa data %s", async (_, rows) => {
    request.mockResolvedValue(Response.json(rows));
    await expect(read()).rejects.toThrow(failure);
  });

  it.each(["", "-0.01", "0,1", "1", "1.1", "1e-2", ".05", "0."])("recusa valor '%s'", async (valor) => {
    request.mockResolvedValue(Response.json([{ ...row, valor }]));
    await expect(read()).rejects.toThrow(failure);
  });

  it("recusa valor numérico em vez de texto", async () => {
    request.mockResolvedValue(new Response('[{"data":"23/12/2026","valor":0.050788}]'));
    await expect(read()).rejects.toThrow(failure);
  });

  it("não registra nem propaga detalhes de HTTP, HTML, validação, rede ou timeout", async () => {
    const logs = (["error", "warn", "log", "info", "debug"] as const)
      .map((key) => vi.spyOn(console, key).mockImplementation(() => {}));
    request.mockResolvedValueOnce(new Response("sem dias", { status: 404 }))
      .mockResolvedValueOnce(new Response("indisponível", { status: 503 }))
      .mockResolvedValueOnce(new Response("<html>detalhe</html>"))
      .mockResolvedValueOnce(Response.json([{ ...row, valor: "inválido" }]))
      .mockRejectedValueOnce(new Error("falha de rede"))
      .mockRejectedValueOnce(new DOMException("tempo esgotado", "TimeoutError"));
    for (let i = 0; i < 6; i++) {
      await expect(read()).rejects.toEqual(new Error(failure));
    }
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  });
});
