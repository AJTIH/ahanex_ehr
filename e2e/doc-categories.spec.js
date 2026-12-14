import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

const PAGE = "/settings/doc/categories";
const STAMP = Date.now().toString(36).toUpperCase();
const SUB = `E2E Sub ${STAMP}`;
const RENAMED = `E2E Sub Renamed ${STAMP}`;
const NESTED = `E2E Nested ${STAMP}`;
const MASTER = `E2E Master ${STAMP}`;

// A row of one of the three lists, and the part of it that is clicked to choose it (the Edit button sits beside it).
const item = (page, name) => page.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });
const pick = (page, name) => page.locator("button[aria-pressed]").filter({ has: page.getByText(name, { exact: true }) });
const dialog = (page) => page.getByRole("dialog");
const field = (name, column = "name") => scalar(`SELECT ${column} FROM document_categories WHERE name = ?`, [name]);
const audits = (summary) => scalar("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'document_categories' AND summary = ?", [summary]);

async function openEdit(page, name) {
  await page.getByRole("button", { name: `Edit ${name}`, exact: true }).click();
  await expect(dialog(page).getByLabel("Name")).toHaveValue(name);
}

test.describe.serial("document categories (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN, { unlockDocs: true });
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the Categories menu is in the Doc sidebar and the page lists the seeded master categories with their codes", async ({ page }) => {
    await open(page, PAGE);
    await expect(page.getByRole("heading", { name: "Document categories" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Categories" }).first()).toBeVisible();
    await expect(page.getByText(/15 master categories/)).toBeVisible();

    // The first trust's code is the prefix; the number is the category number.
    await expect(page.getByRole("button", { name: "QMT", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(item(page, "Trust Constitution & Governance").getByText("QMT-01", { exact: true })).toBeVisible();
    await expect(item(page, "Land & Property").getByText("QMT-03", { exact: true })).toBeVisible();
    await expect(item(page, "Vehicles").getByText("QMT-15", { exact: true })).toBeVisible();

    // The first master category is chosen to start with, so its sub categories are shown.
    await expect(pick(page, "Trust Constitution & Governance")).toHaveAttribute("aria-pressed", "true");
    await expect(item(page, "Trust deeds")).toBeVisible();
  });

  test("selecting a master category shows its sub categories, and a sub category its nested ones", async ({ page }) => {
    await open(page, PAGE);
    await pick(page, "Land & Property").click();
    await expect(pick(page, "Land & Property")).toHaveAttribute("aria-pressed", "true");
    await expect(item(page, "Title deeds")).toBeVisible();
    await expect(item(page, "Survey records")).toBeVisible();
    await expect(item(page, "Trust deeds")).toHaveCount(0);
    await expect(page.getByText("in QMT-03 Land & Property")).toBeVisible();
    // Its first sub category has no third level, and the screen says so.
    await expect(page.getByText(/^No nested categories\./)).toBeVisible();

    await pick(page, "Land documents").click();
    await expect(item(page, "Land name / property address")).toBeVisible();
    await expect(page.getByText(/^No nested categories\./)).toHaveCount(0);
  });

  test("the prefix buttons show the same tree with another trust's code", async ({ page }) => {
    await open(page, PAGE);
    await page.getByRole("button", { name: "RMT", exact: true }).click();
    await expect(item(page, "Land & Property").getByText("RMT-03", { exact: true })).toBeVisible();
    await expect(page.getByText("QMT-03", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "QSSH", exact: true }).click();
    await expect(item(page, "Vehicles").getByText("QSSH-15", { exact: true })).toBeVisible();
  });

  test("the name is required", async ({ page }) => {
    await open(page, PAGE);
    await pick(page, "Vehicles").click();
    await page.getByRole("button", { name: "Add sub category", exact: true }).click();
    await expect(dialog(page).getByRole("heading", { name: "Add sub category" })).toBeVisible();
    await dialog(page).getByRole("button", { name: "Add sub category", exact: true }).click();
    await expect(dialog(page).getByText("Enter a name.")).toBeVisible();
    await dialog(page).getByRole("button", { name: "Cancel" }).click();
    await expect(dialog(page)).toHaveCount(0);
  });

  test("adds a sub category under the chosen master category, and it is audited", async ({ page }) => {
    await open(page, PAGE);
    await pick(page, "Vehicles").click();
    await expect(item(page, "FASTag")).toBeVisible();
    await page.getByRole("button", { name: "Add sub category", exact: true }).click();
    await expect(dialog(page).getByText('It will be added under "Vehicles".')).toBeVisible();
    await dialog(page).getByLabel("Name").fill(SUB);
    await dialog(page).getByRole("button", { name: "Add sub category", exact: true }).click();

    await expect(dialog(page)).toHaveCount(0);
    await expect(item(page, SUB)).toBeVisible();
    // Vehicles is still the chosen master category after the list reloads.
    await expect(pick(page, "Vehicles")).toHaveAttribute("aria-pressed", "true");

    expect(await field(SUB, "level_no")).toBe(2);
    expect(await field(SUB, "category_no")).toBeNull();
    expect(await field(SUB, "is_active")).toBe(1);
    expect(await scalar("SELECT p.name FROM document_categories c JOIN document_categories p ON p.id = c.parent_category_id WHERE c.name = ?", [SUB])).toBe("Vehicles");
    // It goes to the end of its list.
    expect(await scalar("SELECT c.sort_order = (SELECT MAX(s.sort_order) FROM document_categories s WHERE s.parent_category_id = c.parent_category_id) FROM document_categories c WHERE c.name = ?", [SUB])).toBe(1);
    expect(await audits(`Document sub category "${SUB}" created`)).toBe(1);
  });

  test("the same name under the same parent is refused with a readable message", async ({ page }) => {
    await open(page, PAGE);
    await pick(page, "Vehicles").click();
    await page.getByRole("button", { name: "Add sub category", exact: true }).click();
    await dialog(page).getByLabel("Name").fill(SUB);
    await dialog(page).getByRole("button", { name: "Add sub category", exact: true }).click();
    await expect(dialog(page).getByRole("alert").filter({ hasText: "already used at this level" }).first()).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM document_categories WHERE name = ?", [SUB])).toBe(1);
  });

  test("adds a nested category under the new sub category (the third level)", async ({ page }) => {
    await open(page, PAGE);
    await pick(page, "Vehicles").click();
    await pick(page, SUB).click();
    await expect(page.getByText(`in ${SUB}`, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Add nested category", exact: true }).click();
    await dialog(page).getByLabel("Name").fill(NESTED);
    await dialog(page).getByRole("button", { name: "Add nested category", exact: true }).click();

    await expect(dialog(page)).toHaveCount(0);
    await expect(item(page, NESTED)).toBeVisible();
    expect(await field(NESTED, "level_no")).toBe(3);
    expect(await field(NESTED, "category_no")).toBeNull();
    expect(await audits(`Document nested category "${NESTED}" created`)).toBe(1);
  });

  test("a category with active categories under it cannot be deactivated", async ({ page }) => {
    await open(page, PAGE);
    await pick(page, "Vehicles").click();
    await openEdit(page, SUB);
    await dialog(page).getByRole("checkbox", { name: "Active", exact: true }).click();
    await dialog(page).getByRole("button", { name: "Save changes" }).click();
    await expect(dialog(page).getByRole("alert").filter({ hasText: "Deactivate the 1 active category under it first." }).first()).toBeVisible();
    expect(await field(SUB, "is_active")).toBe(1);
  });

  test("renames the sub category, and it is audited", async ({ page }) => {
    await open(page, PAGE);
    await pick(page, "Vehicles").click();
    await openEdit(page, SUB);
    await expect(dialog(page).getByRole("heading", { name: "Edit sub category" })).toBeVisible();
    await dialog(page).getByLabel("Name").fill(RENAMED);
    await dialog(page).getByRole("button", { name: "Save changes" }).click();

    await expect(dialog(page)).toHaveCount(0);
    await expect(item(page, RENAMED)).toBeVisible();
    await expect(item(page, SUB)).toHaveCount(0);
    expect(await scalar("SELECT COUNT(*) FROM document_categories WHERE name = ?", [SUB])).toBe(0);
    expect(await field(RENAMED, "level_no")).toBe(2);
    // The summary names the category as it was before the change.
    expect(await audits(`Document category "${SUB}" updated`)).toBe(1);
  });

  test("deactivates the nested category and then the sub category, and it is audited", async ({ page }) => {
    await open(page, PAGE);
    await pick(page, "Vehicles").click();
    await pick(page, RENAMED).click();

    await openEdit(page, NESTED);
    await dialog(page).getByRole("checkbox", { name: "Active", exact: true }).click();
    await dialog(page).getByRole("button", { name: "Save changes" }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(item(page, NESTED).getByText("Inactive", { exact: true })).toBeVisible();
    expect(await field(NESTED, "is_active")).toBe(0);

    await openEdit(page, RENAMED);
    await dialog(page).getByRole("checkbox", { name: "Active", exact: true }).click();
    await dialog(page).getByRole("button", { name: "Save changes" }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(item(page, RENAMED).getByText("Inactive", { exact: true })).toBeVisible();
    expect(await field(RENAMED, "is_active")).toBe(0);
    expect(await audits(`Document category "${RENAMED}" deactivated`)).toBe(1);

    // Nothing can be added under an inactive category.
    await expect(page.getByRole("button", { name: "Add nested category", exact: true })).toHaveCount(0);
  });

  test("a category under an inactive parent cannot be activated until the parent is", async ({ page }) => {
    await open(page, PAGE);
    await pick(page, "Vehicles").click();
    await pick(page, RENAMED).click();

    await openEdit(page, NESTED);
    await dialog(page).getByRole("checkbox", { name: "Active", exact: true }).click();
    await dialog(page).getByRole("button", { name: "Save changes" }).click();
    await expect(dialog(page).getByRole("alert").filter({ hasText: "Its parent is inactive" }).first()).toBeVisible();
    expect(await field(NESTED, "is_active")).toBe(0);
    await dialog(page).getByRole("button", { name: "Cancel" }).click();

    await openEdit(page, RENAMED);
    await dialog(page).getByRole("checkbox", { name: "Active", exact: true }).click();
    await dialog(page).getByRole("button", { name: "Save changes" }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(item(page, RENAMED).getByText("Inactive", { exact: true })).toHaveCount(0);
    expect(await field(RENAMED, "is_active")).toBe(1);
  });

  test("Move up and Move down change the order among the sub categories", async ({ page }) => {
    const place = () => field(RENAMED, "sort_order");
    const before = await place();
    await open(page, PAGE);
    await pick(page, "Vehicles").click();
    await openEdit(page, RENAMED);

    await dialog(page).getByRole("button", { name: "Move up" }).click();
    await expect.poll(place).toBe(before - 1);
    expect(await audits(`Document category "${RENAMED}" moved up`)).toBe(1);

    await expect(dialog(page).getByRole("button", { name: "Move down" })).toBeEnabled();
    await dialog(page).getByRole("button", { name: "Move down" }).click();
    await expect.poll(place).toBe(before);

    // It is the last one again: moving down once more changes nothing and is not audited.
    await expect(dialog(page).getByRole("button", { name: "Move down" })).toBeEnabled();
    await dialog(page).getByRole("button", { name: "Move down" }).click();
    await page.waitForLoadState("networkidle");
    await expect(dialog(page).getByRole("button", { name: "Move down" })).toBeEnabled();
    expect(await place()).toBe(before);
    expect(await audits(`Document category "${RENAMED}" moved down`)).toBe(1);
    // No two sub categories of Vehicles share a place.
    expect(
      await scalar(
        `SELECT COUNT(*) - COUNT(DISTINCT c.sort_order) FROM document_categories c
          JOIN document_categories p ON p.id = c.parent_category_id WHERE p.name = 'Vehicles' AND p.level_no = 1`,
      ),
    ).toBe(0);
  });

  test("a new master category takes the next category number", async ({ page }) => {
    const highest = Number(await scalar("SELECT MAX(category_no) FROM document_categories"));
    await open(page, PAGE);
    await page.getByRole("button", { name: "Add master category", exact: true }).click();
    await expect(dialog(page).getByText("It gets the next category number when you save.")).toBeVisible();
    await dialog(page).getByLabel("Name").fill(MASTER);
    await dialog(page).getByRole("button", { name: "Add master category", exact: true }).click();

    await expect(dialog(page)).toHaveCount(0);
    expect(await field(MASTER, "level_no")).toBe(1);
    expect(await field(MASTER, "category_no")).toBe(highest + 1);
    await expect(item(page, MASTER).getByText(`QMT-${highest + 1}`, { exact: true })).toBeVisible();
    expect(await audits(`Document master category "${MASTER}" created`)).toBe(1);

    // A master category with the same name is refused.
    await page.getByRole("button", { name: "Add master category", exact: true }).click();
    await dialog(page).getByLabel("Name").fill(MASTER);
    await dialog(page).getByRole("button", { name: "Add master category", exact: true }).click();
    await expect(dialog(page).getByRole("alert").filter({ hasText: "already used at this level" }).first()).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM document_categories WHERE name = ?", [MASTER])).toBe(1);
  });
});

test.describe("document categories (Viewer)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, VIEWER, { unlockDocs: true });
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("a viewer can browse the tree but is not offered Add or Edit", async ({ page }) => {
    await open(page, PAGE);
    await expect(page.getByRole("heading", { name: "Document categories" })).toBeVisible();
    await expect(item(page, "Land & Property")).toBeVisible();
    await pick(page, "Land & Property").click();
    await expect(item(page, "Title deeds")).toBeVisible();

    await expect(page.getByRole("button", { name: /^Add (master|sub|nested) category$/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Edit / })).toHaveCount(0);
  });
});
