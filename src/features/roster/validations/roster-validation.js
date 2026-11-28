import { z } from "zod";
import { addDays, compareIso } from "@/features/leave-balance/rules/dates";
import { monthEnd } from "@/features/roster/rules/calendar";
import { RANGE_MAX_DAYS, SAVE_MAX_CELLS } from "@/features/roster/constants/roster-constants";

// Shape and range of the duty roster inputs. Whether the actor may act, and whether a shift or an employee fits the department,
// is decided by the roster services.

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_TEXT = /^(\d{4})-(\d{2})$/;
const DATE_MIN = "2000-01-01";
const DATE_MAX = "2100-12-31";

function isRealDate(text) {
  const match = ISO_DATE.exec(text);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

const isoDate = (label) =>
  z
    .string({ message: `Enter ${label}.` })
    .refine(isRealDate, `Enter ${label} as a real date.`)
    .refine((text) => !isRealDate(text) || (compareIso(text, DATE_MIN) >= 0 && compareIso(text, DATE_MAX) <= 0), `${label} is out of range.`);

const id = z.coerce.number({ message: "Choose a value." }).int().min(1);

// A month as the 1st: "2027-03-01".
export const monthStart = z
  .string({ message: "Choose a month." })
  .refine((text) => isRealDate(text) && text.endsWith("-01"), "Choose a month.")
  .refine((text) => !isRealDate(text) || (compareIso(text, DATE_MIN) >= 0 && compareIso(text, DATE_MAX) <= 0), "The month is out of range.");

// ---- the grid query (URL parameters; a bad value is reported, the page decides to fall back) ----
// An empty URL value ("?from=") means "not given".
const blankIsMissing = (schema) => z.preprocess((value) => (value === "" ? undefined : value), schema);
export const gridQuerySchema = z
  .object({
    departmentId: id,
    mode: z.enum(["month", "range"]).default("month"),
    month: blankIsMissing(z.string().regex(MONTH_TEXT, "Choose a month.").optional()),
    from: blankIsMissing(isoDate("the first day").optional()),
    to: blankIsMissing(isoDate("the last day").optional()),
    page: z.coerce.number().int().min(1).default(1),
    size: z.coerce.number().int().min(1).max(50).optional(),
    q: z.string().trim().max(60).default(""),
  })
  .transform((value, ctx) => {
    let from;
    let to;
    if (value.mode === "month") {
      if (!value.month || !isRealDate(`${value.month}-01`)) {
        ctx.addIssue({ code: "custom", message: "Choose a month.", path: ["month"] });
        return z.NEVER;
      }
      from = `${value.month}-01`;
      to = monthEnd(from);
    } else {
      if (!value.from || !value.to) {
        ctx.addIssue({ code: "custom", message: "Choose the first and the last day.", path: ["from"] });
        return z.NEVER;
      }
      from = value.from;
      to = value.to;
      if (compareIso(to, from) < 0) {
        ctx.addIssue({ code: "custom", message: "The last day must not be before the first day.", path: ["to"] });
        return z.NEVER;
      }
      if (compareIso(to, addDays(from, RANGE_MAX_DAYS - 1)) > 0) {
        ctx.addIssue({ code: "custom", message: `Choose at most ${RANGE_MAX_DAYS} days.`, path: ["to"] });
        return z.NEVER;
      }
    }
    return { departmentId: value.departmentId, mode: value.mode, from, to, page: value.page, size: value.size, q: value.q };
  });

// ---- writes ----
const cellSchema = z.object({
  employmentId: id,
  date: isoDate("the day"),
  shiftId: id.nullable(), // null clears the cell
});

export const saveSchema = z
  .object({
    departmentId: id,
    changes: z.array(cellSchema).min(1, "Change at least one cell.").max(SAVE_MAX_CELLS, `Save at most ${SAVE_MAX_CELLS} cells at a time.`),
    tokens: z.record(monthStart, z.string().nullable()),
  })
  .superRefine((value, ctx) => {
    const seen = new Set();
    for (const [index, change] of value.changes.entries()) {
      const key = `${change.employmentId}|${change.date}`;
      if (seen.has(key)) ctx.addIssue({ code: "custom", message: "A cell is listed twice.", path: ["changes", index] });
      seen.add(key);
    }
  });

export const publishSchema = z.object({
  departmentId: id,
  month: monthStart,
  token: z.string({ message: "Reload the page and try again." }).min(1, "Reload the page and try again."),
});

export const copySchema = z.object({
  departmentId: id,
  month: monthStart,
  dryRun: z.boolean().default(false),
});
