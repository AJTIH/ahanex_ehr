import { z } from "zod";

// One or two capital letters. Typed in lower case is fine: it is upper-cased first.
export const prefixSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{1,2}$/, "Enter 1 or 2 letters.");

export const updatePrefixSchema = z.object({ prefix: prefixSchema });
