import { describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/authorization", () => ({ requireUserOrThrow: vi.fn() }));
vi.mock("@/lib/security/same-origin-guard", () => ({ assertSameOrigin: vi.fn(async () => {}) }));

const { requireUserOrThrow } = await import("@/lib/auth/authorization");
const { errors } = await import("@/lib/errors");
const { isActionError, unwrapAction } = await import("@/lib/action-result");
const { runAction } = await import("@/lib/auth/run-action");

describe("runAction", () => {
  it("authenticates and passes the actor to the body", async () => {
    const actor = makeActor();
    requireUserOrThrow.mockResolvedValue(actor);
    const body = vi.fn(async () => ({ id: 1 }));
    await expect(runAction(body)).resolves.toEqual({ id: 1 });
    expect(body).toHaveBeenCalledWith(actor);
  });

  it("returns an expected failure as data so the message survives a production build", async () => {
    requireUserOrThrow.mockResolvedValue(makeActor());
    const result = await runAction(async () => {
      throw errors.forbidden("You do not have permission to do this.");
    });
    expect(isActionError(result)).toBe(true);
    await expect(unwrapAction(Promise.resolve(result))).rejects.toThrow("You do not have permission to do this.");
  });

  it("never runs the body when the caller is not signed in", async () => {
    requireUserOrThrow.mockRejectedValue(errors.unauthenticated());
    const body = vi.fn();
    const result = await runAction(body);
    expect(body).not.toHaveBeenCalled();
    expect(isActionError(result)).toBe(true);
  });

  it("lets unexpected errors throw", async () => {
    requireUserOrThrow.mockResolvedValue(makeActor());
    const boom = new Error("deadlock");
    await expect(
      runAction(async () => {
        throw boom;
      }),
    ).rejects.toThrow(boom);
  });
});
