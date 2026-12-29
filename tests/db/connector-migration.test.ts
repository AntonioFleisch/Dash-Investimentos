import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { expect, it } from "vitest";
import { accounts, connectors } from "@/lib/db/schema";

it("preserva a conta da 0002 e inclui o conector da 0003 na mesma base", async () => {
  const folder = await mkdtemp(join(tmpdir(), "drizzle-002g-"));
  const client = new PGlite();
  try {
    const db = drizzle(client);
    await cp("drizzle", folder, { recursive: true });
    const path = join(folder, "meta", "_journal.json");
    const journal = JSON.parse(await readFile(path, "utf8"));
    journal.entries = journal.entries.filter(({ idx }: { idx: number }) => idx <= 2);
    await writeFile(path, JSON.stringify(journal));
    await migrate(db, { migrationsFolder: folder });
    const saved = await db.insert(accounts).values({
      portfolioId: "pessoal", connectorId: "manual", institutionId: "nubank", descricao: "Reserva",
    }).returning();
    const before = await db.select().from(connectors);
    expect(before).toHaveLength(4);

    await migrate(db, { migrationsFolder: "drizzle" });
    expect(await db.select().from(accounts)).toEqual(saved);
    expect(await db.select().from(connectors)).toEqual(
      expect.arrayContaining([...before, { id: "pluggy", tipo: "pluggy" }]),
    );
  } finally {
    await client.close();
    await rm(folder, { recursive: true, force: true });
  }
}, 30000);
