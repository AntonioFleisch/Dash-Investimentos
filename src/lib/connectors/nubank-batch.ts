import { daysBetween, todayInSaoPaulo } from "@/lib/domain/dates";
import { dec, toDecimalString } from "@/lib/domain/decimal";
import { formatDate, formatPlainDecimal } from "@/lib/domain/format";
import type { Indexador, IsoDate } from "@/lib/domain/types";
import type { ImportBatch, ImportedAsset } from "./base";
import type { PluggyInvestment } from "./pluggy-client";

function nonZero(value?: string | null) {
  return value && !dec(value).isZero() ? toDecimalString(dec(value)) : null;
}

function remuneration(index: string | null, rate: string | null, fixed: string | null) {
  const annual = fixed && formatPlainDecimal(fixed) + "% ao ano";
  if (!index) return annual ?? "sem a taxa informada";
  const name = index === "SELIC" ? "Selic" : index;
  const article = index === "SELIC" ? "da" : index === "CDI" || index === "IPCA" ? "do" : "de";
  const prefix = rate ? `${formatPlainDecimal(rate)}% ${article} ` : "";
  return prefix + name + (annual ? " + " + annual : "");
}

function assetFor(row: PluggyInvestment): ImportedAsset {
  const cnpj = row.issuerCNPJ?.replace(/\D/g, "");
  const rdb = !cnpj || cnpj === "30680829000143";
  const daily = row.issueDate && row.gracePeriodDate &&
    Date.parse(row.gracePeriodDate) <= Date.parse(row.issueDate);
  const vencimento = !daily && row.dueDate ? todayInSaoPaulo(new Date(row.dueDate)) : null;
  const index = row.rateType ?? null;
  const rate = nonZero(row.rate);
  const fixed = nonZero(row.fixedAnnualRate);
  const indexador: Indexador = index === "CDI" ? "cdi" : index === "SELIC" ? "selic" :
    index === "IPCA" ? "ipca" : index ? "outros" : fixed ? "prefixado" : "desconhecido";
  const product = rdb ? "RDB Nubank" : `CDB ${row.issuer ?? cnpj}`;
  const suffix = vencimento ? ", vence em " + formatDate(vencimento) : "";
  return {
    chave: [rdb ? "rdb" : "cdb:" + cnpj, index, rate, fixed, vencimento].join("|"),
    nome: `${product} ${remuneration(index, rate, fixed)}${suffix}`,
    classe: rdb ? "rdb" : "cdb", natureza: "renda_fixa", exposicao: "nacional", moeda: "BRL",
    emissor: row.issuer ?? null, vencimento, indexador, percentualIndexador: rate,
    spread: index ? fixed : null, taxaContratada: index ? null : fixed,
  };
}

function increment(counts: Map<string, number>, key: string) {
  const count = (counts.get(key) ?? 0) + 1;
  counts.set(key, count);
  return count;
}

export function nubankBatch(
  investments: PluggyInvestment[], known: ImportedAsset[], today: IsoDate,
): { lote: ImportBatch; avisos: string[] } {
  const conta = "nubank";
  const lote: ImportBatch = {
    contas: [{ chave: conta, institutionId: conta, custodiante: "Nubank", descricao: "Nubank" }],
    ativos: [], transacoes: [], posicoes: [], precos: [],
  };
  const groups = new Map<string, ImportedAsset>();
  const balances = new Map<string, string>();
  const occurrences = new Map<string, number>();
  const skipped = new Map<string, number>();
  let excluded = 0;
  let latest = "";

  for (const row of investments) {
    const date = todayInSaoPaulo(new Date(row.date));
    if (date > latest) latest = date;
    if (row.type !== "FIXED_INCOME" || row.currencyCode !== "BRL" ||
        (row.subtype != null && row.subtype !== "CDB")) {
      excluded++;
      continue;
    }
    const asset = assetFor(row);
    const key = asset.chave;
    groups.set(key, asset);
    balances.set(key, toDecimalString(dec(balances.get(key) ?? "0").plus(row.balance)));

    for (const movement of row.movements) {
      const { type, amount, expenses } = movement;
      if ((type !== "BUY" && type !== "SELL") || amount == null) {
        increment(skipped, type);
        continue;
      }
      const tipo = type === "BUY" ? "aporte" : "resgate";
      // Meia-noite UTC representa o dia civil do lançamento.
      const data = movement.date.slice(0, 10);
      const valor = toDecimalString(dec(amount));
      const fees = dec(expenses?.incomeTax ?? "0").plus(expenses?.iof ?? "0");
      const ref = [tipo, data, valor].join("|");
      lote.transacoes.push({
        conta, ativo: key, tipo, data, valor, moeda: "BRL", quantidade: null, precoUnitario: null,
        taxas: fees.isZero() ? null : toDecimalString(fees),
        sourceRef: ref + "|" + increment(occurrences, ref),
      });
    }
  }

  // A leitura é completa. Encerrar os grupos ausentes evita somar o saldo anterior.
  for (const asset of known) {
    if (!groups.has(asset.chave)) groups.set(asset.chave, asset);
  }
  lote.ativos = [...groups.values()];
  lote.posicoes = lote.ativos.map(({ chave }) => ({
    conta, ativo: chave, data: latest, quantidade: null, saldoInformado: balances.get(chave) ?? "0",
  }));

  const avisos: string[] = [];
  if (excluded) {
    avisos.push(excluded === 1 ? "1 aplicação do Nubank que não é RDB nem CDB em reais ficou de fora." :
      `${excluded} aplicações do Nubank que não são RDB nem CDB em reais ficaram de fora.`);
  }
  for (const [type, count] of skipped) {
    avisos.push(count === 1 ? `1 lançamento do tipo ${type} ficou de fora.` :
      `${count} lançamentos do tipo ${type} ficaram de fora.`);
  }
  if (daysBetween(latest, today) > 5) {
    avisos.push(`O saldo mais novo que a Pluggy tem é de ${formatDate(latest)}.`);
  }
  return { lote, avisos };
}
