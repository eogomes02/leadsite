import { probablePublicBody } from "../../scoring/public-body";
import { z } from "zod";
import type { CategoryId, RawBusiness } from "../contracts";
import { classifyOsmCategory } from "./categories";

const coordinateSchema = z.number().finite();
const elementSchema = z.object({
  type: z.enum(["node", "way", "relation"]),
  id: z.number().int().nonnegative(),
  lat: coordinateSchema.optional(),
  lon: coordinateSchema.optional(),
  center: z.object({ lat: coordinateSchema, lon: coordinateSchema }).optional(),
  tags: z.record(z.string(), z.string()).optional(),
}).passthrough();
const responseSchema = z.object({ elements: z.array(elementSchema).max(5_000) }).passthrough();

export function parseOverpassResponse(value: unknown, center: { lat: number; lon: number }, categories: readonly CategoryId[]): RawBusiness[] {
  const response = responseSchema.parse(value);
  const accepted = new Set(categories);
  const seen = new Set<string>();
  const businesses: RawBusiness[] = [];

  for (const element of response.elements) {
    const osmRef = `${element.type}/${element.id}`;
    if (seen.has(osmRef)) continue;
    const tags = element.tags ?? {};
    const name = firstValue(tags.name);
    const category = classifyOsmCategory(tags);
    const latitude = element.type === "node" ? element.lat : element.center?.lat;
    const longitude = element.type === "node" ? element.lon : element.center?.lon;
    if (!name || !category || !accepted.has(category) || !isCoordinate(latitude, -90, 90) || !isCoordinate(longitude, -180, 180)) continue;

    seen.add(osmRef);
    businesses.push({
      source: "osm",
      osmRef,
      name,
      category,
      latitude,
      longitude,
      distanceM: haversineDistance(center.lat, center.lon, latitude, longitude),
      street: firstValue(tags["addr:street"]),
      houseNumber: firstValue(tags["addr:housenumber"]),
      suburb: firstValue(tags["addr:suburb"]),
      city: firstValue(tags["addr:city"]),
      postcode: firstValue(tags["addr:postcode"]),
      phone: firstValue(tags.phone) ?? firstValue(tags["contact:phone"]),
      whatsapp: firstValue(tags["contact:whatsapp"]) ?? firstValue(tags.whatsapp),
      email: firstValue(tags.email) ?? firstValue(tags["contact:email"]),
      website: firstValue(tags.website) ?? firstValue(tags["contact:website"]) ?? firstValue(tags.url),
      facebook: firstValue(tags["contact:facebook"]) ?? firstValue(tags.facebook),
      instagram: firstValue(tags["contact:instagram"]) ?? firstValue(tags.instagram),
      ...(probablePublicBody(name,tags) ? {probablePublicBody:true}:{}),
      openingHours: firstValue(tags.opening_hours),
    });
  }

  return businesses.sort((left, right) => left.distanceM - right.distanceM || left.osmRef.localeCompare(right.osmRef));
}

export function haversineDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const deltaLat = radians(lat2 - lat1);
  const deltaLon = radians(lon2 - lon1);
  const a = Math.sin(deltaLat / 2) ** 2
    + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(deltaLon / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function firstValue(value: string | undefined, max = 500): string | null {
  if (!value) return null;
  const first = value.split(";").map((part) => part.trim()).find(Boolean);
  return first ? first.slice(0, max) : null;
}

function isCoordinate(value: number | undefined, min: number, max: number): value is number {
  return value !== undefined && Number.isFinite(value) && value >= min && value <= max;
}

