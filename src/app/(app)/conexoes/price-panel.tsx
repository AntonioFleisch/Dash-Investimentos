import "server-only";
import { getDb } from "@/lib/db/client";
import { listPriceSources } from "@/lib/db/price-queries";
import { formatDate } from "@/lib/domain/format";
import type { PortfolioId } from "@/lib/domain/types";
import { PriceForm } from "./price-form";

const sources = [
  { id: "brapi", name: "brapi", description: "Ações, FIIs, ETFs e BDRs, com atraso de pelo menos 15 minutos" },
  { id: "tesouro", name: "Tesouro Transparente (dados abertos, ODbL)", description: "Tesouro Direto, preço da manhã" },
];

export async function PricePanel({ portfolio }: { portfolio: PortfolioId }) {
  const summaries = await listPriceSources(getDb(), portfolio);
  return (
    <section className="panel grid gap-5 md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2>Preços de mercado</h2>
          {!process.env.BRAPI_TOKEN?.trim() && <span className="warning">Falta a chave da brapi</span>}
        </div>
        <p>Os preços só mudam quando você atualiza. Cada ação, FII, ETF ou BDR usa uma das 1.000 consultas mensais do plano gratuito da brapi.</p>
        <p>Tesouro Direto: preencha o vencimento na aplicação e a quantidade nas compras. Cripto ainda não tem fonte.</p>
        <PriceForm key={portfolio} disabled={portfolio === "demo"} />
      </div>
      <dl className="grid content-center gap-4 border-t pt-4 text-sm md:border-t-0 md:border-l md:pt-0 md:pl-5">
        {sources.map(({ id, name, description }) => {
          const summary = summaries.find((item) => item.fonte === id);
          return (
            <div key={id}>
              <dt className="font-medium">{name}</dt>
              <dd className="text-muted-foreground">{description}</dd>
              <dd className="mt-1">{summary
                ? `Último preço em ${formatDate(summary.ultima)} · ${summary.ativos} ${summary.ativos === 1 ? "ativo" : "ativos"}`
                : "Nenhum preço ainda"}</dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}
