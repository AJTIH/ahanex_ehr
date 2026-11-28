import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.1.1.1", userAgent: "vitest" })) }));
vi.mock("@/lib/auth/password", () => ({
  hashPassword: vi.fn(async () => "$argon2id$new"),
  verifyPassword: vi.fn(),
  validatePasswordPolicy: vi.fn(() => ({ ok: true })),
}));
vi.mock("@/lib/auth/rate-limit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/lib/mail/mailer", () => ({ sendMail: vi.fn() }));
vi.mock("@/features/auth/repositories/userRepository", () => ({ findAuthById: vi.fn(), updatePassword: vi.fn() }));
vi.mock("@/features/auth/repositories/sessionRepository", () => ({ revokeAllForUser: vi.fn(async () => 1) }));
vi.mock("@/features/auth/repositories/passwordResetRepository", () => ({
  consumeToken: vi.fn(),
  invalidateOpenTokens: vi.fn(),
  insertToken: vi.fn(),
}));
vi.mock("@/lib/auth/authorization", async () => {
  const { errors } = await import("@/lib/errors");
  return {
    requirePermission: vi.fn(async (actor, code) => {
      if (!actor.permissions.get(actor.activeCampusId)?.has(code)) throw errors.forbidden();
    }),
  };
});
vi.mock("@/features/auth/repositories/passwordHistoryRepository", () => ({ recentHashes: vi.fn(), insert: vi.fn() }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));

const password = await import("@/lib/auth/password");
const userRepository = await import("@/features/auth/repositories/userRepository");
const resetRepository = await import("@/features/auth/repositories/passwordResetRepository");
const historyRepository = await import("@/features/auth/repositories/passwordHistoryRepository");
const { passwordService } = await import("@/features/auth/services/passwordService");
const { sendMail } = await import("@/lib/mail/mailer");
const { auditService } = await import("@/services/auditService");

const user = { id: 7, username: "jdoe", email: "j@x.org", sessionId: 99, activeCampusId: 1 };
const record = { id: 7, username: "jdoe", email: "j@x.org", status: "ACTIVE", password_hash: "$argon2id$current" };
const change = { currentPassword: "Current-Pass-1", newPassword: "Brand-New-Pass-2", confirmPassword: "Brand-New-Pass-2" };

describe("passwordService.changePassword - password history", () => {
  beforeEach(() => {
    userRepository.findAuthById.mockResolvedValue(record);
    historyRepository.recentHashes.mockResolvedValue(["$argon2id$old1", "$argon2id$old2"]);
    // current-password check passes; the new password matches nothing by default
    password.verifyPassword.mockImplementation(async (_hash, plain) => plain === change.currentPassword);
  });

  it("stores the new hash in the history inside the same transaction", async () => {
    await passwordService.changePassword(user, change);
    expect(historyRepository.insert).toHaveBeenCalledWith(7, "$argon2id$new", TX);
    expect(userRepository.updatePassword).toHaveBeenCalledWith(7, "$argon2id$new", TX);
  });

  it("asks for the last N-1 hashes besides the current one", async () => {
    await passwordService.changePassword(user, change);
    expect(historyRepository.recentHashes).toHaveBeenCalledWith(7, 4, undefined);
  });

  it("refuses a password used before and changes nothing", async () => {
    password.verifyPassword.mockImplementation(async (hash, plain) => plain === change.currentPassword || hash === "$argon2id$old2");
    await expect(passwordService.changePassword(user, change)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(userRepository.updatePassword).not.toHaveBeenCalled();
    expect(historyRepository.insert).not.toHaveBeenCalled();
  });
});

describe("passwordService.resetPassword - password history", () => {
  const reset = { token: "t".repeat(40), password: "Brand-New-Pass-2", confirmPassword: "Brand-New-Pass-2" };

  beforeEach(() => {
    resetRepository.consumeToken.mockResolvedValue(7);
    userRepository.findAuthById.mockResolvedValue(record);
    historyRepository.recentHashes.mockResolvedValue(["$argon2id$old1"]);
    password.verifyPassword.mockResolvedValue(false);
  });

  it("records the new hash with the reset", async () => {
    await passwordService.resetPassword(reset);
    expect(historyRepository.insert).toHaveBeenCalledWith(7, "$argon2id$new", TX);
  });

  it("refuses reuse and does not touch the password", async () => {
    password.verifyPassword.mockImplementation(async (hash) => hash === "$argon2id$old1");
    await expect(passwordService.resetPassword(reset)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(userRepository.updatePassword).not.toHaveBeenCalled();
    expect(historyRepository.insert).not.toHaveBeenCalled();
  });
});

describe("passwordService.issueAdminLink", () => {
  const admin = makeActor({ id: 1, permissions: ["USER.EDIT"] });
  const target = { id: 21, username: "nurse.anu", email: "anu@x.org", status: "ACTIVE" };

  beforeEach(() => {
    process.env.APP_URL = "https://chams.example";
    userRepository.findAuthById.mockResolvedValue(target);
  });

  it("stores only the token hash as an INVITE, closes older links and audits - in one transaction", async () => {
    const { link } = await passwordService.issueAdminLink(admin, 21);
    const token = new URL(link).searchParams.get("token");
    expect(link.startsWith("https://chams.example/reset-password?token=")).toBe(true);

    expect(resetRepository.invalidateOpenTokens).toHaveBeenCalledWith(21, TX);
    const [row, conn] = resetRepository.insertToken.mock.calls[0];
    expect(conn).toBe(TX);
    expect(row).toMatchObject({ userId: 21, purpose: "INVITE", minutes: 48 * 60 });
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.tokenHash).not.toContain(token);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "PASSWORD_RESET_BY_ADMIN", entityId: 21, actorUserId: 1 }),
      TX,
    );
  });

  it("emails the link when asked and never puts it in the audit row", async () => {
    const { link, emailed } = await passwordService.issueAdminLink(admin, 21, { sendEmail: true });
    expect(emailed).toBe(true);
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: "anu@x.org", text: expect.stringContaining(link) }));
    expect(JSON.stringify(auditService.record.mock.calls)).not.toContain(new URL(link).searchParams.get("token"));
  });

  it("does not email when only the link is wanted", async () => {
    await passwordService.issueAdminLink(admin, 21);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("needs USER.EDIT", async () => {
    const viewer = makeActor({ id: 3, permissions: ["USER.VIEW"] });
    await expect(passwordService.issueAdminLink(viewer, 21)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(resetRepository.insertToken).not.toHaveBeenCalled();
  });

  it("refuses an inactive user, an unknown user, and emailing someone without an address", async () => {
    userRepository.findAuthById.mockResolvedValueOnce({ ...target, status: "DISABLED" });
    await expect(passwordService.issueAdminLink(admin, 21)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    userRepository.findAuthById.mockResolvedValueOnce(null);
    await expect(passwordService.issueAdminLink(admin, 99)).rejects.toMatchObject({ code: "NOT_FOUND" });
    userRepository.findAuthById.mockResolvedValueOnce({ ...target, email: null });
    await expect(passwordService.issueAdminLink(admin, 21, { sendEmail: true })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(resetRepository.insertToken).not.toHaveBeenCalled();
  });
});
