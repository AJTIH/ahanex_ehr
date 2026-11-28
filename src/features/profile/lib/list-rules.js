// Pure rules of the four list sections, used by the services AND the screens (no "server-only"; no I/O).

const DAY_MS = 86_400_000;
const asUtc = (day) => Date.parse(`${day}T00:00:00Z`);

// Whole years between a date of birth and a day ('YYYY-MM-DD' both), or null when either is missing / not a day.
export function ageFromDob(dateOfBirth, today) {
  if (!dateOfBirth || !today || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return null;
  const [by, bm, bd] = dateOfBirth.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age < 0 ? null : age;
}

// Years between two days to one decimal (365.25-day years), or null unless BOTH dates exist and from <= to. A "present" row has no end
// date and so no total: the total of work still going on is not stored.
export function totalYears(fromOn, toOn) {
  if (!fromOn || !toOn) return null;
  const from = asUtc(fromOn);
  const to = asUtc(toOn);
  if (Number.isNaN(from) || Number.isNaN(to) || from > to) return null;
  return Math.round(((to - from) / DAY_MS / 365.25) * 10) / 10;
}

// A registration is "Expired" when its validity ended before today (campus day). No date = never shown as expired.
// A renewal extends the registration: the date that counts is the later of validUntil and renewalValidUntil (dates are 'YYYY-MM-DD').
export const effectiveValidUntil = (row) => [row?.validUntil, row?.renewalValidUntil].filter(Boolean).sort().pop() ?? null;
export const isExpired = (validUntil, today) => Boolean(validUntil && today && validUntil < today);
