import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.1.1.1", userAgent: "vitest" })) }));
vi.mock("@/lib/auth/password", () => ({
  verifyPassword: vi.fn(),
  verifyAgainstDummy: vi.fn(async () => false),
  hashPassword: vi.fn(async () => "$argon2id$upgraded"),
  passwordNeedsRehash: vi.fn(() => false),
}));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/auth/rate-limit", () => ({ enforceRateLimit: vi.fn(), clearRateLimit: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ createSession: vi.fn(async () => 99), clearSessionCookie: vi.fn() }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/features/auth/repositories/userRepository", () => ({
  findByLogin: vi.fn(),
  recordFailedLogin: vi.fn(),
  recordSuccessfulLogin: vi.fn(),
  updatePasswordHash: vi.fn(),
}));
vi.mock("@/features/auth/repositories/sessionRepository", () => ({
  revokeById: vi.fn(),
  listActiveForUser: vi.fn(),
  getOwnerId: vi.fn(),
}));
vi.mock("@/features/auth/repositories/permissionRepository", () => ({
  findUserCampuses: vi.fn(async () => [{ id: 1 }]),
  findUserRoleCodes: vi.fn(async () => ["VIEWER"]),
}));
vi.mock("@/features/auth/repositories/mfaRepository", () => ({ findMfa: vi.fn(async () => null) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));

const password = await import("@/lib/auth/password");
const rateLimit = await import("@/lib/auth/rate-limit");
const session = await import("@/lib/auth/session");
const userRepository = await import("@/features/auth/repositories/userRepository");
const sessionRepository = await import("@/features/auth/repositories/sessionRepository");
const permissionRepository = await import("@/features/auth/repositories/permissionRepository");
const mfaRepository = await import("@/features/auth/repositories/mfaRepository");
const { auditService } = await import("@/services/auditService");
const { authService } = await import("@/features/auth/services/authService");

const GENERIC = "Invalid user code or password.";
const activeUser = { id: 7, status: "ACTIVE", is_locked: 0, password_hash: "$argon2id$x", must_change_password: 0 };

const eventTypes = (spy) => spy.mock.calls.map(([entry]) => entry.eventType);

describe("authService.login", () => {
  beforeEach(() => {
    password.verifyPassword.mockResolvedValue(true);
    userRepository.findByLogin.mockResolvedValue(activeUser);
    userRepository.recordFailedLogin.mockResolvedValue(1);
  });

  it("rate-limits by IP and by user code before checking the password", async () => {
    await authService.login({ username: "jdoe", password: "x" });
    expect(rateLimit.enforceRateLimit).toHaveBeenCalledWith("LOGIN_IP", "10.1.1.1", { ip: "10.1.1.1" });
    expect(rateLimit.enforceRateLimit).toHaveBeenCalledWith("LOGIN_USER", "jdoe", { ip: "10.1.1.1" });
  });

  it("signs in: new session, audit row and success stamp share one transaction", async () => {
    const result = await authService.login({ username: "jdoe", password: "right" });
    expect(result).toEqual({ mustChangePassword: false, mfaPending: false });
    expect(userRepository.recordSuccessfulLogin).toHaveBeenCalledWith(7, TX);
    expect(session.createSession).toHaveBeenCalledWith(expect.objectContaining({ userId: 7, activeCampusId: 1 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "LOGIN_SUCCESS" }), TX);
    expect(rateLimit.clearRateLimit).toHaveBeenCalledWith("LOGIN_USER", "jdoe");
  });

  it("reports a pending password change", async () => {
    userRepository.findByLogin.mockResolvedValue({ ...activeUser, must_change_password: 1 });
    await expect(authService.login({ username: "jdoe", password: "right" })).resolves.toEqual({ mustChangePassword: true, mfaPending: false });
  });

  it("leaves the session half signed in for a role that requires two-factor", async () => {
    permissionRepository.findUserRoleCodes.mockResolvedValueOnce(["ADMIN"]);
    await expect(authService.login({ username: "jdoe", password: "right" })).resolves.toEqual({
      mustChangePassword: false,
      mfaPending: true,
    });
  });

  it("asks for two-factor from anyone who has enabled it, whatever their role", async () => {
    mfaRepository.findMfa.mockResolvedValueOnce({ enabled_at: new Date() });
    const result = await authService.login({ username: "jdoe", password: "right" });
    expect(result.mfaPending).toBe(true);
  });

  it("does not ask a user an administrator switched two-factor off for, even with a required role or an enrolled authenticator", async () => {
    userRepository.findByLogin.mockResolvedValue({ ...activeUser, mfa_disabled: 1 });
    permissionRepository.findUserRoleCodes.mockResolvedValueOnce(["ADMIN"]);
    mfaRepository.findMfa.mockResolvedValueOnce({ enabled_at: new Date() });
    await expect(authService.login({ username: "jdoe", password: "right" })).resolves.toEqual({ mustChangePassword: false, mfaPending: false });
  });

  it("upgrades a weaker hash after a successful sign-in", async () => {
    password.passwordNeedsRehash.mockReturnValueOnce(true);
    await authService.login({ username: "jdoe", password: "right" });
    expect(userRepository.updatePasswordHash).toHaveBeenCalledWith(7, "$argon2id$upgraded");
  });

  it("does not block the sign-in when the upgrade fails", async () => {
    password.passwordNeedsRehash.mockReturnValueOnce(true);
    userRepository.updatePasswordHash.mockRejectedValueOnce(new Error("db down"));
    await expect(authService.login({ username: "jdoe", password: "right" })).resolves.toEqual({ mustChangePassword: false, mfaPending: false });
  });

  it("leaves a current hash alone", async () => {
    await authService.login({ username: "jdoe", password: "right" });
    expect(userRepository.updatePasswordHash).not.toHaveBeenCalled();
  });

  it("an unknown user costs one dummy Argon2 check and gets the generic error", async () => {
    userRepository.findByLogin.mockResolvedValue(null);
    await expect(authService.login({ username: "ghost", password: "x" })).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
      message: GENERIC,
    });
    expect(password.verifyAgainstDummy).toHaveBeenCalledOnce();
    expect(password.verifyPassword).not.toHaveBeenCalled();
    expect(session.createSession).not.toHaveBeenCalled();
    expect(eventTypes(auditService.recordSafe)).toEqual(["LOGIN_FAILED"]);
  });

  it("a wrong password counts a failure and gets the same generic error", async () => {
    password.verifyPassword.mockResolvedValue(false);
    await expect(authService.login({ username: "jdoe", password: "wrong" })).rejects.toThrow(GENERIC);
    expect(userRepository.recordFailedLogin).toHaveBeenCalledWith(7, 5, 15);
    expect(session.createSession).not.toHaveBeenCalled();
  });

  it("the failure that reaches the limit locks the account and audits it", async () => {
    password.verifyPassword.mockResolvedValue(false);
    userRepository.recordFailedLogin.mockResolvedValue(5);
    await expect(authService.login({ username: "jdoe", password: "wrong" })).rejects.toThrow(GENERIC);
    expect(eventTypes(auditService.recordSafe)).toEqual(["ACCOUNT_LOCKED", "LOGIN_FAILED"]);
  });

  it.each([
    ["locked", { is_locked: 1 }],
    ["disabled", { status: "DISABLED" }],
  ])("a %s account cannot sign in even with the right password, and gets the generic error", async (_, patch) => {
    userRepository.findByLogin.mockResolvedValue({ ...activeUser, ...patch });
    await expect(authService.login({ username: "jdoe", password: "right" })).rejects.toThrow(GENERIC);
    expect(session.createSession).not.toHaveBeenCalled();
    expect(userRepository.recordFailedLogin).not.toHaveBeenCalled();
  });

  it("stops at the rate limit before touching the account", async () => {
    rateLimit.enforceRateLimit.mockRejectedValueOnce(Object.assign(new Error("Too many"), { code: "RATE_LIMITED" }));
    await expect(authService.login({ username: "jdoe", password: "x" })).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(userRepository.findByLogin).not.toHaveBeenCalled();
  });

  it("validates input before anything else", async () => {
    await expect(authService.login({ username: "", password: "" })).rejects.toMatchObject({ name: "ZodError" });
    expect(rateLimit.enforceRateLimit).not.toHaveBeenCalled();
  });
});

describe("authService.logout", () => {
  it("revokes the session with an audit row in one transaction and clears the cookie", async () => {
    await authService.logout({ id: 7, sessionId: 99, activeCampusId: 1 });
    expect(sessionRepository.revokeById).toHaveBeenCalledWith(99, "LOGOUT", TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "LOGOUT" }), TX);
    expect(session.clearSessionCookie).toHaveBeenCalled();
  });

  it("still clears the cookie when there is no session", async () => {
    await authService.logout(null);
    expect(sessionRepository.revokeById).not.toHaveBeenCalled();
    expect(session.clearSessionCookie).toHaveBeenCalled();
  });
});

describe("authService sessions", () => {
  const user = { id: 7, sessionId: 99, activeCampusId: 1 };

  it("lists the user's sessions and flags the current one", async () => {
    sessionRepository.listActiveForUser.mockResolvedValue([
      { id: 99, created_at: "a", last_seen_at: "b", ip_address: "1.1.1.1", user_agent: "UA" },
      { id: 50, created_at: "a", last_seen_at: "b", ip_address: null, user_agent: null },
    ]);
    const list = await authService.listSessions(user);
    expect(list.map((s) => [s.id, s.isCurrent])).toEqual([[99, true], [50, false]]);
  });

  it("ends another of the user's sessions with an audit row in one transaction", async () => {
    sessionRepository.getOwnerId.mockResolvedValue(7);
    await authService.revokeSession(user, "50");
    expect(sessionRepository.revokeById).toHaveBeenCalledWith(50, "USER", TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "SESSION_REVOKED" }), TX);
  });

  it("treats someone else's session as missing", async () => {
    sessionRepository.getOwnerId.mockResolvedValue(8);
    await expect(authService.revokeSession(user, "50")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(sessionRepository.revokeById).not.toHaveBeenCalled();
  });

  it("refuses to end the current session here (use sign out)", async () => {
    await expect(authService.revokeSession(user, "99")).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});
