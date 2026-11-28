import fs from "node:fs/promises";
import path from "node:path";
import { createTestEmployee } from "../test-support/employees.js";
import { PNG_1X1, makePdf } from "../test-support/pdf.js";
import { connect, testDatabaseName } from "../test-support/test-database.js";
import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test, verifyFileCodeFor } from "./support/test.js";

const LIST = "/doc/documents";
const STAMP = Date.now().toString(36).toUpperCase();

// The campus calendar (Asia/Kolkata): the year of the number, and "today" for the validity dates.
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const YEAR = TODAY.slice(0, 4);
function addDays(day, days) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
const NUMBER_FORMAT = new RegExp(`^DOC-${YEAR}-\\d{6}$`);

// Employees of this spec only (custodians are HR employees), written straight to the tables as e2e/employees.spec.js does.
const OWNER = { name: "E2E Doc Owner", no: 9_100_000_001 };
const RENEWER = { name: "E2E Doc Renewer", no: 9_100_000_002 };

// What the classification of every document here is: seeded masters that the other Doc specs do not change.
const ENTITY = "QMT · Quilon Medical Trust";
const STREAM = "Hospital related";
const MASTER = "QMT-15 Vehicles";
const SUB = "RC"; // a sub category without nested categories

// The renewal document that most tests follow, the permanent one and the secure one.
const DOC = { title: `E2E Vehicle RC ${STAMP}`, renamed: `E2E Vehicle RC renewed ${STAMP}`, pdf: `e2e-rc-${STAMP}.pdf`, image: `e2e-rc-photo-${STAMP}.png`, v2: `e2e-rc-v2-${STAMP}.pdf`, note: `Renewed copy ${STAMP}` };
const PERMANENT = { title: `E2E Purchase bill ${STAMP}`, pdf: `e2e-bill-${STAMP}.pdf` };
const SECURE = { title: `E2E Secure deed ${STAMP}`, pdf: `e2e-secure-${STAMP}.pdf` };
const REFUSED = { title: `E2E Never saved ${STAMP}`, pdf: `e2e-never-${STAMP}.pdf` };

const pdfFile = (name, text = "E2E document") => ({ name, mimeType: "application/pdf", buffer: makePdf(text, 1) });
const pngFile = (name) => ({ name, mimeType: "image/png", buffer: PNG_1X1 });

const rowOf = (page, title) => page.getByRole("row").filter({ has: page.getByText(title, { exact: true }) });
const filters = (page) => page.getByRole("form", { name: "Filter the documents" });
const quickView = (page, name) => page.getByRole("navigation", { name: "Quick views" }).getByRole("link", { name });
const filesOf = (page, versionNo) => page.getByRole("list", { name: `Files of version ${versionNo}` });
const serverError = (page, text) => page.getByRole("alert").filter({ hasText: text }).first();
const idOf = (title) => scalar("SELECT id FROM documents WHERE title = ?", [title]);
const numberOf = (title) => scalar("SELECT document_no FROM documents WHERE title = ?", [title]);
const audits = (summary) => scalar("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'documents' AND summary = ?", [summary]);
const fileIdOf = (name) => scalar("SELECT id FROM stored_files WHERE original_name = ?", [name]);

// A list of the upload form: opens it and takes an item, retrying the pair if the page was not ready for the click yet.
// The form re-creates a list once it has a value, so this waits for the list to close rather than for its button.
async function pick(page, label, item) {
  await expect(async () => {
    await page.getByLabel(label, { exact: true }).click({ timeout: 4000 });
    await page.getByRole("option", { name: item, exact: true }).click({ timeout: 4000 });
  }).toPass({ timeout: 20_000 });
  await expect(page.getByRole("listbox")).toHaveCount(0);
}

// A filter of the list page (e2e/employees.spec.js): a list of six or more is a type-to-filter field whose items are buttons.
async function chooseFilter(page, label, item) {
  const trigger = filters(page).getByLabel(label, { exact: true });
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
  await filters(page).getByRole("button", { name: "Apply" }).click();
  await page.waitForLoadState("networkidle");
}

// Step 1 of the upload form: owner, stream, category (master -> sub) and group.
async function classify(page, group) {
  await pick(page, "Trust or company", ENTITY);
  await pick(page, "Stream", STREAM);
  await pick(page, "Master category", MASTER);
  await pick(page, "Sub category", SUB);
  const radio = page.getByRole("radio", { name: new RegExp(group) });
  await radio.click();
  await expect(radio).toBeChecked();
}

// A custodian field: type the name, wait for the server's matches, take the one.
async function pickPerson(page, label, person) {
  await page.getByLabel(label, { exact: true }).fill(person.name);
  await page.getByRole("list", { name: "Matching employees" }).getByRole("button", { name: person.name }).click();
  await expect(page.getByRole("button", { name: `Clear ${person.name}` })).toBeVisible();
}

// Chooses files in the uploader inside `scope` (the page or the new-version dialog) and waits until every one is stored.
async function addFiles(scope, files) {
  await scope.locator("#document-files").setInputFiles(files);
  await expect(scope.getByText(`${files.length} of ${files.length} file${files.length === 1 ? "" : "s"} ready.`)).toBeVisible({ timeout: 30_000 });
}

async function saveNew(page) {
  await page.getByRole("button", { name: "Save as draft" }).click();
  await expect(page).toHaveURL(/\/doc\/documents\/\d+$/, { timeout: 20_000 });
  await page.waitForLoadState("networkidle");
}

async function asAdmin(page) {
  await signIn(page, ADMIN, { unlockDocs: true });
  await expect(page).toHaveURL(/\/modules$/);
}

async function asViewer(page) {
  await signIn(page, VIEWER, { unlockDocs: true });
  await expect(page).toHaveURL(/\/modules$/);
}

test.describe.serial("documents", () => {
  // Idempotent: Playwright starts a new worker (and runs this again) after a failed test.
  test.beforeAll(async () => {
    const conn = await connect(testDatabaseName());
    const idBy = async (sql, params) => (await conn.execute(sql, params))[0][0]?.id ?? null;
    try {
      const campus = await idBy("SELECT id FROM campuses WHERE code = 'TMC'");
      const hospital = await idBy("SELECT id FROM organizations WHERE code = 'TMH'");
      const department = await idBy("SELECT id FROM departments WHERE organization_id = ? AND name = 'Human Resources'", [hospital]);
      const designation = await idBy("SELECT id FROM designations WHERE organization_id = ? AND name = 'Manager'", [hospital]);
      for (const person of [OWNER, RENEWER]) {
        if (await idBy("SELECT id FROM employees WHERE campus_id = ? AND employee_no = ?", [campus, person.no])) continue;
        const [p] = await conn.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [campus, person.name]);
        const employeeId = await createTestEmployee({ campusId: campus, personId: p.insertId, organizationId: hospital, employeeNo: person.no }, conn);
        await conn.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2026-01-05')", [employeeId, hospital, department, designation]);
      }
    } finally {
      await conn.end();
    }
  });

  // A document's files are never deleted through the application, but e2e/files-settings.spec.js (which runs after this
  // spec) starts from an empty file store: the storage location is locked while any stored file exists. So the files
  // this spec uploaded are taken out again here, in the throwaway test database and its storage-e2e folder only.
  test.afterAll(async () => {
    const conn = await connect(testDatabaseName());
    try {
      const [rows] = await conn.execute("SELECT storage_key FROM stored_files WHERE status = 'ACTIVE' AND original_name LIKE ?", [`%${STAMP}%`]);
      for (const { storage_key } of rows) await fs.rm(path.resolve("storage-e2e", "files", ...storage_key.split("/")), { force: true });
      await conn.execute("UPDATE stored_files SET status = 'DELETED', deleted_at = NOW(3) WHERE status = 'ACTIVE' AND original_name LIKE ?", [`%${STAMP}%`]);
    } finally {
      await conn.end();
    }
  });

  test.describe("Super Administrator", () => {
    test.beforeEach(async ({ page }) => asAdmin(page));

    test("the Documents menu is in the Doc sidebar and the library opens with its quick views and filters", async ({ page }) => {
      await open(page, LIST);
      await expect(page.getByRole("heading", { name: "Documents", exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "Documents" }).first()).toBeVisible();
      for (const name of [/All documents/, /Expiring in 30 days/, /^Expired/, /Drafts/]) await expect(quickView(page, name)).toBeVisible();
      await expect(quickView(page, /All documents/)).toHaveAttribute("aria-current", "page");
      await expect(filters(page)).toBeVisible();
      await expect(page.getByRole("link", { name: /Upload document/ })).toBeVisible();
      await expect(page.getByText("Archived documents are not shown.")).toBeVisible();
      await expect(page.getByRole("link", { name: "Show archived" })).toBeVisible();
    });

    test("the upload form asks only for what the chosen group needs, and blocks an empty save", async ({ page }) => {
      await open(page, `${LIST}/new`);
      await expect(page.getByRole("heading", { name: "Upload a document" })).toBeVisible();
      await expect(page.getByText("Issued when you save", { exact: true })).toBeVisible();
      // Nothing chosen yet: no validity dates, the sub category waits for a master category.
      await expect(page.getByLabel("Valid from", { exact: true })).toHaveCount(0);
      await expect(page.getByLabel("Choose a master category first", { exact: true })).toBeDisabled();

      await page.getByRole("button", { name: "Save as draft" }).click();
      for (const message of ["Choose the trust or company.", "Choose a stream.", "Choose a category.", "Choose a group.", "Enter a title.", "Choose the document owner.", "Add at least one file."]) {
        await expect(page.getByText(message, { exact: true })).toBeVisible();
      }
      await expect(page).toHaveURL(/\/doc\/documents\/new$/);

      // A renewal group asks for the validity dates; a permanent one does not.
      await page.getByRole("radio", { name: /Renewal documents/ }).click();
      await expect(page.getByLabel("Valid from", { exact: true })).toBeVisible();
      await expect(page.getByLabel("Valid to", { exact: true })).toBeVisible();
      await expect(page.getByText("Who renews it when it expires.")).toBeVisible();
      await page.getByRole("radio", { name: /Permanent documents/ }).click();
      await expect(page.getByLabel("Valid from", { exact: true })).toHaveCount(0);
      await expect(page.getByText("Who renews it. Optional for this group.")).toBeVisible();
    });

    test("uploads a renewal document with two files: the number is issued, both files are version 1, and it is audited", async ({ page }) => {
      test.setTimeout(120_000);
      await open(page, `${LIST}/new`);
      await classify(page, "Renewal documents");
      await page.getByLabel("Title", { exact: true }).fill(DOC.title);
      await page.getByLabel("Document date", { exact: true }).fill("2026-03-10");
      await page.getByLabel("Document time", { exact: true }).fill("09:30");
      await page.getByLabel("Valid from", { exact: true }).fill(addDays(TODAY, -355));
      await page.getByLabel("Valid to", { exact: true }).fill(addDays(TODAY, 10));
      await pickPerson(page, "Document owner", OWNER);
      await pickPerson(page, "Execution custodian", RENEWER);
      await addFiles(page, [pdfFile(DOC.pdf), pngFile(DOC.image)]);
      // The summary has nothing left to ask for.
      await expect(page.getByLabel("Missing", { exact: true })).toHaveCount(0);
      await saveNew(page);

      DOC.id = Number(await idOf(DOC.title));
      DOC.no = await numberOf(DOC.title);
      expect(DOC.no).toMatch(NUMBER_FORMAT);
      await expect(page).toHaveURL(new RegExp(`/doc/documents/${DOC.id}$`));
      await expect(page.getByRole("heading", { name: DOC.title })).toBeVisible();
      await expect(page.getByText(DOC.no, { exact: true })).toBeVisible();
      await expect(page.getByText("Vehicles › RC")).toBeVisible();
      await expect(page.getByText("QMT-15", { exact: true })).toBeVisible();
      await expect(page.getByText("Expires in 10 days").first()).toBeVisible();
      await expect(page.getByText("2026-03-10, 09:30")).toBeVisible(); // the campus date and time that were typed

      // Both files sit under version 1, in the order they were added.
      await expect(filesOf(page, 1).getByRole("listitem")).toHaveCount(2);
      await expect(filesOf(page, 1).getByRole("listitem").nth(0)).toContainText(DOC.pdf);
      await expect(filesOf(page, 1).getByRole("listitem").nth(1)).toContainText(DOC.image);
      await expect(page.getByText("First upload")).toBeVisible();
      // Who is responsible.
      await expect(page.getByText(OWNER.name).first()).toBeVisible();
      await expect(page.getByText(`${RENEWER.name} renews it.`, { exact: false })).toBeVisible();
      await expect(page.getByText("Not named")).toBeVisible(); // no safe custodian

      // What the browser cannot show: the rows behind it.
      expect(await scalar("SELECT status FROM documents WHERE id = ?", [DOC.id])).toBe("DRAFT");
      expect(await scalar("SELECT current_version_no FROM documents WHERE id = ?", [DOC.id])).toBe(1);
      expect(await scalar("SELECT DATE_FORMAT(document_at, '%Y-%m-%d %H:%i:%s') FROM documents WHERE id = ?", [DOC.id])).toBe("2026-03-10 04:00:00"); // stored in UTC
      expect(await scalar("SELECT COUNT(*) FROM document_versions WHERE document_id = ?", [DOC.id])).toBe(1);
      const versionId = await scalar("SELECT id FROM document_versions WHERE document_id = ? AND version_no = 1", [DOC.id]);
      expect(await scalar("SELECT COUNT(*) FROM document_version_files WHERE document_version_id = ?", [versionId])).toBe(2);
      // The files were claimed by this version: purpose, source and sensitivity are the engine's record of it.
      expect(await scalar("SELECT COUNT(*) FROM stored_files WHERE original_name IN (?, ?) AND purpose = 'DOCUMENT' AND sensitivity = 'NORMAL' AND source_module = 'document_versions' AND source_id = ?", [DOC.pdf, DOC.image, versionId])).toBe(2);
      expect(await scalar("SELECT COUNT(*) FROM document_custodians WHERE document_id = ? AND effective_to IS NULL", [DOC.id])).toBe(2);
      expect(await scalar("SELECT COUNT(*) FROM document_custodians WHERE document_id = ? AND custodian_type = 'SAFE_CUSTODIAN'", [DOC.id])).toBe(0);
      expect(await audits(`Document ${DOC.no} created with 2 files`)).toBe(1);
    });

    test("a file of the new document opens through the file engine's one-time link", async ({ page }) => {
      const id = await fileIdOf(DOC.pdf);
      const granted = await page.request.post(`/api/files/${id}/access?mode=view`);
      expect(granted.status()).toBe(200);
      const body = await granted.json();
      expect(body.data.expiresInSeconds).toBe(60);
      expect((await page.request.get(body.data.url)).status()).toBe(200);
      expect((await page.request.get(body.data.url)).status()).toBe(403); // one-time
    });

    test("it is in the library, under the quick views it belongs to, and the search and filters find it", async ({ page }) => {
      await open(page, LIST);
      const row = rowOf(page, DOC.title);
      await expect(row).toBeVisible();
      await expect(row.getByText(new RegExp(`${DOC.no} · v1`))).toBeVisible();
      await expect(row.getByText("Expires in 10 days")).toBeVisible();
      await expect(row.getByText("Draft", { exact: true })).toBeVisible();
      await expect(row.getByText(RENEWER.name)).toBeVisible(); // who to ask: the person who renews it
      await expect(row.getByText("QMT-15", { exact: true })).toBeVisible();

      await quickView(page, /Expiring in 30 days/).click();
      await expect(page).toHaveURL(/[?&]view=EXPIRING/);
      await expect(quickView(page, /Expiring in 30 days/)).toHaveAttribute("aria-current", "page");
      await expect(rowOf(page, DOC.title)).toBeVisible();

      await quickView(page, /^Expired/).click();
      await expect(page).toHaveURL(/[?&]view=EXPIRED/);
      await expect(rowOf(page, DOC.title)).toHaveCount(0);

      await quickView(page, /Drafts/).click();
      await expect(page).toHaveURL(/[?&]view=DRAFT/);
      await expect(rowOf(page, DOC.title)).toBeVisible();

      // Search by number, on the server; the quick view is kept.
      await filters(page).getByLabel("Search").fill(DOC.no);
      await applyFilters(page);
      await expect(page).toHaveURL(new RegExp(`view=DRAFT&q=${DOC.no}`));
      await expect(rowOf(page, DOC.title)).toBeVisible();
      await filters(page).getByLabel("Search").fill(`nothing-${STAMP}`);
      await applyFilters(page);
      await expect(page.getByText("No documents match this view and these filters.")).toBeVisible();
      await filters(page).getByRole("button", { name: "Reset" }).click();
      await expect(page).toHaveURL(/\/doc\/documents\?view=DRAFT$/); // Reset keeps only the view
      await expect(rowOf(page, DOC.title)).toBeVisible();

      // The master category and the group filters.
      await open(page, LIST);
      await chooseFilter(page, "Category", "15 Vehicles");
      await applyFilters(page);
      await expect(page).toHaveURL(/[?&]masterId=\d+/);
      await expect(rowOf(page, DOC.title)).toBeVisible();
      await chooseFilter(page, "Category", "03 Land & Property");
      await applyFilters(page);
      await expect(rowOf(page, DOC.title)).toHaveCount(0);
      await open(page, LIST);
      await chooseFilter(page, "Group", "Permanent documents");
      await applyFilters(page);
      await expect(page).toHaveURL(/[?&]groupId=\d+/);
      await expect(rowOf(page, DOC.title)).toHaveCount(0);
      await chooseFilter(page, "Group", "Renewal documents");
      await applyFilters(page);
      await expect(rowOf(page, DOC.title)).toBeVisible();
    });

    test("edits the title: the number, the version and the files stay, and the change is audited", async ({ page }) => {
      await open(page, `${LIST}/${DOC.id}`);
      await page.getByRole("link", { name: "Edit details" }).click();
      await expect(page).toHaveURL(new RegExp(`/doc/documents/${DOC.id}/edit$`));
      await page.waitForLoadState("networkidle");
      await expect(page.getByRole("heading", { name: "Edit document details" })).toBeVisible();
      await expect(page.getByLabel("Title", { exact: true })).toHaveValue(DOC.title);
      await expect(page.getByLabel("Valid to", { exact: true })).toHaveValue(addDays(TODAY, 10));
      await expect(page.getByRole("button", { name: `Clear ${OWNER.name}` })).toBeVisible();
      await expect(page.locator("#document-files")).toHaveCount(0); // files change only through a new version
      await expect(page.getByLabel("Missing", { exact: true })).toHaveCount(0);

      await page.getByLabel("Title", { exact: true }).fill("");
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByText("Enter a title.", { exact: true })).toBeVisible();
      await expect(page).toHaveURL(/\/edit$/);

      await page.getByLabel("Title", { exact: true }).fill(DOC.renamed);
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page).toHaveURL(new RegExp(`/doc/documents/${DOC.id}$`));
      await expect(page.getByRole("heading", { name: DOC.renamed })).toBeVisible();
      await expect(page.getByText(DOC.no, { exact: true })).toBeVisible();
      await expect(filesOf(page, 1).getByRole("listitem")).toHaveCount(2);

      expect(await scalar("SELECT title FROM documents WHERE id = ?", [DOC.id])).toBe(DOC.renamed);
      expect(await scalar("SELECT document_no FROM documents WHERE id = ?", [DOC.id])).toBe(DOC.no);
      expect(await scalar("SELECT COUNT(*) FROM document_versions WHERE document_id = ?", [DOC.id])).toBe(1);
      // The custodians did not change, so no history row was added.
      expect(await scalar("SELECT COUNT(*) FROM document_custodians WHERE document_id = ?", [DOC.id])).toBe(2);
      expect(await audits(`Document ${DOC.no} updated`)).toBe(1);

      await open(page, LIST);
      await expect(rowOf(page, DOC.renamed)).toBeVisible();
      await expect(rowOf(page, DOC.title)).toHaveCount(0);
    });

    test("adds version 2 with one file and a change note; version 1 stays as it was", async ({ page }) => {
      test.setTimeout(90_000);
      await open(page, `${LIST}/${DOC.id}`);
      await page.getByRole("button", { name: "Add new version" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("heading", { name: "Add version 2" })).toBeVisible();

      // The note and a file are both needed.
      await dialog.getByRole("button", { name: "Add version", exact: true }).click();
      await expect(dialog.getByText("Say what changed in this version.")).toBeVisible();
      await expect(dialog.getByText("Add at least one file.")).toBeVisible();

      await dialog.getByLabel("What changed").fill(DOC.note);
      await addFiles(dialog, [pdfFile(DOC.v2, "E2E second version")]);
      await dialog.getByRole("button", { name: "Add version", exact: true }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 20_000 });

      await expect(filesOf(page, 2).getByRole("listitem")).toHaveCount(1);
      await expect(filesOf(page, 2)).toContainText(DOC.v2);
      await expect(page.getByText(DOC.note)).toBeVisible();
      await expect(page.getByText("Current", { exact: true })).toHaveCount(1);
      // Version 1 is untouched.
      await expect(filesOf(page, 1).getByRole("listitem")).toHaveCount(2);
      await expect(filesOf(page, 1)).toContainText(DOC.pdf);
      await expect(filesOf(page, 1)).toContainText(DOC.image);

      expect(await scalar("SELECT current_version_no FROM documents WHERE id = ?", [DOC.id])).toBe(2);
      expect(await scalar("SELECT COUNT(*) FROM document_versions WHERE document_id = ?", [DOC.id])).toBe(2);
      const versionId = await scalar("SELECT id FROM document_versions WHERE document_id = ? AND version_no = 2", [DOC.id]);
      expect(await scalar("SELECT change_note FROM document_versions WHERE id = ?", [versionId])).toBe(DOC.note);
      expect(await scalar("SELECT COUNT(*) FROM document_version_files WHERE document_version_id = ?", [versionId])).toBe(1);
      expect(await scalar("SELECT source_id FROM stored_files WHERE original_name = ?", [DOC.v2])).toBe(versionId);
      expect(await audits(`Document ${DOC.no}: version 2 added with 1 file`)).toBe(1);

      await open(page, LIST);
      await expect(rowOf(page, DOC.renamed).getByText(new RegExp(`${DOC.no} · v2`))).toBeVisible();
    });

    test("archives it: it leaves the library, shows only under Show archived, and can be restored", async ({ page }) => {
      await open(page, `${LIST}/${DOC.id}`);
      await page.getByRole("button", { name: "Archive", exact: true }).click();
      const question = page.getByRole("alertdialog");
      await expect(question.getByRole("heading", { name: `Archive ${DOC.no}?` })).toBeVisible();
      await expect(question.getByText(/Nothing is deleted/)).toBeVisible();
      await question.getByRole("button", { name: "Archive", exact: true }).click();
      // While the dialog is open the page behind it is hidden from the accessibility tree, so wait for it to close.
      await expect(page.getByRole("alertdialog")).toHaveCount(0);

      await expect(page.getByRole("button", { name: "Restore", exact: true })).toBeVisible();
      await expect(page.getByText("Archived", { exact: true })).toBeVisible();
      // An archived document takes no new version and cannot be edited.
      await expect(page.getByRole("button", { name: "Add new version" })).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Edit details" })).toHaveCount(0);
      await open(page, `${LIST}/${DOC.id}/edit`);
      await expect(page).toHaveURL(new RegExp(`/doc/documents/${DOC.id}$`)); // sent back to the document
      expect(await scalar("SELECT archived_at IS NOT NULL FROM documents WHERE id = ?", [DOC.id])).toBe(1);
      expect(await scalar("SELECT status FROM documents WHERE id = ?", [DOC.id])).toBe("DRAFT"); // archiving is not a status
      expect(await audits(`Document ${DOC.no} archived`)).toBe(1);

      // Gone from the library and from every quick view ...
      await open(page, LIST);
      await expect(rowOf(page, DOC.renamed)).toHaveCount(0);
      await open(page, `${LIST}?view=EXPIRING`);
      await expect(rowOf(page, DOC.renamed)).toHaveCount(0);
      await open(page, `${LIST}?view=DRAFT`);
      await expect(rowOf(page, DOC.renamed)).toHaveCount(0);

      // ... and there under "Show archived".
      await open(page, LIST);
      await page.getByRole("link", { name: "Show archived" }).click();
      await expect(page).toHaveURL(/[?&]view=ARCHIVED/);
      await expect(page.getByText("Showing archived documents.")).toBeVisible();
      await expect(rowOf(page, DOC.renamed)).toBeVisible();
      await expect(rowOf(page, DOC.renamed).getByText("Archived", { exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "Back to current documents" })).toBeVisible();

      // Restore it from its page.
      await rowOf(page, DOC.renamed).getByRole("link", { name: DOC.renamed }).click();
      await expect(page).toHaveURL(new RegExp(`/doc/documents/${DOC.id}$`));
      await page.waitForLoadState("networkidle");
      await page.getByRole("button", { name: "Restore", exact: true }).click();
      await expect(page.getByRole("alertdialog").getByRole("heading", { name: `Restore ${DOC.no}?` })).toBeVisible();
      await page.getByRole("alertdialog").getByRole("button", { name: "Restore", exact: true }).click();
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Archive", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Add new version" })).toBeVisible();
      expect(await scalar("SELECT archived_at FROM documents WHERE id = ?", [DOC.id])).toBeNull();
      expect(await scalar("SELECT current_version_no FROM documents WHERE id = ?", [DOC.id])).toBe(2); // it came back as it was
      expect(await audits(`Document ${DOC.no} restored`)).toBe(1);

      await open(page, LIST);
      await expect(rowOf(page, DOC.renamed)).toBeVisible();
      await open(page, `${LIST}?view=ARCHIVED`);
      await expect(rowOf(page, DOC.renamed)).toHaveCount(0);
    });

    test("a permanent-group document needs no validity dates and no execution custodian, and gets the next number", async ({ page }) => {
      test.setTimeout(120_000);
      await open(page, `${LIST}/new`);
      await classify(page, "Permanent documents");
      await expect(page.getByLabel("Valid from", { exact: true })).toHaveCount(0);
      await expect(page.getByLabel("Valid to", { exact: true })).toHaveCount(0);
      await page.getByLabel("Title", { exact: true }).fill(PERMANENT.title);
      await pickPerson(page, "Document owner", OWNER);
      await addFiles(page, [pdfFile(PERMANENT.pdf)]);
      await expect(page.getByLabel("Missing", { exact: true })).toHaveCount(0);
      await saveNew(page);

      PERMANENT.id = Number(await idOf(PERMANENT.title));
      PERMANENT.no = await numberOf(PERMANENT.title);
      expect(PERMANENT.no).toMatch(NUMBER_FORMAT);
      expect(Number(PERMANENT.no.slice(-6))).toBe(Number(DOC.no.slice(-6)) + 1);
      await expect(page.getByRole("heading", { name: PERMANENT.title })).toBeVisible();
      await expect(page.getByText("No expiry")).toBeVisible();
      await expect(page.getByText("Not named")).toHaveCount(2); // neither a safe nor an execution custodian
      await expect(filesOf(page, 1).getByRole("listitem")).toHaveCount(1);

      expect(await scalar("SELECT valid_from FROM documents WHERE id = ?", [PERMANENT.id])).toBeNull();
      expect(await scalar("SELECT valid_to FROM documents WHERE id = ?", [PERMANENT.id])).toBeNull();
      expect(await scalar("SELECT GROUP_CONCAT(custodian_type) FROM document_custodians WHERE document_id = ?", [PERMANENT.id])).toBe("OWNER");
      expect(await audits(`Document ${PERMANENT.no} created with 1 file`)).toBe(1);

      // It has no expiry, so it is in the library and under Drafts, never under Expiring or Expired.
      await open(page, LIST);
      await expect(rowOf(page, PERMANENT.title).getByText("No expiry")).toBeVisible();
      await expect(rowOf(page, PERMANENT.title).getByText(OWNER.name)).toBeVisible(); // nobody renews it: the owner answers
      await open(page, `${LIST}?view=EXPIRING`);
      await expect(rowOf(page, PERMANENT.title)).toHaveCount(0);
      await open(page, `${LIST}?view=EXPIRED`);
      await expect(rowOf(page, PERMANENT.title)).toHaveCount(0);
    });

    test("the server refuses what the form cannot know: a file type that is not allowed, a renewal without dates or without a renewer", async ({ page }) => {
      test.setTimeout(120_000);
      const before = Number(await scalar("SELECT COUNT(*) FROM documents"));
      await open(page, `${LIST}/new`);
      await classify(page, "Renewal documents");
      await page.getByLabel("Title", { exact: true }).fill(REFUSED.title);
      await pickPerson(page, "Document owner", OWNER);

      // A text file is not a document type: the file engine refuses it and the row says why.
      await page.locator("#document-files").setInputFiles([{ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("plain text") }]);
      const chosen = page.getByRole("list", { name: "Files chosen" });
      await expect(chosen.getByRole("alert")).toContainText(/not allowed/);
      await expect(page.getByText("0 of 1 file ready.")).toBeVisible();
      await chosen.getByRole("button", { name: "Remove notes.txt" }).click();
      await expect(page.getByText("No files chosen yet.")).toBeVisible();

      await addFiles(page, [pdfFile(REFUSED.pdf)]);
      await page.getByRole("button", { name: "Save as draft" }).click();
      await expect(serverError(page, "This group needs both validity dates.")).toBeVisible();
      await expect(page).toHaveURL(/\/doc\/documents\/new$/);

      // Dates in the wrong order are caught in the browser.
      await page.getByLabel("Valid from", { exact: true }).fill("2026-06-01");
      await page.getByLabel("Valid to", { exact: true }).fill("2026-05-31");
      await page.getByRole("button", { name: "Save as draft" }).click();
      await expect(page.getByText("This cannot be before the valid-from date.")).toBeVisible();

      await page.getByLabel("Valid to", { exact: true }).fill("2027-05-31");
      await page.getByRole("button", { name: "Save as draft" }).click();
      await expect(serverError(page, "Choose the execution custodian")).toBeVisible();
      await expect(page).toHaveURL(/\/doc\/documents\/new$/);

      // Nothing was saved, no number was used up, and the uploaded file is still unattached.
      expect(Number(await scalar("SELECT COUNT(*) FROM documents"))).toBe(before);
      expect(await scalar("SELECT COUNT(*) FROM documents WHERE title = ?", [REFUSED.title])).toBe(0);
      expect(await scalar("SELECT source_id FROM stored_files WHERE original_name = ?", [REFUSED.pdf])).toBeNull();
      expect(await scalar("SELECT COUNT(*) FROM document_version_files f JOIN stored_files s ON s.id = f.stored_file_id WHERE s.original_name = ?", [REFUSED.pdf])).toBe(0);
    });

    test("a secure document is stored under the secure purpose, view-only, and shows a lock", async ({ page }) => {
      test.setTimeout(120_000);
      await open(page, `${LIST}/new`);
      await classify(page, "Permanent documents");
      await page.getByLabel("Title", { exact: true }).fill(SECURE.title);
      await page.getByRole("checkbox", { name: "Secure document" }).click();
      await expect(page.getByRole("checkbox", { name: "Secure document" })).toBeChecked();
      await pickPerson(page, "Document owner", OWNER);
      await addFiles(page, [pdfFile(SECURE.pdf, "E2E secure content")]);
      await saveNew(page);

      SECURE.id = Number(await idOf(SECURE.title));
      SECURE.no = await numberOf(SECURE.title);
      SECURE.fileId = Number(await fileIdOf(SECURE.pdf));
      await expect(page.getByRole("heading", { name: SECURE.title })).toBeVisible();
      await expect(page.getByLabel("Secure document", { exact: true })).toBeVisible(); // the lock beside the title
      await expect(page.getByText("Yes: view only, needs the secure right")).toBeVisible();
      // View-only: the file can be opened in the viewer, never downloaded.
      await expect(page.getByRole("button", { name: `View ${SECURE.pdf}` })).toBeVisible();
      await expect(page.getByRole("button", { name: `Download ${SECURE.pdf}` })).toHaveCount(0);

      expect(await scalar("SELECT is_secure FROM documents WHERE id = ?", [SECURE.id])).toBe(1);
      expect(await scalar("SELECT purpose FROM stored_files WHERE id = ?", [SECURE.fileId])).toBe("DOCUMENT_SECURE");
      expect(await scalar("SELECT sensitivity FROM stored_files WHERE id = ?", [SECURE.fileId])).toBe("VIEW_ONLY");
      // The administrator holds the secure right: the file opens for viewing, and the server refuses a download.
      await verifyFileCodeFor(ADMIN, SECURE.fileId); // the one-time code for this file (its own flow: e2e/doc-step-up.spec.js)
      const opened = await page.request.post(`/api/files/${SECURE.fileId}/access?mode=view`);
      expect(opened.status()).toBe(200);
      // Every open is one traceable view: five watermark lines, the first carrying a UUID that is also stored.
      const { watermark } = (await opened.json()).data;
      expect(watermark).toHaveLength(5);
      const viewUuid = watermark[0].replace("View ", "");
      expect(viewUuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(await scalar("SELECT COUNT(*) FROM document_view_log WHERE view_uuid = ? AND file_id = ?", [viewUuid, SECURE.fileId])).toBe(1);
      expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE summary LIKE ?", [`%view ${viewUuid}%`])).toBe(1);
      const download = await page.request.post(`/api/files/${SECURE.fileId}/access?mode=download`);
      expect(download.status()).toBe(403);
      expect((await download.json()).message).toMatch(/viewed but not downloaded/);

      // In the library the administrator still gets a link, marked with the lock.
      await open(page, LIST);
      const row = rowOf(page, SECURE.title);
      await expect(row.getByRole("link", { name: SECURE.title })).toBeVisible();
      await expect(row.getByLabel("Secure document", { exact: true })).toBeVisible();
    });

    test("a document id that does not exist is not found", async ({ page }) => {
      await open(page, `${LIST}/999999999`);
      await expect(page.getByRole("heading", { name: /doesn.t exist/ })).toBeVisible();
      await open(page, `${LIST}/999999999/edit`);
      await expect(page.getByRole("heading", { name: /doesn.t exist/ })).toBeVisible();
      await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);
    });
  });

  // The seeded Viewer holds DOC.DOCUMENT.ACCESS and VIEW only: no ADD, no EDIT, no SECURE.
  test.describe("Viewer (may view documents; may not add, edit or open secure ones)", () => {
    test.beforeEach(async ({ page }) => asViewer(page));

    test("sees the library without an Upload button, and /doc/documents/new is refused", async ({ page }) => {
      await open(page, LIST);
      await expect(page.getByRole("heading", { name: "Documents", exact: true })).toBeVisible();
      await expect(rowOf(page, DOC.renamed)).toBeVisible();
      await expect(page.getByRole("link", { name: /Upload document/ })).toHaveCount(0);

      await open(page, `${LIST}/new`);
      await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
      await expect(page.getByRole("button", { name: "Save as draft" })).toHaveCount(0);

      // Hiding the button is not the control: the file engine refuses the upload itself.
      const upload = await page.request.post("/api/files/upload?purpose=DOCUMENT", { multipart: { file: pdfFile(`viewer-${STAMP}.pdf`) } });
      expect(upload.status()).toBe(403);
      expect(await scalar("SELECT COUNT(*) FROM stored_files WHERE original_name = ?", [`viewer-${STAMP}.pdf`])).toBe(0);
    });

    test("opens an ordinary document read-only: its files can be viewed, nothing can be changed", async ({ page }) => {
      await open(page, LIST);
      await rowOf(page, DOC.renamed).getByRole("link", { name: DOC.renamed }).click();
      await expect(page).toHaveURL(new RegExp(`/doc/documents/${DOC.id}$`));
      await page.waitForLoadState("networkidle");
      await expect(page.getByRole("heading", { name: DOC.renamed })).toBeVisible();
      await expect(filesOf(page, 2)).toContainText(DOC.v2);
      await expect(page.getByRole("button", { name: `View ${DOC.v2}` })).toBeVisible();
      for (const name of ["Add new version", "Archive", "Restore"]) await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Edit details" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Delete / })).toHaveCount(0); // documents are never deleted from here

      await open(page, `${LIST}/${DOC.id}/edit`);
      await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
      await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);

      expect((await page.request.post(`/api/files/${await fileIdOf(DOC.v2)}/access?mode=view`)).status()).toBe(200);
    });

    test("a secure document shows in the library with a lock and no link, and its page and its file are refused", async ({ page }) => {
      await open(page, LIST);
      const row = rowOf(page, SECURE.title);
      await expect(row).toBeVisible();
      await expect(row.getByLabel("Secure document: you cannot open it")).toBeVisible();
      await expect(row.getByRole("link")).toHaveCount(0);
      await expect(row.getByText(new RegExp(SECURE.no))).toBeVisible(); // listed, not hidden
      // An ordinary document beside it is still a link.
      await expect(rowOf(page, PERMANENT.title).getByRole("link", { name: PERMANENT.title })).toBeVisible();

      await open(page, `${LIST}/${SECURE.id}`);
      await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
      await expect(page.getByText(SECURE.title)).toHaveCount(0);
      await expect(page.getByText(SECURE.pdf)).toHaveCount(0);
      await open(page, `${LIST}/${SECURE.id}/edit`);
      await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();

      // The file engine refuses the file as well, whatever the page does.
      expect((await page.request.post(`/api/files/${SECURE.fileId}/access?mode=view`)).status()).toBe(403);
      expect((await page.request.post(`/api/files/${SECURE.fileId}/access?mode=download`)).status()).toBe(403);
    });
  });
});
