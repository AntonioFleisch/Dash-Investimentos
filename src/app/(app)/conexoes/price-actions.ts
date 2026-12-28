"use server";

import { revalidatePath } from "next/cache";
import { runOperation, type ActionResult } from "@/lib/action-result";
import { requireSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { updateMarketPrices } from "@/lib/market/update-prices";
import { getSelectedPortfolio } from "@/lib/portfolio-selection";

export async function updatePrices(): Promise<ActionResult & { avisos?: string[] }> {
  await requireSession();
  if (await getSelectedPortfolio() === "demo") return { ok: false, mensagem: "Disponível na carteira pessoal." };

  const operation = await runOperation(() => updateMarketPrices(getDb(), new Date()));
  if (!operation.ok) return operation;

  revalidatePath("/", "layout");
  const { gravados, avisos } = operation.valor;
  const mensagem = gravados === 0 ? "Nenhum preço novo."
    : gravados === 1 ? "1 preço gravado." : `${gravados} preços gravados.`;
  return { ok: gravados > 0 || !avisos.length, mensagem, avisos };
}
