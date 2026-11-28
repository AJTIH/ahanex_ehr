import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import * as employmentRepository from "@/features/employee/repositories/employmentRepository";
import { NUMBER_PREFIX, requestLabel } from "@/features/attendance-request/constants/request-constants";
import { todayOf } from "@/features/attendance-request/lib/build-request-context";
import * as repo from "@/features/attendance-request/repositories/attendanceRequestWriteRepository";
import { myRequestsQuerySchema } from "@/features/attendance-request/validations/attendance-request-validation";

// What the My requests page reads: the signed-in person's OWN missed-punch requests and one-hour permissions (found through the login's person, never from the request),
// newest first, one calendar year of their dates, one bounded page of each. Employees are never shown by Emp ID (this page shows only the signed-in person's own rows).
const PAGE_SIZE = 25;

// A row for the screen. `steps` = where the waiting requests are waiting (Map approvalRequestId -> { stageName, held, approverNames }).
function rowOf(kind, request, steps, today, viewerId) {
  const waiting = request.status === "PENDING" ? steps.get(request.approvalRequestId) ?? null : null;
  return {
    id: request.id,
    kind,
    label: requestLabel(kind === "regularization" ? NUMBER_PREFIX.REGULARIZATION : NUMBER_PREFIX.ONE_HOUR, request.year, request.no),
    date: request.date,
    status: request.status,
    reason: request.reason,
    nthInYear: request.nthInYear,
    requestId: request.approvalRequestId,
    submittedAt: request.submittedAt,
    waiting,
    canWithdraw: request.status === "PENDING" && request.requestStatus === "PENDING" && request.appliedBy === viewerId,
    canCancel: kind === "oneHour" && request.status === "APPROVED" && today < request.date,
    ...(kind === "regularization" ? { missing: request.missing, claimedIn: request.claimedIn, claimedOut: request.claimedOut } : { permittedFrom: request.permittedFrom, permittedTo: request.permittedTo }),
  };
}

export const myRequestsReadService = {
  // -> { state: 'NOT_LINKED' | 'NO_EMPLOYMENT' } or { state: 'OK', employmentId, today, year, years, regularizations: { items, total, page, pageSize }, permissions: { ... } }
  async getMyRequests(actor, query = {}, { nowMs = Date.now() } = {}) {
    await requirePermission(actor, "HR.MYATTEND.ACCESS");
    const q = myRequestsQuerySchema.parse(query);
    if (actor.personId == null) return { state: "NOT_LINKED" };
    const latest = await employmentRepository.findLatestEmployment(actor.personId);
    if (!latest) return { state: "NO_EMPLOYMENT" };
    const employmentId = Number(latest.id);
    const today = todayOf(nowMs);
    const thisYear = Number(today.slice(0, 4));
    const year = q.year ?? thisYear;
    const [regs, regTotal, perms, permTotal, regYears, permYears] = await Promise.all([
      repo.listMine("regularization", employmentId, { year, limit: PAGE_SIZE, offset: (q.regularizationPage - 1) * PAGE_SIZE }),
      repo.countMine("regularization", employmentId, { year }),
      repo.listMine("oneHour", employmentId, { year, limit: PAGE_SIZE, offset: (q.permissionPage - 1) * PAGE_SIZE }),
      repo.countMine("oneHour", employmentId, { year }),
      repo.listYears("regularization", employmentId),
      repo.listYears("oneHour", employmentId),
    ]);
    const steps = await repo.listWaitingSteps([...regs, ...perms].filter((r) => r.status === "PENDING").map((r) => r.approvalRequestId));
    const years = [...new Set([thisYear, ...regYears, ...permYears])].sort((a, b) => b - a);
    return {
      state: "OK",
      employmentId,
      today,
      year,
      years,
      regularizations: { items: regs.map((r) => rowOf("regularization", r, steps, today, actor.id)), total: regTotal, page: q.regularizationPage, pageSize: PAGE_SIZE },
      permissions: { items: perms.map((r) => rowOf("oneHour", r, steps, today, actor.id)), total: permTotal, page: q.permissionPage, pageSize: PAGE_SIZE },
    };
  },
};
