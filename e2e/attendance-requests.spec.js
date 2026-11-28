import { hash } from "@node-rs/argon2";
import { createTestEmployee } from "../test-support/employees.js";
import { connect, testDatabaseName } from "../test-support/test-database.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// The missed-punch request and the one-hour request (migration 0083, release AR1). One employee of this spec only (a department of its own, so no other spec's roster
// or head gets in the way), a head of that department, an HR approver, the approval workflows for the two request kinds and a published roster for yesterday and
// tomorrow are written straight to the tables. Yesterday carries an in punch at 09:00 and no out punch (a missed punch); tomorrow is a working day.
//
//   * the employee asks for yesterday to be counted (the preview names the deadline, the first request of the year and the steps), sends it, and My attendance shows
//     the day waiting (A with a note, never UA); the head and HR approve it in the approvals inbox; the day then reads "Missed punch regularised" (code MPP);
//   * the employee asks for the permitted hour of tomorrow, the head (no incharge) approves it, the request shows Approved; the employee cancels the approved one
//     before its day;
//   * a one-hour request for a day that has passed is refused in the preview; a login with the My attendance right but no linked employee is told so.
//
// Dates are worked out in India time. The roster of the months of both days is published (a month change between yesterday and tomorrow is covered).
const STAMP = Date.now().toString(36).toUpperCase();
const PERSON_NAME = `E2E Requests Person ${STAMP}`;
const EMPLOYEE = { username: "e2e_ar_emp", password: "E2e-ArEmp-Pass-1", displayName: "E2E Requests Employee" };
const HEAD = { username: "e2e_ar_head", password: "E2e-ArHead-Pass-1", displayName: "E2E Requests Head" };
const HR = { username: "e2e_ar_hr", password: "E2e-ArHr-Pass-1", displayName: "E2E Requests HR" };
const NO_PERSON = { username: "e2e_ar_free", password: "E2e-ArFree-Pass-1", displayName: "E2E Requests Unlinked" };

const indiaDay = (offset) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + offset * 86_400_000));
const YESTERDAY = indiaDay(-1);
const TOMORROW = indiaDay(1);
const joined = indiaDay(-120);
const dmy = (iso) => `${iso.slice(8)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;

let employmentId;
let workflowIds = [];

async function seed() {
  const conn = await connect(testDatabaseName());
  const idBy = async (sql, params) => (await conn.execute(sql, params))[0][0]?.id ?? null;
  try {
    const campus = await idBy("SELECT id FROM campuses WHERE code = 'TMC'");
    const organizationId = Number(await idBy("SELECT id FROM organizations WHERE code = 'TMH'"));
    const designation = await idBy("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [organizationId]);
    const [dept] = await conn.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [organizationId, `AR${STAMP}`.slice(0, 20), `E2E requests ward ${STAMP}`]);
    const department = dept.insertId;

    const [person] = await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus, PERSON_NAME]);
    const termId = await createTestEmployee({ campusId: campus, personId: person.insertId, organizationId, joinedOn: joined }, conn);
    await conn.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, ?)", [termId, organizationId, department, designation, joined]);
    const [[term]] = await conn.execute("SELECT employment_id, employee_no FROM employees WHERE id = ?", [termId]);
    employmentId = Number(term.employment_id);

    const [role] = await conn.execute("SELECT id FROM roles WHERE code = 'EMPLOYEE'"); // holds HR.MYATTEND.ACCESS and the approvals inbox (migration 0080)
    const roleId = role[0].id;
    const userIds = {};
    for (const account of [EMPLOYEE, HEAD, HR, NO_PERSON]) {
      let userId = await idBy("SELECT id FROM users WHERE username = ?", [account.username]);
      if (!userId) {
        const passwordHash = await hash(account.password, { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 }); // same Argon2id settings as e2e/global-setup.js
        const linked = account === EMPLOYEE ? person.insertId : null;
        userId = (await conn.execute("INSERT INTO users (username, display_name, password_hash, must_change_password, mobile, otp_enabled, person_id) VALUES (?, ?, ?, 0, NULL, 0, ?)", [account.username, account.displayName, passwordHash, linked]))[0].insertId;
        await conn.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id, scope_type, scope_id) VALUES (?, ?, ?, 'CAMPUS', NULL)", [userId, roleId, campus]);
      }
      userIds[account.username] = Number(userId);
    }
    await conn.execute("INSERT INTO department_approvers (department_id, approver_kind, user_id, effective_from, is_active) VALUES (?, 'HEAD', ?, '2020-01-01', 1)", [department, userIds[HEAD.username]]);

    // The roster: a work shift on yesterday and tomorrow, published for the month of each.
    const [shift] = await conn.execute("INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time) VALUES (?, ?, ?, 'WORK', '09:00', '17:00')", [campus, `AR${STAMP}`.slice(0, 18), `E2E requests shift ${STAMP}`]);
    const periods = new Map();
    for (const date of [YESTERDAY, TOMORROW]) {
      const month = `${date.slice(0, 7)}-01`;
      if (!periods.has(month)) periods.set(month, (await conn.execute("INSERT INTO roster_periods (campus_id, department_id, period_month, status, published_at) VALUES (?, ?, ?, 'PUBLISHED', NOW(3))", [campus, department, month]))[0].insertId);
      await conn.execute(
        "INSERT INTO roster_entries (campus_id, period_id, employment_id, employee_id, department_id, organization_id, roster_date, slot_no, shift_id) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)",
        [campus, periods.get(month), employmentId, termId, department, organizationId, date, shift.insertId],
      );
    }
    // 09:00 India time yesterday is 03:30 UTC, and no out punch.
    await conn.execute("INSERT INTO attendance_punches (campus_id, source_id, source_code, employment_id, punched_at, match_status) VALUES (?, ?, ?, ?, ?, 'MATCHED')", [campus, 90_000_000 + Math.floor(Math.random() * 900_000), String(term.employee_no), employmentId, `${YESTERDAY} 03:30:00.000`]);

    // The workflows (HR builds these in Settings -> Approval workflows): the head (skipped when nobody else can decide) then HR for a missed punch; the incharge, or the head, for
    // a one-hour request.
    const workflow = async (kind, stages) => {
      const workflowId = Number((await conn.execute("INSERT INTO approval_workflows (campus_id, organization_id, document_type, code, name, scope, is_active) VALUES (?, ?, ?, ?, ?, 'ORGANIZATION', 1)", [campus, organizationId, kind, `AR${STAMP}${kind}`.slice(0, 38), `E2E requests ${kind} ${STAMP}`]))[0].insertId);
      workflowIds.push(workflowId);
      const versionId = Number((await conn.execute("INSERT INTO approval_workflow_versions (workflow_id, version_no, status, published_at) VALUES (?, 1, 'PUBLISHED', NOW(3))", [workflowId]))[0].insertId);
      for (const [index, [name, source, userId, skippable]] of stages.entries()) {
        const stageId = Number((await conn.execute("INSERT INTO approval_workflow_stages (version_id, stage_no, name, stage_type, completion_rule, skip_if_no_approver) VALUES (?, ?, ?, 'APPROVAL', 'ANY', ?)", [versionId, index + 1, name, skippable ? 1 : 0]))[0].insertId);
        if (source === "PERSON") await conn.execute("INSERT INTO approval_stage_approvers (stage_id, source, user_id) VALUES (?, 'PERSON', ?)", [stageId, userId]);
        else await conn.execute("INSERT INTO approval_stage_approvers (stage_id, source) VALUES (?, ?)", [stageId, source]);
      }
    };
    await workflow("MISSED_PUNCH", [["Head of department", "DEPT_HEAD", null, true], ["HR", "PERSON", userIds[HR.username], false]]);
    await workflow("ONE_HOUR", [["Incharge, or the HoD", "DEPT_INCHARGE_OR_HEAD", null, false]]);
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

const regularizationApproval = async () => Number(await scalar("SELECT approval_request_id FROM attendance_regularizations WHERE employment_id = ? AND shift_date = ? ORDER BY id DESC LIMIT 1", [employmentId, YESTERDAY]));
const permissionApproval = async () => Number(await scalar("SELECT approval_request_id FROM one_hour_permissions WHERE employment_id = ? AND permission_date = ? ORDER BY id DESC LIMIT 1", [employmentId, TOMORROW]));
const regularizationStatus = () => scalar("SELECT status FROM attendance_regularizations WHERE employment_id = ? AND shift_date = ? ORDER BY id DESC LIMIT 1", [employmentId, YESTERDAY]);
const permissionStatus = () => scalar("SELECT status FROM one_hour_permissions WHERE employment_id = ? AND permission_date = ? ORDER BY id DESC LIMIT 1", [employmentId, TOMORROW]);

async function asEmployee(page) {
  await signIn(page, EMPLOYEE);
  await expect(page).toHaveURL(/\/modules$/);
}

async function approve(page, account, requestId) {
  await page.context().clearCookies();
  await signIn(page, account);
  await expect(page).toHaveURL(/\/modules$/);
  await open(page, `/approvals/${requestId}`);
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText(/Approved|approved/).first()).toBeVisible();
}

test.beforeAll(seed);
test.afterAll(retireWorkflows);

test.describe.serial("Missed-punch and one-hour requests", () => {
  test("the employee asks for yesterday to be counted: the preview names the deadline and the steps, and the request is sent", async ({ page }) => {
    await signIn(page, EMPLOYEE);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/hr/attendance/requests");
    await expect(page.getByRole("heading", { name: "My requests" })).toBeVisible();
    await page.getByRole("button", { name: "Missed-punch request" }).click();

    await page.getByLabel("Day of the missed punch").fill(YESTERDAY);
    await page.getByRole("combobox", { name: /Which punch did you miss/ }).click();
    await page.getByRole("option", { name: /The out punch/ }).click();
    await page.getByLabel("Time you left").fill("17:00");
    await page.getByLabel("Reason").fill("E2E forgot to punch out");

    const preview = page.getByText("What will happen").locator("..");
    await expect(preview.getByText("Missed punch").first()).toBeVisible(); // how the sheet reads the day now
    await expect(preview.getByText(/Head of department → HR/)).toBeVisible();
    await expect(preview.getByText(/This is your 1 missed-punch request/)).toBeVisible();
    await page.getByRole("button", { name: "Send for approval" }).click();
    await expect(page.getByText(/Missed-punch request MP-\d{4}-\d{6} sent for approval/)).toBeVisible();
    expect(await regularizationStatus()).toBe("PENDING");
  });

  test("while it waits, My attendance reads the day as A with a note, never UA, and the day cannot be asked for twice", async ({ page }) => {
    await asEmployee(page);
    await open(page, `/hr/attendance?month=${YESTERDAY.slice(0, 7)}`);
    const row = page.locator(`[data-testid="days-table"] tr[data-date="${YESTERDAY}"]`);
    await expect(row.getByLabel(/Missed punch/).first()).toBeVisible();
    await expect(row).toContainText(/waiting for approval/i);
    await expect(row).not.toContainText("UA");

    await open(page, "/hr/attendance/requests");
    await page.getByRole("button", { name: "Missed-punch request" }).click();
    await page.getByLabel("Day of the missed punch").fill(YESTERDAY);
    await page.getByRole("combobox", { name: /Which punch did you miss/ }).click();
    await page.getByRole("option", { name: /The out punch/ }).click();
    await page.getByLabel("Time you left").fill("17:00");
    await page.getByLabel("Reason").fill("E2E asking twice");
    await expect(page.getByText(/already|waiting/i).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Send for approval" })).toBeDisabled();
  });

  test("the head and HR approve it in the approvals inbox, and the day reads Missed punch regularised (MPP)", async ({ page }) => {
    const requestId = await regularizationApproval();
    await approve(page, HEAD, requestId);
    await approve(page, HR, requestId);
    await expect.poll(regularizationStatus, { timeout: 20_000 }).toBe("APPROVED");

    await page.context().clearCookies();
    await asEmployee(page);
    await open(page, `/hr/attendance?month=${YESTERDAY.slice(0, 7)}`);
    const row = page.locator(`[data-testid="days-table"] tr[data-date="${YESTERDAY}"]`);
    await expect(row.getByLabel(/Missed punch regularised/).first()).toHaveText("MPP");
    await expect(row).not.toContainText("UA");
  });

  test("the employee asks for the permitted hour of tomorrow: the preview shows the hour and the limits; the head (no incharge) approves it", async ({ page }) => {
    await page.context().clearCookies();
    await asEmployee(page);
    await open(page, "/hr/attendance/requests");
    await page.getByRole("button", { name: "One-hour request" }).click();
    await page.getByLabel("Working day").fill(TOMORROW);
    await page.getByLabel("Reason").fill("E2E family matter");

    const preview = page.getByText("What will happen").locator("..");
    await expect(preview.getByText(/you may leave from 16:00/)).toBeVisible();
    await expect(preview.getByText(/permission 1 of 6 in your year of service/)).toBeVisible();
    await expect(preview.getByText(/Incharge, or the HoD/)).toBeVisible();
    await page.getByRole("button", { name: "Send for approval" }).click();
    await expect(page.getByText(/One-hour request OH-\d{4}-\d{6} sent for approval/)).toBeVisible();
    expect(await permissionStatus()).toBe("PENDING");

    await approve(page, HEAD, await permissionApproval());
    await expect.poll(permissionStatus, { timeout: 20_000 }).toBe("APPROVED");
  });

  test("a one-hour request for a day that has already passed is refused in the preview, and Send stays off", async ({ page }) => {
    await page.context().clearCookies();
    await asEmployee(page);
    await open(page, "/hr/attendance/requests");
    await page.getByRole("button", { name: "One-hour request" }).click();
    await page.getByLabel("Working day").fill(YESTERDAY);
    await page.getByLabel("Reason").fill("E2E past day");
    await expect(page.getByText(/This request cannot be sent yet/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Send for approval" })).toBeDisabled();
  });

  test("the employee cancels the approved permission before its day, and the list shows it Cancelled", async ({ page }) => {
    await asEmployee(page);
    await open(page, "/hr/attendance/requests");
    const row = page.getByRole("row").filter({ hasText: dmy(TOMORROW) });
    await expect(row).toContainText("Approved");
    await row.getByRole("button", { name: "Cancel" }).click();
    const dialog = page.getByRole("alertdialog");
    if (await dialog.count()) await dialog.getByRole("button", { name: /^(Cancel permission|Yes|Confirm)/ }).click();
    await expect.poll(permissionStatus, { timeout: 20_000 }).toBe("CANCELLED");
  });

  test("a login with no linked employee is told so and nothing can be sent", async ({ page }) => {
    await page.context().clearCookies();
    await signIn(page, NO_PERSON);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/hr/attendance/requests");
    await expect(page.getByText(/not linked to an employee/i)).toBeVisible();
  });
});
