import { Children, createElement, isValidElement, type ReactNode } from "react";
import { prerender } from "react-dom/static";
import { LineChart, Tooltip, YAxis } from "recharts";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { HistoryChart } from "@/app/(app)/ativos/[id]/history-chart";
import AssetPage from "@/app/(app)/ativos/[id]/page";
import Portfolio from "@/app/(app)/carteira/page";
import TransactionsPage from "@/app/(app)/movimentacoes/page";
import { getDb } from "@/lib/db/client";
import { accounts, assets, positionSnapshots, prices, transactions, type NewTransaction } from "@/lib/db/schema";
import { dec } from "@/lib/domain/decimal";
import { createTestDb } from "../helpers/db";

vi.mock("@/lib/auth/session", () => ({ requireSession: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ getDb: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/carteira" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: portfolio }) }) }));
vi.mock(import("@/app/(app)/ativos/[id]/history-chart"), async (original) => {
  const chart = await original();
  return { ...chart, HistoryChart: vi.fn(chart.HistoryChart) };
});

let portfolio = "pessoal";
const priced = crypto.randomUUID();
const reported = crypto.randomUUID();
const stock = crypto.randomUUID();
const rdb = crypto.randomUUID();
const usd = crypto.randomUUID();
const demo = crypto.randomUUID();
const date = "2026-11-30";
const future = "2026-12-01";

beforeAll(async () => {
  const db = await createTestDb();
  vi.mocked(getDb).mockReturnValue(db);
  const personal = { portfolioId: "pessoal", connectorId: "b3_import", accountId: crypto.randomUUID() };
  const example = { portfolioId: "demo", connectorId: "demo", accountId: crypto.randomUUID() };
  await db.insert(accounts).values([personal, example].map(({ accountId, ...origin }) => ({
    ...origin, id: accountId, descricao: "Principal", institutionId: "rico",
  })));
  const fixed = { portfolioId: "pessoal", connectorId: "b3_import", classe: "tesouro",
    natureza: "renda_fixa", exposicao: "nacional", moeda: "BRL" } as const;
  const market = { ...fixed, classe: "acao", natureza: "renda_variavel" } as const;
  await db.insert(assets).values([
    { ...fixed, id: priced, nome: "Tesouro com preço" },
    { ...fixed, id: reported, nome: "Tesouro com saldo" },
    { ...fixed, id: rdb, nome: "Reserva", classe: "rdb" },
    { ...market, id: stock, nome: "Ação" },
    { ...market, id: usd, nome: "Exterior", moeda: "USD" },
    { ...fixed, id: demo, nome: "Tesouro da Demo", portfolioId: "demo", connectorId: "demo" },
  ]);
  const snapshot = { ...personal, data: date, id: crypto.randomUUID() };
  await db.insert(positionSnapshots).values([
    { ...snapshot, assetId: reported, saldoInformado: "123.45", quantidade: "4" },
    { ...snapshot, id: crypto.randomUUID(), assetId: rdb, saldoInformado: "54" },
    { ...snapshot, id: crypto.randomUUID(), assetId: stock, quantidade: "8" },
    { ...example, id: crypto.randomUUID(), assetId: demo, data: date, saldoInformado: "60" },
    { ...example, id: crypto.randomUUID(), assetId: demo, data: future, saldoInformado: "999" },
  ]);
  const purchase = (): NewTransaction => ({
    ...personal, id: crypto.randomUUID(), hash: crypto.randomUUID(), sourceRef: crypto.randomUUID(),
    data: date, tipo: "compra", fluxo: "nenhum", moeda: "BRL", quantidade: "2000", precoUnitario: "0.00005", valor: "0.10",
  });
  await db.insert(transactions).values([
    { ...purchase(), assetId: priced },
    { ...purchase(), assetId: usd, moeda: "USD" },
    { ...purchase(), ...example, assetId: demo, quantidade: "3", valor: "51" },
    { ...purchase(), ...example, assetId: demo, data: future, quantidade: "5", valor: "888" },
  ]);
  const quote = { data: date, fonte: "tesouro", moeda: "BRL", valor: "0.00005" };
  await db.insert(prices).values([
    { ...quote, assetId: priced }, { ...quote, assetId: priced, fonte: "simulado", valor: "22" },
    { ...quote, assetId: reported, data: "2026-11-29", valor: "15" },
    { ...quote, assetId: usd, fonte: "brapi", moeda: "USD", valor: "14" },
    { ...quote, assetId: usd, fonte: "b3", valor: "17" },
    { ...quote, assetId: demo, fonte: "simulado", valor: "25" },
    { ...quote, assetId: demo, fonte: "simulado", data: future, valor: "80" },
  ]);
}, 60000);

beforeEach(() => {
  vi.setSystemTime(new Date("2027-02-01T12:00:00Z"));
  vi.mocked(HistoryChart).mockClear();
  portfolio = "pessoal";
});
afterEach(() => { vi.useRealTimers(); });

async function html(element: ReactNode) {
  const { prelude } = await prerender(element);
  return (await new Response(prelude).text()).replaceAll("<!-- -->", "");
}

// No servidor o Recharts não desenha. Conferimos os formatadores da árvore do gráfico.
function findProps<T>(tree: ReactNode, type: unknown): T | undefined {
  for (const child of Children.toArray(tree)) {
    if (!isValidElement<{ children?: ReactNode }>(child)) continue;
    if (child.type === type) return child.props as T;
    const nested = findProps<T>(child.props.children, type);
    if (nested) return nested;
  }
}

function assetPage(id: string) {
  return html(createElement(AssetPage, { params: Promise.resolve({ id }) }));
}

function wallet(filters = {}) {
  return html(createElement(Portfolio, { searchParams: Promise.resolve(filters) }));
}

function chartPoints(unit: boolean) {
  const chart = vi.mocked(HistoryChart).mock.calls.find(([props]) => !!props.unit === unit);
  return chart![0].series[0]!.points.map(({ date, amount }) => ({ date, amount: dec(amount).toFixed() }));
}

it("mostra preço ou saldo do Tesouro na Carteira e lista só as fontes de preço em ordem fixa", async () => {
  const page = await wallet();
  expect(page).toContain("Preços: Posição da B3, Tesouro Transparente · Outras aplicações: saldos informados");
  expect(page).toMatch(/Tesouro com preço<\/a>.*?R\$ 0,00005<.*?R\$ 0,10</);
  expect(page).toMatch(/Tesouro com saldo<\/a>.*?R\$ 123,45<.*?R\$ 123,45</);
  expect(await wallet({ classe: "rdb" })).toContain("Preços de mercado: nenhum ainda");
});

it("mostra a cotação escolhida uma vez por dia, sem painel de saldos vazio", async () => {
  const page = await assetPage(priced);
  expect(page).toContain("Preço ou saldo informado");
  expect(page).toContain("30/11/2026 · Tesouro Transparente");
  expect(page).toContain("R$ 0,00005");
  expect(page).toContain("R$ 0,10");
  expect(page).toContain("Histórico de preços");
  expect(page).toContain("Preço unitário (BRL)");
  expect(page).not.toContain("Saldos informados");
  expect(chartPoints(true)).toEqual([{ date, amount: "0.00005" }]);
  const movements = await html(createElement(TransactionsPage, { searchParams: Promise.resolve({}) }));
  expect(movements).toContain("R$ 0,00005");
});

it("preserva as frações de centavo no eixo e na dica do gráfico de preços", async () => {
  await assetPage(priced);
  const tree = vi.mocked(HistoryChart).mock.results[0]!.value;
  const axis = findProps<{ ticks: number[]; tickFormatter: (tick: number) => string }>(tree, YAxis)!;
  const chart = findProps<{ data: unknown[] }>(tree, LineChart)!;
  const tooltip = findProps<{ content: (props: { payload: { payload: unknown }[] }) => ReactNode }>(tree, Tooltip)!;
  expect(axis.ticks.map(axis.tickFormatter)).toEqual(["R$ 0,00005"]);
  const tip = await html(tooltip.content({ payload: [{ payload: chart.data[0] }] }));
  expect(tip).toContain("R$ 0,00005");
});

it("identifica o conector do saldo mais recente e preserva os dois históricos", async () => {
  const page = await assetPage(reported);
  expect(page).toContain("Preço ou saldo informado");
  expect(page).toContain("R$ 123,45");
  expect(page).toContain("30/11/2026 · Importação de arquivos B3");
  expect(page).toContain("Histórico de preços");
  expect(page).toContain("Saldos informados");
});

it("diferencia quantidade indisponível em ação de quantidade inaplicável em RDB", async () => {
  expect(await assetPage(stock)).toContain("<td>Indisponível</td>");
  const page = await assetPage(rdb);
  expect(page).toContain("<th>Saldo informado</th>");
  expect(page).toContain("<td>—</td>");
  expect(page).not.toContain("Histórico de preços");
});

it("passa USD ao gráfico do ativo e exclui preço em reais mesmo com fonte prioritária", async () => {
  const page = await assetPage(usd);
  expect(page).toContain("Preço unitário (USD)");
  expect(page).not.toContain("R$");
  expect(vi.mocked(HistoryChart).mock.calls[0]?.[0]).toMatchObject({ currency: "USD", unit: true });
  expect(chartPoints(true)).toEqual([{ date, amount: "14" }]);
});

it("corta posição, históricos e últimas movimentações da Demo na referência inclusive", async () => {
  portfolio = "demo";
  const page = await assetPage(demo);
  expect(page).toContain("R$ 75,00");
  expect(page).toContain("30/11/2026 · Preço simulado");
  expect(page).toContain("R$ 51,00");
  expect(page).not.toContain("01/12/2026");
  expect(page).not.toContain("R$ 888,00");
  expect(chartPoints(true)).toEqual([{ date, amount: "25" }]);
  expect(chartPoints(false)).toEqual([{ date, amount: "60" }]);
});
