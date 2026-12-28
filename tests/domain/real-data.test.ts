import { expect, it } from "vitest";
import { formatMoney, formatPrice } from "@/lib/domain/format";
import { cashEffect } from "@/lib/domain/movements";
import { cashBalance, heldQuantity } from "@/lib/domain/positions";
import { pickPrice } from "@/lib/domain/prices";
import type { Transaction } from "@/lib/domain/types";
import { valuePortfolio } from "@/lib/domain/valuation";
import { account, bond, buy, dataset, day, deposit, outgoing, price, rdb, sale, second, snapshot, stock } from "./fixtures";

const tomorrow = "2026-01-02";
const later = "2026-01-03";
const quote = { ...price, assetId: bond.id, fonte: "tesouro", valor: "12.34" };
const balance = { ...snapshot, assetId: bond.id, quantidade: "2" };
const purchase = { ...buy, assetId: bond.id, data: tomorrow, quantidade: "0.5" };
const sold = { ...sale, assetId: bond.id, data: tomorrow, quantidade: "-2" };

it("prioriza a data até a referência e só então desempata por fonte", () => {
  const sources = ["b3", "brapi", "tesouro", "mercado_bitcoin", "simulado"];
  const prices = sources.map((fonte) => ({ ...price, fonte }));
  const recent = { ...price, data: tomorrow };
  const all = [...prices, recent, { ...price, data: later, fonte: "b3" },
    { ...price, data: tomorrow, fonte: "outra" }, { ...price, data: tomorrow, assetId: "outro", fonte: "b3" }];
  expect(pickPrice(all, stock.id, tomorrow)).toBe(recent);
  expect(pickPrice(all.reverse(), stock.id, tomorrow)).toBe(recent);
  for (const [i, expected] of prices.entries()) {
    const candidates = prices.slice(i);
    expect(pickPrice(candidates, stock.id, day)).toBe(expected);
    expect(pickPrice(candidates.reverse(), stock.id, day)).toBe(expected);
  }
});

it("soma só as quantidades posteriores ao último saldo com quantidade, da mesma conta e ativo", () => {
  const history: Transaction[] = [
    { ...purchase, data: day, quantidade: null }, purchase, { ...purchase, accountId: second.id },
    { ...purchase, data: later, quantidade: null }, buy,
    { ...purchase, tipo: "provento", quantidade: null }, { ...purchase, tipo: "taxa", quantidade: null },
  ];
  const snapshots = [balance, { ...balance, data: tomorrow, quantidade: null }, { ...balance, data: later }];
  expect(heldQuantity(history, snapshots, account.id, bond.id, tomorrow)).toBe("2.5");
  expect(heldQuantity(history, [], account.id, bond.id, tomorrow)).toBeNull();
  expect(heldQuantity([purchase], [], account.id, bond.id, tomorrow)).toBe("0.5");
  expect(heldQuantity([], [], account.id, bond.id, tomorrow)).toBeNull();
  expect(heldQuantity([purchase, { ...purchase, quantidade: null }], [balance], account.id, bond.id, tomorrow)).toBeNull();
});

it("avalia Tesouro por preço do dia do saldo, incorpora compra e ignora provento sem quantidade", () => {
  const ds = dataset([purchase, { ...purchase, tipo: "provento", quantidade: null }], [balance]);
  ds.prices = [quote];
  expect(valuePortfolio(ds, tomorrow).posicoes[0]).toMatchObject({
    quantidade: "2.5", precoUnitario: "12.34", precoMedio: null, valor: "30.85",
    fonte: "tesouro", dataValor: day, alertas: [],
  });
  expect(valuePortfolio(ds, "2026-01-08").posicoes[0]?.desatualizada).toBe(false);
  expect(valuePortfolio(ds, "2026-01-09").posicoes[0]?.alertas).toEqual([{ tipo: "desatualizado", desde: day }]);
  ds.prices = [{ ...quote, moeda: "USD" }];
  expect(valuePortfolio(ds, day).posicoes[0]).toMatchObject({ status: "nao_avaliada_brl", valor: null });
});

it("preserva o saldo do Tesouro sem preço, com preço anterior ou sem quantidade", () => {
  const ds = dataset([], [{ ...balance, data: tomorrow }]);
  for (const prices of [[], [quote]]) {
    ds.prices = prices;
    expect(valuePortfolio(ds, tomorrow).posicoes[0]).toMatchObject({
      valor: "100", fonte: "demo", dataValor: tomorrow, quantidade: "2", precoUnitario: null,
    });
  }
  ds.snapshots = [{ ...balance, quantidade: null }];
  expect(valuePortfolio(ds, "2026-01-09").posicoes[0]).toMatchObject({
    quantidade: null, valor: "100", fonte: "demo", desatualizada: false,
  });
  expect(valuePortfolio(ds, "2026-02-16").posicoes[0]?.desatualizada).toBe(true);
});

it("encerra na venda total e respeita saldo posterior sem inventar nova quantidade", () => {
  const ds = dataset([sold], [balance, { ...balance, data: later, quantidade: null, saldoInformado: "8" }]);
  ds.prices = [quote];
  const position = (date: string) => valuePortfolio(ds, date).posicoes.find((p) => p.assetId === bond.id);
  expect(position(day)).toMatchObject({ valor: "24.68", quantidade: "2" });
  expect(position(tomorrow)).toBeUndefined();
  expect(position(later)).toMatchObject({ valor: "8", quantidade: "0", dataValor: later });
});

it("mantém o saldo e sinaliza quantidade negativa e movimentação posterior", () => {
  const ds = dataset([{ ...sold, quantidade: "-3" }], [balance]);
  ds.prices = [{ ...quote, data: tomorrow }];
  expect(valuePortfolio(ds, tomorrow).posicoes[0]).toMatchObject({
    quantidade: "-1", valor: "100", precoUnitario: null,
    alertas: expect.arrayContaining([{ tipo: "quantidade_negativa" }, { tipo: "movimentacao_apos_saldo", data: tomorrow }]),
  });
});

it.each(["compra", "venda", "aporte", "resgate"] as const)("avisa a última %s posterior ao saldo", (tipo) => {
  const movement = tipo === "compra" ? buy : tipo === "venda" ? sale : deposit;
  const t = { ...movement, assetId: rdb.id, tipo };
  const ds = dataset([{ ...t, data: later }, { ...t, data: tomorrow }, t], [snapshot]);
  expect(valuePortfolio(ds, day).posicoes[0]?.alertas).toEqual([]);
  for (const data of [tomorrow, later]) {
    expect(valuePortfolio(ds, data).posicoes[0]?.alertas).toEqual([{ tipo: "movimentacao_apos_saldo", data }]);
  }
});

it("desconsidera provento, taxa e movimentação de outra conta ou aplicação no aviso", () => {
  const t = { ...deposit, assetId: rdb.id, data: tomorrow };
  const ds = dataset([{ ...t, tipo: "provento" }, { ...t, tipo: "taxa" },
    { ...t, accountId: second.id }, { ...t, assetId: bond.id }], [snapshot]);
  expect(valuePortfolio(ds, tomorrow).posicoes[0]?.alertas).toEqual([]);
});

it("não gera saldo em conta nem patrimônio parcial na B3", () => {
  const ds = dataset([buy, { ...sale, data: tomorrow }]);
  ds.accounts = [{ ...account, connectorId: "b3_import" }];
  expect(valuePortfolio(ds, day)).toMatchObject({ parcial: false, patrimonio: "100", posicoes: [{ tipo: "ativo" }] });
  expect(valuePortfolio(ds, tomorrow)).toMatchObject({ parcial: false, patrimonio: "60", posicoes: [{ tipo: "ativo" }] });
});

it("ignora efeitos inválidos na soma, sem confundi-los com zero", () => {
  expect(cashEffect({ ...outgoing, assetId: null, quantidade: null }, null)).toBeNull();
  for (const tipo of ["aporte", "resgate"] as const) {
    expect(cashEffect({ ...deposit, tipo, assetId: stock.id }, stock.classe)).toBeNull();
    expect(cashEffect({ ...deposit, tipo, assetId: rdb.id, valor: null }, rdb.classe)).toBeNull();
  }
  expect(cashBalance([deposit, { ...buy, valor: null }], [stock], account.id, "BRL", day)).toBe("100");
});

it.each([{ entries: [] }, { entries: [buy] }, { entries: [deposit] }])("isola lançamento inválido por conta e moeda (%#)", ({ entries }) => {
  const ds = dataset([...entries, { ...deposit, valor: null }, { ...deposit, moeda: "USD" },
    { ...deposit, accountId: second.id }]);
  const result = valuePortfolio(ds, day);
  expect(result.parcial).toBe(true);
  expect(result.posicoes.filter((p) => p.tipo === "caixa")).toMatchObject([
    { accountId: account.id, moeda: "BRL", valor: null, alertas: [{ tipo: "movimentacao_invalida" }] },
    { accountId: account.id, moeda: "USD", status: "nao_avaliada_brl", alertas: [] },
    { accountId: second.id, valor: "100", alertas: [] },
  ]);
});

it.each([
  ["0.00005", "0,00005"], ["0.5", "0,50"], ["0.000123456", "0,0001235"], ["0.99999", "1,00"],
  ["0.8533333", "0,8533"], ["0", "0,00"], ["0.85", "0,85"], ["15234.5", "15.234,50"],
])("formata preço %s", (value, expected) => {
  expect(formatPrice(value, "BRL")).toBe("R$ " + expected);
});

it("formata o sinal antes da moeda", () => {
  expect(formatMoney("-1500.26", "USD")).toBe("-USD 1.500,26");
});
