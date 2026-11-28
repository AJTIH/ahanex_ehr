import "server-only";
import { errors } from "@/lib/errors";
import { hrPolicyService } from "@/features/hr-policy/services/hrPolicyService";
import * as creditRepository from "@/features/leave-balance/repositories/leaveCreditRepository";
import * as ledgerRepository from "@/features/leave-balance/repositories/leaveLedgerRepository";
import { addDays, completedMonths } from "@/features/leave-balance/rules/dates";
import * as leaveTypeRepository from "@/features/leave-type/repositories/leaveTypeRepository";
import { rosterReadService } from "@/features/roster/services/rosterReadService";
import { TYPE_CODES } from "@/features/leave-application/constants/leave-application-constants";
import * as leaveApplicationRepository from "@/features/leave-application/repositories/leaveApplicationRepository";

// Everything planLeave needs about ONE employment and ONE leave type for a range of dates, read from the database (and never from the browser):
// the employment and its current term, the person's gender / doctor flag (server side only, put in planLeave's input and nowhere else), the leave type and
// the category's rule, holidays of the employee's institution, the published roster, the leave already applied for, the ledger balances and the policy
// settings. `conn` is the caller's transaction (submit) or the pool (preview).

export const campusToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

// The roster kind of every day of a range with a published entry, in slices (the roster read is limited to 62 days).
async function rosterKinds(employmentId, from, to) {
  const map = new Map();
  for (let start = from; start <= to; start = addDays(start, 62)) {
    const end = [addDays(start, 61), to].sort()[0];
    for (const entry of await rosterReadService.getPublishedDays(employmentId, start, end)) map.set(entry.date, entry.kind);
  }
  return map;
}

export async function buildLeaveContext({ campusId, employmentId, leaveTypeId, from, to, session }, conn) {
  const ctx = await leaveApplicationRepository.getEmploymentContext(employmentId, from, conn);
  if (!ctx || ctx.campusId !== Number(campusId)) throw errors.notFound("Employee not found.");
  const typeRow = await leaveTypeRepository.getRow(leaveTypeId, conn);
  if (!typeRow || Number(typeRow.campus_id) !== ctx.campusId) throw errors.validation("Choose a leave type.", { leaveTypeId: ["Choose a leave type."] });

  const policy = await hrPolicyService.getPolicy();
  const [{ rules }, names, flags, isDoctor, sums] = await Promise.all([
    creditRepository.loadRules(ctx.campusId, conn),
    creditRepository.listLeaveTypeNames(ctx.campusId, conn),
    creditRepository.getPersonFlags(ctx.personId, conn),
    creditRepository.getPersonIsDoctor(ctx.personId, conn),
    ledgerRepository.sumsByType([ctx.employmentId], conn),
  ]);
  const codeId = (code) => [...names].find(([, t]) => String(t.code).toUpperCase() === code)?.[0] ?? null;
  const codes = { casual: codeId(TYPE_CODES.CASUAL), annual: codeId(TYPE_CODES.ANNUAL), lwp: codeId(TYPE_CODES.LWP), sick: codeId(TYPE_CODES.SICK) };

  const wideFrom = addDays(from, -15);
  const wideTo = addDays(to, 15);
  const windowSpan = policy.leaveWindowDays - 1;
  const [holidayRows, roster, liveDays, adjoining, windowRows, pendingByType, lastSickDate] = await Promise.all([
    leaveApplicationRepository.listHolidays(ctx.campusId, ctx.organizationId, wideFrom, wideTo, conn),
    rosterKinds(ctx.employmentId, wideFrom, wideTo),
    leaveApplicationRepository.listLiveDays(ctx.employmentId, addDays(from, -1), addDays(to, 1), conn),
    leaveApplicationRepository.listAdjoining(ctx.employmentId, wideFrom, wideTo, conn),
    leaveApplicationRepository.listWindowRows(ctx.employmentId, addDays(from, -windowSpan), addDays(to, windowSpan), conn),
    leaveApplicationRepository.sumPendingByType(ctx.employmentId, conn),
    codes.sick == null ? null : leaveApplicationRepository.lastLeaveDateOfType(ctx.employmentId, codes.sick, from, conn),
  ]);
  const balanceByType = new Map();
  for (const [key, tenths] of sums) balanceByType.set(Number(key.split(":")[1]), tenths);

  const type = {
    id: Number(typeRow.id),
    code: typeRow.code,
    isActive: Number(typeRow.is_active) === 1,
    halfDayAllowed: Number(typeRow.half_day_allowed) === 1,
    genderRestriction: typeRow.gender_restriction,
    doctorsOnly: Number(typeRow.doctors_only) === 1,
    exemptFromDayLimits: Number(typeRow.exempt_from_day_limits) === 1,
    requiresDirector: Number(typeRow.requires_director) === 1,
  };
  const rule = rules.get(ctx.categoryId)?.get(type.id) ?? null;
  const today = campusToday();
  const inService = ctx.startedOn <= from && (ctx.endedOn == null || ctx.endedOn >= to);

  return {
    ctx,
    typeRow,
    names,
    inService,
    today,
    planInput: {
      today,
      nowIso: new Date().toISOString(),
      from,
      to,
      session,
      type,
      rule,
      person: { gender: flags.gender, isDoctor, serviceMonths: completedMonths(ctx.startedOn, from) },
      holidays: new Map(holidayRows.map((h) => [h.date, { id: h.id, name: h.name }])),
      roster,
      existing: {
        liveDates: new Set(liveDays.map((d) => d.date)),
        adjoining,
        windowRows,
        pendingByType,
        balanceByType,
        hasLedgerByType: new Set(balanceByType.keys()),
        lastSickDate,
      },
      codes,
      settings: {
        maxConsecutive: policy.leaveMaxConsecutiveDays,
        maxConsecutiveEnabled: policy.leaveMaxConsecutiveRuleEnabled,
        directorAbove: policy.leaveDirectorAboveDays,
        directorEnabled: policy.leaveDirectorRuleEnabled,
        windowDays: policy.leaveWindowDays,
        windowMax: policy.leaveWindowMaxDays,
        windowEnabled: policy.leaveWindowRuleEnabled,
        lockDay: policy.attendanceLockDay,
        lockTime: policy.attendanceLockTime,
      },
    },
  };
}
