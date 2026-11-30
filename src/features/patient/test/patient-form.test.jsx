// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled } from "../../../../test-support/dom.js";

const push = vi.fn();
const back = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back, refresh: vi.fn() }) }));
vi.mock("@/features/patient/actions/patient-actions", () => ({ registerPatientAction: vi.fn(), checkPatientDuplicatesAction: vi.fn(), addressLocalitiesAction: vi.fn(), addressPincodeAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));
vi.mock("@/features/visit/actions/visit-actions", () => ({ visitAvailabilityAction: vi.fn(), visitQuoteAction: vi.fn(), bookVisitAction: vi.fn(), cancelVisitAction: vi.fn(), addVisitPaymentAction: vi.fn() }));

const { registerPatientAction, checkPatientDuplicatesAction, addressLocalitiesAction, addressPincodeAction } = await import("@/features/patient/actions/patient-actions");
const { notifySaved } = await import("@/lib/notify");
const visitActions = await import("@/features/visit/actions/visit-actions");
const { PatientForm } = await import("@/features/patient/components/patient-form");
const { PatientDuplicatePanel } = await import("@/features/patient/components/patient-duplicate-panel");

const options = { categories: [{ id: 1, name: "General" }], relationships: [{ id: 2, name: "Spouse" }] };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
  checkPatientDuplicatesAction.mockResolvedValue([]);
});

describe("PatientForm", () => {
  it("shows the field errors and does not submit an empty form", async () => {
    const user = userEvent.setup();
    render(<PatientForm options={options} />);
    await user.click(screen.getByRole("button", { name: "Register patient" }));
    expect(await screen.findByText("Enter the address.")).toBeTruthy();
    expect(screen.getByText("Enter a 10 digit mobile number.")).toBeTruthy();
    expect(registerPatientAction).not.toHaveBeenCalled();
  });

  it("switches between the date of birth and the age", async () => {
    const user = userEvent.setup();
    render(<PatientForm options={options} />);
    expect(screen.getByLabelText("Date of birth")).toBeTruthy();
    await user.click(screen.getByLabelText("Only the age"));
    expect(screen.getByLabelText("Age in years")).toBeTruthy();
    expect(screen.queryByLabelText("Date of birth")).toBeNull();
  });

  it("asks the server for duplicates once the name, mobile number and date of birth are filled in", async () => {
    const user = userEvent.setup();
    render(<PatientForm options={options} />);
    await user.type(screen.getByLabelText(/Full name/), "Ajith Arjun");
    await user.type(screen.getByLabelText(/^Mobile number/), "9847012345");
    await user.type(screen.getByLabelText(/^Date of birth/), "1990-05-05");
    await waitFor(() => expect(checkPatientDuplicatesAction).toHaveBeenCalledWith({ fullName: "Ajith Arjun", mobileNo: "9847012345", dateOfBirth: "1990-05-05" }), { timeout: 3000 });
  });

  it("disables saving while offline", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    render(<PatientForm options={options} />);
    expect(isDisabled(screen.getByRole("button", { name: "Register patient" }))).toBe(true);
  });
});

describe("PatientDuplicatePanel", () => {
  const strong = { id: 5, uhid: "UH0000005", fullName: "Ajith Arjun", dateOfBirth: "1990-05-05", dobIsEstimated: false, mobileNo: "9847012345", isActive: true, level: "STRONG", reasons: ["SAME_MOBILE", "SAME_NAME"] };
  const possible = { ...strong, id: 6, uhid: "UH0000006", level: "POSSIBLE", reasons: ["SHARED_MOBILE"] };

  it("shows nothing without matches", () => {
    const { container } = render(<PatientDuplicatePanel duplicates={[]} confirmed={false} onConfirmedChange={() => {}} />);
    expect(container.textContent).toBe("");
  });

  it("lists a strong match and asks for confirmation", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<PatientDuplicatePanel duplicates={[strong]} confirmed={false} onConfirmedChange={onChange} />);
    expect(screen.getByText("This patient may already be registered.")).toBeTruthy();
    expect(screen.getByText("UH0000005")).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: /Register anyway/ }));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("only warns about a possible match, with no confirmation box", () => {
    render(<PatientDuplicatePanel duplicates={[possible]} confirmed={false} onConfirmedChange={() => {}} />);
    expect(screen.getByText("These patients look similar.")).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});

describe("PatientForm — register with the first consultation", () => {
  const booking = { doctors: [{ id: 4, name: "Dr. A. Kumar", speciality: "General" }], today: "2026-12-01", lastDate: "2026-12-01", canTakePayments: true };
  const session = { sessionId: 1, name: "Morning", startTime: "09:00", endTime: "13:00", mode: "TOKEN", maxTokens: 30, nextToken: 13, tokensLeft: 18, full: false, closed: false };
  const fees = { visitType: "NEW", registrationFee: "100.00", consultationFee: "300.00", totalAmount: "400.00", freeRevisit: false };

  beforeEach(() => {
    visitActions.visitAvailabilityAction.mockResolvedValue({ doctor: { id: 4, fullName: "Dr. A. Kumar", qualification: "MBBS", speciality: "General", registrationNo: "K1", photoVersion: null }, visitDate: "2026-12-01", sessions: [session], canGoOverLimit: false });
    visitActions.visitQuoteAction.mockResolvedValue(fees);
  });

  async function pick(user, name, optionName) {
    await user.click(screen.getByRole("combobox", { name }));
    await user.click(await screen.findByRole("option", { name: optionName }));
  }

  it("shows the Consultation card, and today's visit date at the top instead of a date field", () => {
    render(<PatientForm options={options} booking={booking} />);
    expect(screen.getByText("Consultation")).toBeTruthy();
    expect(screen.queryByLabelText(/Visit date/)).toBeNull();
    expect(document.querySelector('time[datetime="2026-12-01"]')).toBeTruthy();
    expect(screen.queryByLabelText(/Address line 2/)).toBeNull();
  });

  it("will not register without the doctor and the session", async () => {
    const user = userEvent.setup();
    render(<PatientForm options={options} booking={booking} />);
    await user.click(screen.getByRole("button", { name: "Register patient" }));
    expect(await screen.findByText("Choose the doctor.")).toBeTruthy();
    expect(registerPatientAction).not.toHaveBeenCalled();
  });

  it("registers the patient together with the consultation and the payment, and opens the record on its Visits tab", async () => {
    registerPatientAction.mockResolvedValue({ id: 9, uhid: "UH0000009", visit: { visitId: 21, visitNo: "OP0000001", tokenNo: 13, slotStart: null } });
    const user = userEvent.setup();
    render(<PatientForm options={options} booking={booking} />);
    await user.type(screen.getByLabelText(/Full name/), "Ajith Arjun");
    await pick(user, /Gender/, "Male");
    await user.type(screen.getByLabelText(/^Date of birth/), "1990-05-05");
    await pick(user, /Patient category/, "General");
    await user.type(screen.getByLabelText(/^Mobile number/), "9847012345");
    await user.type(screen.getByLabelText(/Address line 1/), "12 Temple Road");
    await pick(user, /^Doctor/, /Dr\. A\. Kumar/);
    // The Session list stays disabled until the doctor's sessions for the day have loaded.
    await waitFor(() => expect(screen.getByRole("combobox", { name: /^Session/ }).hasAttribute("disabled")).toBe(false));
    await pick(user, /^Session/, /Morning/);
    await user.click(screen.getByRole("button", { name: "Register patient" }));
    // The payment is asked for in a dialog; nothing is saved until one is entered.
    expect(await screen.findByRole("dialog")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save and register" }));
    expect(await screen.findByText(/cannot be registered without a payment/)).toBeTruthy();
    expect(registerPatientAction).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: /Pay the full ₹400.00/ }));
    await user.click(screen.getByRole("button", { name: "Save and register" }));

    await waitFor(() => expect(registerPatientAction).toHaveBeenCalled());
    const payload = registerPatientAction.mock.calls[0][0];
    expect(payload.fullName).toBe("Ajith Arjun");
    expect(payload.consultation).toEqual({ doctorId: "4", visitDate: "2026-12-01", sessionId: "1", slotStart: null, overLimit: false, payments: [{ mode: "CASH", amount: "400.00", reference: null }] });
    expect(push).toHaveBeenCalledWith("/clinic/patients/9?tab=visits");
    expect(notifySaved).toHaveBeenCalledWith({ entity: "patient", name: "UH0000009 · token 13", isEdit: false });
    expect(visitActions.visitQuoteAction).toHaveBeenCalledWith(expect.objectContaining({ withRegistration: true, categoryId: "1" }));
  }, 30000); // a long, many-step form test: slower than the 5 s default on a busy machine
});

describe("PatientForm address lists", () => {
  const places = {
    states: ["Kerala"],
    districts: [{ name: "Ernakulam", state: "Kerala" }],
  };

  it("keeps the State, District and City / town boxes as free text when no lists are given", () => {
    render(<PatientForm options={options} />);
    for (const label of ["State", "District", "City / town"]) expect(screen.getByLabelText(label).tagName).toBe("INPUT");
  });

  it("starts the address with the pincode, then the city / town, the district and the state, and has a Landmark box", () => {
    render(<PatientForm options={{ ...options, places }} />);
    const order = ["Address line 1", "Landmark", "Pincode", "City / town", "District", "State"].map((label) => screen.getByLabelText(label));
    for (let i = 1; i < order.length; i += 1) expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING, `box ${i}`).toBeTruthy();
  });

  it("fills the state, the district and the only city / town when a pincode is typed", async () => {
    addressPincodeAction.mockResolvedValue([{ name: "Edanad", pincode: "691001", district: "Ernakulam", state: "Kerala" }]);
    addressLocalitiesAction.mockResolvedValue([{ name: "Edanad", pincode: "691001" }]);
    const user = userEvent.setup();
    render(<PatientForm options={{ ...options, places }} />);
    await user.type(screen.getByLabelText("Pincode"), "691001");
    await waitFor(() => expect(addressPincodeAction).toHaveBeenCalledWith({ pincode: "691001" }));
    await waitFor(() => expect(screen.getByLabelText("State").textContent).toContain("Kerala"));
    expect(screen.getByLabelText("District").textContent).toContain("Ernakulam");
    expect(await screen.findByText("District and state filled from the pincode.")).toBeTruthy();
  });

  it("does not look anything up until the pincode has 6 digits, and says so when the pincode is not in the lists", async () => {
    addressPincodeAction.mockResolvedValue([]);
    const user = userEvent.setup();
    render(<PatientForm options={{ ...options, places }} />);
    await user.type(screen.getByLabelText("Pincode"), "69100");
    expect(addressPincodeAction).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("Pincode"), "9");
    expect(await screen.findByText(/not in the lists/)).toBeTruthy();
  });

  it("asks the State from a list when the lists are given, and keeps the pincode box", () => {
    render(<PatientForm options={{ ...options, places }} />);
    expect(screen.getByLabelText("State").getAttribute("role")).toBe("combobox");
    expect(screen.getByLabelText("Pincode").tagName).toBe("INPUT");
  });
});
