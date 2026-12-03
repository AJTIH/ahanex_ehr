// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled } from "../../../../test-support/dom.js";

const push = vi.fn();
const back = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back, refresh: vi.fn() }) }));
vi.mock("@/features/patient/actions/patient-actions", () => ({ registerPatientAction: vi.fn(), checkPatientDuplicatesAction: vi.fn(), addressLocalitiesAction: vi.fn(), addressPincodeAction: vi.fn(), revealPatientIdAction: vi.fn(), uploadPatientPhotoAction: vi.fn(), openPatientDocumentAction: vi.fn(), removePatientDocumentAction: vi.fn() }));
vi.mock("@/features/file/components/pdf-canvas-viewer", () => ({ PdfCanvasViewer: () => <div data-testid="receipt-pdf" /> }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));
vi.mock("@/features/visit/actions/visit-actions", () => ({ visitAvailabilityAction: vi.fn(), visitQuoteAction: vi.fn(), bookVisitAction: vi.fn(), cancelVisitAction: vi.fn(), addVisitPaymentAction: vi.fn() }));

const { registerPatientAction, checkPatientDuplicatesAction, addressLocalitiesAction, addressPincodeAction } = await import("@/features/patient/actions/patient-actions");
const { notifySaved } = await import("@/lib/notify");
const visitActions = await import("@/features/visit/actions/visit-actions");
const { PatientForm } = await import("@/features/patient/components/patient-form");
const { EMPTY_VALUES } = await import("@/features/patient/components/patient-form-payload");
const { PatientDuplicatePanel } = await import("@/features/patient/components/patient-duplicate-panel");

const options = { categories: [{ id: 1, name: "General" }], relationships: [{ id: 2, name: "Spouse" }] };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(["%PDF-1.4"]) }));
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

  it("registers the patient together with the consultation and the payment, and shows the receipt in a modal that returns to the registration page", async () => {
    registerPatientAction.mockResolvedValue({ id: 9, uhid: "UH0000009", visit: { visitId: 21, visitNo: "OP0000001", tokenNo: 13, slotStart: null } });
    const user = userEvent.setup();
    render(<PatientForm options={options} booking={booking} />);
    await user.type(screen.getByLabelText(/Full name/), "Ajith Arjun");
    await pick(user, /Gender/, "Male");
    await user.type(screen.getByLabelText(/^Date of birth/), "1990-05-05");
    await pick(user, /Patient category/, "General");
    await user.type(screen.getByLabelText(/^Mobile number/), "9847012345");
    await user.type(screen.getByLabelText(/Present address/), "12 Temple Road");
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
    expect(payload.consultation).toEqual({ doctorId: "4", visitDate: "2026-12-01", sessionId: "1", slotStart: null, tokenNo: null, appointmentId: null, overLimit: false, payments: [{ mode: "CASH", amount: "400.00", reference: null }] });
    // The receipt PDF is fetched and shown in a modal; nothing redirects until it is closed.
    const receipt = await screen.findByTestId("visit-receipt");
    expect(within(receipt).getByText("Receipt OP0000001")).toBeTruthy();
    expect(await within(receipt).findByTestId("receipt-pdf")).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith("/api/visits/21/receipt", { credentials: "same-origin" });
    expect(push).not.toHaveBeenCalled();
    await user.click(within(receipt).getAllByRole("button", { name: "Close" }).find((b) => b.getAttribute("data-slot") !== "dialog-close"));
    expect(push).toHaveBeenCalledWith("/clinic/registration");
    expect(push).not.toHaveBeenCalledWith(expect.stringContaining("/clinic/patients/9"));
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

  it("asks the present address, then the pincode, the city / town, the district, the state and the landmark", () => {
    render(<PatientForm options={{ ...options, places }} />);
    const order = ["Present address", "Pincode", "City / town", "District", "State", "Landmark"].map((label) => screen.getByLabelText(label));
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
    expect(screen.queryByText("District and state filled from the pincode.")).toBeNull(); // the hint was removed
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

describe("PatientForm — tabs, statutory information, documents and photo", () => {
  it("has three tabs and opens the one with a wrong field when saving", async () => {
    const user = userEvent.setup();
    render(<PatientForm options={options} />);
    expect(screen.getByRole("tab", { name: /Patient details/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Address and statutory information/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Document and photo/ })).toBeTruthy();
    await user.type(screen.getByLabelText("Full name"), "Ajith Arjun");
    await user.click(screen.getByRole("button", { name: "Register patient" }));
    // The present address is on the first tab: it stays (or comes back) in view with its message.
    await screen.findByText("Enter the address.");
    expect(screen.getByRole("tab", { name: /Patient details/ }).getAttribute("data-state")).toBe("active");
  });

  it("asks the permanent address on tab 2, a copy of the present one that can be changed", async () => {
    const user = userEvent.setup();
    render(<PatientForm options={options} />);
    await user.type(screen.getByLabelText(/Present address/), "12 Temple Road");
    await user.type(screen.getByLabelText("Pincode"), "691001");
    await user.click(screen.getByRole("tab", { name: /Address and statutory/ }));
    expect(screen.getByLabelText("Permanent address").value).toBe("12 Temple Road");
    expect(screen.getByLabelText("Permanent pincode").value).toBe("691001");
    expect(isDisabled(screen.getByLabelText("Permanent address"))).toBe(true);
    await user.click(screen.getByLabelText("Same as the present address"));
    expect(isDisabled(screen.getByLabelText("Permanent address"))).toBe(false);
    expect(screen.getByLabelText("Permanent address").value).toBe("12 Temple Road");
    await user.clear(screen.getByLabelText("Permanent address"));
    await user.type(screen.getByLabelText("Permanent address"), "5 Hill View");
    expect(screen.getByLabelText(/Present address/).value).toBe("12 Temple Road");
  });

  it("lists the document types, each with its own upload, and a separate reference documents section on registration", async () => {
    const user = userEvent.setup();
    render(<PatientForm options={options} rights={{ canAddDocuments: true }} />);
    await user.click(screen.getByRole("tab", { name: /Document and photo/ }));
    const list = within(screen.getByRole("region", { name: "Documents" }));
    for (const label of ["ID proof", "Address proof", "Referral letter", "Previous report", "Other"]) expect(list.getByText(label)).toBeTruthy();
    expect(list.getAllByText("Not uploaded").length).toBe(5);
    expect(screen.getByRole("region", { name: "Reference documents" })).toBeTruthy();
  });

  it("asks for the Aadhaar, ABHA and one other ID, and checks their format", async () => {
    const user = userEvent.setup();
    render(<PatientForm options={options} />);
    await user.click(screen.getByRole("tab", { name: /Address and statutory/ }));
    await user.type(screen.getByLabelText("Aadhaar number"), "1234");
    await user.type(screen.getByLabelText("ABHA number"), "12");
    await user.click(screen.getByRole("button", { name: "Register patient" }));
    expect(await screen.findByText("Enter the 12 digit Aadhaar number.")).toBeTruthy();
    expect(screen.getByText("Enter the 14 digit ABHA number.")).toBeTruthy();
    expect(registerPatientAction).not.toHaveBeenCalled();
  });

  it("shows a saved identifier only as its last four, and offers Show only with the reveal right", async () => {
    const initial = {
      id: 5,
      uhid: "UH0000005",
      ids: { aadhaar: { present: true, last4: "0123" }, abha: { present: false, last4: null }, otherId: { present: false, last4: null, type: null } },
      values: { ...EMPTY_VALUES, fullName: "Ajith Arjun", dateOfBirth: "1990-05-05", gender: "MALE", categoryId: "1", mobileNo: "9847012345", address: { ...EMPTY_VALUES.address, line1: "12 Temple Road" } },
    };
    const user = userEvent.setup();
    const { unmount } = render(<PatientForm options={options} initial={initial} />);
    await user.click(screen.getByRole("tab", { name: /Address and statutory/ }));
    expect(screen.getByLabelText("Aadhaar number").getAttribute("placeholder")).toContain("••••0123");
    expect(screen.queryByRole("button", { name: "Show number" })).toBeNull();
    unmount();
    render(<PatientForm options={options} initial={initial} rights={{ canRevealIds: true }} />);
    await user.click(screen.getByRole("tab", { name: /Address and statutory/ }));
    expect(screen.getByRole("button", { name: "Show number" })).toBeTruthy();
  });

  it("explains when the user may not add a photo or documents", async () => {
    const user = userEvent.setup();
    render(<PatientForm options={options} rights={{}} />);
    await user.click(screen.getByRole("tab", { name: /Document and photo/ }));
    expect(screen.getByText("You do not have the right to add a patient photo.")).toBeTruthy();
    expect(screen.getByText("You do not have the right to upload patient documents.")).toBeTruthy();
  });
});
