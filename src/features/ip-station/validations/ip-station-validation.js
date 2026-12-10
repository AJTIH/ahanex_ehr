import { z } from "zod";

const blank = (v) => v === undefined || v === null || String(v).trim() === "";
const id = (message) => z.preprocess((v) => (blank(v) ? undefined : v), z.coerce.number({ error: message }).int().positive(message));

// Room ids may arrive as strings from a form; blanks are dropped and repeats removed.
const roomIds = z
  .array(z.preprocess((v) => (blank(v) ? undefined : v), z.coerce.number({ error: "Choose valid rooms." }).int().positive("Choose valid rooms.")).optional())
  .default([])
  .transform((list) => [...new Set(list.filter((v) => v !== undefined))]);

const name = z.string({ error: "Enter the station name." }).trim().min(1, "Enter the station name.").max(100, "Keep it within 100 characters.");

export const createStationSchema = z.object({
  code: z.string({ error: "Enter the station code." }).trim().min(1, "Enter the station code.").max(20, "Keep it within 20 characters.").transform((v) => v.toUpperCase()),
  name,
  departmentId: id("Choose the department."),
  roomIds,
  isActive: z.boolean().default(true),
});

// The code is fixed once the station exists.
export const updateStationSchema = z.object({
  name,
  departmentId: id("Choose the department."),
  roomIds,
  isActive: z.boolean().default(true),
});
