import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { errors } from "@/lib/errors";
import { getDocumentKind } from "@/features/approval/constants/document-kinds";
import * as repo from "@/features/approval/repositories/dashboardRepository";

// The approval dashboard: what waits, what is held or overdue, and how long approvals take. Campus-wide read (APPROVAL_DASHBOARD.VIEW).
// The history parts are bounded by a date range of at most 366 days (rule 16); the default is the last 30 days.

export const MAX_RANGE_DAYS = 366;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dayNumber = (v) => Math.round(Date.parse(`${v}T00:00:00Z`) / 86400000);
const isRealDate = (v) => typeof v === "string" && DATE.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const campusToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const shiftDays = (day, n) => new Date((dayNumber(day) + n) * 86400000).toISOString().slice(0, 10);

export function resolveRange(input = {}, today = campusToday()) {
  const to = input.to ? input.to : today;
  const from = input.from ? input.from : shiftDays(to, -29);
  if (!isRealDate(from) || !isRealDate(to)) throw errors.validation("Choose real dates.");
  if (to < from) throw errors.validation("The end date cannot be before the start date.");
  if (dayNumber(to) - dayNumber(from) + 1 > MAX_RANGE_DAYS) throw errors.validation(`Choose at most ${MAX_RANGE_DAYS} days.`);
  return { from, to };
}

export const dashboardService = {
  async summary(actor, input = {}) {
    const scope = await requireScope(actor, "APPROVAL_DASHBOARD.VIEW");
    if (!scope.all) throw errors.forbidden();
    const { from, to } = resolveRange(input);
    const [open, byStatus, averages] = await Promise.all([
      repo.openCounts(actor.activeCampusId),
      repo.countByStatus(actor.activeCampusId, from, to),
      repo.averageHoursByWorkflow(actor.activeCampusId, from, to),
    ]);
    return {
      from, to, open,
      byStatus: Object.fromEntries(["PENDING", "APPROVED", "REJECTED", "RETURNED", "CANCELLED"].map((s) => [s, byStatus.find((r) => r.status === s)?.n ?? 0])),
      averages: averages.map((a) => ({ name: a.name, kindLabel: getDocumentKind(a.documentType).label, approved: a.n, hours: Math.round(a.hours * 10) / 10 })),
    };
  },
};
