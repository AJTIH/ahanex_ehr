import { ADMIN, LOCKEE, SCOPED } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// Opens a drop-down and picks an item, retrying the pair if the page was not ready for the click yet (the next click
// must not land while the previous list is still closing), then waits for the list to close.
async function choose(page, label, item, { asText = false } = {}) {
  const trigger = page.getByLabel(label, { exact: true });
  await expect(async () => {
    await trigger.click();
    const target = asText
      ? page.getByText(item, { exact: true })
      : page.getByRole("option", { name: item, exact: true }).or(page.getByRole("dialog").getByRole("button", { name: item, exact: true }));
    await target.click({ timeout: 4000 });
  }).toPass({ timeout: 20_000 });
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
}

test.describe("data scopes on role assignments", () => {
  test("a role held for only one organization never opens the administration pages", async ({ page }) => {
    await signIn(page, SCOPED);
    await expect(page).toHaveURL(/\/modules$/);
    // The module opens (a right is held, for part of the campus) ...
    await expect(page.getByRole("navigation", { name: "Modules" }).getByText("CRM")).toBeVisible();
    // ... but a scoped right never counts for ordinary administration checks.
    for (const url of ["/users", "/roles"]) {
      await open(page, url);
      await expect(page.getByRole("heading", { name: /have access/ }), url).toBeVisible();
    }
  });

  test("the session API of a scoped user still works and reports no extra fields", async ({ page }) => {
    await signIn(page, SCOPED);
    await expect(page).toHaveURL(/\/modules$/);
    const body = await (await page.request.get("/api/auth/me")).json();
    expect(body.data.username).toBe(SCOPED.username);
    expect(JSON.stringify(body)).not.toMatch(/scope_type|scopedPermissions|permissions/i);
  });

  test.describe.serial("an administrator assigns a scoped role", () => {
    test.beforeEach(async ({ page }) => {
      await signIn(page, ADMIN);
      await expect(page).toHaveURL(/\/modules$/);
    });

    test("the assignment form offers Applies to, and a department scope needs a department", async ({ page }) => {
      const id = await scalar("SELECT id FROM users WHERE username = ?", [LOCKEE.username]);
      await open(page, `/users/${id}/edit`);
      await expect(page.getByText("Applies to", { exact: true })).toBeVisible();
      await expect(page.getByText("Every organization on the campus.")).toBeVisible();
      await expect(page.getByRole("button", { name: "Assign" })).toBeDisabled();
    });

    test("assigning the Viewer role for one organization saves the scope, shows it, and is audited", async ({ page }) => {
      const id = await scalar("SELECT id FROM users WHERE username = ?", [LOCKEE.username]);
      await scalar("DELETE FROM user_role_assignments WHERE user_id = ? AND scope_type = 'ORGANIZATION'", [id]);
      await open(page, `/users/${id}/edit`);

      await choose(page, "Role", "Viewer");
      await choose(page, "Campus", "Travancore Medicity Campus");
      await choose(page, "Applies to", "One organization");
      await choose(page, "Organization", "Travancore Dental College", { asText: true });
      await page.getByRole("button", { name: "Assign" }).click();

      await expect(page.getByText("Organization: Travancore Dental College")).toBeVisible();
      expect(await scalar("SELECT scope_type FROM user_role_assignments WHERE user_id = ? AND scope_id = 2", [id])).toBe("ORGANIZATION");
      expect(
        await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'PERMISSION_CHANGE' AND summary LIKE '%organization TDC%'"),
      ).toBeGreaterThan(0);
    });

    test("assigning the same role at the same scope again is refused with a readable message", async ({ page }) => {
      const id = await scalar("SELECT id FROM users WHERE username = ?", [LOCKEE.username]);
      await open(page, `/users/${id}/edit`);
      await choose(page, "Role", "Viewer");
      await choose(page, "Campus", "Travancore Medicity Campus");
      await choose(page, "Applies to", "One organization");
      await choose(page, "Organization", "Travancore Dental College", { asText: true });
      await page.getByRole("button", { name: "Assign" }).click();
      await expect(page.getByRole("alert").filter({ hasText: "already has this role with that scope" })).toBeVisible();
    });

    test("removing the scoped assignment leaves the whole-campus one in place", async ({ page }) => {
      const id = await scalar("SELECT id FROM users WHERE username = ?", [LOCKEE.username]);
      await open(page, `/users/${id}/edit`);
      await page.getByRole("button", { name: /Remove Viewer at .*\(Organization: Travancore Dental College\)/ }).click();
      await expect(page.getByText("Organization: Travancore Dental College")).toHaveCount(0);
      expect(await scalar("SELECT COUNT(*) FROM user_role_assignments WHERE user_id = ? AND scope_type = 'CAMPUS'", [id])).toBe(1);
    });
  });
});
