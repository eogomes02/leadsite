import { open } from "node:fs/promises";
import { inflateSync } from "node:zlib";
import { Proto, data, integer, text } from "./protobuf";
import { primitives, type Entity, type ParseOptions } from "./primitives";
export type PbfBlock = { offset: number; nextOffset: number; timestamp?: number; entities: Entity[]; counts: { node: number; way: number; relation: number }; kinds: number };
export async function* readPbf(file: string, options: ParseOptions & { start?: number; offsets?: number[]; signal?: AbortSignal } = {}): AsyncGenerator<PbfBlock> {
  const fd = await open(file, "r"), size = (await fd.stat()).size; let offset = options.start ?? 0;
  async function exact(length: number) {
    if (offset + length > size) throw new Error("PBF truncado.");
    const bytes = Buffer.allocUnsafe(length); let read = 0;
    while (read < length) { const result = await fd.read(bytes, read, length - read, offset + read); if (!result.bytesRead) throw new Error("PBF truncado."); read += result.bytesRead; }
    offset += length; return bytes;
  }
  const offsets = options.offsets?.[Symbol.iterator](); let first = offset === 0;
  try {
    if (!size) throw new Error("PBF vazio.");
    while (offset < size) {
      options.signal?.throwIfAborted();
      if (offsets) { const next = offsets.next(); if (next.done) break; offset = next.value; first = offset === 0; }
      const start = offset, headerLength = (await exact(4)).readUInt32BE();
      if (headerLength <= 0 || headerLength >= 65536) throw new Error("Cabeçalho PBF excede o limite.");
      const header = new Proto(await exact(headerLength)).fields(), kind = text(header.get(1)?.[0], 32), length = Number(integer(header.get(3)?.[0]));
      if (length <= 0 || length >= 32 * 1024 ** 2) throw new Error("Blob PBF excede o limite.");
      if ((first && kind !== "OSMHeader") || (!first && kind !== "OSMData")) throw new Error("Sequência PBF inválida.");
      const blob = new Proto(await exact(length)).fields(), rawSize = Number(integer(blob.get(2)?.[0], 0n));
      const encodings = [1, 3, 4, 5, 6, 7].filter((key) => blob.has(key));
      if (encodings.length !== 1 || ![1, 3].includes(encodings[0]!) || rawSize < 0 || rawSize >= 32 * 1024 ** 2) throw new Error("Compressão/tamanho PBF inválido.");
      const raw = blob.has(1) ? data(blob.get(1)?.[0]) : inflateSync(data(blob.get(3)?.[0]), { maxOutputLength: 32 * 1024 ** 2 - 1 });
      if (raw.length >= 32 * 1024 ** 2 || (blob.has(3) && (!rawSize || rawSize !== raw.length))) throw new Error("Comprimento descomprimido PBF divergente.");
      if (first) {
        const h = new Proto(raw).fields(), features = (h.get(4) ?? []).map((f) => text(f));
        if (!features.includes("OsmSchema-V0.6") || features.some((f) => !["OsmSchema-V0.6", "DenseNodes"].includes(f))) throw new Error("Recurso PBF obrigatório não suportado.");
        first = false; yield { offset: start, nextOffset: offset, timestamp: Number(integer(h.get(32)?.[0], 0n)), entities: [], counts: { node: 0, way: 0, relation: 0 }, kinds: 0 };
      } else yield { offset: start, nextOffset: offset, ...primitives(raw, options) };
    }
  } finally { await fd.close(); }
}

