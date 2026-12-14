import { z } from "zod";

// The filters come from the address bar, so a bad value is dropped (the filter is simply not applied) and never throws.
const positive = z.coerce.number().int().positive();

export const inpatientFilterSchema = z.object({
  stationId: z.union([z.literal("none"), positive]).optional().catch(undefined),
  roomId: positive.optional().catch(undefined),
  doctorId: positive.optional().catch(undefined),
  q: z.string().trim().max(100).optional().catch(undefined).transform((v) => v || undefined),
  page: z.coerce.number().int().min(1).catch(1),
});
