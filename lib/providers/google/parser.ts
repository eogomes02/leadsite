import { z } from "zod";
import { normalizeSafeUrl } from "@/lib/security/safe-fetch";

export type GooglePlaceSummary = { source: "google"; id: string; name: string; mapsUrl: string | null; attributions: { name: string; uri: string | null }[] };
const responseSchema = z.object({ places: z.array(z.object({
  id: z.string().min(1).max(512), displayName: z.object({ text: z.string().min(1).max(1000) }),
  googleMapsUri: z.string().max(4000).optional(), attributions: z.array(z.object({ provider: z.string().max(1000).optional(), providerUri: z.string().max(4000).optional() })).max(100).optional(),
})).max(20).default([]) });
function attributionUrl(value: string | undefined) {
  try { return normalizeSafeUrl(value ?? "").href; } catch { return null; }
}
export function parseGooglePlaces(value: unknown): GooglePlaceSummary[] {
  return responseSchema.parse(value).places.map((place) => {
    let mapsUrl = attributionUrl(place.googleMapsUri);
    if (mapsUrl && !["www.google.com", "maps.google.com", "maps.app.goo.gl"].includes(new URL(mapsUrl).hostname)) mapsUrl = null;
    return { source: "google", id: place.id, name: place.displayName.text, mapsUrl, attributions: (place.attributions ?? []).map((attribution) => ({ name: attribution.provider ?? "Provedor de dados", uri: attributionUrl(attribution.providerUri) })) };
  });
}

