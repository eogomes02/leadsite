import { haversineDistance } from "@/lib/providers/osm/overpass-parser";
import { parsePhoneNumberFromString } from "libphonenumber-js";
export type DuplicateCandidate = { osmRef: string; distanceM: number; reasons: string[] };
type Candidate = { osmRef: string; name: string; latitude: number; longitude: number; phone: string | null; street: string | null; houseNumber: string | null };
function name(value: string) { return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").replace(/[^\p{L}\p{N}]+/gu, " ").trim(); }
function phone(value: string | null) { try { const p = parsePhoneNumberFromString(value ?? "", "BR"); return p?.isValid() ? p.number : null; } catch { return null; } }
export function possibleDuplicates(items: Candidate[]): Record<string, DuplicateCandidate[]> {
  const result: Record<string, DuplicateCandidate[]> = {}, names = items.map((v) => name(v.name));
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const a = items[i]!, b = items[j]!;
    if (a.osmRef === b.osmRef || !names[i] || names[i] !== names[j]) continue;
    const distanceM = haversineDistance(a.latitude, a.longitude, b.latitude, b.longitude); if (distanceM > 25) continue;
    const reasons = ["Mesmo nome normalizado", "Pontos a até 25 m"], aPhone = phone(a.phone), bPhone = phone(b.phone);
    if (aPhone && aPhone === bPhone) reasons.push("Mesmo telefone informado");
    if (a.street && a.houseNumber && a.street === b.street && a.houseNumber === b.houseNumber) reasons.push("Mesmo endereço informado");
    (result[a.osmRef] ??= []).push({ osmRef: b.osmRef, distanceM, reasons }); (result[b.osmRef] ??= []).push({ osmRef: a.osmRef, distanceM, reasons });
  }
  return result;
}

