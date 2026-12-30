import "server-only";
import { eq, sql, type SQL } from "drizzle-orm";
import type { PortfolioId } from "@/lib/domain/types";
import type { Db } from "./create";
import { assets, boxes, deposits } from "./schema";

export const depositLineSourceId: SQL<string> = sql`case when ${deposits.boxId} is null
  then ${assets.sourceId} else ${assets.sourceId} || '|' || ${deposits.boxId} end`;

async function ensureAssets(tx: Db, portfolioId: PortfolioId) {
  // A consulta inteira vê as marcas anteriores à criação das novas linhas.
  const lines = await tx.selectDistinct({
    base: assets, sourceId: depositLineSourceId, boxName: boxes.nome,
    excluded: sql<boolean>`coalesce((
      select bool_and(existing.desconsiderado) from assets existing
      where existing.portfolio_id = ${deposits.portfolioId}
        and right(existing.source_id, 37) = '|' || ${boxes.id}
    ), ${assets.desconsiderado})`,
  }).from(deposits)
    .innerJoin(assets, eq(assets.id, deposits.assetId))
    .innerJoin(boxes, eq(boxes.id, deposits.boxId))
    .where(eq(deposits.portfolioId, portfolioId));

  for (const { base, sourceId, boxName, excluded } of lines) {
    const nome = `${boxName}: ${base.nome}`;
    await tx.insert(assets).values({
      ...base, id: crypto.randomUUID(), sourceId, nome, desconsiderado: excluded,
    }).onConflictDoUpdate({
      target: [assets.portfolioId, assets.connectorId, assets.sourceId],
      set: { nome },
    });
  }
}

export async function rebuildDepositLines(tx: Db, portfolioId: PortfolioId): Promise<number> {
  await ensureAssets(tx, portfolioId);
  const mapping = sql`
    select deposits.id, deposits.account_id, deposits.emissao, line.id as asset_id
    from deposits
    join assets on assets.id = deposits.asset_id
    join assets line on line.portfolio_id = assets.portfolio_id
      and line.connector_id = assets.connector_id and line.source_id = ${depositLineSourceId}
    where deposits.portfolio_id = ${portfolioId}`;

  await tx.execute(sql`
    update transactions t set asset_id = line.asset_id
    from (${mapping}) line
    where t.deposit_id = line.id and t.asset_id is distinct from line.asset_id
  `);
  await tx.execute(sql`
    delete from position_snapshots s using accounts a
    where s.account_id = a.id and s.connector_id = a.connector_id
      and a.portfolio_id = ${portfolioId}
      and exists (select 1 from deposits d where d.account_id = a.id)
  `);

  await tx.execute(sql`
    with lines as (${mapping}),
    balances as (
      select l.account_id, l.asset_id, b.data,
        case when count(b.saldo) = count(*) then sum(b.saldo) end as saldo,
        bool_or(b.estimado) as estimado
      from lines l join deposit_balances b on b.deposit_id = l.id
      group by l.account_id, l.asset_id, b.data
    ),
    legacy as (
      select t.account_id, t.asset_id, max(t.data) as data
      from transactions t join accounts a on a.id = t.account_id
      where t.portfolio_id = ${portfolioId} and t.connector_id = a.connector_id
        and t.deposit_id is null and t.asset_id is not null
        and exists (select 1 from lines l where l.account_id = t.account_id)
      group by t.account_id, t.asset_id
    ),
    snapshots as (
      select * from balances
      union all
      select old.account_id, old.asset_id, old.data, 0, false
      from legacy old
      where not exists (
        select 1 from lines l where l.account_id = old.account_id and l.asset_id = old.asset_id
          and (l.emissao is null or l.emissao <= old.data)
      ) and not exists (
        select 1 from balances b where b.account_id = old.account_id
          and b.asset_id = old.asset_id and b.data = old.data
      )
    )
    insert into position_snapshots
        (id, portfolio_id, account_id, asset_id, connector_id, data, quantidade, saldo_informado, estimado)
      select gen_random_uuid(), a.portfolio_id, s.account_id, s.asset_id, a.connector_id, s.data,
        case when s.saldo is null then 0 end, s.saldo, s.estimado
      from snapshots s join accounts a on a.id = s.account_id
  `);
  const [latest] = await tx.select({ total: sql<number>`count(distinct (l.account_id, l.asset_id))::int` })
    .from(sql`(${mapping}) l join deposit_balances b on b.deposit_id = l.id`)
    .groupBy(sql`b.data`).orderBy(sql`b.data desc`).limit(1);
  return latest?.total ?? 0;
}