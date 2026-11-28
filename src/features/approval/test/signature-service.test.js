import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/file/services/fileService", () => ({ fileService: { claim: vi.fn(), requestAccess: vi.fn() } }));
vi.mock("@/features/approval/repositories/approverLookupRepository", () => ({ activeUserAtCampus: vi.fn() }));
vi.mock("@/features/approval/repositories/signatureRepository", () => ({ listPeople: vi.fn(), countPeople: vi.fn(), getActive: vi.fn(), deactivateActive: vi.fn(), insert: vi.fn() }));

const lookup = await import("@/features/approval/repositories/approverLookupRepository");
const repo = await import("@/features/approval/repositories/signatureRepository");
const { fileService } = await import("@/features/file/services/fileService");
const { signatureService } = await import("@/features/approval/services/signatureService");

const admin = makeActor({ id: 10, permissions: ["APPROVAL_SIGNATURE.ACCESS", "APPROVAL_SIGNATURE.VIEW", "APPROVAL_SIGNATURE.EDIT"] });

beforeEach(() => {
  vi.clearAllMocks();
  lookup.activeUserAtCampus.mockResolvedValue(true);
  repo.insert.mockResolvedValue(8);
  repo.listPeople.mockResolvedValue([]);
  repo.countPeople.mockResolvedValue(0);
});

describe("signatureService.set", () => {
  it("claims the uploaded file, switches the old signature off and adds the new one in one transaction", async () => {
    const result = await signatureService.set(admin, 31, { fileId: 77 });
    expect(fileService.claim).toHaveBeenCalledWith(admin, TX, [77], expect.objectContaining({ fromPurpose: "APPROVAL_SIGNATURE", purpose: "APPROVAL_SIGNATURE" }));
    expect(repo.deactivateActive).toHaveBeenCalledWith(1, 31, TX);
    expect(repo.insert).toHaveBeenCalledWith({ campusId: 1, userId: 31, fileId: 77, createdBy: 10 }, TX);
    expect(result).toEqual({ id: 8 });
  });

  it("refuses a person who is not an active user of the campus", async () => {
    lookup.activeUserAtCampus.mockResolvedValue(false);
    await expect(signatureService.set(admin, 31, { fileId: 77 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(fileService.claim).not.toHaveBeenCalled();
  });
});

describe("signatureService.requestAccess", () => {
  it("opens the current signature through the file engine's one-time link", async () => {
    repo.getActive.mockResolvedValue({ id: 8, stored_file_id: 77 });
    fileService.requestAccess.mockResolvedValue({ token: "tok", mime: "image/png" });
    expect(await signatureService.requestAccess(admin, 31)).toEqual({ url: "/api/files/download/tok", mime: "image/png" });
    expect(fileService.requestAccess).toHaveBeenCalledWith(admin, 77, { mode: "view" });
  });

  it("is not found when the person has no signature", async () => {
    repo.getActive.mockResolvedValue(null);
    await expect(signatureService.requestAccess(admin, 31)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

authorizationCases({
  name: "signatureService.list",
  right: "APPROVAL_SIGNATURE.VIEW",
  call: (a) => signatureService.list(a),
  untouched: () => expect(repo.listPeople).not.toHaveBeenCalled(),
});
authorizationCases({
  name: "signatureService.set",
  right: "APPROVAL_SIGNATURE.EDIT",
  call: (a) => signatureService.set(a, 31, { fileId: 77 }),
  untouched: () => expect(repo.insert).not.toHaveBeenCalled(),
});
