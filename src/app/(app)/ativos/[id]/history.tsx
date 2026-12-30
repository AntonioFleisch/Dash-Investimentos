import type { AssetRow } from "@/lib/db/schema";
import { isFixedIncomeClass } from "@/lib/domain/classification";
import { formatDate } from "@/lib/domain/format";
import { latestSnapshot } from "@/lib/domain/positions";
import { pickPrice } from "@/lib/domain/prices";
import type { PortfolioDataset, Snapshot } from "@/lib/domain/types";
import { HistoryChart, type Series } from "./history-chart";

function balances(ds: PortfolioDataset, assetId: string) {
  let lastEstimated: string | undefined;
  // O mesmo saldo pode chegar por mais de um conector na mesma data.
  const accounts = [...ds.accounts].sort((a, b) =>
    a.descricao.localeCompare(b.descricao, "pt-BR") || a.id.localeCompare(b.id));
  const series: Series[] = accounts.flatMap((account) => {
    const days = new Map<string, Snapshot[]>();
    for (const s of ds.snapshots) {
      if (s.assetId !== assetId || s.accountId !== account.id) continue;
      const day = days.get(s.data) ?? [];
      day.push(s);
      days.set(s.data, day);
    }
    const points = [...days].flatMap(([date, snapshots]) => {
      const snapshot = latestSnapshot(snapshots, account.id, assetId, date);
      if (snapshot?.saldoInformado == null) return [];
      if (snapshot.estimado && (!lastEstimated || date > lastEstimated)) lastEstimated = date;
      return [{ date, amount: snapshot.saldoInformado }];
    });
    return points.length ? [{ name: account.descricao, points }] : [];
  });
  return { series, lastEstimated };
}

export function History({ asset, ds }: { asset: AssetRow; ds: PortfolioDataset }) {
  const fixed = isFixedIncomeClass(asset.classe);
  const treasury = asset.classe === "tesouro";
  const days = Map.groupBy(
    ds.prices.filter((p) => p.assetId === asset.id && p.moeda === asset.moeda),
    (p) => p.data,
  );
  const prices = [...days].flatMap(([date, quotes]) => pickPrice(quotes, asset.id, date) ?? []);
  const name = prices.every((p) => p.fonte === "simulado") ? "Preço simulado" : "Preço unitário";
  const points = prices.map((p) => ({ date: p.data, amount: p.valor }));
  const { series, lastEstimated } = fixed ? balances(ds, asset.id) : { series: [] };
  return (
    <>
      {(!fixed || (treasury && points.length > 0)) && (
        <section className="panel space-y-3">
          <h2>Histórico de preços</h2>
          {points.length ? <HistoryChart series={[{ name, points }]} currency={asset.moeda} unit />
            : <p className="text-muted-foreground">Sem histórico de preços.</p>}
        </section>
      )}
      {fixed && (!treasury || !points.length || series.length > 0) && (
        <section className="panel space-y-3">
          <h2>Saldos informados</h2>
          {series.length ? <HistoryChart series={series} currency={asset.moeda} />
            : <p className="text-muted-foreground">Nenhum saldo informado.</p>}
          {lastEstimated && (
            <p className="text-xs text-muted-foreground">
              Os saldos até {formatDate(lastEstimated)} foram calculados pelo CDI, já sem impostos.
            </p>
          )}
        </section>
      )}
    </>
  );
}
