import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, signIn, test } from "./support/test.js";

// The Store map screen (Clinic -> Masters -> Store map, migration 0148).
test.describe("Store map (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("lists one row per module", async ({ page }) => {
    await open(page, "/settings/inventory/store-map");
    await expect(page.getByRole("heading", { name: "Store map" })).toBeVisible();
    // Anchor on the module cell: a "Main Pharmacy" badge in another row must not match "Pharmacy".
    for (const label of ["Pharmacy", "IP medicines", "Purchase"]) {
      await expect(page.getByRole("row").filter({ has: page.getByRole("cell", { name: label, exact: true }) })).toHaveCount(1);
    }
  });

  test("the edit page opens for a module with an Edit action", async ({ page }) => {
    await open(page, "/settings/inventory/store-map");
    await page.getByRole("link", { name: "Edit Purchase" }).click();
    await expect(page).toHaveURL(/\/store-map\/PURCHASE\/edit$/);
    await expect(page.getByRole("button", { name: "Save changes" })).toBeVisible();
  });

  test("saving with no store ticked is refused by the form", async ({ page }) => {
    await open(page, "/settings/inventory/store-map/PURCHASE/edit");
    for (const box of await page.getByRole("checkbox").all()) if (await box.isChecked()) await box.click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Choose at least one store.")).toBeVisible();
  });
});

test.describe("Store map (Viewer)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("a viewer without the Store map rights is refused the page", async ({ page }) => {
    await open(page, "/settings/inventory/store-map");
    await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
  });
});
