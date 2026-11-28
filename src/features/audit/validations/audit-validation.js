import { z } from "zod";
import { parsePage } from "@/lib/pagination";

// The audit trail is always searched inside a date window of at most 90 days (CLAUDE.md rule 16: bounded by date), in
// the campus timezone. The default is the last 7 days. Dates are YYYY-MM-DD.
export const MAX_RANGE_DAYS = 90;
export const DEFAULT_RANGE_DAYS = 7;
const IST = "+05:30";
const DAY_MS = 24 * 60 * 60 * 1000;

const dateText = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => !Number.isNaN(new Date(`${value}T00:00:00${IST}`).getTime()));

const text = (max) => z.string().trim().max(max).optional().default("");

export const auditQuerySchema = z.object({
  from: dateText.optional().catch(undefined),
  to: dateText.optional().catch(undefined),
  actor: text(60),
  eventType: z.string().trim().regex(/^[A-Z0-9_]{1,40}$/).optional().catch(undefined),
  entityType: z.string().trim().regex(/^[A-Za-z0-9_.]{1,50}$/).optional().catch(undefined),
  q: text(100),
  page: z.any().optional().transform(parsePage),
});

// The calendar date of `now` in the campus timezone (the server's own timezone does not matter).
export function todayInCampus(now = new Date()) {
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

const addDays = (date, days) => new Date(new Date(`${date}T00:00:00${IST}`).getTime() + days * DAY_MS).toISOString();
const dateOf = (iso) => new Date(new Date(iso).getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);

// Turns the raw filters into the window the query runs over: from <= to, a future "to" pulled back to today, the window
// capped at 90 days (the "from" is moved, never the "to", so a search for "recent" stays recent). `clamped` tells the page to
// say so. `start` is inclusive and `end` exclusive, both as UTC instants, so the SQL is `event_time >= start AND < end`.
export function resolveWindow({ from, to }, now = new Date()) {
  const today = todayInCampus(now);
  let end = to && to <= today ? to : today;
  let start = from ?? dateOf(addDays(end, -(DEFAULT_RANGE_DAYS - 1)));
  if (start > end) [start, end] = [end, start];
  let clamped = false;
  const earliest = dateOf(addDays(end, -(MAX_RANGE_DAYS - 1)));
  if (start < earliest) {
    start = earliest;
    clamped = true;
  }
  return {
    from: start,
    to: end,
    clamped,
    start: new Date(addDays(start, 0)),
    end: new Date(addDays(end, 1)),
  };
}
