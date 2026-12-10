import { z } from "zod";
import { MANUAL_STATUSES } from "../constants/ip-bed-constants.js";

const blank = (v) => v === undefined || v === null || String(v).trim() === "";
const id = (message) => z.preprocess((v) => (blank(v) ? undefined : v), z.coerce.number({ error: message }).int().positive(message));
const roomTypeId = id("Choose the room type.");
const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max, `Keep it within ${max} characters.`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const createBedSchema = z.object({
  roomId: id("Choose the room."),
  bedNo: z.string({ error: "Enter the bed number." }).trim().min(1, "Enter the bed number.").max(20, "Keep it within 20 characters.").transform((v) => v.toUpperCase()),
  roomTypeId,
});

export const updateBedSchema = z.object({ roomTypeId, isActive: z.boolean() });

export const bedStatusSchema = z.object({
  status: z.enum(MANUAL_STATUSES.map((s) => s.value), { error: "Choose the status." }),
  note: optionalText(250),
});

export const allocateSchema = z.object({ admissionId: id("Choose the admission."), bedId: id("Choose the bed.") });

export const transferSchema = z.object({
  admissionId: id("Choose the admission."),
  bedId: id("Choose the bed to move to."),
  reason: z.string({ error: "Give the reason for the transfer." }).trim().min(3, "Give the reason for the transfer.").max(250, "Keep it within 250 characters."),
});
