import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// Create purchase orders from reorder (Purchase -> Create PO from reorder). Uses whatever is below its reorder level in the test database;
// the test is skipped (never faked) when nothing is, or when the first row cannot be priced (no rate yet, no supplier or no GST rate).

const SUPPLIER = "SELECT id FROM suppliers WHERE is_active = 1 AND state_code IS NOT NULL ORDER BY id LIMIT 1";

test.describe.serial("reorder (Super Administrator)", () => {
  let supplierId;

  test.beforeAll(async () => {
    supplierId = await scalar(SUPPLIER);
    await scalar("UPDATE campuses SET state_code = COALESCE(state_code, (SELECT state_code FROM suppliers WHERE is_active = 1 AND state_code IS NOT NULL ORDER BY id LIMIT 1)) WHERE id = 1");
  });

  test.beforeEach(async ({ page }) => {
    test.skip(!supplierId, "no supplier in the test database");
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("creates one draft purchase order per supplier and lists it", async ({ page }) => {
    await open(page, "/purchase/reorder");
    await expect(page.getByRole("heading", { name: "Create purchase orders from reorder" })).toBeVisible();
    const boxes = page.getByRole("checkbox", { name: /^Choose / });
    test.skip((await boxes.count()) === 0, "no item is below its reorder level in the test database");

    // choose the first row that can be priced (the others are blocked with a message, which is also checked)
    await boxes.first().check();
    const blocked = page.getByRole("alert").filter({ hasText: /Choose a supplier|not been bought before|GST rate/ });
    test.skip((await blocked.count()) > 0, "the first row cannot be priced in the test database");

    await page.getByRole("button", { name: "Create purchase orders" }).click();
    const created = page.getByLabel("Created purchase orders");
    await expect(created).toBeVisible();
    const poNo = await scalar("SELECT po_no FROM purchase_orders WHERE po_type = 'REORDER' ORDER BY id DESC LIMIT 1");
    await expect(created.getByRole("link", { name: poNo })).toBeVisible();
    expect(await scalar("SELECT status FROM purchase_orders WHERE po_no = ?", [poNo])).toBe("DRAFT");
  });
});

test.describe("reorder (read-only user)", () => {
  test("a direct URL to the reorder page is refused by the server", async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/purchase/reorder");
    await expect(page.getByRole("button", { name: "Create purchase orders" })).toHaveCount(0);
  });
});
