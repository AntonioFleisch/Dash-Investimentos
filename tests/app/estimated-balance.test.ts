import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Area, AreaChart, Tooltip } from "recharts";
import { afterEach, expect, it, vi } from "vitest";
import Overview from "@/app/(app)/page";
import { History } from "@/app/(app)/ativos/[id]/history";
import { HistoryChart } from "@/components/charts";
import { getPortfolioDataset } from "@/lib/db/queries";
import { buy, dataset, rdb, snapshot } from "../domain/fixtures";

vi.mock("@/lib/db/client", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/db/queries", () => ({ getPortfolioDataset: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "pessoal" }) }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/" }));

afterEach(() => { vi.useRealTimers(); });

function find<T>(tree: ReactNode, type: unknown): T | undefined {
  for (const child of Children.toArray(tree)) {
    if (!isValidElement<{ children?: ReactNode }>(child)) continue;
    if (child.type === type) return child.props as T;
    const nested = find<T>(child.props.children, type);
    if (nested) return nested;
  }
}

const estimated = { ...snapshot, data: "2026-02-28", estimado: true };
const read = { ...snapshot, id: "read", data: "2026-03-31", connectorId: "b3_import" as const };
const marker = "var(--partial)";

it.each([
  [true, false, "Saldo estimado"],
  [false, true, "Avaliação parcial"],
  [true, true, "Avaliação parcial, com saldo estimado"],
  [false, false, ""],
] as const)("Visão geral com estimado=%s e parcial=%s", async (estimado, partial, message) => {
  vi.setSystemTime(new Date("2026-04-20T12:00:00Z"));
  const ds = dataset(partial ? [buy] : [], [{ ...estimated, estimado }, read]);
  vi.mocked(getPortfolioDataset).mockResolvedValue({ ...ds, prices: [] });
  const page = await Overview({ searchParams: Promise.resolve({}) });
  const chart = HistoryChart(find<Parameters<typeof HistoryChart>[0]>(page, HistoryChart)!);
  const html = renderToStaticMarkup(chart);
  expect(html.includes("Alguns meses usam saldos do Nubank calculados pelo CDI.")).toBe(estimado);
  expect(html.includes("Avaliação parcial")).toBe(partial);

  const { data } = find<{ data: { date: string }[] }>(chart, AreaChart)!;
  const index = data.findIndex((p) => p.date === estimated.data);
  const payload = data[index]!;
  const { content } = find<{ content: (props: { payload: object[] }) => ReactNode }>(chart, Tooltip)!;
  const tip = renderToStaticMarkup(content({ payload: [{ payload }] }));
  expect(tip).toContain("R$");
  expect(tip).toContain("100,00");
  expect(tip.includes(marker)).toBe(partial);
  expect(tip.replace(/<[^>]+>/g, "")).toBe("28/02/2026R$ 100,00" + message);

  const { dot } = find<{ dot: (props: object) => ReactNode }>(chart, Area)!;
  const point = renderToStaticMarkup(dot({ payload, index, cx: 1, cy: 1 }));
  expect(point.includes(marker)).toBe(partial);
});

const asset = {
  ...rdb, mercado: null, isin: null, taxaContratada: null, percentualIndexador: null,
  spread: null, desconsiderado: false, sourceId: null,
};

it("usa o último estimado exibido, mesmo com leitura posterior e empate", () => {
  const ds = dataset([], [read, { ...estimated, data: read.data }, estimated]);
  const html = renderToStaticMarkup(History({ asset, ds }));
  expect(html).toContain("Os saldos até 28/02/2026 foram calculados pelo CDI, já sem impostos.");
});

it.each([[read], [read, { ...estimated, data: read.data }]])("omite a nota sem estimativa vencedora", (...snapshots) => {
  const html = renderToStaticMarkup(History({ asset, ds: dataset([], snapshots) }));
  expect(html).toContain("Saldos informados");
  expect(html).not.toContain("calculados pelo CDI");
});
