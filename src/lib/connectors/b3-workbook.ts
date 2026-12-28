import "server-only";
import { crc32 } from "node:zlib";
import { unzipSync } from "fflate";
import { SaxesParser } from "saxes";
import { B3_MAX_BYTES } from "./limits";

export type SheetRow = { linha: string; celulas: Record<string, string> };
export type Sheet = { nome: string; colunas: string[]; linhas: SheetRow[] };

const workbook = "xl/workbook.xml";
const links = "xl/_rels/workbook.xml.rels";
const strings = "xl/sharedStrings.xml";
const worksheet = /^xl\/worksheets\/[^/]+\.xml$/;
const decoder = new TextDecoder("utf-8", { fatal: true });

function invalid(): never {
  throw new Error("Arquivo Excel inválido.");
}

function extract(bytes: Uint8Array) {
  let total = 0;
  const sizes = new Map<string, number>();
  const files = unzipSync(bytes, {
    filter({ name, originalSize }) {
      if (![workbook, links, strings].includes(name) && !worksheet.test(name)) return false;
      total += originalSize;
      if (total > B3_MAX_BYTES || sizes.has(name)) invalid();
      sizes.set(name, originalSize);
      return true;
    },
  });

  // O fflate pode truncar a saída no tamanho declarado. Confira também o CRC
  // do diretório central do ZIP, mesmo se o trecho truncado ainda for XML válido.
  const zip = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = zip.lastIndexOf("PK\x05\x06");
  if (end < 0) invalid();
  let offset = zip.readUInt32LE(end + 16);
  while (offset < end && sizes.size) {
    if (zip.readUInt32LE(offset) !== 0x02014b50) invalid();
    const length = zip.readUInt16LE(offset + 28);
    const name = zip.toString("utf8", offset + 46, offset + 46 + length);
    if (sizes.has(name)) {
      const file = files[name]!;
      if (file.length !== sizes.get(name) || crc32(file) !== zip.readUInt32LE(offset + 16)) invalid();
      sizes.delete(name);
    }
    offset += 46 + length + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
  }
  if (sizes.size) invalid();
  return files;
}

function parse(xml: Uint8Array | undefined, handlers: {
  open(name: string, attrs: Record<string, string>): void;
  text?(value: string): void;
  close?(name: string): void;
}) {
  if (!xml) invalid();
  const parser = new SaxesParser();
  let skip = 0;
  parser.on("doctype", invalid);
  parser.on("opentag", ({ name, attributes }) => {
    const local = name.split(":").pop()!;
    if (skip || local === "rPh") skip++;
    else handlers.open(local, attributes);
  });
  const text = (value: string) => { if (!skip) handlers.text?.(value); };
  parser.on("text", text);
  parser.on("cdata", text);
  parser.on("closetag", ({ name }) => {
    if (skip) skip--;
    else handlers.close?.(name.split(":").pop()!);
  });
  parser.write(decoder.decode(xml)).close();
}

function sharedStrings(xml?: Uint8Array) {
  const values = new Map<string, string>();
  if (!xml) return values;
  let value = "";
  let reading = false;
  parse(xml, {
    open(name) {
      if (name === "si") value = "";
      if (name === "t") reading = true;
    },
    text(part) { if (reading) value += part; },
    close(name) {
      if (name === "t") reading = false;
      if (name === "si") values.set(String(values.size), value.trim());
    },
  });
  return values;
}

function readSheet(nome: string, xml: Uint8Array | undefined, shared: Map<string, string>): Sheet {
  const headers = new Map<string, string>();
  const linhas: SheetRow[] = [];
  let linha = "";
  let celulas: Record<string, string> = {};
  let column = "";
  let type = "";
  let value = "";
  let reading = false;
  parse(xml, {
    open(name, attrs) {
      if (name === "row") {
        linha = attrs.r ?? "";
        if (!/^[1-9]\d{0,6}$/.test(linha)) invalid();
        celulas = Object.create(null);
      } else if (name === "c") {
        column = /^([A-Z]{1,3})\d+$/.exec(attrs.r ?? "")?.[1] ?? invalid();
        // CV é a centésima coluna do Excel, inclusive em linhas com lacunas.
        if (column.length > 2 || (column.length === 2 && column > "CV")) invalid();
        if (linha !== "1" && !headers.has(column)) column = "";
        type = attrs.t ?? "";
        value = "";
      } else if (column && name === (type === "inlineStr" ? "t" : "v")) {
        reading = true;
      }
    },
    text(part) { if (reading) value += part; },
    close(name) {
      if (name === "v" || name === "t") reading = false;
      if (name === "c" && column) {
        value = value.trim();
        if (type === "s" && value) value = shared.get(value) ?? invalid();
        if (linha === "1") {
          if (value && !/^(Conta|CNPJ|Escriturador)/i.test(value)) headers.set(column, value);
        } else {
          celulas[headers.get(column)!] = value;
        }
        column = "";
      }
      if (name === "row" && linha !== "1") {
        for (const header of headers.values()) celulas[header] ??= "";
        linhas.push({ linha, celulas });
      }
    },
  });
  return { nome, colunas: [...headers.values()], linhas };
}

export function readWorkbook(bytes: Uint8Array): Sheet[] {
  const files = extract(bytes);
  const targets = new Map<string, string>();
  parse(files[links], {
    open(name, { Id, Target }) {
      if (name === "Relationship" && Id && Target) {
        targets.set(Id, Target.startsWith("/") ? Target.slice(1) : "xl/" + Target);
      }
    },
  });
  const shared = sharedStrings(files[strings]);
  const sheets: Sheet[] = [];
  const seen = new Set<string>();
  parse(files[workbook], {
    open(name, attrs) {
      if (name !== "sheet") return;
      const id = Object.keys(attrs).find((key) => key.endsWith(":id"));
      const target = id && targets.get(attrs[id]!);
      if (!attrs.name || !target || !worksheet.test(target) || seen.has(target)) invalid();
      seen.add(target);
      sheets.push(readSheet(attrs.name, files[target], shared));
    },
  });
  if (!sheets.length) invalid();
  return sheets;
}
