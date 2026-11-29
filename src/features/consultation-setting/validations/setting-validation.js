import { z } from "zod";
import { MAX_SLOT_MINUTES, MAX_TOKENS_LIMIT, minutesOf } from "../rules/schedule-rules.js";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time such as 09:00.");

// A session of the day. The code is made from the name by the service.
export const sessionSchema = z
  .object({
    name: z.string().trim().min(2, "Enter the session name.").max(60),
    startTime: time,
    endTime: time,
    isActive: z.boolean().optional().default(true),
  })
  .refine((s) => minutesOf(s.endTime) > minutesOf(s.startTime), { message: "The session must end after it starts.", path: ["endTime"] });

const id = z.coerce.number().int().positive();

// One doctor's whole week: a cell for every weekday and active session. OFF cells carry no number.
export const scheduleSchema = z.object({
  doctorId: id,
  cells: z
    .array(
      z.object({
        weekday: z.coerce.number().int().min(1).max(7),
        sessionId: id,
        mode: z.enum(["OFF", "TOKEN", "SLOT"]),
        value: z.coerce.number().int().min(0).max(Math.max(MAX_TOKENS_LIMIT, MAX_SLOT_MINUTES)).optional().nullable(),
      }),
    )
    .max(7 * 20),
});

// A number of days typed in a box. A blank box is an error, never a silent 0 (z.coerce would turn "" into 0).
const days = (max) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.coerce.number({ error: "Enter a number of days." }).int("Enter a whole number of days.").min(0, "Enter 0 or more days.").max(max, `At most ${max} days.`),
  );

export const settingsSchema = z.object({
  freeRevisitDays: days(365),
  bookAheadDays: days(60),
  allowOverLimit: z.boolean(),
});
