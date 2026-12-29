import "server-only";
import { and, eq, inArray, lte, max, min, sql } from "drizzle-orm";
import type { Db } from "@/lib/db/create";
import { savePrices } from "@/lib/db/save-prices";
import { assets, positionSnapshots, prices, transactions, type NewPrice } from "@/lib/db/schema";
import { addDays, todayInSaoPaulo } from "@/lib/domain/dates";
import { formatDate } from "@/lib/domain/format";
import type { IsoDate } from "@/lib/domain/types";
import { fetchQuote } from "./brapi";
import { readTreasuryPrices, treasuryKey } from "./tesouro";

export interface PriceUpdate { gravados: number; avisos: string[] }

async function listTargets(db: Db, today: IsoDate) {
  // Agregue antes de juntar as tabelas para não multiplicar quantidades por preços ou saldos.
  const movements = db.select({
    assetId: transactions.assetId, first: min(transactions.data).as("first_movement"),
    held: sql<boolean>`sum(${transactions.quantidade}) > 0`.as("held"),
  }).from(transactions).where(and(eq(transactions.portfolioId, "pessoal"), lte(transactions.data, today)))
    .groupBy(transactions.assetId, transactions.accountId).as("movements");
  const balances = db.select({
    assetId: positionSnapshots.assetId, first: min(positionSnapshots.data).as("first_balance"),
  }).from(positionSnapshots).where(and(eq(positionSnapshots.portfolioId, "pessoal"), lte(positionSnapshots.data, today)))
    .groupBy(positionSnapshots.assetId).as("balances");

  return db.select({
    id: assets.id, nome: assets.nome, ticker: assets.ticker, classe: assets.classe, vencimento: assets.vencimento,
    held: sql<boolean>`bool_or(${movements.held})`,
    start: sql<IsoDate | null>`least(min(${movements.first}), min(${balances.first}))`,
    first: min(prices.data), last: max(prices.data),
    missingRates: sql<boolean>`count(*) filter (where ${prices.fonte} = 'tesouro' and ${prices.taxaVenda} is null) > 0`,
  }).from(assets)
    .leftJoin(movements, eq(movements.assetId, assets.id))
    .leftJoin(balances, eq(balances.assetId, assets.id))
    .leftJoin(prices, and(eq(prices.assetId, assets.id),
      sql`${prices.fonte} = case when ${assets.classe} = 'tesouro' then 'tesouro' else 'brapi' end`))
    .where(and(eq(assets.portfolioId, "pessoal"), inArray(assets.classe, ["acao", "fii", "etf", "bdr", "tesouro"])))
    .groupBy(assets.id).orderBy(assets.nome, assets.id);
}

type Target = Awaited<ReturnType<typeof listTargets>>[number];

async function stockPrices(targets: Target[]) {
  const rows: NewPrice[] = [];
  const avisos: string[] = [];
  const groups = new Map<string, { ids: string[]; last: string }>();
  for (const asset of targets) {
    if (asset.classe === "tesouro" || !asset.held) continue;
    const ticker = asset.ticker?.trim().toUpperCase();
    if (!ticker || !/^[A-Z0-9]{5,7}$/.test(ticker)) {
      avisos.push(`${asset.nome}: informe o ticker para buscar o preço.`);
      continue;
    }
    const last = asset.last ?? "";
    const group = groups.get(ticker) ?? { ids: [], last };
    group.ids.push(asset.id);
    if (last < group.last) group.last = last;
    groups.set(ticker, group);
  }

  const token = process.env.BRAPI_TOKEN?.trim();
  if (!token) {
    if (groups.size) avisos.push("Ações, FIIs, ETFs e BDRs não foram atualizados: falta a chave da brapi.");
    return { rows, avisos };
  }
  const queue = [...groups].sort(([a, x], [b, y]) => x.last.localeCompare(y.last) || a.localeCompare(b));
  const deadline = Date.now() + 40_000;
  let failures = 0;
  let remaining = queue.length;
  for (const [ticker, group] of queue) {
    const time = deadline - Date.now();
    if (time <= 0 || failures >= 3) {
      const count = remaining === 1 ? "1 ativo ficou" : `${remaining} ativos ficaram`;
      avisos.push(`${count} sem consulta à brapi. Tente de novo.`);
      break;
    }
    remaining--;
    const result = await fetchQuote(ticker, token, Math.min(time, 10_000));
    if (!result.ok && result.motivo === "indisponivel") {
      failures++;
      avisos.push(`A brapi não respondeu para ${ticker}.`);
      continue;
    }
    failures = 0;
    if (result.ok) {
      for (const assetId of group.ids) rows.push({ assetId, fonte: "brapi", ...result.quote });
    } else if (result.motivo === "chave_recusada") {
      avisos.push("A brapi recusou a chave. Confira BRAPI_TOKEN.");
      break;
    } else if (result.motivo === "limite") {
      avisos.push("O limite de consultas da brapi foi atingido. Tente mais tarde.");
      break;
    } else if (result.motivo === "nao_encontrado") {
      avisos.push(`A brapi não tem cotação para ${ticker}.`);
    } else if (result.motivo === "ticker_trocado") {
      avisos.push(`${ticker} agora é ${result.atual}. O preço não foi gravado, porque a proporção pode ter mudado.`);
    }
  }
  return { rows, avisos };
}

async function treasuryPrices(targets: Target[], today: IsoDate) {
  const rows: NewPrice[] = [];
  const avisos: string[] = [];
  const yesterday = addDays(today, -1);
  const pending = [];
  for (const asset of targets) {
    if (asset.classe !== "tesouro" || !asset.start) continue;
    if (!asset.vencimento) {
      avisos.push(`${asset.nome}: informe o vencimento para buscar o preço.`);
      continue;
    }
    const resume = !asset.missingRates && asset.first && asset.first <= asset.start ? asset.last : null;
    if (resume && resume >= yesterday) continue;
    const from = resume ?? addDays(asset.start, -10);
    pending.push({ asset, from, key: treasuryKey(asset.nome, asset.vencimento), maturity: asset.vencimento });
  }
  if (!pending.length) return { rows, avisos };

  const keys = new Set(pending.map((item) => item.key));
  const since = pending.map((item) => item.from).sort()[0]!;
  try {
    const { precos, completo } = await readTreasuryPrices(keys, since);
    const oldest = precos.at(-1);
    if (!completo && oldest) {
      avisos.push(`O histórico do Tesouro ficou incompleto, com preços só desde ${formatDate(oldest.data)}.`);
    }
    for (const { asset, key, from, maturity } of pending) {
      const matches = precos.filter((p) => p.chave === key && p.data >= from);
      if (completo && !matches.length) {
        avisos.push(`O Tesouro não tem preço para ${asset.nome} com vencimento em ${formatDate(maturity)}. Use o nome oficial, como "Tesouro IPCA+ 2035".`);
      }
      for (const { data, valor, taxaCompra, taxaVenda } of matches) {
        rows.push({ assetId: asset.id, fonte: "tesouro", data, valor, taxaCompra, taxaVenda, moeda: "BRL" });
      }
    }
  } catch {
    avisos.push("Não foi possível ler os preços do Tesouro Direto. Tente de novo em alguns minutos.");
  }
  return { rows, avisos };
}

export async function updateMarketPrices(db: Db, now: Date): Promise<PriceUpdate> {
  const today = todayInSaoPaulo(now);
  const targets = await listTargets(db, today);
  const [stocks, treasury] = await Promise.all([stockPrices(targets), treasuryPrices(targets, today)]);
  const rows = [...stocks.rows, ...treasury.rows];
  if (rows.length) await db.transaction((tx) => savePrices(tx, rows));
  return { gravados: rows.length, avisos: [...stocks.avisos, ...treasury.avisos] };
}
