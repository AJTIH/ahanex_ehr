import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";
import { actorFor } from "../../../../test-support/integration-actor.js";
import { nextEmployeeNo } from "../../../../test-support/employees.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));
// A fixed policy, so another test changing app_settings cannot move the accrual start these dates depend on.
const POLICY = { accrualStartDate: "2027-01-01", commonYearEnd: "12-31", categoryChangeYear: "RESTART", categoryChangeBalance: "HR_DECIDES", firstCredit: "JOINING_DAY" };
vi.mock("@/features/leave-balance/services/leaveCreditPolicyService", () => ({ leaveCreditPolicyService: { getPolicy: vi.fn(async () => POLICY) } }));

const { leaveOpeningBulkService } = await import("@/features/leave-balance/services/leaveOpeningBulkService");
const ExcelJS = (await import("exceljs")).default;

// The bulk opening-balance entry against a real MySQL: a department with a child department, two employees, one leave type of its own.
let CAMPUS;
let ORG;
let CATEGORY;
let DESIGNATION;
let TYPE;
let TYPE_CODE;
let parent;
let child;
let first;
let second;
let actor;

async function newDepartment(parentId = null) {
  const [r] = await db.execute("INSERT INTO departments (organization_id, parent_department_id, code, name) VALUES (?, ?, ?, ?)", [ORG, parentId, unique("OB").slice(0, 28), unique("Opening dept")]);
  return Number(r.insertId);
}

async function newEmployee(departmentId) {
  const [person] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Opening person")]);
  const personId = Number(person.insertId);
  const [employment] = await db.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on) VALUES (?, ?, ?, ?)", [CAMPUS, personId, nextEmployeeNo() + 10_000_000_000, "2025-01-01"]);
  const empNo = nextEmployeeNo();
  const [term] = await db.execute(
    "INSERT INTO employees (campus_id, person_id, employment_id, employment_category_id, organization_id, employee_no, term_start, status) VALUES (?, ?, ?, ?, ?, ?, '2025-01-01', 'ACTIVE')",
    [CAMPUS, personId, employment.insertId, CATEGORY, ORG, empNo],
  );
  await db.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2025-01-01')", [term.insertId, ORG, departmentId, DESIGNATION]);
  return { employmentId: Number(employment.insertId), empNo };
}

const openingRows = async (employmentId) => (await db.query("SELECT entry_kind, credit_key, days FROM leave_balance_entries WHERE employment_id = ? AND leave_type_id = ?", [employmentId, TYPE]))[0];

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  CATEGORY = Number((await one("SELECT id FROM employment_categories WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  DESIGNATION = Number((await db.execute("INSERT INTO designations (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("OB").slice(0, 28), unique("Opening designation")]))[0].insertId);
  TYPE_CODE = unique("O").slice(-10);
  TYPE = Number((await db.execute("INSERT INTO leave_types (campus_id, code, name, gender_restriction, doctors_only, is_active, year_basis) VALUES (?, ?, ?, 'ANY', 0, 1, 'COMMON_DATE')", [CAMPUS, TYPE_CODE, unique("Opening type")]))[0].insertId);
  await db.execute("INSERT INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year, credit_mode, min_service_months, max_balance, lapses_at_year_end, excludes_esi) VALUES (?, ?, 12, 'MONTHLY', 0, NULL, 1, 0)", [TYPE, CATEGORY]);
  parent = await newDepartment();
  child = await newDepartment(parent);
  first = await newEmployee(parent);
  second = await newEmployee(child);
  actor = await actorFor(await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS }), CAMPUS);
});
afterAll(closePool);

describe("leaveOpeningBulkService on MySQL", () => {
  it("lists the department and its child department, and only the department when children are switched off", async () => {
    const both = await leaveOpeningBulkService.listSheet(actor, { departmentId: parent, includeChildren: true });
    expect(both.rows.map((r) => r.empNo).sort()).toEqual([first.empNo, second.empNo].sort());
    expect(both.columns.map((c) => c.code)).toContain(TYPE_CODE);
    const only = await leaveOpeningBulkService.listSheet(actor, { departmentId: parent, includeChildren: false });
    expect(only.rows.map((r) => r.empNo)).toEqual([first.empNo]);
  });

  it("saves one OPENING row per filled cell, and a second save records nothing new and skips both", async () => {
    const rows = [{ employmentId: first.employmentId, entries: [{ leaveTypeId: TYPE, days: "5" }] }, { employmentId: second.employmentId, entries: [{ leaveTypeId: TYPE, days: "2.5" }] }];
    const input = { asOn: "2026-12-31", note: "Opening balance from old system", rows };
    expect(await leaveOpeningBulkService.saveBulk(actor, input)).toMatchObject({ saved: 2, skipped: 0, failed: 0 });
    expect(await openingRows(first.employmentId)).toEqual([{ entry_kind: "OPENING", credit_key: "OPENING", days: "5.0" }]);
    expect(await openingRows(second.employmentId)).toEqual([{ entry_kind: "OPENING", credit_key: "OPENING", days: "2.5" }]);
    expect(await leaveOpeningBulkService.saveBulk(actor, input)).toMatchObject({ saved: 0, skipped: 2, failed: 0 });
    expect(await openingRows(first.employmentId)).toHaveLength(1);
    const shown = await leaveOpeningBulkService.listSheet(actor, { departmentId: parent });
    expect(shown.rows.find((r) => r.empNo === first.empNo).cells[TYPE].existing).toBe("5.0");
  });

  it("a row that cannot be saved (a leave type the category does not allow) does not stop the other employee", async () => {
    const a = await newEmployee(parent);
    const b = await newEmployee(parent);
    const result = await leaveOpeningBulkService.saveBulk(actor, {
      asOn: "2026-12-31",
      note: "Opening balance from old system",
      rows: [{ employmentId: a.employmentId, entries: [{ leaveTypeId: 2_000_000_000, days: "3" }] }, { employmentId: b.employmentId, entries: [{ leaveTypeId: TYPE, days: "4" }] }],
    });
    expect(result).toMatchObject({ saved: 1, failed: 1 });
    expect(await openingRows(a.employmentId)).toHaveLength(0);
    expect(await openingRows(b.employmentId)).toHaveLength(1);
  });

  it("the template of a department, filled in and uploaded, previews its rows and confirm saves them", async () => {
    const third = await newEmployee(parent);
    const { buffer } = await leaveOpeningBulkService.templateFor(actor, { departmentId: parent });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const ws = wb.getWorksheet("Opening balances");
    let header = 0;
    ws.getRow(3).eachCell((cell, col) => {
      if (cell.value === TYPE_CODE) header = col;
    });
    let filledRow = 0;
    ws.eachRow((row, rowNo) => {
      if (rowNo > 3 && String(row.getCell(1).value) === String(third.empNo)) filledRow = rowNo;
    });
    ws.getRow(filledRow).getCell(header).value = 7;
    const preview = await leaveOpeningBulkService.previewImport(actor, Buffer.from(await wb.xlsx.writeBuffer()));
    expect(preview.counts.valid).toBe(1);
    expect(preview.valid[0]).toMatchObject({ empNo: third.empNo, employmentId: third.employmentId, days: "7.0" });
    const saved = await leaveOpeningBulkService.confirmImport(actor, { asOn: preview.asOn, note: "Opening balance from old system", rows: preview.valid });
    expect(saved).toMatchObject({ saved: 1, failed: 0 });
    expect(await openingRows(third.employmentId)).toEqual([{ entry_kind: "OPENING", credit_key: "OPENING", days: "7.0" }]);
  });
});
