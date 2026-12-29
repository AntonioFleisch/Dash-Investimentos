import "server-only";
import { dec } from "@/lib/domain/decimal";
import type { DecimalString, IsoDate } from "@/lib/domain/types";

export interface TreasuryPrice {
  chave: string;
  data: IsoDate;
  valor: DecimalString;
  taxaCompra: DecimalString | null;
  taxaVenda: DecimalString;
}

const url = "https://www.tesourotransparente.gov.br/ckan/dataset/df56aa42-484a-4a59-8184-7676580c81e3/resource/796d2059-14e9-44e3-80c9-2d9e30b405c1/download/precotaxatesourodireto.csv";
const header = "Tipo Titulo;Data Vencimento;Data Base;Taxa Compra Manha;Taxa Venda Manha;PU Compra Manha;PU Venda Manha;PU Base Manha";
const ratePattern = /^-?\d{1,6},\d{2}$/;
const invalid = "Formato inesperado no arquivo do Tesouro.";

export function treasuryKey(nome: string, vencimento: IsoDate): string {
  const normalized = nome.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .trim().replace(/\s+/g, " ").replace(/ \d{4}$/, "");
  return normalized + "|" + vencimento;
}

function parseDate(text: string): IsoDate {
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(text)) throw new Error(invalid);
  const iso = text.split("/").reverse().join("-");
  if (new Date(iso).toISOString().slice(0, 10) !== iso) throw new Error(invalid);
  return iso;
}

export async function readTreasuryPrices(
  chaves: ReadonlySet<string>, desde: IsoDate,
): Promise<{ precos: TreasuryPrice[]; completo: boolean }> {
  const download = new AbortController();
  const signal = AbortSignal.any([download.signal, AbortSignal.timeout(40_000)]);
  const response = await fetch(url, { cache: "no-store", signal });
  if (!response.ok || !response.body) throw new Error(invalid);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const precos: TreasuryPrice[] = [];
  const seen = new Set<string>();
  let first = true;
  let previous: IsoDate | undefined;

  function consume(line: string): boolean {
    if (first) {
      if (line !== header) throw new Error(invalid);
      first = false;
      return true;
    }
    const fields = line.split(";");
    const [name, maturity, date, buyRate, sellRate, buyPrice, , price] = fields;
    if (fields.length !== 8 || !name?.trim() || !maturity || !date || !price ||
        !buyRate || !ratePattern.test(buyRate) || !sellRate || !ratePattern.test(sellRate) ||
        !/^\d{1,18},\d{2}$/.test(price)) throw new Error(invalid);
    const data = parseDate(date);
    const due = parseDate(maturity);
    if (previous && data > previous) throw new Error(invalid);
    if (data !== previous) seen.clear();
    previous = data;
    if (data < desde) return false;
    const chave = treasuryKey(name, due);
    const valor = price.replace(",", ".");
    if (chaves.has(chave) && dec(valor).gt("0")) {
      if (seen.has(chave)) throw new Error(invalid);
      seen.add(chave);
      precos.push({
        chave, data, valor,
        taxaCompra: buyRate === "0,00" && buyPrice === "0,00" ? null : buyRate.replace(",", "."),
        taxaVenda: sellRate.replace(",", "."),
      });
    }
    return true;
  }

  try {
    let pending = "";
    while (true) {
      const { value, done } = await reader.read();
      const lines = (pending + decoder.decode(value, { stream: !done })).split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (!consume(line)) return { precos, completo: true };
      }
      if (done) {
        if (pending) consume(pending);
        if (!previous) throw new Error(invalid);
        return { precos, completo: true };
      }
    }
  } catch (error) {
    if (precos.length && (signal.aborted || (error instanceof Error && error.name === "TimeoutError"))) {
      return { precos, completo: false };
    }
    throw error;
  } finally {
    // O Next pode clonar o fluxo. Cancelar só o leitor aguardaria a outra cópia.
    download.abort();
    void reader.cancel().catch(() => {});
  }
}
