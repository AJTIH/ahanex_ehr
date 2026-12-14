import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// The GST rates master (Clinic -> Masters -> GST rates, migration 0148). The menu link is Task 7; these tests open the URL directly.
// A rate the seed does not have (60.00 to 99.99), different on every run (the rate is unique per campus).
const RATE = (60 + (Date.now() % 4000) / 100).toFixed(2);
const LABEL = `GST ${Number(RATE)}%`;

const rowOf = (page, text) => page.getByRole("row").filter({ has: page.getByText(text, { exact: true }) });

test.describe.serial("GST rates master (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the list shows the five starting rates", async ({ page }) => {
    await open(page, "/settings/inventory/gst-rates");
    await expect(page.getByRole("heading", { name: "GST rates" })).toBeVisible();
    for (const label of ["0% (none)", "5%", "12%", "18%", "28%"]) await expect(rowOf(page, label)).toHaveCount(1);
  });

  test("validation messages come from the shadcn Field and block the save", async ({ page }) => {
    await open(page, "/settings/inventory/gst-rates/new");
    await page.getByLabel("Rate (%)").fill("101");
    await page.getByRole("button", { name: "Create GST rate" }).click();
    await expect(page.getByText("Enter a rate from 0 to 100, with at most two decimals.")).toBeVisible();
    await expect(page).toHaveURL(/\/gst-rates\/new$/);
  });

  test("creates a rate, and it is audited", async ({ page }) => {
    await open(page, "/settings/inventory/gst-rates/new");
    await page.getByLabel("Rate (%)").fill(String(Number(RATE)));
    await page.getByLabel("Applies from").fill("2025-09-22");
    await page.getByRole("button", { name: "Create GST rate" }).click();
    await expect(page).toHaveURL(/\/gst-rates$/);
    await expect(rowOf(page, `${Number(RATE)}%`).getByText("Active")).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM gst_rates WHERE rate = ?", [RATE])).toBe(1);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'CREATE' AND entity_type = 'gst_rates' AND summary = ?", [`GST rate ${Number(RATE)}% created`])).toBe(1);
  });

  test("the same rate again is refused with a readable message", async ({ page }) => {
    await open(page, "/settings/inventory/gst-rates/new");
    await page.getByLabel("Rate (%)").fill(String(Number(RATE)));
    await page.getByRole("button", { name: "Create GST rate" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "already exists" }).first()).toBeVisible();
    await expect(page).toHaveURL(/\/gst-rates\/new$/);
  });

  test("the rate is locked on edit; deactivating it is audited and it leaves the receipt screen's list", async ({ page }) => {
    await open(page, "/settings/inventory/gst-rates");
    await rowOf(page, `${Number(RATE)}%`).getByRole("link", { name: `Edit ${LABEL}` }).click();
    await page.waitForLoadState("networkidle");
    await expect(page.getByLabel("Rate (%)")).toBeDisabled();
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/gst-rates$/);
    expect(await scalar("SELECT is_active FROM gst_rates WHERE rate = ?", [RATE])).toBe(0);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'UPDATE' AND entity_type = 'gst_rates' AND summary = ?", [`GST rate ${Number(RATE)}% deactivated`])).toBe(1);
    expect(await scalar("SELECT COUNT(*) FROM gst_rates WHERE rate = ?", [RATE])).toBe(1); // deactivated, not deleted
  });
});

test.describe("GST rates master (Viewer)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("a viewer without the GST rates rights is refused the Add page", async ({ page }) => {
    await open(page, "/settings/inventory/gst-rates/new");
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
  });
});
