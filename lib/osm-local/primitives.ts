import { Proto, data, id, integer, int64, packed, text, zig, type Field } from "./protobuf";
export type Member = { type: "node" | "way" | "relation"; ref: string; role: string };
export type Entity = { type: "node" | "way" | "relation"; id: string; tags: Record<string, string>; lat?: number; lon?: number; refs?: string[]; members?: Member[] };
export type ParseOptions = { nodes?: "all" | "tagged" | "none"; neededNodes?: Set<string> };
type Fields = Map<number, Field[]>;
const emptyTags: Record<string, string> = Object.freeze(Object.create(null) as Record<string, string>);
export function primitives(raw: Uint8Array, options: ParseOptions) {
  const block = new Proto(raw).fields(), table = new Proto(data(block.get(1)?.[0])).fields();
  const strings = (table.get(1) ?? []).map((f) => text(f));
  if (strings[0] !== "" || strings.length > 1_000_000) throw new Error("Tabela de strings PBF inválida.");
  const string = (n: bigint) => { const s = strings[Number(n)]; if (n < 0n || n >= BigInt(strings.length) || s === undefined) throw new Error("Índice de string PBF inválido."); return s; };
  const granularity = Number(integer(block.get(17)?.[0], 100n)), latOffset = Number(int64(integer(block.get(19)?.[0], 0n))), lonOffset = Number(int64(integer(block.get(20)?.[0], 0n)));
  if (!Number.isInteger(granularity) || granularity < 1 || granularity > 1e9 || Math.abs(latOffset) > 90e9 || Math.abs(lonOffset) > 180e9) throw new Error("Granularidade/offset PBF inválido.");
  const coordinate = (n: bigint, offset: number, max: number) => { const nano = Number(n) * granularity + offset; if (!Number.isSafeInteger(nano) || Math.abs(nano) > max * 1e9) throw new Error("Coordenada PBF inválida."); return nano / 1e9; };
  function tags(keys: bigint[], values: bigint[]) {
    if (keys.length !== values.length || keys.length > 1024) throw new Error("Tags PBF desbalanceadas ou excessivas.");
    if (!keys.length) return emptyTags;
    const result: Record<string, string> = Object.create(null);
    for (let i = 0; i < keys.length; i++) { const key = string(keys[i]!), value = string(values[i]!); if (!key || key.length > 255 || Object.hasOwn(result, key)) throw new Error("Tag PBF inválida ou duplicada."); result[key] = value; }
    return result;
  }
  const entities: Entity[] = [], counts = { node: 0, way: 0, relation: 0 }; let kinds = 0;
  function node(nodeId: bigint, lat: bigint, lon: bigint, labels: Record<string, string>) {
    if (nodeId <= 0n || nodeId > 9223372036854775807n) throw new Error("ID OSM fora de int64 positivo.");
    const latitude = coordinate(lat, latOffset, 90), longitude = coordinate(lon, lonOffset, 180); counts.node++; kinds |= 1;
    if (options.nodes === "none" || (!options.neededNodes && options.nodes !== "all" && labels === emptyTags)) return;
    const ref = nodeId.toString(); if (options.neededNodes && !options.neededNodes.has(ref)) return;
    entities.push({ type: "node", id: ref, lat: latitude, lon: longitude, tags: labels });
  }
  function dense(fields: Fields) {
    const ids = packed(fields.get(1), true), lats = packed(fields.get(8), true), lons = packed(fields.get(9), true), kv = packed(fields.get(10));
    if (!ids.length || ids.length !== lats.length || ids.length !== lons.length) throw new Error("DenseNodes PBF desbalanceados.");
    let ref = 0n, lat = 0n, lon = 0n, at = 0;
    for (let i = 0; i < ids.length; i++) {
      let labels = emptyTags;
      if (kv.length && kv[at] === 0n) at++;
      else if (kv.length) {
        const keys: bigint[] = [], values: bigint[] = [];
        while (true) {
          const key = kv[at++]; if (key === undefined) throw new Error("Tags dense sem terminador."); if (key === 0n) break;
          const value = kv[at++]; if (value === undefined || keys.length >= 1024) throw new Error("Tags dense inválidas."); keys.push(key); values.push(value);
        }
        labels = tags(keys, values);
      }
      ref += ids[i]!; lat += lats[i]!; lon += lons[i]!; node(ref, lat, lon, labels);
    }
    if (at !== kv.length) throw new Error("Tags dense excedentes.");
  }
  for (const g of block.get(2) ?? []) {
    const group = new Proto(data(g)).fields();
    if (group.has(5)) throw new Error("Changesets não são aceitos em snapshot PBF.");
    for (const n of group.get(1) ?? []) { const f = new Proto(data(n)).fields(); node(zig(integer(f.get(1)?.[0])), zig(integer(f.get(8)?.[0])), zig(integer(f.get(9)?.[0])), tags(packed(f.get(2)), packed(f.get(3)))); }
    for (const d of group.get(2) ?? []) dense(new Proto(data(d)).fields());
    for (const w of group.get(3) ?? []) {
      const f = new Proto(data(w)).fields(); let ref = 0n; const refs = packed(f.get(8), true).map((delta) => id(ref += delta));
      entities.push({ type: "way", id: id(integer(f.get(1)?.[0])), tags: tags(packed(f.get(2)), packed(f.get(3))), refs }); counts.way++; kinds |= 2;
    }
    for (const r of group.get(4) ?? []) {
      const f = new Proto(data(r)).fields(), refs = packed(f.get(9), true), types = packed(f.get(10)), roles = packed(f.get(8));
      if (refs.length !== types.length || refs.length !== roles.length) throw new Error("Membros da relation PBF desbalanceados.");
      let ref = 0n;
      const members = refs.map((delta, i): Member => { const type = (["node", "way", "relation"] as const)[Number(types[i])]; if (!type || types[i]! > 2n) throw new Error("Tipo de membro PBF inválido."); return { type, ref: id(ref += delta), role: string(roles[i]!) }; });
      entities.push({ type: "relation", id: id(integer(f.get(1)?.[0])), tags: tags(packed(f.get(2)), packed(f.get(3))), members }); counts.relation++; kinds |= 4;
    }
  }
  return { entities, counts, kinds };
}

