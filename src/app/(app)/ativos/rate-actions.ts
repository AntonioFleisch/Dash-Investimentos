"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runOperation, type ActionResult } from "@/lib/action-result";
import { requireSession } from "@/lib/auth/session";
import { parseDecimalInput } from "@/lib/connectors/manual-schemas";
import { getDb } from "@/lib/db/client";
import { setPurchaseRate } from "@/lib/db/purchase-rate";
import { dec } from "@/lib/domain/decimal";
import { getSelectedPortfolio } from "@/lib/portfolio-selection";

const missing = { ok: false, mensagem: "Compra não encontrada." };
const invalid = { ok: false, mensagem: "Informe a taxa em % ao ano, como 7,12." };

export async function savePurchaseRate(transactionId: string, rate: string): Promise<ActionResult> {
  await requireSession();
  return save(transactionId, rate);
}

// FormData mantém os dados digitados fora do log de argumentos do Next em desenvolvimento.
export async function savePurchaseRateForm(form: FormData): Promise<ActionResult> {
  await requireSession();
  if (!(form instanceof FormData)) return missing;
  return save(form.get("transactionId"), form.get("rate"));
}

async function save(transactionId: unknown, rate: unknown): Promise<ActionResult> {
  const portfolio = await getSelectedPortfolio();
  if (portfolio === "demo") return { ok: false, mensagem: "Disponível na carteira pessoal." };
  const id = z.uuid().safeParse(transactionId);
  if (!id.success) return missing;
  const input = z.string().trim().safeParse(rate);
  if (!input.success) return invalid;

  let value = null;
  if (input.data) {
    try {
      value = parseDecimalInput(input.data);
    } catch {
      return invalid;
    }
    if (/[.,]\d{7,}$/.test(input.data) || dec(value).abs().gt("50")) return invalid;
  }

  const result = await runOperation(() => setPurchaseRate(getDb(), portfolio, id.data, value));
  if (!result.ok) return result;
  if (!result.valor) return missing;
  revalidatePath("/", "layout");
  return { ok: true, mensagem: value === null ? "Taxa removida." : "Taxa salva." };
}
