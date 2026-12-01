// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/features/patient/actions/patient-actions", () => ({
  registerPatientAction: vi.fn(),
  updatePatientAction: vi.fn(),
  checkPatientDuplicatesAction: vi.fn(),
  setPatientActiveAction: vi.fn(),
  uploadPatientPhotoAction: vi.fn(),
  removePatientPhotoAction: vi.fn(),
}));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

const actions = await import("@/features/patient/actions/patient-actions");
const { notifySaved } = await import("@/lib/notify");
const { PatientForm } = await import("@/features/patient/components/patient-form");
const { PatientRecordHeader } = await import("@/features/patient/components/patient-record-header");
const { toFormValues, toRegisterPayload } = await import("@/features/patient/components/patient-form-payload");

const today = new Date("2026-11-28T00:00:00Z");
const patient = (patch = {}) => ({
  id: 7, uhid: "UH0000007", fullName: "Ajith Arjun", dateOfBirth: "1990-05-05", dobIsEstimated: false, gender: "MALE", mobileNo: "9847012345",
  altMobileNo: null, email: null, categoryId: 1, categoryName: "General", isActive: true, ...patch,
});
const address = { line1: "12 Temple Road", line2: null, city: "Kollam", district: null, state: "Kerala", pincode: "691001" };
const contact = { id: 1, contactName: "Meera Arjun", relationshipId: 2, relationshipName: "Spouse", mobileNo: "9000000001" };
const options = { categories: [{ id: 1, name: "General" }], relationships: [{ id: 2, name: "Spouse" }] };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("toFormValues", () => {
  it("fills the form from the record, with blanks for what is not there", () => {
    const values = toFormValues({ patient: patient(), address, contact }, today);
    expect(values).toMatchObject({
      fullName: "Ajith Arjun", dobMode: "dob", dateOfBirth: "1990-05-05", ageYears: "", gender: "MALE", categoryId: "1", mobileNo: "9847012345",
      altMobileNo: "", email: "", address: { line1: "12 Temple Road", line2: "", city: "Kollam", pincode: "691001" },
      emergencyContact: { contactName: "Meera Arjun", relationshipId: "2", mobileNo: "9000000001" },
    });
  });

  it("shows an estimated birth date as the age again", () => {
    const values = toFormValues({ patient: patient({ dobIsEstimated: true, dateOfBirth: "1996-01-01" }), address, contact: null }, today);
    expect(values).toMatchObject({ dobMode: "age", dateOfBirth: "", ageYears: "30", emergencyContact: { contactName: "", relationshipId: "", mobileNo: "" } });
  });

  it("turns back into the same payload the server was given", () => {
    const payload = toRegisterPayload(toFormValues({ patient: patient(), address, contact }, today));
    expect(payload).toMatchObject({ fullName: "Ajith Arjun", dateOfBirth: "1990-05-05", categoryId: "1", altMobileNo: null, email: null, emergencyContact: { relationshipId: "2" } });
  });
});

describe("PatientForm — edit", () => {
  const initial = () => ({ id: 7, uhid: "UH0000007", values: toFormValues({ patient: patient(), address, contact }, today) });

  it("starts with the patient's own values and the UHID shown", () => {
    render(<PatientForm options={options} initial={initial()} />);
    expect(screen.getByLabelText(/Full name/).value).toBe("Ajith Arjun");
    expect(screen.getByLabelText(/^Mobile number/).value).toBe("9847012345");
    expect(screen.getByLabelText(/Present address/).value).toBe("12 Temple Road");
    expect(screen.getByText("UHID UH0000007")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
  });

  it("saves through the update action and returns to the record, without a duplicate check", async () => {
    actions.updatePatientAction.mockResolvedValue({ id: 7, uhid: "UH0000007" });
    const user = userEvent.setup();
    render(<PatientForm options={options} initial={initial()} />);
    await user.clear(screen.getByLabelText(/^Mobile number/));
    await user.type(screen.getByLabelText(/^Mobile number/), "9847099999");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(actions.updatePatientAction).toHaveBeenCalledWith(7, expect.objectContaining({ mobileNo: "9847099999", fullName: "Ajith Arjun" })));
    expect(push).toHaveBeenCalledWith("/clinic/patients/7");
    expect(notifySaved).toHaveBeenCalledWith({ entity: "patient", name: "UH0000007", isEdit: true });
    expect(actions.registerPatientAction).not.toHaveBeenCalled();
    expect(actions.checkPatientDuplicatesAction).not.toHaveBeenCalled();
  });

  it("returns to the list, not the record, when the user may not open the record page", async () => {
    actions.updatePatientAction.mockResolvedValue({ id: 7, uhid: "UH0000007" });
    const user = userEvent.setup();
    render(<PatientForm options={options} initial={initial()} canOpenRecord={false} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/clinic/patients?q=UH0000007"));
  });

  it("does not save a cleared required field", async () => {
    const user = userEvent.setup();
    render(<PatientForm options={options} initial={initial()} />);
    await user.clear(screen.getByLabelText(/Present address/));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Enter the address.")).toBeTruthy();
    expect(actions.updatePatientAction).not.toHaveBeenCalled();
  });
});

describe("PatientRecordHeader — edit link", () => {
  it("links to the edit page only with the edit right", () => {
    const { rerender } = render(<PatientRecordHeader patient={patient()} allergies={[]} canDeactivate={false} today={today} />);
    expect(screen.queryByRole("link", { name: /Edit/ })).toBeNull();
    rerender(<PatientRecordHeader patient={patient()} allergies={[]} canDeactivate={false} canEdit today={today} />);
    expect(screen.getByRole("link", { name: /Edit/ }).getAttribute("href")).toBe("/clinic/patients/7/edit");
  });
});

describe("PatientForm — edit: duplicate warning and the emergency contact", () => {
  const initial = () => ({ id: 7, uhid: "UH0000007", values: toFormValues({ patient: patient(), address, contact }, today) });
  const other = { id: 5, uhid: "UH0000005", fullName: "Ajith Arjun", dateOfBirth: "1990-05-05", dobIsEstimated: false, mobileNo: "9847099999", isActive: true, level: "STRONG", reasons: ["SAME_MOBILE", "SAME_NAME"] };

  it("does not check for duplicates until the name, mobile number or birth date is changed", async () => {
    render(<PatientForm options={options} initial={initial()} />);
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(actions.checkPatientDuplicatesAction).not.toHaveBeenCalled();
  });

  it("warns about another patient with the same details, excludes itself, and still saves without a confirmation", async () => {
    actions.checkPatientDuplicatesAction.mockResolvedValue([other]);
    actions.updatePatientAction.mockResolvedValue({ id: 7, uhid: "UH0000007" });
    const user = userEvent.setup();
    render(<PatientForm options={options} initial={initial()} />);
    await user.clear(screen.getByLabelText(/^Mobile number/));
    await user.type(screen.getByLabelText(/^Mobile number/), "9847099999");
    await waitFor(() => expect(actions.checkPatientDuplicatesAction).toHaveBeenCalledWith(expect.objectContaining({ mobileNo: "9847099999", excludePatientId: 7 })), { timeout: 3000 });
    expect(await screen.findByText("Another patient has the same details.")).toBeTruthy();
    expect(screen.getByText("UH0000005")).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /Register anyway/ })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(actions.updatePatientAction).toHaveBeenCalled());
  });

  it("removes the saved emergency contact when asked", async () => {
    actions.updatePatientAction.mockResolvedValue({ id: 7, uhid: "UH0000007" });
    const user = userEvent.setup();
    render(<PatientForm options={options} initial={initial()} />);
    await user.click(screen.getByRole("checkbox", { name: /Remove this emergency contact/ }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(actions.updatePatientAction).toHaveBeenCalledWith(7, expect.objectContaining({ emergencyContact: null, removeEmergencyContact: true })));
  });

  it("offers no remove box when there is no saved contact", () => {
    const noContact = { id: 7, uhid: "UH0000007", values: toFormValues({ patient: patient(), address, contact: null }, today) };
    render(<PatientForm options={options} initial={noContact} />);
    expect(screen.queryByRole("checkbox", { name: /Remove this emergency contact/ })).toBeNull();
  });
});
