import "server-only";
import { z } from "zod";
import { addMonths } from "@/lib/domain/dates";
import { dec } from "@/lib/domain/decimal";
import type { CdiRate } from "@/lib/domain/rdb-history";
import type { IsoDate } from "@/lib/domain/types";

const url = "https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados";
const isoDate = z.iso.date();
const series = z.array(z.object({
  data: z.string().regex(/^\d{2}\/\d{2}\/\d{4}$/)
    .transform((date) => date.split("/").reverse().join("-")).pipe(isoDate),
  valor: z.string().regex(/^\d+(\.\d+)?$/).pipe(z.string().refine((value) => dec(value).lt("1"))),
})).refine((rows) => rows.every((row, i) => i === 0 || rows[i - 1]!.data < row.data));

function formatDate(date: IsoDate) {
  return date.split("-").reverse().join("/");
}

export async function readCdi(desde: IsoDate, ate: IsoDate): Promise<CdiRate[]> {
  if (!isoDate.safeParse(desde).success || !isoDate.safeParse(ate).success ||
      ate < desde || ate > addMonths(desde, 120)) {
    throw new Error("Período inválido para a consulta do CDI.");
  }

  try {
    const query = `formato=json&dataInicial=${formatDate(desde)}&dataFinal=${formatDate(ate)}`;
    const response = await fetch(`${url}?${query}`, {
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error();
    const rows = series.parse(await response.json());
    return rows.map(({ data, valor }) => ({ data, taxa: valor }));
  } catch {
    throw new Error("Não foi possível ler o CDI do Banco Central.");
  }
}
