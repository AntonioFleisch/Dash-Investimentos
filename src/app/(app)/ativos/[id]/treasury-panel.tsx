import Link from "next/link";
import type { ReactNode } from "react";
import { formatBRL, formatDate, formatPercent, formatPlainDecimal } from "@/lib/domain/format";
import { formatTreasuryRate, treasuryYield } from "@/lib/domain/treasury";
import type { Asset, PortfolioDataset } from "@/lib/domain/types";
import type { PositionValuation } from "@/lib/domain/valuation";
import { RateForm } from "./rate-form";

const incomplete = "As compras registradas não batem com a quantidade atual.";
const origins = {
  informada: "Informada por você",
  aplicacao: "Cadastrada na aplicação",
  aproximada: "Aproximada: taxa da manhã na tabela do Tesouro. A exata está no comprovante da compra.",
};

function signed(formatted: string) {
  return formatted.startsWith("-") ? formatted : "+" + formatted;
}

function Metric({ label, value, hint }: { label: string; value: string | null; hint: ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold">{value ?? "Indisponível"}</dd>
      {hint && <dd className="text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}

export function TreasuryPanel({ asset, ds, positions, date }: {
  asset: Pick<Asset, "nome" | "indexador">; ds: PortfolioDataset; positions: PositionValuation[]; date: string;
}) {
  const demo = ds.portfolioId === "demo";
  return (
    <section className="panel divide-y wrap-anywhere">
      <h2 className="pb-3">Rentabilidade</h2>
      {positions.map((position) => {
        const { compras, taxaMedia, aproximada, taxaAtual, ganho, motivo, temProventos } = treasuryYield(ds, position, date);
        const rate = (value: string) => formatTreasuryRate(value, asset);
        return (
          <div key={position.accountId} className="space-y-4 py-4 last:pb-0">
            {positions.length > 1 && (
              <h3 className="font-semibold">{ds.accounts.find((a) => a.id === position.accountId)?.descricao}</h3>
            )}
            <dl className="grid gap-4 md:grid-cols-3">
              <Metric label="Taxa contratada"
                value={taxaMedia === null ? null : (aproximada ? "cerca de " : "") + rate(taxaMedia)}
                hint={taxaMedia === null
                  ? motivo === "historico_incompleto" ? incomplete : "Falta a taxa de alguma compra."
                  : compras.length > 1 ? `Média de ${compras.length} compras` : null} />
              <Metric label="Taxa de hoje"
                value={taxaAtual && rate(taxaAtual.valor)}
                hint={taxaAtual ? formatDate(taxaAtual.data) : demo ? "A carteira demo não tem taxa do dia." : (
                  <>Atualize os preços em <Link href="/conexoes" className="text-primary underline">Conexões</Link>.</>
                )} />
              <Metric label="Ganho até agora"
                value={ganho && `${signed(formatBRL(ganho.valor))} (${signed(formatPercent(ganho.percentual))})`}
                hint={ganho ? "Desde a compra, antes do imposto"
                  : motivo === "historico_incompleto" ? incomplete : "Falta um valor atual da posição."} />
            </dl>
            <p className="rounded-lg bg-muted p-3 text-sm">
              O preço do título sobe e desce com a taxa de hoje, e o ganho pode ficar negativo no caminho. A taxa contratada vale para quem leva o título até o vencimento.
              {temProventos && " O ganho não inclui os juros já recebidos."}
            </p>
            {compras.length > 0 && (
              <ul aria-label="Compras" className="divide-y">
                {compras.map(({ transactionId, data, valor, taxa, origem }) => (
                  <li key={transactionId} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1 basis-56 space-y-1">
                      <p>{formatDate(data)} · {valor === null ? "Indisponível" : formatBRL(valor)}</p>
                      <p className="font-semibold">{taxa === null ? "Indisponível" : rate(taxa)}</p>
                      <p className="text-xs text-muted-foreground">{origem ? origins[origem] : "Sem taxa para esse dia"}</p>
                    </div>
                    {!demo && <RateForm transactionId={transactionId} date={formatDate(data)}
                      rate={origem === "informada" && taxa !== null ? formatPlainDecimal(taxa) : null} />}
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </section>
  );
}
