import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

// The real profile-crypto runs here, with a fixed test key (the unit config has no global key).
const KEY = Buffer.alloc(32, 11).toString("base64");
process.env.PROFILE_ENCRYPTION_KEY = KEY;

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/rate-limit", () => ({ enforceRateLimit: vi.fn(async () => {}), clearRateLimit: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/lib/db/mysql", () => ({ db: {} }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/hr-master/services/hrMasterService", () => ({ hrMasterService: { listActive: vi.fn() } }));
vi.mock("@/features/profile/repositories/profileRepository", () => ({
  getPerson: vi.fn(),
  getCurrentTerm: vi.fn(),
  lockPerson: vi.fn(),
  getSectionToken: vi.fn(),
  touchSection: vi.fn(),
}));
vi.mock("@/features/profile/repositories/sensitiveRepository", () => ({
  getStatutory: vi.fn(),
  getStatutoryField: vi.fn(),
  findStatutoryHashOwner: vi.fn(),
  insertStatutory: vi.fn(),
  updateStatutory: vi.fn(),
  getBank: vi.fn(),
  getBankAccountNo: vi.fn(),
  upsertBank: vi.fn(),
}));

const profileRepo = await import("@/features/profile/repositories/profileRepository");
const repo = await import("@/features/profile/repositories/sensitiveRepository");
const { auditService } = await import("@/services/auditService");
const { hrMasterService } = await import("@/features/hr-master/services/hrMasterService");
const { withTransaction } = await import("@/lib/db/transaction");
const { enforceRateLimit } = await import("@/lib/auth/rate-limit");
const { encryptValue } = await import("@/lib/profile/profile-crypto");
const { bankService } = await import("@/features/profile/services/bankService");

const VIEW = "HR.PROFILE.VIEW";
const EDIT = "HR.PROFILE.EDIT";
const SENSITIVE = "HR.SENSITIVE.VIEW";
const T1 = "2026-11-20T09:00:00.000Z";
const T2 = "2026-11-22T10:00:00.123Z";
const ACCOUNT = "123456789012";
const IFSC = "SBIN0001234";
const OTHER_ENV = { PROFILE_ENCRYPTION_KEY: Buffer.alloc(32, 12).toString("base64") };

const full = makeActor({ permissions: [VIEW, EDIT, SENSITIVE], sensitiveAccess: true });
const ONE_KEY = [
  ["the sensitive-access switch is off", makeActor({ permissions: [VIEW, EDIT, SENSITIVE], sensitiveAccess: false })],
  ["the role right HR.SENSITIVE.VIEW is missing", makeActor({ permissions: [VIEW, EDIT], sensitiveAccess: true })],
  ["HR.SENSITIVE.VIEW is held only for another organization", makeActor({ permissions: [VIEW, EDIT], scoped: { [SENSITIVE]: { organizationIds: [9] } }, sensitiveAccess: true })],
  ["HR.SENSITIVE.VIEW is held only for another department", makeActor({ permissions: [VIEW, EDIT], scoped: { [SENSITIVE]: { departmentIds: [99] } }, sensitiveAccess: true })],
  ["HR.SENSITIVE.VIEW is held only at another campus", makeActor({ permissions: [VIEW, EDIT], elsewhere: [SENSITIVE], sensitiveAccess: true })],
];
const NO_PROFILE_RIGHT = [["no profile right at all", makeActor({ permissions: [SENSITIVE], sensitiveAccess: true })]];
const viewOnly = makeActor({ permissions: [VIEW, SENSITIVE], sensitiveAccess: true });

const bankRow = (patch = {}) => ({ person_id: 70, bank_id: 4, branch: "Kollam", account_no_last4: "9012", ifsc: IFSC, salary_type: "Bank transfer", ...patch });
const BANKS = [{ id: 4, name: "Federal Bank", parentId: null }, { id: 5, name: "State Bank of India", parentId: null }];

const noBankReads = () => {
  for (const fn of [repo.getBank, repo.getBankAccountNo, repo.upsertBank]) expect(fn).not.toHaveBeenCalled();
};
const noWrites = () => {
  expect(profileRepo.touchSection).not.toHaveBeenCalled();
  expect(repo.upsertBank).not.toHaveBeenCalled();
  expect(auditService.record).not.toHaveBeenCalled();
};
const auditArg = () => auditService.record.mock.calls[0][0];
const columnsArg = () => repo.upsertBank.mock.calls[0][1];
const auditText = () => JSON.stringify([auditService.record.mock.calls, auditService.recordSafe.mock.calls]);

beforeEach(() => {
  vi.clearAllMocks();
  process.env.PROFILE_ENCRYPTION_KEY = KEY;
  for (const fn of [...Object.values(repo), profileRepo.touchSection]) fn.mockReset();
  profileRepo.getPerson.mockResolvedValue({ id: 70, campus_id: 1, full_name: "Asha Nair" });
  profileRepo.getCurrentTerm.mockResolvedValue({ employee_id: 41, organization_id: 3, department_id: 30 });
  profileRepo.lockPerson.mockResolvedValue({ id: 70 });
  profileRepo.getSectionToken.mockResolvedValue(null);
  profileRepo.touchSection.mockResolvedValue(T2);
  repo.getBank.mockResolvedValue(null);
  repo.getBankAccountNo.mockResolvedValue(null);
  hrMasterService.listActive.mockImplementation(async (_actor, key) => (key === "banks" ? BANKS : []));
});

// ---------- get ----------

authorizationCases({
  name: "bankService.get (person 70, term in organization 3 / department 30)",
  right: VIEW,
  call: (actor) => bankService.get(actor, 70),
  untouched: noBankReads,
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});

describe("bankService.get", () => {
  for (const [label, actor] of ONE_KEY) {
    it(`${label}: { restricted: true }, person_bank never read, no audit (not even a denial)`, async () => {
      await expect(bankService.get(actor, 70)).resolves.toEqual({ restricted: true });
      noBankReads();
      expect(profileRepo.getSectionToken).not.toHaveBeenCalled();
      expect(auditService.record).not.toHaveBeenCalled();
      expect(auditService.recordSafe).not.toHaveBeenCalled();
    });
  }

  it("with both keys: bank, branch, IFSC, salary type and the account's last four; one sensitive-read audit row", async () => {
    profileRepo.getSectionToken.mockResolvedValue(T1);
    repo.getBank.mockResolvedValue({ ...bankRow(), account_no_enc: "v1:aaa:bbb:ccc" });
    const result = await bankService.get(full, 70);
    expect(result).toEqual({
      restricted: false,
      updatedAt: T1,
      fields: { bankId: 4, branch: "Kollam", accountNo: { present: true, last4: "9012" }, ifsc: IFSC, salaryType: "Bank transfer" },
    });
    expect(JSON.stringify(result)).not.toContain("v1:");
    expect(profileRepo.getSectionToken).toHaveBeenCalledWith(70, "BANK", TX);
    expect(repo.getBankAccountNo).not.toHaveBeenCalled();
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditArg()).toMatchObject({ eventType: "SENSITIVE_READ", entityType: "person_bank", entityId: 70, summary: "Viewed sensitive data (bank)" });
  });
});

// ---------- reveal ----------

describe("bankService.reveal", () => {
  it("refuses any field but account_no before a transaction starts", async () => {
    for (const bad of ["ifsc", "account_no_enc", "accountNo", "", null]) await expect(bankService.reveal(full, 70, bad)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(withTransaction).not.toHaveBeenCalled();
    noBankReads();
  });

  it("counts against the per-user PROFILE_REVEAL limit and is refused past it, before anything is read", async () => {
    repo.getBankAccountNo.mockResolvedValue(encryptValue(ACCOUNT));
    await bankService.reveal(full, 70, "account_no");
    expect(enforceRateLimit).toHaveBeenCalledWith("PROFILE_REVEAL", String(full.id), { ip: "10.0.0.2" });
    repo.getBankAccountNo.mockClear();
    enforceRateLimit.mockRejectedValueOnce(Object.assign(new Error("limited"), { code: "RATE_LIMITED", status: 429 }));
    await expect(bankService.reveal(full, 70, "account_no")).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(repo.getBankAccountNo).not.toHaveBeenCalled();
  });

  it("a caller without the keys is refused before the limit is counted", async () => {
    enforceRateLimit.mockClear();
    await expect(bankService.reveal(makeActor({ permissions: [VIEW] }), 70, "account_no")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(enforceRateLimit).not.toHaveBeenCalled();
  });

  it("returns the account number and writes its own audit row per call", async () => {
    repo.getBankAccountNo.mockResolvedValue(encryptValue(ACCOUNT));
    await expect(bankService.reveal(full, 70, "account_no")).resolves.toEqual({ value: ACCOUNT });
    await expect(bankService.reveal(full, 70, "account_no")).resolves.toEqual({ value: ACCOUNT });
    expect(repo.getBankAccountNo).toHaveBeenCalledWith(70, TX);
    expect(auditService.record).toHaveBeenCalledTimes(2);
    expect(auditArg()).toMatchObject({ eventType: "SENSITIVE_READ", entityType: "person_bank", summary: "Viewed sensitive data (bank:account_no)" });
    expect(auditText()).not.toContain(ACCOUNT);
  });

  it("nothing stored: NOT_FOUND, no read row; the failure is recorded outside the transaction (recordSafe), field kind only", async () => {
    await expect(bankService.reveal(full, 70, "account_no")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(auditService.record).not.toHaveBeenCalled();
    expect(auditService.recordSafe).toHaveBeenCalledWith({
      actorUserId: 10, campusId: 1, ipAddress: "10.0.0.2", eventType: "SENSITIVE_READ_FAILED", entityType: "person_bank", entityId: 70,
      summary: "Reveal failed (bank:account_no: nothing recorded)",
    });
    expect(auditService.recordSafe.mock.calls[0]).toHaveLength(1);
  });

  it("the sensitive right held only for another organization / department: the scope denial is audited (recordSafe), no value", async () => {
    for (const [, actor] of [ONE_KEY[2], ONE_KEY[3]]) {
      vi.clearAllMocks();
      await expect(bankService.reveal(actor, 70, "account_no")).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(bankService.save(actor, 70, { accountNo: ACCOUNT, expectedUpdatedAt: null })).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(auditService.recordSafe).toHaveBeenCalledTimes(2);
      for (const call of auditService.recordSafe.mock.calls) {
        expect(call[0]).toMatchObject({ eventType: "PERMISSION_DENIED", entityType: "person_bank", entityId: 70, summary: "Denied HR.SENSITIVE.VIEW (the person is outside the user's scope)" });
      }
      expect(auditText()).not.toContain(ACCOUNT);
      noBankReads();
    }
  });

  it("a failed decrypt is the generic PROFILE_CRYPTO error, without the value, and no audit row", async () => {
    repo.getBankAccountNo.mockResolvedValue(encryptValue(ACCOUNT, OTHER_ENV));
    const error = await bankService.reveal(full, 70, "account_no").catch((caught) => caught);
    expect(error).toMatchObject({ code: "PROFILE_CRYPTO", message: "Profile encryption is not available." });
    expect(JSON.stringify({ message: error.message, code: error.code })).not.toContain(ACCOUNT);
    expect(auditService.record).not.toHaveBeenCalled();
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "SENSITIVE_READ_FAILED", entityType: "person_bank", summary: "Reveal failed (bank:account_no: could not be decrypted)" }));
    expect(auditText()).not.toContain(ACCOUNT);
  });

  for (const [label, actor] of [...ONE_KEY, ...NO_PROFILE_RIGHT]) {
    it(`refused (FORBIDDEN) when ${label}; nothing is read`, async () => {
      await expect(bankService.reveal(actor, 70, "account_no")).rejects.toMatchObject({ code: "FORBIDDEN" });
      noBankReads();
    });
  }
});

// ---------- save ----------

describe("bankService.save: authorization", () => {
  for (const [label, actor] of [...ONE_KEY, ...NO_PROFILE_RIGHT, ["HR.PROFILE.VIEW but not HR.PROFILE.EDIT", viewOnly]]) {
    it(`refused (FORBIDDEN) when ${label}: no lock, no read, no write`, async () => {
      await expect(bankService.save(actor, 70, { accountNo: ACCOUNT, expectedUpdatedAt: null })).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
      noBankReads();
      expect(profileRepo.lockPerson).not.toHaveBeenCalled();
      noWrites();
    });
  }

  // A null actor fails at the first gate (requireScope reads user.activeCampusId), before any read.
  it("refuses a caller with no session at the first gate", async () => {
    await expect(bankService.save(null, 70, { accountNo: ACCOUNT, expectedUpdatedAt: null })).rejects.toThrow(new TypeError("Cannot read properties of null (reading 'activeCampusId')"));
    expect(profileRepo.getPerson).not.toHaveBeenCalled();
    noBankReads();
    noWrites();
  });
});

describe("bankService.save", () => {
  it("first save: encrypts the account number, stores the plain fields, audits a CREATE with names and the masked last four", async () => {
    const result = await bankService.save(full, 70, { bankId: "4", branch: " Kollam ", accountNo: "1234 5678 9012", ifsc: "sbin0001234", salaryType: "Bank transfer", expectedUpdatedAt: null });
    expect(result).toEqual({ updatedAt: T2 });
    expect(profileRepo.touchSection).toHaveBeenCalledWith(70, "BANK", null, TX, 10);
    const columns = columnsArg();
    expect(columns).toMatchObject({ bank_id: 4, branch: "Kollam", account_no_last4: "9012", ifsc: IFSC, salary_type: "Bank transfer" });
    expect(columns.account_no_enc).toMatch(/^v1:/);
    expect(columns.account_no_enc).not.toContain(ACCOUNT);
    const entry = auditArg();
    expect(entry).toMatchObject({ eventType: "CREATE", entityType: "person_bank", entityId: 70 });
    expect(entry.newValues).toEqual({ changed: ["bankId", "branch", "ifsc", "salaryType", "accountNo"], masked: { accountNo: "••••9012" } });
    expect(entry.oldValues).toEqual({ masked: { accountNo: null } });
    const text = auditText();
    for (const secret of [ACCOUNT, columns.account_no_enc, IFSC, "Kollam", "Bank transfer"]) expect(text).not.toContain(secret);
  });

  it("keep / clear / replace: a left-out field is not written, a blank clears, a value replaces", async () => {
    repo.getBank.mockResolvedValue(bankRow());
    profileRepo.getSectionToken.mockResolvedValue(T1);
    await bankService.save(full, 70, { accountNo: "", branch: "Kottarakkara", expectedUpdatedAt: T1 });
    expect(columnsArg()).toEqual({ branch: "Kottarakkara", account_no_enc: null, account_no_last4: null });
    expect(auditArg()).toMatchObject({ eventType: "UPDATE", oldValues: { masked: { accountNo: "••••9012" } }, newValues: { changed: ["branch", "accountNo"], masked: { accountNo: null } } });
  });

  it("a blank account number with nothing stored is no change: never encrypted, nothing written", async () => {
    profileRepo.getSectionToken.mockResolvedValue(T1);
    await expect(bankService.save(full, 70, { accountNo: "", branch: "", ifsc: "", expectedUpdatedAt: T1 })).resolves.toEqual({ updatedAt: T1 });
    noWrites();
  });

  it("the bank must be active in the campus; one deactivated since saves unchanged", async () => {
    await expect(bankService.save(full, 70, { bankId: 99, expectedUpdatedAt: null })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "Choose an active bank." });
    noWrites();

    repo.getBank.mockResolvedValue(bankRow({ bank_id: 99 }));
    profileRepo.getSectionToken.mockResolvedValue(T1);
    await expect(bankService.save(full, 70, { bankId: 99, branch: "New", expectedUpdatedAt: T1 })).resolves.toEqual({ updatedAt: T2 });
    expect(columnsArg()).toEqual({ branch: "New" });
  });

  it("a stale token is refused: no write, no audit row", async () => {
    profileRepo.getSectionToken.mockResolvedValue(T2);
    await expect(bankService.save(full, 70, { accountNo: ACCOUNT, expectedUpdatedAt: T1 })).rejects.toMatchObject({ code: "CONFLICT", message: "This section was changed by someone else. Reload and try again." });
    noWrites();
  });

  it("a missing key fails closed: PROFILE_CRYPTO, nothing written", async () => {
    delete process.env.PROFILE_ENCRYPTION_KEY;
    await expect(bankService.save(full, 70, { accountNo: ACCOUNT, expectedUpdatedAt: null })).rejects.toMatchObject({ code: "PROFILE_CRYPTO" });
    noWrites();
  });

  it("a bad account number or IFSC is refused before any transaction, without the value", async () => {
    for (const input of [{ accountNo: "12345" }, { ifsc: "SBIN1001234" }]) {
      const error = await bankService.save(full, 70, { ...input, expectedUpdatedAt: null }).catch((caught) => caught);
      expect(error).toMatchObject({ name: "ZodError" });
      expect(JSON.stringify(error.issues) + error.message).not.toContain(Object.values(input)[0]);
    }
    expect(withTransaction).not.toHaveBeenCalled();
  });

  it("order: profile access, sensitive gate, person lock, token, token move, write, audit", async () => {
    await bankService.save(full, 70, { accountNo: ACCOUNT, expectedUpdatedAt: null });
    const order = (fn) => fn.mock.invocationCallOrder[0];
    expect(order(profileRepo.getCurrentTerm)).toBeLessThan(order(profileRepo.lockPerson));
    expect(order(profileRepo.lockPerson)).toBeLessThan(order(profileRepo.getSectionToken));
    expect(order(profileRepo.getSectionToken)).toBeLessThan(order(profileRepo.touchSection));
    expect(order(profileRepo.touchSection)).toBeLessThan(order(repo.upsertBank));
    expect(order(repo.upsertBank)).toBeLessThan(order(auditService.record));
  });
});
