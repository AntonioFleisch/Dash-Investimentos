import { describe, expect, it } from "vitest";
import { batchProblem, positionDateFromName, type UploadItem } from "@/app/(app)/conexoes/upload-batch";
import { B3_MAX_BYTES } from "@/lib/connectors/limits";

describe("positionDateFromName", () => {
  it.each([
    ["jan24.xlsx", "2024-01-31"],
    ["fev24.xlsx", "2024-02-29"],
    ["mar24.xlsx", "2024-03-29"],
    ["abr24.xlsx", "2024-04-30"],
    ["mai24.xlsx", "2024-05-31"],
    ["jun24.xlsx", "2024-06-28"],
    ["jul24.xlsx", "2024-07-31"],
    ["ago24.xlsx", "2024-08-30"],
    ["set24.xlsx", "2024-09-30"],
    ["out24.xlsx", "2024-10-31"],
    ["nov24.xlsx", "2024-11-29"],
    ["dez24.xlsx", "2024-12-30"],
    ["jun25.xlsx", "2025-06-30"],
    ["ago25.xlsx", "2025-08-29"],
    ["dez25.xlsx", "2025-12-30"],
    ["mai26.xlsx", "2026-05-29"],
    ["dez23.xlsx", "2023-12-29"],
    ["dez2018.xlsx", "2018-12-28"],
    ["fev00.xlsx", "2000-02-29"],
    ["fev1900.xlsx", "1900-02-28"],
  ])("sugere o último dia útil de %s", (name, expected) => {
    expect(positionDateFromName(name, "2026-12-31")).toBe(expected);
  });

  it.each(["JUN25.xlsx", "jun-2025.xlsx", "jun 25.xlsx", "jun_25.xlsx", "jun25 (1).xlsx"])(
    "reconhece %s", (name) => {
      expect(positionDateFromName(name, "2025-07-01")).toBe("2025-06-30");
    },
  );

  it.each([
    "posicao-2024-03-05-10-20-30.xlsx", "movimentacao-2024-03-05-10-20-30.xlsx",
    "junho25.xlsx", "jun5.xlsx", "jun025.xlsx", "xyz25.xlsx", "jun25.xls",
    "posicao-jun25.xlsx", "jun25.xlsx.bak", "jun25 outro.xlsx", "jun--25.xlsx",
  ])("deixa em branco quando o nome inteiro não segue o formato: %s", (name) => {
    expect(positionDateFromName(name, "2026-12-31")).toBeNull();
  });

  it("só sugere a data a partir do último dia útil, inclusive", () => {
    expect(positionDateFromName("jun26.xlsx", "2026-05-31")).toBeNull();
    expect(positionDateFromName("mai26.xlsx", "2026-05-28")).toBeNull();
    expect(positionDateFromName("mai26.xlsx", "2026-05-29")).toBe("2026-05-29");
    expect(positionDateFromName("mai26.xlsx", "2026-05-30")).toBe("2026-05-29");
  });
});

describe("batchProblem", () => {
  const june: UploadItem = { nome: "jun25.xlsx", tamanho: B3_MAX_BYTES, dataPosicao: "2025-06-30" };
  const duplicate = { ...june, nome: "junho.xlsx" };
  const large = { ...june, tamanho: B3_MAX_BYTES + 1 };
  const undated = Array.from({ length: 36 }, (_, index) => ({
    nome: `movimentacao-${index}.xlsx`, tamanho: B3_MAX_BYTES, dataPosicao: "",
  }));

  it("aceita 36 arquivos no limite de tamanho e várias datas vazias", () => {
    expect(batchProblem(undated)).toBeNull();
    expect(batchProblem([june, ...undated.slice(1)])).toBeNull();
  });

  it("verifica o limite de arquivos antes do tamanho", () => {
    expect(batchProblem([...undated, large])).toBe("Envie até 36 arquivos por vez.");
  });

  it("verifica o tamanho antes das datas repetidas", () => {
    expect(batchProblem([june, duplicate, large])).toBe("jun25.xlsx excede o limite de 4 MB.");
  });

  it("indica os dois arquivos com a mesma data preenchida na ordem da escolha", () => {
    expect(batchProblem([june, ...undated.slice(0, 2), duplicate]))
      .toBe("jun25.xlsx e junho.xlsx estão com a mesma data. Corrija uma delas.");
  });
});
