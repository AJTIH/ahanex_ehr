import { describe, expect, it } from "vitest";
import { actionError, isActionError, unwrapAction } from "@/lib/action-result";
import { errors } from "@/lib/errors";

describe("action results", () => {
  it("actionError wraps an expected failure as data", () => {
    const result = actionError(errors.forbidden());
    expect(isActionError(result)).toBe(true);
  });

  it("unwrapAction returns a successful result unchanged", async () => {
    await expect(unwrapAction(Promise.resolve({ id: 7 }))).resolves.toEqual({ id: 7 });
  });

  it("unwrapAction turns an action error back into an Error with the server's message", async () => {
    const result = actionError(errors.conflict("A role with this code already exists."));
    await expect(unwrapAction(Promise.resolve(result))).rejects.toThrow("A role with this code already exists.");
  });

  it("actionError rethrows unexpected errors instead of hiding them", () => {
    const boom = new Error("pool closed");
    expect(() => actionError(boom)).toThrow(boom);
  });

  it("isActionError ignores ordinary values", () => {
    expect(isActionError(null)).toBe(false);
    expect(isActionError({ ok: true })).toBe(false);
    expect(isActionError("error")).toBe(false);
  });
});
