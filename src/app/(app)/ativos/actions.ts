"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runOperation, type ActionResult } from "@/lib/action-result";
import { requireSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { setAssetDisregarded } from "@/lib/db/disregard-asset";
import { getSelectedPortfolio } from "@/lib/portfolio-selection";

const notFound = { ok: false, mensagem: "Ativo não encontrado." };

export async function setDisregarded(assetId: string, disregarded: boolean): Promise<ActionResult> {
  await requireSession();
  const portfolio = await getSelectedPortfolio();
  if (portfolio === "demo") return { ok: false, mensagem: "Disponível na carteira pessoal." };
  if (!z.uuid().safeParse(assetId).success || !z.boolean().safeParse(disregarded).success) return notFound;

  const result = await runOperation(() => setAssetDisregarded(getDb(), portfolio, assetId, disregarded));
  if (!result.ok) return result;
  if (!result.valor) return notFound;

  revalidatePath("/", "layout");
  return { ok: true, mensagem: disregarded ? "Posição desconsiderada." : "Posição de volta ao patrimônio." };
}
