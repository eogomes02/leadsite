// Minimal bounded protobuf wire reader; OSM schemas are documented in OSM_LOCAL.md.
export type Field = { wire: number; value: bigint | Uint8Array };
export class Proto {
  pos = 0;
  constructor(readonly bytes: Uint8Array) {}
  u64(): bigint {
    const start = this.pos; let n = 0, factor = 1;
    for (let i = 0; i < 10; i++) {
      const b = this.bytes[this.pos++];
      if (b === undefined || (i === 9 && b > 1)) throw new Error("Varint PBF truncado ou maior que 64 bits.");
      n += (b & 127) * factor;
      if (b < 128) {
        if (Number.isSafeInteger(n)) return BigInt(n);
        let exact = 0n; for (let j = start; j < this.pos; j++) exact |= BigInt(this.bytes[j]! & 127) << BigInt(7 * (j - start));
        return exact;
      }
      factor *= 128;
    }
    throw new Error("Varint PBF inválido.");
  }
  number(): number { const n = this.u64(); if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Inteiro PBF excede a faixa numérica."); return Number(n); }
  signed(): bigint { const n = this.u64(); return (n >> 1n) ^ -(n & 1n); }
  chunk(): Uint8Array { const length = this.number(), end = this.pos + length; if (end > this.bytes.length) throw new Error("Campo protobuf truncado."); const b = this.bytes.subarray(this.pos, end); this.pos = end; return b; }
  fields(): Map<number, Field[]> {
    const result = new Map<number, Field[]>(); let count = 0;
    while (this.pos < this.bytes.length) {
      if (++count > 1_000_000) throw new Error("Campos PBF excedem o limite.");
      const tag = this.number(), field = Math.floor(tag / 8), wire = tag % 8;
      if (!field || field > 536870911 || ![0, 1, 2, 5].includes(wire)) throw new Error("Wire type protobuf inválido.");
      if (wire === 1 || wire === 5) { this.pos += wire === 1 ? 8 : 4; if (this.pos > this.bytes.length) throw new Error("Campo protobuf truncado."); continue; }
      const value = wire === 0 ? this.u64() : this.chunk(); const fields = result.get(field) ?? [];
      fields.push({ wire, value }); result.set(field, fields);
    }
    return result;
  }
}
export function data(field: Field | undefined): Uint8Array {
  if (!field || field.wire !== 2 || !(field.value instanceof Uint8Array)) throw new Error("Campo binário PBF ausente ou inválido."); return field.value;
}
export function integer(field: Field | undefined, fallback?: bigint): bigint {
  if (!field && fallback !== undefined) return fallback;
  if (!field || field.wire !== 0 || typeof field.value !== "bigint") throw new Error("Inteiro PBF ausente ou inválido."); return field.value;
}
export function text(field: Field | undefined, limit = 65536): string {
  const bytes = data(field); if (bytes.length > limit) throw new Error("Texto PBF excede o limite."); return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}
export function packed(fields: Field[] | undefined, signed = false): bigint[] {
  const values: bigint[] = [];
  for (const field of fields ?? []) {
    if (values.length >= 200000) throw new Error("Lista PBF excede o limite.");
    if (field.wire === 0) { const n = integer(field); values.push(signed ? (n >> 1n) ^ -(n & 1n) : n); }
    else { const reader = new Proto(data(field)); while (reader.pos < reader.bytes.length) { if (values.length >= 200000) throw new Error("Lista PBF excede o limite."); values.push(signed ? reader.signed() : reader.u64()); } }
  }
  return values;
}
export function id(n: bigint): string { if (n <= 0n || n > 9223372036854775807n) throw new Error("ID OSM fora de int64 positivo."); return n.toString(); }
export function zig(n: bigint) { return (n >> 1n) ^ -(n & 1n); }
export function int64(n: bigint) { return BigInt.asIntN(64, n); }

