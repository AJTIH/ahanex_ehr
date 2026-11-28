import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as userAdminRepository from "@/features/user/repositories/userAdminRepository";
import * as userRepository from "@/features/auth/repositories/userRepository";
import { closePool, createUserWithRole, one } from "../../../../test-support/integration-db.js";

afterAll(closePool);

let userId;
let username;

beforeAll(async () => {
  userId = await createUserWithRole({ roleCode: "VIEWER" });
  username = (await one("SELECT username FROM users WHERE id = ?", [userId])).username;
});

describe("users.mfa_disabled (migration 0040)", () => {
  it("existing and new users default to two-factor not disabled", async () => {
    expect(await one("SELECT mfa_disabled FROM users WHERE id = ?", [userId])).toMatchObject({ mfa_disabled: 0 });
    expect(await userAdminRepository.getUserDetail(userId)).toMatchObject({ mfa_disabled: 0 });
  });

  it("updateProfile sets and clears it, and leaves it alone when not given", async () => {
    await userAdminRepository.updateProfile(userId, { displayName: "Lab Tech", email: null, mfaDisabled: true }, userId);
    expect(await userAdminRepository.getUserDetail(userId)).toMatchObject({ mfa_disabled: 1 });

    await userAdminRepository.updateProfile(userId, { displayName: "Lab Tech 2", email: null }, userId);
    expect(await userAdminRepository.getUserDetail(userId)).toMatchObject({ mfa_disabled: 1 });

    await userAdminRepository.updateProfile(userId, { displayName: "Lab Tech 2", email: null, mfaDisabled: false }, userId);
    expect(await userAdminRepository.getUserDetail(userId)).toMatchObject({ mfa_disabled: 0 });
  });

  it("the sign-in lookup returns it, so login can skip the second factor", async () => {
    await userAdminRepository.updateProfile(userId, { displayName: "Lab Tech", email: null, mfaDisabled: true }, userId);
    expect(await userRepository.findByLogin(username)).toMatchObject({ id: userId, mfa_disabled: 1 });
  });

  it("insertUser stores it", async () => {
    const id = await userAdminRepository.insertUser(
      { username: `mfa_off_${Date.now()}`, displayName: "No MFA", passwordHash: "x", status: "ACTIVE", mustChangePassword: false, mfaRequired: false, mfaDisabled: true, otpEnabled: false, sensitiveAccess: false, createdBy: userId },
    );
    expect(await userAdminRepository.getUserDetail(id)).toMatchObject({ mfa_disabled: 1 });
  });
});
