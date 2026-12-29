import { addDays } from "./dates";
import { dec, toDecimalString, type Decimal } from "./decimal";
import { formatPercent } from "./format";
import { affectsHolding } from "./positions";
import type { Asset, DecimalString, IsoDate, PortfolioDataset, Price, Transaction } from "./types";
import type { PositionValuation } from "./valuation";

export interface TreasuryPurchase {
  transactionId: string;
  data: IsoDate;
  valor: DecimalString | null;
  taxa: DecimalString | null;
  origem: "informada" | "aplicacao" | "aproximada" | null;
}

export interface TreasuryYield {
  compras: TreasuryPurchase[];
  taxaMedia: DecimalString | null;
  aproximada: boolean;
  taxaAtual: { valor: DecimalString; data: IsoDate } | null;
  custo: DecimalString | null;
  ganho: { valor: DecimalString; percentual: DecimalString } | null;
  motivo: "historico_incompleto" | "sem_valor_atual" | null;
  temProventos: boolean;
}

function treasuryRates(prices: Price[], assetId: string | null, refDate: IsoDate) {
  const purchaseRates = new Map<IsoDate, DecimalString>();
  let current: TreasuryYield["taxaAtual"] = null;
  for (const p of prices) {
    if (p.assetId !== assetId || p.fonte !== "tesouro" || p.data > refDate) continue;
    if (p.taxaCompra != null) purchaseRates.set(p.data, p.taxaCompra);
    if (p.taxaVenda != null && (!current || p.data > current.data)) {
      current = { valor: p.taxaVenda, data: p.data };
    }
  }
  return { purchaseRates, current };
}

function purchase(
  t: Transaction, assetRate: DecimalString | null, rates: Map<IsoDate, DecimalString>,
): TreasuryPurchase {
  const base = { transactionId: t.id, data: t.data, valor: t.valor };
  if (t.taxaContratada != null) return { ...base, taxa: t.taxaContratada, origem: "informada" };
  if (assetRate !== null) return { ...base, taxa: assetRate, origem: "aplicacao" };
  for (let days = 0; days <= 5; days++) {
    const rate = rates.get(addDays(t.data, -days));
    if (rate != null) return { ...base, taxa: rate, origem: "aproximada" };
  }
  return { ...base, taxa: null, origem: null };
}

function gain(position: PositionValuation, cost: Decimal | null): Pick<TreasuryYield, "ganho" | "motivo"> {
  if (cost === null) return { ganho: null, motivo: "historico_incompleto" };
  if (position.valor === null || position.alertas.some((a) => a.tipo === "movimentacao_apos_saldo")) {
    return { ganho: null, motivo: "sem_valor_atual" };
  }
  const value = dec(position.valor).minus(cost);
  return {
    ganho: { valor: toDecimalString(value), percentual: toDecimalString(value.div(cost).times("100")) },
    motivo: null,
  };
}

export function treasuryYield(
  ds: PortfolioDataset, position: PositionValuation, refDate: IsoDate,
): TreasuryYield {
  const { accountId, assetId } = position;
  const asset = ds.assets.find((a) => a.id === assetId);
  const assetRate = (asset?.indexador === "prefixado" ? asset.taxaContratada : asset?.spread) ?? null;
  const { purchaseRates, current } = treasuryRates(ds.prices, assetId, refDate);
  const history = ds.transactions.filter((t) =>
    t.accountId === accountId && t.assetId === assetId && t.data <= refDate,
  );
  const trades = history.filter(affectsHolding).sort((a, b) =>
    a.data.localeCompare(b.data) || a.tipo.localeCompare(b.tipo) || a.id.localeCompare(b.id),
  );

  const purchases: TreasuryPurchase[] = [];
  let start = 0;
  let complete = true;
  let quantity = dec("0");
  let cost = dec("0");
  let weighted = dec("0");
  for (const t of trades) {
    const item = t.tipo === "compra" ? purchase(t, assetRate, purchaseRates) : null;
    if (item) purchases.push(item);
    if (!complete) continue;
    if (t.quantidade === null || t.valor === null) {
      complete = false;
      continue;
    }
    const delta = dec(t.quantidade);
    if (item && delta.gt("0")) {
      const amount = dec(t.valor).plus(t.taxas ?? "0");
      cost = cost.plus(amount);
      if (item.taxa !== null) weighted = weighted.plus(amount.times(item.taxa));
      quantity = quantity.plus(delta);
    } else if (t.tipo === "venda" && delta.lt("0") && quantity.gte(delta.abs())) {
      const sold = delta.abs();
      if (quantity.eq(sold)) {
        start = purchases.length;
        cost = dec("0");
        weighted = dec("0");
      } else {
        // A venda reduz o custo e a soma ponderada na mesma proporção.
        cost = cost.minus(cost.times(sold).div(quantity));
        weighted = weighted.minus(weighted.times(sold).div(quantity));
      }
      quantity = quantity.minus(sold);
    } else {
      complete = false;
    }
  }

  // Repete a divisão final de averageCost para manter a mesma precisão nas dízimas.
  const remainingCost = complete && position.quantidade !== null && quantity.eq(position.quantidade) &&
    quantity.gt("0") && cost.gt("0") ? cost.div(quantity).times(quantity) : null;
  const compras = purchases.slice(remainingCost === null ? 0 : start).reverse();
  let taxaMedia = null;
  if (remainingCost !== null && compras.every((p) => p.taxa !== null)) {
    taxaMedia = toDecimalString(weighted.div(cost));
  } else if (remainingCost === null && compras.length > 0 && compras.every((p) => p.origem === "aplicacao")) {
    taxaMedia = assetRate;
  }

  return {
    compras, taxaMedia, taxaAtual: current,
    aproximada: taxaMedia !== null && compras.some((p) => p.origem === "aproximada"),
    custo: remainingCost === null ? null : toDecimalString(remainingCost),
    ...gain(position, remainingCost),
    temProventos: history.some((t) => t.tipo === "provento"),
  };
}

export function formatTreasuryRate(
  taxa: DecimalString, asset: Pick<Asset, "nome" | "indexador">,
): string {
  const rate = formatPercent(taxa);
  if (asset.indexador === "prefixado") return `${rate} a.a.`;
  let index: string;
  if (asset.indexador === "ipca") index = "IPCA";
  else if (asset.indexador === "selic") index = "Selic";
  else if (/IGPM/i.test(asset.nome)) index = "IGP-M";
  else return `${rate} a.a. (indexador não informado)`;
  const signed = rate.startsWith("-") ? `- ${rate.slice(1)}` : `+ ${rate}`;
  return `${index} ${signed} a.a.`;
}
