import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// Pharmacy sale returns (Pharmacy -> Sale returns), the return desk built like the procedure billing desk.
// Fixture: a standing sale of the test database whose first line still has at least 2 units that can come back (the first test returns 1 and the
// second needs one more) and whose lines add up to its total (a pre-GST sale with a whole-sale discount is refused by the service). When there is none the desk tests are
// skipped, never faked (the pharmacy sale spec makes sales; this spec does not).
const SALE = `SELECT s.id FROM pharmacy_sales s
                JOIN pharmacy_sale_lines l ON l.sale_id = s.id
               WHERE s.status = 'ACTIVE' AND l.line_no = 1
                 AND l.quantity - COALESCE((SELECT SUM(rl.quantity) FROM pharmacy_sale_return_lines rl WHERE rl.sale_line_id = l.id), 0) >= 2
                 AND s.total_amount = (SELECT SUM(COALESCE(x.taxable_amount, x.net_amount) + x.cgst_amount + x.sgst_amount) FROM pharmacy_sale_lines x WHERE x.sale_id = s.id)
               ORDER BY s.id DESC LIMIT 1`;

test.describe.serial("pharmacy sale returns (Super Administrator)", () => {
  let saleId;

  test.beforeAll(async () => {
    saleId = await scalar(SALE);
  });

  test.beforeEach(async ({ page }) => {
    test.skip(!saleId, "no standing sale with returnable medicine in the test database");
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("returns part of a sale: needs a reason and a quantity, then a credit note is made", async ({ page }) => {
    const saleNo = await scalar("SELECT sale_no FROM pharmacy_sales WHERE id = ?", [saleId]);
    await open(page, `/pharmacy/returns/new?sale=${saleId}`);
    await expect(page.getByRole("heading", { name: `Return medicine against ${saleNo}` })).toBeVisible();
    const save = page.getByRole("button", { name: "Save return" });
    await expect(save).toBeDisabled();

    await page.getByLabel("Return quantity, line 1").fill("1");
    await expect(save).toBeDisabled(); // no reason yet
    await page.getByLabel("Reason", { exact: true }).fill("E2E return");
    await expect(save).toBeEnabled();

    await save.click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Save return" }).click();
    await expect(page).toHaveURL(/\/pharmacy\/returns\/\d+$/);
    const returnNo = await scalar("SELECT return_no FROM pharmacy_sale_returns ORDER BY id DESC LIMIT 1");
    await expect(page.getByRole("heading", { name: new RegExp(returnNo) })).toBeVisible();

    await open(page, "/pharmacy/returns");
    await expect(page.getByRole("row").filter({ has: page.getByText(returnNo, { exact: true }) })).toBeVisible();
  });

  test("a quantity above what is returnable is cut back", async ({ page }) => {
    await open(page, `/pharmacy/returns/new?sale=${saleId}`);
    test.skip(await page.getByLabel("Return quantity, line 1").isDisabled(), "nothing left to return on the first line");
    const returnable = await page.getByLabel("Return quantity, line 1").evaluate((input) => input.closest("tr").querySelectorAll("td")[5].textContent);
    await page.getByLabel("Return quantity, line 1").fill("999999");
    await expect(page.getByLabel("Return quantity, line 1")).toHaveValue(returnable.trim());
  });

  test("the list shows the dates it covers", async ({ page }) => {
    await open(page, "/pharmacy/returns");
    await expect(page.getByLabel("From")).not.toHaveValue("");
    await expect(page.getByLabel("To")).not.toHaveValue("");
  });

  test("a missing sale is a not found page", async ({ page }) => {
    await open(page, "/pharmacy/returns/new?sale=999999999");
    await expect(page.getByRole("button", { name: "Save return" })).toHaveCount(0);
  });
});

test.describe("pharmacy sale returns (read-only user)", () => {
  test("a direct URL to the return desk is refused by the server", async ({ page }) => {
    await signIn(page, VIEWER);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/pharmacy/returns/new");
    await expect(page.getByRole("button", { name: "Save return" })).toHaveCount(0);
  });
});
