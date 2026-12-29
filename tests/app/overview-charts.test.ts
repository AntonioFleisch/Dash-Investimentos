import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { prerender } from "react-dom/static";
import { YAxis } from "recharts";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Overview from "@/app/(app)/page";
import { AllocationChart, HistoryChart } from "@/components/charts";
import { getPortfolioDataset } from "@/lib/db/queries";
import { buy, dataset, deposit } from "../domain/fixtures";

const cookie = vi.hoisted(() => ({ value: "pessoal" }));
vi.mock("@/lib/db/client", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/db/queries", () => ({ getPortfolioDataset: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => cookie }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/" }));

beforeEach(() => {
  vi.setSystemTime(new Date("2026-08-20T12:00:00Z"));
  cookie.value = "pessoal";
});
afterEach(() => {
  vi.useRealTimers();
});

type Props = { children?: ReactNode };
type Axis = { ticks: number[]; domain: [number, number]; tickFormatter: (tick: number) => string };

// O Recharts não desenha no servidor. Inspecionamos os elementos antes da renderização.
function find<T>(tree: ReactNode, type: unknown): ReactElement<T> | undefined {
  for (const child of Children.toArray(tree)) {
    if (!isValidElement<Props>(child)) continue;
    if (child.type === type) return child as ReactElement<T>;
    const nested = find<T>(child.props.children, type);
    if (nested) return nested;
  }
}

function axis(...amounts: (string | null)[]) {
  const points = amounts.map((amount, i) => ({ date: `2026-0${i + 1}-28`, amount, status: "" }));
  return find<Axis>(HistoryChart({ points }), YAxis)!.props;
}

function overview(searchParams = {}) {
  return Overview({ searchParams: Promise.resolve(searchParams) });
}

it.each([
  [["1500", null, "6800.4"], ["R$ 0,00", "R$ 2.000,00", "R$ 4.000,00", "R$ 6.000,00", "R$ 8.000,00"]],
  [["0.12", "0.3"], ["R$ 0,00", "R$ 0,10", "R$ 0,20", "R$ 0,30"]],
  [["-1200", "3400"], ["-R$ 2.000,00", "-R$ 1.000,00", "R$ 0,00", "R$ 1.000,00", "R$ 2.000,00", "R$ 3.000,00", "R$ 4.000,00"]],
  [["-300"], ["-R$ 300,00", "-R$ 200,00", "-R$ 100,00", "R$ 0,00"]],
  [["0"], ["R$ 0,00", "R$ 1,00"]],
])("o eixo de %j parte do zero, com marcas redondas", (amounts, labels) => {
  const { ticks, domain, tickFormatter } = axis(...amounts);
  expect(ticks.map(tickFormatter)).toEqual(labels);
  expect(domain).toEqual([ticks[0], ticks.at(-1)]);
});

it("o topo do eixo fica perto do maior valor", () => {
  for (let max = 1; max < 1e7; max *= 1.07) {
    const { ticks } = axis(String(max));
    expect(ticks.length).toBeLessThanOrEqual(6);
    expect(ticks.at(-1)).toBeGreaterThanOrEqual(max);
    expect(max / ticks.at(-1)!).toBeGreaterThanOrEqual(0.75);
  }
});

it("anima de novo só o gráfico que mudou", async () => {
  vi.mocked(getPortfolioDataset).mockResolvedValue(dataset([deposit]));
  const keys = async (params = {}) => {
    const tree = await overview(params);
    return [HistoryChart, AllocationChart].map((chart) => find(tree, chart)!.key);
  };
  const [history, allocation] = await keys();
  const [otherPeriod, sameAllocation] = await keys({ periodo: "6M" });
  expect(otherPeriod).not.toBe(history);
  expect(sameAllocation).toBe(allocation);
  const [sameHistory, otherDimension] = await keys({ alocacao: "classe" });
  expect(sameHistory).toBe(history);
  expect(otherDimension).not.toBe(allocation);
  cookie.value = "demo";
  const [demoHistory, demoAllocation] = await keys();
  expect(demoHistory).not.toBe(history);
  expect(demoAllocation).not.toBe(allocation);
});

it("troca o gráfico por um aviso só quando nenhuma data do período tem avaliação", async () => {
  const unpriced = { ...dataset([buy]), prices: [] };
  vi.mocked(getPortfolioDataset).mockResolvedValue(unpriced);
  const tree = await overview();
  expect(find(tree, HistoryChart)).toBeUndefined();
  const { prelude } = await prerender(tree);
  expect(await new Response(prelude).text()).toContain("Sem posições avaliadas no período.");
  vi.mocked(getPortfolioDataset).mockResolvedValue({ ...unpriced, transactions: [buy, { ...deposit, data: "2026-06-10", valor: "500" }] });
  expect(find(await overview(), HistoryChart)).toBeDefined();
});
