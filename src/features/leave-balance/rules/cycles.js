// Pure rules for the leave "cycle": segments (a stretch of one employment under one category when a category change
// restarts the year) and the cycles inside them (the period a balance lives in). No I/O, no clock; dates are "YYYY-MM-DD".
import { YEAR_BASIS } from "../constants/leave-balance-constants.js";
import { addDays, addMonths, commonYearEndOn, compareIso } from "./dates.js";

// Splits one employment into segments.
//   terms: [{ startOn, categoryId }] ascending by startOn.
//   Segment = { start, end|null, categoryId, anchor, endedBy: "CATEGORY_CHANGE" | "EMPLOYMENT_END" | null }
// With RESTART a new segment begins only when a term's category differs from the previous term's (a renewal into the
// same category does not split). With CONTINUE there is one segment whose anchor is the employment start; its
// categoryId is the first term's (the rate on each date is read from the term active on that date, not from here).
// A segment ends the day before the next one starts, or on the employment end date, or is open (end null).
export function buildSegments({ startedOn, endedOn = null, terms = [], categoryChangeYear = "RESTART" }) {
  const restart = categoryChangeYear !== "CONTINUE";
  const list = [{ start: startedOn, end: null, categoryId: terms[0]?.categoryId ?? null, anchor: startedOn, endedBy: null }];

  if (restart) {
    for (let i = 1; i < terms.length; i += 1) {
      if (terms[i].categoryId === terms[i - 1].categoryId) continue;
      const last = list[list.length - 1];
      if (compareIso(terms[i].startOn, last.start) <= 0) {
        // A term that starts on or before the running segment's start replaces that segment's category (no empty segment).
        last.categoryId = terms[i].categoryId;
        continue;
      }
      last.end = addDays(terms[i].startOn, -1);
      last.endedBy = "CATEGORY_CHANGE";
      list.push({ start: terms[i].startOn, end: null, categoryId: terms[i].categoryId, anchor: terms[i].startOn, endedBy: null });
    }
  }

  const last = list[list.length - 1];
  if (endedOn) {
    last.end = endedOn;
    last.endedBy = "EMPLOYMENT_END";
  }
  return list;
}

// The cycles of one segment whose start is on or before `upTo`, in order.
//   Cycle = { start, end, closedBy: "YEAR_END" | "CATEGORY_CHANGE" | "EMPLOYMENT_END" | null }
// COMMON_DATE: a cycle ends on each common year-end and the next starts the next day; the first starts at the segment start.
// SERVICE_YEAR: cycles start at anchor + 12n months (always from the anchor, so a 29th-31st never drifts).
// Every cycle is cut at the segment end. Contract: `closedBy` = WHY the cycle ends and never depends on `upTo`:
// "YEAR_END" when it runs to its natural end, else the segment's endedBy ("CATEGORY_CHANGE" / "EMPLOYMENT_END"), even
// when that cut lies after `upTo`; when the cut falls on the natural year-end the segment's reason wins. `end` is always
// the real end date (the natural end for a cycle that is still running), so whether a cycle is still running is the
// caller's comparison of `end` with its asOf: a lapse is due when `cycle.end < asOf`. `upTo` only bounds how many
// cycles are generated (those starting on or before it).
export function cyclesOfSegment(segment, { basis, commonYearEnd, upTo }) {
  if (basis !== YEAR_BASIS.COMMON_DATE && basis !== YEAR_BASIS.SERVICE_YEAR) throw new Error(`Unknown year basis: ${basis}`);
  const limit = upTo ?? segment.end;
  if (!limit) throw new Error("cyclesOfSegment needs upTo for an open segment");

  const cycles = [];
  let start = segment.start;
  for (let n = 0; compareIso(start, limit) <= 0; n += 1) {
    if (segment.end && compareIso(start, segment.end) > 0) break;
    // buildSegments guarantees segment.anchor === segment.start, so cycle n starts at anchor + 12n months.
    const naturalEnd =
      basis === YEAR_BASIS.SERVICE_YEAR
        ? addDays(addMonths(segment.anchor, 12 * (n + 1)), -1)
        : commonYearEndOn(start, commonYearEnd);

    if (segment.end && compareIso(segment.end, naturalEnd) <= 0) {
      cycles.push({ start, end: segment.end, closedBy: segment.endedBy ?? "EMPLOYMENT_END" });
      break;
    }
    cycles.push({ start, end: naturalEnd, closedBy: "YEAR_END" });
    start = addDays(naturalEnd, 1);
  }
  return cycles;
}

// The cycle that contains `date`, inside the segment that contains `date`; null when no segment does (before the
// employment or after it ended). The cycle has the same shape as from cyclesOfSegment: `end` is its real end and
// `closedBy` is why it ends (not whether it has ended as of `date`).
export function cycleOn(segments, date, { basis, commonYearEnd }) {
  const segment = segments.find(
    (s) => compareIso(s.start, date) <= 0 && (s.end === null || compareIso(date, s.end) <= 0),
  );
  if (!segment) return null;
  const cycles = cyclesOfSegment(segment, { basis, commonYearEnd, upTo: date });
  return cycles.find((c) => compareIso(c.start, date) <= 0 && compareIso(date, c.end) <= 0) ?? null;
}
