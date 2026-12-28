import { expect, it } from "vitest";
import { readStatement } from "@/lib/connectors/b3-statement";
import { readWorkbook } from "@/lib/connectors/b3-workbook";
import { b3File, bonds, movement, numeric, purchase, stock, stocks, xp } from "../helpers/b3-file";

const today = "2025-12-12";
const treasury = "Tesouro Selic 2031";
const product = "TEST3 - EMPRESA TESTE S.A.";

function row(action: string, side = "Credito", name = product, institution = xp) {
  return [side, "11/12/2025", action, name, institution, numeric("2"), numeric("1E-05"), numeric("20")];
}

function read(...rows: ReturnType<typeof row>[]) {
  return readStatement(readWorkbook(b3File([{ name: "Movimentação", rows: [movement, ...rows] }])), today, "2099-01-01");
}

it.each([
  ["Transferência - Liquidação", "Credito", product, "compra", "2", "0.00001", "20"],
  ["Transferência - Liquidação", "Débito", product, "venda", "-2", "0.00001", "20"],
  ["Dividendo", "Credito", product, "provento", null, null, "20"],
  ["Juros Sobre Capital Próprio", "Credito", product, "provento", null, null, "20"],
  ["Rendimento", "Crédito", product, "provento", null, null, "20"],
  ["Leilão de Fração", "Credito", product, "provento", null, null, "20"],
  ["Bonificação em Ativos", "Credito", product, "evento_corporativo", "2", null, null],
  ["Fração em Ativos", "Debito", product, "evento_corporativo", "-2", null, null],
  ["Compra", "Credito", treasury, "compra", "2", "0.00001", "20"],
  ["Venda", "Debito", treasury, "venda", "-2", "0.00001", "20"],
] as const)("importa %s, %s", (action, side, name, tipo, quantidade, precoUnitario, valor) => {
  const result = read(row(action, side, name));
  expect(result.avisos).toEqual([]);
  expect(result.lote.transacoes).toEqual([{
    conta: "rico", ativo: name === treasury ? "tesouro|TESOURO SELIC 2031" : "TEST3",
    data: "2025-12-11", tipo, quantidade, precoUnitario, valor, taxas: null, moeda: "BRL",
    sourceRef: expect.stringMatching(/^[a-f0-9]{64}:1$/),
  }]);
});

it.each([
  ["TEST3", "TESTE", "acao", "nacional"], ["TEST8", "TESTE", "acao", "nacional"],
  ["TEST31", "TESTE", "bdr", "internacional"], ["TEST34", "TESTE", "bdr", "internacional"],
  ["TEST39", "TESTE", "bdr", "internacional"], ["TEST11", "FII ETF", "fii", "nacional"],
  ["TEST11", "IMOB", "fii", "nacional"], ["TEST11", "Imobiliário", "fii", "nacional"],
  ["TEST11", "ETF S.A.", "etf", "desconhecida"], ["TEST11", "Índice", "etf", "desconhecida"],
  ["TEST11", "EMPRESA S.A.", "acao", "nacional"], ["TEST11", "TESTE", "outros", "desconhecida"],
])("classifica %s - %s", (ticker, nome, classe, exposicao) => {
  const result = read(row("Dividendo", "Credito", `${ticker} - ${nome}`));
  expect(result.lote.ativos[0]).toMatchObject({
    ticker, nome, classe, exposicao, natureza: classe === "outros" ? "nao_classificado" : "renda_variavel",
  });
  expect(result.avisos).toEqual(classe === "outros"
    ? ["Classe não identificada: TEST11. Importe uma Posição em que o papel apareça."] : []);
});

it("agrupa os avisos sem mostrar dados do título e não soma Atualização", () => {
  const cdb = row("RESGATE ANTECIPADO", "Debito", "CDB - CDB1234 - BANCO TESTE", "BANCO TESTE S.A.");
  const result = read(row("Desdobro"), cdb, cdb, ["Debito", "02/01/2025", ...cdb.slice(2)],
    row("Atualização"), row("Atualização"), purchase);
  expect(result.lote.transacoes).toHaveLength(1);
  expect(result.lote.transacoes[0]!.quantidade).toBe("1");
  expect(result.avisos).toEqual([
    '"Desdobro" (credito): 1 linha fora da importação, em 11/12/2025. Produtos: TEST3.',
    '"RESGATE ANTECIPADO" (debito) em BANCO TESTE S.A.: 3 linhas fora da importação, de 02/01/2025 a 11/12/2025. Produtos: CDB.',
    '"Atualização": 2 linhas fora da importação, porque repete a quantidade que você já tinha.',
  ]);
});

it("mostra até três dígitos no nome da instituição e oculta quatro mesmo separados", () => {
  const result = read(row("Dividendo", "Credito", product, "Banco 123"),
    row("Dividendo", "Credito", product, "Banco 12-34"));
  expect(result.avisos).toEqual([
    '"Dividendo" (credito) em Banco 123: 1 linha fora da importação, em 11/12/2025. Produtos: TEST3.',
    '"Dividendo" (credito) em instituição não identificada: 1 linha fora da importação, em 11/12/2025. Produtos: TEST3.',
  ]);
});

it("avisa sobre lados trocados, falta de quantidade ou valor e instituição não importada", () => {
  const result = read(row("Dividendo", "Debito"), row("Compra", "Debito", treasury), row("Venda", "Credito", treasury),
    row("Bonificação em Ativos", "Debito"), row("Fração em Ativos", "Credito"),
    [...purchase.slice(0, 5), "-", "-", "1"], [...purchase.slice(0, 7), ""], row("Dividendo", "Credito", product, "Banco Teste"));
  expect(result.lote.transacoes).toEqual([]);
  expect(result.lote.ativos).toEqual([]);
  expect(result.avisos).toHaveLength(7);
  expect(result.avisos).toContain('"Transferência - Liquidação" (credito): 2 linhas fora da importação, em 11/12/2025. Produtos: TEST3.');
});

it("mantém referências entre períodos com sobreposição, com variações da XP e compras idênticas", () => {
  const first = read(row("Dividendo"), purchase, purchase);
  const second = read([...purchase.slice(0, 4), xp + ".", ...purchase.slice(5)], purchase, row("Rendimento"));
  expect(first.lote.transacoes.slice(1)).toEqual(second.lote.transacoes.slice(0, 2));
  expect(second.lote.transacoes[1]!.sourceRef).toBe(second.lote.transacoes[0]!.sourceRef.replace(/:1$/, ":2"));
  expect(second.lote.contas).toHaveLength(1);
});

it.each(["1.234,56", "texto", "-1", "NaN", "1e9999999", "1.23456789012"])("recusa o lote com valor %s", (text) => {
  const result = read(purchase, [...purchase.slice(0, 7), text]);
  expect(result.lote.transacoes).toEqual([]);
  expect(result.erros).toEqual(["O extrato tem um dado em formato inesperado (linha 3). Nada foi importado."]);
});

it("recusa 31/02 sem citar a célula", () => {
  expect(read(["Credito", "31/02/2025", ...purchase.slice(2)]).erros)
    .toEqual(["O extrato tem um dado em formato inesperado (linha 2). Nada foi importado."]);
});

it("soma posições, ignora totais, identifica por planilha ou código e avisa sobre as demais", () => {
  const footer = [[], [null, null, null, null, null, null, null, "Total"],
    [null, null, null, null, null, null, null, numeric("26")]];
  const result = readStatement(readWorkbook(b3File([
    { name: "Acoes", rows: [[...stocks, "Valor Atualizado"], stock, stock, [product, xp, "TEST3", "", "", "-"], ...footer] },
    { name: "Outra", rows: [stocks, ["FIIS11 - FII TESTE", "Rico", "FIIS11", "", "", numeric("2"), "-"]] },
    { name: "ETF", rows: [stocks, ["ETFS11 - PAPEL", xp, "ETFS11", "", "Internacional", numeric("1"), "-"]] },
    { name: "BDR", rows: [stocks, ["BDRS11 - PAPEL", xp, "BDRS11", "", "", numeric("1"), "-"]] },
    { name: "Renda Fixa", rows: [["Produto", "Valor Atualizado"], ["CDB"], ["CDB"], [], [null, "Total"], [null, numeric("15")]] },
    { name: "Resumo", rows: [["Valor Atualizado"], [], ["Total"], [numeric("15")]] },
  ])), today, today);
  expect(result.lote.posicoes).toHaveLength(4);
  expect(result.lote.posicoes[0]).toEqual({ ativo: "TEST3", conta: "rico", quantidade: "2", saldoInformado: null, data: today });
  expect(result.lote.precos).toEqual([{ ativo: "TEST3", fonte: "b3", valor: "13.0000000001", data: today, moeda: "BRL" }]);
  expect(result.lote.ativos.map((a) => a.classe)).toEqual(["acao", "fii", "etf", "bdr"]);
  expect(result.lote.ativos[0]!.isin).toBe("BRTESTACNOR1");
  expect(result.lote.ativos[2]!.exposicao).toBe("internacional");
  expect(result.avisos).toEqual([
    'Planilha "Acoes": 1 linha fora da importação, sem instituição, código ou quantidade reconhecida.',
    'Planilha "Renda Fixa": 2 linhas fora da importação.',
    'Planilha "Resumo": 1 linha fora da importação.',
  ]);
});

it("avisa sobre classe desconhecida na Posição sem pedir outra Posição", () => {
  const result = readStatement(readWorkbook(b3File([
    { name: "Outra", rows: [stocks, ["TEST11 - PAPEL", xp, "TEST11", "", "", numeric("1"), "-"]] },
  ])), today, today);
  expect(result.avisos).toEqual(["Classe não identificada: TEST11."]);
});

it.each(["IPCA", "SELIC", "PREFIXADO", "outros"])("soma saldo e quantidade do Tesouro com indexador %s", (index) => {
  const title = ["Tesouro IPCA+ 2031", "Banco Teste", "TESTE", index, "01/01/2031", numeric("1E-05"), numeric("1.23")];
  const result = readStatement(readWorkbook(b3File([{ name: "Tesouro Direto", rows: [bonds, title, title] }])), today, today);
  expect(result.lote.precos).toEqual([]);
  expect(result.lote.posicoes[0]).toMatchObject({ quantidade: "0.00002", saldoInformado: "2.46" });
  expect(result.lote.ativos[0]).toMatchObject({
    chave: "tesouro|TESOURO IPCA+ 2031", nome: title[0], isin: "TESTE", indexador: index.toLowerCase(), vencimento: "2031-01-01",
  });
});
