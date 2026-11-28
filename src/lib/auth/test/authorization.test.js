import { beforeEach, describe, expect, it, vi } from "vitest";
import { CAMPUS_ID, OTHER_CAMPUS_ID, makeActor } from "../../../../test-support/actors.js";

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url) => {
    throw Object.assign(new Error(`REDIRECT ${url}`), { url });
  }),
  forbidden: vi.fn(() => {
    throw new Error("FORBIDDEN_PAGE");
  }),
}));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { recordSafe: vi.fn(), record: vi.fn() } }));

const { getCurrentUser } = await import("@/lib/auth/current-user");
const { auditService } = await import("@/services/auditService");
const auth = await import("@/lib/auth/authorization");

describe("hasPermission", () => {
  const actor = makeActor({ permissions: ["ROLE.VIEW"], elsewhere: ["ROLE.EDIT"] });

  it("is true only for a code held at the given campus", () => {
    expect(auth.hasPermission(actor, "ROLE.VIEW")).toBe(true);
    expect(auth.hasPermission(actor, "ROLE.EDIT")).toBe(false);
    expect(auth.hasPermission(actor, "ROLE.EDIT", OTHER_CAMPUS_ID)).toBe(true);
    expect(auth.hasPermission(actor, "ROLE.VIEW", OTHER_CAMPUS_ID)).toBe(false);
  });

  it("is false when the user has no campus at all", () => {
    expect(auth.hasPermission({ ...actor, activeCampusId: null }, "ROLE.VIEW")).toBe(false);
  });
});

describe("requirePermission", () => {
  it("passes silently when the permission is held", async () => {
    await expect(auth.requirePermission(makeActor({ permissions: ["USER.VIEW"] }), "USER.VIEW")).resolves.toBeUndefined();
    expect(auditService.recordSafe).not.toHaveBeenCalled();
  });

  it("throws FORBIDDEN and audits the denial (wrong campus scope)", async () => {
    const actor = makeActor({ permissions: [], elsewhere: ["USER.EDIT"] });
    await expect(auth.requirePermission(actor, "USER.EDIT")).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    expect(auditService.recordSafe).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: actor.id,
        campusId: CAMPUS_ID,
        eventType: "PERMISSION_DENIED",
        summary: "Denied USER.EDIT",
        ipAddress: "10.0.0.9",
      }),
    );
  });
});

describe("requireUserOrThrow", () => {
  it("throws UNAUTHENTICATED without a session", async () => {
    getCurrentUser.mockResolvedValue(null);
    await expect(auth.requireUserOrThrow()).rejects.toMatchObject({ code: "UNAUTHENTICATED", status: 401 });
  });

  it("refuses a user who must change the password first", async () => {
    getCurrentUser.mockResolvedValue(makeActor({ mustChangePassword: true }));
    await expect(auth.requireUserOrThrow()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("returns the user otherwise", async () => {
    const actor = makeActor();
    getCurrentUser.mockResolvedValue(actor);
    await expect(auth.requireUserOrThrow()).resolves.toBe(actor);
  });
});

describe("requireUser (pages)", () => {
  beforeEach(() => getCurrentUser.mockReset());

  it("redirects to /login without a session", async () => {
    getCurrentUser.mockResolvedValue(null);
    await expect(auth.requireUser()).rejects.toMatchObject({ url: "/login" });
  });

  it("redirects to /change-password when a change is pending", async () => {
    getCurrentUser.mockResolvedValue(makeActor({ mustChangePassword: true }));
    await expect(auth.requireUser()).rejects.toMatchObject({ url: "/change-password" });
  });

  it("lets the change-password page itself through", async () => {
    getCurrentUser.mockResolvedValue(makeActor({ mustChangePassword: true }));
    await expect(auth.requireUser({ allowMustChange: true })).resolves.toBeTruthy();
  });
});

describe("requirePagePermission", () => {
  it("renders the 403 page instead of throwing FORBIDDEN", async () => {
    await expect(auth.requirePagePermission(makeActor(), "ROLE.EDIT")).rejects.toThrow("FORBIDDEN_PAGE");
  });
});
