import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/services/sequenceService", () => ({ sequenceService: { nextNumber: vi.fn() } }));
vi.mock("@/features/numbering-series/repositories/numberingRepository", () => ({
  listPrefixes: vi.fn(),
  getPrefix: vi.fn(),
  listLastNumbers: vi.fn(),
  upsertPrefix: vi.fn(),
}));

const repo = await import("@/features/numbering-series/repositories/numberingRepository");
const { sequenceService } = await import("@/services/sequenceService");
const { auditService } = await import("@/services/auditService");
const { numberingService } = await import("@/features/numbering-series/services/numberingService");
const { NUMBERING_SERIES, formatNumber } = await import("@/features/numbering-series/constants/numbering-series");
const { updatePrefixSchema } = await import("@/features/numbering-series/validations/numbering-validation");

const admin = makeActor({ permissions: ["CLINIC.NUMBERING.ACCESS", "CLINIC.NUMBERING.VIEW", "CLINIC.NUMBERING.EDIT"] });

beforeEach(() => {
  vi.clearAllMocks();
  repo.listPrefixes.mockResolvedValue([{ document_type: "PATIENT_UHID", prefix: "AB" }]);
  repo.listLastNumbers.mockResolvedValue([{ document_type: "PATIENT_UHID", last_number: 41 }]);
  repo.getPrefix.mockResolvedValue("AB");
  sequenceService.nextNumber.mockResolvedValue(42);
});

authorizationCases({
  name: "numberingService.list",
  right: "CLINIC.NUMBERING.VIEW",
  call: (actor) => numberingService.list(actor),
  untouched: () => expect(repo.listPrefixes).not.toHaveBeenCalled(),
});
authorizationCases({
  name: "numberingService.updatePrefix",
  right: "CLINIC.NUMBERING.EDIT",
  call: (actor) => numberingService.updatePrefix(actor, "PATIENT_UHID", { prefix: "XY" }),
  untouched: () => expect(repo.upsertPrefix).not.toHaveBeenCalled(),
});

describe("prefix validation", () => {
  it("takes 1 or 2 letters and upper-cases them", () => {
    expect(updatePrefixSchema.parse({ prefix: "u" })).toEqual({ prefix: "U" });
    expect(updatePrefixSchema.parse({ prefix: " ab " })).toEqual({ prefix: "AB" });
  });

  it("refuses 3 letters, digits, symbols and a blank", () => {
    for (const prefix of ["ABC", "A1", "1", "A-", "", "  "]) expect(updatePrefixSchema.safeParse({ prefix }).success, JSON.stringify(prefix)).toBe(false);
  });
});

describe("numberingService.list", () => {
  it("shows the saved prefix, the last number and the next one, and the default where nothing is saved", async () => {
    const items = await numberingService.list(admin);
    expect(items.map((s) => s.documentType)).toEqual(Object.keys(NUMBERING_SERIES));
    expect(items[0]).toMatchObject({ documentType: "PATIENT_UHID", prefix: "AB", isDefault: false, lastIssued: "AB0000041", nextNumber: "AB0000042" });
    expect(items.find((s) => s.documentType === "OP_VISIT")).toMatchObject({ prefix: "OP", isDefault: true, lastIssued: null, nextNumber: "OP0000001" });
  });
});

describe("numberingService.updatePrefix", () => {
  it("saves the new prefix and audits the old and the new one", async () => {
    await numberingService.updatePrefix(admin, "PATIENT_UHID", { prefix: "xy" });
    expect(repo.upsertPrefix).toHaveBeenCalledWith({ campusId: 1, documentType: "PATIENT_UHID", prefix: "XY", userId: admin.id }, TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "NUMBERING_PREFIX_CHANGED", oldValues: { documentType: "PATIENT_UHID", prefix: "AB" }, newValues: { documentType: "PATIENT_UHID", prefix: "XY" } }),
      TX,
    );
  });

  it("writes nothing when the prefix did not change", async () => {
    await numberingService.updatePrefix(admin, "PATIENT_UHID", { prefix: "ab" });
    expect(repo.upsertPrefix).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses a series that does not exist", async () => {
    await expect(numberingService.updatePrefix(admin, "USERS", { prefix: "XY" })).rejects.toMatchObject({ code: "NUMBERING_NOT_FOUND" });
    expect(repo.upsertPrefix).not.toHaveBeenCalled();
  });
});

describe("numberingService.issue", () => {
  it("takes the next number from the counter inside the caller's transaction and puts the current prefix in front", async () => {
    const result = await numberingService.issue(TX, { campusId: 1, documentType: "PATIENT_UHID" });
    expect(sequenceService.nextNumber).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "PATIENT_UHID" });
    expect(result).toEqual({ number: 42, prefix: "AB", formatted: "AB0000042" });
  });

  it("uses the built-in prefix until one is saved", async () => {
    repo.getPrefix.mockResolvedValue(null);
    expect((await numberingService.issue(TX, { campusId: 1, documentType: "PATIENT_UHID" })).formatted).toBe("UH0000042");
  });

  it("refuses an unknown series", async () => {
    await expect(numberingService.issue(TX, { campusId: 1, documentType: "NOPE" })).rejects.toThrow("Unknown number series");
  });
});

describe("formatNumber", () => {
  it("pads to the width and grows past it", () => {
    expect(formatNumber(NUMBERING_SERIES.PATIENT_UHID, "UH", 1)).toBe("UH0000001");
    expect(formatNumber(NUMBERING_SERIES.PATIENT_UHID, "UH", 12345678)).toBe("UH12345678");
  });
});
