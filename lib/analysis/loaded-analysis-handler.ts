import { z } from "zod";
import { getDatabase, type AppDatabase } from "../db";
import { businessSchema } from "../crm/leads-handler";
import { reviewsFromDatabase, scoreBusiness } from "../crm/osm-presence";
import { scoreStoredLead, type ScoreRow } from "../scoring/stored-lead";
import { ApiError, errorResponse, parseJsonBody } from "../security/api";
import { consumeRateLimit } from "../security/rate-limit";
import { analyzeWebsite } from "./website-analyzer";
import { websiteAnalysisSchema } from "./types";
import { normalizeSafeUrl } from "../security/safe-fetch";
type Row = ScoreRow & { id:string; osm_ref:string };
export function createLoadedAnalysisHandler(deps:{database?:()=>Promise<AppDatabase>;analyze?:typeof analyzeWebsite}={}) {
 return async(request:Request)=>{
  try {
   const { business }=await parseJsonBody(request,z.object({business:businessSchema}).strict());
   if(!consumeRateLimit("loaded-site-analysis",{limit:300,windowMs:60_000}).allowed) throw new ApiError(429,"analysis_limit","Limite de análises atingido. Aguarde um minuto.");
   const db=await (deps.database ?? getDatabase)();
   const review=reviewsFromDatabase([business.osmRef],db.native)[business.osmRef] ?? null;
   const lead=db.native.prepare("SELECT * FROM leads WHERE osm_ref=?").get(business.osmRef) as Row|undefined;
   const website=lead?.website_raw ?? (review?.state === "own_site" ? review.url : null) ?? business.website;
   if(!website) throw new ApiError(400,"website_required","Informe uma URL de site próprio para analisar.");
   const url=normalizeSafeUrl(/^[a-z][a-z\d+.-]*:/i.test(website)?website:"https://"+website).href;
   const analysis=websiteAnalysisSchema.parse(await (deps.analyze ?? analyzeWebsite)({website:url},{signal:request.signal}));
   if(request.signal.aborted) throw new ApiError(499,"analysis_cancelled","Análise cancelada; resultado não gravado.");
   const current=reviewsFromDatabase([business.osmRef],db.native)[business.osmRef] ?? null;
   const currentLead=db.native.prepare("SELECT * FROM leads WHERE osm_ref=?").get(business.osmRef) as Row|undefined;
   if(JSON.stringify(current)!==JSON.stringify(review) || (currentLead?.website_raw ?? null)!==(lead?.website_raw ?? null)) throw new ApiError(409,"analysis_stale","A URL ou verificação mudou durante a análise. Analise novamente.");
   const score=currentLead ? scoreStoredLead({...currentLead,analysis_json:JSON.stringify(analysis)},current) : scoreBusiness({...business,website:url},current,analysis);
   db.native.transaction(()=>{
    db.native.prepare("INSERT INTO osm_site_analyses VALUES(?,?,?,?) ON CONFLICT(osm_ref) DO UPDATE SET website=excluded.website,analysis_json=excluded.analysis_json,analyzed_at=excluded.analyzed_at").run(business.osmRef,url,JSON.stringify(analysis),analysis.analyzedAt);
    if(currentLead) db.native.prepare("UPDATE leads SET analysis_json=?,need=?,reach=?,opportunity=?,tier=?,reasons_json=?,updated_at=? WHERE id=?").run(JSON.stringify(analysis),score.need,score.reach,score.opportunity,score.tier,JSON.stringify(score.reasons),Date.now(),currentLead.id);
   })();
   return Response.json({analysis,score},{headers:{"Cache-Control":"no-store"}});
  }catch(error){return error instanceof ApiError?errorResponse(error.status,error.code,error.message):errorResponse(500,"analysis_failed","Não foi possível concluir a análise do site.");}
 };
}

