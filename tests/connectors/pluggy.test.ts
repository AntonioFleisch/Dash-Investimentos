import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { ConnectorContext } from "@/lib/connectors/base";
import { getConnector } from "@/lib/connectors/registry";
import { runConnector } from "@/lib/connectors/sync-runs";
import { getPortfolioDataset } from "@/lib/db/queries";
import { accounts, assets, positionSnapshots, syncRuns, transactions } from "@/lib/db/schema";
import { dec } from "@/lib/domain/decimal";
import { valuePortfolio } from "@/lib/domain/valuation";
import { createTestDb } from "../helpers/db";

vi.mock("@/lib/auth/session", () => ({ requireSession: vi.fn() }));

const origin = "https://api.pluggy.ai";
const itemId = "item-ficticio/?&";
const item = "/items/" + encodeURIComponent(itemId);
const list = "/v2/investments?itemId=" + encodeURIComponent(itemId);
const auth = '{"apiKey":"chave-ficticia"}';
const updated = '{"status":"UPDATED"}';
const empty = '{"results":[],"next":null}';
const failure = "Não foi possível ler o Nubank na Pluggy. Tente de novo mais tarde.";
const day = "2026-03-09";
const sell = '{"type":"SELL","date":"2026-03-09T00:00:00.000Z","amount":50.550,"expenses":{"incomeTax":0.11,"iof":0.02}}';
const buy = '{"type":"BUY","date":"2026-03-09T00:00:00.000Z","amount":123456789.1234567891,"expenses":null}';
const request = vi.fn<typeof fetch>();
let ctx: ConnectorContext;

function page(results: string[], next: string | null = null) {
  return `{"results":[${results.join(",")}],"next":${JSON.stringify(next)}}`;
}

function investment(id: string, balance: string, rate = "100", date = "2026-03-10T01:30:00.000Z") {
  const amount = balance === "null" ? "1" : dec(balance).plus("0.01").toFixed();
  return `{"id":"${id}","type":"FIXED_INCOME","amount":${amount},"balance":${balance},"currencyCode":"BRL","date":"${date}",` +
    `"subtype":"CDB","rateType":"CDI","rate":${rate},"issuerCNPJ":"30680829000143","private":"corpo-privado"}`;
}

const path = (id: string) => `/v2/investments/${id}/transactions`;
const sync = () => runConnector(ctx, "pluggy", "sync");
const state = () => Promise.all([
  ctx.db.select().from(accounts), ctx.db.select().from(assets),
  ctx.db.select().from(transactions), ctx.db.select().from(positionSnapshots),
]);

function respond(routes: Record<string, string | (() => Response)>) {
  request.mockReset().mockImplementation(async (url) => {
    const route = String(url).slice(origin.length);
    const response = routes[route] ?? ({ "/auth": auth, [item]: updated })[route];
    if (response === undefined) throw new Error("Pedido inesperado");
    return typeof response === "string" ? new Response(response) : response();
  });
}

beforeAll(async () => {
  ctx = { db: await createTestDb(), portfolioId: "pessoal", now: new Date("2026-03-10T02:00:00Z") };
}, 30000);

beforeEach(() => {
  vi.stubEnv("PLUGGY_CLIENT_ID", " cliente-ficticio ");
  vi.stubEnv("PLUGGY_CLIENT_SECRET", " segredo-ficticio ");
  vi.stubEnv("PLUGGY_ITEM_ID", " " + itemId + " ");
  vi.stubGlobal("fetch", request.mockReset());
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("lê páginas nas duas listas e mantém as operações iguais mesmo trocando IDs e ordem", async () => {
  const a = randomUUID(), b = randomUUID();
  respond({
    [list]: page([investment(a, "123456789.1234567891", "100.0", "2026-03-08T12:00:00Z")], "?cursor=2"),
    "/v2/investments?cursor=2": page([investment(b, "0.0000000001", "110")]),
    [path(a)]: page([buy], "?cursor=3"), [path(a) + "?cursor=3"]: page([sell]),
    [path(b)]: page([sell]),
  });
  expect((await sync()).gravacao).toMatchObject({ novas: 3, existentes: 0, posicoes: 2 });
  expect(request.mock.calls.map(([url]) => String(url).slice(origin.length))).toEqual([
    "/auth", item, list, "/v2/investments?cursor=2", path(a), path(b), path(a) + "?cursor=3",
  ]);
  expect(request.mock.calls[0]?.[1]?.body).toBe('{"clientId":"cliente-ficticio","clientSecret":"segredo-ficticio"}');
  const signals = new Set(request.mock.calls.map(([, init]) => init?.signal));
  expect(signals.size).toBe(1);
  for (const [url, init] of request.mock.calls) {
    expect(new URL(String(url)).origin).toBe(origin);
    expect(init).toMatchObject({ cache: "no-store", redirect: "error", method: url === origin + "/auth" ? "POST" : "GET" });
    if (url !== origin + "/auth") expect(init?.headers).toEqual({ "X-API-KEY": "chave-ficticia" });
  }

  const [savedAccounts, savedAssets, movements, snapshots] = await state();
  expect(savedAccounts).toMatchObject([{
    connectorId: "pluggy", sourceId: "nubank", institutionId: "nubank", descricao: "Nubank", custodiante: "Nubank",
  }]);
  expect(savedAssets.map((row) => row.sourceId).sort()).toEqual(["rdb|CDI|100||", "rdb|CDI|110||"]);
  expect(movements.map((row) => row.sourceRef).sort()).toEqual([
    "aporte|2026-03-09|123456789.1234567891|1", "resgate|2026-03-09|50.55|1", "resgate|2026-03-09|50.55|2",
  ]);
  expect(movements.find((row) => row.tipo === "aporte")).toMatchObject({
    valor: "123456789.1234567891", taxas: null, quantidade: null, precoUnitario: null, data: day,
  });
  expect(movements.filter((row) => row.tipo === "resgate").map((row) => row.taxas)).toEqual(["0.1300000000", "0.1300000000"]);
  expect(snapshots.every((row) => row.data === day && row.quantidade === null)).toBe(true);
  expect(snapshots.map((row) => row.saldoInformado).sort()).toEqual(["0.0000000001", "123456789.1234567891"]);
  const data = await getPortfolioDataset(ctx.db, "pessoal", day);
  expect(valuePortfolio(data, day).patrimonio).toBe("123456789.1234567892");

  for (const [extra, added] of [[false, 0], [true, 1], [true, 0]] as const) {
    const first = randomUUID(), second = randomUUID();
    respond({
      [list]: page([investment(first, "0.0000000001", "110"), investment(second, "123456789.1234567891")]),
      [path(first)]: page(extra ? [sell, sell] : [sell]), [path(second)]: page([sell, buy]),
    });
    const { gravacao } = await sync();
    expect(gravacao?.novas).toBe(added);
    expect(await ctx.db.select().from(transactions)).toHaveLength(extra ? 4 : 3);
  }
  const stored = JSON.stringify([await state(), await ctx.db.select().from(syncRuns)]);
  expect(stored).not.toMatch(/fictici|corpo-privado/);
  expect(stored).not.toContain(a);
  expect(stored).not.toContain(b);
});

it("o patrimônio acompanha a soma quando a taxa muda, o resgatado perde os dados e o grupo some", async () => {
  const a = randomUUID(), b = randomUUID();
  const redeemed = `{"id":"${b}","type":"FIXED_INCOME","amount":0,"balance":0,"currencyCode":"BRL","date":"2026-03-09T18:00:00Z"}`;
  for (const [rows, total, active] of [
    [[investment(a, "0.1"), investment(b, "0.2")], "0.3", 1],
    [[investment(a, "10", "105"), investment(b, "0.2")], "10.2", 2],
    [[investment(a, "11", "105"), redeemed], "11", 1],
    [[investment(b, "23", "115")], "23", 1],
  ] as const) {
    respond({ [list]: page([...rows]), [path(a)]: empty, [path(b)]: empty });
    expect((await sync()).result.resultado).toBe("sucesso");
    const valuation = valuePortfolio(await getPortfolioDataset(ctx.db, "pessoal", day), day);
    expect(valuation.patrimonio).toBe(total);
    expect(valuation.posicoes).toHaveLength(active);
  }
});

it("limita os pedidos simultâneos de lançamentos a seis", async () => {
  const ids = Array.from({ length: 14 }, () => randomUUID());
  let current = 0, peak = 0;
  request.mockImplementation(async (url) => {
    if (url === origin + "/auth") return new Response(auth);
    if (url === origin + item) return new Response(updated);
    if (url === origin + list) return new Response(page(ids.map((id) => investment(id, "1"))));
    current++;
    peak = Math.max(current, peak);
    await new Promise((resolve) => setTimeout(resolve, 5));
    current--;
    return new Response(empty);
  });
  expect((await sync()).result.resultado).toBe("sucesso");
  expect(peak).toBe(6);
  expect(request).toHaveBeenCalledTimes(17);
});

it("sem as três chaves não faz pedidos", async () => {
  vi.stubEnv("PLUGGY_ITEM_ID", " ");
  const connector = getConnector("pluggy");
  const { capacidade, descricao } = connector.getCapabilities(process.env);
  expect(capacidade).toBe("nao_configurado");
  expect(connector.validateConfig(process.env)).toEqual({ ok: false, motivo: descricao });
  expect((await sync()).result.erros).toEqual([descricao]);
  expect(request).not.toHaveBeenCalled();
});

const refused = "A Pluggy recusou as chaves do app. Confira PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET.";
const expired = "O segredo da Pluggy venceu. Gere outro no Pluggy Passport e troque PLUGGY_CLIENT_SECRET.";
const missing = "A Pluggy não encontrou a conexão do Nubank. Confira PLUGGY_ITEM_ID.";
const http = (status: number, body = "corpo-privado") => () => new Response(body, { status });
const valid = randomUUID();
const external = "https://example.invalid/externo";

it.each([
  ["/auth", http(401, '{"codeDescription":"CLIENT_SECRET_EXPIRED"}'), expired],
  [item, http(403, '{"codeDescription":"CLIENT_SECRET_EXPIRED"}'), expired],
  ["/auth", http(401), refused], [list, http(403), refused],
  [item, http(400), missing], [item, http(404), missing],
  [list, http(429), "A Pluggy pediu para esperar. Tente de novo em alguns minutos."],
  [item, '{"status":"UPDATING"}', "A Pluggy está atualizando o Nubank agora. Tente de novo em alguns minutos."],
  [item, '{"status":"OUTDATED"}', "A última atualização do Nubank na Pluggy falhou. Ela tenta de novo todos os dias."],
  [item, '{"status":"LOGIN_ERROR"}', "A autorização do Nubank não está ativa. Renove no Pluggy Passport."],
  [list, empty, "A Pluggy não trouxe nenhuma aplicação do Nubank. Nada foi gravado."],
  [list, http(500), failure], [list, "corpo-privado", failure],
  [list, () => { throw new Error("corpo-privado"); }, failure],
  [list, page([investment(valid, "null")]), failure],
  [list, page([investment("../../accounts", "1")]), failure],
  [list, page([investment(valid, "1")], external), failure],
  [path(valid), page([sell], external), failure],
  [path(valid), page([sell], "?cursor=2"), failure],
] as const)("preserva o banco na falha %#: %s", async (route, response, message) => {
  const before = await state();
  respond({ [list]: page([investment(valid, "1")]), [route]: response, [path(valid) + "?cursor=2"]: http(503) });
  const { result, gravacao } = await sync();
  expect(result).toMatchObject({ resultado: "erro", erros: [message], avisos: [] });
  expect(gravacao).toBeNull();
  expect(await state()).toEqual(before);
  expect(request.mock.calls.every(([url]) => new URL(String(url)).origin === origin)).toBe(true);
  expect(request.mock.calls.some(([url]) => String(url).includes("externo"))).toBe(false);
  expect(JSON.stringify(await ctx.db.select().from(syncRuns))).not.toMatch(/corpo-privado|fictici/);
});

it("cancela a leitura inteira aos 45 s sem repetir pedidos nem gravar", async () => {
  const before = await state();
  const schedule = globalThis.setTimeout;
  const timeout = vi.spyOn(globalThis, "setTimeout").mockImplementation(
    ((fn: () => void, ms?: number, ...args: unknown[]) =>
      schedule(fn, ms === 45_000 ? 5 : ms, ...args)) as typeof setTimeout,
  );
  request.mockImplementation(async (url, init) => {
    if (url === origin + "/auth") return new Response(auth);
    return new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("corpo-privado")));
    });
  });
  expect((await sync()).result.erros).toEqual([failure]);
  expect(timeout.mock.calls.filter(([, ms]) => ms === 45_000)).toHaveLength(1);
  expect(request).toHaveBeenCalledTimes(2);
  expect(await state()).toEqual(before);
});
