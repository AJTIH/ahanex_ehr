import "server-only";
import * as repo from "@/features/department/repositories/departmentApproverRepository";
import { approverState } from "@/features/department/services/departmentApproverService";
import { departmentService } from "@/features/department/services/departmentService";

// The "Heads and incharges" overview page: every department the actor may see, with who is head, incharge and acting incharge now (or from
// a later date). Read-only; changing a row stays in departmentApproverService (DEPARTMENT.EDIT in scope, audited).
const campusToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const ACTING = /^acting/i; // an INCHARGE row whose note starts with "Acting" is shown as an acting incharge
const whoOf = (row) => (row.user_id ? row.user_name : `Head of ${row.source_department_name}`);

export const departmentApproverOverviewService = {
  async overview(actor) {
    const departments = (await departmentService.list(actor)).slice(0, 500);
    const day = campusToday();
    const rows = await repo.listLiveForDepartments(departments.map((d) => Number(d.id)), day);
    const byDepartment = new Map();
    for (const row of rows) {
      const state = approverState(row, day);
      if (state !== "IN_FORCE" && state !== "FUTURE") continue;
      const list = byDepartment.get(Number(row.department_id)) ?? [];
      list.push({ who: whoOf(row), from: row.effective_from, to: row.effective_to, state, kind: row.approver_kind === "HEAD" ? "HEAD" : ACTING.test(row.note ?? "") ? "ACTING" : "INCHARGE" });
      byDepartment.set(Number(row.department_id), list);
    }
    return departments.map((d) => {
      const list = byDepartment.get(Number(d.id)) ?? [];
      return {
        id: Number(d.id),
        name: d.name,
        code: d.code,
        organizationName: d.organization_name,
        isActive: Boolean(Number(d.is_active)),
        departmentHeadName: d.head_name ?? null, // the head set on the department itself (used when there is no head row)
        heads: list.filter((r) => r.kind === "HEAD"),
        incharges: list.filter((r) => r.kind === "INCHARGE"),
        acting: list.filter((r) => r.kind === "ACTING"),
      };
    });
  },
};
