import { afterEach, expect, it } from "vitest";
import { openDatabase, type AppDatabase } from "../../lib/db";
import { createLoadedAnalysisHandler } from "../../lib/analysis/loaded-analysis-handler";
import { fixtureBusiness } from "../helpers/triage-business";
let db: AppDatabase; afterEach(()=>db?.native.close());
const healthy = { analyzedAt:123, websiteType:"site" as const,status:"reachable" as const,message:"Fixture",signals:{https:true,viewport:true,slow:false,outdated:false,weakMeta:false,noContactCta:false} };
it("analyses temporary businesses without creating CRM leads and persists only completed responses", async()=>{
 db=await openDatabase(":memory:"); const handler=createLoadedAnalysisHandler({ database:async()=>db, analyze:async()=>healthy });
 const response=await handler(new Request("http://127.0.0.1/api/osm-local/analyze",{method:"POST",body:JSON.stringify({business:{...fixtureBusiness,website:"https://fixture.example.test"}})}));
 expect(response.status).toBe(200);expect((await response.json()).score.tier).toBe("Frio");
 expect(db.native.prepare("SELECT count(*) n FROM leads").get()).toEqual({n:0});expect(db.native.prepare("SELECT count(*) n FROM osm_site_analyses").get()).toEqual({n:1});
});
it("does not commit an analysis cancelled while HTTP was running",async()=>{
 db=await openDatabase(":memory:");const c=new AbortController();
 const handler=createLoadedAnalysisHandler({database:async()=>db,analyze:async()=>{c.abort();return healthy;}});
 const response=await handler(new Request("http://127.0.0.1/api/osm-local/analyze",{method:"POST",signal:c.signal,body:JSON.stringify({business:{...fixtureBusiness,website:"https://fixture.example.test"}})}));
 expect(response.status).toBe(499);expect(db.native.prepare("SELECT count(*) n FROM osm_site_analyses").get()).toEqual({n:0});
});

it("undo restores the prior observation as a new event and rejects an obsolete version",async()=>{
 db=await openDatabase(":memory:");const {createPresenceHandler}=await import("../../lib/crm/presence-handler");const handler=createPresenceHandler(async()=>db);
 const post=(body:unknown)=>handler(new Request("http://127.0.0.1/api/osm-local/presence",{method:"POST",body:JSON.stringify({business:fixtureBusiness,...body as object})}));
 await post({state:"not_identified"});const second=await(await post({state:"social_only"})).json();
 const undo=await post({undo:true,expectedReviewedAt:second.presenceReview.reviewedAt});expect(undo.status).toBe(200);expect((await undo.json()).presenceReview.state).toBe("not_identified");
 expect((await post({undo:true,expectedReviewedAt:second.presenceReview.reviewedAt})).status).toBe(409);
 expect(db.native.prepare("SELECT count(*) n FROM presence_review_events").get()).toEqual({n:3});
});

