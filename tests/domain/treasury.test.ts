import { describe, expect, it } from "vitest";
import { dec, toDecimalString } from "@/lib/domain/decimal";
import { averageCost } from "@/lib/domain/positions";
import { formatTreasuryRate, treasuryYield } from "@/lib/domain/treasury";
import type { Asset, PortfolioDataset, Price, Transaction } from "@/lib/domain/types";
import { valuePortfolio } from "@/lib/domain/valuation";
import { account, bond, buy, dataset, day, price, sale, second, snapshot, stock } from "./fixtures";

const ref = "2026-01-10";
const first = { ...buy, assetId: bond.id };
const next = { ...first, id: "next", data: "2026-01-08" };
const sell = { ...sale, assetId: bond.id, data: "2026-01-06" };
const quote = { ...price, assetId: bond.id, fonte: "tesouro", data: ref, valor: "12" };
const balance = { ...snapshot, assetId: bond.id, quantidade: "10" };
const income: Transaction = { ...first, id: "income", tipo: "provento", quantidade: null, valor: "5" };

function calculate(
  transactions: Transaction[] = [first], prices: Price[] = [quote], asset: Asset = bond,
  snapshots: PortfolioDataset["snapshots"] = [],
) {
  const ds = { ...dataset(transactions, snapshots), prices, assets: [asset, stock] };
  const position = valuePortfolio(ds, ref).posicoes.find((p) =>
    p.assetId === bond.id && p.accountId === account.id,
  );
  if (!position) throw new Error("Posição do Tesouro ausente");
  const result = treasuryYield(ds, position, ref);
  if (result.custo !== null) {
    const average = averageCost(transactions, account.id, bond.id, ref);
    if (average === null || position.quantidade === null) throw new Error("Faltou custo médio ou quantidade");
    expect(result.custo).toBe(toDecimalString(dec(average).times(position.quantidade)));
  }
  return result;
}

describe("taxas do Tesouro", () => {
  const table = { ...quote, data: day, taxaCompra: "6", taxaVenda: "7" };
  const fixed: Asset = { ...bond, indexador: "prefixado", taxaContratada: "8", spread: "9" };

  it("prioriza a taxa informada, inclusive zero, depois a da aplicação e por fim a tabela", () => {
    expect(calculate([{ ...first, taxaContratada: "0" }], [table], fixed).compras[0])
      .toMatchObject({ taxa: "0", origem: "informada" });
    expect(calculate([first], [table], fixed).compras[0]).toMatchObject({ taxa: "8", origem: "aplicacao" });
    expect(calculate([first], [table], { ...fixed, indexador: "ipca", spread: "-0.1" }).compras[0])
      .toMatchObject({ taxa: "-0.1", origem: "aplicacao" });
    expect(calculate([first], [table])).toMatchObject({
      compras: [{ taxa: "6", origem: "aproximada" }], taxaMedia: "6", aproximada: true,
    });
  });

  it.each([
    ["2026-01-06", "0", "aproximada"],
    ["2026-01-07", null, null],
  ])("limita a busca anterior a cinco dias para a compra de %s", (data, taxa, origem) => {
    const result = calculate([{ ...first, data }], [
      { ...table, taxaCompra: "0" }, { ...table, data: ref },
    ]);
    expect(result.compras[0]).toMatchObject({ taxa, origem });
  });

  it("ignora taxa nula no dia e escolhe a anterior mais próxima do mesmo título e fonte", () => {
    const result = calculate([next], [
      { ...table, data: "2026-01-07", taxaCompra: "-0.05" },
      { ...table, data: "2026-01-04" },
      { ...table, data: next.data, taxaCompra: null },
      { ...table, data: next.data, fonte: "b3" },
      { ...table, data: next.data, assetId: stock.id },
    ]);
    expect(result).toMatchObject({ taxaMedia: "-0.05", aproximada: true });
  });

  it("usa a última taxa de venda disponível até a referência, mesmo quando é zero", () => {
    const result = calculate([first], [
      { ...table, data: next.data, taxaVenda: "0" }, table,
      { ...table, data: ref, fonte: "b3" }, { ...table, data: ref, assetId: stock.id },
      { ...table, data: ref, taxaVenda: null }, { ...table, data: "2026-01-11" },
    ]);
    expect(result.taxaAtual).toEqual({ valor: "0", data: next.data });
    expect(calculate().taxaAtual).toBeNull();
  });

  it("pondera por valor mais taxas, sem arredondar a média para exibição", () => {
    const result = calculate([
      { ...first, valor: "95", taxas: "5", taxaContratada: "4.01" },
      { ...next, valor: "300" },
    ], [{ ...table, data: next.data, taxaCompra: "8" }]);
    // (100 × 4,01 + 300 × 8) / 400
    expect(result).toMatchObject({ taxaMedia: "7.0025", aproximada: true, custo: "400" });
  });

  it("reduz todas as compras anteriores à venda e mantém os valores originais na lista", () => {
    const result = calculate([
      { ...next, valor: "200", taxaContratada: "9" },
      { ...sell, quantidade: "-10" },
      { ...first, taxaContratada: "3" },
      { ...first, id: "other", valor: "300", taxaContratada: "7" },
    ]);
    // Restam 50 a 3%, 150 a 7% e 200 a 9%.
    expect(result).toMatchObject({ custo: "400", taxaMedia: "7.5", aproximada: false });
    expect(result.compras[0]).toEqual({
      transactionId: next.id, data: next.data, valor: "200", taxa: "9", origem: "informada",
    });
    expect(result.compras.find((p) => p.transactionId === first.id)?.valor).toBe("100");
  });

  it("processa compras antes de vendas na mesma data e recomeça ao zerar", () => {
    const result = calculate([
      { ...sell, id: "a", data: day, quantidade: "-10" }, { ...next, taxaContratada: "5" }, first,
    ]);
    expect(result).toMatchObject({ compras: [{ transactionId: next.id }], custo: "100", taxaMedia: "5" });
  });

  it("omite a média se falta uma taxa, mas mantém o ganho", () => {
    const result = calculate([next, first], [table, quote]);
    expect(result).toMatchObject({ taxaMedia: null, aproximada: false, ganho: { valor: "40" } });
  });
});

describe("ganho do Tesouro", () => {
  const incomplete = { custo: null, ganho: null, motivo: "historico_incompleto" };
  const unavailable = { custo: "100", ganho: null, motivo: "sem_valor_atual" };

  it("inclui taxas de compra no custo e sinaliza proventos sem somá-los ao ganho", () => {
    expect(calculate([{ ...first, valor: "98", taxas: "2" }, income])).toMatchObject({
      custo: "100", ganho: { valor: "20", percentual: "20" }, motivo: null, temProventos: true,
    });
  });

  it("preserva o sinal negativo no valor e no percentual", () => {
    expect(calculate([{ ...first, valor: "200" }], [{ ...quote, valor: "17.5" }]).ganho)
      .toEqual({ valor: "-25", percentual: "-12.5" });
  });

  it("mantém a precisão de averageCost quando o custo médio é uma dízima", () => {
    const thirds = { ...first, quantidade: "3", taxaContratada: "6" };
    expect(calculate([thirds])).toMatchObject({ taxaMedia: "6", motivo: null });
    expect(calculate([thirds, { ...sell, quantidade: "-1" }]).custo).not.toBeNull();
  });

  it("mantém frações de quantidade e valor além da precisão de float", () => {
    const amount = "1.000000000000000001";
    const result = calculate([{ ...first, quantidade: amount, valor: amount }], [{ ...quote, valor: "2" }]);
    expect(result.ganho).toEqual({ valor: amount, percentual: "100" });
  });

  it("isola conta, título e data, inclusive para proventos", () => {
    expect(calculate([
      first, { ...next, accountId: second.id }, { ...income, accountId: second.id },
      buy, { ...income, id: "other", assetId: stock.id },
      { ...sell, data: "2026-01-11" }, { ...income, id: "later", data: "2026-01-11" },
    ])).toMatchObject({ custo: "100", compras: [{ transactionId: first.id }], temProventos: false });
  });

  it("lista até as compras já liquidadas quando a quantidade não confere", () => {
    const result = calculate([first, { ...sell, quantidade: "-10" }, next], [quote], bond, [
      { ...balance, data: ref, quantidade: "11" },
    ]);
    expect(result).toMatchObject(incomplete);
    expect(result.compras.map((p) => p.transactionId)).toEqual([next.id, first.id]);
  });

  it("com histórico incompleto só preserva a média quando todas as taxas vêm da aplicação", () => {
    const asset = { ...bond, spread: "0" };
    const snapshots = [{ ...balance, data: ref }];
    expect(calculate([first, next], [quote], asset, snapshots))
      .toMatchObject({ ...incomplete, taxaMedia: "0", aproximada: false });
    expect(calculate([{ ...first, taxaContratada: "1" }, next], [quote], asset, snapshots))
      .toMatchObject({ ...incomplete, taxaMedia: null, aproximada: false });
    expect(calculate([], [quote], asset, snapshots)).toMatchObject({ ...incomplete, taxaMedia: null });
  });

  it.each(["transferencia", "ajuste_manual", "evento_corporativo"] as const)(
    "invalida o histórico com %s", (tipo) => {
      const event = { ...first, id: "event", tipo, quantidade: "1", valor: "10" };
      expect(calculate([first, event])).toMatchObject(incomplete);
    },
  );

  it("rejeita venda a descoberto mesmo se houver compra posterior", () => {
    expect(calculate([first, { ...sell, quantidade: "-11" }, next])).toMatchObject(incomplete);
  });

  it("rejeita custo zero e dados ausentes de compra ou venda", () => {
    expect(calculate([{ ...first, valor: "0" }])).toMatchObject(incomplete);
    expect(calculate([{ ...first, valor: null }])).toMatchObject(incomplete);
    expect(calculate([{ ...first, quantidade: null }], [quote], bond, [balance])).toMatchObject(incomplete);
    expect(calculate([first, { ...sell, valor: null }])).toMatchObject(incomplete);
    expect(calculate([first, { ...sell, quantidade: null }])).toMatchObject(incomplete);
  });

  it("mantém o custo sem valor atual ou com movimentação após o saldo", () => {
    expect(calculate([first], [])).toMatchObject(unavailable);
    expect(calculate([next], [], bond, [{ ...balance, quantidade: null }])).toMatchObject(unavailable);
  });

  it("prioriza histórico incompleto sobre ausência de valor atual", () => {
    expect(calculate([{ ...first, valor: null }], [])).toMatchObject(incomplete);
  });
});

describe("formatTreasuryRate", () => {
  it.each([
    ["ipca", "IGPM", "7.12", "IPCA + 7,12% a.a."],
    ["selic", "Selic", "0.05", "Selic + 0,05% a.a."],
    ["prefixado", "Prefixado", "12.3", "12,30% a.a."],
    ["outros", "Tesouro IGPM", "5", "IGP-M + 5,00% a.a."],
    [null, "Tesouro", "7.12", "7,12% a.a. (indexador não informado)"],
    ["ipca", "Tesouro", "-0.1", "IPCA - 0,10% a.a."],
    ["ipca", "Tesouro", "-0.004", "IPCA + 0,00% a.a."],
  ] as const)("formata %s (%s) com taxa %s", (indexador, nome, rate, expected) => {
    expect(formatTreasuryRate(rate, { nome, indexador })).toBe(expected);
  });
});
