import { z } from "zod";
export const presenceStateSchema = z.enum(["unverified", "own_site", "social_only", "not_identified", "not_found"]);
export type PresenceState = z.infer<typeof presenceStateSchema>;
export const presenceReviewSchema = z.object({ state: presenceStateSchema, reviewedAt: z.number().int().positive(), url: z.string().max(2048).nullable(), origin: z.enum(["manual", "legacy"]) }).strict();
export type PresenceReview = z.infer<typeof presenceReviewSchema>;
export type PresenceReviewInput = { state: PresenceState; url: string | null };
export const presenceLabels: Record<PresenceState, string> = { not_found: "Negócio não encontrado na verificação", unverified: "Ainda não verificado", own_site: "Site próprio encontrado", social_only: "Apenas redes sociais na verificação", not_identified: "Nenhum site identificado na verificação" };
export type LeadEvidence = { confirmed: string[]; reported: string[]; missing: string[]; pending: string[] };

