import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { scopeSql } from "@/lib/auth/scope";
import { completionFieldService } from "@/features/profile/completion/services/completionFieldService";
import * as completionQueryRepository from "@/features/profile/completion/repositories/completionQueryRepository";
import { percentFor } from "@/features/profile/completion/rules/filled";

const SCOPE_COLUMNS = { organization: "e.organization_id", department: "a.department_id" };
const PAGE_SIZE = 10;

// Every active employee the viewer's HR.PROFILE.VIEW covers, with the share of the counted fields filled. Computed on read from the
// stored data (never kept), so it can never drift from the profile.
async function scored(actor) {
  const scope = await requireScope(actor, "HR.PROFILE.VIEW");
  const [counted, facts] = await Promise.all([
    completionFieldService.countedForCampus(actor.activeCampusId),
    completionQueryRepository.listFacts(actor.activeCampusId, scopeSql(scope, SCOPE_COLUMNS, actor)),
  ]);
  return facts.map((row) => ({ row, ...percentFor(row, counted) }));
}

function toRow({ row, percent, missing }) {
  return { employeeId: Number(row.employee_id), personId: Number(row.person_id), name: row.full_name, employeeNo: row.employee_no, percent, missing, enteredBy: row.entered_by };
}

export const completionService = {
  // Every incomplete profile in the viewer's scope (bounded by the active employees of the campus), lowest first, for the sortable table.
  async listAllIncomplete(actor) {
    return (await scored(actor)).filter((item) => item.percent < 100).sort((a, b) => a.percent - b.percent || a.row.employee_id - b.row.employee_id).map(toRow);
  },

  // The employees whose profile is below 100 %, lowest first, one page at a time.
  async listIncomplete(actor, { page = 1, pageSize = PAGE_SIZE } = {}) {
    const incomplete = (await scored(actor)).filter((item) => item.percent < 100).sort((a, b) => a.percent - b.percent || a.row.employee_id - b.row.employee_id);
    const size = Math.min(Math.max(Number(pageSize) || PAGE_SIZE, 1), 50);
    const current = Math.max(Number(page) || 1, 1);
    const rows = incomplete.slice((current - 1) * size, current * size).map(({ row, percent, missing }) => ({
      employeeId: Number(row.employee_id),
      personId: Number(row.person_id),
      name: row.full_name,
      employeeNo: row.employee_no,
      percent,
      missing,
      enteredBy: row.entered_by,
    }));
    return { rows, total: incomplete.length, page: current, pageSize: size };
  },

  // For the dashboard card: how many active employees are at 100 % and how many are not.
  async summary(actor) {
    const items = await scored(actor);
    const complete = items.filter((item) => item.percent === 100).length;
    const averagePercent = items.length === 0 ? 100 : Math.round(items.reduce((sum, item) => sum + item.percent, 0) / items.length);
    return { total: items.length, complete, balance: items.length - complete, averagePercent, percentComplete: items.length === 0 ? 100 : Math.floor((complete * 100) / items.length) };
  },
};
