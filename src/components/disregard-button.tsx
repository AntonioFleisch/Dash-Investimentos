"use client";

import { useState, useTransition } from "react";
import { setDisregarded } from "@/app/(app)/ativos/actions";
import { Button } from "@/components/ui/button";
import { useReady } from "@/components/use-ready";

export function DisregardButton({ assetId, disregarded }: { assetId: string; disregarded: boolean }) {
  const ready = useReady();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");

  function toggle() {
    setError("");
    startTransition(async () => {
      const result = await setDisregarded(assetId, !disregarded);
      if (!result.ok) setError(result.mensagem);
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" disabled={!ready || pending} onClick={toggle}>
        {pending ? "Salvando…" : disregarded ? "Voltar a considerar" : "Desconsiderar"}
      </Button>
      {error && <p role="alert" className="warning">{error}</p>}
    </div>
  );
}
