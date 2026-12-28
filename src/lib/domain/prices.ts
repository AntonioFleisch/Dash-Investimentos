import type { IsoDate, Price, PriceSource } from "./types";

export const PRICE_SOURCE_PRIORITY: readonly PriceSource[] = [
  "b3", "brapi", "tesouro", "mercado_bitcoin", "simulado",
];
export const MARKET_STALE_DAYS = 7;
export const FIXED_INCOME_STALE_DAYS = 45;

export function pickPrice(prices: Price[], assetId: string, refDate: IsoDate): Price | null {
  let latest: Price | null = null;
  let priority = PRICE_SOURCE_PRIORITY.length;
  for (const price of prices) {
    if (price.assetId !== assetId || price.data > refDate) continue;
    const rank = PRICE_SOURCE_PRIORITY.indexOf(price.fonte as PriceSource);
    if (rank < 0) continue;
    if (!latest || price.data > latest.data || (price.data === latest.data && rank < priority)) {
      latest = price;
      priority = rank;
    }
  }
  return latest;
}
