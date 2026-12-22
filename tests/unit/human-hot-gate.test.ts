import { expect,it } from "vitest";
import { scoreLead } from "../../lib/scoring/score-lead";
import { scoreQualifiedLead } from "../../lib/scoring/qualified-lead";
import type { ScoreLeadInput } from "../../lib/scoring/score-lead";
it("keeps technical vector 4 unchanged but never presents its automatic diagnosis as commercially hot",()=>{
 const input:ScoreLeadInput={category:"alimentos",website:"https://fixture.example",phone:"+551133331212",openingHours:"24h",analysis:{analyzedAt:123,status:"broken",websiteType:"site",signals:null,message:"Falha FICTÍCIA"}};
 const vector=scoreLead(input);expect(vector).toMatchObject({need:77,reach:50,opportunity:57,tier:"Quente"});
 const commercial=scoreQualifiedLead(input);expect(commercial).toMatchObject({need:77,reach:50,opportunity:57,tier:"Verificar"});
 expect(scoreQualifiedLead({...input,presenceReview:{state:"own_site",origin:"manual",reviewedAt:123,url:input.website!}}).tier).toBe("Quente");
 expect(scoreQualifiedLead({...input,presenceReview:{state:"unverified",origin:"manual",reviewedAt:123,url:null}}).tier).toBe("Verificar");
});

