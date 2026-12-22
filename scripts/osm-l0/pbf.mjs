// Experimental L0 adapter only. Never imported by the application.
import { openSync, readSync, closeSync } from "node:fs";
import { inflateSync } from "node:zlib";
import Pbf from "pbf";
import { parse } from "osm-pbf-parser-node";
import { Blob, BlobHeader } from "osm-pbf-parser-node/proto/fileformat.js";
import { HeaderBlock } from "osm-pbf-parser-node/proto/osmformat.js";

const MAX_BLOCK = 32 * 1024 * 1024;
export function safeId(value) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error("O parser perdeu a faixa segura de ID; importação recusada.");
  return String(value);
}
export function* readPbf(file, signal) {
  const fd = openSync(file, "r"); let first = true, offset = 0;
  function exact(length, eof = false) {
    const buffer = Buffer.allocUnsafe(length); let count = 0;
    while (count < length) {
      const got = readSync(fd, buffer, count, length - count, null);
      if (!got) { if (eof && count === 0) return null; throw new Error("PBF truncado."); }
      count += got;
    }
    offset += length; return buffer;
  }
  try {
    while (true) {
      signal?.throwIfAborted();
      const size = exact(4, true); if (!size) break;
      const headerLength = size.readUInt32BE();
      if (!headerLength || headerLength >= 65536) throw new Error("Cabeçalho PBF excede o limite.");
      const header = BlobHeader.read(new Pbf(exact(headerLength)));
      if (!Number.isInteger(header.datasize) || header.datasize <= 0 || header.datasize > MAX_BLOCK) throw new Error("Bloco PBF excede o limite.");
      if (first ? header.type !== "OSMHeader" : header.type !== "OSMData") throw new Error("Sequência PBF inválida.");
      const blob = Blob.read(new Pbf(exact(header.datasize)));
      if (blob.raw_size < 0 || blob.raw_size > MAX_BLOCK) throw new Error("Bloco descomprimido excede o limite.");
      const raw = blob.data === "raw" ? blob.raw : blob.data === "zlib_data" ? inflateSync(blob.zlib_data, { maxOutputLength: MAX_BLOCK }) : null;
      if (!raw || raw.length > MAX_BLOCK || (blob.raw_size && raw.length !== blob.raw_size)) throw new Error("Compressão ou tamanho PBF inválido.");
      if (first) {
        const metadata = HeaderBlock.read(new Pbf(raw));
        if (metadata.required_features.some((feature) => !["OsmSchema-V0.6", "DenseNodes"].includes(feature))) throw new Error("Recurso PBF obrigatório não suportado.");
        first = false; yield { metadata, objects: [], offset }; continue;
      }
      const objects = parse(raw, { withTags: true, withInfo: false });
      for (const item of objects) {
        safeId(item.id);
        if (item.type === "node" && (!Number.isFinite(item.lat) || !Number.isFinite(item.lon) || Math.abs(item.lat) > 90 || Math.abs(item.lon) > 180)) throw new Error("Coordenadas PBF inválidas.");
        if ((item.refs?.length ?? item.members?.length ?? 0) > 200000) throw new Error("Referências PBF excedem o limite.");
        for (const ref of item.refs ?? []) safeId(ref);
        for (const member of item.members ?? []) { safeId(member.ref); if (!["node", "way", "relation"].includes(member.type)) throw new Error("Membro PBF inválido."); }
      }
      yield { metadata: null, objects, offset };
    }
    if (first) throw new Error("PBF vazio.");
  } finally { closeSync(fd); }
}

