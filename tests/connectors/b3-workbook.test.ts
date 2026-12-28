import { expect, it } from "vitest";
import { readWorkbook } from "@/lib/connectors/b3-workbook";
import { b3File, numeric } from "../helpers/b3-file";

const tabs = [
  { name: "BDR", rows: [["A", "B", "C", "D"], [" ação ", null, numeric("12345678901.12345678"), { inline: " A & B " }]] },
  { name: "ETF", rows: [
    ["Produto", "Conta", "CNPJ", "Escriturador", "Conta de custódia", "CNPJ da Empresa", "CNPJ do Fundo", "Escriturador do Fundo"],
    ["TEST11", "privado", "privado", "privado", "privado", "privado", "privado", "privado"],
  ] },
];

it("resolve vínculos fora de ordem e preserva textos, lacunas e números sem ler colunas privadas", () => {
  const bytes = b3File(tabs, (files) => {
    files["xl/sharedStrings.xml"] = files["xl/sharedStrings.xml"]!.replace("<t> ação </t>",
      "<r><t> aç</t></r><rPh><t>ignorar</t></rPh><r><t>ão </t></r>");
    files["xl/other.xml"] = "<!DOCTYPE ignored>";
  });
  expect(readWorkbook(bytes)).toEqual([
    { nome: "BDR", colunas: ["A", "B", "C", "D"], linhas: [
      { linha: "2", celulas: { A: "ação", B: "", C: "12345678901.12345678", D: "A & B" } },
    ] },
    { nome: "ETF", colunas: ["Produto"], linhas: [{ linha: "2", celulas: { Produto: "TEST11" } }] },
  ]);
});

it("aceita arquivo só com inlineStr sem tabela compartilhada", () => {
  const bytes = b3File([{ name: "ETF", rows: [[{ inline: "Título" }], [{ inline: "Texto" }]] }],
    (files) => { delete files["xl/sharedStrings.xml"]; });
  expect(readWorkbook(bytes)[0]!.linhas[0]!.celulas).toEqual({ Título: "Texto" });
});

it("recusa lixo, partes ausentes, DTD e XML malformado", () => {
  expect(() => readWorkbook(new Uint8Array([1]))).toThrow();
  for (const path of ["xl/workbook.xml", "xl/sharedStrings.xml", "xl/_rels/workbook.xml.rels", "xl/worksheets/sheet1.xml"]) {
    expect(() => readWorkbook(b3File(tabs, (files) => { delete files[path]; }))).toThrow();
    expect(() => readWorkbook(b3File(tabs, (files) => { files[path] = "<!DOCTYPE x>" + files[path]; }))).toThrow();
    expect(() => readWorkbook(b3File(tabs, (files) => { files[path] += "<"; }))).toThrow();
  }
});

it("aceita 4 MB descompactados e recusa um byte a mais na soma das partes", () => {
  const file = (extra: number) => b3File(tabs, (files) => {
    const size = Object.values(files).reduce((sum, xml) => sum + Buffer.byteLength(xml), 0);
    files["xl/worksheets/sheet1.xml"] += " ".repeat(2 * 1024 * 1024);
    files["xl/worksheets/sheet2.xml"] += " ".repeat(2 * 1024 * 1024 - size + extra);
  });
  expect(readWorkbook(file(0))).toHaveLength(2);
  const bytes = file(1);
  expect(bytes.length).toBeLessThan(1024 * 1024);
  expect(() => readWorkbook(bytes)).toThrow();
});

it("aceita a coluna 100 (CV) e recusa a 101 (CW) mesmo com lacunas", () => {
  const file = (column: string) => b3File(tabs, (files) => {
    const path = "xl/worksheets/sheet2.xml";
    files[path] = files[path]!.replaceAll('r="D', 'r="' + column);
  });
  expect(readWorkbook(file("CV"))[0]!.linhas[0]!.celulas.D).toBe("A & B");
  expect(() => readWorkbook(file("CW"))).toThrow();
});

it("recusa tamanho menor que o real mesmo quando só truncaria um espaço", () => {
  const bytes = Buffer.from(b3File(tabs, (files) => { files["xl/worksheets/sheet2.xml"] += " "; }));
  const header = bytes.indexOf("PK\x01\x02");
  bytes.writeUInt32LE(bytes.readUInt32LE(header + 24) - 1, header + 24);
  expect(() => readWorkbook(bytes)).toThrow();
});
