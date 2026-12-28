import "server-only";
import { z } from "zod";
import { todayInSaoPaulo } from "@/lib/domain/dates";
import { dec } from "@/lib/domain/decimal";
import type { PriceQuote } from "./types";

export type QuoteResult =
  | { ok: true; quote: PriceQuote }
  | { ok: false; motivo: "nao_encontrado" | "chave_recusada" | "limite" | "indisponivel" }
  | { ok: false; motivo: "ticker_trocado"; atual: string };

const item = z.object({
  requestedSymbol: z.string(),
  symbol: z.string().regex(/^[A-Z0-9]{5,7}$/),
  changed: z.boolean(),
  data: z.unknown(),
});
const responseSchema = z.object({ results: z.tuple([item]) });
const quoteSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  regularMarketPrice: z.string().refine((s) => dec(s).gt("0") && dec(s).lt("1e18")),
  regularMarketTime: z.iso.datetime({ offset: true }),
});

// O terceiro parâmetro do reviver no Node 22 preserva os dígitos originais.
function revive(key: string, value: unknown, context: { source?: string }) {
  if (key !== "regularMarketPrice") return value;
  return typeof value === "number" ? context.source : undefined;
}

export async function fetchQuote(ticker: string, token: string, timeout = 10_000): Promise<QuoteResult> {
  const unavailable = { ok: false, motivo: "indisponivel" } as const;
  try {
    const response = await fetch(`https://brapi.dev/api/v2/stocks/quote?symbols=${encodeURIComponent(ticker)}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(timeout),
    });
    if (response.status === 401 || response.status === 403) return { ok: false, motivo: "chave_recusada" };
    if (response.status === 404) return { ok: false, motivo: "nao_encontrado" };
    if (response.status === 429) return { ok: false, motivo: "limite" };
    if (!response.ok) return unavailable;

    const body = JSON.parse(await response.text(), revive as (key: string, value: unknown) => unknown);
    const { results: [result] } = responseSchema.parse(body);
    if (result.requestedSymbol !== ticker) return unavailable;
    if (result.changed) return { ok: false, motivo: "ticker_trocado", atual: result.symbol };
    if (result.symbol !== ticker) return unavailable;
    const data = quoteSchema.parse(result.data);
    return { ok: true, quote: {
      valor: data.regularMarketPrice, moeda: data.currency,
      data: todayInSaoPaulo(new Date(data.regularMarketTime)),
    } };
  } catch {
    return unavailable;
  }
}
