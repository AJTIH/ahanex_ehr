// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh }) }));
vi.mock("@/features/visit/actions/visit-actions", () => ({
  visitAvailabilityAction: vi.fn(),
  visitQuoteAction: vi.fn(),
  bookVisitAction: vi.fn(),
  cancelVisitAction: vi.fn(),
  addVisitPaymentAction: vi.fn(),
}));
vi.mock("@/features/file/components/pdf-canvas-viewer", () => ({ PdfCanvasViewer: () => <div data-testid="receipt-pdf" /> }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

const actions = await import("@/features/visit/actions/visit-actions");
const { notifySaved } = await import("@/lib/notify");
const { toast } = await import("sonner");
const { NewVisitForm } = await import("@/features/visit/components/new-visit-form");
const { DoctorInfoCard } = await import("@/features/visit/components/doctor-info-card");
const { CancelVisitDialog } = await import("@/features/visit/components/cancel-visit-dialog");
const { PatientVisitsPanel } = await import("@/features/visit/components/patient-visits-panel");
const { emptyConsultation, emptyPayment, newVisitResolver, toConsultationPayload } = await import("@/features/visit/components/consultation-payload");

const options = { doctors: [{ id: 4, name: "Dr. A. Kumar", speciality: "General Medicine" }], today: "2026-12-01", lastDate: "2026-12-01", canTakePayments: true };
const tokenSession = { sessionId: 1, name: "Morning", startTime: "09:00", endTime: "13:00", mode: "TOKEN", maxTokens: 30, nextToken: 13, tokensLeft: 18, full: false, closed: false };
const slotSession = { sessionId: 2, name: "Evening", startTime: "17:00", endTime: "20:00", mode: "SLOT", slotMinutes: 60, slots: [{ start: "17:00", end: "18:00", taken: false, past: false }, { start: "18:00", end: "19:00", taken: true, past: false }], slotsLeft: 1, closed: false };
const availability = (sessions = [tokenSession]) => ({ doctor: { id: 4, fullName: "Dr. A. Kumar", qualification: "MBBS, MD", speciality: "General Medicine", registrationNo: "KMC1", photoVersion: null }, visitDate: "2026-12-01", sessions, canGoOverLimit: false });
const quote = { visitType: "REVISIT", registrationFee: "0.00", consultationFee: "150.00", totalAmount: "150.00", freeRevisit: false };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(["%PDF-1.4"]) }));
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
  actions.visitAvailabilityAction.mockResolvedValue(availability());
  actions.visitQuoteAction.mockResolvedValue(quote);
});

async function chooseDoctor(user) {
  await user.click(screen.getByRole("combobox", { name: /Doctor/ }));
  await user.click(await screen.findByRole("option", { name: /Dr\. A\. Kumar/ }));
}

describe("consultation-payload", () => {
  it("drops payment rows with nothing in them and turns blanks into null", () => {
    const payload = toConsultationPayload({ ...emptyConsultation("2026-12-01"), doctorId: "4", sessionId: "1", payments: [emptyPayment(), { mode: "UPI", amount: "100", reference: "T1" }, { mode: "CASH", amount: "50", reference: "" }] });
    expect(payload).toEqual({ doctorId: "4", visitDate: "2026-12-01", sessionId: "1", slotStart: null, tokenNo: null, appointmentId: null, overLimit: false, payments: [{ mode: "UPI", amount: "100", reference: "T1" }, { mode: "CASH", amount: "50", reference: null }] });
  });

  it("shows the server's messages under the consultation for the New visit form", async () => {
    const { errors } = await newVisitResolver(7)({ consultation: emptyConsultation("2026-12-01") });
    expect(errors.consultation.doctorId.message).toBe("Choose the doctor.");
    expect(errors.consultation.sessionId.message).toBe("Choose the session.");
    const ok = await newVisitResolver(7)({ consultation: { ...emptyConsultation("2026-12-01"), doctorId: "4", sessionId: "1" } });
    expect(ok.errors).toEqual({});
    const bad = await newVisitResolver(7)({ consultation: { ...emptyConsultation("2026-12-01"), doctorId: "4", sessionId: "1", payments: [{ mode: "UPI", amount: "100", reference: "" }] } });
    expect(bad.errors.consultation.payments[0].reference.message).toBe("Enter the transaction or approval number.");
  });
});

describe("DoctorInfoCard", () => {
  const data = (patch = {}) => ({ availability: availability([tokenSession, slotSession]), availabilityError: null, loadingAvailability: false, quote, quoteError: null, loadingQuote: false, ...patch });

  it("asks for a doctor first", () => {
    render(<DoctorInfoCard doctors={options.doctors} doctorId="" data={data({ availability: null, quote: null })} />);
    expect(screen.getByText(/Choose a doctor to see/)).toBeTruthy();
  });

  it("shows the doctor, the sessions of the day with what is left, and the fees", () => {
    render(<DoctorInfoCard doctors={options.doctors} doctorId="4" data={data()} />);
    expect(screen.getByText("Dr. A. Kumar")).toBeTruthy();
    expect(screen.getByText("MBBS, MD")).toBeTruthy();
    expect(screen.getByText("Token · 18 of 30 left")).toBeTruthy();
    expect(screen.getByText("Time slot · 1 free (60 min)")).toBeTruthy();
    expect(screen.getAllByText("₹150.00", { selector: "dd" })).toHaveLength(2); // the consultation fee and the total
    expect(screen.getByText(/\(revisit\)/)).toBeTruthy();
  });

  it("adds the registration fee line for a patient being registered, and says when a revisit is free", () => {
    const { rerender } = render(<DoctorInfoCard doctors={options.doctors} doctorId="4" data={data({ quote: { ...quote, visitType: "NEW", registrationFee: "100.00", consultationFee: "300.00", totalAmount: "400.00" } })} />);
    expect(screen.getByText("Registration fee")).toBeTruthy();
    expect(screen.getByText("₹400.00")).toBeTruthy();
    rerender(<DoctorInfoCard doctors={options.doctors} doctorId="4" data={data({ quote: { ...quote, consultationFee: "0.00", totalAmount: "0.00", freeRevisit: true } })} />);
    expect(screen.getByText(/free revisit/)).toBeTruthy();
  });

  it("says when the doctor does not sit that day, and shows a fee problem", () => {
    render(<DoctorInfoCard doctors={options.doctors} doctorId="4" data={data({ availability: availability([]), quote: null, quoteError: "No consultation fee is set for this doctor." })} />);
    expect(screen.getByText("The doctor does not sit on this day.")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("No consultation fee is set for this doctor.");
  });
});

describe("NewVisitForm", () => {
  it("shows the sessions after the doctor is chosen, the token the patient will get and the fees", async () => {
    const user = userEvent.setup();
    render(<NewVisitForm patient={{ id: 7, uhid: "UH0000007", fullName: "Ajith Arjun" }} options={options} />);
    await chooseDoctor(user);
    expect(await screen.findByText(/token 13, 18 left/)).toBeTruthy();
    expect(actions.visitAvailabilityAction).toHaveBeenCalledWith({ doctorId: "4", visitDate: "2026-12-01" });
    await waitFor(() => expect(actions.visitQuoteAction).toHaveBeenCalledWith({ doctorId: "4", visitDate: "2026-12-01", patientId: 7, categoryId: null, withRegistration: false }));
  });

  it("books the chosen session with the payment, shows the receipt and then returns to the patient's visits", async () => {
    actions.bookVisitAction.mockResolvedValue({ visitId: 21, visitNo: "OP0000001", tokenNo: 13, slotStart: null });
    const user = userEvent.setup();
    render(<NewVisitForm patient={{ id: 7, uhid: "UH0000007", fullName: "Ajith Arjun" }} options={options} />);
    await chooseDoctor(user);
    await user.click(await screen.findByRole("radio", { name: /Morning/ }));
    expect(await screen.findByText("token 13")).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: /Pay the full ₹150.00/ }));
    await user.click(screen.getByRole("button", { name: "Book visit" }));
    await waitFor(() => expect(actions.bookVisitAction).toHaveBeenCalledWith({
      doctorId: "4", visitDate: "2026-12-01", sessionId: "1", slotStart: null, tokenNo: null, appointmentId: null, overLimit: false, payments: [{ mode: "CASH", amount: "150.00", reference: null }], patientId: 7,
    }));
    const receipt = await screen.findByTestId("visit-receipt");
    expect(await within(receipt).findByTestId("receipt-pdf")).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
    await user.click(within(receipt).getAllByRole("button", { name: "Close" }).find((b) => b.getAttribute("data-slot") !== "dialog-close"));
    expect(push).toHaveBeenCalledWith("/clinic/patients/7?tab=visits");
    expect(notifySaved).toHaveBeenCalledWith({ entity: "visit", name: "OP0000001 · token 13", isEdit: false });
  });

  it("will not book without a doctor and a session", async () => {
    const user = userEvent.setup();
    render(<NewVisitForm patient={{ id: 7, uhid: "UH0000007", fullName: "Ajith Arjun" }} options={options} />);
    await user.click(screen.getByRole("button", { name: "Book visit" }));
    expect(await screen.findByText("Choose the doctor.")).toBeTruthy();
    expect(actions.bookVisitAction).not.toHaveBeenCalled();
  });

  it("asks for a time when the session works by time slots, and marks a taken slot unavailable", async () => {
    actions.visitAvailabilityAction.mockResolvedValue(availability([slotSession]));
    const user = userEvent.setup();
    render(<NewVisitForm patient={{ id: 7, uhid: "UH0000007", fullName: "Ajith Arjun" }} options={options} />);
    await chooseDoctor(user);
    await user.click(await screen.findByRole("radio", { name: /Evening/ }));
    const slots = await screen.findByRole("radiogroup", { name: "Time slot" });
    expect(within(slots).getByRole("radio", { name: "18:00" }).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Book visit" }));
    expect(await screen.findByText("Choose a time.")).toBeTruthy();
    expect(actions.bookVisitAction).not.toHaveBeenCalled();
    await user.click(within(slots).getByRole("radio", { name: "17:00" }));
    actions.bookVisitAction.mockResolvedValue({ visitId: 22, visitNo: "OP0000002", tokenNo: null, slotStart: "17:00" });
    await user.click(screen.getByRole("button", { name: "Book visit" }));
    await waitFor(() => expect(actions.bookVisitAction).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "2", slotStart: "17:00" })));
  });

  it("shows a refusal from the server, such as a full session", async () => {
    actions.bookVisitAction.mockResolvedValue({ __actionError: "All 30 tokens of this session are given. Choose another session or day." });
    const user = userEvent.setup();
    render(<NewVisitForm patient={{ id: 7, uhid: "UH0000007", fullName: "Ajith Arjun" }} options={options} />);
    await chooseDoctor(user);
    await user.click(await screen.findByRole("radio", { name: /Morning/ }));
    await user.click(screen.getByRole("button", { name: "Book visit" }));
    expect(await screen.findByText(/All 30 tokens/)).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
  });

  it("takes no payment here for a user without the payment right", () => {
    render(<NewVisitForm patient={{ id: 7, uhid: "UH0000007", fullName: "Ajith Arjun" }} options={{ ...options, canTakePayments: false }} />);
    expect(screen.getByText(/Payment is not taken here/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Add payment/ })).toBeNull();
  });
});

describe("CancelVisitDialog", () => {
  it("cancels an unpaid visit with a reason and says its place is free", async () => {
    actions.cancelVisitAction.mockResolvedValue({ visitId: 21, visitNo: "OP0000001", refund: null });
    const user = userEvent.setup();
    render(<CancelVisitDialog visit={{ id: 21, visitNo: "OP0000001", refundable: "0.00", registrationFee: "0.00" }} canRefund={false} />);
    await user.click(screen.getByRole("button", { name: "Cancel visit OP0000001" }));
    await user.click(screen.getByRole("button", { name: "Cancel visit" }));
    expect(await screen.findByText("Give a reason for the cancellation.")).toBeTruthy();
    await user.type(screen.getByLabelText("Reason"), "Patient called");
    await user.click(screen.getByRole("button", { name: "Cancel visit" }));
    await waitFor(() => expect(actions.cancelVisitAction).toHaveBeenCalledWith(21, { reason: "Patient called", refund: null }));
    expect(toast.success).toHaveBeenCalledWith("Visit cancelled", expect.objectContaining({ description: expect.stringContaining("free again") }));
    expect(refresh).toHaveBeenCalled();
  });

  it("returns the money of a paid visit and asks how", async () => {
    actions.cancelVisitAction.mockResolvedValue({ visitId: 21, visitNo: "OP0000001", refund: { refundNo: "RF0000001", amount: "400.00", mode: "CASH" } });
    const user = userEvent.setup();
    render(<CancelVisitDialog visit={{ id: 21, visitNo: "OP0000001", refundable: "300.00", registrationFee: "100.00" }} canRefund />);
    await user.click(screen.getByRole("button", { name: "Cancel visit OP0000001" }));
    expect(screen.getByText(/of the consultation was received and goes back/)).toBeTruthy();
    expect(screen.getByText("₹300.00")).toBeTruthy();
    expect(screen.getByText(/registration fee \(₹100.00\) is not refunded/)).toBeTruthy();
    expect(screen.getByText(/keeps their patient number/)).toBeTruthy();
    await user.type(screen.getByLabelText("Reason"), "Doctor on leave");
    await user.click(screen.getByRole("button", { name: "Cancel visit" }));
    await waitFor(() => expect(actions.cancelVisitAction).toHaveBeenCalledWith(21, { reason: "Doctor on leave", refund: { mode: "CASH", reference: null } }));
  });

  it("cannot be finished without the refund right when money was taken", async () => {
    const user = userEvent.setup();
    render(<CancelVisitDialog visit={{ id: 21, visitNo: "OP0000001", refundable: "300.00", registrationFee: "100.00" }} canRefund={false} />);
    await user.click(screen.getByRole("button", { name: "Cancel visit OP0000001" }));
    expect(screen.getByText(/needs the refund right/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel visit" }).disabled).toBe(true);
  });
});

describe("PatientVisitsPanel", () => {
  const visit = (patch = {}) => ({ id: 21, visitNo: "OP0000001", visitType: "NEW", visitDate: "2026-12-01", sessionName: "Morning", doctorName: "Dr. A. Kumar", tokenNo: 5, slotStart: null, slotEnd: null, totalAmount: "400.00", paymentStatus: "PAID", refundable: "300.00", registrationFee: "100.00", status: "BOOKED", ...patch });

  it("lists the visits with token or time, bill and payment status", () => {
    render(<PatientVisitsPanel patientId={7} canBook canCancel canRefund visits={[visit(), visit({ id: 22, visitNo: "OP0000002", tokenNo: null, slotStart: "17:00", slotEnd: "18:00", visitType: "REVISIT", paymentStatus: "UNPAID", refundable: "0.00", registrationFee: "0.00" })]} />);
    expect(screen.getByText("Token 5")).toBeTruthy();
    expect(screen.getByText("17:00–18:00")).toBeTruthy();
    expect(screen.getByText("Paid")).toBeTruthy();
    expect(screen.getByText("Unpaid")).toBeTruthy();
    expect(screen.getByText("Revisit")).toBeTruthy();
    expect(screen.getByRole("link", { name: /New visit/ }).getAttribute("href")).toBe("/clinic/patients/7/visits/new");
  });

  it("offers Cancel only for a booked visit and only with the right, and the New visit button only to someone who may book", () => {
    const { unmount } = render(<PatientVisitsPanel patientId={7} canBook={false} canCancel canRefund visits={[visit(), visit({ id: 22, visitNo: "OP0000002", status: "CANCELLED", paymentStatus: "CANCELLED" })]} />);
    expect(screen.getAllByRole("button", { name: /Cancel visit/ })).toHaveLength(1);
    expect(screen.getByText("Cancelled")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /New visit/ })).toBeNull();
    unmount();
    render(<PatientVisitsPanel patientId={7} canBook canCancel={false} canRefund={false} visits={[visit()]} />);
    expect(screen.queryByRole("button", { name: /Cancel visit/ })).toBeNull();
  });

  it("says when there are no visits", () => {
    render(<PatientVisitsPanel patientId={7} canBook canCancel canRefund visits={[]} />);
    expect(screen.getByText("No visits yet.")).toBeTruthy();
  });
});
