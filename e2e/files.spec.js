import fs from "node:fs/promises";
import path from "node:path";
import { EICAR } from "../test-support/eicar.js";
import { PNG_1X1, makePdf } from "../test-support/pdf.js";
import { ADMIN, VIEWER } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

const SECRET_MARKER = "PATIENT-SALARY-CONFIDENTIAL-7f3a";
// A real, drawable 3-page PDF whose text carries a marker, so the tests can prove the storage holds no readable content.
const PDF = makePdf(SECRET_MARKER, 3);
const EXE = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(60), Buffer.from("This program cannot be run in DOS mode.")]);
const NAME = `e2e-policy-${Date.now().toString(36)}.pdf`;
const STORE = path.resolve("storage-e2e", "files");

const rowOf = (page, name) => page.getByRole("row").filter({ has: page.getByRole("cell", { name, exact: true }) });
const fileInput = (page) => page.getByLabel("Test file");

async function upload(page, name, buffer, mimeType = "application/pdf") {
  await fileInput(page).setInputFiles({ name, mimeType, buffer });
  await page.getByRole("button", { name: "Upload", exact: true }).click();
}

async function storedFiles() {
  const out = [];
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else out.push(full);
    }
  };
  await walk(STORE);
  return out;
}

test.describe.serial("secure file upload (Super Administrator)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/settings/file-storage");
  });

  test("the page shows that storage, scanner and encryption are ready", async ({ page }) => {
    const checks = page.getByRole("list", { name: "Storage checks" });
    await expect(checks.getByText(/Storage server/)).toBeVisible();
    await expect(checks.getByText(/connected \(local\)/)).toBeVisible();
    await expect(checks.getByText(/active \(mock\)/)).toBeVisible();
    await expect(checks.getByText(/Encryption key — loaded/)).toBeVisible();
    await expect(page.getByText(/not a real antivirus/)).toBeVisible();
  });

  test("uploads a PDF: it is listed as clean, and the storage holds only ciphertext", async ({ page }) => {
    await upload(page, NAME, PDF);
    const row = rowOf(page, NAME);
    await expect(row).toBeVisible();
    await expect(row.getByText("Clean")).toBeVisible();

    const files = await storedFiles();
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const bytes = await fs.readFile(file);
      expect(bytes.includes(SECRET_MARKER), `${file} must not contain readable content`).toBe(false);
      expect(bytes.includes("%PDF")).toBe(false);
    }
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'FILE_UPLOADED' AND summary LIKE ?", [`%${NAME}%`])).toBe(1);
    expect(await scalar("SELECT scan_status FROM stored_files WHERE original_name = ?", [NAME])).toBe("CLEAN");
    expect(await scalar("SELECT COUNT(*) FROM stored_files WHERE original_name = ? AND enc_key_wrapped LIKE 'k1:%'", [NAME])).toBe(1);
  });

  test("a file with a virus is blocked and nothing is stored", async ({ page }) => {
    const before = (await storedFiles()).length;
    await upload(page, "invoice.txt", Buffer.from(`hello ${EICAR}`), "text/plain");
    await expect(page.getByText("The file was blocked because the virus scan found a threat.").first()).toBeVisible();
    await expect(rowOf(page, "invoice.txt")).toHaveCount(0);
    expect((await storedFiles()).length).toBe(before);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'FILE_REJECTED' AND summary LIKE 'Upload blocked: virus%'")).toBeGreaterThanOrEqual(1);
  });

  test("an .exe renamed to .pdf is rejected because its bytes are not a PDF", async ({ page }) => {
    await upload(page, "report.pdf", EXE);
    await expect(page.getByText(/contents do not match a \.pdf/).first()).toBeVisible();
    await expect(rowOf(page, "report.pdf")).toHaveCount(0);
  });

  test("a file type the purpose does not allow is rejected by the server", async ({ page }) => {
    await upload(page, "setup.exe", EXE, "application/octet-stream");
    await expect(page.getByText(/not allowed here/).first()).toBeVisible();
  });

  test("an oversize file is stopped in the browser, and by the server if the browser is bypassed", async ({ page }) => {
    await fileInput(page).setInputFiles({ name: "huge.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(11 * 1024 * 1024) });
    await expect(page.getByText("The file is too large. The limit is 10 MB.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Upload", exact: true })).toBeDisabled();

    const response = await page.request.post("/api/files/upload?purpose=STORAGE_CHECK", {
      multipart: { file: { name: "huge.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(11 * 1024 * 1024) } },
    });
    expect(response.status()).toBe(400);
    expect((await response.json()).message).toMatch(/too large/);
  });

  test("download needs a fresh one-time link: the page never holds a URL to the file", async ({ page }) => {
    await page.waitForLoadState("networkidle");
    // No link anywhere on the page points at a file.
    const hrefs = await page.locator("a[href]").evaluateAll((links) => links.map((a) => a.getAttribute("href")));
    expect(hrefs.filter((href) => href.includes("/api/files/"))).toEqual([]);

    const accessResponse = page.waitForResponse((r) => /\/api\/files\/\d+\/access/.test(r.url()));
    const downloadEvent = page.waitForEvent("download");
    await rowOf(page, NAME).getByRole("button", { name: `Download ${NAME}` }).click();
    const granted = await (await accessResponse).json();
    const download = await downloadEvent;

    // The file arrives intact (decrypted by the server).
    expect(download.suggestedFilename()).toBe(NAME);
    expect((await fs.readFile(await download.path())).equals(PDF)).toBe(true);

    // The link was one-time: replaying it, even in the same session, is refused.
    expect(granted.data.expiresInSeconds).toBe(60);
    expect(granted.data.url).not.toContain("storage");
    const replay = await page.request.get(granted.data.url);
    expect(replay.status()).toBe(403);
  });

  // Counts dark pixels on a canvas: a drawn page of black text on white has many; a blank one has none.
  const darkPixels = (canvas) =>
    canvas.evaluate((c) => {
      const data = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let dark = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] < 128 && data[i + 3] > 0) dark += 1;
      return dark;
    });

  test("a PDF opens in a LARGE viewer, drawn page by page on canvases (not the browser's PDF viewer)", async ({ page }) => {
    await rowOf(page, NAME).getByRole("button", { name: `View ${NAME}` }).click();
    const viewer = page.getByTestId("file-viewer");
    await expect(viewer).toBeVisible();

    // Large: at least 90% of the window wide and 85% tall.
    const box = await viewer.boundingBox();
    const window_ = page.viewportSize();
    expect(box.width).toBeGreaterThanOrEqual(window_.width * 0.9);
    expect(box.height).toBeGreaterThanOrEqual(window_.height * 0.85);

    // No browser PDF frame at all; real canvases with real drawn text.
    await expect(page.locator("iframe, embed, object")).toHaveCount(0);
    await expect(viewer.getByText("Page 1 of 3")).toBeVisible();
    const first = viewer.locator("canvas").first();
    await expect.poll(() => darkPixels(first), { timeout: 15000 }).toBeGreaterThan(50);

    // Pages can be turned and zoomed with the viewer's own controls.
    await viewer.getByRole("button", { name: "Next page" }).click();
    await expect(viewer.getByText("Page 2 of 3")).toBeVisible();
    await viewer.getByRole("button", { name: "Zoom in" }).click();
    await expect(viewer.getByRole("button", { name: "Fit to width" })).toHaveText("125%");

    // Watermark over the document; no Print / Save / Open controls anywhere in the viewer.
    await expect(viewer.getByText(/System Administrator ·/).first()).toBeAttached();
    const labels = await viewer.getByRole("button").evaluateAll((buttons) => buttons.map((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim()));
    expect(labels.join("|")).not.toMatch(/print|save|open in/i);

    await viewer.getByRole("button", { name: "Close" }).click();
    await expect(viewer).toHaveCount(0);
  });

  test("right-click, copy, drag, Save and Print are blocked in the viewer, and printing gives a blank page", async ({ page }) => {
    await rowOf(page, NAME).getByRole("button", { name: `View ${NAME}` }).click();
    const viewer = page.getByTestId("file-viewer");
    await expect(viewer.locator("canvas").first()).toBeVisible();

    const prevented = await page.evaluate(() => {
      const canvas = document.querySelector('[data-testid="file-viewer"] canvas');
      const fire = (target, event) => {
        target.dispatchEvent(event);
        return event.defaultPrevented;
      };
      return {
        rightClick: fire(canvas, new MouseEvent("contextmenu", { bubbles: true, cancelable: true })),
        rightClickOutside: fire(document.body, new MouseEvent("contextmenu", { bubbles: true, cancelable: true })),
        copy: fire(canvas, new ClipboardEvent("copy", { bubbles: true, cancelable: true })),
        drag: fire(canvas, new DragEvent("dragstart", { bubbles: true, cancelable: true })),
        save: fire(window, new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })),
        print: fire(window, new KeyboardEvent("keydown", { key: "p", ctrlKey: true, bubbles: true, cancelable: true })),
        printScreen: fire(window, new KeyboardEvent("keydown", { key: "PrintScreen", bubbles: true, cancelable: true })),
        plainKey: fire(window, new KeyboardEvent("keydown", { key: "s", bubbles: true, cancelable: true })),
      };
    });
    expect(prevented).toEqual({ rightClick: true, rightClickOutside: true, copy: true, drag: true, save: true, print: true, printScreen: true, plainKey: false });

    expect(await viewer.locator("[data-protected-surface]").evaluate((el) => getComputedStyle(el).userSelect)).toBe("none");

    // Printing hides everything on the page.
    await page.emulateMedia({ media: "print" });
    expect(await viewer.locator("canvas").first().evaluate((el) => getComputedStyle(el).visibility)).toBe("hidden");
    await page.emulateMedia({ media: "screen" });
  });

  test("an image opens in the same large viewer, undraggable and with right-click blocked", async ({ page }) => {
    const name = `e2e-picture-${Date.now().toString(36)}.png`;
    await upload(page, name, PNG_1X1, "image/png");
    await expect(rowOf(page, name)).toBeVisible();
    await rowOf(page, name).getByRole("button", { name: `View ${name}` }).click();
    const viewer = page.getByTestId("file-viewer");
    const image = viewer.locator("img");
    await expect(image).toBeVisible();
    expect(await image.getAttribute("draggable")).toBe("false");
    expect(await image.evaluate((img) => { const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true }); img.dispatchEvent(e); return e.defaultPrevented; })).toBe(true);
    await viewer.getByRole("button", { name: "Close" }).click();
    await rowOf(page, name).getByRole("button", { name: `Delete ${name}` }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  });

  test("a VIEW-ONLY PDF can be read but offers no Download, Save or Print, and the server refuses a download", async ({ page }) => {
    const name = `e2e-viewonly-${Date.now().toString(36)}.pdf`;
    await page.getByRole("checkbox", { name: "View only" }).click();
    await upload(page, name, PDF);
    const row = rowOf(page, name);
    await expect(row.getByText("View only")).toBeVisible();
    await expect(row.getByRole("button", { name: `View ${name}` })).toBeVisible();
    await expect(row.getByRole("button", { name: `Download ${name}` })).toHaveCount(0);

    await row.getByRole("button", { name: `View ${name}` }).click();
    const viewer = page.getByTestId("file-viewer");
    await expect(viewer.getByText(/saving and printing are disabled/)).toBeVisible();
    await expect.poll(() => darkPixels(viewer.locator("canvas").first()), { timeout: 15000 }).toBeGreaterThan(50);
    await expect(viewer.getByRole("button", { name: /download/i })).toHaveCount(0);
    await viewer.getByRole("button", { name: "Close" }).click();

    // Hiding the button is not the control: the server refuses too.
    const id = await scalar("SELECT id FROM stored_files WHERE original_name = ?", [name]);
    const denied = await page.request.post(`/api/files/${id}/access?mode=download`);
    expect(denied.status()).toBe(403);
    expect((await denied.json()).message).toMatch(/viewed but not downloaded/);
    expect((await page.request.post(`/api/files/${id}/access?mode=view`)).status()).toBe(200);

    await row.getByRole("button", { name: `Delete ${name}` }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  });

  test("the file response is not cacheable, not sniffable and sandboxed", async ({ page }) => {
    const id = await scalar("SELECT id FROM stored_files WHERE original_name = ? AND status = 'ACTIVE'", [NAME]);
    const granted = await (await page.request.post(`/api/files/${id}/access?mode=download`)).json();
    const response = await page.request.get(granted.data.url);
    expect(response.status()).toBe(200);
    const headers = response.headers();
    expect(headers["cache-control"]).toMatch(/no-store/);
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["content-disposition"]).toMatch(/^attachment; filename\*=UTF-8''/);
    expect(headers["content-security-policy"]).toMatch(/sandbox/);
    expect(headers["content-type"]).toBe("application/pdf");
    expect(headers["cross-origin-resource-policy"]).toBe("same-origin");
  });

  test("viewing is audited and the access request cannot be used cross-site", async ({ page }) => {
    const id = await scalar("SELECT id FROM stored_files WHERE original_name = ? AND status = 'ACTIVE'", [NAME]);
    const before = Number(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'FILE_ACCESSED' AND entity_id = ?", [id]));
    const crossSite = await page.request.post(`/api/files/${id}/access`, { headers: { "sec-fetch-site": "cross-site" } });
    expect(crossSite.status()).toBe(403);
    expect((await page.request.post(`/api/files/${id}/access`)).status()).toBe(200);
    expect(Number(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'FILE_ACCESSED' AND entity_id = ?", [id]))).toBe(before + 1);
  });

  test("a viewer cannot open the page, upload, or ask for the file", async ({ browser, baseURL }) => {
    const id = await scalar("SELECT id FROM stored_files WHERE original_name = ? AND status = 'ACTIVE'", [NAME]);
    const context = await browser.newContext({ baseURL });
    const viewer = await context.newPage();
    await signIn(viewer, VIEWER);
    await expect(viewer).toHaveURL(/\/modules$/);
    await open(viewer, "/settings/file-storage");
    await expect(viewer.getByRole("heading", { name: /have access/ })).toBeVisible();

    const upload = await viewer.request.post("/api/files/upload?purpose=STORAGE_CHECK", {
      multipart: { file: { name: "a.pdf", mimeType: "application/pdf", buffer: PDF } },
    });
    expect(upload.status()).toBe(403);
    expect((await viewer.request.post(`/api/files/${id}/access`)).status()).toBe(403);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'PERMISSION_DENIED' AND actor_user_id = (SELECT id FROM users WHERE username = ?)", [VIEWER.username])).toBeGreaterThanOrEqual(2);
    await context.close();
  });

  test("deleting removes the stored bytes, keeps the audit trail and makes the file 404", async ({ page }) => {
    const id = await scalar("SELECT id FROM stored_files WHERE original_name = ? AND status = 'ACTIVE'", [NAME]);
    const filesBefore = (await storedFiles()).length;
    await rowOf(page, NAME).getByRole("button", { name: `Delete ${NAME}` }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
    // While the dialog is open the page behind it is hidden from the accessibility tree, so wait for it to close.
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(rowOf(page, NAME)).toHaveCount(0);

    expect((await storedFiles()).length).toBe(filesBefore - 1);
    expect(await scalar("SELECT status FROM stored_files WHERE id = ?", [id])).toBe("DELETED");
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'FILE_DELETED' AND entity_id = ?", [id])).toBe(1);
    expect((await page.request.post(`/api/files/${id}/access`)).status()).toBe(404);
  });
});

test.describe("who may not use it", () => {
  test("no session: upload and download are refused with 401", async ({ request }) => {
    const upload = await request.post("/api/files/upload?purpose=STORAGE_CHECK", {
      multipart: { file: { name: "a.pdf", mimeType: "application/pdf", buffer: PDF } },
    });
    expect(upload.status()).toBe(401);
    expect((await request.post("/api/files/1/access")).status()).toBe(401);
    expect((await request.get("/api/files/download/anything")).status()).toBe(401);
  });

  test("a download link taken from one user's session is useless in another's", async ({ page, browser, baseURL }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/settings/file-storage");
    await upload(page, `link-${NAME}`, PDF);
    await expect(rowOf(page, `link-${NAME}`)).toBeVisible();
    const id = await scalar("SELECT id FROM stored_files WHERE original_name = ?", [`link-${NAME}`]);
    const granted = await (await page.request.post(`/api/files/${id}/access?mode=download`)).json();

    const other = await browser.newContext({ baseURL });
    const otherPage = await other.newPage();
    await signIn(otherPage, VIEWER);
    await expect(otherPage).toHaveURL(/\/modules$/);
    expect((await otherPage.request.get(granted.data.url)).status()).toBe(403);
    await other.close();

    // And the rightful owner still cannot reuse it once it was probed? No: the link was never consumed by the thief.
    expect((await page.request.get(granted.data.url)).status()).toBe(200);
  });
});
