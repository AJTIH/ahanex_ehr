import { ADMIN, SCOPED, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// One of the three short Doc masters, end to end. Trusts and companies and Groups run through the very same files
// (src/features/doc-master), so Streams stands for all three; the differences between them are unit-tested.
const LIST = "/doc/masters/streams";
const STAMP = Date.now().toString(36).toUpperCase();
// The code takes 2 to 10 letters or digits: "E" + the 8-character stamp.
const ITEM = { code: `E${STAMP}`.slice(0, 10), name: `E2E Stream ${STAMP}` };
const RENAMED = `E2E Stream Renamed ${STAMP}`;

const rowOf = (page, name) => page.getByRole("row").filter({ has: page.getByText(name, { exact: true }) });
const audits = (eventType, summary) =>
  scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = ? AND entity_type = 'document_streams' AND summary = ?", [eventType, summary]);

test.describe.serial("document streams master (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN, { unlockDocs: true });
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the Streams menu is in the Doc sidebar and the page lists the seeded streams", async ({ page }) => {
    await open(page, LIST);
    await expect(page.getByRole("heading", { name: "Streams" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Streams" }).first()).toBeVisible();
    await expect(page.getByRole("tab", { name: /^All/ })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Asks for institution" })).toBeVisible();
    // Only Academic asks for the institution.
    await expect(rowOf(page, "Academic").getByText("Yes", { exact: true })).toBeVisible();
    await expect(rowOf(page, "Hospital related").getByText("No", { exact: true })).toBeVisible();
    await expect(rowOf(page, "Academic").getByText("Active", { exact: true })).toBeVisible();
  });

  test("validation messages come from the shadcn Field and block the save", async ({ page }) => {
    await open(page, `${LIST}/new`);
    await page.getByRole("button", { name: "Create stream" }).click();
    await expect(page.getByText("Enter a name.")).toBeVisible();
    await expect(page.getByText("Enter 2 to 10 letters or digits, without spaces.")).toBeVisible();
    await expect(page).toHaveURL(/\/doc\/masters\/streams\/new$/);

    // A code with a space is refused too.
    await page.getByLabel("Code").fill("A B");
    await page.getByLabel("Name").fill("Spaced code");
    await page.getByRole("button", { name: "Create stream" }).click();
    await expect(page.getByText("Enter 2 to 10 letters or digits, without spaces.")).toBeVisible();
    await expect(page).toHaveURL(/\/doc\/masters\/streams\/new$/);
    expect(await scalar("SELECT COUNT(*) FROM document_streams WHERE name = 'Spaced code'")).toBe(0);
  });

  test("creates a stream, stores the code in upper case with its switch, and it is audited", async ({ page }) => {
    await open(page, `${LIST}/new`);
    await expect(page.getByRole("checkbox", { name: "Active", exact: true })).toHaveCount(0);
    await page.getByLabel("Code").fill(ITEM.code.toLowerCase());
    await page.getByLabel("Name").fill(ITEM.name);
    await page.getByRole("checkbox", { name: "Ask for the institution" }).click();
    await page.getByRole("button", { name: "Create stream" }).click();

    await expect(page).toHaveURL(/\/doc\/masters\/streams$/);
    await expect(rowOf(page, ITEM.name).getByText("Active", { exact: true })).toBeVisible();
    await expect(rowOf(page, ITEM.name).getByText("Yes", { exact: true })).toBeVisible();
    expect(await scalar("SELECT code FROM document_streams WHERE name = ?", [ITEM.name])).toBe(ITEM.code);
    expect(await scalar("SELECT is_institution_required FROM document_streams WHERE code = ?", [ITEM.code])).toBe(1);
    expect(await scalar("SELECT is_active FROM document_streams WHERE code = ?", [ITEM.code])).toBe(1);
    expect(await audits("CREATE", `Streams: ${ITEM.code} created`)).toBe(1);
  });

  test("the same code is refused with a readable message", async ({ page }) => {
    await open(page, `${LIST}/new`);
    await page.getByLabel("Code").fill(ITEM.code);
    await page.getByLabel("Name").fill(`${ITEM.name} again`);
    await page.getByRole("button", { name: "Create stream" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "with this code already exists" }).first()).toBeVisible();
    await expect(page).toHaveURL(/\/doc\/masters\/streams\/new$/);
    expect(await scalar("SELECT COUNT(*) FROM document_streams WHERE code = ?", [ITEM.code])).toBe(1);
  });

  test("the same name is refused with a readable message", async ({ page }) => {
    await open(page, `${LIST}/new`);
    await page.getByLabel("Code").fill(`F${STAMP}`.slice(0, 10));
    await page.getByLabel("Name").fill(ITEM.name);
    await page.getByRole("button", { name: "Create stream" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "with this name already exists" }).first()).toBeVisible();
    await expect(page).toHaveURL(/\/doc\/masters\/streams\/new$/);
    expect(await scalar("SELECT COUNT(*) FROM document_streams WHERE name = ?", [ITEM.name])).toBe(1);
  });

  test("renaming and switching the flag off work and are audited", async ({ page }) => {
    await open(page, LIST);
    await rowOf(page, ITEM.name).getByRole("link", { name: `Edit ${ITEM.name}` }).click();
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("heading", { name: "Edit stream" })).toBeVisible();
    await expect(page.getByLabel("Code")).toHaveValue(ITEM.code);
    await expect(page.getByRole("checkbox", { name: "Ask for the institution" })).toBeChecked();
    await page.getByLabel("Name").fill(RENAMED);
    await page.getByRole("checkbox", { name: "Ask for the institution" }).click();
    await page.getByRole("button", { name: "Save changes" }).click();

    await expect(page).toHaveURL(/\/doc\/masters\/streams$/);
    await expect(rowOf(page, RENAMED).getByText("No", { exact: true })).toBeVisible();
    expect(await scalar("SELECT name FROM document_streams WHERE code = ?", [ITEM.code])).toBe(RENAMED);
    expect(await scalar("SELECT is_institution_required FROM document_streams WHERE code = ?", [ITEM.code])).toBe(0);
    expect(await audits("UPDATE", `Streams: ${ITEM.code} updated`)).toBe(1);
  });

  test("deactivating and activating again work and are audited", async ({ page }) => {
    await open(page, LIST);
    await rowOf(page, RENAMED).getByRole("link", { name: `Edit ${RENAMED}` }).click();
    await page.waitForLoadState("networkidle");
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/doc\/masters\/streams$/);
    await expect(rowOf(page, RENAMED).getByText("Inactive", { exact: true })).toBeVisible();
    expect(await scalar("SELECT is_active FROM document_streams WHERE code = ?", [ITEM.code])).toBe(0);
    expect(await audits("UPDATE", `Streams: ${ITEM.code} deactivated`)).toBe(1);

    // It is listed under the Inactive tab, not under Active.
    await page.getByRole("tab", { name: /^Active/ }).click();
    await expect(rowOf(page, RENAMED)).toHaveCount(0);
    await page.getByRole("tab", { name: /^Inactive/ }).click();
    await expect(rowOf(page, RENAMED)).toHaveCount(1);

    await rowOf(page, RENAMED).getByRole("link", { name: `Edit ${RENAMED}` }).click();
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("checkbox", { name: "Active", exact: true })).not.toBeChecked();
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/doc\/masters\/streams$/);
    await expect(rowOf(page, RENAMED).getByText("Active", { exact: true })).toBeVisible();
    expect(await scalar("SELECT is_active FROM document_streams WHERE code = ?", [ITEM.code])).toBe(1);
    // The rename before and the activation now are both plain updates.
    expect(await audits("UPDATE", `Streams: ${ITEM.code} updated`)).toBe(2);
  });

  test("trusts and companies use the same screen without the switch", async ({ page }) => {
    await open(page, "/doc/masters/legal-entities");
    await expect(page.getByRole("heading", { name: "Trusts and companies" })).toBeVisible();
    await expect(rowOf(page, "Quilon Medical Trust").getByRole("cell", { name: "QMT", exact: true })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Asks for institution" })).toHaveCount(0);
    await open(page, "/doc/masters/legal-entities/new");
    await expect(page.getByRole("button", { name: "Create trust or company" })).toBeVisible();
    await expect(page.locator("form").getByRole("checkbox")).toHaveCount(0);
  });

  test("an unknown list name is a 404, not an error", async ({ page }) => {
    await open(page, "/doc/masters/users");
    await expect(page.getByRole("heading", { name: /doesn.t exist/ })).toBeVisible();
    await open(page, "/doc/masters/streams/999999999/edit");
    await expect(page.getByRole("heading", { name: /doesn.t exist/ })).toBeVisible();
  });
});

test.describe("document streams master (Viewer)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, VIEWER, { unlockDocs: true });
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("a viewer can read the list but is not offered Add or Edit", async ({ page }) => {
    await open(page, LIST);
    await expect(page.getByRole("heading", { name: "Streams" })).toBeVisible();
    await expect(rowOf(page, "Academic")).toHaveCount(1);
    await expect(page.getByRole("link", { name: /Add stream/ })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /^Edit / })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "View Academic" })).toBeVisible();
  });

  test("a viewer is refused the Add page", async ({ page }) => {
    await open(page, `${LIST}/new`);
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Create stream" })).toHaveCount(0);
  });

  test("a viewer opens a stream read-only: no Save button, nothing can be changed", async ({ page }) => {
    const id = await scalar("SELECT id FROM document_streams WHERE code = 'ACADEMIC'");
    await open(page, `${LIST}/${id}/edit`);
    await expect(page.getByRole("heading", { name: "View stream" })).toBeVisible();
    await expect(page.getByLabel("Code")).toBeDisabled();
    await expect(page.getByLabel("Name")).toBeDisabled();
    await expect(page.getByRole("checkbox", { name: "Active", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);
    expect(await scalar("SELECT name FROM document_streams WHERE code = 'ACADEMIC'")).toBe("Academic");
  });

  test("a viewer reads the other two lists as well", async ({ page }) => {
    await open(page, "/doc/masters/groups");
    await expect(page.getByRole("heading", { name: "Groups" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Add group/ })).toHaveCount(0);
    await open(page, "/doc/masters/legal-entities/new");
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
  });
});

test.describe("document masters (a role held for one organization only)", () => {
  test("a scoped right never opens these campus-wide lists", async ({ page }) => {
    await signIn(page, SCOPED, { unlockDocs: true });
    await expect(page).toHaveURL(/\/modules$/);
    for (const url of [LIST, "/doc/masters/legal-entities", "/doc/masters/groups", "/doc/categories"]) {
      await open(page, url);
      await expect(page.getByRole("heading", { name: /have access/ }), url).toBeVisible();
    }
  });
});
