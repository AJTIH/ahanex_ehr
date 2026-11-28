import { ADMIN } from "./support/accounts.js";
import { expect, open, signIn, test } from "./support/test.js";

const STAMP = Date.now().toString(36).toUpperCase();
const NAME = `E2E Probation ${STAMP}`;
const CODE = `E2E-${STAMP}`;

// Builds a whole-organization probation workflow, gives it one stage, publishes it, then checks that the same organization cannot get a second
// active whole-organization workflow for the document. (Written, not run: see doc/development/testing-standard.md.)
test.describe.serial("Approval workflows (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the Settings menu opens the workflows list", async ({ page }) => {
    await open(page, "/settings");
    await page.getByRole("link", { name: /Approval workflows/ }).first().click();
    await expect(page).toHaveURL(/\/approval-workflows/);
    await expect(page.getByRole("heading", { name: "Approval workflows" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Add workflow|Export CSV/ }).first()).toBeVisible();
  });

  test("creates a whole-organization workflow and opens it on an empty draft", async ({ page }) => {
    await open(page, "/approval-workflows/new");
    await page.getByLabel("Code").fill(CODE);
    await page.getByLabel("Name").fill(NAME);
    await page.getByRole("combobox", { name: /Document/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Probation confirmation" }).click(); // the pickers are searchable lists
    await page.getByRole("combobox", { name: /Organization/ }).click();
    await page.getByRole("dialog").getByRole("button").first().click();
    await page.getByRole("radio", { name: /Whole organization/ }).check();
    await page.getByRole("button", { name: "Create workflow" }).click();
    await expect(page).toHaveURL(/\/approval-workflows\/\d+$/);
    await expect(page.getByRole("heading", { name: new RegExp(NAME) })).toBeVisible();
    await expect(page.getByText(/Version 1/).first()).toBeVisible();
  });

  test("adds a stage, saves the draft and publishes it", async ({ page }) => {
    await open(page, "/approval-workflows");
    await page.getByPlaceholder("Search by code, name or document...").fill(NAME);
    await page.getByRole("link", { name: `Manage ${NAME}` }).click();
    await page.getByRole("button", { name: "Add a stage" }).click();
    await page.getByLabel("Step name").first().fill("Head of department");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: /Publish/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Publish" }).click();
    await expect(page.getByText(/Version 1 is in force/)).toBeVisible();
  });

  test("a second active whole-organization workflow for the same organization and document is refused", async ({ page }) => {
    await open(page, "/approval-workflows/new");
    await page.getByLabel("Code").fill(`${CODE}-2`);
    await page.getByLabel("Name").fill(`${NAME} copy`);
    await page.getByRole("combobox", { name: /Document/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Probation confirmation" }).click();
    await page.getByRole("combobox", { name: /Organization/ }).click();
    await page.getByRole("dialog").getByRole("button").first().click();
    await page.getByRole("button", { name: "Create workflow" }).click();
    await expect(page.getByText(/already has an active whole-organization workflow/).first()).toBeVisible();
  });
});
