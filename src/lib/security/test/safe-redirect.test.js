import { describe, expect, it } from "vitest";
import { safeRedirectPath } from "@/lib/security/safe-redirect";

describe("safeRedirectPath", () => {
  it("keeps same-site relative paths", () => {
    expect(safeRedirectPath("/users?page=2")).toBe("/users?page=2");
  });

  it.each(["https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)", "", null, "/a\nb"])(
    "falls back for %s",
    (value) => {
      expect(safeRedirectPath(value)).toBe("/modules");
    },
  );
});
