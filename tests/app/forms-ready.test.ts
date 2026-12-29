import { createElement, type ReactElement } from "react";
import { prerender } from "react-dom/static";
import { expect, it, vi } from "vitest";
import { SyncForm, UploadForm } from "@/app/(app)/conexoes/forms";
import { EntryForm } from "@/app/(app)/lancamentos/form";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/app/(app)/conexoes/actions", () => ({ syncConnector: vi.fn(), deleteDemoData: vi.fn() }));

async function html(element: ReactElement) {
  const { prelude } = await prerender(element);
  return new Response(prelude).text();
}

it("desabilita os campos e Salvar no HTML inicial de Lançamentos", async () => {
  const props = {
    title: "Conta", back: "/lancamentos", saveAction: vi.fn(),
    children: createElement("input", { name: "descricao" }),
  };
  const form = await html(createElement(EntryForm, props));
  expect(form).toMatch(/<fieldset\b[^>]* disabled=""[^>]*>.*name="descricao".*<\/fieldset>/);
  expect(form).toMatch(/<button\b[^>]* disabled=""[^>]*>Salvar<\/button>/);
});

it("desabilita o arquivo e Enviar arquivo antes da hidratação", async () => {
  const form = await html(createElement(UploadForm, { disabled: false, genericError: "Erro" }));
  expect(form).toMatch(/<input\b(?=[^>]* type="file")[^>]* disabled=""/);
  expect(form).toMatch(/<button\b[^>]* disabled=""[^>]*>.*Enviar arquivo<\/button>/);
});

it("desabilita Sincronizar antes da hidratação", async () => {
  const form = await html(createElement(SyncForm, { disabled: false, connectorId: "mercado_bitcoin" }));
  expect(form).toMatch(/<button\b[^>]* disabled=""[^>]*>.*Sincronizar<\/button>/);
});
