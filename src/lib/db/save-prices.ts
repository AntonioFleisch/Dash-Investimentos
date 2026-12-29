import "server-only";
import { sql } from "drizzle-orm";
import type { Db } from "./create";
import { prices, type NewPrice } from "./schema";

const batchSize = 500;

/** A lista não pode repetir a combinação de ativo, data e fonte. */
export async function savePrices(db: Db, rows: NewPrice[]): Promise<void> {
  for (let start = 0; start < rows.length; start += batchSize) {
    await db.insert(prices).values(rows.slice(start, start + batchSize)).onConflictDoUpdate({
      target: [prices.assetId, prices.data, prices.fonte],
      set: {
        valor: sql`excluded.valor`,
        moeda: sql`excluded.moeda`,
        taxaCompra: sql`excluded.taxa_compra`,
        taxaVenda: sql`excluded.taxa_venda`,
      },
    });
  }
}
