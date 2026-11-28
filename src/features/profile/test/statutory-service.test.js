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
const { withTransaction } = await import("@/lib/db/transaction");
const { enforceRateLimit } = await import("@/lib/auth/rate-limit");
const { encryptValue, hashValue } = await import("@/lib/profile/profile-crypto");
const { statutoryService, DUPLICATE } = await import("@/features/profile/services/statutoryService");

const VIEW = "HR.PROFILE.VIEW";
const EDIT = "HR.PROFILE.EDIT";
const SENSITIVE = "HR.SENSITIVE.VIEW";
const T1 = "2026-11-20T09:00:00.000Z";
const T2 = "2026-11-22T10:00:00.123Z";
const PAN = "ABCDE1234F";
const AADHAAR = "234567890123";
const PASSPORT = "J1234567";
const OTHER_ENV = { PROFILE_ENCRYPTION_KEY: Buffer.alloc(32, 12).toString("base64") };

// Both keys: the profile rights campus-wide, the sensitive right campus-wide and the switch on.
const full = makeActor({ permissions: [VIEW, EDIT, SENSITIVE], sensitiveAccess: true });
// Exactly one key missing (Review Focus 1).
const ONE_KEY = [
  ["the sensitive-access switch is off", makeActor({ permissions: [VIEW, EDIT, SENSITIVE], sensitiveAccess: false })],
  ["the role right HR.SENSITIVE.VIEW is missing", makeActor({ permissions: [VIEW, EDIT], sensitiveAccess: true })],
  ["HR.SENSITIVE.VIEW is held only for another organization", makeActor({ permissions: [VIEW, EDIT], scoped: { [SENSITIVE]: { organizationIds: [9] } }, sensitiveAccess: true })],
  ["HR.SENSITIVE.VIEW is held only for another department", makeActor({ permissions: [VIEW, EDIT], scoped: { [SENSITIVE]: { departmentIds: [99] } }, sensitiveAccess: true })],
  ["HR.SENSITIVE.VIEW is held only at another campus", makeActor({ permissions: [VIEW, EDIT], elsewhere: [SENSITIVE], sensitiveAccess: true })],
];
const NO_PROFILE_RIGHT = [
  ["no profile right at all", makeActor({ permissions: [SENSITIVE], sensitiveAccess: true })],
  ["the profile rights only for another organization", makeActor({ permissions: [SENSITIVE], scoped: { [VIEW]: { organizationIds: [9] }, [EDIT]: { organizationIds: [9] } }, sensitiveAccess: true })],
];
const viewOnly = makeActor({ permissions: [VIEW, SENSITIVE], sensitiveAccess: true });

const statutoryRow = (patch = {}) => ({
  person_id: 70, pan_last4: null, aadhaar_last4: null, passport_last4: null, licence_last4: null,
  pf_status: 0, pf_no_last4: null, uan_last4: null, esi_status: 0, esi_no_last4: null, nps_status: 0, nps_no_last4: null, lwf_status: 0, lwf_no_last4: null, ...patch,
});
const term = (patch = {}) => ({ employee_id: 41, organization_id: 3, department_id: 30, ...patch });

const noSensitiveReads = () => {
  for (const fn of [repo.getStatutory, repo.getStatutoryField, repo.findStatutoryHashOwner, repo.insertStatutory, repo.updateStatutory]) expect(fn).not.toHaveBeenCalled();
};
const noWrites = () => {
  expect(profileRepo.touchSection).not.toHaveBeenCalled();
  expect(repo.insertStatutory).not.toHaveBeenCalled();
  expect(repo.updateStatutory).not.toHaveBeenCalled();
  expect(auditService.record).not.toHaveBeenCalled();
};
const auditArg = () => auditService.record.mock.calls[0][0];
// The columns of the one write, whichever statement (INSERT for a new row, UPDATE for an existing one) was used.
const columnsArg = () => (repo.insertStatutory.mock.calls[0] ?? repo.updateStatutory.mock.calls[0])[1];
// Everything the service handed to the audit service, and an error, as text (the stack repeats the message; its line numbers would
// make a "no person id" search meaningless, so it is left out).
const auditText = () => JSON.stringify([auditService.record.mock.calls, auditService.recordSafe.mock.calls]);
const errorText = (error) => JSON.stringify({ message: error?.message, code: error?.code, fieldErrors: error?.fieldErrors, issues: error?.issues, cause: String(error?.cause ?? "") });

beforeEach(() => {
  vi.clearAllMocks();
  process.env.PROFILE_ENCRYPTION_KEY = KEY;
  for (const fn of [...Object.values(repo), profileRepo.touchSection]) fn.mockReset();
  profileRepo.getPerson.mockResolvedValue({ id: 70, campus_id: 1, full_name: "Asha Nair" });
  profileRepo.getCurrentTerm.mockResolvedValue(term());
  profileRepo.lockPerson.mockResolvedValue({ id: 70 });
  profileRepo.getSectionToken.mockResolvedValue(null);
  profileRepo.touchSection.mockResolvedValue(T2);
  repo.getStatutory.mockResolvedValue(null);
  repo.getStatutoryField.mockResolvedValue(null);
  repo.findStatutoryHashOwner.mockResolvedValue(null);
  repo.updateStatutory.mockResolvedValue(1);
});

// ---------- get ----------

authorizationCases({
  name: "statutoryService.get (person 70, term in organization 3 / department 30)",
  right: VIEW,
  call: (actor) => statutoryService.get(actor, 70),
  untouched: noSensitiveReads,
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});

describe("statutoryService.get: one key is not enough (Review Focus 1)", () => {
  for (const [label, actor] of ONE_KEY) {
    it(`${label}: returns { restricted: true } and never reads person_statutory or the token`, async () => {
      await expect(statutoryService.get(actor, 70)).resolves.toEqual({ restricted: true });
      noSensitiveReads();
      expect(profileRepo.getSectionToken).not.toHaveBeenCalled();
      expect(auditService.record).not.toHaveBeenCalled();
    });
  }

  it("the restricted precheck does not audit (no PERMISSION_DENIED row on a page view, ruling R3)", async () => {
    for (const [, actor] of ONE_KEY) await statutoryService.get(actor, 70);
    expect(auditService.recordSafe).not.toHaveBeenCalled();
  });

  it("the profile check runs first: no profile right is FORBIDDEN, not restricted", async () => {
    for (const [, actor] of NO_PROFILE_RIGHT) await expect(statutoryService.get(actor, 70)).rejects.toMatchObject({ code: "FORBIDDEN" });
    noSensitiveReads();
  });

  it("a person with no employment: a scoped sensitive right is restricted, a campus-wide one opens it", async () => {
    profileRepo.getCurrentTerm.mockResolvedValue(null);
    const scoped = makeActor({ permissions: [VIEW], scoped: { [SENSITIVE]: { organizationIds: [3] } }, sensitiveAccess: true });
    await expect(statutoryService.get(scoped, 70)).resolves.toEqual({ restricted: true });
    noSensitiveReads();
    await expect(statutoryService.get(full, 70)).resolves.toMatchObject({ restricted: false });
  });

  it("the sensitive right scoped to the person's organization or department opens it", async () => {
    for (const grant of [{ organizationIds: [3] }, { departmentIds: [30] }]) {
      const actor = makeActor({ permissions: [VIEW], scoped: { [SENSITIVE]: grant }, sensitiveAccess: true });
      await expect(statutoryService.get(actor, 70)).resolves.toMatchObject({ restricted: false });
    }
  });
});

describe("statutoryService.get with both keys", () => {
  it("returns present + last four for each number and the status flags, never a value, a ciphertext or a hash", async () => {
    profileRepo.getSectionToken.mockResolvedValue(T1);
    // Even if a row carried more than the repository selects, nothing but the mapped fields leaves the service.
    repo.getStatutory.mockResolvedValue(statutoryRow({ pan_last4: "234F", pan_enc: "v1:aaa:bbb:ccc", pan_hash: "f".repeat(64), uan_last4: "6789", pf_status: 1, pf_no_last4: "1234" }));
    const result = await statutoryService.get(full, 70);
    expect(result).toEqual({
      restricted: false,
      updatedAt: T1,
      fields: {
        pan: { present: true, last4: "234F" },
        aadhaar: { present: false, last4: null },
        passport: { present: false, last4: null },
        licence: { present: false, last4: null },
        pf: { status: true, present: true, last4: "1234" },
        uan: { present: true, last4: "6789" },
        esi: { status: false, present: false, last4: null },
        nps: { status: false, present: false, last4: null },
        lwf: { status: false, present: false, last4: null },
      },
    });
    const text = JSON.stringify(result);
    expect(text).not.toContain("v1:");
    expect(text).not.toContain("f".repeat(64));
    expect(repo.getStatutoryField).not.toHaveBeenCalled();
  });

  it("reads the token before the data, on the transaction connection, and writes ONE sensitive-read audit row", async () => {
    await statutoryService.get(full, 70);
    expect(profileRepo.getSectionToken).toHaveBeenCalledWith(70, "STATUTORY", TX);
    expect(repo.getStatutory).toHaveBeenCalledWith(70, TX);
    expect(profileRepo.getSectionToken.mock.invocationCallOrder[0]).toBeLessThan(repo.getStatutory.mock.invocationCallOrder[0]);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "SENSITIVE_READ", entityType: "person_statutory", entityId: 70, summary: "Viewed sensitive data (statutory)", actorUserId: 10 }),
      TX,
    );
  });

  it("an empty section (no row yet) is all absent", async () => {
    const result = await statutoryService.get(full, 70);
    expect(result.updatedAt).toBeNull();
    expect(result.fields.pan).toEqual({ present: false, last4: null });
    expect(result.fields.lwf).toEqual({ status: false, present: false, last4: null });
  });

  it("a missing encryption key does not break get(): it never decrypts", async () => {
    delete process.env.PROFILE_ENCRYPTION_KEY;
    repo.getStatutory.mockResolvedValue(statutoryRow({ pan_last4: "234F" }));
    await expect(statutoryService.get(full, 70)).resolves.toMatchObject({ restricted: false, fields: { pan: { present: true, last4: "234F" } } });
  });
});

// ---------- reveal ----------

describe("statutoryService.reveal", () => {
  it("refuses an unknown field before any transaction or read", async () => {
    for (const bad of ["pan_hash", "pan_enc", "full_name", "PAN", "", null, undefined, ["pan"]]) {
      await expect(statutoryService.reveal(full, 70, bad)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    }
    expect(withTransaction).not.toHaveBeenCalled();
    noSensitiveReads();
  });

  it("every reveal counts against the per-user PROFILE_REVEAL limit, before anything is read", async () => {
    repo.getStatutoryField.mockResolvedValue(encryptValue(PAN));
    await statutoryService.reveal(full, 70, "pan");
    expect(enforceRateLimit).toHaveBeenCalledWith("PROFILE_REVEAL", String(full.id), { ip: "10.0.0.2" });
  });

  it("past the limit the reveal is refused with RATE_LIMITED: nothing is read and no audit row is written", async () => {
    enforceRateLimit.mockRejectedValueOnce(Object.assign(new Error("limited"), { code: "RATE_LIMITED", status: 429 }));
    await expect(statutoryService.reveal(full, 70, "pan")).rejects.toMatchObject({ code: "RATE_LIMITED" });
    noSensitiveReads();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("a caller without the keys is refused before the limit is counted", async () => {
    await expect(statutoryService.reveal(makeActor({ permissions: [VIEW] }), 70, "pan")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(enforceRateLimit).not.toHaveBeenCalled();
  });

  it("returns the decrypted value of the one column asked for, and audits the field kind (never the value)", async () => {
    repo.getStatutoryField.mockResolvedValue(encryptValue(PAN));
    await expect(statutoryService.reveal(full, 70, "pan")).resolves.toEqual({ value: PAN });
    expect(repo.getStatutoryField).toHaveBeenCalledWith(70, "pan_enc", TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditArg()).toMatchObject({ eventType: "SENSITIVE_READ", entityType: "person_statutory", entityId: 70, summary: "Viewed sensitive data (statutory:pan)" });
    expect(auditText()).not.toContain(PAN);
  });

  it("maps each field to its own encrypted column", async () => {
    const columns = { pan: "pan_enc", aadhaar: "aadhaar_enc", passport: "passport_enc", licence: "licence_enc", pf_no: "pf_no_enc", uan: "uan_enc", esi_no: "esi_no_enc", nps_no: "nps_no_enc", lwf_no: "lwf_no_enc" };
    repo.getStatutoryField.mockResolvedValue(encryptValue("X1"));
    for (const [field, column] of Object.entries(columns)) {
      await statutoryService.reveal(full, 70, field);
      expect(repo.getStatutoryField).toHaveBeenLastCalledWith(70, column, TX);
      expect(auditService.record.mock.lastCall[0].summary).toBe(`Viewed sensitive data (statutory:${field})`);
    }
  });

  it("each reveal writes its own audit row (Review Focus 5)", async () => {
    repo.getStatutoryField.mockResolvedValue(encryptValue(AADHAAR));
    await statutoryService.reveal(full, 70, "aadhaar");
    await statutoryService.reveal(full, 70, "aadhaar");
    expect(auditService.record).toHaveBeenCalledTimes(2);
  });

  it("nothing stored: NOT_FOUND, no read row, and the failure is recorded OUTSIDE the transaction (recordSafe) naming the field kind only", async () => {
    await expect(statutoryService.reveal(full, 70, "passport")).rejects.toMatchObject({ code: "NOT_FOUND", message: "Nothing is recorded for this field." });
    expect(auditService.record).not.toHaveBeenCalled();
    expect(auditService.recordSafe).toHaveBeenCalledTimes(1);
    expect(auditService.recordSafe).toHaveBeenCalledWith({
      actorUserId: 10, campusId: 1, ipAddress: "10.0.0.2", eventType: "SENSITIVE_READ_FAILED", entityType: "person_statutory", entityId: 70,
      summary: "Reveal failed (statutory:passport: nothing recorded)",
    });
    expect(auditService.recordSafe.mock.calls[0]).toHaveLength(1); // no transaction connection: a rollback cannot erase it
  });

  it("a failed decrypt is recorded outside the transaction, naming the field kind only (no value, no ciphertext)", async () => {
    const stored = encryptValue(PAN, OTHER_ENV);
    repo.getStatutoryField.mockResolvedValue(stored);
    await expect(statutoryService.reveal(full, 70, "pan")).rejects.toMatchObject({ code: "PROFILE_CRYPTO" });
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "SENSITIVE_READ_FAILED", entityType: "person_statutory", entityId: 70, summary: "Reveal failed (statutory:pan: could not be decrypted)" }));
    expect(auditService.recordSafe.mock.calls[0]).toHaveLength(1);
    for (const secret of [PAN, stored, stored.split(":")[3]]) expect(auditText()).not.toContain(secret);
  });

  it("the sensitive right held only for another organization / department: the scope denial is audited (recordSafe), with no value", async () => {
    for (const [, actor] of [ONE_KEY[2], ONE_KEY[3]]) {
      vi.clearAllMocks();
      await expect(statutoryService.reveal(actor, 70, "pan")).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(auditService.recordSafe).toHaveBeenCalledTimes(1);
      expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PERMISSION_DENIED", entityType: "person_statutory", entityId: 70, summary: "Denied HR.SENSITIVE.VIEW (the person is outside the user's scope)" }));
      await expect(statutoryService.save(actor, 70, { pan: PAN, expectedUpdatedAt: null })).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(auditService.recordSafe).toHaveBeenCalledTimes(2);
      expect(auditText()).not.toContain(PAN);
      noSensitiveReads();
    }
  });

  it("a failed decrypt (other key / tampered value) is the generic PROFILE_CRYPTO error: no value, no partial data, no audit row", async () => {
    const foreign = encryptValue(PAN, OTHER_ENV);
    for (const stored of [foreign, `${foreign.slice(0, -2)}AA`, "v2:a:b:c"]) {
      repo.getStatutoryField.mockResolvedValue(stored);
      const error = await statutoryService.reveal(full, 70, "pan").catch((caught) => caught);
      expect(error).toMatchObject({ code: "PROFILE_CRYPTO", status: 500, message: "Profile encryption is not available." });
      expect(errorText(error)).not.toContain(PAN);
      expect(errorText(error)).not.toContain(stored);
    }
    expect(auditService.record).not.toHaveBeenCalled();
  });

  for (const [label, actor] of [...ONE_KEY, ...NO_PROFILE_RIGHT]) {
    it(`refused (FORBIDDEN) when ${label}; nothing is read`, async () => {
      repo.getStatutoryField.mockResolvedValue(encryptValue(PAN));
      await expect(statutoryService.reveal(actor, 70, "pan")).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
      noSensitiveReads();
      expect(auditService.record).not.toHaveBeenCalled();
    });
  }

  it("the switch off is an AUDITED denial on the reveal path (requireSensitive)", async () => {
    await expect(statutoryService.reveal(ONE_KEY[0][1], 70, "pan")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PERMISSION_DENIED", summary: expect.stringContaining("HR.SENSITIVE.VIEW") }));
  });

  // A null actor fails at the FIRST gate: requireProfileAccess -> requireScope(null, ...) reads `user.activeCampusId` for its default
  // campus and throws a TypeError before any repository call. Asserting the gate (no getPerson) means a TypeError thrown later,
  // after a read, could not pass this test. (A signed-out caller never reaches a service: the action calls requireUserOrThrow first.)
  it("refuses a caller with no session at the first gate, before any read", async () => {
    await expect(statutoryService.reveal(null, 70, "pan")).rejects.toThrow(new TypeError("Cannot read properties of null (reading 'activeCampusId')"));
    expect(profileRepo.getPerson).not.toHaveBeenCalled();
    noSensitiveReads();
  });
});

// ---------- save ----------

describe("statutoryService.save: authorization (Review Focus 1)", () => {
  const refusedActors = [...ONE_KEY, ...NO_PROFILE_RIGHT, ["HR.PROFILE.VIEW but not HR.PROFILE.EDIT", viewOnly]];
  for (const [label, actor] of refusedActors) {
    it(`refused (FORBIDDEN) when ${label}: no lock, no read, no write, no audit row`, async () => {
      await expect(statutoryService.save(actor, 70, { pan: PAN, expectedUpdatedAt: null })).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
      noSensitiveReads();
      expect(profileRepo.lockPerson).not.toHaveBeenCalled();
      noWrites();
    });
  }

  it("refuses a caller with no session at the first gate, touching nothing", async () => {
    await expect(statutoryService.save(null, 70, { pan: PAN, expectedUpdatedAt: null })).rejects.toThrow(new TypeError("Cannot read properties of null (reading 'activeCampusId')"));
    expect(profileRepo.getPerson).not.toHaveBeenCalled();
    expect(profileRepo.lockPerson).not.toHaveBeenCalled();
    noSensitiveReads();
    noWrites();
  });

  it("allowed with the sensitive right scoped to the person's organization", async () => {
    const actor = makeActor({ permissions: [VIEW, EDIT], scoped: { [SENSITIVE]: { organizationIds: [3] } }, sensitiveAccess: true });
    await expect(statutoryService.save(actor, 70, { pan: PAN, expectedUpdatedAt: null })).resolves.toEqual({ updatedAt: T2 });
  });

  it("order: profile access, sensitive gate, person lock, token, duplicate check, token move, write, audit", async () => {
    await statutoryService.save(full, 70, { pan: PAN, expectedUpdatedAt: null });
    const order = (fn) => fn.mock.invocationCallOrder[0];
    expect(order(profileRepo.getCurrentTerm)).toBeLessThan(order(profileRepo.lockPerson));
    expect(order(profileRepo.lockPerson)).toBeLessThan(order(profileRepo.getSectionToken));
    expect(order(profileRepo.getSectionToken)).toBeLessThan(order(repo.findStatutoryHashOwner));
    expect(order(repo.findStatutoryHashOwner)).toBeLessThan(order(profileRepo.touchSection));
    expect(order(profileRepo.touchSection)).toBeLessThan(order(repo.insertStatutory));
    expect(order(repo.insertStatutory)).toBeLessThan(order(auditService.record));
    expect(profileRepo.lockPerson).toHaveBeenCalledWith(70, TX);
    expect(profileRepo.touchSection).toHaveBeenCalledWith(70, "STATUTORY", null, TX, 10);
  });
});

describe("statutoryService.save: encryption and keep / clear / replace", () => {
  it("replace: stores an encrypted v1 value, the last four and (PAN / Aadhaar) the hash; never the plain value", async () => {
    await statutoryService.save(full, 70, { pan: "abcde 1234 f", aadhaar: "2345 6789 0123", passport: PASSPORT, expectedUpdatedAt: null });
    const columns = columnsArg();
    expect(repo.insertStatutory).toHaveBeenCalledWith(70, expect.any(Object), 10, TX);
    expect(repo.updateStatutory).not.toHaveBeenCalled();
    expect(columns.pan_enc).toMatch(/^v1:/);
    expect(columns.pan_last4).toBe("234F");
    expect(columns.pan_hash).toBe(hashValue(PAN, undefined, "pan"));
    expect(columns.aadhaar_enc).toMatch(/^v1:/);
    expect(columns.aadhaar_last4).toBe("0123");
    expect(columns.aadhaar_hash).toBe(hashValue(AADHAAR, undefined, "aadhaar"));
    expect(columns.passport_enc).toMatch(/^v1:/);
    expect(columns.passport_last4).toBe("4567");
    expect(columns).not.toHaveProperty("passport_hash");
    const text = JSON.stringify(columns);
    for (const plain of [PAN, AADHAAR, PASSPORT]) expect(text).not.toContain(plain);
  });

  it("keep: a field left out is not written at all", async () => {
    repo.getStatutory.mockResolvedValue(statutoryRow({ pan_last4: "234F" }));
    profileRepo.getSectionToken.mockResolvedValue(T1);
    await statutoryService.save(full, 70, { uan: "100123456789", expectedUpdatedAt: T1 });
    expect(Object.keys(columnsArg()).sort()).toEqual(["uan_enc", "uan_last4"]);
    expect(repo.findStatutoryHashOwner).not.toHaveBeenCalled();
  });

  it("clear: an empty string sets the encrypted value, the last four and the hash to NULL (nothing is encrypted or hashed)", async () => {
    repo.getStatutory.mockResolvedValue(statutoryRow({ pan_last4: "234F", aadhaar_last4: "0123" }));
    profileRepo.getSectionToken.mockResolvedValue(T1);
    await statutoryService.save(full, 70, { pan: "", aadhaar: "   ", expectedUpdatedAt: T1 });
    expect(columnsArg()).toEqual({ pan_enc: null, pan_last4: null, pan_hash: null, aadhaar_enc: null, aadhaar_last4: null, aadhaar_hash: null });
    expect(repo.findStatutoryHashOwner).not.toHaveBeenCalled();
    expect(auditArg().newValues).toEqual({ changed: ["pan", "aadhaar"], masked: { pan: null, aadhaar: null }, status: {} });
    expect(auditArg().oldValues).toEqual({ masked: { pan: "••••234F", aadhaar: "••••0123" }, status: {} });
  });

  it("a blank for a field with nothing stored is no change: never encrypted, never hashed (no false duplicate), nothing written", async () => {
    // If a blank were hashed, every blank would collide with this "owner".
    repo.findStatutoryHashOwner.mockResolvedValue(71);
    profileRepo.getSectionToken.mockResolvedValue(T1);
    const blanks = { pan: "", aadhaar: "", passport: "", licence: "", pfNo: "", uan: "", esiNo: "", npsNo: "", lwfNo: "", expectedUpdatedAt: T1 };
    await expect(statutoryService.save(full, 70, blanks)).resolves.toEqual({ updatedAt: T1 });
    expect(repo.findStatutoryHashOwner).not.toHaveBeenCalled();
    noWrites();
  });

  it("status flags are plain 0 / 1 and only written when they change", async () => {
    repo.getStatutory.mockResolvedValue(statutoryRow({ pf_status: 1 }));
    profileRepo.getSectionToken.mockResolvedValue(T1);
    await statutoryService.save(full, 70, { pfStatus: true, esiStatus: true, expectedUpdatedAt: T1 });
    expect(columnsArg()).toEqual({ esi_status: 1 });
    expect(auditArg().newValues).toEqual({ changed: ["esiStatus"], masked: {}, status: { esiStatus: true } });
    expect(auditArg().oldValues).toEqual({ masked: {}, status: { esiStatus: false } });
  });

  it("the audit row: CREATE on a first save, the changed field NAMES and masked last four old -> new only (ruling R4)", async () => {
    await statutoryService.save(full, 70, { pan: PAN, passport: PASSPORT, pfStatus: true, pfNo: "KR/KCH/12345", expectedUpdatedAt: null });
    const entry = auditArg();
    expect(entry).toMatchObject({ eventType: "CREATE", entityType: "person_statutory", entityId: 70, actorUserId: 10, campusId: 1, ipAddress: "10.0.0.2" });
    expect(entry.newValues.changed).toEqual(["pan", "passport", "pfNo", "pfStatus"]);
    expect(entry.newValues.masked).toEqual({ pan: "••••234F", passport: "••••4567", pfNo: "••••2345" });
    expect(entry.oldValues.masked).toEqual({ pan: null, passport: null, pfNo: null });
    // auditService.strip drops TOP-LEVEL keys like "passport" or "*hash": none may sit at the top level.
    for (const values of [entry.newValues, entry.oldValues]) {
      for (const key of Object.keys(values)) expect(key).not.toMatch(/pass(word)?|token|secret|hash|authorization|cookie/i);
    }
    expect(auditService.record).toHaveBeenCalledWith(expect.any(Object), TX);
  });

  it("an UPDATE replaces the masked old value with the masked new one", async () => {
    repo.getStatutory.mockResolvedValue(statutoryRow({ pan_last4: "999Z" }));
    profileRepo.getSectionToken.mockResolvedValue(T1);
    await statutoryService.save(full, 70, { pan: PAN, expectedUpdatedAt: T1 });
    expect(auditArg()).toMatchObject({ eventType: "UPDATE", oldValues: { masked: { pan: "••••999Z" } }, newValues: { changed: ["pan"], masked: { pan: "••••234F" } } });
  });

  it("no plain value, ciphertext or hash in any audit row (Review Focus 2)", async () => {
    await statutoryService.save(full, 70, { pan: PAN, aadhaar: AADHAAR, passport: PASSPORT, expectedUpdatedAt: null });
    const columns = columnsArg();
    const text = auditText();
    for (const secret of [PAN, AADHAAR, PASSPORT, "2345 6789", columns.pan_enc, columns.aadhaar_enc, columns.passport_enc, columns.pan_hash, columns.aadhaar_hash]) {
      expect(text).not.toContain(secret);
    }
  });

  it("a missing or malformed key fails closed: PROFILE_CRYPTO, nothing written, nothing in plain text", async () => {
    for (const key of [undefined, "short", Buffer.alloc(31, 1).toString("base64")]) {
      vi.clearAllMocks();
      if (key === undefined) delete process.env.PROFILE_ENCRYPTION_KEY;
      else process.env.PROFILE_ENCRYPTION_KEY = key;
      const error = await statutoryService.save(full, 70, { passport: PASSPORT, expectedUpdatedAt: null }).catch((caught) => caught);
      expect(error).toMatchObject({ code: "PROFILE_CRYPTO" });
      expect(errorText(error)).not.toContain(PASSPORT);
      noWrites();
    }
  });

  it("a bad format is refused before any transaction, and the error carries no value (Review Focus 2)", async () => {
    const error = await statutoryService.save(full, 70, { pan: "ABCDE12345", aadhaar: "0123 4567 8901", expectedUpdatedAt: null }).catch((caught) => caught);
    expect(error).toMatchObject({ name: "ZodError" });
    for (const secret of ["ABCDE12345", "0123 4567 8901", "012345678901"]) expect(errorText(error)).not.toContain(secret);
    expect(withTransaction).not.toHaveBeenCalled();
    noWrites();
  });
});

describe("statutoryService.save: duplicates (Review Focus 4)", () => {
  // A tiny stand-in for the UNIQUE hash columns: hash -> person.
  let owners;
  beforeEach(() => {
    owners = new Map();
    repo.findStatutoryHashOwner.mockImplementation(async (_kind, hash, personId) => {
      const owner = owners.get(hash);
      return owner !== undefined && owner !== personId ? owner : null;
    });
  });

  it("the same PAN with different spacing / case on another person is refused with a message naming no value and no person", async () => {
    owners.set(hashValue(PAN, undefined, "pan"), 71);
    for (const variant of [PAN, "abcde1234f", " ABCDE 1234 F ", "abcde-1234-f"]) {
      const error = await statutoryService.save(full, 70, { pan: variant, expectedUpdatedAt: null }).catch((caught) => caught);
      expect(error).toMatchObject({ code: "CONFLICT", status: 409, message: DUPLICATE });
      expect(errorText(error)).not.toContain("ABCDE");
      expect(errorText(error)).not.toContain("71");
    }
    expect(repo.findStatutoryHashOwner).toHaveBeenCalledWith("pan", hashValue(PAN, undefined, "pan"), 70, TX);
    noWrites();
    expect(auditText()).not.toContain("ABCDE");
  });

  it("the same Aadhaar (with spaces) on another person is refused", async () => {
    owners.set(hashValue(AADHAAR, undefined, "aadhaar"), 72);
    await expect(statutoryService.save(full, 70, { aadhaar: "2345 6789 0123", expectedUpdatedAt: null })).rejects.toMatchObject({ code: "CONFLICT", message: DUPLICATE });
    noWrites();
  });

  it("a refused duplicate is audited OUTSIDE the transaction (recordSafe): the field kind only, no number, no hash, no other person", async () => {
    const hash = hashValue(AADHAAR, undefined, "aadhaar");
    owners.set(hash, 72);
    await expect(statutoryService.save(full, 70, { pan: PAN, aadhaar: "2345 6789 0123", expectedUpdatedAt: null })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(auditService.recordSafe).toHaveBeenCalledTimes(1);
    expect(auditService.recordSafe).toHaveBeenCalledWith({
      actorUserId: 10, campusId: 1, ipAddress: "10.0.0.2", eventType: "PERMISSION_DENIED", entityType: "person_statutory", entityId: 70,
      summary: "Refused duplicate statutory number (aadhaar)", newValues: { refused: ["aadhaar"] },
    });
    expect(auditService.recordSafe.mock.calls[0]).toHaveLength(1);
    const text = auditText();
    for (const secret of [PAN, AADHAAR, "2345 6789 0123", hash, hashValue(PAN, undefined, "pan"), "72"]) expect(text).not.toContain(secret);
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("the same person re-saving their own number is fine", async () => {
    owners.set(hashValue(PAN, undefined, "pan"), 70);
    repo.getStatutory.mockResolvedValue(statutoryRow({ pan_last4: "234F" }));
    profileRepo.getSectionToken.mockResolvedValue(T1);
    await expect(statutoryService.save(full, 70, { pan: "abcde1234f", expectedUpdatedAt: T1 })).resolves.toEqual({ updatedAt: T2 });
    expect(columnsArg().pan_hash).toBe(hashValue(PAN, undefined, "pan"));
  });

  it("a race lost on the UNIQUE index (ER_DUP_ENTRY on the INSERT of a new row) is the same conflict, without the value", async () => {
    repo.insertStatutory.mockRejectedValue(Object.assign(new Error(`Duplicate entry '${hashValue(PAN, undefined, "pan")}' for key 'uk_person_statutory_pan_hash'`), { code: "ER_DUP_ENTRY" }));
    const error = await statutoryService.save(full, 70, { pan: PAN, expectedUpdatedAt: null }).catch((caught) => caught);
    expect(error).toMatchObject({ code: "CONFLICT", message: DUPLICATE });
    expect(errorText(error)).not.toContain(hashValue(PAN, undefined, "pan"));
    expect(auditService.record).not.toHaveBeenCalled();
    // The refusal is recorded outside the transaction, naming the kind from the KEY NAME of the MySQL message, never its value.
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PERMISSION_DENIED", summary: "Refused duplicate statutory number (pan)", newValues: { refused: ["pan"] } }));
    expect(auditText()).not.toContain(hashValue(PAN, undefined, "pan"));
    expect(auditText()).not.toContain(PAN);
  });

  it("a race lost on the UNIQUE index on the UPDATE of an existing row is the same conflict", async () => {
    repo.getStatutory.mockResolvedValue(statutoryRow({ uan_last4: "6789" }));
    profileRepo.getSectionToken.mockResolvedValue(T1);
    repo.updateStatutory.mockRejectedValue(Object.assign(new Error("Duplicate entry"), { code: "ER_DUP_ENTRY" }));
    await expect(statutoryService.save(full, 70, { pan: PAN, expectedUpdatedAt: T1 })).rejects.toMatchObject({ code: "CONFLICT", message: DUPLICATE });
    expect(repo.insertStatutory).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
    // No key name in the message: the hashed kinds this save writes are named instead.
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ summary: "Refused duplicate statutory number (pan)" }));
  });
});

describe("statutoryService.save: INSERT vs UPDATE follows whether the person's row exists, never the token", () => {
  it("no row yet: a plain INSERT, even when the section token already exists", async () => {
    profileRepo.getSectionToken.mockResolvedValue(T1); // e.g. the token was saved, the row never written
    await statutoryService.save(full, 70, { pfStatus: true, expectedUpdatedAt: T1 });
    expect(repo.insertStatutory).toHaveBeenCalledWith(70, { pf_status: 1 }, 10, TX);
    expect(repo.updateStatutory).not.toHaveBeenCalled();
  });

  it("a row exists: an UPDATE of that person's row, even on a first save of the section (token null)", async () => {
    repo.getStatutory.mockResolvedValue(statutoryRow());
    await statutoryService.save(full, 70, { pfStatus: true, expectedUpdatedAt: null });
    expect(repo.updateStatutory).toHaveBeenCalledWith(70, { pf_status: 1 }, 10, TX);
    expect(repo.insertStatutory).not.toHaveBeenCalled();
    expect(auditArg()).toMatchObject({ eventType: "CREATE" }); // the audit event still follows the section token
  });

  it("an UPDATE that matches no row (the row vanished) is a stale conflict with no audit row", async () => {
    repo.getStatutory.mockResolvedValue(statutoryRow());
    repo.updateStatutory.mockResolvedValue(0);
    await expect(statutoryService.save(full, 70, { pfStatus: true, expectedUpdatedAt: null })).rejects.toMatchObject({ code: "CONFLICT", message: "This section was changed by someone else. Reload and try again." });
    expect(auditService.record).not.toHaveBeenCalled();
  });
});

describe("statutoryService.save: the optimistic lock (Review Focus 5)", () => {
  it("a stale token is refused: no write, no audit row", async () => {
    profileRepo.getSectionToken.mockResolvedValue(T2);
    await expect(statutoryService.save(full, 70, { pan: PAN, expectedUpdatedAt: T1 })).rejects.toMatchObject({ code: "CONFLICT", status: 409, message: "This section was changed by someone else. Reload and try again." });
    expect(profileRepo.getSectionToken).toHaveBeenCalledWith(70, "STATUTORY", TX);
    expect(repo.findStatutoryHashOwner).not.toHaveBeenCalled();
    noWrites();
  });

  it("a first save when someone already saved the section is refused", async () => {
    profileRepo.getSectionToken.mockResolvedValue(T1);
    await expect(statutoryService.save(full, 70, { pan: PAN, expectedUpdatedAt: null })).rejects.toMatchObject({ code: "CONFLICT" });
    noWrites();
  });

  it("a later save moves the token from the loaded one and returns the new one", async () => {
    profileRepo.getSectionToken.mockResolvedValue(T1);
    await expect(statutoryService.save(full, 70, { pan: PAN, expectedUpdatedAt: T1 })).resolves.toEqual({ updatedAt: T2 });
    expect(profileRepo.touchSection).toHaveBeenCalledWith(70, "STATUTORY", T1, TX, 10);
  });

  it("a race lost inside touchSection writes no data and no audit row", async () => {
    profileRepo.touchSection.mockRejectedValue(Object.assign(new Error("stale"), { code: "CONFLICT", status: 409 }));
    await expect(statutoryService.save(full, 70, { pan: PAN, expectedUpdatedAt: null })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(repo.insertStatutory).not.toHaveBeenCalled();
    expect(repo.updateStatutory).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  for (const code of ["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"]) {
    it(`${code} is the same conflict as a stale token`, async () => {
      profileRepo.touchSection.mockRejectedValue(Object.assign(new Error("lock"), { code }));
      await expect(statutoryService.save(full, 70, { pan: PAN, expectedUpdatedAt: null })).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
    });
  }

  it("refuses a person id that is not a positive whole number before any transaction", async () => {
    for (const bad of ["5abc", 0, -1, 1.5, "", null]) await expect(statutoryService.save(full, bad, { expectedUpdatedAt: null })).rejects.toMatchObject({ name: "ZodError" });
    expect(withTransaction).not.toHaveBeenCalled();
  });
});

// ---------- the repository SQL (the real module, with a fake connection) ----------

const real = await vi.importActual("@/features/profile/repositories/sensitiveRepository");

describe("sensitiveRepository SQL", () => {
  const fakeConn = (rows = []) => ({ execute: vi.fn(async () => [rows]) });

  it("the section reads never select an encrypted column or a hash", async () => {
    const conn = fakeConn();
    await real.getStatutory(70, conn);
    await real.getBank(70, conn);
    for (const [sql] of conn.execute.mock.calls) {
      expect(sql).not.toContain("_enc");
      expect(sql).not.toContain("_hash");
    }
  });

  it("getStatutoryField reads one whitelisted encrypted column only", async () => {
    const conn = fakeConn([{ value: "v1:x" }]);
    await expect(real.getStatutoryField(70, "pan_enc", conn)).resolves.toBe("v1:x");
    expect(conn.execute.mock.calls[0][0]).toBe("SELECT pan_enc AS value FROM person_statutory WHERE person_id = ? LIMIT 1");
    for (const bad of ["pan_hash", "pan_last4", "full_name", "pan_enc; DROP TABLE persons"]) await expect(real.getStatutoryField(70, bad, conn)).rejects.toThrow();
    expect(conn.execute).toHaveBeenCalledTimes(1);
  });

  it("findStatutoryHashOwner excludes the person and knows only PAN and Aadhaar", async () => {
    const conn = fakeConn([{ person_id: 71 }]);
    await expect(real.findStatutoryHashOwner("aadhaar", "h", 70, conn)).resolves.toBe(71);
    expect(conn.execute).toHaveBeenCalledWith("SELECT person_id FROM person_statutory WHERE aadhaar_hash = ? AND person_id <> ? LIMIT 1", ["h", 70]);
    await expect(real.findStatutoryHashOwner("passport", "h", 70, conn)).rejects.toThrow();
  });

  it("insertStatutory is a PLAIN INSERT with the person id: no ON DUPLICATE KEY UPDATE (a hash collision must raise, never update another row)", async () => {
    const conn = fakeConn();
    await real.insertStatutory(70, { pan_enc: "v1:a", pan_last4: "234F", pf_status: 1 }, 10, conn);
    const [sql, params] = conn.execute.mock.calls[0];
    expect(sql).toBe("INSERT INTO person_statutory (person_id, pan_enc, pan_last4, pf_status, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?)");
    expect(sql).not.toMatch(/DUPLICATE/i);
    expect(params).toEqual([70, "v1:a", "234F", 1, 10, 10]);
  });

  it("updateStatutory changes only the given columns of THIS person's row, sets updated_by, and returns the rows matched", async () => {
    const conn = { execute: vi.fn(async () => [{ affectedRows: 1 }]) };
    await expect(real.updateStatutory(70, { aadhaar_enc: null, aadhaar_last4: null, aadhaar_hash: null }, 10, conn)).resolves.toBe(1);
    const [sql, params] = conn.execute.mock.calls[0];
    expect(sql).toBe("UPDATE person_statutory SET aadhaar_enc = ?, aadhaar_last4 = ?, aadhaar_hash = ?, updated_by = ? WHERE person_id = ?");
    expect(params).toEqual([null, null, null, 10, 70]);
    const none = { execute: vi.fn(async () => [{ affectedRows: 0 }]) };
    await expect(real.updateStatutory(70, { pf_status: 1 }, 10, none)).resolves.toBe(0);
  });

  it("the statutory writes refuse any column outside the whitelist (no caller-controlled name reaches SQL), and an empty change", async () => {
    const conn = fakeConn();
    for (const write of [real.insertStatutory, real.updateStatutory]) {
      for (const bad of [{ full_name: "x" }, { person_id: 71 }, { created_by: 1 }, { "pan_enc = NULL, pan_hash": "x" }, {}]) {
        await expect(write(70, bad, 10, conn)).rejects.toThrow();
      }
    }
    await expect(real.upsertBank(70, { pan_enc: "v1:a" }, 10, conn)).rejects.toThrow();
    expect(conn.execute).not.toHaveBeenCalled();
    expect(real.upsertStatutory).toBeUndefined();
  });
});
