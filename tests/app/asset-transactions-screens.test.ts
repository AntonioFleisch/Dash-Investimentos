import { Children, createElement, isValidElement, type ReactNode } from "react";
import { prerender } from "react-dom/static";
import { LineChart, Tooltip, YAxis } from "recharts";
import { beforeAll, expect, it, vi } from "vitest";
import { History } from "@/app/(app)/ativos/[id]/history";
import { HistoryChart, type Series } from "@/app/(app)/ativos/[id]/history-chart";
import AssetPage from "@/app/(app)/ativos/[id]/page";
import TransactionsPage from "@/app/(app)/movimentacoes/page";
import { getDb } from "@/lib/db/client";
import { getPortfolioDataset } from "@/lib/db/queries";
import { accounts, assets, positionSnapshots, transactions } from "@/lib/db/schema";
import { getAssetDetail } from "@/lib/db/transaction-queries";
import { dec } from "@/lib/domain/decimal";
import { valuePortfolio } from "@/lib/domain/valuation";
import { createTestDb } from "../helpers/db";

vi.mock("@/lib/auth/session", () => ({ requireSession: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ getDb: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "demo" }) }) }));

const assetId = crypto.randomUUID();
const date = "2026-11-30";

beforeAll(async () => {
  const db = await createTestDb();
  vi.mocked(getDb).mockReturnValue(db);
  const origin = { portfolioId: "demo", connectorId: "demo" };
  const from = crypto.randomUUID();
  const to = crypto.randomUUID();
  const stock = crypto.randomUUID();
  await db.insert(accounts).values([
    { ...origin, id: from, descricao: "Principal", institutionId: "rico" },
    { ...origin, id: to, descricao: "Reserva", institutionId: "nubank" },
  ]);
  await db.insert(assets).values([
    { ...origin, id: assetId, nome: "Renda fixa", classe: "cdb", natureza: "renda_fixa", exposicao: "nacional", moeda: "BRL" },
    { ...origin, id: stock, nome: "Ação teste", classe: "acao", natureza: "renda_variavel", exposicao: "nacional", moeda: "BRL" },
  ]);
  const transfer = {
    ...origin, assetId: stock, data: date, tipo: "transferencia", fluxo: "interno", moeda: "BRL", transferRef: crypto.randomUUID(),
  } as const;
  await db.insert(transactions).values([
    { ...transfer, id: crypto.randomUUID(), accountId: from, quantidade: "-12.345", hash: crypto.randomUUID(), sourceRef: "saida" },
    { ...transfer, id: crypto.randomUUID(), accountId: to, quantidade: "12.345", hash: crypto.randomUUID(), sourceRef: "entrada" },
  ]);
  const snapshot = { portfolioId: "demo", data: date, accountId: from, assetId };
  await db.insert(positionSnapshots).values([
    { ...snapshot, id: crypto.randomUUID(), connectorId: "manual", saldoInformado: "100" },
    { ...snapshot, id: crypto.randomUUID(), connectorId: "b3_import", saldoInformado: "250" },
  ]);
}, 60000);

async function html(element: ReactNode) {
  const { prelude } = await prerender(element);
  return (await new Response(prelude).text()).replaceAll("<!-- -->", "");
}

// O Recharts não desenha no servidor. Inspecionamos os elementos antes da renderização.
function findProps<T>(tree: ReactNode, type: unknown): T | undefined {
  for (const child of Children.toArray(tree)) {
    if (!isValidElement<{ children?: ReactNode }>(child)) continue;
    if (child.type === type) return child.props as T;
    const nested = findProps<T>(child.props.children, type);
    if (nested) return nested;
  }
}

it("formata em USD o eixo e a dica do gráfico", async () => {
  const series = [{ name: "Exterior", points: [{ date, amount: "1234.56" }] }];
  const tree = HistoryChart({ currency: "USD", series });
  const axis = findProps<{ ticks: number[]; tickFormatter: (tick: number) => string }>(tree, YAxis)!;
  const chart = findProps<{ data: unknown[] }>(tree, LineChart)!;
  const tooltip = findProps<{ content: (props: { payload: { payload: unknown }[] }) => ReactNode }>(tree, Tooltip)!;
  expect(axis.ticks.map(axis.tickFormatter)).toEqual(["USD 1.234,56"]);
  const tip = await html(tooltip.content({ payload: [{ payload: chart.data[0] }] }));
  expect(tip).toContain("USD 1.234,56");
  expect(tip).not.toContain("R$");
});

it("mostra as duas pernas da transferência de ativo em quantidade", async () => {
  const page = await html(createElement(TransactionsPage, { searchParams: Promise.resolve({}) }));
  expect(page).toContain(">-12,345</td>");
  expect(page).toContain(">12,345</td>");
});

it("abre a primeira página de movimentações com pagina=abc", async () => {
  const page = await html(createElement(TransactionsPage, { searchParams: Promise.resolve({ pagina: "abc" }) }));
  expect(page).toContain("Página 1 de 1");
  expect(page).toContain("Ação teste");
});

it("mantém a referência fixa no ativo da Demo", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2027-02-01T12:00:00Z"));
    const page = await html(createElement(AssetPage, { params: Promise.resolve({ id: assetId }) }));
    expect(page).toContain("Referência em 30/11/2026");
  } finally {
    vi.useRealTimers();
  }
});

it("desempata saldos do mesmo dia como a avaliação, em ambas as ordens", async () => {
  const asset = await getAssetDetail(getDb(), "demo", assetId);
  const data = await getPortfolioDataset(getDb(), "demo", date);
  for (const snapshots of [data.snapshots, [...data.snapshots].reverse()]) {
    const ds = { ...data, snapshots };
    const position = valuePortfolio(ds, date).posicoes.find((p) => p.assetId === assetId)!;
    expect(position.valor).toBe("250");
    const { series } = findProps<{ series: Series[] }>(History({ asset: asset!, ds }), HistoryChart)!;
    expect(series).toHaveLength(1);
    expect(series[0]!.points).toEqual([{ date, amount: expect.any(String) }]);
    expect(dec(series[0]!.points[0]!.amount).eq(position.valor!)).toBe(true);
  }
});
