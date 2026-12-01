import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/file/services/fileService", () => ({ fileService: { claim: vi.fn(), describe: vi.fn(async () => []), requestAccess: vi.fn() } }));
vi.mock("@/features/patient/repositories/patientRepository", () => ({ getPatientById: vi.fn() }));
vi.mock("@/features/patient/repositories/patientDocumentRepository", () => ({
  listDocuments: vi.fn(async () => []),
  getForUpdate: vi.fn(),
  getDocument: vi.fn(),
  countActive: vi.fn(async () => 0),
  insertDocument: vi.fn(async () => 11),
  setActive: vi.fn(),
}));

const patients = await import("@/features/patient/repositories/patientRepository");
const documents = await import("@/features/patient/repositories/patientDocumentRepository");
const { fileService } = await import("@/features/file/services/fileService");
const { auditService } = await import("@/services/auditService");
const { patientDocumentService } = await import("@/features/patient/services/patientDocumentService");

const desk = makeActor({ permissions: ["PATIENT.DOCUMENT.VIEW", "PATIENT.DOCUMENT.ADD"] });
const viewer = makeActor({ permissions: ["PATIENT.DOCUMENT.VIEW"] });
const nobody = makeActor({ permissions: [] });
const mine = { id: 5, campusId: Number(desk.activeCampusId) };

beforeEach(() => {
  vi.clearAllMocks();
  patients.getPatientById.mockResolvedValue(mine);
});

describe("patientDocumentService.attach", () => {
  it("claims the uploaded files for the patient, inserts the rows and audits the type, not the title", async () => {
    await patientDocumentService.attach(desk, TX, { id: 5 }, [{ fileId: 9, docType: "ID_PROOF", title: "Aadhaar card" }]);
    expect(fileService.claim).toHaveBeenCalledWith(desk, TX, [9], expect.objectContaining({ fromPurpose: "PATIENT_DOCUMENT", purpose: "PATIENT_DOCUMENT", source: { module: "PATIENT", id: 5 } }));
    expect(documents.insertDocument).toHaveBeenCalledWith(expect.objectContaining({ patientId: 5, fileId: 9, docType: "ID_PROOF" }), TX);
    expect(JSON.stringify(auditService.record.mock.calls)).not.toContain("Aadhaar card");
  });

  it("does nothing without documents, and needs the Add right otherwise", async () => {
    await patientDocumentService.attach(nobody, TX, { id: 5 }, []);
    expect(fileService.claim).not.toHaveBeenCalled();
    await expect(patientDocumentService.attach(viewer, TX, { id: 5 }, [{ fileId: 9, docType: "OTHER" }])).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("refuses more than twenty active documents", async () => {
    documents.countActive.mockResolvedValue(19);
    await expect(patientDocumentService.attach(desk, TX, { id: 5 }, [{ fileId: 1, docType: "OTHER" }, { fileId: 2, docType: "OTHER" }])).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(fileService.claim).not.toHaveBeenCalled();
  });
});

describe("patientDocumentService.list / remove / requestAccess", () => {
  it("lists nothing without the View right and never reads the table", async () => {
    expect(await patientDocumentService.list(nobody, 5)).toEqual({ canView: false, canAdd: false, documents: [] });
    expect(documents.listDocuments).not.toHaveBeenCalled();
  });

  it("does not show a patient of another campus", async () => {
    patients.getPatientById.mockResolvedValue({ id: 5, campusId: 999 });
    await expect(patientDocumentService.list(desk, 5)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("removes by flag (the file stays) and audits it", async () => {
    documents.getForUpdate.mockResolvedValue({ id: 11, campusId: mine.campusId, docType: "OTHER", isActive: true });
    await patientDocumentService.remove(desk, 5, 11);
    expect(documents.setActive).toHaveBeenCalledWith(5, 11, false, desk.id, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "UPDATE", entityType: "patient_documents", entityId: 11 }), TX);
  });

  it("refuses a document of another patient", async () => {
    documents.getForUpdate.mockResolvedValue(null);
    await expect(patientDocumentService.remove(desk, 5, 11)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("asks the file engine for a one-time link only after the right and the patient check", async () => {
    documents.getDocument.mockResolvedValue({ id: 11, campusId: mine.campusId, fileId: 9 });
    fileService.requestAccess.mockResolvedValue({ token: "abc", name: "a.pdf", mime: "application/pdf", size: 10, viewOnly: false });
    expect(await patientDocumentService.requestAccess(viewer, 5, 11, { mode: "view" })).toMatchObject({ url: "/api/files/download/abc", expiresInSeconds: 60 });
    await expect(patientDocumentService.requestAccess(nobody, 5, 11, { mode: "view" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
