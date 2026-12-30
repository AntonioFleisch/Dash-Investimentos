"use client";

import { useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { useReady } from "@/components/use-ready";
import type { ActionResult } from "@/lib/action-result";
import { savePurchaseRateForm } from "../rate-actions";

export function RateForm({ transactionId, date, rate }: {
  transactionId: string; date: string; rate: string | null;
}) {
  const ready = useReady();
  const [editing, setEditing] = useState(false);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);

  function toggle() {
    setResult(null);
    setEditing(!editing);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setResult(null);
    startTransition(async () => {
      const response = await savePurchaseRateForm(data);
      setResult(response);
      if (response.ok) setEditing(false);
    });
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {editing ? (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="transactionId" value={transactionId} />
          <label className="grid min-w-0 gap-1 text-xs">
            <span>Taxa (% ao ano)<span className="sr-only"> da compra de {date}</span></span>
            <input autoFocus name="rate" type="text" inputMode="decimal" defaultValue={rate ?? ""}
              disabled={pending} className="control w-32 max-w-full" placeholder="7,12" />
          </label>
          <Button type="submit" disabled={pending}>{pending ? "Salvando…" : "Salvar"}</Button>
          <Button type="button" variant="ghost" disabled={pending} onClick={toggle}>Cancelar</Button>
        </form>
      ) : (
        <Button type="button" variant="outline" disabled={!ready} onClick={toggle}>
          {rate === null ? "Informar taxa" : "Alterar taxa"}
        </Button>
      )}
      {result && (
        <p role={result.ok ? "status" : "alert"} className={result.ok ? "text-xs text-primary" : "warning"}>
          {result.mensagem}
        </p>
      )}
    </div>
  );
}
