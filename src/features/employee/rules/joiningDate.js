import { addDays } from "@/features/employee/rules/termRules";

// The joining-date window (owner decision): a joining date may be back-dated by at most `backdateMaxDays` (a policy setting,
// never above 183 days = 6 months) and may be at most `futureMaxDays` ahead. All dates are "YYYY-MM-DD"; no date = nothing to check.
export function checkJoiningDate({ joinedOn, today, backdateMaxDays, futureMaxDays }) {
  if (!joinedOn) return { ok: true };
  if (joinedOn < addDays(today, -backdateMaxDays)) return { ok: false, message: `Joining date cannot be back-dated more than ${backdateMaxDays} days.` };
  if (joinedOn > addDays(today, futureMaxDays)) return { ok: false, message: `Joining date cannot be more than ${futureMaxDays} days ahead.` };
  return { ok: true };
}
