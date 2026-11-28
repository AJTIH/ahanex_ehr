import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";

// The four Server Actions of the Statutory and Bank sections: a thin shell over the services (mocked here) inside runAction
// (the real one, with its authentication and same-origin dependencies mocked, as src/lib/auth/test/run-action.test.js does).
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/authorization", () => ({ requireUserOrThrow: vi.fn() }));
vi.mock("@/lib/security/same-origin-guard", () => ({ assertSameOrigin: vi.fn(async () => {}) }));
vi.mock("@/features/profile/services/statutoryService", () => ({ statutoryService: { save: vi.fn(), reveal: vi.fn() } }));
vi.mock("@/features/profile/services/bankService", () => ({ bankService: { save: vi.fn(), reveal: vi.fn() } }));

const { revalidatePath } = await import("next/cache");
const { requireUserOrThrow } = await import("@/lib/auth/authorization");
const { AppError, errors } = await import("@/lib/errors");
const { isActionError } = await import("@/lib/action-result");
const { statutoryService } = await import("@/features/profile/services/statutoryService");
const { bankService } = await import("@/features/profile/services/bankService");
const { saveStatutoryAction, saveBankAction, revealStatutoryAction, revealBankAction } = await import("@/features/profile/actions/sensitive-actions");

const actor = makeActor({ permissions: ["HR.PROFILE.VIEW", "HR.PROFILE.EDIT", "HR.SENSITIVE.VIEW"], sensitiveAccess: true });
const T2 = "2026-11-22T10:00:00.123Z";
const PAN = "ABCDE1234F";
const ACCOUNT = "123456789012";

beforeEach(() => {
  vi.clearAllMocks();
  requireUserOrThrow.mockResolvedValue(actor);
});

const SAVES = [
  { name: "saveStatutoryAction", action: saveStatutoryAction, service: () => statutoryService.save, input: { pan: PAN, expectedUpdatedAt: null }, plain: PAN },
  { name: "saveBankAction", action: saveBankAction, service: () => bankService.save, input: { accountNo: ACCOUNT, expectedUpdatedAt: null }, plain: ACCOUNT },
];

for (const s of SAVES) {
  describe(s.name, () => {
    it("passes the signed-in actor, the person and the input to the service, returns ONLY { updatedAt } and revalidates the page once", async () => {
      // A service result carrying more than the token must not leak through the action.
      s.service().mockResolvedValue({ updatedAt: T2, extra: s.plain });
      const result = await s.action(70, s.input);
      expect(result).toEqual({ updatedAt: T2 });
      expect(s.service()).toHaveBeenCalledWith(actor, 70, s.input);
      expect(revalidatePath).toHaveBeenCalledTimes(1);
      expect(revalidatePath).toHaveBeenCalledWith("/hr/employees/[id]/profile", "page");
    });

    it("a service error becomes an action error with the service's message, without echoing the input; nothing is revalidated", async () => {
      s.service().mockRejectedValue(errors.conflict("This number is already recorded for another person."));
      const result = await s.action(70, s.input);
      expect(isActionError(result)).toBe(true);
      expect(Object.values(result)).toEqual(["This number is already recorded for another person."]);
      expect(JSON.stringify(result)).not.toContain(s.plain);
      expect(revalidatePath).not.toHaveBeenCalled();
    });

    it("a signed-out caller never reaches the service", async () => {
      requireUserOrThrow.mockRejectedValue(errors.unauthenticated());
      const result = await s.action(70, s.input);
      expect(isActionError(result)).toBe(true);
      expect(s.service()).not.toHaveBeenCalled();
      expect(revalidatePath).not.toHaveBeenCalled();
    });
  });
}

const REVEALS = [
  { name: "revealStatutoryAction", action: revealStatutoryAction, service: () => statutoryService.reveal, field: "pan", plain: PAN },
  { name: "revealBankAction", action: revealBankAction, service: () => bankService.reveal, field: "account_no", plain: ACCOUNT },
];

for (const r of REVEALS) {
  describe(r.name, () => {
    it("returns ONLY { value } and never revalidates (the value is never cached)", async () => {
      r.service().mockResolvedValue({ value: r.plain, other: "x" });
      await expect(r.action(70, r.field)).resolves.toEqual({ value: r.plain });
      expect(r.service()).toHaveBeenCalledWith(actor, 70, r.field);
      expect(revalidatePath).not.toHaveBeenCalled();
    });

    it("a refusal or a crypto failure becomes an action error with the generic message, no value", async () => {
      for (const error of [errors.forbidden(), new AppError("Profile encryption is not available.", { code: "PROFILE_CRYPTO", status: 500 })]) {
        r.service().mockRejectedValueOnce(error);
        const result = await r.action(70, r.field);
        expect(isActionError(result)).toBe(true);
        expect(Object.values(result)).toEqual([error.message]);
        expect(JSON.stringify(result)).not.toContain(r.plain);
      }
      expect(revalidatePath).not.toHaveBeenCalled();
    });
  });
}
