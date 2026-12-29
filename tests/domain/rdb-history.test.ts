import { describe, expect, it } from "vitest";
import { addDays } from "@/lib/domain/dates";
import { dec } from "@/lib/domain/decimal";
import { depositBalance, type RdbDeposit } from "@/lib/domain/rdb-history";

const issue = "2026-12-23";
const date = (day: number) => addDays(issue, day);
const deposit: RdbDeposit = {
  data: date(10), bruto: "1005", emissao: issue, percentualCdi: "100",
  aplicacoes: [{ data: issue, valor: "1000" }], resgates: [],
};
const cdi = [{ data: issue, taxa: "0.5" }, { data: date(9), taxa: "0" }];

describe("saldo líquido de um RDB", () => {
  it.each(["100", "107.5"])("reconstrói cada dia a %s%% do CDI com dois resgates parciais", (percent) => {
    // De quarta a quarta, sem CDI no Natal, sábado e domingo.
    const rates = [
      { data: date(0), taxa: "0.050788" }, { data: date(1), taxa: "0.048317" },
      { data: date(5), taxa: "0.051234" }, { data: date(6), taxa: "0.052321" },
      { data: date(7), taxa: "0.049999" },
    ];
    const redemptions = [{ data: date(1), valor: "3210.45" }, { data: date(6), valor: "987.65" }];
    const amount = "12345.67";
    let principal = dec(amount);
    let gross = principal;
    const expected = [];

    // Simula para a frente. Cada resgate retira principal e lucro na mesma proporção.
    const retained = ["0", "0.031", "0.05425", "0.0775", "0.1085", "0.13175", "0.155", "0.186"];
    for (const [day, share] of retained.entries()) {
      const redemption = redemptions.find((r) => r.data === date(day));
      if (redemption) {
        const remaining = gross.minus(redemption.valor);
        principal = principal.mul(remaining).div(gross);
        gross = remaining;
      }
      expected.push(principal.plus(gross.minus(principal).mul(share)).toFixed(2));
      const rate = rates.find((r) => r.data === date(day));
      if (rate && day < 7) gross = gross.plus(gross.mul(rate.taxa).div("100").mul(percent).div("100"));
    }

    const position = {
      data: date(7), bruto: gross.toFixed(), emissao: issue, percentualCdi: percent,
      aplicacoes: [{ data: issue, valor: amount }], resgates: redemptions,
    };
    for (const [day, balance] of expected.entries()) {
      expect(depositBalance(position, rates, date(day)), date(day)).toBe(balance);
    }
  });

  it.each([
    [0, "20000.00"], [1, "20003.10"], [29, "20075.18"], [30, "20077.50"],
    [180, "20077.50"], [181, "20080.00"], [360, "20080.00"], [361, "20082.50"],
    [720, "20082.50"], [721, "20085.00"],
  ] as const)("desconta IOF e IR no dia %i", (day, expected) => {
    // A única taxa não nula gera exatamente 100 de lucro após a emissão.
    const position = { ...deposit, data: date(721), bruto: "20100", aplicacoes: [] };
    const rates = [{ data: issue, taxa: "0.5" }, { data: position.data, taxa: "0" }];
    expect(depositBalance(position, rates, date(day))).toBe(expected);
  });

  it("retorna zero antes da emissão e rejeita consulta após a leitura", () => {
    expect(depositBalance(deposit, [], date(-1))).toBe("0");
    expect(() => depositBalance({ ...deposit, bruto: "0" }, [], date(11))).toThrow();
  });

  it("recompõe o saldo até a véspera do resgate total e zera a partir dele", () => {
    const closed = { ...deposit, bruto: "0.00", resgates: [{ data: date(6), valor: "1005" }] };
    expect(depositBalance(closed, cdi, issue)).toBe("1000.00");
    expect(depositBalance(closed, cdi, date(5))).toBe("1000.66");
    for (const position of [closed, { ...closed, emissao: null, percentualCdi: null }]) {
      expect(depositBalance(position, [], date(5))).toBeNull();
      expect(depositBalance(position, [], date(6))).toBe("0");
      expect(depositBalance(position, [], date(7))).toBe("0");
    }
  });

  it("exige emissão, taxa e cobertura do CDI nas duas pontas, com tolerância de cinco dias", () => {
    expect(depositBalance({ ...deposit, percentualCdi: null }, cdi, issue)).toBeNull();
    expect(depositBalance({ ...deposit, emissao: null }, cdi, issue)).toBeNull();
    expect(depositBalance(deposit, [], issue)).toBeNull();
    const rate = (day: number) => [{ data: date(day), taxa: "0.5" }];
    expect(depositBalance(deposit, rate(4), issue)).toBeNull();
    expect(depositBalance(deposit, rate(5), issue)).toBe("1000.00");
    expect(depositBalance(deposit, rate(6), issue)).toBeNull();
  });

  it("soma o resgate na emissão só para conferir as aplicações", () => {
    const position = {
      ...deposit, bruto: "804", resgates: [{ data: issue, valor: "200" }],
      aplicacoes: [{ data: issue, valor: "600" }, { data: issue, valor: "400" }],
    };
    expect(depositBalance(position, cdi, issue)).toBe("800.00");
    expect(depositBalance(position, cdi, date(1))).toBe("800.12");
  });

  it.each(["995", "1005"])("aceita desvio de exatamente 0,5%% com bruto %s", (bruto) => {
    expect(depositBalance({ ...deposit, bruto, data: issue }, cdi, issue)).toBe(bruto + ".00");
  });

  it.each(["994.99999999999999999", "1005.00000000000000001"])(
    "recusa desvio acima de 0,5%% em todas as datas calculáveis com bruto %s", (bruto) => {
      const rates = cdi.map((rate) => ({ ...rate, taxa: "0" }));
      for (const day of [0, 1, 10]) {
        expect(depositBalance({ ...deposit, bruto }, rates, date(day))).toBeNull();
      }
    },
  );
});
