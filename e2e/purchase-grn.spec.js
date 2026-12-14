import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// Goods receipts (Purchase -> Goods receipts), the receipt desk built like the procedure billing desk.
// Fixtures: an active supplier with a state code and an active item with a default GST rate that already exist in the test database (the clinic's
// state is stated here so the supply type can be worked out). When there are none the desk tests are skipped, never faked.
const SUPPLIER = "SELECT name FROM suppliers WHERE is_active = 1 AND state_code IS NOT NULL ORDER BY id LIMIT 1";
const ITEM = "SELECT name FROM items WHERE is_active = 1 AND default_gst_rate IS NOT NULL ORDER BY id LIMIT 1";
const stamp = () => String(Date.now()).slice(-8);

// Fills the first row of the desk: batch, expiry, MRP (the quantity is left as the desk set it unless one is given).
async function fillRow(page, { batch, quantity }) {
  await page.getByLabel("Batch number, line 1").fill(batch);
  await page.getByLabel("Expiry date, line 1").fill("2035-12-31");
  await page.getByLabel("MRP, line 1").fill("15");
  if (quantity) await page.getByLabel("Quantity, line 1").fill(String(quantity));
}

async function receive(page) {
  await page.getByRole("button", { name: "Receive stock" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Receive stock" }).click();
}

test.describe.serial("goods receipts (Super Administrator)", () => {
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

  test("receives a purchase order in two parts: partly received, then closed", async ({ page }) => {
    // an issued order of 10
    await open(page, "/purchase/orders/new");
    await page.getByLabel("Supplier", { exact: true }).click();
    await page.getByRole("button", { name: new RegExp(supplier) }).first().click();
    await page.getByLabel("Item", { exact: true }).click();
    await page.getByRole("button", { name: new RegExp(item) }).first().click();
    await page.getByLabel("Qty").fill("10");
    await page.getByLabel("Rate (₹)").fill("10");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("button", { name: "Save and issue" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Issue", exact: true }).click();
    await expect(page).toHaveURL(/\/purchase\/orders\/\d+$/);
    const poId = await scalar("SELECT id FROM purchase_orders ORDER BY id DESC LIMIT 1");
    const poNo = await scalar("SELECT po_no FROM purchase_orders WHERE id = ?", [poId]);

    // part one: 6 of 10
    await open(page, `/purchase/receipts/new?po=${poId}`);
    await expect(page.getByRole("heading", { name: `Receive goods against ${poNo}` })).toBeVisible();
    await expect(page.getByLabel("Quantity, line 1")).toHaveValue("10");
    await page.getByLabel("Supplier invoice no.").fill(`E2E-${stamp()}-A`);
    await fillRow(page, { batch: `E2EA${stamp()}`, quantity: 6 });
    await receive(page);
    await expect(page).toHaveURL(/\/purchase\/receipts\/\d+$/);
    expect(await scalar("SELECT status FROM purchase_orders WHERE id = ?", [poId])).toBe("PARTLY_RECEIVED");

    // part two: the 4 still to receive; more than that is cut back to 4
    await open(page, `/purchase/receipts/new?po=${poId}`);
    await expect(page.getByLabel("Quantity, line 1")).toHaveValue("4");
    await page.getByLabel("Quantity, line 1").fill("9");
    await expect(page.getByLabel("Quantity, line 1")).toHaveValue("4");
    await page.getByLabel("Supplier invoice no.").fill(`E2E-${stamp()}-B`);
    await fillRow(page, { batch: `E2EB${stamp()}` });
    await receive(page);
    await expect(page).toHaveURL(/\/purchase\/receipts\/\d+$/);
    expect(await scalar("SELECT status FROM purchase_orders WHERE id = ?", [poId])).toBe("CLOSED");
    expect(await scalar("SELECT COUNT(*) FROM purchase_receipts WHERE po_id = ?", [poId])).toBe(2);

    // a closed order cannot be received again: the desk falls back to a plain one
    await open(page, `/purchase/receipts/new?po=${poId}`);
    await expect(page).toHaveURL(/\/purchase\/receipts\/new$/);
  });

  test("receives directly, with a missing batch number refused on the screen first", async ({ page }) => {
    await open(page, "/purchase/receipts/new");
    await expect(page.getByRole("heading", { name: "Receive goods" })).toBeVisible();
    await page.getByLabel("Supplier", { exact: true }).click();
    await page.getByRole("button", { name: new RegExp(supplier) }).first().click();
    await page.getByLabel("Item", { exact: true }).click();
    await page.getByRole("button", { name: new RegExp(item) }).first().click();
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByLabel("Supplier invoice no.").fill(`E2E-${stamp()}-D`);
    await page.getByLabel("Quantity, line 1").fill("5");
    await page.getByLabel("Rate, line 1").fill("10");
    await page.getByLabel("Expiry date, line 1").fill("2035-12-31");
    await page.getByLabel("MRP, line 1").fill("15");

    await page.getByRole("button", { name: "Receive stock" }).click();
    await expect(page.getByText("Line 1: Enter the batch number.")).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);

    await page.getByLabel("Batch number, line 1").fill(`E2ED${stamp()}`);
    await receive(page);
    await expect(page).toHaveURL(/\/purchase\/receipts\/\d+$/);
    const receiptNo = await scalar("SELECT receipt_no FROM purchase_receipts ORDER BY id DESC LIMIT 1");
    await expect(page.getByRole("heading", { name: new RegExp(receiptNo) })).toBeVisible();
    expect(await scalar("SELECT receipt_type FROM purchase_receipts WHERE receipt_no = ?", [receiptNo])).toBe("DIRECT");

    await open(page, "/purchase/receipts");
    await expect(page.getByRole("row").filter({ has: page.getByText(receiptNo, { exact: true }) })).toBeVisible();
  });
});

test.describe("goods receipts (read-only user)", () => {
  test("a direct URL to the receipt desk is refused by the server", async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/purchase/receipts/new");
    await expect(page.getByRole("heading", { name: "Receive goods" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Receive stock" })).toHaveCount(0);
  });
});
