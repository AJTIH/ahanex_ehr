import { hash } from "@node-rs/argon2";
import { createTestEmployee } from "../test-support/employees.js";
import { connect, testDatabaseName } from "../test-support/test-database.js";
import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

const STAMP = Date.now().toString(36).toUpperCase();
const FIRST = { name: `E2E Employee ${STAMP}`, renamed: `E2E Renamed ${STAMP}` };
const SECOND = { name: `E2E Second ${STAMP}` };
const NUMBER_FORMAT = /^\d+$/; // the Emp ID and the Emp No are issued by the system, as plain numbers
const ORGANIZATION = "Travancore Medicity Hospital";
const DEPARTMENT = "Human Resources";
const NEW_DEPARTMENT = "Finance & Accounts";
const DESIGNATION = "Manager";
const CATEGORY = "Permanent (Permanent)";

// The joining date is limited to 30 days back (HR policy), so the dates of this spec are counted from today, not fixed.
const dayOffset = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const JOINED = dayOffset(-20);
const LEFT_ON = dayOffset(-5); // after the joining date, not in the future
const CHANGE_FROM = dayOffset(-10);
const DAY_BEFORE_CHANGE = dayOffset(-11);
// The master rows the add form needs (blood group, religion, grade and the region chain). Idempotent.
const INTAKE = { bloodGroup: "E2E A+", religion: "E2E Faith", grade: "E2E Grade", locality: "E2E Locality" };
async function ensureIntakeMasters() {
  const conn = await connect(testDatabaseName());
  try {
    const [[campus]] = await conn.execute("SELECT id FROM campuses WHERE code = 'TMC'");
    for (const [table, name] of [["blood_groups", INTAKE.bloodGroup], ["religions", INTAKE.religion], ["grades", INTAKE.grade]]) {
      await conn.execute(`INSERT IGNORE INTO ${table} (campus_id, name) VALUES (?, ?)`, [campus.id, name]);
    }
    await conn.execute("INSERT IGNORE INTO nationalities (campus_id, name) VALUES (?, 'E2E Nation')", [campus.id]);
    const [[nation]] = await conn.execute("SELECT id FROM nationalities WHERE campus_id = ? AND name = 'E2E Nation'", [campus.id]);
    await conn.execute("INSERT IGNORE INTO states (campus_id, nationality_id, name) VALUES (?, ?, 'E2E State')", [campus.id, nation.id]);
    const [[state]] = await conn.execute("SELECT id FROM states WHERE nationality_id = ? AND name = 'E2E State'", [nation.id]);
    await conn.execute("INSERT IGNORE INTO districts (campus_id, state_id, name) VALUES (?, ?, 'E2E District')", [campus.id, state.id]);
    const [[district]] = await conn.execute("SELECT id FROM districts WHERE state_id = ? AND name = 'E2E District'", [state.id]);
    await conn.execute("INSERT IGNORE INTO localities (campus_id, district_id, name, pincode) VALUES (?, ?, ?, '691001')", [campus.id, district.id, INTAKE.locality]);
  } finally {
    await conn.end();
  }
}

// An account of this spec only: it opens the Employees menu for the whole campus (a menu right is never scoped) but may
// VIEW employees of one organization only, the dental college.
const EMP_SCOPED = { username: "e2e_emp_scoped", password: "E2e-EmpScoped-Pass-1", displayName: "E2E Employee Scoped" };
const IN_SCOPE = { name: "E2E Scope Dental Person", no: 9_000_000_001 };
const OUT_OF_SCOPE = { name: "E2E Scope Hospital Person", no: 9_000_000_002 };

const rowOf = (page, name) => page.getByRole("row").filter({ has: page.getByText(name, { exact: true }) });
// The filters are the second header row of the table (the Search box, the selects and Reset sit in it).
const filters = (page) => page.getByRole("row", { name: "Filter the employees" });
const idOf = (name) => scalar("SELECT e.id FROM employees e JOIN persons p ON p.id = e.person_id WHERE p.full_name = ?", [name]);
const numberOf = async (name) => String(await scalar("SELECT e.employee_no FROM employees e JOIN persons p ON p.id = e.person_id WHERE p.full_name = ?", [name]));
const empIdOf = async (name) => String(await scalar("SELECT m.emp_id FROM employments m JOIN employees e ON e.employment_id = m.id JOIN persons p ON p.id = e.person_id WHERE p.full_name = ?", [name]));
const serverError = (page, text) => page.getByRole("alert").filter({ hasText: text }).first();

// Opens a drop-down and picks an item, retrying the pair if the page was not ready for the click yet, then waits for
// the list to close (e2e/scopes.spec.js). A list of six or more is a type-to-filter field whose items are buttons.
async function choose(page, label, item, within = page) {
  const trigger = within.getByLabel(label, { exact: true });
  await expect(async () => {
    await trigger.click();
    await page
      .getByRole("option", { name: item, exact: true })
      .or(page.getByRole("dialog").getByRole("button", { name: item, exact: true }))
      .first()
      .click({ timeout: 4000 });
  }).toPass({ timeout: 20_000 });
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
}

async function applyFilters(page) {
  // There is no Apply button: a select applies when chosen, the search applies on Enter.
  await filters(page).getByLabel("Search").press("Enter");
  await page.waitForLoadState("networkidle");
}

async function openEdit(page, name) {
  await open(page, `/hr/employees/${await idOf(name)}/edit`);
  await expect(page.getByRole("heading", { name: "Edit employee" })).toBeVisible();
}

// Fills every required field of the add form (not the joining date, which the callers choose) without saving.
async function fillAddForm(page, name) {
  await open(page, "/hr/employees/new");
  await page.getByLabel("Full name").fill(name);
  await choose(page, "Employment category", CATEGORY);
  await choose(page, "Organization", ORGANIZATION);
  await choose(page, "Department", DEPARTMENT);
  await choose(page, "Designation", DESIGNATION);
  await page.getByLabel("Mobile number").fill("9876543210");
  await choose(page, "Gender", "Female");
  await choose(page, "Blood group", INTAKE.bloodGroup);
  await choose(page, "Religion", INTAKE.religion);
  await choose(page, "Grade", INTAKE.grade);
  await page.getByRole("checkbox", { name: "Same as permanent" }).click();
  await page.getByLabel("Address line 1").fill("12 Temple Road");
  await page.getByLabel("Region (locality)").fill("E2E Loc");
  await page.getByRole("button", { name: "Search" }).last().click();
  await page.getByRole("option", { name: new RegExp(INTAKE.locality) }).click();
}

async function addEmployee(page, name, { joinedOn } = {}) {
  await fillAddForm(page, name);
  if (joinedOn) await page.getByLabel("Joined on").fill(joinedOn);
  await page.getByRole("button", { name: "Add employee" }).click();
  // A new employee goes straight to the profile page to enter the rest; the list is opened again for the checks that follow.
  await expect(page).toHaveURL(/\/hr\/employees\/\d+\/profile$/);
  await open(page, `/hr/employees?q=${encodeURIComponent(name)}`);
}

// The rows of the "Organization, department and designation history" card (the page has a term table as well).
const historyRows = (page) =>
  page
    .locator("[data-slot=card]")
    .filter({ has: page.getByText("Organization, department and designation history", { exact: true }) })
    .getByRole("row");

test.describe.serial("employees (Super Administrator)", () => {
  test.beforeAll(ensureIntakeMasters);

  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the Employees menu is in the HRM sidebar and the list opens with its filters", async ({ page }) => {
    await open(page, "/hr/employees");
    await expect(page.getByRole("heading", { name: "Employees", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Employees" }).first()).toBeVisible();
    await expect(filters(page)).toBeVisible();
    await expect(page.getByRole("link", { name: /Add employee/ })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Pagination" })).toBeVisible();
  });

  test("validation messages come from the shadcn Field and block the save", async ({ page }) => {
    await open(page, "/hr/employees/new");
    await expect(page.getByLabel("Emp No", { exact: true })).toBeDisabled(); // generated when saved
    await expect(page.getByLabel("Department", { exact: true })).toBeDisabled(); // until an organization is chosen
    await page.getByRole("button", { name: "Add employee" }).click();
    await expect(page.getByText("Enter the full name.")).toBeVisible();
    await expect(page.getByText("Choose an organization.")).toBeVisible();
    await expect(page.getByText("Choose a department.")).toBeVisible();
    await expect(page.getByText("Choose a designation.")).toBeVisible();
    await expect(page.getByText("Choose an employment category.")).toBeVisible();
    await expect(page).toHaveURL(/\/hr\/employees\/new$/);
  });

  test("the joining date outside the window, and a missing mobile number, are refused with their messages", async ({ page }) => {
    await open(page, "/hr/employees/new");
    await page.getByRole("button", { name: "Add employee" }).click();
    await expect(page.getByText("Enter the mobile number.")).toBeVisible();
    await fillAddForm(page, `E2E Window ${STAMP}`);
    await page.getByLabel("Joined on").fill(dayOffset(-45));
    await page.getByRole("button", { name: "Add employee" }).click();
    await expect(page.getByText("Joining date cannot be back-dated more than 30 days.")).toBeVisible();
    await page.getByLabel("Joined on").fill(dayOffset(45));
    await page.getByRole("button", { name: "Add employee" }).click();
    await expect(page.getByText("Joining date cannot be more than 30 days ahead.")).toBeVisible();
    await expect(page).toHaveURL(/\/hr\/employees\/new$/);
  });

  test("adds an employee: the Emp No is generated, the first assignment starts on the joining date, and it is audited", async ({ page }) => {
    await addEmployee(page, FIRST.name, { joinedOn: JOINED });

    FIRST.no = await numberOf(FIRST.name);
    FIRST.empId = await empIdOf(FIRST.name);
    expect(FIRST.no).toMatch(NUMBER_FORMAT);
    expect(FIRST.empId).toMatch(NUMBER_FORMAT);
    const row = rowOf(page, FIRST.name);
    await expect(row.getByText(FIRST.no, { exact: true }).first()).toBeVisible(); // the Emp ID and the Emp No may be the same digits
    await expect(row.getByText("Permanent", { exact: true })).toBeVisible();
    await expect(row.getByText(DEPARTMENT, { exact: true })).toBeVisible();
    await expect(row.getByText("Active", { exact: true })).toBeVisible();

    const id = await idOf(FIRST.name);
    expect(await scalar("SELECT COUNT(*) FROM employment_assignments WHERE employee_id = ?", [id])).toBe(1);
    expect(await scalar("SELECT DATE_FORMAT(effective_from, '%Y-%m-%d') FROM employment_assignments WHERE employee_id = ? AND effective_to IS NULL", [id])).toBe(JOINED);
    expect(await scalar("SELECT status FROM employees WHERE id = ?", [id])).toBe("ACTIVE");
    // The profile was written with the employee: grade, gender and both addresses (the region filled district and state).
    expect(await scalar("SELECT COUNT(*) FROM person_profiles pp JOIN employees e ON e.person_id = pp.person_id WHERE e.id = ? AND pp.grade_id IS NOT NULL AND pp.gender = 'FEMALE'", [id])).toBe(1);
    expect(await scalar("SELECT COUNT(*) FROM person_addresses a JOIN employees e ON e.person_id = a.person_id WHERE e.id = ? AND a.district_id IS NOT NULL AND a.state_id IS NOT NULL", [id])).toBe(2);
    // One employment (the Emp ID) holds the first term (the Emp No), in the Permanent category.
    expect(await scalar("SELECT COUNT(*) FROM employments m JOIN employees e ON e.employment_id = m.id WHERE e.id = ? AND m.ended_on IS NULL", [id])).toBe(1);
    expect(await scalar("SELECT c.stage FROM employment_categories c JOIN employees e ON e.employment_category_id = c.id WHERE e.id = ?", [id])).toBe("PERMANENT");
    expect(
      await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'CREATE' AND entity_type = 'employees' AND summary = ?", [`Employee ${FIRST.no} added`]),
    ).toBe(1);
  });

  test("a second employee gets the next number, and one person record each", async ({ page }) => {
    await addEmployee(page, SECOND.name);
    SECOND.no = await numberOf(SECOND.name);
    expect(SECOND.no).toMatch(NUMBER_FORMAT);
    expect(SECOND.no).not.toBe(FIRST.no);
    expect(Number(SECOND.no)).toBeGreaterThan(Number(FIRST.no));
    expect(await empIdOf(SECOND.name)).not.toBe(FIRST.empId);
    expect(await scalar("SELECT COUNT(*) FROM persons WHERE full_name IN (?, ?)", [FIRST.name, SECOND.name])).toBe(2);
    // No joining date was given: the first assignment starts today.
    expect(await scalar("SELECT COUNT(*) FROM employment_assignments WHERE employee_id = ? AND effective_to IS NULL", [await idOf(SECOND.name)])).toBe(1);
  });

  test("the table has no Emp ID column and no Apply button; the filters sit in the table head", async ({ page }) => {
    await open(page, "/hr/employees");
    await expect(page.getByRole("columnheader", { name: "Emp ID", exact: true })).toHaveCount(0);
    await expect(page.getByRole("columnheader", { name: "Emp No", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Apply" })).toHaveCount(0);
    await expect(page.locator("thead").getByLabel("Search")).toBeVisible();
    await expect(page.locator("thead").getByLabel("Status", { exact: true })).toBeVisible();
  });

  test("pressing Enter in the search applies it, and a select applies the moment it is chosen", async ({ page }) => {
    await open(page, "/hr/employees");
    await filters(page).getByLabel("Search").fill(FIRST.no);
    await expect(page).not.toHaveURL(/[?&]q=/); // typing alone does nothing
    await filters(page).getByLabel("Search").press("Enter");
    await expect(page).toHaveURL(new RegExp(`[?&]q=${FIRST.no}`));
    await expect(rowOf(page, FIRST.name)).toBeVisible();

    await choose(page, "Status", "Left", filters(page));
    await expect(page).toHaveURL(/[?&]status=LEFT/);
    await expect(rowOf(page, FIRST.name)).toHaveCount(0);
    await filters(page).getByRole("button", { name: "Reset" }).click();
    await expect(page).toHaveURL(/\/hr\/employees(\?size=\d+)?$/);
  });

  test("the rows per page follow the screen height: ?size= is set, the pager keeps it, and a taller window shows more", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    await open(page, "/hr/employees");
    await expect(page).toHaveURL(/[?&]size=\d+/);
    const small = Number(new URL(page.url()).searchParams.get("size"));
    expect(small).toBeGreaterThanOrEqual(5);
    expect(small).toBeLessThan(50);
    expect(await page.locator("tbody tr").count()).toBeLessThanOrEqual(small);
    const next = page.getByRole("link", { name: /Next/ });
    if (await next.count()) {
      await next.click();
      await expect(page).toHaveURL(new RegExp(`[?&]size=${small}`));
      await expect(page).toHaveURL(/[?&]page=2/);
    }

    await page.setViewportSize({ width: 1280, height: 1400 });
    await expect(async () => {
      expect(Number(new URL(page.url()).searchParams.get("size"))).toBeGreaterThan(small);
    }).toPass({ timeout: 10_000 });
  });

  test("a fixed-term employee shows how many days are left, green to red; permanent staff show none", async ({ page }) => {
    const conn = await connect(testDatabaseName());
    const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const cases = [
      { name: `E2E Term Far ${STAMP}`, offset: 200, text: /\(\d+ days to go\)/, tone: "text-success" },
      { name: `E2E Term Mid ${STAMP}`, offset: 60, text: /\(\d+ days to go\)/, tone: "text-warning" },
      { name: `E2E Term Near ${STAMP}`, offset: 10, text: /\(\d+ days to go\)/, tone: "text-destructive" },
      { name: `E2E Term Over ${STAMP}`, offset: -5, text: /\(\d+ days overdue\)/, tone: "text-destructive" },
    ];
    try {
      const [[campus]] = await conn.execute("SELECT id FROM campuses WHERE code = 'TMC'");
      const [[org]] = await conn.execute("SELECT id FROM organizations WHERE code = 'TMH'");
      const [[contract]] = await conn.execute("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'CONTRACT' ORDER BY id LIMIT 1", [campus.id]);
      test.skip(!contract, "The test database has no Contract employment category.");
      for (const c of cases) {
        const [p] = await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus.id, c.name]);
        const id = await createTestEmployee({ campusId: campus.id, personId: p.insertId, organizationId: org.id }, conn);
        await conn.execute("UPDATE employees SET employment_category_id = ?, term_end = ? WHERE id = ?", [contract.id, day(c.offset), id]);
      }
    } finally {
      await conn.end();
    }

    for (const c of cases) {
      await open(page, `/hr/employees?q=${encodeURIComponent(c.name)}`);
      const stage = rowOf(page, c.name).getByRole("cell").nth(2);
      await expect(stage).toContainText("Contract");
      const note = stage.locator("span", { hasText: c.text });
      await expect(note).toBeVisible();
      await expect(note).toHaveClass(new RegExp(c.tone));
    }

    // A permanent employee has no end day, so no note.
    await open(page, `/hr/employees?q=${encodeURIComponent(FIRST.renamed ?? FIRST.name)}`);
    await expect(page.locator("tbody").getByText(/days to go|days overdue/)).toHaveCount(0);
  });

  test("the search finds an employee by Emp No or name, on the server, and Reset clears it", async ({ page }) => {
    await open(page, "/hr/employees");
    await filters(page).getByLabel("Search").fill(FIRST.no);
    await applyFilters(page);
    await expect(page).toHaveURL(new RegExp(`[?&]q=${FIRST.no}`));
    await expect(rowOf(page, FIRST.name)).toBeVisible();
    await expect(rowOf(page, SECOND.name)).toHaveCount(0);

    await filters(page).getByLabel("Search").fill(SECOND.name.toLowerCase());
    await applyFilters(page);
    await expect(rowOf(page, SECOND.name)).toBeVisible();
    await expect(rowOf(page, FIRST.name)).toHaveCount(0);

    await filters(page).getByLabel("Search").fill(`nobody-${STAMP}`);
    await applyFilters(page);
    await expect(page.getByText("No employees match these filters.")).toBeVisible();

    await filters(page).getByRole("button", { name: "Reset" }).click();
    await expect(page).toHaveURL(/\/hr\/employees(\?size=\d+)?$/);
    await expect(rowOf(page, FIRST.name)).toBeVisible();
    await expect(rowOf(page, SECOND.name)).toBeVisible();
  });

  test("the stage filter is applied on the server", async ({ page }) => {
    await open(page, "/hr/employees");
    await choose(page, "Stage", "Trainee", filters(page));
    await applyFilters(page);
    await expect(page).toHaveURL(/[?&]stage=TRAINEE/);
    await expect(rowOf(page, FIRST.name)).toHaveCount(0);
    await choose(page, "Stage", "Permanent", filters(page));
    await applyFilters(page);
    await expect(page).toHaveURL(/[?&]stage=PERMANENT/);
    await expect(rowOf(page, FIRST.name)).toBeVisible();
    await filters(page).getByRole("button", { name: "Reset" }).click();
    await expect(page).toHaveURL(/\/hr\/employees(\?size=\d+)?$/);
  });

  test("the organization filter is applied on the server", async ({ page }) => {
    await open(page, "/hr/employees");
    await choose(page, "Organization", "Travancore Dental College", filters(page));
    await applyFilters(page);
    await expect(page).toHaveURL(/[?&]organizationId=\d+/);
    await expect(rowOf(page, FIRST.name)).toHaveCount(0);
    await choose(page, "Organization", ORGANIZATION, filters(page));
    await applyFilters(page);
    await expect(rowOf(page, FIRST.name)).toBeVisible();
  });

  test("edits the name; the Emp No is read-only and stays the same; the change is audited", async ({ page }) => {
    await open(page, "/hr/employees");
    await rowOf(page, FIRST.name).getByRole("link", { name: `Edit ${FIRST.name}` }).click();
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("heading", { name: "Edit employee" })).toBeVisible();
    await expect(page.getByLabel("Emp No", { exact: true })).toBeDisabled();
    await expect(page.getByLabel("Emp No", { exact: true })).toHaveValue(FIRST.no);
    await expect(page.getByLabel("Organization", { exact: true })).toBeEnabled(); // a transfer keeps both numbers

    await page.getByLabel("Full name").fill(FIRST.renamed);
    await page.getByRole("button", { name: "Save changes" }).click();

    await expect(page).toHaveURL(/\/hr\/employees(\?size=\d+)?$/);
    await expect(rowOf(page, FIRST.renamed).getByText(FIRST.no, { exact: true }).first()).toBeVisible();
    await expect(rowOf(page, FIRST.name)).toHaveCount(0);
    expect(await numberOf(FIRST.renamed)).toBe(FIRST.no);
    expect(await empIdOf(FIRST.renamed)).toBe(FIRST.empId);
    expect(await scalar("SELECT COUNT(*) FROM persons WHERE full_name = ?", [FIRST.name])).toBe(0); // the same person row was renamed
    expect(
      await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'UPDATE' AND entity_type = 'employees' AND entity_id = ? AND summary = ?", [
        await idOf(FIRST.renamed),
        `Employee ${FIRST.no} updated`,
      ]),
    ).toBe(1);
  });

  test("a department change needs its effective date, then closes the old assignment and shows two history rows", async ({ page }) => {
    await openEdit(page, FIRST.renamed);
    await expect(page.getByText("Organization, department and designation history")).toBeVisible();
    await expect(page.getByText("Terms of this employment")).toBeVisible();
    await expect(historyRows(page)).toHaveCount(2); // the heading row and the first assignment
    await expect(historyRows(page).nth(1)).toContainText("Current");
    await expect(page.getByLabel("Change effective from")).toBeDisabled();

    await choose(page, "Department", NEW_DEPARTMENT);
    await expect(page.getByLabel("Change effective from")).toBeEnabled();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(serverError(page, "takes effect")).toBeVisible();

    // Not on or before the day the current assignment started.
    await page.getByLabel("Change effective from").fill(JOINED);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(serverError(page, `after ${JOINED}`)).toBeVisible();

    await page.getByLabel("Change effective from").fill(CHANGE_FROM);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/hr\/employees(\?size=\d+)?$/);
    await expect(rowOf(page, FIRST.renamed).getByText(NEW_DEPARTMENT, { exact: true })).toBeVisible();

    await openEdit(page, FIRST.renamed);
    await expect(historyRows(page)).toHaveCount(3);
    const current = historyRows(page).nth(1);
    await expect(current).toContainText(NEW_DEPARTMENT);
    await expect(current).toContainText(CHANGE_FROM);
    await expect(current).toContainText("Current");
    const previous = historyRows(page).nth(2);
    await expect(previous).toContainText(DEPARTMENT);
    await expect(previous).toContainText(JOINED);
    await expect(previous).toContainText(DAY_BEFORE_CHANGE); // the day before the new one starts

    const id = await idOf(FIRST.renamed);
    expect(await scalar("SELECT COUNT(*) FROM employment_assignments WHERE employee_id = ?", [id])).toBe(2);
    expect(await scalar("SELECT COUNT(*) FROM employment_assignments WHERE employee_id = ? AND effective_to IS NULL", [id])).toBe(1);
  });

  test("marking as left needs the date; the employee then shows only under status Left or All", async ({ page }) => {
    await openEdit(page, FIRST.renamed);
    await expect(page.getByLabel("Left on")).toBeDisabled();
    await choose(page, "Status", "Left");
    await expect(page.getByLabel("Left on")).toBeEnabled();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Enter the day the employee left.")).toBeVisible();
    await expect(page).toHaveURL(/\/edit$/);

    await page.getByLabel("Left on").fill(LEFT_ON);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(serverError(page, "why the employment ended")).toBeVisible(); // the end reason is required
    await expect(page).toHaveURL(/\/edit$/);

    await choose(page, "Why the employment ended", "Resigned");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/hr\/employees(\?size=\d+)?$/);

    // The default list is the people who work here now.
    await expect(rowOf(page, SECOND.name)).toBeVisible();
    await expect(rowOf(page, FIRST.renamed)).toHaveCount(0);

    await choose(page, "Status", "Left", filters(page));
    await applyFilters(page);
    await expect(page).toHaveURL(/[?&]status=LEFT/);
    await expect(rowOf(page, FIRST.renamed).getByText("Left", { exact: true })).toBeVisible();
    await expect(rowOf(page, SECOND.name)).toHaveCount(0);

    await choose(page, "Status", "All", filters(page));
    await applyFilters(page);
    await expect(page).toHaveURL(/[?&]status=ALL/);
    await expect(rowOf(page, FIRST.renamed)).toBeVisible();
    await expect(rowOf(page, SECOND.name)).toBeVisible();

    const id = await idOf(FIRST.renamed);
    expect(await scalar("SELECT status FROM employees WHERE id = ?", [id])).toBe("LEFT");
    expect(await scalar("SELECT DATE_FORMAT(left_on, '%Y-%m-%d') FROM employees WHERE id = ?", [id])).toBe(LEFT_ON);
    // The employment ends with it, with the reason.
    expect(await scalar("SELECT m.end_reason FROM employments m JOIN employees e ON e.employment_id = m.id WHERE e.id = ?", [id])).toBe("RESIGNED");
    expect(await scalar("SELECT DATE_FORMAT(m.ended_on, '%Y-%m-%d') FROM employments m JOIN employees e ON e.employment_id = m.id WHERE e.id = ?", [id])).toBe(LEFT_ON);
    // Nothing is deleted: both assignments are kept, the open one was closed on the leaving day.
    expect(await scalar("SELECT COUNT(*) FROM employment_assignments WHERE employee_id = ?", [id])).toBe(2);
    expect(await scalar("SELECT COUNT(*) FROM employment_assignments WHERE employee_id = ? AND effective_to IS NULL", [id])).toBe(0);
    expect(await scalar("SELECT DATE_FORMAT(MAX(effective_to), '%Y-%m-%d') FROM employment_assignments WHERE employee_id = ?", [id])).toBe(LEFT_ON);
    expect(
      await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'UPDATE' AND entity_type = 'employees' AND summary = ?", [`Employee ${FIRST.no} marked as left`]),
    ).toBe(1);
  });

  test("an employee who has left cannot change department or be set back to Active (add the person again instead)", async ({ page }) => {
    await openEdit(page, FIRST.renamed);
    await expect(historyRows(page)).toHaveCount(3);
    await expect(historyRows(page).filter({ hasText: "Current" })).toHaveCount(0); // no open assignment
    await expect(page.getByLabel("Why the employment ended")).toHaveCount(0); // asked once, when the employment ended

    await choose(page, "Department", DEPARTMENT);
    await page.getByLabel("Change effective from").fill("2026-08-01");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(serverError(page, "current term")).toBeVisible();

    await openEdit(page, FIRST.renamed);
    await choose(page, "Status", "Active");
    await expect(page.getByLabel("Left on")).toBeDisabled();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(serverError(page, "cannot be switched back on")).toBeVisible();
    await expect(page).toHaveURL(/\/edit$/);

    const id = await idOf(FIRST.renamed);
    expect(await scalar("SELECT status FROM employees WHERE id = ?", [id])).toBe("LEFT");
    expect(await scalar("SELECT DATE_FORMAT(left_on, '%Y-%m-%d') FROM employees WHERE id = ?", [id])).toBe(LEFT_ON);
    expect(await scalar("SELECT COUNT(*) FROM employment_assignments WHERE employee_id = ?", [id])).toBe(2);
  });

  test("an employee id that does not exist is not found", async ({ page }) => {
    await open(page, "/hr/employees/999999999/edit");
    await expect(page.getByRole("heading", { name: /doesn.t exist/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  });
});

test.describe("employees (Viewer: holds none of the employee rights)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("a viewer is refused the list, the Add page and an employee's page", async ({ page }) => {
    for (const url of ["/hr/employees", "/hr/employees/new", "/hr/employees/1/edit"]) {
      await open(page, url);
      await expect(page.getByRole("heading", { name: /have access/ }), url).toBeVisible();
    }
  });

  test("a viewer is not offered the HRM module at all", async ({ page }) => {
    await expect(page.getByRole("navigation", { name: "Modules" }).getByText("CRM", { exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Modules" }).getByText("HRM", { exact: true })).toHaveCount(0);
  });
});

test.describe("employees (a user whose View right covers one organization)", () => {
  // Idempotent: Playwright starts a new worker (and runs this again) after a failed test.
  test.beforeAll(async () => {
    const conn = await connect(testDatabaseName());
    const idBy = async (sql, params) => (await conn.execute(sql, params))[0][0]?.id ?? null;
    try {
      const campus = await idBy("SELECT id FROM campuses WHERE code = 'TMC'");
      const hospital = await idBy("SELECT id FROM organizations WHERE code = 'TMH'");
      const dental = await idBy("SELECT id FROM organizations WHERE code = 'TDC'");

      // The menu right for the whole campus; the View right through a second role, held for the dental college only.
      for (const [code, name, permission] of [
        ["E2E_EMP_MENU", "E2E employees menu", "HR.EMPLOYEE.ACCESS"],
        ["E2E_EMP_READER", "E2E employee reader", "HR.EMPLOYEE.VIEW"],
      ]) {
        await conn.execute("INSERT IGNORE INTO roles (code, name, is_system) VALUES (?, ?, 0)", [code, name]);
        await conn.execute(
          "INSERT IGNORE INTO role_permissions (role_id, permission_id) SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = ? WHERE r.code = ?",
          [permission, code],
        );
      }
      let userId = await idBy("SELECT id FROM users WHERE username = ?", [EMP_SCOPED.username]);
      if (!userId) {
        // Same Argon2id settings as e2e/global-setup.js.
        const passwordHash = await hash(EMP_SCOPED.password, { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 });
        const [result] = await conn.execute(
          "INSERT INTO users (username, display_name, password_hash, must_change_password, mobile, otp_enabled) VALUES (?, ?, ?, 0, NULL, 0)",
          [EMP_SCOPED.username, EMP_SCOPED.displayName, passwordHash],
        );
        userId = result.insertId;
        const roleId = (code) => idBy("SELECT id FROM roles WHERE code = ?", [code]);
        await conn.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id, scope_type, scope_id) VALUES (?, ?, ?, 'CAMPUS', NULL)", [userId, await roleId("E2E_EMP_MENU"), campus]);
        await conn.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id, scope_type, scope_id) VALUES (?, ?, ?, 'ORGANIZATION', ?)", [userId, await roleId("E2E_EMP_READER"), campus, dental]);
      }

      // One employee in each organization, written straight to the tables (the dental college has no seeded masters).
      const ensureMaster = async (table, organizationId, code, name) => {
        await conn.execute(`INSERT IGNORE INTO ${table} (organization_id, code, name) VALUES (?, ?, ?)`, [organizationId, code, name]);
        return idBy(`SELECT id FROM ${table} WHERE organization_id = ? AND code = ?`, [organizationId, code]);
      };
      const ensureEmployee = async (person, organizationId, departmentId, designationId) => {
        if (await idBy("SELECT id FROM employees WHERE campus_id = ? AND employee_no = ?", [campus, person.no])) return;
        const [p] = await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus, person.name]);
        const employeeId = await createTestEmployee({ campusId: campus, personId: p.insertId, organizationId, employeeNo: person.no }, conn);
        await conn.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2026-01-05')", [employeeId, organizationId, departmentId, designationId]);
      };
      await ensureEmployee(
        IN_SCOPE,
        dental,
        await ensureMaster("departments", dental, "E2EEMPD", "E2E Dental Department"),
        await ensureMaster("designations", dental, "E2EEMPG", "E2E Dental Designation"),
      );
      await ensureEmployee(
        OUT_OF_SCOPE,
        hospital,
        await ensureMaster("departments", hospital, "E2EEMPH", "E2E Hospital Department"),
        await ensureMaster("designations", hospital, "E2EEMPJ", "E2E Hospital Designation"),
      );
    } finally {
      await conn.end();
    }
  });

  test.beforeEach(async ({ page }) => {
    await signIn(page, EMP_SCOPED);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the list shows only the employees of that organization, whatever the filters say", async ({ page }) => {
    await open(page, "/hr/employees");
    await expect(page.getByRole("heading", { name: "Employees", exact: true })).toBeVisible();
    await expect(rowOf(page, IN_SCOPE.name)).toBeVisible();
    await expect(rowOf(page, OUT_OF_SCOPE.name)).toHaveCount(0);

    // Asking for everything, or for the other employee by number, never reaches outside the scope.
    await open(page, "/hr/employees?status=ALL");
    await expect(rowOf(page, IN_SCOPE.name)).toBeVisible();
    await expect(rowOf(page, OUT_OF_SCOPE.name)).toHaveCount(0);
    await open(page, `/hr/employees?q=${OUT_OF_SCOPE.no}`);
    await expect(page.getByText("No employees match these filters.")).toBeVisible();
    const hospital = await scalar("SELECT id FROM organizations WHERE code = 'TMH'");
    await open(page, `/hr/employees?organizationId=${hospital}&status=ALL`);
    await expect(page.getByText("No employees match these filters.")).toBeVisible();
    await expect(rowOf(page, OUT_OF_SCOPE.name)).toHaveCount(0);
  });

  test("it can open an employee of its organization read-only, and is offered neither Add nor Save", async ({ page }) => {
    await open(page, "/hr/employees");
    await expect(page.getByRole("link", { name: /Add employee/ })).toHaveCount(0);
    await rowOf(page, IN_SCOPE.name).getByRole("link", { name: `View ${IN_SCOPE.name}` }).click();
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("heading", { name: "View employee" })).toBeVisible();
    await expect(page.getByLabel("Full name")).toBeDisabled();
    await expect(page.getByLabel("Full name")).toHaveValue(IN_SCOPE.name);
    await expect(page.getByLabel("Emp No", { exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Back" })).toBeVisible();
    await expect(historyRows(page).nth(1)).toContainText("E2E Dental Department");
  });

  test("an employee of another organization is refused by the server, not just hidden", async ({ page }) => {
    await open(page, `/hr/employees/${await idOf(OUT_OF_SCOPE.name)}/edit`);
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
    await expect(page.getByText(OUT_OF_SCOPE.name)).toHaveCount(0);
  });

  test("the Add page is refused: it holds no Add right", async ({ page }) => {
    await open(page, "/hr/employees/new");
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
  });
});
