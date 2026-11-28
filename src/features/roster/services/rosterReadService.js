import "server-only";
import { errors } from "@/lib/errors";
import * as rosterRepository from "@/features/roster/repositories/rosterRepository";

// The roster as OTHER modules read it (attendance now; leave later). Read-only: it only ever returns PUBLISHED entries, and an entry whose department
// no longer matches the employee's assignment on that date is left out. It does not check rights: the caller authorizes its own user for its own
// screen and passes only an employment it has already decided the user may see.
const RANGE_MAX_DAYS = 62;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export const rosterReadService = {
  // -> [{ date, shiftId, code, name, kind, startTime, endTime, crossesMidnight, inWindowStart, inWindowEnd, outWindowStart, outWindowEnd }] in date order
  async getPublishedDays(employmentId, from, to) {
    if (!ISO.test(String(from)) || !ISO.test(String(to)) || from > to) throw errors.validation("Choose a valid range of dates.");
    const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
    if (days > RANGE_MAX_DAYS) throw errors.validation(`Choose at most ${RANGE_MAX_DAYS} days.`);
    return rosterRepository.listPublishedDays(Number(employmentId), from, to);
  },
};
