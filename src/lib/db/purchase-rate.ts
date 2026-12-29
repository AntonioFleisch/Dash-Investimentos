import "server-only";
import { and, eq } from "drizzle-orm";
import type { DecimalString, PortfolioId } from "@/lib/domain/types";
import type { Db } from "./create";
import { assets, transactions } from "./schema";

export async function setPurchaseRate(
  db: Db, portfolioId: PortfolioId, transactionId: string, rate: DecimalString | null,
): Promise<boolean> {
  const updated = await db.update(transactions)
    .set({ taxaContratada: rate })
    .from(assets)
    .where(and(
      eq(transactions.portfolioId, portfolioId),
      eq(transactions.id, transactionId),
      eq(transactions.tipo, "compra"),
      eq(transactions.assetId, assets.id),
      eq(assets.portfolioId, portfolioId),
      eq(assets.classe, "tesouro"),
    ))
    .returning({ id: transactions.id });
  return updated.length > 0;
}
