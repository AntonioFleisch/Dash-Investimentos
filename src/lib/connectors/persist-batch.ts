import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, exists, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import type { Db } from "@/lib/db/create";
import { savePrices } from "@/lib/db/save-prices";
import { rebuildDepositLines } from "@/lib/db/deposit-lines";
import { accounts, assets, depositBalances, deposits, portfolios, positionSnapshots, transactions } from "@/lib/db/schema";
import { validateClassification } from "@/lib/domain/classification";
import { transactionHash } from "@/lib/domain/identity";
import { MOVEMENT_RULES, validateTransaction } from "@/lib/domain/movements";
import type { ConnectorId, PortfolioId } from "@/lib/domain/types";
import { treasuryKey } from "@/lib/market/tesouro";
import type { ImportBatch } from "./base";

export interface BatchResult {
  novas: number;
  existentes: number;
  posicoes: number;
  precos: number;
  repetidos: string[];
}

type Origin = { portfolioId: PortfolioId; connectorId: ConnectorId; syncRunId: string };

function checkUnique<T>(rows: T[], key: (row: T) => string[]) {
  const seen = new Set<string>();
  for (const row of rows) {
    const id = JSON.stringify(key(row));
    if (seen.has(id)) throw new Error("Chave repetida no lote.");
    seen.add(id);
  }
}

function validateBatch(lote: ImportBatch, connectorId: ConnectorId) {
  checkUnique(lote.contas, (a) => [a.chave]);
  checkUnique(lote.ativos, (a) => [a.chave]);
  checkUnique(lote.transacoes, (t) => [t.conta, t.sourceRef]);
  checkUnique(lote.depositos ?? [], (d) => [d.chave]);
  checkUnique(lote.posicoes, (p) => [p.conta, p.ativo, p.data, p.deposito ?? ""]);
  checkUnique(lote.precos, (p) => [p.ativo, p.data, p.fonte]);

  const accountKeys = new Set(lote.contas.map((a) => a.chave));
  const byKey = new Map(lote.ativos.map((a) => [a.chave, a]));
  const depositKeys = new Set(lote.depositos?.map((d) => d.chave));
  const depositAccounts = new Set(lote.depositos?.map((d) => d.conta));
  for (const d of lote.depositos ?? []) {
    if (!accountKeys.has(d.conta) || !byKey.has(d.ativo)) throw new Error("Referência ausente no lote.");
  }
  for (const asset of lote.ativos) {
    if (validateClassification({ ...asset, indexador: asset.indexador ?? null }).length) {
      throw new Error("Classificação inválida no lote.");
    }
  }
  for (const t of lote.transacoes) {
    if (t.deposito !== undefined && !depositKeys.has(t.deposito)) throw new Error("Depósito ausente no lote.");
    const asset = t.ativo === null ? null : byKey.get(t.ativo);
    if (!accountKeys.has(t.conta) || asset === undefined) throw new Error("Referência ausente no lote.");
    // Antes de inserir, as chaves da origem fazem o papel dos IDs do banco.
    const errors = validateTransaction({
      ...t, id: t.sourceRef, accountId: t.conta, assetId: t.ativo, connectorId,
      fluxo: MOVEMENT_RULES[t.tipo].fluxo, transferRef: null,
    }, asset && { id: asset.chave, classe: asset.classe });
    if (errors.length) throw new Error("Movimentação inválida no lote.");
  }
  for (const p of lote.posicoes) {
    if (p.deposito === undefined && depositAccounts.has(p.conta)) throw new Error("Posição sem depósito no lote.");
    if (!accountKeys.has(p.conta) || !byKey.has(p.ativo)) throw new Error("Referência ausente no lote.");
  }
  for (const p of lote.precos) {
    if (!byKey.has(p.ativo)) throw new Error("Referência ausente no lote.");
  }
}

function* chunks<T>(rows: T[]) {
  for (let i = 0; i < rows.length; i += 500) yield rows.slice(i, i + 500);
}

// RETURNING não inclui contas pré-existentes nem ativos preservados por diferença de classe.
async function loadIds(tx: Db, table: typeof accounts | typeof assets, origin: Origin, keys: string[]) {
  const ids = new Map<string, string>();
  for (const block of chunks(keys)) {
    const rows = await tx.select({ id: table.id, sourceId: table.sourceId }).from(table).where(and(
      eq(table.portfolioId, origin.portfolioId), eq(table.connectorId, origin.connectorId),
      inArray(table.sourceId, block),
    ));
    for (const row of rows) ids.set(row.sourceId!, row.id);
  }
  return ids;
}

function normalizeTicker(ticker?: string | null) {
  return ticker?.trim().toUpperCase() ?? "";
}

function normalizeTitle(name: string) {
  return name.normalize("NFD").replace(/\p{M}|\s/gu, "").toUpperCase();
}

async function repeatedAssets(tx: Db, origin: Origin, lote: ImportBatch) {
  const tickers = new Set(lote.ativos.map((a) => normalizeTicker(a.ticker)).filter(Boolean));
  const bonds = lote.ativos.filter((a) => a.classe === "tesouro");
  if (!tickers.size && !bonds.length) return [];
  const others = await tx.select({
    ticker: assets.ticker, classe: assets.classe, nome: assets.nome, vencimento: assets.vencimento,
  }).from(assets).where(and(
    eq(assets.portfolioId, origin.portfolioId), ne(assets.connectorId, origin.connectorId),
    or(isNotNull(assets.ticker), eq(assets.classe, "tesouro")),
    or(
      exists(tx.select({ id: transactions.id }).from(transactions).where(eq(transactions.assetId, assets.id))),
      exists(tx.select({ id: positionSnapshots.id }).from(positionSnapshots).where(eq(positionSnapshots.assetId, assets.id))),
    ),
  ));
  const used = new Set(others.map((a) => normalizeTicker(a.ticker)));
  const repeated = new Set([...tickers].filter((ticker) => used.has(ticker)));
  const titles = new Set<string>();
  const keys = new Set<string>();
  for (const other of others) {
    if (other.classe !== "tesouro") continue;
    titles.add(normalizeTitle(other.nome));
    if (other.vencimento) keys.add(treasuryKey(other.nome, other.vencimento));
  }
  for (const bond of bonds) {
    if (titles.has(normalizeTitle(bond.nome)) ||
        (bond.vencimento && keys.has(treasuryKey(bond.nome, bond.vencimento)))) {
      repeated.add(bond.nome);
    }
  }
  return [...repeated];
}

export async function persistBatch(tx: Db, origin: Origin, lote: ImportBatch): Promise<BatchResult> {
  const { portfolioId, connectorId } = origin;
  validateBatch(lote, connectorId);
  await tx.select({ id: portfolios.id }).from(portfolios).where(eq(portfolios.id, portfolioId)).for("no key update");

  for (const block of chunks(lote.contas)) {
    await tx.insert(accounts).values(block.map(({ chave, ...row }) => ({
      ...row, portfolioId, connectorId, sourceId: chave,
    }))).onConflictDoNothing({ target: [accounts.portfolioId, accounts.connectorId, accounts.sourceId] });
  }
  const unclassified = and(eq(assets.classe, "outros"), eq(assets.natureza, "nao_classificado"));
  for (const block of chunks(lote.ativos)) {
    await tx.insert(assets).values(block.map(({ chave, ...row }) => ({
      ...row, id: randomUUID(), portfolioId, connectorId, sourceId: chave,
    }))).onConflictDoUpdate({
      target: [assets.portfolioId, assets.connectorId, assets.sourceId],
      setWhere: or(eq(assets.classe, sql`excluded.classe`), unclassified),
      set: {
        classe: sql`excluded.classe`,
        natureza: sql`case when ${unclassified} then excluded.natureza else ${assets.natureza} end`,
        exposicao: sql`case when excluded.exposicao <> 'desconhecida'
          and (${unclassified} or ${assets.exposicao} = 'desconhecida')
          then excluded.exposicao else ${assets.exposicao} end`,
        ticker: sql`coalesce(${assets.ticker}, excluded.ticker)`,
        mercado: sql`coalesce(${assets.mercado}, excluded.mercado)`,
        isin: sql`coalesce(${assets.isin}, excluded.isin)`,
        emissor: sql`coalesce(${assets.emissor}, excluded.emissor)`,
        vencimento: sql`coalesce(${assets.vencimento}, excluded.vencimento)`,
        indexador: sql`coalesce(${assets.indexador}, excluded.indexador)`,
        taxaContratada: sql`coalesce(${assets.taxaContratada}, excluded.taxa_contratada)`,
        percentualIndexador: sql`coalesce(${assets.percentualIndexador}, excluded.percentual_indexador)`,
        spread: sql`coalesce(${assets.spread}, excluded.spread)`,
      },
    });
  }
  const accountIds = await loadIds(tx, accounts, origin, lote.contas.map((a) => a.chave));
  const assetIds = await loadIds(tx, assets, origin, lote.ativos.map((a) => a.chave));
  const depositIds = lote.depositos?.map((d) => d.chave) ?? [];
  for (const block of chunks(lote.depositos ?? [])) {
    await tx.insert(deposits).values(block.map((d) => ({
      id: d.chave, portfolioId, accountId: accountIds.get(d.conta)!, assetId: assetIds.get(d.ativo)!,
      boxId: d.caixinhaId, emissao: d.emissao, aplicado: d.aplicado,
    }))).onConflictDoUpdate({
      target: deposits.id,
      setWhere: eq(deposits.portfolioId, portfolioId),
      set: {
        assetId: sql`excluded.asset_id`,
        emissao: sql`coalesce(${deposits.emissao}, excluded.emissao)`,
        aplicado: sql`coalesce(${deposits.aplicado}, excluded.aplicado)`,
      },
    });
  }
  let novas = 0;
  for (const block of chunks(lote.transacoes)) {
    const rows = block.map(({ conta, ativo, deposito, ...row }) => {
      const accountId = accountIds.get(conta)!;
      return {
        ...row, ...origin, id: randomUUID(), accountId, assetId: ativo === null ? null : assetIds.get(ativo)!,
        depositId: deposito ?? null, fluxo: MOVEMENT_RULES[row.tipo].fluxo,
        hash: transactionHash({ connectorId, accountId, sourceRef: row.sourceRef }),
      };
    });
    const created = await tx.insert(transactions).values(rows)
      .onConflictDoNothing({ target: transactions.hash }).returning({ id: transactions.id });
    if (created.length < rows.length) {
      const inserted = new Set(created.map((row) => row.id));
      const links = rows.filter((row) => row.depositId && !inserted.has(row.id));
      if (links.length) {
        const values = links.map((row) => sql`(${row.hash}::text, ${row.depositId}::uuid)`);
        await tx.execute(sql`
          update transactions set deposit_id = incoming.deposit_id
          from (values ${sql.join(values, sql`, `)}) as incoming(hash, deposit_id)
          where transactions.hash = incoming.hash
            and transactions.deposit_id is distinct from incoming.deposit_id
            and (transactions.deposit_id is null or ${inArray(transactions.depositId, depositIds)})
        `);
      }
    }
    novas += created.length;
  }
  const ordinary = lote.posicoes.filter((p) => p.deposito === undefined);
  const balances = lote.posicoes.filter((p) => p.deposito !== undefined);
  for (const block of chunks(balances)) {
    await tx.insert(depositBalances).values(block.map((p) => ({
      depositId: p.deposito!, data: p.data, saldo: p.saldoInformado, estimado: p.estimado,
    }))).onConflictDoUpdate({
      target: [depositBalances.depositId, depositBalances.data],
      set: { saldo: sql`excluded.saldo`, estimado: sql`excluded.estimado` },
    });
  }
  for (const block of chunks(ordinary)) {
    await tx.insert(positionSnapshots).values(block.map(({ conta, ativo, ...row }) => ({
      ...row, id: randomUUID(), portfolioId, connectorId, accountId: accountIds.get(conta)!, assetId: assetIds.get(ativo)!,
    }))).onConflictDoUpdate({
      target: [positionSnapshots.accountId, positionSnapshots.assetId, positionSnapshots.data, positionSnapshots.connectorId],
      set: {
        quantidade: sql`excluded.quantidade`, saldoInformado: sql`excluded.saldo_informado`,
        estimado: sql`excluded.estimado`,
      },
    });
  }
  await savePrices(tx, lote.precos.map(({ ativo, ...row }) => ({ ...row, assetId: assetIds.get(ativo)! })));
  const lines = lote.depositos ? await rebuildDepositLines(tx, portfolioId) : 0;
  return {
    novas, existentes: lote.transacoes.length - novas, posicoes: ordinary.length + lines,
    precos: lote.precos.length, repetidos: await repeatedAssets(tx, origin, lote),
  };
}

export function describeImport(r: Omit<BatchResult, "repetidos">, avisos: number): string {
  const parts: string[] = [];
  if (r.novas) parts.push(r.novas === 1 ? "1 movimentação nova" : `${r.novas} movimentações novas`);
  if (r.existentes) parts.push(r.existentes === 1 ? "1 movimentação já existia" : `${r.existentes} movimentações já existiam`);
  if (r.posicoes) parts.push(r.posicoes === 1 ? "1 posição" : `${r.posicoes} posições`);
  if (r.precos) parts.push(r.precos === 1 ? "1 preço" : `${r.precos} preços`);
  const message = parts.length ? `Importação concluída: ${parts.join(", ")}.` : "Importação concluída, sem nada para gravar.";
  return avisos ? `${message} Há ${avisos} ${avisos === 1 ? "aviso" : "avisos"}.` : message;
}
