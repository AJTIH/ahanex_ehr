import { ADMIN, NOMENU, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

const LIST = "/settings/hrm/holidays";
const STAMP = Date.now().toString(36).toUpperCase();
const NAME = `E2E Holiday ${STAMP}`;
const RENAMED = `E2E Holiday renamed ${STAMP}`;
// Next year: always inside the year selector (campus year - 3 .. + 2) and never the year the list opens on.
const YEAR = new Date().getFullYear() + 1;
const rowOf = (page, name) => page.getByRole("row").filter({ has: page.getByText(name, { exact: true }) });
const find = async (page, name) => {
  await page.getByPlaceholder("Search holidays...").fill(name);
  return rowOf(page, name);
};
const chooseYear = async (page, year) => {
  await page.getByRole("combobox", { name: "Year" }).click();
  // A long list is the repo's type-to-filter select: its choices are buttons in a popover, not role=option.
  await page.getByRole("button", { name: String(year), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`year=${year}$`));
  await page.waitForLoadState("networkidle");
};

test.describe.serial("Holidays (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the menu entry opens the list and the year selector changes the year", async ({ page }) => {
    await open(page, "/settings/hrm");
    await page.getByRole("link", { name: /^Holidays/ }).first().click();
    await expect(page).toHaveURL(/\/settings\/hrm\/holidays/);
    await expect(page.getByRole("heading", { name: "Holidays" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await chooseYear(page, YEAR);
    await expect(page.getByText(new RegExp(`holidays? in ${YEAR}`)).first()).toBeVisible();
  });

  test("a date outside 2000-2100 and an empty date are refused", async ({ page }) => {
    await open(page, `${LIST}/new?year=${YEAR}`);
    await page.getByLabel("Name", { exact: true }).fill(`${NAME} bad date`);
    await page.getByLabel("Date", { exact: true }).fill("1999-12-31");
    await page.getByRole("button", { name: "Create holiday" }).click();
    await expect(page.getByText("The date must be between 2000 and 2100.")).toBeVisible();
    await page.getByLabel("Date", { exact: true }).fill("");
    await page.getByRole("button", { name: "Create holiday" }).click();
    await expect(page.getByText("Enter the date.")).toBeVisible();
    await expect(page).toHaveURL(/\/settings\/hrm\/holidays\/new/);
    expect(await scalar("SELECT COUNT(*) FROM holidays WHERE name = ?", [`${NAME} bad date`])).toBe(0);
  });

  test("adds a holiday in the chosen year; it shows for that year only", async ({ page }) => {
    await open(page, LIST);
    await chooseYear(page, YEAR);
    await page.getByRole("link", { name: "Add holiday" }).click();
    await expect(page).toHaveURL(/\/settings\/hrm\/holidays\/new/);
    await page.waitForLoadState("networkidle");
    await expect(page.getByLabel("Date", { exact: true })).toHaveValue(`${YEAR}-01-01`);
    await page.getByLabel("Date", { exact: true }).fill(`${YEAR}-03-15`);
    await page.getByLabel("Name", { exact: true }).fill(NAME);
    await page.getByRole("button", { name: "Create holiday" }).click();
    await expect(page).toHaveURL(new RegExp(`/settings/hrm/holidays\\?year=${YEAR}$`));
    await page.waitForLoadState("networkidle");
    await expect(await find(page, NAME)).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM holidays WHERE name = ?", [NAME])).toBe(1);

    await chooseYear(page, YEAR - 1);
    await expect(await find(page, NAME)).toHaveCount(0);
  });

  test("renames and deactivates it, then reactivates it", async ({ page }) => {
    await open(page, `${LIST}?year=${YEAR}`);
    await (await find(page, NAME)).getByRole("link", { name: `Edit ${NAME}` }).click();
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Name", { exact: true }).fill(RENAMED);
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(new RegExp(`/settings/hrm/holidays\\?year=${YEAR}$`));
    await page.waitForLoadState("networkidle");
    await expect((await find(page, RENAMED)).getByText("Inactive", { exact: true })).toBeVisible();
    expect(await scalar("SELECT is_active FROM holidays WHERE name = ?", [RENAMED])).toBe(0);

    await (await find(page, RENAMED)).getByRole("link", { name: `Edit ${RENAMED}` }).click();
    await page.waitForLoadState("networkidle");
    await page.getByRole("checkbox", { name: "Active", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(new RegExp(`/settings/hrm/holidays\\?year=${YEAR}$`));
    await page.waitForLoadState("networkidle");
    await expect((await find(page, RENAMED)).getByText("Active", { exact: true })).toBeVisible();
    expect(await scalar("SELECT is_active FROM holidays WHERE name = ?", [RENAMED])).toBe(1);
  });

  test("the Institutions dialog limits a holiday to one institution and it is still ticked after a reload", async ({ page }) => {
    await open(page, `${LIST}?year=${YEAR}`);
    // No institution rows yet: the holiday applies to every institution.
    await expect((await find(page, RENAMED)).getByText("All institutions", { exact: true })).toBeVisible();
    await (await find(page, RENAMED)).getByRole("button", { name: `Institutions of ${RENAMED}` }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Leave all unticked = every institution.")).toBeVisible();
    const first = dialog.getByRole("group", { name: "Institutions" }).getByRole("checkbox").first();
    await expect(first).toBeVisible();
    await first.click();
    await expect(first).toBeChecked();
    await dialog.getByRole("button", { name: "Save institutions" }).click();
    await expect(dialog).toBeHidden();
    expect(await scalar("SELECT COUNT(*) FROM holiday_organizations ho JOIN holidays h ON h.id = ho.holiday_id WHERE h.name = ?", [RENAMED])).toBe(1);

    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect((await find(page, RENAMED)).getByText("All institutions", { exact: true })).toHaveCount(0);
    await (await find(page, RENAMED)).getByRole("button", { name: `Institutions of ${RENAMED}` }).click();
    await expect(page.getByRole("dialog").getByRole("group", { name: "Institutions" }).getByRole("checkbox").first()).toBeChecked();
  });

  test("the institution filter hides a holiday limited to another institution", async ({ page }) => {
    const limitedTo = await scalar("SELECT ho.organization_id FROM holiday_organizations ho JOIN holidays h ON h.id = ho.holiday_id WHERE h.name = ?", [RENAMED]);
    const otherId = await scalar("SELECT id FROM organizations WHERE campus_id = (SELECT campus_id FROM holidays WHERE name = ?) AND id <> ? ORDER BY id LIMIT 1", [RENAMED, limitedTo]);
    const limitedName = await scalar("SELECT name FROM organizations WHERE id = ?", [limitedTo]);
    const otherName = await scalar("SELECT name FROM organizations WHERE id = ?", [otherId]);

    await open(page, `${LIST}?year=${YEAR}`);
    await expect(await find(page, RENAMED)).toBeVisible();
    // About eight institutions: the repo's type-to-filter select, whose choices are buttons in a popover (not role=option).
    const choose = async (name) => {
      await page.getByRole("combobox", { name: "Institution", exact: true }).click();
      await page.getByRole("button", { name, exact: true }).click();
      await page.waitForLoadState("networkidle");
    };
    await choose(otherName);
    await expect(page).toHaveURL(new RegExp(`organizationId=${otherId}`));
    await expect(page).toHaveURL(new RegExp(`year=${YEAR}`));
    await expect(await find(page, RENAMED)).toHaveCount(0);

    await choose(limitedName);
    await expect(page).toHaveURL(new RegExp(`organizationId=${limitedTo}`));
    await expect(await find(page, RENAMED)).toBeVisible();

    await choose("All institutions");
    await expect(page).not.toHaveURL(/organizationId=/);
    await expect(await find(page, RENAMED)).toBeVisible();
  });

  test("clearing every tick makes the holiday apply to every institution again", async ({ page }) => {
    await open(page, `${LIST}?year=${YEAR}`);
    await (await find(page, RENAMED)).getByRole("button", { name: `Institutions of ${RENAMED}` }).click();
    const dialog = page.getByRole("dialog");
    const first = dialog.getByRole("group", { name: "Institutions" }).getByRole("checkbox").first();
    await expect(first).toBeChecked();
    await first.click();
    await dialog.getByRole("button", { name: "Save institutions" }).click();
    await expect(dialog).toBeHidden();
    expect(await scalar("SELECT COUNT(*) FROM holiday_organizations ho JOIN holidays h ON h.id = ho.holiday_id WHERE h.name = ?", [RENAMED])).toBe(0);
    await page.waitForLoadState("networkidle");
    await expect((await find(page, RENAMED)).getByText("All institutions", { exact: true })).toBeVisible();
  });
});

test.describe("Holidays — closed to people without the rights", () => {
  for (const [label, account] of [["a viewer", VIEWER], ["a user with no menu rights", NOMENU]]) {
    test(`${label} is refused`, async ({ page }) => {
      await signIn(page, account);
      await expect(page).toHaveURL(/\/modules$/);
      await open(page, LIST);
      await expect(page.getByRole("heading", { name: /have access/ })).toBeVisible();
    });
  }
});
