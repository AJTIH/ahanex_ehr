import { hash } from "@node-rs/argon2";
import { createTestEmployee } from "../test-support/employees.js";
import { connect, testDatabaseName } from "../test-support/test-database.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// Leave requests (migration 0080 must be applied: leave_applications, the Employee role and the leave rights; migration 0079 for the skippable stage). One leave
// type with a monthly rule and 12.0 days of ledger credit, one employee with a login (role Employee) linked to the person, a head and an HR approver (role
// Employee too: it holds the approvals inbox), and an organization-wide approval workflow for the two leave kinds are written straight to the tables, so the
// spec does not depend on what the seed or other specs left behind. The employee applies for two days on the My leave page (seeing the preview first); the head
// and HR approve in the approvals inbox; the ledger is debited; the employee cancels before the first day and the days come back.
const STAMP = Date.now().toString(36).toUpperCase();
const CODE = `LR${STAMP}`.slice(0, 10);
const TYPE_NAME = `E2E Request Leave ${STAMP}`;
const PERSON_NAME = `E2E Request Person ${STAMP}`;
const EMPLOYEE = { username: "e2e_lr_emp", password: "E2e-LrEmp-Pass-1", displayName: "E2E Leave Requester" };
const HEAD = { username: "e2e_lr_head", password: "E2e-LrHead-Pass-1", displayName: "E2E Leave Head" };
const HR = { username: "e2e_lr_hr", password: "E2e-LrHr-Pass-1", displayName: "E2E Leave HR" };
const FROM = "2030-03-05";
const TO = "2030-03-06";

let employmentId;
let employeeNo;
let organizationId;
let workflowIds = [];

async function seed() {
  const conn = await connect(testDatabaseName());
  const idBy = async (sql, params) => (await conn.execute(sql, params))[0][0]?.id ?? null;
  try {
    const campus = await idBy("SELECT id FROM campuses WHERE code = 'TMC'");
    organizationId = Number(await idBy("SELECT id FROM organizations WHERE code = 'TMH'"));
    const category = await idBy("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'PERMANENT' ORDER BY id LIMIT 1", [campus]);
    const department = await idBy("SELECT id FROM departments WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [organizationId]);
    const designation = await idBy("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [organizationId]);

    await conn.execute("INSERT IGNORE INTO leave_types (campus_id, code, name, is_paid, half_day_allowed, counts_for_weekly_off, gender_restriction, doctors_only, year_basis) VALUES (?, ?, ?, 1, 1, 1, 'ANY', 0, 'COMMON_DATE')", [campus, CODE, TYPE_NAME]);
    const typeId = await idBy("SELECT id FROM leave_types WHERE campus_id = ? AND code = ?", [campus, CODE]);
    await conn.execute("INSERT IGNORE INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year, credit_mode, min_service_months, max_balance, lapses_at_year_end, excludes_esi) VALUES (?, ?, 12, 'MONTHLY', 0, NULL, 0, 0)", [typeId, category]);

    let personId = await idBy("SELECT id FROM persons WHERE campus_id = ? AND full_name = ?", [campus, PERSON_NAME]);
    let employeeId;
    if (!personId) {
      personId = (await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus, PERSON_NAME]))[0].insertId;
      employeeId = await createTestEmployee({ campusId: campus, personId, organizationId, joinedOn: "2025-01-01" }, conn);
      await conn.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2025-01-01')", [employeeId, organizationId, department, designation]);
    } else {
      employeeId = await idBy("SELECT id FROM employees WHERE person_id = ? ORDER BY id LIMIT 1", [personId]);
    }
    const [[term]] = await conn.execute("SELECT employee_no, employment_id FROM employees WHERE id = ?", [employeeId]);
    employeeNo = String(term.employee_no);
    employmentId = Number(term.employment_id);
    const credited = await idBy("SELECT id FROM leave_balance_entries WHERE employment_id = ? AND leave_type_id = ? AND entry_kind = 'CREDIT' LIMIT 1", [employmentId, typeId]);
    if (!credited) await conn.execute("INSERT INTO leave_balance_entries (campus_id, employment_id, leave_type_id, cycle_start, entry_kind, days, effective_on, credit_key) VALUES (?, ?, ?, '2030-01-01', 'CREDIT', 12.0, '2030-01-01', 'M:e2e:1')", [campus, employmentId, typeId]);

    const [role] = await conn.execute("SELECT id FROM roles WHERE code = 'EMPLOYEE'");
    const roleId = role[0].id;
    const userIds = {};
    for (const account of [EMPLOYEE, HEAD, HR]) {
      let userId = await idBy("SELECT id FROM users WHERE username = ?", [account.username]);
      if (!userId) {
        const passwordHash = await hash(account.password, { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 }); // same Argon2id settings as e2e/global-setup.js
        const linked = account === EMPLOYEE ? personId : null;
        userId = (await conn.execute("INSERT INTO users (username, display_name, password_hash, must_change_password, mobile, otp_enabled, person_id) VALUES (?, ?, ?, 0, NULL, 0, ?)", [account.username, account.displayName, passwordHash, linked]))[0].insertId;
        await conn.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id, scope_type, scope_id) VALUES (?, ?, ?, 'CAMPUS', NULL)", [userId, roleId, campus]);
      }
      userIds[account.username] = Number(userId);
    }

    // An organization-wide workflow for each leave kind: stage 1 the head (skipped when nobody else can decide), stage 2 HR.
    for (const kind of ["LEAVE", "LEAVE_DIRECTOR"]) {
      const workflowId = Number((await conn.execute("INSERT INTO approval_workflows (campus_id, organization_id, document_type, code, name, scope, is_active) VALUES (?, ?, ?, ?, ?, 'ORGANIZATION', 1)", [campus, organizationId, kind, `E2E${kind}${STAMP}`.slice(0, 38), `E2E ${kind} ${STAMP}`]))[0].insertId);
      workflowIds.push(workflowId);
      const versionId = Number((await conn.execute("INSERT INTO approval_workflow_versions (workflow_id, version_no, status, published_at) VALUES (?, 1, 'PUBLISHED', NOW(3))", [workflowId]))[0].insertId);
      const s1 = Number((await conn.execute("INSERT INTO approval_workflow_stages (version_id, stage_no, name, stage_type, completion_rule, skip_if_no_approver) VALUES (?, 1, 'Head of department', 'APPROVAL', 'ANY', 1)", [versionId]))[0].insertId);
      await conn.execute("INSERT INTO approval_stage_approvers (stage_id, source, user_id) VALUES (?, 'PERSON', ?)", [s1, userIds[HEAD.username]]);
      const s2 = Number((await conn.execute("INSERT INTO approval_workflow_stages (version_id, stage_no, name, stage_type, completion_rule) VALUES (?, 2, 'HR', 'APPROVAL', 'ANY')", [versionId]))[0].insertId);
      await conn.execute("INSERT INTO approval_stage_approvers (stage_id, source, user_id) VALUES (?, 'PERSON', ?)", [s2, userIds[HR.username]]);
    }
  } finally {
    await conn.end();
  }
}

async function retireWorkflows() {
  const conn = await connect(testDatabaseName());
  try {
    for (const id of workflowIds) await conn.execute("UPDATE approval_workflows SET is_active = 0 WHERE id = ?", [id]);
  } finally {
    await conn.end();
  }
}

const ledgerSum = async () => Math.round(Number(await scalar("SELECT COALESCE(SUM(e.days), 0) FROM leave_balance_entries e JOIN leave_types lt ON lt.id = e.leave_type_id WHERE e.employment_id = ? AND lt.code = ?", [employmentId, CODE])) * 10);
const requestId = async () => Number(await scalar("SELECT approval_request_id FROM leave_applications WHERE employment_id = ? AND from_date = ? ORDER BY id DESC LIMIT 1", [employmentId, FROM]));

test.beforeAll(seed);
test.afterAll(retireWorkflows);

async function approve(page, account) {
  await page.context().clearCookies();
  await signIn(page, account);
  await expect(page).toHaveURL(/\/modules$/);
  await open(page, `/approvals/${await requestId()}`);
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText(/Approved|approved/).first()).toBeVisible();
}

test.describe.serial("Leave requests", () => {
  test("the employee applies on My leave, sees the preview, and sends the application for approval", async ({ page }) => {
    await signIn(page, EMPLOYEE);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/hr/leave/my");
    await expect(page.getByRole("heading", { name: "My leave" })).toBeVisible();
    await page.getByRole("button", { name: "Apply for leave" }).click();

    await page.getByRole("combobox", { name: /Leave type/ }).click();
    await page.getByRole("option", { name: new RegExp(`^${CODE} `) }).click();
    await page.getByLabel("From", { exact: true }).fill(FROM);
    await page.getByLabel("To", { exact: true }).fill(TO); // exact: "Switch to dark theme" also contains "to"
    await page.getByLabel(/Reason/).fill("E2E family event");

    const preview = page.getByText("What will happen").locator("..");
    await expect(preview.getByText(/2\.0 days of leave/)).toBeVisible();
    await expect(preview.getByText(/Head of department → HR/)).toBeVisible();
    await page.getByRole("button", { name: "Send for approval" }).click();
    await expect(page.getByText(/Leave application LV-\d{4}-\d{6} sent for approval/)).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM leave_applications WHERE employment_id = ? AND from_date = ? AND status = 'PENDING'", [employmentId, FROM])).toBe(1);
  });

  test("the head and HR approve in the approvals inbox, and the leave is taken off the balance", async ({ page }) => {
    const before = await ledgerSum();
    await approve(page, HEAD);
    await approve(page, HR);
    await expect.poll(async () => scalar("SELECT status FROM leave_applications WHERE employment_id = ? AND from_date = ? ORDER BY id DESC LIMIT 1", [employmentId, FROM]), { timeout: 20_000 }).toBe("APPROVED");
    expect(await ledgerSum()).toBe(before - 20);
  });

  test("the employee cancels the approved leave before its first day and the days come back", async ({ page }) => {
    const before = await ledgerSum();
    await page.context().clearCookies();
    await signIn(page, EMPLOYEE);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/hr/leave/my?year=2030");
    const row = page.getByRole("row").filter({ has: page.getByText("Approved", { exact: true }) });
    await row.getByRole("button", { name: "Cancel leave" }).click();
    await page.getByRole("button", { name: "Cancel the leave" }).click();
    await expect(page.getByText(/Leave application LV-\d{4}-\d{6} cancelled/)).toBeVisible();
    expect(await scalar("SELECT status FROM leave_applications WHERE employment_id = ? AND from_date = ? ORDER BY id DESC LIMIT 1", [employmentId, FROM])).toBe("CANCELLED");
    expect(await ledgerSum()).toBe(before + 20);
    expect(employeeNo).toBeTruthy();
  });
});
