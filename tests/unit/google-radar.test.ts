import { afterEach,expect,it,vi } from "vitest";
import { openDatabase, type AppDatabase } from "../../lib/db";
import { googleSettingsSchema, defaultGoogleSettings, saveGoogleSettings } from "../../lib/providers/google/settings";
import { issueGoogleConfirmation,googleUsage } from "../../lib/providers/google/budget";
import { GooglePlacesProvider } from "../../lib/providers/google/provider";
import { googleMapsLink } from "../../lib/client/google-maps-link";
let db:AppDatabase|undefined;
it("always offers an HTTPS Google Maps URL, encoding the result without persisting it",()=>{
 const place={source:"google" as const,id:"opaque-synthetic-id",name:"Nome FICTÍCIO & teste",mapsUrl:null,attributions:[]};
 const url=new URL(googleMapsLink(place));expect(url.hostname).toBe("www.google.com");expect(url.searchParams.get("api")).toBe("1");expect(url.searchParams.get("query_place_id")).toBe(place.id);expect(url.searchParams.get("query")).toBe(place.name);
 expect(new URL(googleMapsLink({...place,mapsUrl:"javascript:alert(1)"})).protocol).toBe("https:");
 expect(googleMapsLink({...place,mapsUrl:"https://maps.google.com/?cid=123"})).toBe("https://maps.google.com/?cid=123");
});
afterEach(()=>{db?.native.close();db=undefined;vi.unstubAllEnvs();vi.restoreAllMocks();});
it.each(["agency.example/terms","http://example.com/terms","https://localhost/terms","https://127.0.0.1/terms","https://user:pass@example.com/terms"])("requires explicit public HTTPS policies: %s",url=>{
 expect(googleSettingsSchema.safeParse({...defaultGoogleSettings,enabled:true,termsUrl:url,privacyUrl:"https://example.com/privacy"}).success).toBe(false);
});
it.each([401,403])("identifies upstream HTTP %s without echoing Google content or keys and counts one failed attempt",async status=>{
 vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST","places.googleapis.com");db=await openDatabase(":memory:");const secret=new Uint8Array(32).fill(4);
 await saveGoogleSettings({...defaultGoogleSettings,enabled:true,termsUrl:"https://example.com/terms",privacyUrl:"https://example.com/privacy"},"FICTITIOUS_KEY_RADAR_DO_NOT_USE_123456789",false,db,secret);
 const query="FICTITIOUS_QUERY_DO_NOT_STORE",token=issueGoogleConfirmation(db,query,"session").token;
 const fetchImpl=vi.fn(async()=>new Response(JSON.stringify({error:{status:"PERMISSION_DENIED",message:"GOOGLE_RAW_SECRET_SENTINEL"}}),{status}));
 await expect(new GooglePlacesProvider({database:db,secret,fetchImpl}).searchBusinesses({query,confirmationToken:token,sessionId:"session"})).rejects.toThrow(`HTTP ${status}`);
 expect(fetchImpl).toHaveBeenCalledTimes(1);expect(googleUsage(db)).toMatchObject({dayUsed:1,monthUsed:1});
 const tables=db.native.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as {name:string}[];
 const dump=JSON.stringify(tables.map(({name})=>db!.native.prepare('SELECT * FROM "'+name.replaceAll('"','""')+'"').all()));
 expect(dump).not.toContain(query);expect(dump).not.toContain("GOOGLE_RAW_SECRET_SENTINEL");
});
it("does not persist Google names, identifiers, URLs, attribution or the query in any database table",async()=>{
 vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST","places.googleapis.com");db=await openDatabase(":memory:");const secret=new Uint8Array(32).fill(4);
 await saveGoogleSettings({...defaultGoogleSettings,enabled:true,termsUrl:"https://example.com/terms",privacyUrl:"https://example.com/privacy"},"FICTITIOUS_KEY_RADAR_DO_NOT_USE_123456789",false,db,secret);
 const query="FICTITIOUS_QUERY_NOT_PERSISTED",token=issueGoogleConfirmation(db,query,"session").token;
 const payload={places:[{id:"GOOGLE_ID_SENTINEL_98765",displayName:{text:"GOOGLE_NAME_SENTINEL_98765"},googleMapsUri:"https://maps.google.com/?cid=9876543210",attributions:[{provider:"GOOGLE_ATTR_SENTINEL"}]}]};
 const log=vi.spyOn(console,"log"),warn=vi.spyOn(console,"warn"),error=vi.spyOn(console,"error");
 const items=await new GooglePlacesProvider({database:db,secret,fetchImpl:async()=>new Response(JSON.stringify(payload))}).searchBusinesses({query,confirmationToken:token,sessionId:"session"});expect(items).toHaveLength(1);
 const tables=db.native.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as {name:string}[];
 const dump=JSON.stringify(tables.map(({name})=>db!.native.prepare('SELECT * FROM "'+name.replaceAll('"','""')+'"').all()));
 for(const value of [query,"GOOGLE_ID_SENTINEL_98765","GOOGLE_NAME_SENTINEL_98765","GOOGLE_ATTR_SENTINEL","9876543210"]){expect(dump).not.toContain(value);expect(JSON.stringify([log.mock.calls,warn.mock.calls,error.mock.calls])).not.toContain(value);}
});

