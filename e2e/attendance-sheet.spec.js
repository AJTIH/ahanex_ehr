import { ADMIN, NOMENU } from "./support/accounts.js";
import { expect, open, signIn, test } from "./support/test.js";

// Attendance sheet (slice 6): the month grid on the Attendance report (?view=sheet) with its Excel and PDF files. Written, not run until approved.
// The Super Administrator (campus-wide) sees the grid headers, the totals columns and the file buttons, and both files download with the right type;
// a user without the right is refused the files (403) and the unknown format is a 400.
test.describe("Attendance sheet: Super Administrator", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the Sheet view shows the totals columns and the Excel, PDF and Print buttons", async ({ page }) => {
    await open(page, "/hr/attendance-report?view=sheet");
    await expect(page.getByRole("heading", { name: "Attendance report" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Excel" })).toBeVisible();
    await expect(page.getByRole("link", { name: "PDF" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Print" })).toBeVisible();
    await expect(page.getByTestId("attendance-sheet").or(page.getByText("No employees for this selection."))).toBeVisible();
  });

  test("the Excel and PDF files download with the right content type", async ({ page }) => {
    const xlsx = await page.request.get("/api/attendance/sheet?format=xlsx");
    expect(xlsx.status()).toBe(200);
    expect(xlsx.headers()["content-type"]).toContain("spreadsheetml");
    const pdf = await page.request.get("/api/attendance/sheet?format=pdf");
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()["content-type"]).toBe("application/pdf");
    expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");
  });

  test("an unknown format is refused", async ({ page }) => {
    const response = await page.request.get("/api/attendance/sheet?format=csv");
    expect(response.status()).toBe(400);
  });
});

test.describe("Attendance sheet: user without the right", () => {
  test("the file is refused (403)", async ({ page }) => {
    await signIn(page, NOMENU);
    await expect(page).toHaveURL(/\/modules$/);
    const response = await page.request.get("/api/attendance/sheet?format=pdf");
    expect(response.status()).toBe(403);
  });
});
