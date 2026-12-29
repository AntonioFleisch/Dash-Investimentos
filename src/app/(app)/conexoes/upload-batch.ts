import { B3_MAX_BYTES } from "@/lib/connectors/limits";
import { addDays, endOfMonth } from "@/lib/domain/dates";
import type { IsoDate } from "@/lib/domain/types";

export interface UploadItem {
  nome: string;
  tamanho: number;
  dataPosicao: string;
}

const months = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

export function positionDateFromName(nome: string, hoje: IsoDate): IsoDate | null {
  const match = /^([a-z]{3})[- _]?(\d{2}|\d{4})(?: \(\d+\))?\.xlsx$/i.exec(nome);
  if (!match) return null;

  const month = months.indexOf(match[1]!.toLowerCase()) + 1;
  if (!month) return null;
  const year = match[2]!.length === 2 ? `20${match[2]}` : match[2];
  const first = `${year}-${String(month).padStart(2, "0")}-01`;
  let date = month === 12 ? `${year}-12-30` : endOfMonth(first);
  while ([0, 6].includes(new Date(date).getUTCDay())) date = addDays(date, -1);
  return date <= hoje ? date : null;
}

export function batchProblem(itens: UploadItem[]): string | null {
  if (itens.length > 36) return "Envie até 36 arquivos por vez.";
  const oversized = itens.find((item) => item.tamanho > B3_MAX_BYTES);
  if (oversized) return `${oversized.nome} excede o limite de 4 MB.`;

  const dates = new Map<string, string>();
  for (const { nome, dataPosicao } of itens) {
    if (!dataPosicao) continue;
    const previous = dates.get(dataPosicao);
    if (previous !== undefined) {
      return `${previous} e ${nome} estão com a mesma data. Corrija uma delas.`;
    }
    dates.set(dataPosicao, nome);
  }
  return null;
}
