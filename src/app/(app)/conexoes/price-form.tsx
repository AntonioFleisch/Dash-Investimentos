"use client";

import { RefreshCw } from "lucide-react";
import { useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { useReady } from "@/components/use-ready";
import { updatePrices } from "./price-actions";

export function PriceForm({ disabled }: { disabled: boolean }) {
  const ready = useReady();
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<Awaited<ReturnType<typeof updatePrices>> | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setResult(null);
    startTransition(async () => {
      setResult(await updatePrices());
    });
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <Button type="submit" disabled={disabled || pending || !ready}>
        <RefreshCw aria-hidden className={pending ? "motion-safe:animate-spin" : undefined} />
        {pending ? "Atualizando…" : "Atualizar preços"}
      </Button>
      {disabled && <p className="text-xs text-muted-foreground">Disponível na carteira pessoal.</p>}
      {result && (
        <div role={result.ok ? "status" : "alert"} className="space-y-1 wrap-anywhere">
          <p className={result.ok ? "font-medium" : "warning"}>{result.mensagem}</p>
          {!!result.avisos?.length && (
            <ul className="list-disc pl-5 text-sm">
              {result.avisos.map((warning, index) => <li key={index}>{warning}</li>)}
            </ul>
          )}
        </div>
      )}
    </form>
  );
}
