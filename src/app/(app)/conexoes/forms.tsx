"use client";

import { CircleAlert, RefreshCw, Trash2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { useReady } from "@/components/use-ready";
import type { ActionResult } from "@/lib/action-result";
import { B3_ACCEPTED_EXTENSION } from "@/lib/connectors/limits";
import { todayInSaoPaulo } from "@/lib/domain/dates";
import { deleteDemoData, syncConnector } from "./actions";
import { batchProblem, positionDateFromName } from "./upload-batch";

function Feedback({ result }: { result: ActionResult | null }) {
  if (!result) return null;
  return result.ok ? <p role="status">{result.mensagem}</p> : (
    <p role="alert" className="warning"><CircleAlert size={14} aria-hidden />{result.mensagem}</p>
  );
}

export function UploadForm({ disabled, genericError }: { disabled: boolean; genericError: string }) {
  const ready = useReady();
  const router = useRouter();
  type Row = { file: File; dataPosicao: string; result: ActionResult | null };
  const [rows, setRows] = useState<Row[]>([]);
  const [progress, setProgress] = useState<{ file: File; current: number; total: number } | null>(null);
  const [feedback, setFeedback] = useState<ActionResult | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const locked = disabled || !!progress || !ready;
  const remaining = rows.filter((row) => !row.result?.ok);

  function selectFiles(files: FileList | null) {
    const today = todayInSaoPaulo(new Date());
    setRows(Array.from(files ?? [], (file) => ({
      file, dataPosicao: positionDateFromName(file.name, today) ?? "", result: null,
    })));
    setFeedback(null);
    setSubmitted(false);
  }

  function changeDate(file: File, dataPosicao: string) {
    setRows(rows.map((row) => row.file === file ? { file, dataPosicao, result: null } : row));
    setFeedback(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || !remaining.length) return;
    const problem = batchProblem(rows.map(({ file, dataPosicao }) => ({
      nome: file.name, tamanho: file.size, dataPosicao,
    })));
    if (problem) {
      setFeedback({ ok: false, mensagem: problem });
      return;
    }

    setFeedback(null);
    // A data vazia vem antes das datas ISO. A lista na tela mantém a ordem da escolha.
    const queue = remaining.sort((a, b) => a.dataPosicao.localeCompare(b.dataPosicao));
    let imported = rows.length - queue.length;
    for (const [index, { file, dataPosicao }] of queue.entries()) {
      setProgress({ file, current: index + 1, total: queue.length });
      const data = new FormData();
      data.set("arquivo", file);
      data.set("dataPosicao", dataPosicao);
      let result: ActionResult;
      try {
        const response = await fetch("/conexoes/b3/upload", { method: "POST", body: data, redirect: "manual" });
        if (response.type === "opaqueredirect") {
          router.replace("/login");
          return;
        }
        const body = await response.json();
        result = typeof body?.mensagem === "string"
          ? { ok: response.ok && body.resultado === "sucesso", mensagem: body.mensagem }
          : { ok: false, mensagem: genericError };
      } catch {
        result = { ok: false, mensagem: genericError };
      }
      if (result.ok) imported++;
      setRows((current) => current.map((row) => row.file === file ? { ...row, result } : row));
    }
    const complete = imported === rows.length;
    setProgress(null);
    setSubmitted(true);
    if (rows.length > 1) {
      setFeedback({
        ok: complete,
        mensagem: `${imported} de ${rows.length} arquivos importados.${complete ? "" : " Veja os erros na lista."}`,
      });
    }
    router.refresh();
  }

  let label = rows.length > 1 ? `Enviar ${rows.length} arquivos` : "Enviar arquivo";
  if (submitted && remaining.length) label = "Enviar os que faltam";
  if (progress) label = `Enviando ${progress.current} de ${progress.total}…`;

  return (
    <form onSubmit={submit} className="space-y-2 wrap-anywhere">
      <label htmlFor="arquivo" className="block text-xs font-medium">Extratos B3 (.xlsx, até 4 MB cada)</label>
      <input id="arquivo" name="arquivo" type="file" accept={B3_ACCEPTED_EXTENSION} multiple required
        disabled={locked} onChange={(event) => selectFiles(event.target.files)}
        className="control block w-full min-w-0 truncate file:mr-2 file:font-semibold disabled:opacity-50" />
      <p id="ajudaDataPosicao" className="text-xs text-muted-foreground">
        A data só vale para o extrato de Posição. Em arquivos chamados jun25, ela é preenchida com o último dia útil do mês. Confira se é a mesma que você escolheu no site da B3.
      </p>
      {rows.length > 0 && (
        <ul className="divide-y">
          {rows.map(({ file, dataPosicao, result }, index) => (
            <li key={index} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 py-2">
              <span className="font-medium">{file.name}</span>
              <input name="dataPosicao" type="date" aria-label={`Data da posição de ${file.name}`}
                aria-describedby="ajudaDataPosicao" value={dataPosicao} disabled={locked}
                onChange={(event) => changeDate(file, event.target.value)}
                className="control min-w-0 disabled:opacity-50 dark:scheme-dark" />
              <div className="col-span-full min-w-0 text-xs text-muted-foreground">
                {progress?.file === file ? <p role="status">Enviando…</p>
                  : result ? <Feedback result={result} /> : "Aguardando envio"}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Button type="submit" disabled={locked || (rows.length > 0 && !remaining.length)}>
        <Upload aria-hidden />{label}
      </Button>
      <Feedback result={feedback} />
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
