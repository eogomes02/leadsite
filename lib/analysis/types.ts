import { z } from "zod";

export const websiteTypeSchema = z.enum(["none", "social", "site"]);
export const websiteStatusSchema = z.enum(["not_applicable", "social", "reachable", "broken", "inconclusive"]);
export const websiteSignalsSchema = z.object({
  https: z.boolean(),
  viewport: z.boolean(),
  slow: z.boolean(),
  outdated: z.boolean(),
  weakMeta: z.boolean(),
  noContactCta: z.boolean(),
}).strict();

export const websiteAnalysisSchema = z.object({
  analyzedAt: z.number().int().nonnegative(),
  websiteType: websiteTypeSchema,
  status: websiteStatusSchema,
  signals: websiteSignalsSchema.nullable(),
  message: z.string().max(200),
}).strict();

export type WebsiteType = z.infer<typeof websiteTypeSchema>;
export type WebsiteStatus = z.infer<typeof websiteStatusSchema>;
export type WebsiteSignals = z.infer<typeof websiteSignalsSchema>;
export type WebsiteAnalysis = z.infer<typeof websiteAnalysisSchema>;

