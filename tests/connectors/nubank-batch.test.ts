import { expect, it } from "vitest";
import { nubankBatch } from "@/lib/connectors/nubank-batch";
import type { PluggyInvestment } from "@/lib/connectors/pluggy-client";

const today = "2026-03-09";
const base: PluggyInvestment = {
  id: "11111111-1111-4111-8111-111111111111", type: "FIXED_INCOME", subtype: "CDB", currencyCode: "BRL",
  balance: "10", date: "2026-03-03T12:00:00Z", issuerCNPJ: "30.680.829/0001-43", movements: [],
};

it.each([
  ["CDI", "107.50", "0", "cdi", "107,5% do CDI", "rdb|CDI|107.5||"],
  ["SELIC", "100.0", null, "selic", "100% da Selic", "rdb|SELIC|100||"],
  ["IPCA", "100", "6.25", "ipca", "100% do IPCA + 6,25% ao ano", "rdb|IPCA|100|6.25|"],
  ["IPCA", "0", "6.25", "ipca", "IPCA + 6,25% ao ano", "rdb|IPCA||6.25|"],
  ["IGPM", "100", null, "outros", "100% de IGPM", "rdb|IGPM|100||"],
  [null, null, "12.50", "prefixado", "12,5% ao ano", "rdb|||12.5|"],
  [null, null, "0", "desconhecido", "sem a taxa informada", "rdb||||"],
] as const)("identifica %s, %s e %s", (rateType, rate, fixedAnnualRate, indexador, name, chave) => {
  const { lote } = nubankBatch([{ ...base, rateType, rate, fixedAnnualRate }], [], today);
  expect(lote.ativos).toMatchObject([{
    nome: "RDB Nubank " + name, chave, indexador, classe: "rdb", natureza: "renda_fixa",
    exposicao: "nacional", moeda: "BRL", vencimento: null,
    percentualIndexador: chave.split("|")[2] || null,
    spread: rateType ? chave.split("|")[3] || null : null,
    taxaContratada: rateType ? null : chave.split("|")[3] || null,
  }]);
});

it("separa CDB por emissor e vencimento em São Paulo e agrupa resgate diário", () => {
  const issueDate = "2026-03-02T12:00:00Z";
  const cdb = {
    ...base, issuer: "Banco Teste", issuerCNPJ: "12345678000199", issueDate,
    gracePeriodDate: "2026-03-04T12:00:00Z", dueDate: "2027-06-03T01:00:00Z", rateType: "CDI", rate: "100",
  };
  const { lote } = nubankBatch([cdb, { ...cdb, gracePeriodDate: issueDate }, { ...cdb, dueDate: null }], [], today);
  expect(lote.ativos).toMatchObject([{
    chave: "cdb:12345678000199|CDI|100||2027-06-02", classe: "cdb", emissor: "Banco Teste",
    nome: "CDB Banco Teste 100% do CDI, vence em 02/06/2027", vencimento: "2027-06-02",
  }, { chave: "cdb:12345678000199|CDI|100||", vencimento: null }]);
  expect(lote.posicoes.map((p) => p.saldoInformado)).toEqual(["10", "20"]);
});

it("zera o grupo ausente e aceita resgatado sem subtipo e emissor", () => {
  const known = nubankBatch([{ ...base, rateType: "CDI", rate: "100" }], [], today).lote.ativos;
  const { lote } = nubankBatch([{ ...base, balance: "0", issuerCNPJ: null, subtype: null }], known, today);
  expect(lote.ativos).toMatchObject([{ chave: "rdb||||", classe: "rdb" }, ...known]);
  expect(lote.posicoes).toEqual(["rdb||||", "rdb|CDI|100||"].map((ativo) => ({
    conta: "nubank", ativo, data: "2026-03-03", saldoInformado: "0", quantidade: null,
  })));
});

it("avisa por tipo, conta ausências de valor e só alerta sobre o saldo após cinco dias", () => {
  const other = { ...base, type: "FUND" };
  const interest = { type: "INTEREST", date: base.date, amount: "10" };
  const valid = { ...base, movements: [interest, interest, interest, { type: "SELL", date: base.date }] };
  const { lote, avisos } = nubankBatch([valid, other, { ...base, currencyCode: "USD" }], [], today);
  expect(lote.transacoes).toEqual([]);
  expect(avisos).toEqual([
    "2 aplicações do Nubank que não são RDB nem CDB em reais ficaram de fora.",
    "3 lançamentos do tipo INTEREST ficaram de fora.",
    "1 lançamento do tipo SELL ficou de fora.",
    "O saldo mais novo que a Pluggy tem é de 03/03/2026.",
  ]);
  expect(nubankBatch([{ ...base, subtype: "LCI" }], [], "2026-03-08").avisos).toEqual([
    "1 aplicação do Nubank que não é RDB nem CDB em reais ficou de fora.",
  ]);
});
