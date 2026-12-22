import { z } from "zod";
import { planSchema, regionSchema, manifestSchema } from "./model";
export const jobSchema = z.object({
  id: z.uuid(), region: regionSchema, state: z.enum(["running", "cancelling", "paused", "failed", "completed"]),
  stage: z.enum(["planning", "download", "checksum", "scan", "references", "ways", "nodes", "geometry", "publish", "complete"]),
  current: z.number().nonnegative(), total: z.number().nonnegative(), freeBytes: z.number().nonnegative(),
  createdAt: z.number(), updatedAt: z.number(), plan: planSchema.optional(), buildId: z.uuid().optional(), error: z.string().max(500).optional(), ownerPid: z.number().int().positive(),
}).strict();
export type CatalogJob = z.infer<typeof jobSchema>;
export const workerInputSchema = z.object({ region: regionSchema, plan: planSchema.optional(), buildId: z.uuid().optional(), restart: z.boolean().default(false) }).strict();
export const workerEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("plan"), plan: planSchema }),
  z.object({ type: z.literal("progress"), stage: jobSchema.shape.stage, current: z.number().nonnegative(), total: z.number().nonnegative(), freeBytes: z.number().nonnegative(), buildId: z.uuid().optional() }),
  z.object({ type: z.literal("complete") }),
  z.object({ type: z.literal("paused"), error: z.string().max(500) }),
  z.object({ type: z.literal("failed"), error: z.string().max(500) }),
]);
export type WorkerEvent = z.infer<typeof workerEventSchema>;
export const catalogStatusSchema = z.object({ region: regionSchema, catalog: manifestSchema.nullable(), catalogError: z.string().nullable(), freeBytes: z.number().nonnegative(), job: jobSchema.nullable(), canCancel: z.boolean(), active: z.boolean() });
export type CatalogStatus = z.infer<typeof catalogStatusSchema>;

