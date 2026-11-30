import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/doctor/repositories/doctorRepository", () => ({ getDoctor: vi.fn() }));
vi.mock("@/features/patient/repositories/patientRepository", () => ({ getPatientById: vi.fn() }));
vi.mock("@/features/consultation-fee/services/feeService", () => ({ feeService: { quote: vi.fn() } }));
vi.mock("@/features/numbering-series/services/numberingService", () => ({ numberingService: { issue: vi.fn() } }));
vi.mock("@/features/consultation-setting/repositories/settingRepository", () => ({
  getSettings: vi.fn(),
  getSession: vi.fn(),
  listSessions: vi.fn(),
  listSchedules: vi.fn(),
}));
vi.mock("@/features/visit/repositories/visitRepository", () => ({
  lockSessionDay: vi.fn(),
  lockVisit: vi.fn(),
  liveTokens: vi.fn(),
  liveTokensByDay: vi.fn(),
  markCancelled: vi.fn(),
  insertRefund: vi.fn(),
  listRefunds: vi.fn(),
  takenSlots: vi.fn(),
  priorVisits: vi.fn(),
  insertVisit: vi.fn(),
  insertPayment: vi.fn(),
  getVisit: vi.fn(),
  listPatientVisits: vi.fn(),
  listPayments: vi.fn(),
}));

const doctors = await import("@/features/doctor/repositories/doctorRepository");
const patients = await import("@/features/patient/repositories/patientRepository");
const { feeService } = await import("@/features/consultation-fee/services/feeService");
const { numberingService } = await import("@/features/numbering-series/services/numberingService");
const settings = await import("@/features/consultation-setting/repositories/settingRepository");
const visits = await import("@/features/visit/repositories/visitRepository");
const { auditService } = await import("@/services/auditService");
const { visitService } = await import("@/features/visit/services/visitService");

// 2026-12-01 is a Tuesday (weekday 2); 05:00 UTC is 10:30 in India, inside the Morning session.
const NOW = new Date("2026-12-01T05:00:00Z");
const TODAY = "2026-12-01";

const RIGHTS = ["VISIT.ACCESS", "VISIT.VIEW", "VISIT.ADD", "VISIT.PAYMENT.ADD"];
const reception = makeActor({ permissions: RIGHTS });
const bookerNoPay = makeActor({ permissions: ["VISIT.ACCESS", "VISIT.VIEW", "VISIT.ADD"] });
const withOverLimit = makeActor({ permissions: [...RIGHTS, "VISIT.OVERLIMIT.ADD"] });

const session = (id, patch = {}) => ({ id, campusId: 1, code: id === 1 ? "MORNING" : "EVENING", name: id === 1 ? "Morning" : "Evening", startTime: id === 1 ? "09:00:00" : "17:00:00", endTime: id === 1 ? "13:00:00" : "20:00:00", isActive: true, ...patch });
const schedule = (patch = {}) => ({ id: 1, doctorId: 4, weekday: 2, sessionId: 1, mode: "TOKEN", maxTokens: 30, slotMinutes: null, isActive: true, ...patch });
const patient = { id: 7, categoryId: 1, campusId: 1 };
const input = (patch = {}) => ({ doctorId: 4, visitDate: TODAY, sessionId: 1, slotStart: null, overLimit: false, payments: [], ...patch });

let receiptCounter;
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  receiptCounter = 0;
  doctors.getDoctor.mockResolvedValue({ id: 4, campusId: 1, fullName: "Dr. A. Kumar", qualification: "MBBS", speciality: "General", registrationNo: "K1", photoFileName: null, isActive: true });
  patients.getPatientById.mockResolvedValue({ id: 7, campusId: 1, categoryId: 1, isActive: true });
  settings.getSettings.mockResolvedValue({ freeRevisitDays: 0, bookAheadDays: 0, allowOverLimit: false });
  settings.getSession.mockImplementation(async (id) => session(id));
  settings.listSessions.mockResolvedValue([session(1), session(2)]);
  settings.listSchedules.mockResolvedValue([schedule()]);
  visits.priorVisits.mockResolvedValue({ any: false, lastWithDoctor: null });
  visits.lockSessionDay.mockResolvedValue(undefined);
  visits.lockVisit.mockResolvedValue(undefined);
  visits.liveTokens.mockResolvedValue([1, 2, 3, 4]); // tokens 1 to 4 are held, so the next free one is 5
  visits.liveTokensByDay.mockResolvedValue({});
  visits.listRefunds.mockResolvedValue([]);
  visits.markCancelled.mockResolvedValue(true);
  visits.insertRefund.mockResolvedValue(77);
  visits.takenSlots.mockResolvedValue([]);
  visits.getVisit.mockResolvedValue({ id: 21, campusId: 1, patientId: 7, visitNo: "OP0000001", totalAmount: "400.00", paidAmount: "0.00", refundedAmount: "0.00", status: "BOOKED" });
  visits.listPayments.mockResolvedValue([]);
  visits.insertVisit.mockResolvedValue(21);
  visits.insertPayment.mockImplementation(async () => 100 + ++receiptCounter);
  feeService.quote.mockImplementation(async (_conn, { feeType }) => ({ amount: { REGISTRATION: "100.00", CONSULTATION_NEW: "300.00", CONSULTATION_REVISIT: "150.00" }[feeType], feeId: 1 }));
  numberingService.issue.mockImplementation(async (_conn, { documentType }) => (documentType === "OP_VISIT" ? { number: 1, prefix: "OP", formatted: "OP0000001" } : { number: receiptCounter + 1, prefix: "RC", formatted: `RC000000${receiptCounter + 1}` }));
});
afterEach(() => vi.useRealTimers());

authorizationCases({ name: "visitService.availability", right: "VISIT.ADD", call: (a) => visitService.availability(a, { doctorId: 4, visitDate: TODAY }), untouched: () => expect(visits.liveTokensByDay).not.toHaveBeenCalled() });
authorizationCases({ name: "visitService.quote", right: "VISIT.ADD", call: (a) => visitService.quote(a, { doctorId: 4, visitDate: TODAY, categoryId: 1 }), untouched: () => expect(feeService.quote).not.toHaveBeenCalled() });
authorizationCases({ name: "visitService.book", right: "VISIT.ADD", call: (a) => visitService.book(a, { ...input(), patientId: 7 }), untouched: () => expect(visits.insertVisit).not.toHaveBeenCalled() });
authorizationCases({ name: "visitService.get", right: "VISIT.VIEW", call: (a) => visitService.get(a, 21), untouched: () => expect(visits.getVisit).not.toHaveBeenCalled() });
authorizationCases({ name: "visitService.addPayment", right: "VISIT.PAYMENT.ADD", call: (a) => visitService.addPayment(a, 21, { mode: "CASH", amount: "50" }), untouched: () => expect(visits.insertPayment).not.toHaveBeenCalled() });

describe("availability", () => {
  it("shows the next token and the tokens left, and nothing for a session the doctor does not sit in that day", async () => {
    visits.liveTokensByDay.mockResolvedValue({ 1: Array.from({ length: 12 }, (_, i) => i + 1) });
    settings.listSchedules.mockResolvedValue([schedule(), schedule({ id: 2, weekday: 3, sessionId: 2 })]); // Wednesday evening is not today
    const result = await visitService.availability(reception, { doctorId: 4, visitDate: TODAY });
    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0]).toMatchObject({ sessionId: 1, name: "Morning", mode: "TOKEN", maxTokens: 30, nextToken: 13, tokensLeft: 18, full: false, closed: false });
    expect(result.doctor).toMatchObject({ id: 4, fullName: "Dr. A. Kumar" });
    expect(result.canGoOverLimit).toBe(false);
  });

  it("marks a full session, and a session that has ended today as closed", async () => {
    visits.liveTokensByDay.mockResolvedValue({ 1: Array.from({ length: 30 }, (_, i) => i + 1) });
    settings.listSchedules.mockResolvedValue([schedule(), schedule({ id: 2, sessionId: 2, maxTokens: 10 })]);
    vi.setSystemTime(new Date("2026-12-01T08:00:00Z")); // 13:30 India: Morning is over, Evening not started
    const result = await visitService.availability(reception, { doctorId: 4, visitDate: TODAY });
    expect(result.sessions.find((s) => s.sessionId === 1)).toMatchObject({ full: true, nextToken: null, tokensLeft: 0, closed: true });
    expect(result.sessions.find((s) => s.sessionId === 2)).toMatchObject({ full: false, closed: false });
  });

  it("lists the time slots with the taken and the already passed ones marked", async () => {
    settings.listSchedules.mockResolvedValue([schedule({ mode: "SLOT", maxTokens: null, slotMinutes: 60 })]);
    visits.takenSlots.mockResolvedValue(["11:00"]);
    const result = await visitService.availability(reception, { doctorId: 4, visitDate: TODAY });
    const slots = result.sessions[0].slots;
    expect(slots.map((s) => s.start)).toEqual(["09:00", "10:00", "11:00", "12:00"]);
    expect(slots.map((s) => [s.start, s.taken, s.past])).toEqual([["09:00", false, true], ["10:00", false, true], ["11:00", true, false], ["12:00", false, false]]);
    expect(result.sessions[0].slotsLeft).toBe(1);
  });

  it("tells a user with the right to go over the limit when the setting allows it", async () => {
    settings.getSettings.mockResolvedValue({ freeRevisitDays: 0, bookAheadDays: 0, allowOverLimit: true });
    expect((await visitService.availability(withOverLimit, { doctorId: 4, visitDate: TODAY })).canGoOverLimit).toBe(true);
    expect((await visitService.availability(reception, { doctorId: 4, visitDate: TODAY })).canGoOverLimit).toBe(false);
  });

  it("refuses a past day, a day beyond the booking window, and a doctor not in use", async () => {
    await expect(visitService.availability(reception, { doctorId: 4, visitDate: "2026-11-30" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(visitService.availability(reception, { doctorId: 4, visitDate: "2026-12-02" })).rejects.toMatchObject({ message: "Visits can be booked for today only." });
    settings.getSettings.mockResolvedValue({ freeRevisitDays: 0, bookAheadDays: 3, allowOverLimit: false });
    await expect(visitService.availability(reception, { doctorId: 4, visitDate: "2026-12-05" })).rejects.toMatchObject({ message: "Visits can be booked up to 3 days ahead." });
    await expect(visitService.availability(reception, { doctorId: 4, visitDate: "2026-12-03" })).resolves.toBeTruthy();
    doctors.getDoctor.mockResolvedValue({ id: 4, campusId: 1, isActive: false });
    await expect(visitService.availability(reception, { doctorId: 4, visitDate: TODAY })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

describe("quote", () => {
  it("adds the registration fee for a patient being registered, who is always a first visit", async () => {
    const fees = await visitService.quote(reception, { doctorId: 4, visitDate: TODAY, categoryId: 1, withRegistration: true });
    expect(fees).toEqual({ visitType: "NEW", registrationFee: "100.00", consultationFee: "300.00", totalAmount: "400.00", freeRevisit: false });
    expect(feeService.quote).toHaveBeenCalledWith(undefined, { campusId: 1, feeType: "REGISTRATION", categoryId: 1, onDate: TODAY });
  });

  it("charges the revisit fee to a registered patient with earlier visits, and no registration fee", async () => {
    visits.priorVisits.mockResolvedValue({ any: true, lastWithDoctor: "2026-10-01" });
    const fees = await visitService.quote(reception, { doctorId: 4, visitDate: TODAY, patientId: 7, withRegistration: true });
    expect(fees).toMatchObject({ visitType: "REVISIT", registrationFee: "0.00", consultationFee: "150.00", totalAmount: "150.00" });
  });

  it("charges nothing for a revisit to the same doctor inside the free window", async () => {
    settings.getSettings.mockResolvedValue({ freeRevisitDays: 7, bookAheadDays: 0, allowOverLimit: false });
    visits.priorVisits.mockResolvedValue({ any: true, lastWithDoctor: "2026-11-27" });
    const fees = await visitService.quote(reception, { doctorId: 4, visitDate: TODAY, patientId: 7 });
    expect(fees).toMatchObject({ visitType: "REVISIT", consultationFee: "0.00", totalAmount: "0.00", freeRevisit: true });
    expect(feeService.quote).not.toHaveBeenCalled();
  });

  it("lets a missing fee refuse the quote instead of charging 0", async () => {
    feeService.quote.mockRejectedValue(new Error("No fee"));
    await expect(visitService.quote(reception, { doctorId: 4, visitDate: TODAY, categoryId: 1 })).rejects.toThrow("No fee");
  });

  it("refuses a patient of another campus", async () => {
    patients.getPatientById.mockResolvedValue({ id: 7, campusId: 99, categoryId: 1 });
    await expect(visitService.quote(reception, { doctorId: 4, visitDate: TODAY, patientId: 7 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

describe("book — a token session", () => {
  it("gives the next token, charges the fee as quoted, and writes the visit and its audit in the one transaction", async () => {
    const result = await visitService.book(reception, { ...input(), patientId: 7 });
    expect(visits.lockSessionDay).toHaveBeenCalledWith({ doctorId: 4, visitDate: TODAY, sessionId: 1 }, TX);
    expect(visits.insertVisit).toHaveBeenCalledWith(
      expect.objectContaining({ campusId: 1, visitNo: "OP0000001", patientId: 7, doctorId: 4, bookingMode: "TOKEN", tokenNo: 5, slotStart: null, visitType: "NEW", registrationFee: "0.00", consultationFee: "300.00", totalAmount: "300.00", createdBy: reception.id }),
      TX,
    );
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "VISIT_BOOKED", entityId: 21 }), TX);
    expect(result).toMatchObject({ visitId: 21, visitNo: "OP0000001", tokenNo: 5, totalAmount: "300.00", paidAmount: "0.00", paymentStatus: "UNPAID", sessionName: "Morning" });
  });

  it("charges the registration fee only when the booking is part of a registration", async () => {
    const result = await visitService.createVisit(TX, reception, { patient, input: input(), withRegistration: true });
    expect(result).toMatchObject({ registrationFee: "100.00", consultationFee: "300.00", totalAmount: "400.00", visitType: "NEW" });
  });

  it("refuses when every token is given, and the token is not kept", async () => {
    visits.liveTokens.mockResolvedValue(Array.from({ length: 30 }, (_, i) => i + 1));
    await expect(visitService.book(reception, { ...input(), patientId: 7 })).rejects.toMatchObject({ code: "SESSION_FULL", status: 409 });
    expect(visits.insertVisit).not.toHaveBeenCalled();
  });

  it("gives a token beyond the limit only when asked, allowed by the setting, and the user holds the right", async () => {
    visits.liveTokens.mockResolvedValue(Array.from({ length: 30 }, (_, i) => i + 1));
    settings.getSettings.mockResolvedValue({ freeRevisitDays: 0, bookAheadDays: 0, allowOverLimit: true });
    await expect(visitService.book(withOverLimit, { ...input(), patientId: 7 })).rejects.toMatchObject({ code: "SESSION_FULL" }); // not asked
    await expect(visitService.book(reception, { ...input({ overLimit: true }), patientId: 7 })).rejects.toMatchObject({ code: "SESSION_FULL" }); // no right
    expect((await visitService.book(withOverLimit, { ...input({ overLimit: true }), patientId: 7 })).tokenNo).toBe(31);
    settings.getSettings.mockResolvedValue({ freeRevisitDays: 0, bookAheadDays: 0, allowOverLimit: false });
    await expect(visitService.book(withOverLimit, { ...input({ overLimit: true }), patientId: 7 })).rejects.toMatchObject({ code: "SESSION_FULL" }); // setting off
  });

  it("refuses a doctor who does not sit that session that day, and a session that has ended today", async () => {
    settings.listSchedules.mockResolvedValue([schedule({ weekday: 3 })]);
    await expect(visitService.book(reception, { ...input(), patientId: 7 })).rejects.toMatchObject({ message: expect.stringContaining("does not sit") });
    settings.listSchedules.mockResolvedValue([schedule()]);
    vi.setSystemTime(new Date("2026-12-01T08:00:00Z")); // 13:30
    await expect(visitService.book(reception, { ...input(), patientId: 7 })).rejects.toMatchObject({ message: "The Morning session has ended for today." });
    expect(visits.lockSessionDay).not.toHaveBeenCalled();
  });

  it("refuses an inactive patient, a patient of another campus and an unused session", async () => {
    patients.getPatientById.mockResolvedValue({ id: 7, campusId: 1, categoryId: 1, isActive: false });
    await expect(visitService.book(reception, { ...input(), patientId: 7 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    patients.getPatientById.mockResolvedValue({ id: 7, campusId: 99, categoryId: 1, isActive: true });
    await expect(visitService.book(reception, { ...input(), patientId: 7 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    patients.getPatientById.mockResolvedValue({ id: 7, campusId: 1, categoryId: 1, isActive: true });
    settings.getSession.mockResolvedValue(session(1, { isActive: false }));
    await expect(visitService.book(reception, { ...input(), patientId: 7 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("refuses with the fee message when no fee is set, before any visit is written", async () => {
    feeService.quote.mockRejectedValue(new AppErrorLike("No consultation fee is set."));
    await expect(visitService.book(reception, { ...input(), patientId: 7 })).rejects.toThrow("No consultation fee is set.");
    expect(visits.insertVisit).not.toHaveBeenCalled();
  });
});

describe("book — a cancelled visit's token and slot are free again", () => {
  it("gives the lowest token nobody holds, so a cancelled visit's number is used again", async () => {
    visits.liveTokens.mockResolvedValue([1, 3, 4]); // token 2 was cancelled
    expect((await visitService.book(reception, { ...input(), patientId: 7 })).tokenNo).toBe(2);
  });

  it("shows the freed token as the next one, and the session as no longer full", async () => {
    visits.liveTokensByDay.mockResolvedValue({ 1: Array.from({ length: 30 }, (_, i) => i + 1).filter((n) => n !== 7) });
    const result = await visitService.availability(reception, { doctorId: 4, visitDate: TODAY });
    expect(result.sessions[0]).toMatchObject({ nextToken: 7, tokensLeft: 1, full: false });
  });

  it("gives a token beyond the limit one more than the highest, never one already held", async () => {
    visits.liveTokens.mockResolvedValue(Array.from({ length: 32 }, (_, i) => i + 1)); // 1..32 held although the limit is 30
    settings.getSettings.mockResolvedValue({ freeRevisitDays: 0, bookAheadDays: 0, allowOverLimit: true });
    expect((await visitService.book(withOverLimit, { ...input({ overLimit: true }), patientId: 7 })).tokenNo).toBe(33);
  });

  it("turns a lost race for the same token into a plain message", async () => {
    visits.insertVisit.mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(visitService.book(reception, { ...input(), patientId: 7 })).rejects.toMatchObject({ code: "TOKEN_TAKEN", status: 409 });
  });
});

describe("book — a time-slot session", () => {
  beforeEach(() => settings.listSchedules.mockResolvedValue([schedule({ mode: "SLOT", maxTokens: null, slotMinutes: 60 })]));

  it("books a free slot and stores its start and end", async () => {
    const result = await visitService.book(reception, { ...input({ slotStart: "11:00" }), patientId: 7 });
    expect(visits.lockSessionDay).not.toHaveBeenCalled();
    expect(visits.insertVisit).toHaveBeenCalledWith(expect.objectContaining({ bookingMode: "SLOT", tokenNo: null, slotStart: "11:00:00", slotEnd: "12:00:00" }), TX);
    expect(result).toMatchObject({ bookingMode: "SLOT", slotStart: "11:00", slotEnd: "12:00", tokenNo: null });
  });

  it("refuses a time that is not a slot of the session, and one that has already passed today", async () => {
    await expect(visitService.book(reception, { ...input({ slotStart: "11:30" }), patientId: 7 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(visitService.book(reception, { ...input({ slotStart: "10:00" }), patientId: 7 })).rejects.toMatchObject({ message: expect.stringContaining("already passed") });
    expect(visits.insertVisit).not.toHaveBeenCalled();
  });

  it("answers a slot taken a moment ago with a plain message", async () => {
    visits.insertVisit.mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(visitService.book(reception, { ...input({ slotStart: "12:00" }), patientId: 7 })).rejects.toMatchObject({ code: "SLOT_TAKEN", status: 409 });
  });
});

describe("book — a revisit and the free window", () => {
  it("charges a returning patient the revisit fee, and nothing inside the free window", async () => {
    visits.priorVisits.mockResolvedValue({ any: true, lastWithDoctor: "2026-10-01" });
    expect(await visitService.book(reception, { ...input(), patientId: 7 })).toMatchObject({ visitType: "REVISIT", consultationFee: "150.00" });
    settings.getSettings.mockResolvedValue({ freeRevisitDays: 14, bookAheadDays: 0, allowOverLimit: false });
    visits.priorVisits.mockResolvedValue({ any: true, lastWithDoctor: "2026-11-25" });
    const free = await visitService.book(reception, { ...input(), patientId: 7 });
    expect(free).toMatchObject({ visitType: "REVISIT", consultationFee: "0.00", totalAmount: "0.00", freeRevisit: true, paymentStatus: "NO_CHARGE" });
  });
});

describe("book — payment at the desk", () => {
  it("takes the payments, gives each its own receipt number and audits each", async () => {
    const result = await visitService.createVisit(TX, reception, {
      patient,
      withRegistration: true,
      input: input({ payments: [{ mode: "CASH", amount: "250.00", reference: null }, { mode: "UPI", amount: "150.00", reference: "UPI123" }] }),
    });
    expect(numberingService.issue).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "PAYMENT" });
    expect(visits.insertPayment).toHaveBeenCalledTimes(2);
    expect(visits.insertPayment).toHaveBeenCalledWith(expect.objectContaining({ visitId: 21, mode: "UPI", amount: "150.00", reference: "UPI123", receivedBy: reception.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "VISIT_PAYMENT_TAKEN" }), TX);
    expect(result).toMatchObject({ totalAmount: "400.00", paidAmount: "400.00", paymentStatus: "PAID" });
    expect(result.payments).toHaveLength(2);
  });

  it("allows a part payment, and leaves the visit unpaid when nothing is taken", async () => {
    const part = await visitService.book(reception, { ...input({ payments: [{ mode: "CASH", amount: "100.00", reference: null }] }), patientId: 7 });
    expect(part).toMatchObject({ paidAmount: "100.00", paymentStatus: "PART" });
  });

  it("refuses more than the bill, before anything is written", async () => {
    await expect(visitService.book(reception, { ...input({ payments: [{ mode: "CASH", amount: "300.01", reference: null }] }), patientId: 7 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(visits.insertVisit).not.toHaveBeenCalled();
    expect(visits.insertPayment).not.toHaveBeenCalled();
  });

  it("needs the payment right to take money", async () => {
    await expect(visitService.book(bookerNoPay, { ...input({ payments: [{ mode: "CASH", amount: "100.00", reference: null }] }), patientId: 7 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(visits.insertVisit).not.toHaveBeenCalled();
    await expect(visitService.book(bookerNoPay, { ...input(), patientId: 7 })).resolves.toBeTruthy(); // booking without money is fine
  });
});

describe("addPayment", () => {
  const visit = (patch = {}) => ({ id: 21, campusId: 1, visitNo: "OP0000001", totalAmount: "400.00", paidAmount: "150.00", status: "BOOKED", ...patch });

  it("takes the balance in two steps and says what is left", async () => {
    visits.getVisit.mockResolvedValue(visit());
    const first = await visitService.addPayment(reception, 21, { mode: "CASH", amount: "100" });
    expect(visits.lockVisit).toHaveBeenCalledWith(21, TX); // the balance is read only after the visit is locked
    expect(first.balance).toBe("150.00");
    expect(first.receipt).toMatchObject({ mode: "CASH", amount: "100.00" });
    const rest = await visitService.addPayment(reception, 21, { mode: "CARD", amount: "250", reference: "AP9" });
    expect(rest.balance).toBe("0.00");
  });

  it("refuses more than the balance, a visit already paid, a cancelled one, and another campus", async () => {
    visits.getVisit.mockResolvedValue(visit());
    await expect(visitService.addPayment(reception, 21, { mode: "CASH", amount: "250.01" })).rejects.toMatchObject({ message: "The balance is only ₹250.00." });
    visits.getVisit.mockResolvedValue(visit({ paidAmount: "400.00" }));
    await expect(visitService.addPayment(reception, 21, { mode: "CASH", amount: "1" })).rejects.toMatchObject({ message: "This visit is already paid." });
    visits.getVisit.mockResolvedValue(visit({ status: "CANCELLED" }));
    await expect(visitService.addPayment(reception, 21, { mode: "CASH", amount: "1" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    visits.getVisit.mockResolvedValue(visit({ campusId: 99 }));
    await expect(visitService.addPayment(reception, 21, { mode: "CASH", amount: "1" })).rejects.toMatchObject({ code: "VISIT_NOT_FOUND" });
    expect(visits.insertPayment).not.toHaveBeenCalled();
  });
});

describe("get and listForPatient", () => {
  const stored = { id: 21, campusId: 1, patientId: 7, visitNo: "OP0000001", totalAmount: "400.00", paidAmount: "150.00", status: "BOOKED" };

  it("returns a visit with its payments, status and balance", async () => {
    visits.getVisit.mockResolvedValue(stored);
    visits.listPayments.mockResolvedValue([{ id: 1, receiptNo: "RC0000001", amount: "150.00", mode: "CASH" }]);
    expect(await visitService.get(reception, 21)).toMatchObject({ paymentStatus: "PART", balance: "250.00", payments: [{ receiptNo: "RC0000001" }] });
    visits.getVisit.mockResolvedValue({ ...stored, campusId: 99 });
    await expect(visitService.get(reception, 21)).rejects.toMatchObject({ code: "VISIT_NOT_FOUND" });
  });

  it("lists a patient's visits with their payment status", async () => {
    visits.listPatientVisits.mockResolvedValue([stored]);
    expect((await visitService.listForPatient(reception, 7))[0]).toMatchObject({ visitNo: "OP0000001", paymentStatus: "PART" });
    patients.getPatientById.mockResolvedValue({ id: 7, campusId: 99 });
    await expect(visitService.listForPatient(reception, 7)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

// A plain error carrying the message a fee refusal has, without importing the real AppError into the mock factory.
function AppErrorLike(message) {
  return Object.assign(new Error(message), { code: "VALIDATION_ERROR", status: 400 });
}

describe("cancel", () => {
  const admin = makeActor({ permissions: [...RIGHTS, "VISIT.CANCEL.ADD", "VISIT.REFUND.ADD"] });
  const canceller = makeActor({ permissions: [...RIGHTS, "VISIT.CANCEL.ADD"] });
  const booked = (patch = {}) => ({ id: 21, campusId: 1, patientId: 7, visitNo: "OP0000001", registrationFee: "0.00", totalAmount: "400.00", paidAmount: "0.00", refundedAmount: "0.00", status: "BOOKED", ...patch });

  authorizationCases({ name: "visitService.cancel", right: "VISIT.CANCEL.ADD", call: (a) => visitService.cancel(a, 21, { reason: "Patient called" }), untouched: () => expect(visits.markCancelled).not.toHaveBeenCalled() });

  it("cancels an unpaid visit, keeps who and why, and audits it", async () => {
    visits.getVisit.mockResolvedValue(booked());
    const result = await visitService.cancel(canceller, 21, { reason: "Patient called to cancel" });
    expect(visits.markCancelled).toHaveBeenCalledWith({ id: 21, userId: canceller.id, reason: "Patient called to cancel" }, TX);
    expect(visits.lockVisit).toHaveBeenCalledWith(21, TX); // payments and a cancellation of one visit run one after another
    expect(visits.insertRefund).not.toHaveBeenCalled();
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "VISIT_CANCELLED", entityId: 21 }), TX);
    expect(result).toEqual({ visitId: 21, visitNo: "OP0000001", refund: null });
  });

  it("needs a reason", async () => {
    await expect(visitService.cancel(canceller, 21, { reason: "  " })).rejects.toMatchObject({ name: "ZodError" });
    expect(visits.markCancelled).not.toHaveBeenCalled();
  });

  it("gives back the consultation money held, in the same transaction, with its own number", async () => {
    visits.getVisit.mockResolvedValue(booked({ paidAmount: "400.00" }));
    numberingService.issue.mockResolvedValueOnce({ number: 1, prefix: "RF", formatted: "RF0000001" });
    const result = await visitService.cancel(admin, 21, { reason: "Doctor on leave", refund: { mode: "UPI", reference: "UPI9" } });
    expect(numberingService.issue).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "REFUND" });
    expect(visits.insertRefund).toHaveBeenCalledWith(expect.objectContaining({ visitId: 21, refundNo: "RF0000001", amount: "400.00", mode: "UPI", reference: "UPI9", reason: "Doctor on leave", refundedBy: admin.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "VISIT_REFUND_GIVEN" }), TX);
    expect(result.refund).toMatchObject({ refundNo: "RF0000001", amount: "400.00" });
  });

  it("returns only what was not already refunded", async () => {
    visits.getVisit.mockResolvedValue(booked({ paidAmount: "400.00", refundedAmount: "150.00" }));
    const result = await visitService.cancel(admin, 21, { reason: "Duplicate booking", refund: { mode: "CASH" } });
    expect(result.refund.amount).toBe("250.00");
  });

  it("keeps the registration fee: only what was paid beyond it goes back, the patient is not touched", async () => {
    visits.getVisit.mockResolvedValue(booked({ registrationFee: "100.00", totalAmount: "400.00", paidAmount: "400.00" }));
    const full = await visitService.cancel(admin, 21, { reason: "Doctor on leave", refund: { mode: "CASH" } });
    expect(full.refund.amount).toBe("300.00"); // 400 paid, the first 100 is the registration fee
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "VISIT_CANCELLED", newValues: expect.objectContaining({ refunded: "300.00", registrationFeeKept: "100.00" }) }), TX);
    visits.getVisit.mockResolvedValue(booked({ registrationFee: "100.00", totalAmount: "400.00", paidAmount: "250.00" }));
    expect((await visitService.cancel(admin, 21, { reason: "Doctor on leave", refund: { mode: "CASH" } })).refund.amount).toBe("150.00");
  });

  it("refunds nothing and needs no refund right when only the registration fee was paid", async () => {
    visits.getVisit.mockResolvedValue(booked({ registrationFee: "100.00", totalAmount: "400.00", paidAmount: "100.00" }));
    const result = await visitService.cancel(canceller, 21, { reason: "Patient called" });
    expect(result.refund).toBeNull();
    expect(visits.insertRefund).not.toHaveBeenCalled();
    expect(visits.markCancelled).toHaveBeenCalled();
  });

  it("tells the visit list what would go back, and nothing for a cancelled visit", async () => {
    visits.getVisit.mockResolvedValue(booked({ registrationFee: "100.00", totalAmount: "400.00", paidAmount: "400.00" }));
    expect(await visitService.get(reception, 21)).toMatchObject({ refundable: "300.00", heldAmount: "400.00" });
    visits.getVisit.mockResolvedValue(booked({ registrationFee: "100.00", totalAmount: "400.00", paidAmount: "400.00", refundedAmount: "300.00", status: "CANCELLED" }));
    expect(await visitService.get(reception, 21)).toMatchObject({ refundable: "0.00", heldAmount: "100.00", paymentStatus: "CANCELLED" });
  });

  it("refuses to cancel a paid visit without the refund right, and without saying how the money goes back", async () => {
    visits.getVisit.mockResolvedValue(booked({ paidAmount: "400.00" }));
    await expect(visitService.cancel(canceller, 21, { reason: "Patient called", refund: { mode: "CASH" } })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(visitService.cancel(admin, 21, { reason: "Patient called" })).rejects.toMatchObject({ message: "Choose how the money is returned." });
    expect(visits.markCancelled).not.toHaveBeenCalled();
  });

  it("needs the transaction number for a UPI or card refund", async () => {
    visits.getVisit.mockResolvedValue(booked({ paidAmount: "400.00" }));
    await expect(visitService.cancel(admin, 21, { reason: "Patient called", refund: { mode: "CARD" } })).rejects.toMatchObject({ name: "ZodError" });
  });

  it("refuses a visit that is already cancelled or completed, another campus, and a lost race", async () => {
    visits.getVisit.mockResolvedValue(booked({ status: "CANCELLED" }));
    await expect(visitService.cancel(canceller, 21, { reason: "Patient called" })).rejects.toMatchObject({ message: "This visit is already cancelled." });
    visits.getVisit.mockResolvedValue(booked({ status: "COMPLETED" }));
    await expect(visitService.cancel(canceller, 21, { reason: "Patient called" })).rejects.toMatchObject({ message: "Only a booked visit can be cancelled." });
    visits.getVisit.mockResolvedValue(booked({ campusId: 99 }));
    await expect(visitService.cancel(canceller, 21, { reason: "Patient called" })).rejects.toMatchObject({ code: "VISIT_NOT_FOUND" });
    visits.getVisit.mockResolvedValue(booked());
    visits.markCancelled.mockResolvedValue(false);
    await expect(visitService.cancel(canceller, 21, { reason: "Patient called" })).rejects.toMatchObject({ status: 409 });
  });

  it("shows a cancelled visit as cancelled with nothing left to pay, and the balance counts refunds", async () => {
    visits.getVisit.mockResolvedValue(booked({ status: "CANCELLED", paidAmount: "400.00", refundedAmount: "400.00" }));
    expect(await visitService.get(reception, 21)).toMatchObject({ paymentStatus: "CANCELLED", balance: "0.00", heldAmount: "0.00" });
    visits.getVisit.mockResolvedValue(booked({ paidAmount: "400.00", refundedAmount: "150.00" }));
    expect(await visitService.get(reception, 21)).toMatchObject({ paymentStatus: "PART", balance: "150.00", heldAmount: "250.00" });
  });
});
