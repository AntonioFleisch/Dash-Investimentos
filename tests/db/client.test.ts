import { afterEach, expect, it, vi } from "vitest";
import { attachDatabasePool } from "@vercel/functions";
import type { Pool } from "@neondatabase/serverless";
import { createDb, type Db } from "@/lib/db/create";
import { getDb } from "@/lib/db/client";

vi.mock("@vercel/functions", () => ({ attachDatabasePool: vi.fn() }));

it("registra o pool do cliente na Vercel uma única vez", async () => {
  vi.mocked(attachDatabasePool).mockClear();
  const db = createDb("postgresql://localhost/test") as Db & { $client: Pool };
  expect(attachDatabasePool).toHaveBeenCalledExactlyOnceWith(db.$client);
  await db.$client.end();
});

afterEach(() => vi.unstubAllEnvs());

it("lê a URL sob demanda e reutiliza o cliente sem abrir uma conexão", () => {
  vi.stubEnv("DATABASE_URL", undefined);
  expect(getDb).toThrow("DATABASE_URL não configurada");
  vi.stubEnv("DATABASE_URL", "postgresql://localhost/test");
  const db = getDb();
  expect(getDb()).toBe(db);
  expect(db.transaction).toBeTypeOf("function");
});

it("trata erros do pool sem registrar detalhes da conexão", async () => {
  const db = createDb("postgresql://localhost/test") as Db & { $client: Pool };
  const pool = db.$client;
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    expect(pool.listenerCount("error")).toBeGreaterThan(0);
    pool.emit("error", new Error("Falha em postgresql://localhost/test"));
    expect(log.mock.calls).toEqual([["Erro em conexão ociosa do banco."]]);
  } finally {
    log.mockRestore();
    await pool.end();
  }
});

const fakeUrl = "postgresql://user:senhaFicticia@localhost/test";

it.each([
  ["aspas", `'${fakeUrl}'`],
  ["comando psql", `psql '${fakeUrl}'`],
  ["cerquilha na senha", fakeUrl.replace("senhaFicticia", "senha#Ficticia")],
  ["barra invertida na senha", fakeUrl.replace("senhaFicticia", "senha\\Ficticia")],
  ["quebra de linha no host e espaço final", fakeUrl.replace("localhost", "local\nhost") + " "],
  ["protocolo HTTPS", fakeUrl.replace("postgresql://", "https://")],
  ["texto vazio", ""],
])("recusa URL inválida sem expor a conexão no erro (%s)", (_, url) => {
  try {
    createDb(url);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    expect(error.message).toBe("DATABASE_URL inválida");
    expect(error).not.toHaveProperty("cause");
    expect(Reflect.ownKeys(error).sort()).toEqual(["message", "stack"]);
    expect(error.stack).not.toMatch(/postgres(ql)?:\/\/|https:\/\/|senha#?Ficticia/);
    return;
  }
  expect.fail("A URL deveria ter sido recusada");
});
