import { z } from "zod";
import { categoryIds } from "../providers/contracts";
import { regionSchema } from "../osm-local/model";
export const localSearchSessionSchema = z.object({ provider: z.literal("osm-local"), region: regionSchema, lat: z.number().finite().min(-90).max(90), lon: z.number().finite().min(-180).max(180), radiusM: z.number().int().min(500).max(10000), categories: z.array(z.enum(categoryIds)).min(1).max(11), limit: z.union([z.literal(150), z.literal(300)]) }).strict();
export type LocalSearchSession = z.infer<typeof localSearchSessionSchema>;
export const LOCAL_SEARCH_SESSION_KEY = "leadsite-local-search-context";

