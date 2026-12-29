"use client";

import { CircleAlert, RefreshCw, Trash2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { useReady } from "@/components/use-ready";
import type { ActionResult } from "@/lib/action-result";
import { B3_ACCEPTED_EXTENSION, B3_MAX_BYTES } from "@/lib/connectors/limits";
import { deleteDemoData, syncConnector } from "./actions";

function Feedback({ result }: { result: ActionResult | null }) {
  if (!result) return null;
  return result.ok ? <p role="status">{result.mensagem}</p> : (
    <p role="alert" className="warning"><CircleAlert size={14} aria-hidden />{result.mensagem}</p>
  );
}

export function UploadForm({ disabled, genericError }: { disabled: boolean; genericError: string }) {
  const ready = useReady();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const file = data.get("arquivo");
    if (file instanceof File && file.size > B3_MAX_BYTES) {
      setResult({ ok: false, mensagem: "O arquivo excede o limite de 4 MB." });
      return;
    }
    setResult(null);
    startTransition(async () => {
      try {
        const response = await fetch("/conexoes/b3/upload", { method: "POST", body: data, redirect: "manual" });
        if (response.type === "opaqueredirect") {
          router.replace("/login");
          return;
        }
        const body = await response.json();
        setResult(typeof body?.mensagem === "string"
          ? { ok: response.ok && body.resultado === "sucesso", mensagem: body.mensagem }
          : { ok: false, mensagem: genericError });
        router.refresh();
      } catch {
        setResult({ ok: false, mensagem: genericError });
      }
    });
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <label htmlFor="arquivo" className="block text-xs font-medium">Extrato B3 (.xlsx, até 4 MB)</label>
      <input id="arquivo" name="arquivo" type="file" accept={B3_ACCEPTED_EXTENSION} required
        disabled={disabled || pending || !ready} onChange={() => setResult(null)}
        className="control block w-full min-w-0 truncate file:mr-2 file:font-semibold disabled:opacity-50" />
      <label htmlFor="dataPosicao" className="block text-xs font-medium">
        Data da posição (só para o extrato de Posição)
      </label>
      <p id="ajudaDataPosicao" className="text-xs text-muted-foreground">
        Use a data escolhida no filtro do site da B3. O arquivo não a informa.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input id="dataPosicao" name="dataPosicao" type="date" aria-describedby="ajudaDataPosicao"
          disabled={disabled || pending || !ready} onChange={() => setResult(null)}
          className="control min-w-0 flex-1 basis-44 disabled:opacity-50 dark:scheme-dark" />
        <Button type="submit" disabled={disabled || pending || !ready}>
          <Upload aria-hidden />{pending ? "Enviando…" : "Enviar arquivo"}
        </Button>
      </div>
      <Feedback result={result} />
    </form>
  );
}

export function SyncForm({ disabled, connectorId }: { disabled: boolean; connectorId: string }) {
  const ready = useReady();
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setResult(null);
    startTransition(async () => {
      setResult(await syncConnector(data));
    });
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <input type="hidden" name="connectorId" value={connectorId} />
      <Button type="submit" disabled={disabled || pending || !ready}>
        <RefreshCw aria-hidden />{pending ? "Sincronizando…" : "Sincronizar"}
      </Button>
      <Feedback result={result} />
    </form>
  );
}

export function DeleteDemoForm({ empty }: { empty: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setResult(null);
    startTransition(async () => {
      const response = await deleteDemoData(data);
      setResult(response);
      if (response.ok) setConfirming(false);
    });
  }

  return (
    <div className="space-y-2">
      {confirming && !empty ? (
        <form onSubmit={submit} className="space-y-3">
          <p>Só a carteira demo será apagada. Para recriá-la, execute <code>pnpm db:seed</code>.</p>
          <label className="block font-medium">
            Digite EXCLUIR para confirmar
            <input name="confirmacao" autoComplete="off" disabled={pending} className="control mt-1 block w-full" />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="destructive" disabled={pending}>
              {pending ? "Excluindo…" : "Excluir definitivamente"}
            </Button>
            <Button type="button" variant="outline" disabled={pending}
              onClick={() => { setConfirming(false); setResult(null); }}>Cancelar</Button>
          </div>
        </form>
      ) : (
        <Button type="button" variant="destructive" disabled={empty || pending}
          onClick={() => { setConfirming(true); setResult(null); }}>
          <Trash2 aria-hidden />Excluir dados demo
        </Button>
      )}
      {empty && <p className="text-muted-foreground">A carteira demo está vazia.</p>}
      <Feedback result={result} />
    </div>
  );
}
