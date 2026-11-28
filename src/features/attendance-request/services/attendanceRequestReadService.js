import "server-only";
import { errors } from "@/lib/errors";
import * as repo from "@/features/attendance-request/repositories/attendanceRequestRepository";
import { PERMITTED_MINUTES } from "@/features/attendance-request/constants/request-constants";

// The missed-punch requests and one-hour permissions of some employments in a range, for the attendance sheets (My attendance, Team attendance, the Attendance
// report). Read-only; it does NOT check rights: the caller has already decided which people the actor may see and passes only those (as leaveDayReadService and
// rosterReadService do). One query per kind for the whole page of people, never one per person. Only LIVE requests (waiting or approved) are read: a request that was
// rejected, returned, withdrawn or cancelled is not read, so its day reads as if it had never been asked for.
const RANGE_MAX_DAYS = 62;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export const attendanceRequestReadService = {
  // -> Map employmentId -> { regularisations: [{ date, status, missing, claimedIn, claimedOut }], permissions: [{ date, status, minutes, permittedFrom, permittedTo }] }
  // in date order. An employment with nothing is not in the map.
  async listForMany(employmentIds, from, to) {
    if (!ISO.test(String(from)) || !ISO.test(String(to)) || from > to) throw errors.validation("Choose a valid range of dates.");
    const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
    if (days > RANGE_MAX_DAYS) throw errors.validation(`Choose at most ${RANGE_MAX_DAYS} days.`);
    const map = new Map();
    if (!employmentIds || employmentIds.length === 0) return map;
    const entry = (employmentId) => {
      if (!map.has(employmentId)) map.set(employmentId, { regularisations: [], permissions: [] });
      return map.get(employmentId);
    };
    const [regularisations, permissions] = await Promise.all([repo.listRegularizationDays(employmentIds, from, to), repo.listPermissionDays(employmentIds, from, to)]);
    for (const { employmentId, ...request } of regularisations) entry(employmentId).regularisations.push(request);
    for (const { employmentId, ...request } of permissions) entry(employmentId).permissions.push({ ...request, minutes: PERMITTED_MINUTES });
    return map;
  },
};
