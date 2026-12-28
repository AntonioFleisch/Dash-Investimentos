import { parseIntoClientConfig, Pool } from "@neondatabase/serverless";
import { attachDatabasePool } from "@vercel/functions";
import { drizzle } from "drizzle-orm/neon-serverless";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export function createDb(databaseUrl: string): Db {
  const isPostgres = databaseUrl.startsWith("postgres://") || databaseUrl.startsWith("postgresql://");
  if (!isPostgres || !URL.canParse(databaseUrl)) {
    throw new Error("DATABASE_URL inválida");
  }
  try {
    parseIntoClientConfig(databaseUrl);
  } catch {
    // O erro do driver pode conter a URL inteira, inclusive a senha.
    throw new Error("DATABASE_URL inválida");
  }
  // Node 22 fornece o WebSocket usado nas transações interativas.
  const pool = new Pool({ connectionString: databaseUrl, idleTimeoutMillis: 5000 });
  attachDatabasePool(pool);
  pool.on("error", () => {
    console.error("Erro em conexão ociosa do banco.");
  });
  return drizzle({ client: pool, schema });
}
