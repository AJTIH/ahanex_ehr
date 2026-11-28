import { ADMIN, NOMENU, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

const EARN_TYPES = "/settings/hrm/earn-types";
const PAY_HEADS = "/settings/hrm/pay-heads";
const STAMP = Date.now().toString(36).toUpperCase();
const TYPE = `E2E Allowances ${STAMP}`;
const HEAD = `E2E Conveyance ${STAMP}`;
const rowOf = (page, name) => page.getByRole("row").filter({ has: page.getByText(name, { exact: true }) });

test.describe.serial("Earn types and pay heads (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("lists the three earn types of InteliQo", async ({ page }) => {
    await open(page, EARN_TYPES);
    await expect(page.getByRole("heading", { name: "Earn types" })).toBeVisible();
    for (const name of ["Fixed wages", "Earnings", "Deductions"]) await expect(rowOf(page, name)).toBeVisible();
    await expect(rowOf(page, "Deductions").getByText("Deduction", { exact: true })).toBeVisible();
  });

  test("a blank name is refused by the shadcn Field", async ({ page }) => {
    await open(page, `${EARN_TYPES}/new`);
    await page.getByRole("button", { name: "Create earn type" }).click();
    await expect(page.getByText("Enter a name.")).toBeVisible();
    await expect(page).toHaveURL(/\/settings\/hrm\/earn-types\/new$/);
  });

  test("creates an earn type, refuses the same name again, and audits the creation", async ({ page }) => {
    await open(page, `${EARN_TYPES}/new`);
    await page.getByLabel("Name").fill(TYPE);
    await page.getByLabel("Kind").click();
    await page.getByRole("option", { name: "Earning", exact: true }).click();
    await page.getByRole("button", { name: "Create earn type" }).click();
    await expect(page).toHaveURL(/\/settings\/hrm\/earn-types$/);
    await expect(rowOf(page, TYPE)).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'earn_types' AND summary = ?", [`Earn type: ${TYPE} created`])).toBe(1);

    await open(page, `${EARN_TYPES}/new`);
    await page.getByLabel("Name").fill(TYPE.toLowerCase());
    await page.getByLabel("Kind").click();
    await page.getByRole("option", { name: "Earning", exact: true }).click();
    await page.getByRole("button", { name: "Create earn type" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "An earn type with this name already exists." })).toBeVisible();
  });

  test("creates a pay head under it with its treatment, and audits the creation", async ({ page }) => {
    await open(page, `${PAY_HEADS}/new`);
    await page.getByLabel("Name").fill(HEAD);
    await page.getByLabel("Earn type").click();
    await page.getByRole("option", { name: TYPE, exact: true }).click();
    await page.getByRole("checkbox", { name: "Provident Fund wages" }).click();
    await page.getByRole("checkbox", { name: "Taxable for TDS" }).click();
    await page.getByRole("button", { name: "Create pay head" }).click();
    await expect(page).toHaveURL(/\/settings\/hrm\/pay-heads$/);
    const row = rowOf(page, HEAD);
    await expect(row).toBeVisible();
    await expect(row.getByText(TYPE, { exact: true })).toBeVisible();
    expect(await scalar("SELECT in_pf_wages FROM pay_heads WHERE name = ?", [HEAD])).toBe(1);
    expect(await scalar("SELECT in_tds_taxable FROM pay_heads WHERE name = ?", [HEAD])).toBe(1);
    expect(await scalar("SELECT in_esi_wages FROM pay_heads WHERE name = ?", [HEAD])).toBe(0);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE entity_type = 'pay_heads' AND summary = ?", [`Pay head: ${HEAD} created`])).toBe(1);
  });

  test("the treatment checkboxes are disabled for a head under a Deduction earn type", async ({ page }) => {
    await open(page, `${PAY_HEADS}/new`);
    await page.getByLabel("Earn type").click();
    await page.getByRole("option", { name: "Deductions", exact: true }).click();
    for (const name of ["Counts as wages (Code on Wages)", "Provident Fund wages", "ESI wages", "Gratuity base"]) await expect(page.getByRole("checkbox", { name })).toBeDisabled();
  });

  test("a head that is not under an active earn type cannot be saved", async ({ page }) => {
    await open(page, `${PAY_HEADS}/new`);
    await page.getByLabel("Name").fill(`E2E No type ${STAMP}`);
    await page.getByRole("button", { name: "Create pay head" }).click();
    await expect(page.getByText("Choose an earn type.")).toBeVisible();
  });
});

test.describe("Earn types and pay heads — closed to people without the rights", () => {
  for (const [label, account] of [["a viewer", VIEWER], ["a user with no menu rights", NOMENU]]) {
    for (const path of [EARN_TYPES, PAY_HEADS]) {
      test(`${label} is refused ${path}`, async ({ page }) => {
        await signIn(page, account);
        await expect(page).toHaveURL(/\/modules$/);
        await open(page, path);
        await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
      });
    }
  }
});
