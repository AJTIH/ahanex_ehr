import { describe, expect, it } from "vitest";
import { isInternalHref, notifySchema } from "../validations/notification-validation.js";

// AW4: what a notification may carry. A link is only ever an internal relative path.

describe("isInternalHref", () => {
  it("accepts internal relative paths", () => {
    for (const href of ["/approvals/55", "/approvals?tab=overdue", "/approvals/delegations", "/notifications#top"]) expect(isInternalHref(href), href).toBe(true);
  });

  it("refuses other sites, schemes, backslash and control-character tricks", () => {
    for (const href of ["https://evil.example", "//evil.example/x", "/\\evil.example", "javascript:alert(1)", "/javascript:alert(1)", "approvals/55", "", "/a\nb", "/a\\b", null, 5]) {
      expect(isInternalHref(href), String(href)).toBe(false);
    }
  });

  it("refuses a link longer than the column", () => {
    expect(isInternalHref(`/${"a".repeat(300)}`)).toBe(false);
  });
});

describe("notifySchema", () => {
  const input = (patch = {}) => ({ campusId: 1, userId: 20, kind: "APPROVAL_ASSIGNED", title: "Waiting for you: APR-2026-000012", body: "Document sent by Ravi needs your decision.", href: "/approvals/55", source: { module: "approval", id: 55 }, ...patch });

  it("reads a notification", () => {
    expect(notifySchema.parse(input())).toEqual({ ...input(), email: false });
  });

  it("cuts a long title and body to the column sizes instead of failing the event", () => {
    const parsed = notifySchema.parse(input({ title: "x".repeat(400), body: "y".repeat(900) }));
    expect(parsed.title).toHaveLength(150);
    expect(parsed.body).toHaveLength(500);
  });

  it("refuses an external link, a missing title and a malformed kind", () => {
    expect(notifySchema.safeParse(input({ href: "https://evil.example" })).success).toBe(false);
    expect(notifySchema.safeParse(input({ title: "  " })).success).toBe(false);
    expect(notifySchema.safeParse(input({ kind: "approval assigned" })).success).toBe(false);
  });

  it("allows no link, no body and no source", () => {
    expect(notifySchema.parse(input({ href: undefined, body: undefined, source: undefined }))).toMatchObject({ href: null, body: null, source: null });
  });
});
