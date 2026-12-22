const MAX_CSV_BYTES = 5 * 1024 * 1024;
const MAX_CSV_ROWS = 5_000;

export type ParsedCsv = { headers: string[]; rows: string[][]; delimiter: "," | ";"; encoding: "utf-8" | "windows-1252" };

export function parseCsv(bytes: Uint8Array): ParsedCsv {
  if (bytes.byteLength > MAX_CSV_BYTES) throw new Error("O arquivo CSV ultrapassa o limite de 5 MB.");
  const decoded = decodeCsv(bytes);
  const delimiter = detectDelimiter(decoded.text);
  const matrix = parseRows(decoded.text, delimiter);
  const headers = matrix.shift()?.map((value) => value.trim()) ?? [];
  if (!headers.length || headers.some((header) => !header)) throw new Error("O CSV precisa ter cabeçalhos em todas as colunas.");
  if (headers.length > 100) throw new Error("O CSV pode ter no máximo 100 colunas.");
  if (matrix.length > MAX_CSV_ROWS) throw new Error("O arquivo CSV pode ter no máximo 5.000 linhas.");
  return { headers, rows: matrix.filter((row) => row.some((value) => value.trim())), delimiter, encoding: decoded.encoding };
}

export function safeCsvValue(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

export function serializeCsv(rows: readonly (readonly unknown[])[]): string {
  return `\uFEFF${rows.map((row) => row.map((value) => quoteCsv(safeCsvValue(value))).join(";")).join("\r\n")}\r\n`;
}

function decodeCsv(bytes: Uint8Array): { text: string; encoding: "utf-8" | "windows-1252" } {
  const hasBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const content = hasBom ? bytes.subarray(3) : bytes;
  try { return { text: new TextDecoder("utf-8", { fatal: true }).decode(content), encoding: "utf-8" }; }
  catch { return { text: new TextDecoder("windows-1252").decode(content), encoding: "windows-1252" }; }
}

function detectDelimiter(text: string): "," | ";" {
  const line = firstRecord(text);
  const semicolons = countOutsideQuotes(line, ";");
  const commas = countOutsideQuotes(line, ",");
  return semicolons >= commas ? ";" : ",";
}

function firstRecord(text: string): string {
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') index += 1;
      else quoted = !quoted;
    } else if (!quoted && (char === "\n" || char === "\r")) return text.slice(0, index);
  }
  return text;
}

function countOutsideQuotes(line: string, delimiter: string): number {
  let count = 0;
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') index += 1;
      else quoted = !quoted;
    } else if (!quoted && char === delimiter) count += 1;
  }
  return count;
}

function parseRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let afterQuote = false;
  const finishField = () => { row.push(field); field = ""; afterQuote = false; };
  const finishRow = () => { finishField(); rows.push(row); row = []; };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { field += '"'; index += 1; }
      else if (char === '"') { quoted = false; afterQuote = true; }
      else field += char;
      continue;
    }
    if (char === delimiter) { finishField(); continue; }
    if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      finishRow();
      continue;
    }
    if (char === '"') {
      if (field.length || afterQuote) throw new Error("O CSV contém aspas fora de um campo válido.");
      quoted = true;
      continue;
    }
    if (afterQuote && !/\s/.test(char)) throw new Error("O CSV contém caracteres depois do fechamento de aspas.");
    if (!afterQuote) field += char;
  }
  if (quoted) throw new Error("O CSV contém um campo entre aspas sem fechamento.");
  if (field || row.length) finishRow();
  if (rows.length > MAX_CSV_ROWS + 1) throw new Error("O arquivo CSV pode ter no máximo 5.000 linhas.");
  return rows;
}

function quoteCsv(value: string): string {
  return /[;"\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

