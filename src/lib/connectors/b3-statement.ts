import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { suggestExposicao, suggestNatureza } from "@/lib/domain/classification";
import { dec, toDecimalString } from "@/lib/domain/decimal";
import { formatDate } from "@/lib/domain/format";
import type { AssetClasse, IsoDate } from "@/lib/domain/types";
import {
  emptyResult, type ConnectorResult, type ImportedAccount, type ImportedAsset, type ImportedPosition,
  type ImportedPrice,
} from "./base";
import type { Sheet } from "./b3-workbook";

const movementColumns = ["Entrada/Saída", "Data", "Movimentação", "Produto", "Instituição", "Quantidade",
  "Preço unitário", "Valor da Operação"];
const common = ["Produto", "Instituição", "Quantidade"];
const stockColumns = [...common, "Código de Negociação", "Código ISIN / Distribuição", "Tipo", "Preço de Fechamento"];
const bondColumns = [...common, "Código ISIN", "Indexador", "Vencimento", "Valor Atualizado"];

function normalize(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().replace(/[^\p{L}\p{N}+]+/gu, " ").trim();
}

function has(sheet: Sheet, columns: string[]) {
  return columns.every((column) => sheet.colunas.includes(column));
}

const isoDate = z.iso.date();
function date(text: string) {
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(text)) throw new Error();
  const iso = text.split("/").reverse().join("-");
  if (!isoDate.safeParse(iso).success) throw new Error();
  return iso;
}

function decimal(text: string, quantity = false) {
  if (!text || text === "-") return null;
  if (!/^\d+(?:\.\d+)?(?:[Ee][+-]?\d+)?$/.test(text)) throw new Error();
  return checkedDecimal(dec(text), quantity);
}

function checkedDecimal(value: ReturnType<typeof dec>, quantity = false) {
  // Não arredondar ao gravar em NUMERIC(38,18) ou NUMERIC(28,10).
  if (!value.isFinite() || value.e >= (quantity ? 20 : 18) || value.dp() > (quantity ? 18 : 10)) throw new Error();
  return toDecimalString(value);
}

function account(name: string, treasury: boolean): ImportedAccount | null {
  const key = normalize(name);
  if (/^(XP|RICO)/.test(key)) {
    return { chave: "rico", institutionId: "rico", custodiante: "XP Investimentos", descricao: "Rico" };
  }
  if (!key || !treasury) return null;
  return { chave: "tesouro|" + key, institutionId: "tesouro_direto", custodiante: name, descricao: "Tesouro Direto" };
}

function classify(ticker: string, name: string): AssetClasse {
  const suffix = ticker.slice(4);
  if (/^3[1-9]$/.test(suffix)) return "bdr";
  if (/^[3-8]$/.test(suffix)) return "acao";
  if (suffix === "11") {
    const words = normalize(name);
    if (/\b(FII|IMOB|IMOBILIARIO)\b/.test(words)) return "fii";
    if (/\b(ETF|INDICE)\b/.test(words)) return "etf";
    if (/\bS A\b/.test(words)) return "acao";
  }
  return "outros";
}

const sheetClasses = new Map<string, AssetClasse>([["ACOES", "acao"], ["BDR", "bdr"], ["ETF", "etf"]]);
const tickerPattern = /^[A-Z][A-Z0-9]{3}\d{1,2}$/;

function stock(product: string, ticker: string, sheet?: string, cells?: Record<string, string>): ImportedAsset | null {
  if (!tickerPattern.test(ticker)) return null;
  const nome = product.replace(/^[A-Z0-9]+\s*-\s*/i, "").trim();
  if (!nome) return null;
  const classe = sheetClasses.get(normalize(sheet ?? "")) ?? classify(ticker, nome);
  const international = normalize(cells?.Tipo ?? "") === "INTERNACIONAL";
  return {
    chave: ticker, ticker, nome, moeda: "BRL", classe,
    natureza: classe === "outros" ? "nao_classificado" : suggestNatureza(classe),
    exposicao: international ? "internacional" : classe === "acao" || classe === "fii" ? "nacional" : suggestExposicao(classe),
    isin: cells?.["Código ISIN / Distribuição"]?.split(" - ")[0]?.trim() || null,
  };
}

function bond(nome: string, cells?: Record<string, string>): ImportedAsset {
  const asset: ImportedAsset = {
    chave: "tesouro|" + normalize(nome), nome, moeda: "BRL", classe: "tesouro",
    natureza: "renda_fixa", exposicao: "nacional",
  };
  if (cells) {
    const index = normalize(cells.Indexador!).toLowerCase();
    asset.indexador = index === "ipca" || index === "selic" || index === "prefixado" ? index : "outros";
    asset.isin = cells["Código ISIN"] || null;
    asset.vencimento = cells.Vencimento ? date(cells.Vencimento) : null;
  }
  return asset;
}

function movementType(treasury: boolean, action: string, side: string) {
  if (treasury) {
    if (action === "COMPRA" && side === "CREDITO") return "compra";
    if (action === "VENDA" && side === "DEBITO") return "venda";
    return null;
  }
  if (side === "CREDITO") {
    if (action === "TRANSFERENCIA LIQUIDACAO") return "compra";
    if (action === "BONIFICACAO EM ATIVOS") return "evento_corporativo";
    if (["DIVIDENDO", "JUROS SOBRE CAPITAL PROPRIO", "RENDIMENTO", "LEILAO DE FRACAO"].includes(action)) return "provento";
  }
  if (side === "DEBITO") {
    if (action === "TRANSFERENCIA LIQUIDACAO") return "venda";
    if (action === "FRACAO EM ATIVOS") return "evento_corporativo";
  }
  return null;
}

function skipped(count: number) {
  return (count === 1 ? "1 linha" : `${count} linhas`) + " fora da importação";
}

// Só rótulos de categorias, nunca o produto inteiro ou uma identificação numérica.
function label(text: string, fallback: string) {
  if (!/^[\p{L}\p{M}\d .+()&'/-]{1,100}$/u.test(text)) return fallback;
  return text.replace(/\D/g, "").length <= 3 ? text : fallback;
}

type Warning = { title: string; count: number; first: string; last: string; products: Set<string> };

function movements(sheet: Sheet, result: ConnectorResult, register: Register) {
  const occurrences = new Map<string, number>();
  const warnings = new Map<string, Warning>();
  let updates = 0;
  for (const { linha, celulas: c } of sheet.linhas) {
    if (!Object.values(c).some(Boolean)) continue;
    try {
      const data = date(c.Data!);
      const action = normalize(c["Movimentação"]!);
      const side = normalize(c["Entrada/Saída"]!);
      const product = c.Produto!;
      const treasury = normalize(product).startsWith("TESOURO ");
      const code = product.split(" - ")[0]!.trim().toUpperCase();
      const institution = c["Instituição"]!;
      const owner = account(institution, treasury);
      const asset = treasury ? bond(product) : stock(product, code);
      const tipo = movementType(treasury, action, side);
      const units = decimal(c.Quantidade!, true);
      const price = decimal(c["Preço unitário"]!);
      const amount = decimal(c["Valor da Operação"]!);
      if (action === "ATUALIZACAO") {
        updates++;
        continue;
      }
      if (!owner || !asset || !tipo || (tipo !== "provento" && (!units || units === "0")) ||
          (tipo !== "evento_corporativo" && amount === null)) {
        const key = JSON.stringify([action, side, owner ? "" : normalize(institution)]);
        let warning = warnings.get(key);
        if (!warning) {
          const where = owner ? "" : " em " + label(institution, "instituição não identificada");
          const category = label(c["Movimentação"]!, "Movimentação não identificada");
          const title = `"${category}" (${label(side.toLowerCase(), "lado desconhecido")})${where}`;
          warning = { title, count: 0, first: data, last: data, products: new Set() };
          warnings.set(key, warning);
        }
        warning.count++;
        if (data < warning.first) warning.first = data;
        if (data > warning.last) warning.last = data;
        const recognized = tickerPattern.test(code) || /^[A-Z]{2,5}$/.test(code);
        warning.products.add(treasury ? "Tesouro" : recognized ? code : "outros");
        continue;
      }
      register(owner, asset);
      const quantidade = tipo === "provento" ? null : side === "DEBITO" ? "-" + units : units;
      const precoUnitario = tipo === "compra" || tipo === "venda" ? price : null;
      const valor = tipo === "evento_corporativo" ? null : amount;
      const hash = createHash("sha256").update(JSON.stringify([
        data, action, side, owner.chave, asset.chave, quantidade, precoUnitario, valor,
      ])).digest("hex");
      const order = (occurrences.get(hash) ?? 0) + 1;
      occurrences.set(hash, order);
      result.lote.transacoes.push({
        conta: owner.chave, ativo: asset.chave, sourceRef: `${hash}:${order}`, data, tipo,
        quantidade, precoUnitario, valor, taxas: null, moeda: "BRL",
      });
    } catch {
      return invalidRow(linha);
    }
  }
  for (const { title, count, first, last, products } of warnings.values()) {
    const period = first === last ? `em ${formatDate(first)}` : `de ${formatDate(first)} a ${formatDate(last)}`;
    result.avisos.push(`${title}: ${skipped(count)}, ${period}. Produtos: ${[...products].join(", ")}.`);
  }
  if (updates) result.avisos.push(`"Atualização": ${skipped(updates)}, porque repete a quantidade que você já tinha.`);
  return result;
}

type Register = (owner: ImportedAccount, asset: ImportedAsset) => void;

function invalidRow(line: string, sheet?: string) {
  const where = sheet ? `planilha "${label(sheet, "desconhecida")}", ` : "";
  return emptyResult(`O extrato tem um dado em formato inesperado (${where}linha ${line}). Nada foi importado.`);
}

function positions(sheets: Sheet[], data: string, result: ConnectorResult, register: Register) {
  const positions = new Map<string, ImportedPosition>();
  const prices = new Map<string, ImportedPrice>();
  for (const sheet of sheets) {
    const title = `Planilha "${label(sheet.nome, "desconhecida")}"`;
    const treasury = has(sheet, bondColumns);
    const fields = sheet.colunas.filter((column) => common.includes(column) || column.startsWith("Código"));
    const rows = sheet.linhas.filter(({ celulas: c }) => {
      if (fields.length && !fields.some((field) => c[field])) return false;
      const first = Object.values(c).find(Boolean);
      return first && normalize(first) !== "TOTAL";
    });
    if (!treasury && !has(sheet, stockColumns)) {
      result.avisos.push(`${title}: ${skipped(rows.length)}.`);
      continue;
    }
    let missing = 0;
    for (const { linha, celulas: c } of rows) {
      try {
        const owner = account(c["Instituição"]!, treasury);
        if (!c.Produto) {
          missing++;
          continue;
        }
        const asset = treasury ? bond(c.Produto!, c) : stock(c.Produto!, c["Código de Negociação"]!.toUpperCase(), sheet.nome, c);
        const units = decimal(c.Quantidade!, true);
        const value = decimal(treasury ? c["Valor Atualizado"]! : c["Preço de Fechamento"]!);
        if (!owner || !asset || units === null) {
          missing++;
          continue;
        }
        register(owner, asset);
        const ativo = asset.chave;
        const conta = owner.chave;
        const key = JSON.stringify([conta, ativo]);
        const previous = positions.get(key);
        const quantidade = previous ? checkedDecimal(dec(previous.quantidade!).plus(units), true) : units;
        let saldoInformado = treasury ? value : null;
        if (previous && treasury) {
          saldoInformado = previous.saldoInformado !== null && value !== null
            ? checkedDecimal(dec(previous.saldoInformado).plus(value)) : null;
        }
        positions.set(key, { conta, ativo, data, quantidade, saldoInformado });
        if (!treasury && value !== null) prices.set(ativo, { ativo, data, valor: value, fonte: "b3", moeda: "BRL" });
      } catch {
        return invalidRow(linha, sheet.nome);
      }
    }
    if (missing) result.avisos.push(`${title}: ${skipped(missing)}, sem instituição, código ou quantidade reconhecida.`);
  }
  result.lote.posicoes = [...positions.values()];
  result.lote.precos = [...prices.values()];
  return result;
}

export function readStatement(sheets: Sheet[], today: IsoDate, positionDate?: IsoDate): ConnectorResult {
  const result = emptyResult();
  result.resultado = "sucesso";
  const accounts = new Map<string, ImportedAccount>();
  const assets = new Map<string, ImportedAsset>();
  const register: Register = (owner, asset) => {
    accounts.set(owner.chave, owner);
    const previous = assets.get(asset.chave);
    if (!previous || previous.classe === "outros") assets.set(asset.chave, asset);
  };

  let parsed: ConnectorResult;
  const isPosition = sheets.some((sheet) => has(sheet, stockColumns) || has(sheet, bondColumns));
  if (isPosition) {
    if (!positionDate) return emptyResult("Informe a data da posição, a mesma escolhida no site da B3.");
    if (positionDate > today) return emptyResult("A data da posição não pode ser futura.");
    parsed = positions(sheets, positionDate, result, register);
  } else if (sheets.length === 1 && has(sheets[0]!, movementColumns)) {
    parsed = movements(sheets[0]!, result, register);
  } else {
    return emptyResult("Este arquivo não é um extrato de Movimentação nem de Posição da B3.");
  }
  if (parsed.resultado === "erro") return parsed;
  result.lote.contas = [...accounts.values()];
  result.lote.ativos = [...assets.values()];
  for (const asset of result.lote.ativos) {
    if (asset.classe === "outros") {
      const hint = isPosition ? "" : " Importe uma Posição em que o papel apareça.";
      result.avisos.push(`Classe não identificada: ${asset.ticker}.${hint}`);
    }
  }
  return result;
}
