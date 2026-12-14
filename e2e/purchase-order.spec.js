import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// Purchase orders (Purchase -> Purchase orders), the order desk built like the procedure billing desk.
// Fixtures: the spec uses a supplier and an item that already exist in the test database (an active supplier with a state code and an active
// item with a default GST rate (the GST rate is required, so an item without one would need it picked)); it states the clinic's state itself so the supply type can be worked out. When the database has no such
// supplier or item the desk tests are skipped, never faked.
const SUPPLIER = "SELECT name FROM suppliers WHERE is_active = 1 AND state_code IS NOT NULL ORDER BY id LIMIT 1";
const ITEM = "SELECT name FROM items WHERE is_active = 1 AND default_gst_rate IS NOT NULL ORDER BY id LIMIT 1";

test.describe.serial("purchase orders (Super Administrator)", () => {
  let supplier;
  let item;

  test.beforeAll(async () => {
    supplier = await scalar(SUPPLIER);
    item = await scalar(ITEM);
    await scalar("UPDATE campuses SET state_code = COALESCE(state_code, (SELECT state_code FROM suppliers WHERE is_active = 1 AND state_code IS NOT NULL ORDER BY id LIMIT 1)) WHERE id = 1");
  });

  test.beforeEach(async ({ page }) => {
    test.skip(!supplier || !item, "no supplier or item in the test database");
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("creates a draft, issues it from the list and sees it there", async ({ page }) => {
    await open(page, "/purchase/orders/new");
    await expect(page.getByRole("heading", { name: "New purchase order" })).toBeVisible();

    await page.getByLabel("Supplier", { exact: true }).click();
    await page.getByRole("button", { name: new RegExp(supplier) }).first().click();
    await page.getByLabel("Item", { exact: true }).click();
    await page.getByRole("button", { name: new RegExp(item) }).first().click();
    await page.getByLabel("Rate (₹)").fill("10");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("button", { name: "Save draft" })).toBeEnabled();

    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page).toHaveURL(/\/purchase\/orders\/\d+$/);
    await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();
    const poNo = await scalar("SELECT po_no FROM purchase_orders ORDER BY id DESC LIMIT 1");
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'PURCHASE_ORDER_CREATED' AND summary LIKE ?", [`Purchase order ${poNo} created%`])).toBe(1);

    await open(page, "/purchase/orders");
    const row = page.getByRole("row").filter({ has: page.getByText(poNo, { exact: true }) });
    await expect(row.getByText("Draft")).toBeVisible();
    await row.getByRole("button", { name: `Issue ${poNo}` }).click();
    await page.getByRole("button", { name: "Issue", exact: true }).click();
    await expect(row.getByText("Issued")).toBeVisible();
    expect(await scalar("SELECT status FROM purchase_orders WHERE po_no = ?", [poNo])).toBe("ISSUED");
  });
});

test.describe("purchase orders (read-only user)", () => {
  test("a direct URL to the new-order desk is refused by the server", async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/purchase/orders/new");
    await expect(page.getByRole("heading", { name: "New purchase order" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save draft" })).toHaveCount(0);
  });
});
