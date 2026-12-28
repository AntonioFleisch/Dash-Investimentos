import { strToU8, zipSync } from "fflate";

type Cell = string | { numeric: string } | { inline: string } | null;
type Tab = { name: string; rows: Cell[][] };
export const numeric = (numeric: string) => ({ numeric });

export const movement = ["Entrada/Saída", "Data", "Movimentação", "Produto", "Instituição", "Quantidade",
  "Preço unitário", "Valor da Operação"];
export const stocks = ["Produto", "Instituição", "Código de Negociação", "Código ISIN / Distribuição", "Tipo",
  "Quantidade", "Preço de Fechamento"];
export const bonds = ["Produto", "Instituição", "Código ISIN", "Indexador", "Vencimento", "Quantidade", "Valor Atualizado"];
export const xp = "XP INVESTIMENTOS CCTVM S/A";
export const purchase = ["Credito", "11/12/2025", "Transferência - Liquidação", "TEST3 - EMPRESA TESTE S.A.",
  xp, numeric("1"), numeric("12.1234567891"), numeric("12.1234567891")];
export const stock = ["TEST3 - EMPRESA TESTE S.A.", xp + ".", "TEST3", "BRTESTACNOR1 - 123", "ON",
  numeric("1"), numeric("13.0000000001")];

function escape(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
}

export function b3File(tabs: Tab[], change?: (files: Record<string, string>) => void) {
  const files: Record<string, string> = {};
  const shared: string[] = [];
  const sheets: string[] = [];
  const links: string[] = [];
  tabs.forEach(({ name, rows }, index) => {
    const id = `rId${index + 7}`;
    const target = `worksheets/sheet${tabs.length - index}.xml`;
    sheets.push(`<sheet name="${escape(name)}" r:id="${id}"/>`);
    links.unshift(`<Relationship Id="${id}" Target="${target}"/>`);
    const data = rows.map((row, i) => {
      const cells = row.map((cell, j) => {
        if (cell === null) return "";
        const ref = String.fromCharCode(65 + j) + (i + 1);
        if (typeof cell === "string") {
          const key = shared.push(`<si><t>${escape(cell)}</t></si>`) - 1;
          return `<c r="${ref}" t="s"><v>${key}</v></c>`;
        }
        if ("inline" in cell) return `<c r="${ref}" t="inlineStr"><is><t>${escape(cell.inline)}</t></is></c>`;
        return `<c r="${ref}"><v>${escape(cell.numeric)}</v></c>`;
      });
      return `<row r="${i + 1}">${cells.join("")}</row>`;
    });
    files["xl/" + target] = `<worksheet><sheetData>${data.join("")}</sheetData></worksheet>`;
  });
  files["xl/workbook.xml"] = `<workbook xmlns:r="urn:relationships"><sheets>${sheets.join("")}</sheets></workbook>`;
  files["xl/_rels/workbook.xml.rels"] = `<Relationships>${links.join("")}</Relationships>`;
  files["xl/sharedStrings.xml"] = `<sst>${shared.join("")}</sst>`;
  change?.(files);
  return zipSync(Object.fromEntries(Object.entries(files).map(([path, xml]) => [path, strToU8(xml)])));
}
