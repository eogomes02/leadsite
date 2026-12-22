import type { GooglePlaceSummary } from "../providers/google/parser";
export function googleMapsLink(place: GooglePlaceSummary): string {
  if (place.mapsUrl) {
    try { const url=new URL(place.mapsUrl); if(url.protocol === "https:" && !url.port && !url.username && !url.password && ["www.google.com","maps.google.com","maps.app.goo.gl"].includes(url.hostname) && url.href.length <= 2048) return url.href; } catch { /* Use the official Maps URL syntax below. */ }
  }
  const url = new URL("https://www.google.com/maps/search/");
  url.searchParams.set("api","1");url.searchParams.set("query",place.name.slice(0,80));url.searchParams.set("query_place_id",place.id);
  if (url.href.length > 2048) url.searchParams.delete("query_place_id");
  return url.href;
}

