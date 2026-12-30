import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/(app)/conexoes/b3/upload/route";
import { requireSession } from "@/lib/auth/session";
import { B3_MAX_BYTES } from "@/lib/connectors/limits";
import { getConnector } from "@/lib/connectors/registry";
import { getDb, type Db } from "@/lib/db/client";
import { accounts, assets, positionSnapshots, prices, syncRuns, transactions } from "@/lib/db/schema";
import { b3File, bonds, movement, numeric, purchase, stock, stocks, xp } from "../helpers/b3-file";
import { createTestDb } from "../helpers/db";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "pessoal" }) }) }));
vi.mock("@/lib/auth/session", () => ({ requireSession: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ getDb: vi.fn() }));

let db: Db;
beforeAll(async () => { db = await createTestDb(); }, 60000);
beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(getDb).mockReturnValue(db);
  await db.execute(sql`truncate deposit_balances, deposits, boxes, transactions, position_snapshots, prices, accounts, assets, sync_runs`);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const data = "2025-12-12";
const bank = "Banco Teste S.A.";
const title = "Tesouro Selic 2031";
const unknown = "TEST11 - PAPEL TESTE";
const bondRow = [title, bank, "TESTISIN", "SELIC", "01/03/2031", numeric("0.1"), numeric("123.4567891234")];
const report = b3File([
  { name: "Acoes", rows: [stocks, stock, stock] },
  { name: "ETF", rows: [stocks, [unknown, xp, "TEST11", "TEST - 1", "Internacional", numeric("1"), numeric("10")]] },
  { name: "Tesouro Direto", rows: [bonds, bondRow] },
]);
const operations = b3File([{ name: "Movimentação", rows: [
  movement, purchase, [...purchase.slice(0, 4), xp + ".", ...purchase.slice(5)],
  [...purchase.slice(0, 3), unknown, ...purchase.slice(4)],
  ["Credito", "11/12/2025", "Compra", title, bank, numeric("0.1"), "-", numeric("120")],
  ["Credito", "11/12/2025", "Atualização", title, bank, numeric("0.1"), "-", "-"],
] }]);

function request(bytes: Uint8Array, positionDate?: string, name = "ficticio.xlsx") {
  const body = new FormData();
  body.set("arquivo", new File([new Uint8Array(bytes)], name));
  if (positionDate !== undefined) body.set("dataPosicao", positionDate);
  return new Request("http://localhost/conexoes/b3/upload", { method: "POST", body });
}

function counts() {
  return Promise.all([accounts, assets, transactions, positionSnapshots, prices].map((table) => db.$count(table)));
}

async function upload(bytes: Uint8Array, positionDate?: string) {
  const response = await POST(request(bytes, positionDate));
  const body = await response.json();
  expect(response.status, body.mensagem).toBe(200);
  return body.mensagem;
}

it("sem sessão não lê o corpo nem acessa o banco", async () => {
  vi.mocked(requireSession).mockImplementationOnce(async () => redirect("/login"));
  const req = request(operations);
  await expect(POST(req)).rejects.toThrow("NEXT_REDIRECT");
  expect(req.bodyUsed).toBe(false);
  expect(getDb).not.toHaveBeenCalled();
});

it.each(["Movimentação", "Posição"])("começando por %s, completa a mesma carteira e permite repetir e sobrepor", async (first) => {
  if (first === "Movimentação") {
    await upload(operations, "2099-01-01");
    const initial = await db.select().from(assets);
    expect(initial.find((a) => a.ticker === "TEST11")).toMatchObject({ classe: "outros", natureza: "nao_classificado" });
    await upload(report, data);
  } else {
    await upload(report, data);
    await upload(operations, "");
  }
  expect(await counts()).toEqual([2, 3, 4, 3, 2]);
  expect(await db.select().from(accounts)).toEqual(expect.arrayContaining([
    expect.objectContaining({ institutionId: "rico", custodiante: "XP Investimentos", sourceId: "rico" }),
    expect.objectContaining({ institutionId: "tesouro_direto", custodiante: bank, sourceId: "tesouro|BANCO TESTE S A" }),
  ]));
  const saved = await db.select().from(assets);
  expect(saved.find((a) => a.ticker === "TEST11")).toMatchObject({
    classe: "etf", natureza: "renda_variavel", exposicao: "internacional", isin: "TEST",
  });
  expect(saved.find((a) => a.nome === title)).toMatchObject({ vencimento: "2031-03-01", indexador: "selic", isin: "TESTISIN" });
  const id = saved.find((a) => a.ticker === "TEST3")!.id;
  const trades = (await db.select().from(transactions)).filter((t) => t.assetId === id);
  expect(trades).toHaveLength(2);
  expect(trades[0]!.sourceRef).not.toBe(trades[1]!.sourceRef);
  expect(trades[0]).toMatchObject({ precoUnitario: "12.1234567891", valor: "12.1234567891" });
  expect((await db.select().from(prices)).find((p) => p.assetId === id)).toMatchObject({
    valor: "13.0000000001", data, fonte: "b3",
  });
  expect(await db.select().from(positionSnapshots)).toEqual(expect.arrayContaining([
    expect.objectContaining({ assetId: id, quantidade: "2.000000000000000000", saldoInformado: null }),
    expect.objectContaining({ saldoInformado: "123.4567891234", quantidade: "0.100000000000000000" }),
  ]));
  expect((await db.select().from(syncRuns)).flatMap((r) => r.avisos).join(" ")).toContain("Atualização");
  expect(await upload(operations)).toContain("4 movimentações já existiam");
  await upload(report, data);
  expect(await counts()).toEqual([2, 3, 4, 3, 2]);
  const overlap = b3File([{ name: "Movimentação", rows: [
    movement, purchase, purchase, ["Credito", "12/12/2025", ...purchase.slice(2)],
  ] }]);
  expect(await upload(overlap)).toContain("1 movimentação nova, 2 movimentações já existiam");
  expect(await counts()).toEqual([2, 3, 5, 3, 2]);
});

it("preserva a exposição internacional da Posição quando a Movimentação só identifica a classe", async () => {
  await upload(b3File([{ name: "Outra", rows: [
    stocks, [unknown, xp, "TEST11", "", "Internacional", numeric("1"), "-"],
  ] }]), data);
  expect((await db.select().from(assets))[0]).toMatchObject({ classe: "outros", exposicao: "internacional" });
  const etf = [...purchase.slice(0, 3), "TEST11 - ETF TESTE", ...purchase.slice(4)];
  await upload(b3File([{ name: "Movimentação", rows: [movement, etf] }]));
  expect(await db.select().from(assets)).toEqual([
    expect.objectContaining({ ticker: "TEST11", classe: "etf", exposicao: "internacional" }),
  ]);
});

it("completa a exposição desconhecida sem precisar mudar a classe", async () => {
  const etf = [...purchase.slice(0, 3), "TEST11 - ETF TESTE", ...purchase.slice(4)];
  await upload(b3File([{ name: "Movimentação", rows: [movement, etf] }]));
  expect((await db.select().from(assets))[0]).toMatchObject({ classe: "etf", exposicao: "desconhecida" });
  await upload(report, data);
  const saved = (await db.select().from(assets)).find((a) => a.ticker === "TEST11");
  expect(saved).toMatchObject({ classe: "etf", exposicao: "internacional" });
});

it.each(["TESOURO  SÉLIC2031", "Tesouro Selic"])("avisa sobre duplicidade do Tesouro por nome ou chave de %s", async (nome) => {
  const origin = { portfolioId: "pessoal", connectorId: "manual" } as const;
  const accountId = randomUUID();
  const assetId = randomUUID();
  await db.insert(accounts).values({ ...origin, id: accountId, institutionId: "tesouro_direto", descricao: "Teste" });
  await db.insert(assets).values({
    ...origin, id: assetId, nome, classe: "tesouro", natureza: "renda_fixa", moeda: "BRL", exposicao: "nacional",
    vencimento: nome === "Tesouro Selic" ? "2031-03-01" : null,
  });
  await db.insert(positionSnapshots).values({ ...origin, id: randomUUID(), accountId, assetId, data, saldoInformado: "1" });
  await upload(report, data);
  expect((await db.select().from(syncRuns))[0]!.avisos).toEqual([
    "Também há lançamentos de outra fonte para Tesouro Selic 2031. Se forem os mesmos investimentos, exclua os manuais: eles contam em dobro.",
  ]);
});

it("valida a data antes do conector e usa o dia de São Paulo", async () => {
  const importer = vi.spyOn(getConnector("b3_import"), "importFile");
  for (const value of ["2025-02-31", "01/01/2025"]) {
    const res = await POST(request(report, value));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ resultado: "erro", mensagem: "Data da posição inválida." });
  }
  expect(importer).not.toHaveBeenCalled();
  expect(await db.$count(syncRuns)).toBe(0);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2025-12-12T02:59:00Z"));
  const future = await POST(request(report, data));
  expect(future.status).toBe(400);
  expect(await future.json()).toEqual({ resultado: "erro", mensagem: "A data da posição não pode ser futura." });
  expect(await counts()).toEqual([0, 0, 0, 0, 0]);
  vi.setSystemTime(new Date("2025-12-12T03:00:00Z"));
  await upload(report, data);
});

it("recusa arquivos inteiros sem expor células, com metadados e sem gravar a carteira", async () => {
  const logs = (["error", "warn", "log", "info", "debug"] as const).map((key) => vi.spyOn(console, key).mockImplementation(() => {}));
  const unreadable = "Não foi possível ler o arquivo. Baixe o extrato de novo, em Excel.";
  const tabs = [{ name: "Acoes", rows: [stocks, stock] }];
  const cases: [Uint8Array, string, string][] = [
    [new Uint8Array([0, 1]), "", unreadable],
    [b3File(tabs, (files) => { files["xl/workbook.xml"] = "<!DOCTYPE workbook>" + files["xl/workbook.xml"]; }), data, unreadable],
    [b3File(tabs, (files) => { files["xl/sharedStrings.xml"] += " ".repeat(4 * 1024 * 1024); }), data, unreadable],
    [b3File([{ name: "Negociação", rows: [["Data"]] }]), "", "Este arquivo não é um extrato de Movimentação nem de Posição da B3."],
    [report, "", "Informe a data da posição, a mesma escolhida no site da B3."],
    [b3File([{ name: "Movimentação", rows: [movement, purchase, [...purchase.slice(0, 7), "privado-123"]] }]), "",
      "O extrato tem um dado em formato inesperado (linha 3). Nada foi importado."],
    [b3File([{ name: "Acoes", rows: [stocks, stock, [...stock.slice(0, 5), numeric("-123")]] }]), data,
      'O extrato tem um dado em formato inesperado (planilha "Acoes", linha 3). Nada foi importado.'],
    [b3File([...tabs, { name: "Tesouro Direto", rows: [bonds, [...bondRow.slice(0, 4), "31/02/2025", numeric("1")]] }]), data,
      'O extrato tem um dado em formato inesperado (planilha "Tesouro Direto", linha 2). Nada foi importado.'],
  ];
  for (const [bytes, positionDate, mensagem] of cases) {
    const response = await POST(request(bytes, positionDate));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ resultado: "erro", mensagem });
  }
  const runs = await db.select().from(syncRuns);
  expect(runs).toHaveLength(cases.length);
  for (const run of runs) {
    expect(run).toMatchObject({
      resultado: "erro", registrosProcessados: 0, arquivoHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      arquivoNome: "ficticio.xlsx", arquivoTamanho: expect.any(Number), avisos: [],
    });
  }
  expect(await counts()).toEqual([0, 0, 0, 0, 0]);
  await upload(operations);
  for (const log of logs) expect(log).not.toHaveBeenCalled();
});

it("mantém as recusas de extensão e tamanho", async () => {
  const extension = await POST(request(report, data, "teste.csv"));
  expect(extension.status).toBe(400);
  expect(await extension.json()).toEqual({ resultado: "erro", mensagem: "Envie um arquivo .xlsx." });
  const large = await POST(request(new Uint8Array(B3_MAX_BYTES + 1)));
  expect(large.status).toBe(413);
  expect(await large.json()).toEqual({ resultado: "erro", mensagem: "O arquivo excede o limite de 4 MB." });
  expect(await counts()).toEqual([0, 0, 0, 0, 0]);
});
