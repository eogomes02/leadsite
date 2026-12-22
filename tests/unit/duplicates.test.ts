import { expect, it } from "vitest";
import { possibleDuplicates } from "../../lib/scoring/duplicates";
it("flags nearby normalized equal names across node/way/relation, without changing or merging data", () => {
  const a = { osmRef: "node/9007199254740993", name: "Café FICTÍCIO", latitude: -22.97, longitude: -43.18, phone: "+5521912345678", street: "Rua fictícia", houseNumber: "1" };
  const b = { ...a, osmRef: "way/9223372036854775807", name: "CAFE ficticio", latitude: -22.9701, phone: "(21) 91234-5678" }, c = { ...a, osmRef: "relation/3", latitude: -22.971 };
  const items = [a, b, c], before = JSON.stringify(items), flags = possibleDuplicates(items);
  expect(flags[a.osmRef]).toHaveLength(1); expect(flags[a.osmRef]![0]!.reasons).toContain("Mesmo telefone informado");
  expect(flags[b.osmRef]![0]!.reasons).toContain("Mesmo endereço informado"); expect(flags[c.osmRef]).toBeUndefined();
  expect(JSON.stringify(items)).toBe(before); expect(possibleDuplicates([a, { ...b, name: "Outra unidade" }])).toEqual({});
  expect(possibleDuplicates([a, { ...a }])).toEqual({});
});

