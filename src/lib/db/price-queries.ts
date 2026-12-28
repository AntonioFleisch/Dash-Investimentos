import "server-only";
import { countDistinct, eq, max } from "drizzle-orm";
import { requireSession } from "@/lib/auth/session";
import type { IsoDate, PortfolioId } from "@/lib/domain/types";
import type { Db } from "./create";
import { assets, prices } from "./schema";

export async function listPriceSources(
  db: Db, portfolioId: PortfolioId,
): Promise<{ fonte: string; ultima: IsoDate; ativos: number }[]> {
  await requireSession();
  return db.select({
    fonte: prices.fonte, ultima: max(prices.data).mapWith(String), ativos: countDistinct(prices.assetId),
  }).from(prices).innerJoin(assets, eq(assets.id, prices.assetId))
    .where(eq(assets.portfolioId, portfolioId)).groupBy(prices.fonte);
}
