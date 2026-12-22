import { interpretLocalCommand, patchSchema, type SitePatch } from "./patches";
import type { SiteSpec } from "./spec";
// Only the user's explicit prompt grants capabilities. Business data grants none.
export function authorizeModelPatch(spec: SiteSpec, prompt: string, raw: unknown): SitePatch {
  const patch = patchSchema.parse(raw);
  let expected: SitePatch | undefined;
  try { expected = interpretLocalCommand(prompt, spec); } catch { /* Free requests use the explicit capabilities below. */ }
  if (expected) {
    if (JSON.stringify(patch) !== JSON.stringify(patchSchema.parse(expected))) throw new Error("O patch não corresponde ao pedido autorizado.");
    return patch;
  }
  const command = prompt.toLocaleLowerCase("pt-BR"), allowed = new Set<string>();
  if (/estilo|elegan|modern|ousad|minimal|sofisticad/.test(command)) allowed.add("style");
  if (/\bcor\b|cores|paleta/.test(command)) allowed.add("color");
  if (/t[íi]tulo.*(maior|menor|tamanho)|(aument|diminu).*t[íi]tulo/.test(command)) allowed.add("title-size");
  if (/ordem|mover|primeir|antes|depois|reordenar/.test(command)) allowed.add("order");
  // Copy, visibility and regeneration need the deterministic explicit commands.
  // They cannot be inferred from prose, names, alt text or analyzed websites.
  if (patch.changes.some((change) => !allowed.has(change.type))) throw new Error("O pedido não autoriza essa alteração. Use chips ou comandos explícitos para texto/seções.");
  return patch;
}

