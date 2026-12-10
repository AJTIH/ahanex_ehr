// Pure rules of a room shift. No database, no framework. Money is in paise inside and text outside.
import { fromPaise, toPaise } from "../../ip-room-rent/rules/rent-rules.js";

// The stays of an admission as they will be after the shift: the open stay ends at the shift time and the new bed's stay starts then.
//   before: the stays on record (oldest first)   to: the new bed { id, roomTypeId, roomTypeName, category, roomName, bedNo }   shiftedAt: a Date
export function afterStays(before, to, shiftedAt) {
  const at = shiftedAt.toISOString();
  return [
    ...before.map((s) => (s.releasedAt ? s : { ...s, releasedAt: at })),
    { bedId: to.id, roomTypeId: to.roomTypeId, roomTypeName: to.roomTypeName, category: to.category, roomName: to.roomName, bedNo: to.bedNo, allocatedAt: at, releasedAt: null },
  ];
}

// What repricing does to the rent, from the replaced lines [{ oldAmount, newAmount|null }]: { was, now, diff } (diff is negative when the rent goes down).
export function rentChange(replaced) {
  const was = replaced.reduce((t, r) => t + toPaise(r.oldAmount), 0);
  const now = replaced.reduce((t, r) => t + (r.newAmount == null ? 0 : toPaise(r.newAmount)), 0);
  return { was: fromPaise(was), now: fromPaise(now), diff: fromPaise(now - was) };
}

// Why a shift time cannot be used (null = it can): not in the future, and not before the patient reached the current bed.
export function shiftTimeProblem(shiftedAt, currentSince, now = new Date()) {
  if (shiftedAt.getTime() > now.getTime() + 60000) return "The time of the move cannot be in the future.";
  if (currentSince && shiftedAt.getTime() < new Date(currentSince).getTime()) return "The patient had not yet reached the current bed at that time. Choose a later time.";
  return null;
}
