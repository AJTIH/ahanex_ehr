import { describe, expect, it } from "vitest";
import { requireDocUnlocked } from "@/lib/auth/doc-gate";

describe("requireDocUnlocked", () => {
  it("passes an unlocked session", () => {
    expect(() => requireDocUnlocked({ docUnlocked: true })).not.toThrow();
  });

  it.each([[{ docUnlocked: false }], [{}], [null], [undefined]])("refuses %j with DOC_LOCKED (403)", (actor) => {
    expect(() => requireDocUnlocked(actor)).toThrowError(expect.objectContaining({ code: "DOC_LOCKED", status: 403 }));
  });
});
