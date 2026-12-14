import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// Stock transfers (Purchase -> Transfers), the transfer desk built like the procedure billing desk.
// Fixture: a store holding an unexpired batch with positive stock, and a second active store to send to. When there is none the desk tests
// are skipped, never faked (stock comes in through the receipt and opening-stock specs; this spec does not make it).
const SOURCE = `SELECT ds.department_id FROM department_stock ds
                  JOIN stock_batches b ON b.id = ds.batch_id
                  JOIN departments d ON d.id = ds.department_id AND d.is_store = 1 AND d.is_active = 1
                 WHERE ds.qty_on_hand > 0 AND b.expiry_date > CURDATE()
                   AND (SELECT COUNT(*) FROM departments o WHERE o.is_store = 1 AND o.is_active = 1 AND o.id <> ds.department_id) > 0
                 ORDER BY ds.qty_on_hand DESC, ds.department_id LIMIT 1`;

test.describe.serial("stock transfers (Super Administrator)", () => {
  let fromId;

  test.beforeAll(async () => {
    fromId = await scalar(SOURCE);
  });

  test.beforeEach(async ({ page }) => {
    test.skip(!fromId, "no store with unexpired stock and a second store in the test database");
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("moves a batch to another store: needs a destination, a quantity and a reason", async ({ page }) => {
    await open(page, `/purchase/transfers/new?from=${fromId}`);
    await expect(page.getByRole("heading", { name: "Transfer stock between stores" })).toBeVisible();
    const save = page.getByRole("button", { name: "Save transfer" });
    await expect(save).toBeDisabled();

    await page.getByLabel("To store").click();
    await page.getByRole("button").filter({ hasText: /\(.+\)$/ }).first().click();
    await page.getByLabel("Reason (optional)").fill("E2E transfer");
    await expect(save).toBeDisabled(); // no batch yet

    await addFirstBatch(page);
    await expect(page.getByLabel("Quantity, line 1")).toHaveValue("1");
    await expect(save).toBeEnabled();

    await save.click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Save transfer" }).click();
    await expect(page).toHaveURL(/\/purchase\/transfers\/\d+$/);
    const transferNo = await scalar("SELECT transfer_no FROM stock_transfers ORDER BY id DESC LIMIT 1");
    await expect(page.getByRole("heading", { name: new RegExp(transferNo) })).toBeVisible();

    await open(page, "/purchase/transfers");
    await expect(page.getByRole("row").filter({ has: page.getByText(transferNo, { exact: true }) })).toBeVisible();
  });

  test("a quantity above what the store holds is cut back", async ({ page }) => {
    await open(page, `/purchase/transfers/new?from=${fromId}`);
    await addFirstBatch(page);
    const onHand = await page.getByLabel("Quantity, line 1").evaluate((input) => input.closest("tr").querySelectorAll("td")[4].textContent);
    await page.getByLabel("Quantity, line 1").fill("9999999");
    await expect(page.getByLabel("Quantity, line 1")).toHaveValue(String(parseInt(onHand, 10)));
  });

  test("a store that is not an active store is a not found page", async ({ page }) => {
    await open(page, "/purchase/transfers/new?from=999999999");
    await expect(page.getByRole("button", { name: "Save transfer" })).toHaveCount(0);
  });
});

// Adds the first item and its first batch through the inline "Add stock" card (quantity 1).
async function addFirstBatch(page) {
  await page.getByLabel("Item", { exact: true }).click();
  await page.getByRole("button").filter({ hasText: /\(.+\)$/ }).first().click();
  if (await page.getByLabel("Quantity", { exact: true }).isDisabled()) {
    await page.getByLabel("Batch", { exact: true }).click();
    await page.getByRole("button").filter({ hasText: /· exp / }).first().click();
  }
  await page.getByLabel("Quantity", { exact: true }).fill("1");
  await page.getByRole("button", { name: /Add to transfer/ }).click();
}

test.describe("stock transfers (read-only user)", () => {
  test("a direct URL to the transfer desk is refused by the server", async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/purchase/transfers/new");
    await expect(page.getByRole("button", { name: "Save transfer" })).toHaveCount(0);
  });
});
