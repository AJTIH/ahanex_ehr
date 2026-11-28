import "server-only";
import { errors } from "@/lib/errors";
import * as leaveApplicationRepository from "@/features/leave-application/repositories/leaveApplicationRepository";

// The leave days of some employments in a range, for the attendance sheets (My attendance, Team attendance, the Attendance report). Read-only; it does NOT check
// rights: the caller has already decided which people the actor may see and passes only those (as rosterReadService does). One query for the whole page of
// people, never one per person. A day of an APPROVED application is leave; a day of a PENDING one is only "waiting for approval".
const RANGE_MAX_DAYS = 62;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export const leaveDayReadService = {
  // -> Map employmentId -> [{ date, tenths, status, typeCode, typeName, attendanceCode, halfDayCode, halfDayNoPunchCode }] in date order. An employment with no leave
  // is not in the map.
  async listForMany(employmentIds, from, to) {
    if (!ISO.test(String(from)) || !ISO.test(String(to)) || from > to) throw errors.validation("Choose a valid range of dates.");
    const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
    if (days > RANGE_MAX_DAYS) throw errors.validation(`Choose at most ${RANGE_MAX_DAYS} days.`);
    const map = new Map();
    if (!employmentIds || employmentIds.length === 0) return map;
    for (const { employmentId, ...day } of await leaveApplicationRepository.listAttendanceDays(employmentIds, from, to)) {
      if (!map.has(employmentId)) map.set(employmentId, []);
      map.get(employmentId).push(day);
    }
    return map;
  },
};
