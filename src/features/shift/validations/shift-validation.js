import { z } from "zod";
import { MAX_SHIFT_DEPARTMENTS, SHIFT_KINDS } from "@/features/shift/constants/shift-constants";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const code = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .pipe(z.string().min(1, "Enter a code.").max(20, "Keep the code to 20 characters.").regex(/^[A-Z0-9]+$/, "Use letters and digits only."));
const name = z.string().trim().transform((value) => value.replace(/\s+/g, " ")).pipe(z.string().min(1, "Enter a name.").max(100, "Keep the name under 100 characters."));

// 'HH:MM' (24-hour) or empty. Empty becomes null.
const time = z
  .string()
  .nullable()
  .transform((value) => (value ?? "").trim())
  .pipe(z.string().refine((value) => value === "" || TIME.test(value), "Use the 24-hour time, like 07:30."))
  .transform((value) => (value === "" ? null : value));

const minutes = (value) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));

const fields = {
  name,
  kind: z.enum(SHIFT_KINDS, { message: "Choose the kind of shift." }),
  startTime: time,
  endTime: time,
  crossesMidnight: z.boolean(),
  breakStart: time,
  breakEnd: time,
  inWindowStart: time,
  inWindowEnd: time,
  outWindowStart: time,
  outWindowEnd: time,
  isNightShift: z.boolean(),
};

// An off day has no times and no flags: whatever was typed is dropped. A work shift needs the cross-field rules below.
function normalize(data, ctx) {
  if (data.kind !== "WORK") {
    return {
      ...data,
      startTime: null, endTime: null, crossesMidnight: false, breakStart: null, breakEnd: null,
      inWindowStart: null, inWindowEnd: null, outWindowStart: null, outWindowEnd: null, isNightShift: false,
    };
  }
  const issue = (path, message) => ctx.addIssue({ code: "custom", path: [path], message });
  const { startTime, endTime, crossesMidnight } = data;
  if (!startTime) issue("startTime", "Enter the start time.");
  if (!endTime) issue("endTime", "Enter the end time.");
  if (!startTime || !endTime) return data;
  const start = minutes(startTime);
  const end = minutes(endTime);
  if (start === end) issue("endTime", "The end time cannot be the same as the start time.");
  else if (!crossesMidnight && end < start) issue("endTime", "The end time must be after the start time, or tick \"Ends after midnight\".");
  else if (crossesMidnight && end > start) issue("endTime", "Untick \"Ends after midnight\" — this shift ends the same day.");
  if (start === end || (!crossesMidnight && end < start) || (crossesMidnight && end > start)) return data;

  // Positions on one line starting at the shift start: a time before the start belongs to the next day when the shift crosses midnight.
  const length = crossesMidnight ? (end - start + 1440) % 1440 : end - start;
  const offset = (value) => (minutes(value) - start + 1440) % 1440;

  const { breakStart, breakEnd } = data;
  if (Boolean(breakStart) !== Boolean(breakEnd)) issue(breakStart ? "breakEnd" : "breakStart", "Enter both break times, or neither.");
  else if (breakStart && breakEnd) {
    if (offset(breakStart) >= offset(breakEnd) || offset(breakEnd) > length || offset(breakStart) > length) issue("breakStart", "The break must be inside the shift, and end after it starts.");
  }

  for (const [a, b, startPath, endPath] of [
    [data.inWindowStart, data.inWindowEnd, "inWindowStart", "inWindowEnd"],
    [data.outWindowStart, data.outWindowEnd, "outWindowStart", "outWindowEnd"],
  ]) {
    if (Boolean(a) !== Boolean(b)) issue(a ? endPath : startPath, "Enter both times of the punch window, or neither.");
    else if (a && b && minutes(a) >= minutes(b) && !crossesMidnight) issue(startPath, "The window must start before it ends.");
    else if (a && b && minutes(a) === minutes(b)) issue(startPath, "The window must start before it ends.");
  }
  return data;
}

// Both schemas validate the cross-field rules, then normalise.
// For an off kind the times are ignored: they are emptied BEFORE the format check, so whatever was typed is never validated, only dropped.
const TIME_FIELDS = ["startTime", "endTime", "breakStart", "breakEnd", "inWindowStart", "inWindowEnd", "outWindowStart", "outWindowEnd"];
const ignoreOffKindTimes = (input) => {
  if (!input || typeof input !== "object" || !["WEEKLY_OFF", "OTHER_OFF"].includes(input.kind)) return input;
  return { ...input, ...Object.fromEntries(TIME_FIELDS.map((field) => [field, ""])) };
};
const build = (shape) =>
  z.preprocess(ignoreOffKindTimes, z.object(shape).superRefine((data, ctx) => void normalize(data, ctx)).transform((data) => normalize(data, { addIssue: () => {} })));

export const shiftSchema = build({ code, ...fields });
// The code never changes after creation; the Active switch belongs to the edit form.
export const updateShiftSchema = build({ ...fields, isActive: z.boolean() });

export const saveShiftDepartmentsSchema = z.object({
  departmentIds: z
    .array(z.number().int().positive())
    .max(MAX_SHIFT_DEPARTMENTS, `A shift can be mapped to at most ${MAX_SHIFT_DEPARTMENTS} departments.`)
    .refine((ids) => new Set(ids).size === ids.length, "Each department can appear only once."),
  expectedUpdatedAt: z.string().min(1, "Reload the page and try again."),
});
