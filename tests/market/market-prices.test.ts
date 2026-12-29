import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/db/create";
import { accounts, assets, positionSnapshots, prices, transactions, type NewAsset } from "@/lib/db/schema";
import { addDays } from "@/lib/domain/dates";
import { fetchQuote } from "@/lib/market/brapi";
import { readTreasuryPrices, treasuryKey } from "@/lib/market/tesouro";
import { updateMarketPrices } from "@/lib/market/update-prices";
import { createTestDb } from "../helpers/db";

const request = vi.fn<typeof fetch>();
beforeEach(() => {
  request.mockReset();
  vi.stubGlobal("fetch", request);
  vi.stubEnv("BRAPI_TOKEN", "ficticio");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const precise = "41.04012345678901234567";
function quote(ticker = "PETR4", price = precise, symbol = ticker) {
  return JSON.stringify({ results: [{
    requestedSymbol: ticker, symbol, changed: ticker !== symbol,
    data: { currency: "BRL", regularMarketPrice: "raw", regularMarketTime: "2026-12-24T01:00:00.000Z" },
  }] }).replace('"raw"', price);
}
const unavailable = { ok: false, motivo: "indisponivel" };

describe("brapi", () => {
  it("preserva dígitos e usa o dia de São Paulo e a chave apenas no cabeçalho", async () => {
    request.mockResolvedValue(new Response(quote()));
    expect(await fetchQuote("PETR4", "ficticio")).toEqual({
      ok: true, quote: { data: "2026-12-23", valor: precise, moeda: "BRL" },
    });
    expect(request).toHaveBeenCalledWith("https://brapi.dev/api/v2/stocks/quote?symbols=PETR4", {
      headers: { Authorization: "Bearer ficticio" }, cache: "no-store", redirect: "error", signal: expect.any(AbortSignal),
    });
  });

  it.each([[401, "chave_recusada"], [403, "chave_recusada"], [404, "nao_encontrado"],
    [429, "limite"], [500, "indisponivel"], [503, "indisponivel"]] as const)("trata HTTP %i", async (status, motivo) => {
    request.mockResolvedValue(new Response("ficticio", { status }));
    expect(await fetchQuote("PETR4", "ficticio")).toEqual({ ok: false, motivo });
  });

  it("recusa ticker trocado mesmo quando há preço", async () => {
    request.mockResolvedValue(new Response(quote("PETR4", "12", "ABCD3")));
    expect(await fetchQuote("PETR4", "ficticio")).toEqual({ ok: false, motivo: "ticker_trocado", atual: "ABCD3" });
  });

  it.each(["0", "null", "-1", '"12.34"'])("recusa preço %s", async (price) => {
    request.mockResolvedValue(new Response(quote("PETR4", price)));
    expect(await fetchQuote("PETR4", "ficticio")).toEqual(unavailable);
  });

  it.each(["<html>", '{"results":[]}', quote().replace("BRL", "brl"), quote().replace("PETR4", "OUTR3"),
    quote().replace("2026-12", "2026-13"), quote().replace("]}", ",{}]}")])("rejeita resposta inválida %#", async (body) => {
    request.mockResolvedValue(new Response(body));
    expect(await fetchQuote("PETR4", "ficticio")).toEqual(unavailable);
  });

  it("falhas de rede e timeout não vazam detalhes nem geram log", async () => {
    const logs = (["error", "log", "warn"] as const).map((key) => vi.spyOn(console, key).mockImplementation(() => {}));
    request.mockRejectedValueOnce(new Error("ficticio")).mockRejectedValueOnce(new DOMException("", "TimeoutError"));
    for (let i = 0; i < 2; i++) expect(await fetchQuote("PETR4", "ficticio")).toEqual(unavailable);
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  });
});

const header = "Tipo Titulo;Data Vencimento;Data Base;Taxa Compra Manha;Taxa Venda Manha;PU Compra Manha;PU Venda Manha;PU Base Manha";
const key = "tesouro ipca+|2035-05-15";
const line = (date: string, price = "2629,19", buyRate = "7,12", sellRate = "7,24", buyPrice = "2650,00") =>
  ["Tesouro IPCA+", "15/05/2035", date, buyRate, sellRate, buyPrice, "2630,00", price].join(";");
const recent = line("23/12/2026");
const csv = (...lines: string[]) => [header, ...lines].join("\r\n");
const read = () => readTreasuryPrices(new Set([key]), "2026-12-20");

function timeoutResponse(text: string) {
  let sent = false;
  return new Response(new ReadableStream({
    pull(controller) {
      if (sent) controller.error(new DOMException("tempo", "TimeoutError"));
      else controller.enqueue(new TextEncoder().encode(text));
      sent = true;
    },
  }, { highWaterMark: 0 }));
}

describe("Tesouro", () => {
  it("soma e subtrai dias UTC nas viradas de mês e ano", () => {
    expect(addDays("2024-03-01", -1)).toBe("2024-02-29");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("normaliza nome e usa o vencimento real, preservando a modalidade", () => {
    for (const name of ["Tesouro IPCA+ 2035", "  Tésouro   ipca+  ", "Tesouro IPCA+"]) {
      expect(treasuryKey(name, "2035-05-15")).toBe(key);
    }
    expect(treasuryKey("Tesouro IPCA+ com Juros Semestrais 2035", "2035-05-15"))
      .toBe("tesouro ipca+ com juros semestrais|2035-05-15");
    expect(treasuryKey("Tesouro Educa+ 2030", "2034-12-15")).toBe("tesouro educa+|2034-12-15");
  });

  it("lê blocos de três bytes e cancela na primeira data anterior, ignorando zeros e outros títulos", async () => {
    const cancel = vi.fn();
    const bytes = new TextEncoder().encode(csv(recent.replace("Tesouro", "Tésouro"), recent.replace("2035", "2040"),
      line("22/12/2026", "0,00"), line("20/12/2026"), line("19/12/2026"), "não ler"));
    let offset = 0;
    request.mockResolvedValue(new Response(new ReadableStream({
      pull(controller) {
        if (offset >= bytes.length) return controller.close();
        controller.enqueue(bytes.slice(offset, offset + 3));
        offset += 3;
      }, cancel,
    })));
    expect(await read()).toEqual({ completo: true, precos: [
      { chave: key, valor: "2629.19", data: "2026-12-23", taxaCompra: "7.12", taxaVenda: "7.24" },
      { chave: key, valor: "2629.19", data: "2026-12-20", taxaCompra: "7.12", taxaVenda: "7.24" },
    ] });
    expect(cancel).toHaveBeenCalledOnce();
    expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(request.mock.calls[0]?.[1]?.headers).toBeUndefined();
  });

  it.each(["", header, csv(recent, recent), "outro\n" + recent, csv(recent + ";"), csv(recent.slice(0, -8)), csv(line("2026-12-23")),
    csv(line("31/11/2026")), csv(recent.replace("15/05", "15/17")), csv(line("23/12/2026", "1.34")),
    csv(line("23/12/2026", "-1,00")), csv(recent, line("24/12/2026"))])("rejeita formato inesperado %#", async (text) => {
    request.mockResolvedValue(new Response(text));
    await expect(read()).rejects.toThrow();
  });

  it("preserva taxas negativas e só marca compra indisponível quando taxa e PU de compra são zero", async () => {
    request.mockResolvedValue(new Response(csv(
      line("23/12/2026", "10,00", "-0,15", "-0,05"),
      line("22/12/2026", "10,00", "0,00", "0,00"),
      line("21/12/2026", "10,00", "0,00", "0,00", "0,00"),
      line("20/12/2026", "10,00", "1,23", "2,34", "0,00"),
    )));
    expect((await read()).precos).toMatchObject([
      { taxaCompra: "-0.15", taxaVenda: "-0.05" },
      { taxaCompra: "0.00", taxaVenda: "0.00" },
      { taxaCompra: null, taxaVenda: "0.00" },
      { taxaCompra: "1.23", taxaVenda: "2.34" },
    ]);
  });

  it.each(["", "1.23", "texto", "1,2", "1,234", "1234567,89", "+1,23"])(
    "recusa taxa de compra ou venda inválida %j", async (rate) => {
      for (const row of [line("23/12/2026", "10,00", rate), line("23/12/2026", "10,00", "1,23", rate)]) {
        request.mockResolvedValueOnce(new Response(csv(row)));
        await expect(read()).rejects.toThrow("Formato inesperado no arquivo do Tesouro.");
      }
    },
  );

  it("só permite resultado parcial no timeout com preço lido", async () => {
    request.mockResolvedValueOnce(timeoutResponse(csv(recent, "cortado"))).mockResolvedValueOnce(timeoutResponse(header + "\n"));
    expect(await read()).toEqual({ completo: false, precos: [{ chave: key, valor: "2629.19", data: "2026-12-23", taxaCompra: "7.12", taxaVenda: "7.24" }] });
    await expect(read()).rejects.toThrow();
  });
});

describe("atualização da carteira pessoal", () => {
  let db: Db;
  const personal = { portfolioId: "pessoal", connectorId: "manual" };
  const accountId = randomUUID();
  const demo = { portfolioId: "demo", connectorId: "demo" };
  const demoAccount = randomUUID();
  const now = new Date("2026-12-24T15:00:00Z");
  const update = () => updateMarketPrices(db, now);
  const treasury = { classe: "tesouro", nome: "Tesouro IPCA+ 2035", vencimento: "2035-05-15", natureza: "renda_fixa" } as const;

  beforeAll(async () => {
    db = await createTestDb();
    const account = { descricao: "Teste", institutionId: "rico" };
    await db.insert(accounts).values([
      { ...personal, ...account, id: accountId }, { ...demo, ...account, id: demoAccount },
    ]);
  }, 60000);
  beforeEach(async () => {
    await db.delete(prices);
    await db.delete(positionSnapshots);
    await db.delete(transactions);
    await db.delete(assets);
  });

  async function movement(assetId: string, data = "2026-12-23", sold = false, account = accountId) {
    await db.insert(transactions).values({
      ...(account === demoAccount ? demo : personal), id: randomUUID(), accountId: account, assetId, data,
      tipo: sold ? "venda" : "compra", quantidade: sold ? "-1" : "1", valor: "10", fluxo: "interno",
      moeda: "BRL", sourceRef: randomUUID(), hash: randomUUID(),
    });
  }

  async function add(fields: Partial<NewAsset>, buy = true) {
    const id = randomUUID();
    await db.insert(assets).values({
      ...personal, id, nome: "Teste", classe: "acao", natureza: "renda_variavel", exposicao: "nacional",
      moeda: "BRL", ...fields,
    });
    if (buy) await movement(id, undefined, false, fields.portfolioId === "demo" ? demoAccount : accountId);
    return id;
  }

  it("consulta uma vez por ticker em duas contas e cadastros e exclui vendido, futuro, cripto e Demo", async () => {
    const first = await add({ ticker: " petr4 " });
    const second = await add({ ticker: "PETR4", classe: "bdr" });
    const other = randomUUID();
    await db.insert(accounts).values({ ...personal, id: other, descricao: "Outra", institutionId: "rico" });
    await movement(first, undefined, false, other);
    await movement(await add({ ticker: "VALE3" }), undefined, true);
    await movement(await add({ ticker: "ABCD3" }, false), "2026-12-25");
    await add({ ticker: "BTCBRL", classe: "cripto" });
    await add({ ...demo, ticker: "DEMO3" });
    request.mockResolvedValue(new Response(quote()));
    expect(await update()).toEqual({ gravados: 2, avisos: [] });
    expect(request).toHaveBeenCalledOnce();
    const rows = await db.select().from(prices);
    expect(rows.map((r) => r.assetId).sort()).toEqual([first, second].sort());
    expect(rows.every((r) => r.fonte === "brapi" && r.data === "2026-12-23")).toBe(true);
  });

  it("avisa sobre ticker, vencimento e chave ausentes sem chamar fontes", async () => {
    await add({ ticker: "a b" });
    await add({ ...treasury, vencimento: null });
    vi.stubEnv("BRAPI_TOKEN", " ");
    const warnings = ["Teste: informe o ticker para buscar o preço.",
      "Tesouro IPCA+ 2035: informe o vencimento para buscar o preço."];
    expect((await update()).avisos).toEqual(warnings);
    await add({ ticker: "ABCD3" });
    expect((await update()).avisos).toContain("Ações, FIIs, ETFs e BDRs não foram atualizados: falta a chave da brapi.");
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    [401, "A brapi recusou a chave. Confira BRAPI_TOKEN."],
    [429, "O limite de consultas da brapi foi atingido. Tente mais tarde."],
  ] as const)("para no HTTP %i sem interromper o Tesouro", async (status, warning) => {
    await add({ ticker: "PETR4", classe: "etf" });
    await add({ ticker: "ABCD3", classe: "fii" });
    await add(treasury);
    request.mockImplementation(async (url) => String(url).includes("brapi")
      ? new Response(null, { status }) : new Response(csv(recent)));
    expect(await update()).toEqual({ gravados: 1, avisos: [warning] });
    expect(request).toHaveBeenCalledTimes(2);
    expect(await db.select().from(prices)).toMatchObject([{ fonte: "tesouro", moeda: "BRL", valor: "2629.1900000000" }]);
  });

  it("avisa ticker trocado, ausente e resposta inválida, sem gravar", async () => {
    for (const ticker of ["ABCD3", "PETR4", "VALE3"]) await add({ ticker });
    request.mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(quote("PETR4", "12", "NOVA3")))
      .mockResolvedValueOnce(new Response("<html>"));
    expect(await update()).toEqual({ gravados: 0, avisos: [
      "A brapi não tem cotação para ABCD3.",
      "PETR4 agora é NOVA3. O preço não foi gravado, porque a proporção pode ter mudado.",
      "A brapi não respondeu para VALE3.",
    ] });
    expect(await db.select().from(prices)).toEqual([]);
  });

  it("para após três falhas consecutivas e prioriza quem ficou sem preço na próxima execução", async () => {
    const tickers = ["AAAA3", "BBBB3", "CCCC3", "DDDD3", "EEEE3"];
    for (const ticker of tickers) await add({ ticker });
    request.mockResolvedValueOnce(new Response(quote("AAAA3"))).mockRejectedValue(new Error());
    expect(await update()).toEqual({ gravados: 1, avisos: [
      "A brapi não respondeu para BBBB3.", "A brapi não respondeu para CCCC3.",
      "A brapi não respondeu para DDDD3.", "1 ativo ficou sem consulta à brapi. Tente de novo.",
    ] });
    expect(request).toHaveBeenCalledTimes(4);
    request.mockClear();
    request.mockImplementation(async (url) => new Response(quote(String(url).split("=")[1])));
    expect((await update()).gravados).toBe(5);
    expect(request.mock.calls.map(([url]) => String(url).split("=")[1])).toEqual([...tickers.slice(1), "AAAA3"]);
  });

  it("respeita o tempo total de 40 s", async () => {
    for (const ticker of ["ABCD3", "PETR4", "VALE3"]) await add({ ticker });
    const clock = vi.spyOn(Date, "now");
    const start = Date.now();
    request.mockImplementation(async () => {
      clock.mockReturnValue(start + 41_000);
      return new Response(quote("ABCD3"));
    });
    expect(await update()).toEqual({ gravados: 1, avisos: ["2 ativos ficaram sem consulta à brapi. Tente de novo."] });
  });

  it("descarta o arquivo inválido inteiro sem afetar a brapi", async () => {
    await add(treasury);
    await add({ ticker: "PETR4" });
    request.mockImplementation(async (url) => new Response(String(url).includes("brapi") ? quote() : csv(recent, "inválido")));
    expect(await update()).toEqual({ gravados: 1, avisos: [
      "Não foi possível ler os preços do Tesouro Direto. Tente de novo em alguns minutos.",
    ] });
    expect(await db.select().from(prices)).toMatchObject([{ fonte: "brapi" }]);
  });

  it("busca dez dias antes, continua do último, não duplica e volta ao início com lançamento antigo", async () => {
    const id = await add(treasury);
    await movement(id, undefined, true);
    const day = (n: string) => line(n + "/12/2026");
    request.mockResolvedValueOnce(new Response(csv(day("21"), day("13"), day("12"))))
      .mockResolvedValueOnce(new Response(csv(recent, day("21"), day("20"))))
      .mockResolvedValueOnce(new Response(csv(recent, day("21"), day("13"), day("12"), day("02"), day("01"))));
    expect((await update()).gravados).toBe(2);
    expect((await update()).gravados).toBe(2);
    expect(await db.select().from(prices)).toHaveLength(3);
    expect(await update()).toEqual({ gravados: 0, avisos: [] });
    expect(request).toHaveBeenCalledTimes(2);
    await movement(id, "2026-12-12");
    expect((await update()).gravados).toBe(5);
    expect(await db.select().from(prices)).toHaveLength(5);
  });

  it("grava taxas negativas e taxa de compra zero com PU em preços novos", async () => {
    await add(treasury);
    request.mockResolvedValueOnce(new Response(csv(
      line("23/12/2026", "10,00", "0,00", "0,10"),
      line("22/12/2026", "10,00", "-0,15", "-0,05"),
    )));
    expect(await update()).toEqual({ gravados: 2, avisos: [] });
    expect(await db.select().from(prices).orderBy(prices.data)).toMatchObject([
      { data: "2026-12-22", taxaCompra: "-0.150000", taxaVenda: "-0.050000" },
      { data: "2026-12-23", taxaCompra: "0.000000", taxaVenda: "0.100000" },
    ]);
  });

  it.each([
    ["sem taxas até ontem", "23", null],
    ["com taxas só hoje", "24", "7.24"],
  ] as const)("relê desde dez dias antes e depois pula o título %s", async (_, day, taxaVenda) => {
    const price = { assetId: await add(treasury), fonte: "tesouro", moeda: "BRL", valor: "10" };
    await db.insert(prices).values([
      { ...price, data: "2026-12-13" },
      { ...price, data: "2026-12-" + day, taxaVenda },
    ]);
    request.mockResolvedValueOnce(new Response(csv(line(day + "/12/2026"), line("13/12/2026", "10,00", "6,00", "6,10"),
      line("12/12/2026"))));
    expect(await update()).toEqual({ gravados: 2, avisos: [] });
    expect(request).toHaveBeenCalledOnce();
    expect(await db.select().from(prices).orderBy(prices.data)).toMatchObject([
      { data: "2026-12-13", taxaCompra: "6.000000", taxaVenda: "6.100000" },
      { data: "2026-12-" + day, taxaCompra: "7.120000", taxaVenda: "7.240000" },
    ]);
    expect(await update()).toEqual({ gravados: 0, avisos: [] });
    expect(request).toHaveBeenCalledOnce();
  });

  it("pula histórico completo mesmo sem taxa de compra ou com preço da B3 sem taxas", async () => {
    const price = { assetId: await add(treasury), data: "2026-12-23", moeda: "BRL", valor: "10" };
    await db.insert(prices).values([
      { ...price, fonte: "tesouro", taxaVenda: "0.00" },
      { ...price, fonte: "b3" },
    ]);
    expect(await update()).toEqual({ gravados: 0, avisos: [] });
    expect(request).not.toHaveBeenCalled();
  });

  it("após timeout tenta de novo enquanto houver preço antigo sem taxa de venda", async () => {
    const price = { assetId: await add(treasury), fonte: "tesouro", moeda: "BRL", valor: "10" };
    await db.insert(prices).values([
      { ...price, data: "2026-12-13" },
      { ...price, data: "2026-12-23" },
    ]);
    request.mockResolvedValueOnce(timeoutResponse(csv(recent, "parcial")))
      .mockResolvedValueOnce(new Response(csv(recent, line("13/12/2026", "10,00", "0,00", "0,00", "0,00"))));
    expect(await update()).toEqual({ gravados: 1, avisos: [
      "O histórico do Tesouro ficou incompleto, com preços só desde 23/12/2026.",
    ] });
    expect(request).toHaveBeenCalledOnce();
    expect(await db.select().from(prices).orderBy(prices.data)).toMatchObject([
      { data: "2026-12-13", taxaVenda: null },
      { data: "2026-12-23", taxaVenda: "7.240000" },
    ]);
    expect(await update()).toEqual({ gravados: 2, avisos: [] });
    expect(request).toHaveBeenCalledTimes(2);
    expect(await db.select().from(prices).orderBy(prices.data)).toMatchObject([
      { data: "2026-12-13", taxaCompra: null, taxaVenda: "0.000000" },
      { data: "2026-12-23", taxaVenda: "7.240000" },
    ]);
  });

  it("considera só saldo, avisa título ausente e preserva leitura parcial no timeout", async () => {
    const assetId = await add(treasury, false);
    await db.insert(positionSnapshots).values({
      ...personal, id: randomUUID(), accountId, assetId, data: "2026-12-22", saldoInformado: "50",
    });
    request.mockResolvedValueOnce(new Response(csv(recent.replace("IPCA+", "Selic"))))
      .mockResolvedValueOnce(timeoutResponse(csv(recent, "parcial")));
    expect(await update()).toEqual({ gravados: 0, avisos: [
      'O Tesouro não tem preço para Tesouro IPCA+ 2035 com vencimento em 15/05/2035. Use o nome oficial, como "Tesouro IPCA+ 2035".',
    ] });
    expect(await update()).toEqual({ gravados: 1, avisos: [
      "O histórico do Tesouro ficou incompleto, com preços só desde 23/12/2026.",
    ] });
  });
});
