import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// Purchase returns (Purchase -> Returns), the return desk built like the procedure billing desk.
// Fixture: a goods receipt of the test database whose first line still has stock in the receipt's store. When there is none the desk
// tests are skipped, never faked (the receipt desk spec makes receipts; this spec does not).
const RECEIPT = `SELECT r.id FROM purchase_receipts r
                   JOIN purchase_receipt_lines l ON l.receipt_id = r.id
                   JOIN department_stock ds ON ds.batch_id = l.batch_id AND ds.department_id = r.department_id
                  WHERE l.line_no = 1 AND ds.qty_on_hand > 0 ORDER BY r.id DESC LIMIT 1`;

test.describe.serial("purchase returns (Super Administrator)", () => {
  let receiptId;

  test.beforeAll(async () => {
    receiptId = await scalar(RECEIPT);
  });

  test.beforeEach(async ({ page }) => {
    test.skip(!receiptId, "no goods receipt with stock in the test database");
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("returns part of a receipt: needs a reason and a quantity, then a debit note is made", async ({ page }) => {
    const receiptNo = await scalar("SELECT receipt_no FROM purchase_receipts WHERE id = ?", [receiptId]);
    await open(page, `/purchase/returns/new?receipt=${receiptId}`);
    await expect(page.getByRole("heading", { name: `Return goods against ${receiptNo}` })).toBeVisible();
    const save = page.getByRole("button", { name: "Save return" });
    await expect(save).toBeDisabled();

    await page.getByLabel("Return quantity, line 1").fill("1");
    await expect(save).toBeDisabled(); // no reason yet
    await page.getByLabel("Reason", { exact: true }).fill("E2E return");
    await expect(save).toBeEnabled();

    await save.click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Save return" }).click();
    await expect(page).toHaveURL(/\/purchase\/returns\/\d+$/);
    const returnNo = await scalar("SELECT return_no FROM purchase_returns ORDER BY id DESC LIMIT 1");
    await expect(page.getByRole("heading", { name: new RegExp(returnNo) })).toBeVisible();

    await open(page, "/purchase/returns");
    await expect(page.getByRole("row").filter({ has: page.getByText(returnNo, { exact: true }) })).toBeVisible();
  });

  test("a quantity above what is returnable is cut back", async ({ page }) => {
    await open(page, `/purchase/returns/new?receipt=${receiptId}`);
    const returnable = await page.getByLabel("Return quantity, line 1").evaluate((input) => input.closest("tr").querySelectorAll("td")[6].textContent);
    await page.getByLabel("Return quantity, line 1").fill("999999");
    await expect(page.getByLabel("Return quantity, line 1")).toHaveValue(returnable.trim());
  });

  test("a missing receipt is a not found page", async ({ page }) => {
    await open(page, "/purchase/returns/new?receipt=999999999");
    await expect(page.getByRole("button", { name: "Save return" })).toHaveCount(0);
  });
});

test.describe("purchase returns (read-only user)", () => {
  test("a direct URL to the return desk is refused by the server", async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/purchase/returns/new");
    await expect(page.getByRole("button", { name: "Save return" })).toHaveCount(0);
  });
});
