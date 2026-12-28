"use client";

import { useActionState, useTransition, type TransitionStartFunction } from "react";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { Operation } from "./form";

function DeleteActions({ id, deleteAction, pending, startTransition }: {
  id: string; deleteAction: Operation; pending: boolean; startTransition: TransitionStartFunction;
}) {
  const [result, action] = useActionState(
    (_: unknown, data: FormData) => deleteAction(data), null,
  );

  return <>
    {result && !result.ok && <p role="alert" className="text-sm text-destructive">{result.mensagem}</p>}
    <AlertDialogFooter>
      <AlertDialogCancel disabled={pending}>Cancelar</AlertDialogCancel>
      <Button variant="destructive" disabled={pending} onClick={() => {
        const data = new FormData();
        data.set("id", id);
        startTransition(() => action(data));
      }}>{pending ? "Excluindo…" : "Confirmar exclusão"}</Button>
    </AlertDialogFooter>
  </>;
}

export function DeleteButton({ id, description, pair, deleteAction }: {
  id: string; description: string; pair: boolean; deleteAction: Operation;
}) {
  const [pending, startTransition] = useTransition();

  return <AlertDialog onOpenChange={(open, details) => {
    if (!open && pending) details.cancel();
  }}>
    <AlertDialogTrigger render={<Button variant="ghost" size="sm" className="text-destructive" />}>
      Excluir
    </AlertDialogTrigger>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{pair ? "Excluir transferência?" : "Excluir registro?"}</AlertDialogTitle>
        <AlertDialogDescription className="wrap-anywhere">
          {description}
          {pair && <span className="mt-2 block">As duas pernas da transferência serão excluídas juntas.</span>}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <DeleteActions id={id} deleteAction={deleteAction} pending={pending} startTransition={startTransition} />
    </AlertDialogContent>
  </AlertDialog>;
}
