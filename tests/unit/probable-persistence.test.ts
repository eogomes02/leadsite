import { expect, it } from "vitest";
import { openDatabase } from "../../lib/db";
import { observeProbables, probableConfirmationSummary } from "../../lib/crm/probable-verification";
import { createPresenceHandler } from "../../lib/crm/presence-handler";
import { createLeadCollectionHandlers } from "../../lib/crm/leads-handler";
import { createLeadDetailGetHandler } from "../../lib/crm/lead-detail-handler";
import { fixtureBusiness } from "../helpers/triage-business";
import { applyMigrations } from "../../lib/db/migrate";
import { createLeadDeleteHandler } from "../../lib/crm/lead-delete-handler";
import { createSearchHandler } from "../../lib/providers/osm/search-handler";
import { readSavedLeadScores, readPresenceReviews } from "../../lib/crm/osm-presence";
import { isProbable } from "../../lib/scoring/probable";
const candidate = { ...fixtureBusiness, name:"Restaurante FICTÍCIO Aurora",phone:"+5521999991234" };
const request = (body:unknown) => new Request("http://127.0.0.1/api/test",{method:"POST",body:JSON.stringify(body)});
it("excludes a conflicting review of an unsaved candidate from the confirmation rate",async()=>{
 const db=await openDatabase(":memory:");try{
  await observeProbables([candidate],new AbortController().signal,db,100);
  const review=createPresenceHandler(async()=>db);
  const response=await review(request({business:{...candidate,website:"https://example.com"},state:"not_identified"}));
  expect((await response.json()).score).toMatchObject({tier:"Verificar",reasons:expect.arrayContaining(["Conflito entre URL informada e verificação manual"])});
  expect(probableConfirmationSummary(db)).toMatchObject({total:1,evaluated:0,noSiteIdentified:0,inconclusive:1,rate:null});
  expect(db.native.prepare("SELECT count(*) n FROM leads").get()).toEqual({n:0});
  await review(request({business:{...candidate,website:"https://example.com"},state:"own_site",url:"https://example.com"}));
  expect(probableConfirmationSummary(db)).toMatchObject({evaluated:1,ownSite:1,noSiteIdentified:0,rate:0});
  // Undo recomputes the negative observation against the retained source URL.
  const current=db.native.prepare("SELECT reviewed_at FROM presence_reviews").get() as {reviewed_at:number};
  await review(request({business:{...candidate,website:"https://example.com"},undo:true,expectedReviewedAt:current.reviewed_at}));
  expect(probableConfirmationSummary(db)).toMatchObject({evaluated:0,inconclusive:1,rate:null});
 }finally{db.native.close();}
});
it("does not badge a result as probable when its missing catalog social is already known in CRM",async()=>{
 const db=await openDatabase(":memory:");try{
  const saved=createLeadCollectionHandlers({getDatabase:async()=>db});
  expect((await saved.POST(request({items:[{...candidate,facebook:"https://facebook.com/fictional-business"}]}))).ok).toBe(true);
  const handler=createSearchHandler({
   createProvider:()=>({id:"osm",geocode:async()=>[],searchBusinesses:async()=>[candidate]}),
   readPresence:async()=>({}),readAnalyses:async()=>({}),readCache:async()=>null,
   readSavedScores:refs=>readSavedLeadScores(refs,db),observeProbables:(items,signal)=>observeProbables(items,signal,db,100),
  });
  const result=await(await handler(request({lat:-22.97,lon:-43.18}))).json();
  expect(result.items).toHaveLength(1);expect(result.items[0].facebook).toBeNull();
  expect(isProbable(result.items[0])).toBe(false);expect(probableConfirmationSummary(db).total).toBe(0);
 }finally{db.native.close();}
});
it("retains a newly reported catalog website when reviewing a saved candidate so a conflict cannot become hot",async()=>{
 const db=await openDatabase(":memory:");try{
  await observeProbables([candidate],new AbortController().signal,db,100);
  const saved=await(await createLeadCollectionHandlers({getDatabase:async()=>db}).POST(request({items:[candidate]}))).json();
  const review=await createPresenceHandler(async()=>db)(request({business:{...candidate,website:"https://example.com"},state:"not_identified"}));
  expect((await review.json()).score).toMatchObject({tier:"Verificar"});
  const detail=await(await createLeadDetailGetHandler({getDatabase:async()=>db})(request({}),{params:Promise.resolve({id:saved.items[0].id})})).json();
  expect(detail.lead).toMatchObject({tier:"Verificar",website:"https://example.com"});
  expect(probableConfirmationSummary(db)).toMatchObject({evaluated:0,inconclusive:1,rate:null});
  const before=db.native.prepare("SELECT payload_json FROM lead_events WHERE kind='website_confirmation'").get() as {payload_json:string};
  expect(JSON.parse(before.payload_json)).toMatchObject({previousWebsite:null,catalogWebsite:"https://example.com"});
  // Old events without review context are not invented as negative confirmations.
  db.native.exec("UPDATE presence_review_events SET website_conflict=NULL; UPDATE leads SET website_raw=NULL");
  expect(probableConfirmationSummary(db)).toMatchObject({evaluated:0,inconclusive:1,rate:null});
 }finally{db.native.close();}
});
it("keeps a discovered URL after undo, a new search and an explicit save of a temporary candidate",async()=>{
 const db=await openDatabase(":memory:");try{
  await observeProbables([candidate],new AbortController().signal,db,100);const review=createPresenceHandler(async()=>db);
  await review(request({business:candidate,state:"not_identified"}));
  const positive=await(await review(request({business:candidate,state:"own_site",url:"https://example.com"}))).json();
  const undone=await(await review(request({business:candidate,undo:true,expectedReviewedAt:positive.presenceReview.reviewedAt}))).json();
  expect(undone.score.tier).toBe("Verificar");expect(undone.knownWebsite).toBe("https://example.com/");
  expect(probableConfirmationSummary(db)).toMatchObject({evaluated:0,inconclusive:1,rate:null});
  const facts=await readSavedLeadScores([candidate.osmRef],db);expect(facts[candidate.osmRef]?.knownWebsite).toBe("https://example.com/");
  const handler=createSearchHandler({createProvider:()=>({id:"osm",geocode:async()=>[],searchBusinesses:async()=>[candidate]}),readPresence:refs=>readPresenceReviews(refs,db),readAnalyses:async()=>({}),readCache:async()=>null,readSavedScores:refs=>readSavedLeadScores(refs,db)});
  const nextSearch=await(await handler(request({lat:-22.97,lon:-43.18}))).json();
  expect(nextSearch.items[0]).toMatchObject({website:null,knownWebsite:"https://example.com/",tier:"Verificar"});expect(isProbable(nextSearch.items[0])).toBe(false);
  const saved=await(await createLeadCollectionHandlers({getDatabase:async()=>db}).POST(request({items:[candidate]}))).json();
  const detail=await(await createLeadDetailGetHandler({getDatabase:async()=>db})(request({}),{params:Promise.resolve({id:saved.items[0].id})})).json();
  expect(detail.lead).toMatchObject({tier:"Verificar",website:"https://example.com/"});
 }finally{db.native.close();}
});
it("records prospective candidates once, without creating CRM leads; marks an explicit save as pending", async()=>{
 const db=await openDatabase(":memory:");try{
  const signal=new AbortController().signal;
  await observeProbables([candidate],signal,db,100);await observeProbables([candidate],signal,db,200);
  expect(db.native.prepare("SELECT count(*) n FROM leads").get()).toEqual({n:0});
  expect(probableConfirmationSummary(db)).toMatchObject({total:1,evaluated:0,rate:null,pending:1});
  const handlers=createLeadCollectionHandlers({getDatabase:async()=>db});
  const saved=await(await handlers.POST(request({items:[candidate]}))).json();
  const detail=await(await createLeadDetailGetHandler({getDatabase:async()=>db})(request({}),{params:Promise.resolve({id:saved.items[0].id})})).json();
  expect(detail.lead).toMatchObject({status:"novo",tier:"Não analisado",probableVerification:{selectedAt:100}});
  const list=await(await handlers.GET(new Request("http://127.0.0.1/api/leads"))).json();
  expect(list.items[0].probableVerification).toEqual({selectedAt:100});
  expect((await handlers.POST(request({items:[{...candidate,probableVerification:{selectedAt:1}}]}))).status).toBe(400);
  expect((await createLeadDeleteHandler({getDatabase:async()=>db})(request({}),{params:Promise.resolve({id:saved.items[0].id})})).status).toBe(200);
  expect(probableConfirmationSummary(db).total).toBe(0);
 }finally{db.native.close();}
});
it("migrates only unverified hot labels while preserving numeric vectors, CRM facts and confirmed labels",async()=>{
 const db=await openDatabase(":memory:");try{
  const handlers=createLeadCollectionHandlers({getDatabase:async()=>db});
  const other={...candidate,osmRef:"way/788"};
  const saved=await(await handlers.POST(request({items:[candidate,other]}))).json();
  await createPresenceHandler(async()=>db)(request({business:other,state:"not_identified"}));
  db.native.prepare("UPDATE leads SET tier='Quente',need=77,reach=50,opportunity=57,notes='keep',updated_at=123 WHERE id=?").run(saved.items[0].id);
  db.native.exec("DROP TABLE probable_verifications; DELETE FROM _schema_migrations WHERE name='0008_probable_verification.sql'");
  await applyMigrations(db.native,{databasePath:":memory:",dataDirectory:process.cwd(),rootDirectory:process.cwd()});
  expect(db.native.prepare("SELECT tier,need,reach,opportunity,notes,updated_at FROM leads WHERE id=?").get(saved.items[0].id)).toEqual({tier:"Verificar",need:77,reach:50,opportunity:57,notes:"keep",updated_at:123});
  expect(db.native.prepare("SELECT tier FROM leads WHERE id=?").get(saved.items[1].id)).toEqual({tier:"Quente"});
 }finally{db.native.close();}
});
it("uses only subsequent conclusive manual reviews, includes unsaved candidates, and reverses an undone review",async()=>{
 const db=await openDatabase(":memory:");try{
  const items=[1,2,3,4].map(n=>({...candidate,osmRef:`node/${900+n}`}));
  await observeProbables(items,new AbortController().signal,db,100);
  const review=createPresenceHandler(async()=>db);
  for(const [index,state] of ["not_identified","social_only","own_site","not_found"].entries()) expect((await review(request({business:items[index],state}))).status).toBe(200);
  expect(probableConfirmationSummary(db)).toEqual({total:4,evaluated:3,noSiteIdentified:2,ownSite:1,socialOnly:1,inconclusive:1,pending:1,rate:67});
  await review(request({business:items[0],state:"unverified"}));
  expect(probableConfirmationSummary(db)).toMatchObject({evaluated:2,noSiteIdentified:1,rate:50,pending:2});
  const late={...candidate,osmRef:"way/999"};await review(request({business:late,state:"not_identified"}));
  await observeProbables([late],new AbortController().signal,db,100);
  expect(probableConfirmationSummary(db).total).toBe(4);
  const abort=new AbortController();abort.abort();await expect(observeProbables([{...candidate,osmRef:"way/998"}],abort.signal,db)).rejects.toThrow();
  expect(probableConfirmationSummary(db).total).toBe(4);
 }finally{db.native.close();}
});

