import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { AppError, errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as teamRepository from "@/features/attendance/repositories/teamAttendanceRepository";
import { arrange, subtreeIds } from "@/features/attendance/services/teamAttendanceCore";
import * as employmentCategoryRepository from "@/features/employment-category/repositories/employmentCategoryRepository";
import * as creditRepository from "@/features/leave-balance/repositories/leaveCreditRepository";
import * as ledgerRepository from "@/features/leave-balance/repositories/leaveLedgerRepository";
import { leaveCreditPolicyService } from "@/features/leave-balance/services/leaveCreditPolicyService";
import { leaveLedgerService } from "@/features/leave-balance/services/leaveLedgerService";
import { isMonthLockedError } from "@/features/payroll/services/payrollLockGuard";
import { buildErrorFile, buildTemplate, parseSheet } from "@/features/leave-balance/lib/opening-sheet";
import { checkAsOn, defaultAsOn, planOpeningRows } from "@/features/leave-balance/rules/opening-rows";
import { openingConfirmSchema, openingSaveSchema, openingSheetQuerySchema } from "@/features/leave-balance/validations/leave-opening-validation";

// Old leave (opening balances) for a whole department at once: the grid behind HRM -> Leave -> Opening balances and the Excel template / import
// (doc/plan/design-hrm-leave-opening-balances-bulk.md). This service reads and decides; every ledger row is written by
// leaveLedgerService.openingBalances (one transaction per employee), so the ledger keeps a single writer. Needs HR.LEAVE.ADJUST held campus-wide for
// everything, as the single opening dialog does. Employees are shown by Emp No only. Nothing posted by the browser is trusted: a save and an import
// confirm re-read the employee, the category and the existing balances and run the same rules again.

const ADJUST = "HR.LEAVE.ADJUST";
const ALL = Object.freeze({ all: true, organizationIds: [], departmentIds: [], self: false });
const DEFAULT_NOTE = "Opening balance from old system";
const PAGE_SIZE_MAX = 100;
const SHEET_MAX = 5000; // employees one sheet / template covers
const UNIVERSE_MAX = 10000; // every employment of the campus an import may name
const DEPARTMENTS_MAX = 500;

async function requireCampusWide(actor) {
  if (!actor) throw errors.unauthenticated();
  const scope = await requireScope(actor, ADJUST);
  if (!scope.all) throw errors.forbidden();
}

const tenths = (days) => Math.round(Number(days) * 10);

// Everything the rules need about leave types and categories: what each category may get a balance of (active type, an entitlement row, not per
// occasion), the maximum balances, and the names.
async function loadContext(actor) {
  const campusId = actor.activeCampusId;
  const [policy, { rules, leaveTypes }, names, categoryRows] = await Promise.all([
    leaveCreditPolicyService.getPolicy(),
    creditRepository.loadRules(campusId),
    creditRepository.listLeaveTypeNames(campusId),
    employmentCategoryRepository.listRows(campusId),
  ]);
  const allowed = new Map();
  const limits = new Map();
  for (const [categoryId, byType] of rules) {
    const set = new Set();
    for (const [leaveTypeId, rule] of byType) {
      if (leaveTypes.get(leaveTypeId)?.isActive !== true || rule.creditMode === "PER_OCCASION") continue;
      set.add(leaveTypeId);
      limits.set(`${categoryId}:${leaveTypeId}`, rule.maxBalance == null ? null : tenths(rule.maxBalance));
    }
    allowed.set(categoryId, set);
  }
  return {
    policy,
    allowed,
    limits,
    names, // Map id -> { code, name }
    categoryNames: new Map(categoryRows.map((c) => [Number(c.id), c.name])),
    typeByCode: new Map([...names].filter(([id]) => leaveTypes.get(id)?.isActive === true).map(([id, t]) => [String(t.code).toUpperCase(), id])),
  };
}

async function loadDepartments(actor) {
  return arrange(await teamRepository.listScopedDepartments(actor.activeCampusId, ALL));
}

const organizationsOf = (ordered) => {
  const seen = new Map();
  for (const d of ordered) if (!seen.has(d.organizationId)) seen.set(d.organizationId, { id: d.organizationId, name: d.organizationName });
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
};

// Every employment of the campus an import or a save may name, by Emp No and by employment id.
async function loadUniverse(actor, accrualStartDate) {
  const rows = await creditRepository.listEmploymentsForRun(actor.activeCampusId, { scope: ALL, user: actor, filters: { accrualStartDate }, limit: UNIVERSE_MAX });
  return { byEmpNo: new Map(rows.map((r) => [r.empNo, r])), byEmployment: new Map(rows.map((r) => [r.employmentId, r])) };
}

// The employees of a choice (organization / department / child departments) with the leave types they may get a balance of.
async function readSheet(actor, rawQuery, { page = 1, pageSize = 25, all = false } = {}) {
  await requireCampusWide(actor);
  const query = openingSheetQuerySchema.parse({ ...rawQuery });
  const context = await loadContext(actor);
  const ordered = await loadDepartments(actor);
  const organizations = organizationsOf(ordered);

  let ids = [];
  if (query.departmentId != null) {
    const department = ordered.find((d) => d.id === query.departmentId);
    if (!department || (query.organizationId != null && department.organizationId !== query.organizationId)) throw errors.notFound("Department not found.");
    ids = query.includeChildren ? subtreeIds(ordered, query.departmentId) : [query.departmentId];
  } else if (query.organizationId != null) {
    if (!organizations.some((o) => o.id === query.organizationId)) throw errors.notFound("Organization not found.");
    ids = ordered.filter((d) => d.organizationId === query.organizationId).map((d) => d.id);
  }

  let employees = [];
  if (ids.length > 0) {
    employees = await creditRepository.listEmploymentsForRun(actor.activeCampusId, {
      scope: ALL,
      user: actor,
      filters: { accrualStartDate: context.policy.accrualStartDate, departmentIds: ids.slice(0, DEPARTMENTS_MAX) },
      limit: SHEET_MAX,
    });
  }
  const search = query.q.toLowerCase();
  const matching = search ? employees.filter((r) => String(r.empNo).startsWith(search) || String(r.fullName ?? "").toLowerCase().includes(search)) : employees;

  const typeIds = new Set();
  for (const r of matching) for (const id of context.allowed.get(r.categoryId) ?? []) typeIds.add(id);
  const columns = [...typeIds].sort((a, b) => a - b).map((leaveTypeId) => ({ leaveTypeId, code: context.names.get(leaveTypeId)?.code ?? String(leaveTypeId), name: context.names.get(leaveTypeId)?.name ?? "" }));

  const size = Math.min(Math.max(Math.trunc(Number(pageSize)) || 25, 1), PAGE_SIZE_MAX);
  const current = Math.max(Math.trunc(Number(page)) || 1, 1);
  const shown = all ? matching : matching.slice((current - 1) * size, current * size);
  const existing = await ledgerRepository.listOpeningKeys(shown.map((r) => r.employmentId));
  const departmentName = new Map(ordered.map((d) => [d.id, d.name]));

  const rows = shown.map((r) => {
    const allowedHere = context.allowed.get(r.categoryId) ?? new Set();
    const cells = {};
    for (const column of columns) cells[column.leaveTypeId] = { allowed: allowedHere.has(column.leaveTypeId), existing: existing.get(`${r.employmentId}:${column.leaveTypeId}`) ?? null };
    return { employmentId: r.employmentId, empNo: r.empNo, fullName: r.fullName, categoryName: context.categoryNames.get(r.categoryId) ?? "", departmentName: departmentName.get(r.departmentId) ?? "", cells };
  });
  return { context, ordered, organizations, query, columns, rows, total: matching.length, page: current, pageSize: size };
}

// One save: the same rules and writes for the screen (source SCREEN) and the import confirm (source EXCEL). `rows` = [{ employmentId, entries:[{ leaveTypeId, days }] }].
async function saveRows(actor, source, { asOn, note, rows }) {
  const context = await loadContext(actor);
  const dateMessage = checkAsOn(asOn, context.policy.accrualStartDate);
  if (dateMessage) throw errors.validation(dateMessage, { asOn: [dateMessage] });
  const universe = await loadUniverse(actor, context.policy.accrualStartDate);

  const failures = [];
  const entries = [];
  let rowNo = 0;
  for (const row of rows) {
    const employee = universe.byEmployment.get(row.employmentId);
    if (!employee) {
      failures.push({ empNo: null, employmentId: row.employmentId, message: "Employee not found." });
      continue;
    }
    for (const entry of row.entries) {
      rowNo += 1;
      entries.push({ rowNo, empNo: String(employee.empNo), leaveTypeId: entry.leaveTypeId, leaveTypeCode: context.names.get(entry.leaveTypeId)?.code ?? String(entry.leaveTypeId), days: entry.days });
    }
  }
  const employees = new Map([...universe.byEmployment.values()].map((e) => [e.empNo, { employmentId: e.employmentId, categoryId: e.categoryId }]));
  const existing = await ledgerRepository.listOpeningKeys([...new Set(rows.map((r) => r.employmentId))]);
  const plan = planOpeningRows({ asOn, accrualStartDate: context.policy.accrualStartDate, entries, employees, allowed: context.allowed, limits: context.limits, existing });
  for (const p of plan.problems) failures.push({ empNo: Number(p.empNo) || null, employmentId: employees.get(Number(p.empNo))?.employmentId ?? null, message: p.message });

  const byEmployment = new Map();
  for (const v of plan.valid) {
    if (!byEmployment.has(v.employmentId)) byEmployment.set(v.employmentId, { empNo: v.empNo, entries: [] });
    byEmployment.get(v.employmentId).entries.push({ leaveTypeId: v.leaveTypeId, days: v.days });
  }
  let saved = 0;
  let skipped = plan.skipped.length;
  const deferrals = []; // design section 8: an employee whose payroll month is Locked / Finalised is not written and is left for a later save, never a failure
  for (const [employmentId, group] of byEmployment) {
    try {
      const result = await leaveLedgerService.openingBalances(actor, employmentId, { asOn, note, entries: group.entries });
      saved += result.saved;
      skipped += result.skipped.length;
    } catch (error) {
      if (isMonthLockedError(error)) {
        deferrals.push({ empNo: group.empNo, employmentId, message: error.message });
        continue;
      }
      // Only a message the application wrote is shown; a database or validation-library error gets the generic text.
      failures.push({ empNo: group.empNo, employmentId, message: error instanceof AppError ? String(error.message).slice(0, 200) : "This employee could not be saved." });
    }
  }
  const { ip } = await getRequestContext();
  await auditService.record({
    actorUserId: actor.id,
    campusId: actor.activeCampusId,
    ipAddress: ip,
    entityType: "leave_balance_entries",
    eventType: "LEAVE_BALANCE_ADJUSTED",
    summary: `Opening balances saved (${source}): ${saved} balances for ${byEmployment.size} employees`,
    newValues: { source, saved, skipped, failed: failures.length, employees: byEmployment.size, ...(deferrals.length > 0 ? { deferred: deferrals.length } : {}) },
  });
  return { saved, skipped, failed: failures.length, failures, ...(deferrals.length > 0 ? { deferred: deferrals.length, deferrals } : {}) };
}

const slug = (text) => String(text ?? "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "all";

export const leaveOpeningBulkService = {
  // The grid: employees of the chosen organization / department (with child departments by default) and the leave types they may get a balance of.
  // Nothing is listed until an organization or a department is chosen. A bad department or organization is "not found".
  async listSheet(actor, query = {}) {
    const sheet = await readSheet(actor, query, { page: query.page, pageSize: query.pageSize });
    const { context } = sheet;
    return {
      asOn: defaultAsOn(context.policy.accrualStartDate),
      note: DEFAULT_NOTE,
      accrualStartDate: context.policy.accrualStartDate,
      organizations: sheet.organizations,
      departments: sheet.ordered.map((d) => ({ id: d.id, name: d.name, organizationId: d.organizationId, depth: d.depth })),
      columns: sheet.columns,
      rows: sheet.rows,
      total: sheet.total,
      page: sheet.page,
      pageSize: sheet.pageSize,
    };
  },

  // The cells typed on the grid -> one OPENING balance each, employee by employee. Returns { saved, skipped, failed, failures: [{ empNo, message }] }.
  async saveBulk(actor, input) {
    await requireCampusWide(actor);
    const data = openingSaveSchema.parse(input);
    return saveRows(actor, "SCREEN", data);
  },

  // The Excel template of the chosen department(s): { fileName, buffer }. Cells already recorded are filled (grey) so they are visible and skipped.
  async templateFor(actor, query = {}) {
    const sheet = await readSheet(actor, query, { all: true });
    if (sheet.query.departmentId == null && sheet.query.organizationId == null) throw errors.validation("Choose a department first.");
    const { context } = sheet;
    const asOn = defaultAsOn(context.policy.accrualStartDate);
    const columns = sheet.columns.map((c) => ({ code: c.code, name: c.name }));
    const codeById = new Map(sheet.columns.map((c) => [c.leaveTypeId, c.code]));
    const rows = sheet.rows.map((r) => {
      const existing = {};
      for (const [leaveTypeId, cell] of Object.entries(r.cells)) if (cell.existing != null) existing[codeById.get(Number(leaveTypeId))] = cell.existing;
      return { empNo: r.empNo, fullName: r.fullName, category: r.categoryName, department: r.departmentName, existing };
    });
    const department = sheet.ordered.find((d) => d.id === sheet.query.departmentId);
    return { fileName: `opening-balances-${slug(department?.name)}-${asOn}.xlsx`, buffer: await buildTemplate({ asOn, columns, rows }) };
  },

  // Reads a filled file and says what would happen. Writes NOTHING. Returns { asOn, valid, skipped, problems, counts }.
  async previewImport(actor, buffer) {
    await requireCampusWide(actor);
    const context = await loadContext(actor);
    const parsed = await parseSheet(buffer, { knownCodes: [...context.typeByCode.keys()] });
    const asOn = parsed.asOn ?? defaultAsOn(context.policy.accrualStartDate);
    const universe = await loadUniverse(actor, context.policy.accrualStartDate);
    const employees = new Map([...universe.byEmpNo].map(([empNo, e]) => [empNo, { employmentId: e.employmentId, categoryId: e.categoryId }]));

    const entries = [];
    for (const row of parsed.rows) {
      for (const [code, days] of Object.entries(row.cells)) entries.push({ rowNo: row.rowNo, empNo: row.empNo, leaveTypeId: context.typeByCode.get(code), leaveTypeCode: code, days });
    }
    const employmentIds = [...new Set(parsed.rows.map((r) => universe.byEmpNo.get(Number(r.empNo))?.employmentId).filter(Boolean))];
    const existing = await ledgerRepository.listOpeningKeys(employmentIds);
    const plan = planOpeningRows({ asOn, accrualStartDate: context.policy.accrualStartDate, entries, employees, allowed: context.allowed, limits: context.limits, existing });

    const codeOf = (leaveTypeId) => context.names.get(leaveTypeId)?.code ?? String(leaveTypeId);
    const problems = [
      ...parsed.problems.map((p) => ({ rowNo: p.rowNo, empNo: "", leaveTypeCode: null, message: p.message })),
      ...plan.problems.map((p) => ({ rowNo: p.rowNo, empNo: p.empNo, leaveTypeCode: p.leaveTypeCode, message: p.message })),
    ].sort((a, b) => a.rowNo - b.rowNo);
    const valid = plan.valid.map((v) => ({ ...v, leaveTypeCode: codeOf(v.leaveTypeId) }));
    const skipped = plan.skipped.map((s) => ({ ...s, leaveTypeCode: codeOf(s.leaveTypeId) }));
    return { asOn, valid, skipped, problems, counts: { valid: valid.length, skipped: skipped.length, problems: problems.length, employees: new Set(valid.map((v) => v.employmentId)).size } };
  },

  // Saves the `valid` rows of a preview (only employmentId, leaveTypeId and days are used; every row is checked again).
  async confirmImport(actor, input) {
    await requireCampusWide(actor);
    const data = openingConfirmSchema.parse(input);
    const grouped = new Map();
    for (const row of data.rows) {
      if (!grouped.has(row.employmentId)) grouped.set(row.employmentId, []);
      grouped.get(row.employmentId).push({ leaveTypeId: row.leaveTypeId, days: row.days });
    }
    return saveRows(actor, "EXCEL", { asOn: data.asOn, note: data.note, rows: [...grouped].map(([employmentId, entries]) => ({ employmentId, entries })) });
  },

  // The file of problem rows (same layout every time) for HR to fix and upload again.
  async errorFile(actor, problems) {
    await requireCampusWide(actor);
    const list = (Array.isArray(problems) ? problems : []).slice(0, SHEET_MAX).map((p) => ({
      rowNo: Number(p?.rowNo) || 0,
      empNo: String(p?.empNo ?? "").slice(0, 20),
      leaveTypeCode: p?.leaveTypeCode == null ? null : String(p.leaveTypeCode).slice(0, 10),
      message: String(p?.message ?? "").slice(0, 300),
    }));
    return buildErrorFile(list);
  },
};
