import "server-only";
import { z } from "zod";
import { dec } from "@/lib/domain/decimal";

export interface PluggyConfig { clientId: string; clientSecret: string; itemId: string }
export type PluggyReading = { ok: true; investments: PluggyInvestment[] } | { ok: false; erro: string };

const failure = "Não foi possível ler o Nubank na Pluggy. Tente de novo mais tarde.";
const refused = "A Pluggy recusou as chaves do app. Confira PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET.";
const expired = "O segredo da Pluggy venceu. Gere outro no Pluggy Passport e troque PLUGGY_CLIENT_SECRET.";
const missing = "A Pluggy não encontrou a conexão do Nubank. Confira PLUGGY_ITEM_ID.";
const limited = "A Pluggy pediu para esperar. Tente de novo em alguns minutos.";

const amount = z.string().refine((s) => {
  const value = dec(s);
  return value.gte("0") && value.lt("1e18") && value.decimalPlaces() <= 10;
});
const rate = z.string().refine((s) => dec(s).abs().lt("1e6") && dec(s).decimalPlaces() <= 6);
const timestamp = z.iso.datetime({ offset: true });
const investment = z.object({
  id: z.uuid(), type: z.string().min(1), subtype: z.string().nullish(),
  balance: amount, currencyCode: z.string().min(1), date: timestamp,
  issuer: z.string().nullish(), issuerCNPJ: z.string().nullish(),
  rateType: z.string().regex(/^[^|]+$/).nullish(), rate: rate.nullish(), fixedAnnualRate: rate.nullish(),
  issueDate: timestamp.nullish(), gracePeriodDate: timestamp.nullish(), dueDate: timestamp.nullish(),
});
const movement = z.object({
  type: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/), date: timestamp, amount: amount.nullish(),
  expenses: z.object({ incomeTax: amount.nullish(), iof: amount.nullish() }).nullish(),
});
export type PluggyInvestment = z.infer<typeof investment> & { movements: z.infer<typeof movement>[] };

const numericFields = new Set(["amount", "balance", "rate", "fixedAnnualRate", "incomeTax", "iof"]);

// O reviver do Node 22 fornece o texto original, mesmo para números com mais de 15 dígitos.
function revive(key: string, value: unknown, context: { source?: string }) {
  if (!numericFields.has(key) || value === null) return value;
  if (typeof value !== "number" || !context.source) throw new Error(failure);
  return context.source;
}

class PluggyError extends Error {}

export async function readPluggy(config: PluggyConfig): Promise<PluggyReading> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);
  const { clientId, clientSecret, itemId } = config;

  async function request(path: string, apiKey?: string): Promise<unknown> {
    controller.signal.throwIfAborted();
    const response = await fetch("https://api.pluggy.ai" + path, {
      cache: "no-store", redirect: "error", signal: controller.signal,
      ...(apiKey ? { method: "GET", headers: { "X-API-KEY": apiKey } } : {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, clientSecret }),
      }),
    });
    if (response.status === 401 || response.status === 403) {
      const body = await response.text().then((text) => JSON.parse(text)).catch(() => null);
      throw new PluggyError(body?.codeDescription === "CLIENT_SECRET_EXPIRED" ? expired : refused);
    }
    if ((response.status === 400 || response.status === 404) && path.startsWith("/items/")) {
      throw new PluggyError(missing);
    }
    if (response.status === 429) throw new PluggyError(limited);
    if (!response.ok) throw new PluggyError(failure);
    return JSON.parse(await response.text(), revive as (key: string, value: unknown) => unknown);
  }

  async function pages<T>(path: string, query: string, schema: z.ZodType<T>, apiKey: string) {
    const page = z.object({ results: z.array(schema), next: z.string().startsWith("?").nullable() });
    const rows: T[] = [];
    const seen = new Set<string>();
    while (true) {
      if (seen.has(query)) throw new PluggyError(failure);
      seen.add(query);
      const { results, next } = page.parse(await request(path + query, apiKey));
      rows.push(...results);
      if (next === null) return rows;
      query = next;
    }
  }

  try {
    const { apiKey } = z.object({ apiKey: z.string().min(1) }).parse(await request("/auth"));
    const id = encodeURIComponent(itemId);
    if (id === "." || id === "..") throw new PluggyError(failure);
    const { status } = z.object({ status: z.string().min(1) }).parse(await request("/items/" + id, apiKey));
    if (status === "UPDATING") {
      throw new PluggyError("A Pluggy está atualizando o Nubank agora. Tente de novo em alguns minutos.");
    }
    if (status === "OUTDATED") {
      throw new PluggyError("A última atualização do Nubank na Pluggy falhou. Ela tenta de novo todos os dias.");
    }
    if (status !== "UPDATED") {
      throw new PluggyError("A autorização do Nubank não está ativa. Renove no Pluggy Passport.");
    }

    const rows = await pages("/v2/investments", "?itemId=" + id, investment, apiKey);
    if (!rows.length) throw new PluggyError("A Pluggy não trouxe nenhuma aplicação do Nubank. Nada foi gravado.");
    const investments: PluggyInvestment[] = rows.map((row) => ({ ...row, movements: [] }));
    const queue = investments.values();
    async function worker() {
      for (const row of queue) {
        row.movements = await pages(`/v2/investments/${row.id}/transactions`, "", movement, apiKey);
      }
    }
    await Promise.all(Array.from({ length: Math.min(6, rows.length) }, worker));
    controller.signal.throwIfAborted();
    return { ok: true, investments };
  } catch (error) {
    controller.abort();
    return { ok: false, erro: error instanceof PluggyError ? error.message : failure };
  } finally {
    clearTimeout(timer);
  }
}
