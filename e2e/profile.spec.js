import { hash } from "@node-rs/argon2";
import { PNG_1X1, makePdf } from "../test-support/pdf.js";
import { createTestEmployee } from "../test-support/employees.js";
import { connect, testDatabaseName } from "../test-support/test-database.js";
import { ADMIN } from "./support/accounts.js";
import { expect, open, randomClientIp, scalar, signIn, test } from "./support/test.js";

// The employee profile page (/hr/employees/<employee id>/profile). Needs migrations 0048, 0049 and 0050 (the profile tables, the four list
// tables, and the encrypted Statutory / Bank tables) and a seeded database, plus the profile encryption keys in the test environment.
// One employee of the hospital is written straight to the tables; two accounts of this spec see it: a viewer (the profile View right
// for the whole campus, no Edit right) and a user whose View right covers the dental college only.
const STAMP = Date.now().toString(36).toUpperCase();
const NAME = `E2E Profile ${STAMP}`;
const REMARK = `E2E remark ${STAMP}`;
const STALE_MESSAGE = "This section was changed by someone else. Reload and try again.";
const ROW_STALE_MESSAGE = "This entry was changed by someone else. Reload and try again.";
const LEVEL = `E2E Level ${STAMP}`;
const COURSE = `E2E Course ${STAMP}`;
const COUNCIL = `E2E Council ${STAMP}`;
const RELATIVE = `E2E Relative ${STAMP}`;
const MRD = `E2E-${STAMP}`;
const SEEDED_RELATIVE = `E2E Seeded Relative ${STAMP}`;
const CERT_TITLE = `E2E Certificate ${STAMP}`;
const ID_TITLE = `E2E ID proof ${STAMP}`;
const ID_FILE = `e2e-idproof-${STAMP}.pdf`;

const PROF_VIEWER = { username: "e2e_prof_viewer", password: "E2e-ProfView-Pass-1", displayName: "E2E Profile Viewer" };
const PROF_SCOPED = { username: "e2e_prof_scoped", password: "E2e-ProfScope-Pass-1", displayName: "E2E Profile Scoped" };

// Statutory and Bank (sensitive): two accounts with the same profile rights, one with the "Allow sensitive-data access" switch on and
// one with it off; a second person for the "same PAN twice" check.
const SENS_USER = { username: "e2e_prof_sens", password: "E2e-ProfSens-Pass-1", displayName: "E2E Profile Sensitive" };
const NOSENS_USER = { username: "e2e_prof_nosens", password: "E2e-ProfNoSens-Pass-1", displayName: "E2E Profile No Sensitive" };
const SECOND_NAME = `E2E Profile Second ${STAMP}`;
const NOW = Date.now().toString();
const PAN = `${[...NOW.slice(-5)].map((digit) => "ABCDEFGHIJ"[digit]).join("")}${NOW.slice(-9, -5)}K`;
const DUPLICATE_MESSAGE = "This number is already recorded for another person.";

let employeeId;
let personId;
let secondEmployeeId;

// The menu rights for the whole campus (a menu right is never scoped) in one role; the View right in a second role, so it can be
// held for the whole campus (viewer) or for one organization only (scoped).
const MENU_ROLE = ["E2E_PROF_MENU", "E2E profile menu", ["HR.ACCESS", "HR.PROFILE.ACCESS"]];
const VIEW_ROLE = ["E2E_PROF_VIEW", "E2E profile viewer", ["HR.PROFILE.VIEW"]];
const SENS_ROLE = ["E2E_PROF_SENS", "E2E profile sensitive", ["HR.PROFILE.VIEW", "HR.PROFILE.EDIT", "HR.PROFILE.DOCUMENT", "HR.SENSITIVE.VIEW"]];

async function seed() {
  const conn = await connect(testDatabaseName());
  const idBy = async (sql, params) => (await conn.execute(sql, params))[0][0]?.id ?? null;
  try {
    const campus = await idBy("SELECT id FROM campuses WHERE code = 'TMC'");
    const hospital = await idBy("SELECT id FROM organizations WHERE code = 'TMH'");
    const dental = await idBy("SELECT id FROM organizations WHERE code = 'TDC'");

    // The masters the list sections choose from (idempotent by name).
    const ensureMaster = async (sql, params, insertSql, insertParams) => (await idBy(sql, params)) ?? (await conn.execute(insertSql, insertParams))[0].insertId;
    const level = await ensureMaster("SELECT id FROM education_levels WHERE campus_id = ? AND name = ?", [campus, LEVEL], "INSERT INTO education_levels (campus_id, name) VALUES (?, ?)", [campus, LEVEL]);
    await ensureMaster("SELECT id FROM courses WHERE education_level_id = ? AND name = ?", [level, COURSE], "INSERT INTO courses (campus_id, education_level_id, name) VALUES (?, ?, ?)", [campus, level, COURSE]);
    await ensureMaster("SELECT id FROM registration_councils WHERE campus_id = ? AND name = ?", [campus, COUNCIL], "INSERT INTO registration_councils (campus_id, name) VALUES (?, ?)", [campus, COUNCIL]);

    for (const [code, name, permissions] of [MENU_ROLE, VIEW_ROLE, SENS_ROLE]) {
      await conn.execute("INSERT IGNORE INTO roles (code, name, is_system) VALUES (?, ?, 0)", [code, name]);
      for (const permission of permissions) {
        await conn.execute("INSERT IGNORE INTO role_permissions (role_id, permission_id) SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = ? WHERE r.code = ?", [permission, code]);
      }
    }
    const roleId = (code) => idBy("SELECT id FROM roles WHERE code = ?", [code]);
    const ensureUser = async (account, viewScope) => {
      if (await idBy("SELECT id FROM users WHERE username = ?", [account.username])) return;
      // Same Argon2id settings as e2e/global-setup.js.
      const passwordHash = await hash(account.password, { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 });
      const [user] = await conn.execute("INSERT INTO users (username, display_name, password_hash, must_change_password, mobile, otp_enabled) VALUES (?, ?, ?, 0, NULL, 0)", [account.username, account.displayName, passwordHash]);
      await conn.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id, scope_type, scope_id) VALUES (?, ?, ?, 'CAMPUS', NULL)", [user.insertId, await roleId("E2E_PROF_MENU"), campus]);
      await conn.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id, scope_type, scope_id) VALUES (?, ?, ?, ?, ?)", [user.insertId, await roleId("E2E_PROF_VIEW"), campus, viewScope ? "ORGANIZATION" : "CAMPUS", viewScope ?? null]);
    };
    await ensureUser(PROF_VIEWER, null);
    await ensureUser(PROF_SCOPED, dental);

    // The two sensitive-rights accounts: the same roles, only the user's own switch differs (users.sensitive_access).
    const ensureSensitiveUser = async (account, switchOn) => {
      if (!(await idBy("SELECT id FROM users WHERE username = ?", [account.username]))) {
        const passwordHash = await hash(account.password, { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 });
        const [user] = await conn.execute("INSERT INTO users (username, display_name, password_hash, must_change_password, mobile, otp_enabled) VALUES (?, ?, ?, 0, NULL, 0)", [account.username, account.displayName, passwordHash]);
        for (const code of ["E2E_PROF_MENU", "E2E_PROF_SENS"]) {
          await conn.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id, scope_type, scope_id) VALUES (?, ?, ?, 'CAMPUS', NULL)", [user.insertId, await roleId(code), campus]);
        }
      }
      await conn.execute("UPDATE users SET sensitive_access = ? WHERE username = ?", [switchOn ? 1 : 0, account.username]);
    };
    await ensureSensitiveUser(SENS_USER, true);
    await ensureSensitiveUser(NOSENS_USER, false);

    // A second person (and term) in the hospital, for the "same PAN on another person" check.
    {
      const secondPersonId = await idBy("SELECT id FROM persons WHERE campus_id = ? AND full_name = ?", [campus, SECOND_NAME]);
      if (secondPersonId) {
        secondEmployeeId = await idBy("SELECT id FROM employees WHERE person_id = ? ORDER BY id LIMIT 1", [secondPersonId]);
      } else {
        const [person] = await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus, SECOND_NAME]);
        secondEmployeeId = await createTestEmployee({ campusId: campus, personId: person.insertId, organizationId: hospital }, conn);
        const dept = await idBy("SELECT id FROM departments WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [hospital]);
        const desg = await idBy("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [hospital]);
        await conn.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2026-01-05')", [secondEmployeeId, hospital, dept, desg]);
      }
    }

    // The employee of the hospital (idempotent: a new worker after a failed test runs this again).
    personId = await idBy("SELECT id FROM persons WHERE campus_id = ? AND full_name = ?", [campus, NAME]);
    if (!personId) {
      const [person] = await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus, NAME]);
      personId = person.insertId;
      employeeId = await createTestEmployee({ campusId: campus, personId, organizationId: hospital }, conn);
      const dept = await idBy("SELECT id FROM departments WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [hospital]);
      const desg = await idBy("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [hospital]);
      await conn.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2026-01-05')", [employeeId, hospital, dept, desg]);
      // A relative written straight to the table, so the read-only test does not depend on what an earlier test added.
      await conn.execute("INSERT INTO person_relatives (person_id, relation, name, mrd_number) VALUES (?, 'Aunt', ?, ?)", [personId, SEEDED_RELATIVE, `${MRD}-S`]);
    } else {
      employeeId = await idBy("SELECT id FROM employees WHERE person_id = ? ORDER BY id LIMIT 1", [personId]);
    }
  } finally {
    await conn.end();
  }
}

// Opens a drop-down and picks an item, retrying the pair if the page was not ready for the click yet (same helper as e2e/employees.spec.js).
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

const profileUrl = () => `/hr/employees/${employeeId}/profile`;
const personal = (page) => page.locator("#personal");
const saveButton = (scope) => scope.getByRole("button", { name: "Save", exact: true });
// The form sections show their saved values; the fields are in a dialog behind the pencil in the card's corner. Returns the open dialog.
async function openEditor(page, id, name) {
  await page.locator(`#${id}`).getByRole("button", { name, exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}
// The dialog closes by itself when the save went through.
async function saveDialog(dialog) {
  await saveButton(dialog).click();
  await expect(dialog).toHaveCount(0);
}
// An entry of a repeating-row section (a list item).
const entry = (page, id, text) => page.locator(`#${id} li`).filter({ hasText: text });

test.beforeAll(async () => {
  await seed();
});

test.describe.serial("employee profile (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the Profile button on the employee page opens the profile", async ({ page }) => {
    await open(page, `/hr/employees/${employeeId}/edit`);
    await page.locator(`a[href="${profileUrl()}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/hr/employees/${employeeId}/profile$`));
    await expect(page.getByRole("heading", { name: NAME })).toBeVisible();
    await expect(page.getByText("Profile 0 of 5")).toBeVisible();
    for (const title of ["Personal details", "Contact and address", "Languages", "Verification"]) await expect(page.getByRole("region", { name: title })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Profile sections" }).getByRole("link", { name: "Contact" })).toBeVisible();
  });

  test("Personal is saved with a tick, survives a reload and leaves an audit row", async ({ page }) => {
    await open(page, profileUrl());
    const section = personal(page);
    const dialog = await openEditor(page, "personal", "Edit personal details");
    await dialog.getByLabel("Date of birth").fill("1990-04-12");
    await choose(page, "Gender", "Female", dialog);
    await dialog.getByLabel("Remarks", { exact: true }).fill(REMARK);
    await expect(dialog.getByText("You have unsaved changes in this section.")).toBeVisible();
    await saveDialog(dialog);
    await expect(section.getByText("Saved ✓")).toBeVisible();
    await expect(page.getByText("You have unsaved changes in this section.")).toHaveCount(0);
    // The card now shows what was saved.
    await expect(section.getByText("12 Apr 1990")).toBeVisible();
    await expect(section.getByText(REMARK, { exact: true })).toBeVisible();

    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(personal(page).getByText("12 Apr 1990")).toBeVisible();
    await expect(personal(page).getByText(REMARK, { exact: true })).toBeVisible();
    await expect(personal(page).getByText("Female", { exact: true })).toBeVisible();
    // ... and the form starts from it.
    const reopened = await openEditor(page, "personal", "Edit personal details");
    await expect(reopened.getByLabel("Date of birth")).toHaveValue("1990-04-12");
    await expect(reopened.getByLabel("Remarks", { exact: true })).toHaveValue(REMARK);
    await expect(reopened.getByLabel("Gender", { exact: true })).toContainText("Female");
    await reopened.getByRole("button", { name: "Cancel" }).click();
    await expect(reopened).toHaveCount(0);
    await expect(page.getByText("Profile 2 of 5")).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'person_profiles' AND entity_id = ?", [personId])).toBeGreaterThanOrEqual(1);
  });

  test("Contact and Languages save independently of Personal", async ({ page }) => {
    await open(page, profileUrl());
    const contact = page.locator("#contact");
    const contactDialog = await openEditor(page, "contact", "Edit contact and address");
    await contactDialog.getByLabel("Mobile number").fill("9876543210");
    await saveDialog(contactDialog);
    await expect(contact.getByText("Saved ✓")).toBeVisible();

    const languages = page.locator("#languages");
    const languagesDialog = await openEditor(page, "languages", "Edit languages");
    await languagesDialog.getByRole("checkbox", { name: "English: speak" }).click();
    await saveDialog(languagesDialog);
    await expect(languages.getByText("Saved ✓")).toBeVisible();

    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(page.locator("#contact").getByText("9876543210", { exact: true })).toBeVisible();
    await expect(entry(page, "languages", "English")).toContainText("Speak");
    const reopened = await openEditor(page, "languages", "Edit languages");
    await expect(reopened.getByRole("checkbox", { name: "English: speak" })).toBeChecked();
    await reopened.getByRole("button", { name: "Cancel" }).click();
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'persons' AND summary LIKE 'Profile languages%' AND entity_id = ?", [personId])).toBeGreaterThanOrEqual(1);
  });

  test("a save made from a stale page is refused with the Reload message", async ({ page, browser }) => {
    await open(page, profileUrl()); // this page now holds the token of Personal as it is

    // A second browser changes the same section and saves first.
    const other = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": randomClientIp() } });
    try {
      const second = await other.newPage();
      await signIn(second, ADMIN);
      await expect(second).toHaveURL(/\/modules$/);
      await open(second, profileUrl());
      const secondDialog = await openEditor(second, "personal", "Edit personal details");
      await secondDialog.getByLabel("Remarks", { exact: true }).fill(`${REMARK} (second browser)`);
      await saveDialog(secondDialog);
      await expect(personal(second).getByText("Saved ✓")).toBeVisible();
    } finally {
      await other.close();
    }

    const section = personal(page);
    const dialog = await openEditor(page, "personal", "Edit personal details");
    await dialog.getByLabel("Remarks", { exact: true }).fill(`${REMARK} (first browser)`);
    await saveButton(dialog).click();
    // A refused save keeps the dialog open with the message in it.
    await expect(dialog.getByText(STALE_MESSAGE)).toBeVisible();
    await dialog.getByRole("button", { name: "Reload" }).click();
    await expect(dialog.getByLabel("Remarks", { exact: true })).toHaveValue(`${REMARK} (second browser)`);
    await expect(page.getByText(STALE_MESSAGE)).toHaveCount(0);
    // After the reload the page holds the newest token again, so the next save goes through.
    await dialog.getByLabel("Remarks", { exact: true }).fill(`${REMARK} (first browser, after reload)`);
    await saveDialog(dialog);
    await expect(section.getByText("Saved ✓")).toBeVisible();
  });
});

// The four repeating-row sections. Serial: later tests use what earlier ones added.
test.describe.serial("employee profile lists (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("add a relative: the MRD number is required, the row shows as not verified and survives a reload", async ({ page }) => {
    await open(page, profileUrl());
    const relatives = page.locator("#relatives");
    await relatives.getByRole("button", { name: "Add relative", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Relation").fill("Mother");
    await dialog.getByLabel("Name", { exact: true }).fill(RELATIVE);
    await saveButton(dialog).click();
    await expect(dialog.getByText("Enter the MRD number.")).toBeVisible();
    await dialog.getByLabel(/MRD number/).fill(MRD.toLowerCase());
    await dialog.getByLabel("Approximate age").fill("64");
    await saveButton(dialog).click();
    await expect(dialog).toHaveCount(0);
    const row = entry(page, "relatives", RELATIVE);
    await expect(row).toContainText(MRD);
    await expect(row).toContainText("Not verified");
    await expect(row).toContainText("about 64 yrs");
    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(entry(page, "relatives", RELATIVE)).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'person_relatives' AND event_type = 'CREATE' AND JSON_EXTRACT(new_values, '$.personId') = ?", [personId])).toBeGreaterThanOrEqual(1);
  });

  test("the same MRD number twice on one person is refused with a plain message", async ({ page }) => {
    await open(page, profileUrl());
    await page.locator("#relatives").getByRole("button", { name: "Add relative", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Relation").fill("Aunt");
    await dialog.getByLabel("Name", { exact: true }).fill(`${RELATIVE} two`);
    await dialog.getByLabel(/MRD number/).fill(MRD);
    await saveButton(dialog).click();
    await expect(dialog.getByText("This MRD number is already listed for this person.")).toBeVisible();
  });

  test("add a qualification (the course list follows the level) and a registration with a past expiry shown as Expired", async ({ page }) => {
    await open(page, profileUrl());
    await page.locator("#qualifications").getByRole("button", { name: "Add qualification", exact: true }).click();
    let dialog = page.getByRole("dialog");
    await choose(page, "Education level", LEVEL, dialog);
    await choose(page, "Course", COURSE, dialog);
    await dialog.getByLabel("Year").fill("2015");
    await saveButton(dialog).click();
    await expect(dialog).toHaveCount(0);
    await expect(entry(page, "qualifications", COURSE)).toContainText("2015");

    await page.locator("#registrations").getByRole("button", { name: "Add registration", exact: true }).click();
    dialog = page.getByRole("dialog");
    await choose(page, "Registration council", COUNCIL, dialog);
    await dialog.getByLabel("Registration number").fill(`KNC-${STAMP}`);
    await dialog.getByLabel("Valid until", { exact: true }).fill("2001-02-03");
    await saveButton(dialog).click();
    await expect(dialog).toHaveCount(0);
    const row = entry(page, "registrations", `KNC-${STAMP}`);
    await expect(row).toContainText("Expired");
  });

  test("edit a relative, remove it, and bring it back from Show removed", async ({ page }) => {
    await open(page, profileUrl());
    const relatives = page.locator("#relatives");
    await relatives.getByRole("button", { name: `Edit relative ${RELATIVE}` }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Mobile").fill("9847011111");
    await saveButton(dialog).click();
    await expect(dialog).toHaveCount(0);

    await relatives.getByRole("button", { name: `Remove relative ${RELATIVE}` }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove", exact: true }).click();
    await expect(entry(page, "relatives", RELATIVE)).toHaveCount(0);
    await relatives.getByRole("switch", { name: /Show removed/ }).click();
    await expect(entry(page, "relatives", RELATIVE)).toContainText("Removed");
    await relatives.getByRole("button", { name: `Restore relative ${RELATIVE}` }).click();
    await expect(entry(page, "relatives", RELATIVE)).toBeVisible();
  });

  test("an edit made from a stale page is refused with the Reload message", async ({ page, browser }) => {
    await open(page, profileUrl()); // this page holds the row token as it is
    const other = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": randomClientIp() } });
    try {
      const second = await other.newPage();
      await signIn(second, ADMIN);
      await expect(second).toHaveURL(/\/modules$/);
      await open(second, profileUrl());
      await second.locator("#relatives").getByRole("button", { name: `Edit relative ${RELATIVE}` }).click();
      await second.getByRole("dialog").getByLabel("Address").fill("Second browser address");
      await saveButton(second.getByRole("dialog")).click();
      await expect(second.getByRole("dialog")).toHaveCount(0);
    } finally {
      await other.close();
    }
    await page.locator("#relatives").getByRole("button", { name: `Edit relative ${RELATIVE}` }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Address").fill("First browser address");
    await saveButton(dialog).click();
    await expect(dialog.getByText(ROW_STALE_MESSAGE)).toBeVisible();
    await dialog.getByRole("button", { name: "Reload" }).click();
    await expect(dialog).toHaveCount(0);
  });
});

test.describe("employee profile (a viewer without the Edit right)", () => {
  test("the page opens read only: the values only - no Edit button, no field, no Save button", async ({ page }) => {
    await signIn(page, PROF_VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, profileUrl());
    await expect(page.getByRole("heading", { name: NAME })).toBeVisible();
    await expect(saveButton(page)).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    for (const id of ["personal", "contact", "languages", "verification"]) {
      const card = page.locator(`#${id}`);
      await expect(card.getByRole("button", { name: /^Edit/ })).toHaveCount(0);
      await expect(card.getByRole("textbox")).toHaveCount(0);
      await expect(card.getByRole("checkbox")).toHaveCount(0);
      await expect(card.getByRole("combobox")).toHaveCount(0);
    }
    // The values are still there to read.
    // (the cards are written as lines of words: the person's own cards say so when nothing is recorded, else they show the values)
    await expect(page.locator("#personal").locator("p").first()).toBeVisible();
    await expect(page.locator("#contact").locator("p").first()).toBeVisible();
    await expect(page.getByText("View only", { exact: true })).toBeVisible();
    // The four list sections show their entries but offer no Add / Edit / Remove.
    await expect(entry(page, "relatives", SEEDED_RELATIVE)).toBeVisible();
    for (const id of ["relatives", "qualifications", "registrations", "experience"]) {
      await expect(page.locator(`#${id}`).getByRole("button", { name: /^Add/ })).toHaveCount(0);
      await expect(page.locator(`#${id}`).getByRole("button", { name: /^(Edit|Remove|Restore)/ })).toHaveCount(0);
    }
  });
});

test.describe("employee profile (a user whose View right covers another organization)", () => {
  test("the server refuses the page: it shows the standard no-access state and nothing of the person", async ({ page }) => {
    await signIn(page, PROF_SCOPED);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, profileUrl());
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
    await expect(page.getByText(NAME)).toHaveCount(0);
  });
});

// Statutory and Bank. The account with the sensitive switch on sees masked values, reveals one on demand and leaves audit rows that
// name the field but never carry it; the account with the switch off sees the cards locked.
const statutory = (page) => page.locator("#statutory");
const secondUrl = () => `/hr/employees/${secondEmployeeId}/profile`;

async function recordPan(page, url) {
  await open(page, url);
  const dialog = await openEditor(page, "statutory", "Edit statutory details");
  // A stored PAN shows Replace; a missing one shows the box at once.
  await expect(dialog.getByRole("button", { name: "Replace", exact: true }).or(dialog.getByRole("textbox", { name: "PAN", exact: true })).first()).toBeVisible();
  const replace = dialog.getByRole("button", { name: "Replace", exact: true });
  if ((await replace.count()) > 0) await replace.first().click();
  await dialog.getByLabel("PAN", { exact: true }).fill(PAN);
  await saveButton(dialog).click();
  return dialog;
}

// The Documents section and the photo (Plan 4; needs migration 0051). The same two accounts as above: both hold the Document right, only the
// first has the sensitive switch. Serial: the ID proof added here is what the second account must NOT see.
test.describe.serial("employee profile documents and photo (sensitive switch on)", () => {
  const pngFile = (name) => ({ name, mimeType: "image/png", buffer: PNG_1X1 });
  const pdfFile = (name, text = "E2E profile document") => ({ name, mimeType: "application/pdf", buffer: makePdf(text, 1) });
  const photoCount = (active) => scalar("SELECT COUNT(*) FROM person_documents WHERE person_id = ? AND is_photo = 1 AND is_active = ?", [personId, active]);

  test.beforeEach(async ({ page }) => {
    await signIn(page, SENS_USER);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("a non-image picked as the photo is refused at once with the plain message", async ({ page }) => {
    await open(page, profileUrl());
    await page.getByRole("button", { name: "Change photo" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Picture").setInputFiles({ name: `notes-${STAMP}.txt`, mimeType: "text/plain", buffer: Buffer.from("not a picture") });
    await expect(dialog.getByText("Choose a PNG, JPG or WebP picture.")).toBeVisible();
    expect(await photoCount(1)).toBe(0);
  });

  test("a photo is uploaded, shown in the header after a reload, and a second photo replaces it (the old one stays, inactive)", async ({ page }) => {
    await open(page, profileUrl());
    await page.getByRole("button", { name: "Change photo" }).click();
    let dialog = page.getByRole("dialog");
    await dialog.getByLabel("Picture").setInputFiles(pngFile(`photo1-${STAMP}.png`));
    await dialog.getByRole("button", { name: "Upload", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 30_000 });
    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(page.locator('img[data-slot="avatar-image"]')).toBeVisible();
    expect(await photoCount(1)).toBe(1);

    await page.getByRole("button", { name: "Change photo" }).click();
    dialog = page.getByRole("dialog");
    await dialog.getByLabel("Picture").setInputFiles(pngFile(`photo2-${STAMP}.png`));
    await dialog.getByRole("button", { name: "Upload", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 30_000 });
    expect(await photoCount(1)).toBe(1);
    expect(await photoCount(0)).toBe(1);
  });

  test("a certificate is uploaded, attached, listed and opened in the viewer", async ({ page }) => {
    await open(page, profileUrl());
    const section = page.locator("#documents");
    await section.getByRole("button", { name: "Upload", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await choose(page, "Kind", "Certificate", dialog);
    await dialog.getByLabel("Title").fill(CERT_TITLE);
    await dialog.getByLabel("File", { exact: true }).setInputFiles(pdfFile(`cert-${STAMP}.pdf`));
    await dialog.getByRole("button", { name: "Upload", exact: true }).click();
    await expect(dialog.getByText(`cert-${STAMP}.pdf`)).toBeVisible({ timeout: 30_000 });
    await saveButton(dialog).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const row = section.getByRole("row", { name: new RegExp(CERT_TITLE) });
    await expect(row).toContainText("Certificate");
    expect(await scalar("SELECT COUNT(*) FROM stored_files WHERE purpose = 'PROFILE_DOCUMENT' AND source_module = 'PERSON' AND source_id = ? AND original_name = ?", [personId, `cert-${STAMP}.pdf`])).toBe(1);

    await row.getByRole("button", { name: new RegExp(`^View ${CERT_TITLE}`) }).click();
    await expect(page.getByTestId("file-viewer")).toBeVisible();
  });

  test("an .exe renamed .pdf is refused by the engine and leaves no document", async ({ page }) => {
    await open(page, profileUrl());
    const before = await scalar("SELECT COUNT(*) FROM person_documents WHERE person_id = ?", [personId]);
    await page.locator("#documents").getByRole("button", { name: "Upload", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await choose(page, "Kind", "Other", dialog);
    await dialog.getByLabel("File", { exact: true }).setInputFiles({ name: `fake-${STAMP}.pdf`, mimeType: "application/pdf", buffer: Buffer.concat([Buffer.from("MZ"), Buffer.alloc(60), Buffer.from("This program cannot be run in DOS mode.")]) });
    await dialog.getByRole("button", { name: "Upload", exact: true }).click();
    await expect(dialog.getByText(/contents do not match/)).toBeVisible({ timeout: 30_000 });
    expect(await scalar("SELECT COUNT(*) FROM person_documents WHERE person_id = ?", [personId])).toBe(before);
  });

  test("an ID proof is stored view-only, listed with both keys, opens in the viewer and has no download; each open is audited", async ({ page }) => {
    await open(page, profileUrl());
    const section = page.locator("#documents");
    await section.getByRole("button", { name: "Upload", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await choose(page, "Kind", "ID proof", dialog);
    await dialog.getByLabel("Title").fill(ID_TITLE);
    await dialog.getByLabel("File", { exact: true }).setInputFiles(pdfFile(`${ID_FILE}`, "E2E id proof"));
    await dialog.getByRole("button", { name: "Upload", exact: true }).click();
    await expect(dialog.getByText(ID_FILE)).toBeVisible({ timeout: 30_000 });
    await saveButton(dialog).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    const row = section.getByRole("row", { name: new RegExp(ID_TITLE) });
    await expect(row).toContainText("ID proof");
    expect(await scalar("SELECT COUNT(*) FROM stored_files WHERE purpose = 'PROFILE_ID_DOCUMENT' AND sensitivity = 'VIEW_ONLY' AND source_module = 'PERSON' AND source_id = ? AND original_name = ?", [personId, ID_FILE])).toBe(1);
    await expect(row.getByRole("button", { name: new RegExp(`^Download ${ID_TITLE}`) })).toHaveCount(0);

    const accessed = () => scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'FILE_ACCESSED' AND summary LIKE ?", [`%${ID_FILE}%`]);
    const before = await accessed();
    await row.getByRole("button", { name: new RegExp(`^View ${ID_TITLE}`) }).click();
    await expect(page.getByTestId("file-viewer")).toBeVisible();
    expect(await accessed()).toBe(before + 1);
  });

  test("a certificate can be removed and then shows under Show removed, without a Remove button", async ({ page }) => {
    await open(page, profileUrl());
    const section = page.locator("#documents");
    await section.getByRole("button", { name: new RegExp(`^Remove ${CERT_TITLE}`) }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove", exact: true }).click();
    await expect(section.getByRole("row", { name: new RegExp(CERT_TITLE) })).toHaveCount(0);
    await section.getByRole("switch", { name: /Show removed/ }).click();
    const row = section.getByRole("row", { name: new RegExp(CERT_TITLE) });
    await expect(row).toContainText("Removed");
    await expect(row.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
  });
});

test.describe("employee profile documents (sensitive switch off, and a viewer without the Document right)", () => {
  test("without the switch the ID proof is 'Restricted': no title, no file name, no actions", async ({ page }) => {
    await signIn(page, NOSENS_USER);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, profileUrl());
    const section = page.locator("#documents");
    await expect(section.getByText("Restricted")).toBeVisible();
    await expect(section.getByText(ID_TITLE)).toHaveCount(0);
    await expect(section.getByText(ID_FILE)).toHaveCount(0);
    await expect(section.getByRole("button", { name: new RegExp(ID_TITLE) })).toHaveCount(0);
    await expect(page.content()).resolves.not.toContain(ID_FILE);
    // The ordinary kinds are still offered, the ID proof kind is not.
    await section.getByRole("button", { name: "Upload", exact: true }).click();
    await page.getByRole("dialog").getByLabel("Kind", { exact: true }).click();
    await expect(page.getByRole("option", { name: "Certificate", exact: true })).toBeVisible();
    await expect(page.getByRole("option", { name: "ID proof", exact: true })).toHaveCount(0);
  });

  test("a viewer without the Document right sees that documents exist but none of them, and no Upload", async ({ page }) => {
    await signIn(page, PROF_VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, profileUrl());
    const section = page.locator("#documents");
    await expect(section.getByText(/can view this profile but not its documents/)).toBeVisible();
    await expect(section.getByRole("button", { name: "Upload", exact: true })).toHaveCount(0);
    await expect(section.getByText(CERT_TITLE)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Change photo" })).toHaveCount(0);
  });
});

test.describe.serial("employee profile statutory and bank (sensitive switch on)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, SENS_USER);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("a PAN is saved, shown masked, revealed on demand, and the audit rows never hold it", async ({ page }) => {
    await recordPan(page, profileUrl());
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(statutory(page).getByText("Saved ✓")).toBeVisible();

    await page.reload();
    await page.waitForLoadState("networkidle");
    const section = statutory(page);
    await expect(section.getByText(`••••${PAN.slice(-4)}`)).toBeVisible();
    expect(await page.content()).not.toContain(PAN);

    // The Reveal itself must write exactly one read row naming the field kind: counted before and after the click, so the assertion
    // cannot pass on rows left by an earlier test or by the page view.
    const revealRows = () =>
      scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'SENSITIVE_READ' AND entity_type = 'person_statutory' AND entity_id = ? AND summary LIKE '%statutory:pan%'", [personId]).then(Number);
    const before = await revealRows();
    await section.getByRole("button", { name: "Reveal PAN", exact: true }).click();
    await expect(section.getByText(PAN, { exact: true })).toBeVisible();
    expect(await revealRows()).toBe(before + 1);
    const like = `%${PAN}%`;
    expect(
      await scalar(
        "SELECT COUNT(*) FROM audit_events WHERE entity_id = ? AND entity_type IN ('person_statutory', 'person_bank') AND (summary LIKE ? OR CAST(old_values AS CHAR) LIKE ? OR CAST(new_values AS CHAR) LIKE ?)",
        [personId, like, like, like],
      ),
    ).toBe(0);
  });

  test("the same PAN on a second person is refused with the plain message", async ({ page }) => {
    await recordPan(page, profileUrl()); // make sure the first person holds it (replacing with the same value is allowed)
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(statutory(page).getByText("Saved ✓")).toBeVisible();

    await recordPan(page, secondUrl());
    // A refused save keeps the dialog open with the message in it.
    await expect(page.getByRole("dialog").getByText(DUPLICATE_MESSAGE)).toBeVisible();
  });

  test("the bank branch and account number are saved; the account stays masked", async ({ page }) => {
    await open(page, profileUrl());
    const bank = page.locator("#bank");
    const dialog = await openEditor(page, "bank", "Edit bank details");
    await dialog.getByLabel("Branch", { exact: true }).fill("E2E Branch");
    // A stored account number (an earlier run) shows Replace first.
    const replace = dialog.getByRole("button", { name: "Replace", exact: true });
    if ((await replace.count()) > 0) await replace.click();
    await dialog.getByLabel("Account number", { exact: true }).fill("123456789012");
    await saveDialog(dialog);
    await expect(bank.getByText("Saved ✓")).toBeVisible();
    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(page.locator("#bank").getByText("E2E Branch", { exact: true })).toBeVisible();
    await expect(page.locator("#bank").getByText("••••9012")).toBeVisible();
    expect(await page.content()).not.toContain("123456789012");
  });
});

test.describe("employee profile statutory and bank (sensitive switch off)", () => {
  test("both cards show only the restricted notice: no inputs, no last four", async ({ page }) => {
    await signIn(page, NOSENS_USER);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, profileUrl());
    await expect(page.getByRole("heading", { name: NAME })).toBeVisible();
    for (const id of ["statutory", "bank"]) {
      const card = page.locator(`#${id}`);
      await expect(card.getByText(/Restricted/)).toBeVisible();
      await expect(card.getByRole("textbox")).toHaveCount(0);
      await expect(card.getByRole("button")).toHaveCount(0);
      await expect(card.getByText("••••")).toHaveCount(0);
    }
  });
});
