import fs from "node:fs/promises";
import path from "node:path";
import { makePdf } from "../test-support/pdf.js";
import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

const PDF = makePdf("settings check", 2);
const NAME = `e2e-settings-${Date.now().toString(36)}.pdf`;
const MOVED = "storage-e2e-moved";
const ORIGINAL = "storage-e2e";

const rowOf = (page, name) => page.getByRole("row").filter({ has: page.getByRole("cell", { name, exact: true }) });
const sw = (page, name) => page.getByRole("switch", { name });

async function upload(page, name, buffer = PDF) {
  await page.getByLabel("Test file").setInputFiles({ name, mimeType: "application/pdf", buffer });
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(rowOf(page, name)).toBeVisible();
}

async function deleteRow(page, name) {
  await rowOf(page, name).getByRole("button", { name: `Delete ${name}` }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(rowOf(page, name)).toHaveCount(0);
}

async function saveOptions(page, changes) {
  for (const [label, on] of Object.entries(changes)) {
    const target = sw(page, label);
    if ((await target.getAttribute("aria-checked")) !== String(on)) await target.click();
  }
  const save = page.getByRole("button", { name: "Save options" });
  await save.click();
  await expect(save).toBeDisabled(); // saved and refreshed: nothing left to save
}

async function filesIn(folder) {
  const out = [];
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else out.push(full);
    }
  };
  await walk(path.resolve(folder, "files"));
  return out;
}

test.describe.serial("File storage settings (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/settings/file-storage");
  });

  test.afterAll(async () => {
    await fs.rm(path.resolve(MOVED), { recursive: true, force: true });
  });

  test("shows where files are stored and which secrets are set, never a secret value", async ({ page }) => {
    const card = page.locator("form").filter({ has: page.getByLabel("Stored on") });
    await expect(card.getByLabel("Folder on this server")).toHaveValue(ORIGINAL);
    await expect(card.getByText("Encryption key: set")).toBeVisible();
    const text = await page.locator("body").innerText();
    expect(text).not.toMatch(/e2e-only-file-token-secret/);
  });

  test("Test connection does a real write / read / delete and saves nothing", async ({ page }) => {
    await page.getByLabel("Folder on this server").fill(MOVED);
    await page.getByRole("button", { name: "Test connection" }).click();
    await expect(page.getByText(/Connection works/)).toBeVisible();
    expect(await filesIn(MOVED)).toEqual([]); // the probe was removed again
    expect(await scalar("SELECT COUNT(*) FROM file_settings WHERE setting_key = 'storage.local_dir'")).toBe(0); // not saved
  });

  test("a bad storage server gives a safe message: no host, user or password", async ({ page }) => {
    await page.getByRole("combobox", { name: "Stored on" }).click();
    await page.getByRole("option", { name: /Storage server/ }).click();
    await page.getByLabel("Host or IP address").fill("127.0.0.1");
    await page.getByLabel("Folder on the storage server").fill("/data/x");
    await page.getByRole("button", { name: "Test connection" }).click();
    const message = page.getByRole("status").filter({ hasText: /\.env/ });
    await expect(message).toBeVisible();
    expect(await message.innerText()).not.toMatch(/127\.0\.0\.1|password:|ECONN/i);
  });

  test("validation: a folder inside the application is refused", async ({ page }) => {
    await page.getByLabel("Folder on this server").fill("public/uploads");
    await page.getByRole("button", { name: "Save location" }).click();
    await expect(page.getByText(/inside the application/).first()).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM file_settings WHERE setting_key = 'storage.local_dir'")).toBe(0);
  });

  test("saves a new location, audits it, and new files land there", async ({ page }) => {
    await page.getByLabel("Folder on this server").fill(MOVED);
    await page.getByRole("button", { name: "Save location" }).click();
    await expect(page.getByLabel("Folder on this server")).toHaveValue(MOVED);
    await expect.poll(() => scalar("SELECT setting_value FROM file_settings WHERE setting_key = 'storage.local_dir' AND purpose = '*'")).toBe(MOVED);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'FILE_SETTINGS_CHANGED' AND summary LIKE 'File storage location changed%'")).toBe(1);

    await upload(page, NAME);
    expect((await filesIn(MOVED)).length).toBe(1); // written to the NEW folder
    expect((await filesIn(ORIGINAL)).length).toBe(0);
  });

  test("the location is LOCKED while files exist", async ({ page }) => {
    await expect(page.getByText(/1 stored file is at the current location, so it is locked/)).toBeVisible();
    await expect(page.getByLabel("Folder on this server")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Save location" })).toBeDisabled();
  });

  test("Download off: the button disappears, the server refuses, and a link issued earlier stops working", async ({ page }) => {
    const id = await scalar("SELECT id FROM stored_files WHERE original_name = ? AND status = 'ACTIVE'", [NAME]);
    await expect(rowOf(page, NAME).getByRole("button", { name: `Download ${NAME}` })).toBeVisible();
    const earlier = await (await page.request.post(`/api/files/${id}/access?mode=download`)).json();

    await saveOptions(page, { "Allow downloading": false });
    await expect(rowOf(page, NAME).getByRole("button", { name: `Download ${NAME}` })).toHaveCount(0);
    await expect(rowOf(page, NAME).getByRole("button", { name: `View ${NAME}` })).toBeVisible(); // only download is off

    const refused = await page.request.post(`/api/files/${id}/access?mode=download`);
    expect(refused.status()).toBe(403);
    expect((await refused.json()).message).toBe("Downloading files is switched off in File storage settings.");
    expect((await page.request.get(earlier.data.url)).status()).toBe(403); // minted before the switch was turned off
    expect((await page.request.post(`/api/files/${id}/access?mode=view`)).status()).toBe(200);

    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'FILE_SETTINGS_CHANGED' AND summary LIKE '%download off%'")).toBe(1);
    await saveOptions(page, { "Allow downloading": true });
    expect((await page.request.post(`/api/files/${id}/access?mode=download`)).status()).toBe(200);
  });

  test("View off: the button disappears and the server refuses viewing", async ({ page }) => {
    const id = await scalar("SELECT id FROM stored_files WHERE original_name = ? AND status = 'ACTIVE'", [NAME]);
    await saveOptions(page, { "Allow viewing": false });
    await expect(rowOf(page, NAME).getByRole("button", { name: `View ${NAME}` })).toHaveCount(0);
    const refused = await page.request.post(`/api/files/${id}/access?mode=view`);
    expect(refused.status()).toBe(403);
    expect((await refused.json()).message).toBe("Viewing files is switched off in File storage settings.");
    await saveOptions(page, { "Allow viewing": true });
    await expect(rowOf(page, NAME).getByRole("button", { name: `View ${NAME}` })).toBeVisible();
  });

  test("Delete off: the button disappears; switched back on, the file can be deleted", async ({ page }) => {
    await saveOptions(page, { "Allow deleting": false });
    await expect(rowOf(page, NAME).getByRole("button", { name: `Delete ${NAME}` })).toHaveCount(0);
    expect(await scalar("SELECT status FROM stored_files WHERE original_name = ?", [NAME])).toBe("ACTIVE");
    await saveOptions(page, { "Allow deleting": true });
    await deleteRow(page, NAME);
    expect((await filesIn(MOVED)).length).toBe(0);
  });

  test("with no files left, the location can be moved back (and the original folder is used again)", async ({ page }) => {
    await page.getByLabel("Folder on this server").fill(ORIGINAL);
    await page.getByRole("button", { name: "Save location" }).click();
    await expect.poll(() => scalar("SELECT setting_value FROM file_settings WHERE setting_key = 'storage.local_dir' AND purpose = '*'")).toBe(ORIGINAL);
  });

  test("a viewer cannot read or change the settings", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL });
    const viewer = await context.newPage();
    await signIn(viewer, VIEWER);
    await expect(viewer).toHaveURL(/\/modules$/);
    await open(viewer, "/settings/file-storage");
    await expect(viewer.getByRole("heading", { name: /have access/ })).toBeVisible();
    await context.close();
  });
});
