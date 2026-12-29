import "server-only";
import { and, eq } from "drizzle-orm";
import type { PortfolioId } from "@/lib/domain/types";
import type { Db } from "./create";
import { assets } from "./schema";

export async function setAssetDisregarded(
  db: Db, portfolioId: PortfolioId, assetId: string, disregarded: boolean,
): Promise<boolean> {
  const updated = await db.update(assets)
    .set({ desconsiderado: disregarded })
    .where(and(eq(assets.portfolioId, portfolioId), eq(assets.id, assetId)))
    .returning({ id: assets.id });
  return updated.length > 0;
}
