import { daysBetween } from "./dates";
import { dec } from "./decimal";
import type { DecimalString, IsoDate } from "./types";

export interface CdiRate { data: IsoDate; taxa: DecimalString }

export interface RdbDeposit {
  data: IsoDate;
  bruto: DecimalString;
  emissao: IsoDate | null;
  percentualCdi: DecimalString | null;
  aplicacoes: { data: IsoDate; valor: DecimalString }[];
  resgates: { data: IsoDate; valor: DecimalString }[];
}

const iofPercent = [
  "96", "93", "90", "86", "83", "80", "76", "73", "70", "66",
  "63", "60", "56", "53", "50", "46", "43", "40", "36", "33",
  "30", "26", "23", "20", "16", "13", "10", "6", "3",
];

function incomeTaxRate(days: number) {
  if (days <= 180) return "0.225";
  if (days <= 360) return "0.20";
  if (days <= 720) return "0.175";
  return "0.15";
}

export function depositBalance(
  deposito: RdbDeposit, cdi: CdiRate[], data: IsoDate,
): DecimalString | null {
  const { emissao, percentualCdi, aplicacoes, resgates } = deposito;
  if (data > deposito.data) throw new Error("Data posterior ao saldo informado.");
  if (emissao && data < emissao) return "0";
  const gross = dec(deposito.bruto);
  if (gross.isZero() && !resgates.some((r) => r.data > data)) return "0";

  const first = cdi.at(0);
  const last = cdi.at(-1);
  if (!emissao || percentualCdi === null || !first || !last ||
      daysBetween(emissao, first.data) > 5 || daysBetween(last.data, deposito.data) > 5) {
    return null;
  }

  // A taxa diária e a participação no CDI são ambas percentuais.
  const multiplier = dec(percentualCdi).div("10000");
  function factor(start: IsoDate, end: IsoDate) {
    let product = dec("1");
    for (const rate of cdi) {
      if (rate.data >= end) break;
      if (rate.data >= start) product = product.mul(multiplier.mul(rate.taxa).plus("1"));
    }
    return product;
  }

  function grossAt(day: IsoDate, includeSameDay = false) {
    let balance = gross.div(factor(day, deposito.data));
    for (const redemption of resgates) {
      if (redemption.data > day || (includeSameDay && redemption.data === day)) {
        balance = balance.plus(dec(redemption.valor).div(factor(day, redemption.data)));
      }
    }
    return balance;
  }

  if (aplicacoes.length) {
    const invested = aplicacoes.reduce((sum, entry) => sum.plus(entry.valor), dec("0"));
    const difference = grossAt(emissao, true).minus(invested).abs();
    if (difference.gt(invested.mul("0.005"))) return null;
  }

  const balance = grossAt(data);
  const profit = balance.minus(balance.div(factor(emissao, data)));
  const days = daysBetween(emissao, data);
  const iof = profit.mul(iofPercent[days - 1] ?? "0").div("100");
  const tax = profit.minus(iof).mul(incomeTaxRate(days));
  return balance.minus(iof).minus(tax).toFixed(2);
}
