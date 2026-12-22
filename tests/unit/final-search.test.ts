import { expect, it } from "vitest";
import { probablePublicBody } from "../../lib/scoring/public-body";
import { scoreLead } from "../../lib/scoring/score-lead";
import { mapConcurrent } from "../../lib/client/concurrent-work";
it("flags probable public bodies from public tags and bounded Portuguese names without declaring certainty", () => {
 expect(probablePublicBody("Clínica da Família FICTÍCIA", {})).toBe(true);
 expect(probablePublicBody("Negócio", { "operator:type": "government" })).toBe(true);
 expect(probablePublicBody("Negócio", { ownership: "public" })).toBe(true);
 for (const name of ["UPA Central", "Posto de Saúde Azul", "Escola Municipal Verde", "Delegacia 1", "CRAS Centro"]) expect(probablePublicBody(name, {})).toBe(true);
 for (const name of ["Ocupação Criativa", "Clínica Privada", "Grupo CRASA"]) expect(probablePublicBody(name, {})).toBe(false);
});
it("never heats a business not found during the manual check", () => {
 const score = scoreLead({ category: "restaurante", presenceReview: { state: "not_found", reviewedAt: 123, origin: "manual", url: null } });
 expect(score.tier).toBe("Verificar"); expect(score.need).toBe(10);
});
it("runs at most four analyses and stops taking work after cancellation", async () => {
 let active=0, peak=0, started=0; const c=new AbortController();
 await mapConcurrent(Array.from({length:12},(_,i)=>i),4,async()=>{ started++; peak=Math.max(peak,++active); await new Promise(r=>setTimeout(r,5)); if(started>=4)c.abort(); active--; },c.signal);
 expect(peak).toBe(4); expect(started).toBe(4);
});

