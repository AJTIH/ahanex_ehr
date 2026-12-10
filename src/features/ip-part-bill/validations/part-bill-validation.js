import { z } from "zod";

// The address-bar values of the screen. A bad or repeated value is ignored (the service then falls back to today).
const one = (v) => (Array.isArray(v) ? v[0] : v);

export const upToSchema = z.object({
  upTo: z.preprocess((v) => one(v), z.string().trim().max(10).optional()).catch(undefined),
});
