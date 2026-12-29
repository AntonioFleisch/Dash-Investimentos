import { CircleAlert, Clock3 } from "lucide-react";
import { isFixedIncomeClass, isMarketClass } from "@/lib/domain/classification";
import { formatDate, formatPrice, formatQuantity } from "@/lib/domain/format";
import type { Alert, PositionValuation } from "@/lib/domain/valuation";
import { label, PositionName, positionValue, shareLabel } from "./portfolio";

export function alertMessage(alert: Alert) {
  switch (alert.tipo) {
    case "movimentacao_invalida": return "Movimentação inválida nesta conta";
    case "movimentacao_apos_saldo": return "Movimentação depois do último saldo · " + formatDate(alert.data);
    case "caixa_negativo": return "Saldo calculado negativo — faltam movimentações de depósito";
    case "quantidade_negativa": return "Quantidade negativa";
    case "divergencia_snapshot": return "Quantidade divergente em " + formatDate(alert.data);
    case "sem_preco": return "Preço indisponível";
    case "sem_saldo": return "Saldo não informado";
    case "desatualizado": return "Desatualizado · " + formatDate(alert.desde);
  }
}

function dash(reason: string) {
  return <span className="relative text-muted-foreground" title={reason}>—<span className="sr-only">{reason}</span></span>;
}

const notApplicable = dash("Não aplicável");
const notCalculable = dash("Não calculável");

export function PositionRow({ p, custodian, total, account, rate }: {
  p: PositionValuation; custodian: string; total: string; account?: string; rate?: string;
}) {
  const cash = p.tipo === "caixa";
  const fixed = isFixedIncomeClass(p.classificacao.classe);
  const group = label(p.agrupamento);
  const stale = p.alertas.find((a) => a.tipo === "desatualizado");
  return (
    <tr>
      <td className="min-w-48 max-w-72 text-left whitespace-normal">
        <PositionName position={p} account={account} />
        {rate && <p className="text-xs text-muted-foreground">{rate}</p>}
        {p.alertas.filter((a) => a.tipo !== "desatualizado").map((a, i) =>
          <p key={i} className="warning mt-1"><CircleAlert size={14} />{alertMessage(a)}</p>)}
        {p.status === "nao_avaliada_brl" && <p className="warning">Sem conversão para BRL</p>}
      </td>
      <td className="text-left">{label(p.classificacao.classe)}</td>
      <td className="text-left">{group}
        {custodian !== group && <span className="block text-xs text-muted-foreground">Custódia · {custodian}</span>}
      </td>
      <td>{p.quantidade !== null ? formatQuantity(p.quantidade) : cash || fixed ? notApplicable : "Indisponível"}</td>
      <td title="Não é custo fiscal">
        {p.precoMedio !== null ? formatPrice(p.precoMedio, p.moeda)
          : isMarketClass(p.classificacao.classe) ? notCalculable : notApplicable}
      </td>
      <td>
        {cash ? notApplicable : p.precoUnitario !== null && p.status !== "nao_avaliada_brl"
          ? formatPrice(p.precoUnitario, p.moeda) : positionValue(p.valor)}
        {!cash && p.dataValor && !stale && <span className="block text-xs text-muted-foreground">{formatDate(p.dataValor)}</span>}
        {stale && <span className="warning mt-1 justify-end"><Clock3 size={13} />{alertMessage(stale)}</span>}
      </td>
      <td className="font-semibold">{positionValue(p.valor)}</td>
      <td>{shareLabel(p.valor, total)}</td>
    </tr>
  );
}
