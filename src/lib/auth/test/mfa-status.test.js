import { describe, expect, it } from "vitest";
import { mfaRequiredRoles } from "@/lib/auth/config";
import { mfaStatus } from "@/lib/auth/mfa-status";

describe("mfaStatus", () => {
  const requiredRoles = ["ADMIN"];

  it("requires two-factor when an administrator marked the user, whatever the role", () => {
    expect(mfaStatus({ roleCodes: ["VIEWER"], requiredRoles, userRequired: true })).toEqual({
      mfaRequired: true,
      mfaPending: true,
      mfaState: "ENROL",
      otpAllowed: false,
    });
    expect(mfaStatus({ roleCodes: ["VIEWER"], requiredRoles, userRequired: true, verifiedAt: new Date() }).mfaPending).toBe(false);
  });

  it("is not required for an ordinary role without two-factor", () => {
    expect(mfaStatus({ roleCodes: ["VIEWER"], requiredRoles })).toEqual({
      mfaRequired: false,
      mfaPending: false,
      mfaState: "ENROL",
      otpAllowed: false,
    });
  });

  it("requires enrolment from a listed role, case-insensitively, until the session passes it", () => {
    expect(mfaStatus({ roleCodes: ["admin"], requiredRoles })).toEqual({
      mfaRequired: true,
      mfaPending: true,
      mfaState: "ENROL",
      otpAllowed: false,
    });
    expect(mfaStatus({ roleCodes: ["ADMIN"], requiredRoles, verifiedAt: new Date() }).mfaPending).toBe(false);
  });

  it("asks anyone who has enabled it for a code, whatever their role", () => {
    expect(mfaStatus({ roleCodes: ["VIEWER"], requiredRoles, enabled: true })).toEqual({
      mfaRequired: true,
      mfaPending: true,
      mfaState: "VERIFY",
      otpAllowed: false,
    });
  });
});

describe("mfaStatus with SMS OTP", () => {
  const requiredRoles = ["ADMIN"];

  it("an ordinary user an administrator allowed OTP for owes an SMS code", () => {
    expect(mfaStatus({ roleCodes: ["VIEWER"], requiredRoles, otpEnabled: true })).toEqual({
      mfaRequired: true,
      mfaPending: true,
      mfaState: "OTP",
      otpAllowed: true,
    });
  });

  it("the session stops owing the code once it has passed", () => {
    expect(mfaStatus({ roleCodes: ["VIEWER"], requiredRoles, otpEnabled: true, verifiedAt: new Date() }).mfaPending).toBe(false);
  });

  it("an MFA-required role with OTP and no authenticator uses the SMS code instead of enrolling", () => {
    expect(mfaStatus({ roleCodes: ["ADMIN"], requiredRoles, otpEnabled: true })).toMatchObject({ mfaPending: true, mfaState: "OTP" });
  });

  it("a user with both an authenticator and OTP keeps the authenticator as the default and may pick SMS", () => {
    expect(mfaStatus({ roleCodes: ["VIEWER"], requiredRoles, enabled: true, otpEnabled: true })).toMatchObject({
      mfaState: "VERIFY",
      otpAllowed: true,
    });
  });

  it("OTP switched off changes nothing for anyone", () => {
    expect(mfaStatus({ roleCodes: ["VIEWER"], requiredRoles, otpEnabled: false }).mfaRequired).toBe(false);
  });
});

describe("mfaRequiredRoles", () => {
  it("defaults to the administrator roles", () => {
    expect(mfaRequiredRoles({})).toEqual(["SUPER_ADMIN", "ADMIN"]);
  });

  it("parses a list and lets an empty value switch the requirement off", () => {
    expect(mfaRequiredRoles({ MFA_REQUIRED_ROLES: " hr_admin , finance " })).toEqual(["HR_ADMIN", "FINANCE"]);
    expect(mfaRequiredRoles({ MFA_REQUIRED_ROLES: "" })).toEqual([]);
  });

  describe("per-user disable switch (users.mfa_disabled)", () => {
    const requiredRoles = ["ADMIN"];
    it("asks nobody who is switched off, even a required role or a user who enabled two-factor", () => {
      const off = mfaStatus({ roleCodes: ["ADMIN"], requiredRoles, enabled: true, userRequired: true, otpEnabled: true, userDisabled: true });
      expect(off.mfaRequired).toBe(false);
      expect(off.mfaPending).toBe(false);
    });

    it("leaves everyone else on the existing rule", () => {
      expect(mfaStatus({ roleCodes: ["ADMIN"], requiredRoles }).mfaRequired).toBe(true);
      expect(mfaStatus({ roleCodes: ["ADMIN"], requiredRoles, userDisabled: false }).mfaRequired).toBe(true);
      expect(mfaStatus({ roleCodes: ["VIEWER"], requiredRoles }).mfaRequired).toBe(false);
      expect(mfaStatus({ roleCodes: ["VIEWER"], requiredRoles, userRequired: true }).mfaRequired).toBe(true);
    });

    it("a switched-off user never owes a second factor, with or without a verified session", () => {
      expect(mfaStatus({ roleCodes: ["ADMIN"], requiredRoles, userDisabled: true, verifiedAt: null }).mfaPending).toBe(false);
      expect(mfaStatus({ roleCodes: ["ADMIN"], requiredRoles, userDisabled: true, verifiedAt: new Date() }).mfaPending).toBe(false);
    });

    it("the old global mode no longer does anything", () => {
      expect(mfaStatus({ roleCodes: ["VIEWER"], requiredRoles, globalMode: "EVERYONE" }).mfaRequired).toBe(false);
      expect(mfaStatus({ roleCodes: ["ADMIN"], requiredRoles, globalMode: "OFF" }).mfaRequired).toBe(true);
    });
  });
});
