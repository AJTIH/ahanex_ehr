import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/numbering-series/services/numberingService", () => ({ numberingService: { issue: vi.fn() } }));
vi.mock("@/features/patient/repositories/patientRepository", () => ({ getPatientById: vi.fn() }));
vi.mock("@/features/consultation/services/consultationService", () => ({ consultationService: { pendingProcedureRequests: vi.fn(async () => []), claimProcedureRequests: vi.fn() } }));
vi.mock("@/features/procedure/repositories/procedureRepository", () => ({ listProcedures: vi.fn(), getProceduresForBill: vi.fn() }));
vi.mock("@/features/billing/repositories/billRepository", () => ({
  insertBill: vi.fn(),
  insertLine: vi.fn(),
  listBillsOn: vi.fn(),
  lockBill: vi.fn(),
  getBill: vi.fn(),
  insertPayment: vi.fn(),
  insertRefund: vi.fn(),
  markCancelled: vi.fn(),
}));

const numbering = await import("@/features/numbering-series/services/numberingService");
const patients = await import("@/features/patient/repositories/patientRepository");
const procedures = await import("@/features/procedure/repositories/procedureRepository");
const bills = await import("@/features/billing/repositories/billRepository");
const { auditService } = await import("@/services/auditService");
const { billService } = await import("@/features/billing/services/billService");
const { consultationService } = await import("@/features/consultation/services/consultationService");

const cashier = makeActor({ permissions: ["BILL.ACCESS", "BILL.VIEW", "BILL.ADD", "BILL.PENDING.VIEW"] });
const ecg = { id: 5, campusId: 1, code: "ECG", name: "ECG", groupId: 1, groupName: "Procedures", categoryId: 2, categoryName: "Cardiology", rate: "250.00", minAmount: "200.00", maxAmount: "300.00", isActive: true };
const dressing = { ...ecg, id: 6, code: "DRESS", name: "Dressing", categoryName: "Nursing", rate: "300.00", minAmount: "200.00", maxAmount: "400.00" };
const direct = { patientId: null, walkInName: "Ravi", walkInMobile: "9876543210", lines: [{ procedureId: 5, quantity: 2, rate: "250" }] };

beforeEach(() => {
  vi.clearAllMocks();
  procedures.getProceduresForBill.mockResolvedValue([ecg, dressing]);
  procedures.listProcedures.mockResolvedValue([ecg, dressing]);
  patients.getPatientById.mockResolvedValue({ id: 9, campusId: 1, isActive: true });
  numbering.numberingService.issue.mockResolvedValue({ number: 7, formatted: "IN0000007" });
  bills.insertBill.mockResolvedValue(70);
});

authorizationCases({ name: "billService.create", right: "BILL.ADD", call: (a) => billService.create(a, direct), untouched: () => expect(bills.insertBill).not.toHaveBeenCalled() });
authorizationCases({ name: "billService.listToday", right: "BILL.VIEW", call: (a) => { bills.listBillsOn.mockResolvedValue([]); return billService.listToday(a); }, untouched: () => expect(bills.listBillsOn).not.toHaveBeenCalled() });
authorizationCases({ name: "billService.formOptions", right: "BILL.ADD", call: (a) => billService.formOptions(a), untouched: () => expect(procedures.listProcedures).not.toHaveBeenCalled() });

describe("billService.formOptions", () => {
  it("offers only procedures that are in use, with the groups and categories they sit in", async () => {
    const options = await billService.formOptions(cashier);
    expect(procedures.listProcedures).toHaveBeenCalledWith(1, { activeOnly: true });
    expect(options.procedures.map((p) => p.code)).toEqual(["ECG", "DRESS"]);
    expect(options.groups).toEqual([{ id: 1, name: "Procedures" }]);
  });
});

describe("billService.create", () => {
  it("saves a direct bill: number from the INVOICE series, amounts worked out on the server, audited in the same transaction", async () => {
    expect(await billService.create(cashier, direct)).toMatchObject({ id: 70, billNo: "IN0000007", totalAmount: "500.00", paidAmount: "0.00", balance: "500.00", payments: [] });
    expect(numbering.numberingService.issue).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "INVOICE" });
    expect(bills.insertBill).toHaveBeenCalledWith(expect.objectContaining({ patientId: null, walkInName: "Ravi", walkInMobile: "9876543210", totalAmount: "500.00", createdBy: cashier.id }), TX);
    expect(bills.insertLine).toHaveBeenCalledWith(expect.objectContaining({ billId: 70, lineNo: 1, procedureCode: "ECG", quantity: 2, rate: "250.00", amount: "500.00" }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "BILL_CREATED", entityType: "bills", entityId: 70 }), TX);
  });

  it("saves a bill for a registered patient and keeps no typed name", async () => {
    await billService.create(cashier, { ...direct, patientId: 9, walkInName: "Someone else" });
    expect(bills.insertBill).toHaveBeenCalledWith(expect.objectContaining({ patientId: 9, walkInName: null, walkInMobile: null }), TX);
  });

  it("totals several lines exactly", async () => {
    const result = await billService.create(cashier, {
      ...direct,
      lines: [
        { procedureId: 5, quantity: 1, rate: "250.50" },
        { procedureId: 6, quantity: 3, rate: "299.99" },
      ],
    });
    expect(result.totalAmount).toBe("1150.47");
  });

  it("refuses a rate outside the procedure's lowest and highest amount, and saves nothing", async () => {
    await expect(billService.create(cashier, { ...direct, lines: [{ procedureId: 5, quantity: 1, rate: "301" }] })).rejects.toThrow(/between/);
    await expect(billService.create(cashier, { ...direct, lines: [{ procedureId: 5, quantity: 1, rate: "199.99" }] })).rejects.toThrow(/between/);
    expect(bills.insertBill).not.toHaveBeenCalled();
    expect(numbering.numberingService.issue).not.toHaveBeenCalled();
  });

  it("refuses a procedure that is no longer in use or does not exist", async () => {
    procedures.getProceduresForBill.mockResolvedValue([{ ...ecg, isActive: false }]);
    await expect(billService.create(cashier, direct)).rejects.toThrow(/no longer in use/);
    procedures.getProceduresForBill.mockResolvedValue([]);
    await expect(billService.create(cashier, direct)).rejects.toThrow(/not found/);
    expect(bills.insertBill).not.toHaveBeenCalled();
  });

  it("refuses a patient of another campus, an unknown patient and an inactive patient", async () => {
    patients.getPatientById.mockResolvedValue({ id: 9, campusId: 2, isActive: true });
    await expect(billService.create(cashier, { ...direct, patientId: 9 })).rejects.toThrow(/Patient not found/);
    patients.getPatientById.mockResolvedValue(null);
    await expect(billService.create(cashier, { ...direct, patientId: 9 })).rejects.toThrow(/Patient not found/);
    patients.getPatientById.mockResolvedValue({ id: 9, campusId: 1, isActive: false });
    await expect(billService.create(cashier, { ...direct, patientId: 9 })).rejects.toThrow(/inactive/);
    expect(bills.insertBill).not.toHaveBeenCalled();
  });

  it("refuses a direct bill without a name, an empty bill and the same procedure twice", async () => {
    await expect(billService.create(cashier, { ...direct, walkInName: "  " })).rejects.toThrow();
    await expect(billService.create(cashier, { ...direct, lines: [] })).rejects.toThrow();
    await expect(billService.create(cashier, { ...direct, lines: [direct.lines[0], direct.lines[0]] })).rejects.toThrow();
    expect(bills.insertBill).not.toHaveBeenCalled();
  });
});

describe("billing the doctors' procedure requests", () => {
  it("marks the requests billed on the line just made, for the patient's bill", async () => {
    bills.insertLine.mockResolvedValue(88);
    await billService.create(cashier, { ...direct, patientId: 9, lines: [{ procedureId: 5, quantity: 3, rate: "250", requestIds: [11, 12] }] });
    expect(consultationService.claimProcedureRequests).toHaveBeenCalledWith(cashier, TX, { patientId: 9, procedureId: 5, requestIds: [11, 12], billLineId: 88 });
  });

  it("does not claim anything for a bill with no requests", async () => {
    await billService.create(cashier, direct);
    expect(consultationService.claimProcedureRequests).not.toHaveBeenCalled();
  });

  it("refuses requests on a direct bill (no registered patient)", async () => {
    await expect(billService.create(cashier, { ...direct, lines: [{ procedureId: 5, quantity: 1, rate: "250", requestIds: [11] }] })).rejects.toThrow(/registered patient/);
    expect(bills.insertBill).not.toHaveBeenCalled();
  });

  it("gives the pending requests with the form options", async () => {
    consultationService.pendingProcedureRequests.mockResolvedValueOnce([{ id: 11, patientId: 9 }]);
    expect((await billService.formOptions(cashier)).pending).toEqual([{ id: 11, patientId: 9 }]);
  });
});

describe("billService.create - editing a bill (cancel and re-bill)", () => {
  const editor = makeActor({ permissions: ["BILL.ACCESS", "BILL.VIEW", "BILL.ADD", "BILL.CANCEL.ADD"] });
  const old = { id: 3, campusId: 1, billNo: "IN0000003", status: "ACTIVE", totalAmount: "500.00", paidAmount: "0.00" };
  beforeEach(() => {
    bills.getBill.mockResolvedValue(old);
    bills.markCancelled.mockResolvedValue(true);
  });

  it("cancels the old bill with a credit note, then saves the new one, in one transaction", async () => {
    numbering.numberingService.issue.mockResolvedValueOnce({ number: 1, formatted: "CN0000001" }).mockResolvedValueOnce({ number: 8, formatted: "IN0000008" });
    const result = await billService.create(editor, { ...direct, replacesBillId: 3 });
    expect(bills.markCancelled).toHaveBeenCalledWith(expect.objectContaining({ id: 3, creditNoteNo: "CN0000001" }), TX);
    expect(result).toMatchObject({ billNo: "IN0000008", replaced: { billNo: "IN0000003", creditNoteNo: "CN0000001" } });
  });

  it("needs the cancel right as well", async () => {
    await expect(billService.create(cashier, { ...direct, replacesBillId: 3 })).rejects.toThrow();
    expect(bills.insertBill).not.toHaveBeenCalled();
  });

  it("refuses a bill that has payments or is already cancelled, and saves nothing", async () => {
    bills.getBill.mockResolvedValue({ ...old, paidAmount: "100.00" });
    await expect(billService.create(editor, { ...direct, replacesBillId: 3 })).rejects.toThrow(/payments/);
    bills.getBill.mockResolvedValue({ ...old, status: "CANCELLED" });
    await expect(billService.create(editor, { ...direct, replacesBillId: 3 })).rejects.toThrow(/already cancelled/);
    expect(bills.insertBill).not.toHaveBeenCalled();
  });
});
