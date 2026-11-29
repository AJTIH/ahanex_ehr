import fs from "node:fs";
import { formatVersion, parseLatestRelease } from "../src/lib/app-version.js";
import { ADMIN } from "./support/accounts.js";
import { expect, open, signIn, test } from "./support/test.js";

// What Version.MD says right now (the e2e server is built from the same checkout, so it must match).
const release = parseLatestRelease(fs.readFileSync("Version.MD", "utf8"));
const LABEL = formatVersion(release.version, release.build);
const labels = (page) => page.locator("[data-app-version]");

test.describe("version and build number (from Version.MD)", () => {
  test("Version.MD has a release to show", () => {
    expect(LABEL).toMatch(/^v\d+\.\d+\.\d+.* · build \d+$/);
  });

  test("login page: to the right of '© … Ahanex. All rights reserved.' and nowhere else", async ({ page }) => {
    await open(page, "/login");
    await expect(labels(page)).toHaveCount(1);
    const copyright = page.getByText(/Ahanex\. All rights reserved\./);
    await expect(copyright).toBeVisible();
    // The label is the very next element after the copyright text, in the same row, and to its right.
    const label = copyright.locator("xpath=following-sibling::*[1]");
    await expect(label).toHaveText(LABEL);
    const [textBox, labelBox] = [await copyright.boundingBox(), await label.boundingBox()];
    expect(labelBox.x).toBeGreaterThan(textBox.x + textBox.width - 1);
    expect(Math.abs(labelBox.y + labelBox.height / 2 - (textBox.y + textBox.height / 2))).toBeLessThan(textBox.height);
    // The approved login design is otherwise untouched.
    await expect(page.getByRole("heading", { name: "Welcome to Ahanex !!" })).toHaveText("Welcome to Ahanex !!");
  });

  test("module selection page: after the software name in the top bar", async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
    const bar = page.locator("header");
    await expect(bar.getByText("Unified Healthcare & Clinic Solution")).toBeVisible();
    await expect(bar.locator("[data-app-version]")).toHaveText(LABEL);
  });

  // A module's landing page is now the Dashboard (no page title carrying the label), so the label is checked where it is shown: the top nav and the left side nav.
  test("inside a module: the top nav and the left side nav", async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/); // finish signing in before moving on
    await open(page, "/campus");
    await expect(page.locator("header [data-app-version]")).toHaveText(LABEL); // top nav
    await expect(page.locator("[data-slot='sidebar'] [data-app-version]").first()).toHaveText(LABEL); // left side nav
  });

  test("a module that is not built yet shows it in its top nav and side nav too", async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
    await open(page, "/hr");
    await expect(page.locator("header [data-app-version]")).toHaveText(LABEL);
    await expect(page.locator("[data-slot='sidebar'] [data-app-version]").first()).toHaveText(LABEL);
  });

  test("the label is the same on every page (one source of truth)", async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
    for (const url of ["/modules", "/campus", "/settings", "/roles"]) {
      await open(page, url);
      const texts = await labels(page).allInnerTexts();
      expect(texts.length, url).toBeGreaterThan(0);
      for (const text of texts) expect(text.trim(), url).toBe(LABEL);
    }
  });
});
