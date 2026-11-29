// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh }) }));
vi.mock("@/features/patient/actions/patient-actions", () => ({
  setPatientActiveAction: vi.fn(),
  uploadPatientPhotoAction: vi.fn(),
  removePatientPhotoAction: vi.fn(),
  updateMedicalHistoryAction: vi.fn(),
  addAllergyAction: vi.fn(),
  updateAllergyAction: vi.fn(),
}));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

const actions = await import("@/features/patient/actions/patient-actions");
const { PatientRecordHeader } = await import("@/features/patient/components/patient-record-header");
const { PatientOverviewPanel, PatientContactsPanel } = await import("@/features/patient/components/patient-overview-panels");
const { PatientClinicalPanel } = await import("@/features/patient/components/patient-clinical-panel");

const today = new Date("2026-11-28T00:00:00Z");
const patient = (patch = {}) => ({
  id: 7, uhid: "UH0000007", fullName: "Ajith Arjun", dateOfBirth: "1990-05-05", dobIsEstimated: false, gender: "MALE", mobileNo: "9847012345",
  altMobileNo: null, email: null, categoryName: "General", medicalHistory: null, isActive: true, registeredAt: "2026-11-01T00:00:00.000Z", ...patch,
});
const allergy = (patch = {}) => ({ id: 3, allergen: "Penicillin", reaction: "Rash", severity: "SEVERE", isActive: true, ...patch });

beforeEach(() => vi.clearAllMocks());

describe("PatientRecordHeader", () => {
  it("shows the name, UHID, age, gender, category and status", () => {
    render(<PatientRecordHeader patient={patient()} allergies={[]} canDeactivate={false} today={today} />);
    expect(screen.getByRole("heading", { name: "Ajith Arjun" })).toBeTruthy();
    expect(screen.getByText("UH0000007")).toBeTruthy();
    expect(screen.getByText(/36 years · Male · General/)).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("raises an allergy alert naming the allergens and the severe count", () => {
    render(<PatientRecordHeader patient={patient()} allergies={[allergy(), allergy({ id: 4, allergen: "Dust", severity: "MILD" })]} canDeactivate={false} today={today} />);
    const alert = screen.getByRole("status");
    expect(alert.textContent).toContain("2 allergies · 1 severe");
    expect(alert.textContent).toContain("Penicillin, Dust");
  });

  it("offers deactivate only with the right, and reactivate for an inactive patient", () => {
    const { rerender } = render(<PatientRecordHeader patient={patient()} allergies={[]} canDeactivate={false} today={today} />);
    expect(screen.queryByRole("button", { name: /activate/i })).toBeNull();
    rerender(<PatientRecordHeader patient={patient()} allergies={[]} canDeactivate today={today} />);
    expect(screen.getByRole("button", { name: "Deactivate" })).toBeTruthy();
    rerender(<PatientRecordHeader patient={patient({ isActive: false })} allergies={[]} canDeactivate today={today} />);
    expect(screen.getByRole("button", { name: "Reactivate" })).toBeTruthy();
    expect(screen.getByText("Inactive")).toBeTruthy();
  });

  it("asks for a reason before deactivating", async () => {
    const user = userEvent.setup();
    render(<PatientRecordHeader patient={patient()} allergies={[]} canDeactivate today={today} />);
    await user.click(screen.getByRole("button", { name: "Deactivate" }));
    await user.click(screen.getAllByRole("button", { name: "Deactivate" }).at(-1));
    expect(await screen.findByText("Give a reason for deactivating the patient.")).toBeTruthy();
    expect(actions.setPatientActiveAction).not.toHaveBeenCalled();
  });
});

describe("overview panels", () => {
  it("marks an estimated date of birth", () => {
    render(<PatientOverviewPanel patient={patient({ dobIsEstimated: true, dateOfBirth: "1996-01-01" })} today={today} />);
    expect(screen.getByText(/01\/01\/1996 \(estimated from the age\)/)).toBeTruthy();
    expect(screen.getByText("30 years")).toBeTruthy();
  });

  it("shows the address and the emergency contact, or says there is none", () => {
    const { unmount } = render(
      <PatientContactsPanel
        address={{ line1: "12 Temple Road", line2: null, city: "Kollam", district: null, state: "Kerala", pincode: "691001" }}
        contacts={[{ id: 1, contactName: "Meera Arjun", relationshipName: "Spouse", mobileNo: "9000000001" }]}
      />,
    );
    expect(screen.getByText("12 Temple Road, Kollam, Kerala – 691001")).toBeTruthy();
    expect(screen.getByText("Meera Arjun")).toBeTruthy();
    unmount();
    render(<PatientContactsPanel address={null} contacts={[]} />);
    expect(screen.getByText("No address recorded.")).toBeTruthy();
    expect(screen.getByText("No emergency contact recorded.")).toBeTruthy();
  });
});

describe("PatientClinicalPanel", () => {
  it("is read-only without the clinical right", () => {
    render(<PatientClinicalPanel patientId={7} medicalHistory="Asthma" allergies={[allergy()]} canEdit={false} />);
    expect(screen.getByText("Penicillin")).toBeTruthy();
    expect(screen.getByText("Asthma")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Add allergy/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: /resolved/i })).toBeNull();
  });

  it("says when nothing is recorded", () => {
    render(<PatientClinicalPanel patientId={7} medicalHistory={null} allergies={[]} canEdit={false} />);
    expect(screen.getByText("No allergies recorded.")).toBeTruthy();
    expect(screen.getByText("No medical history recorded.")).toBeTruthy();
  });

  it("adds an allergy", async () => {
    actions.addAllergyAction.mockResolvedValue({ id: 9 });
    const user = userEvent.setup();
    render(<PatientClinicalPanel patientId={7} medicalHistory={null} allergies={[]} canEdit />);
    await user.click(screen.getByRole("button", { name: /Add allergy/ }));
    await user.type(screen.getByLabelText("Allergic to"), "Dust");
    await user.click(screen.getByRole("button", { name: "Save allergy" }));
    await waitFor(() => expect(actions.addAllergyAction).toHaveBeenCalledWith(7, { allergen: "Dust", reaction: null, severity: null }));
    expect(refresh).toHaveBeenCalled();
  });

  it("will not save an allergy without a name", async () => {
    const user = userEvent.setup();
    render(<PatientClinicalPanel patientId={7} medicalHistory={null} allergies={[]} canEdit />);
    await user.click(screen.getByRole("button", { name: /Add allergy/ }));
    await user.click(screen.getByRole("button", { name: "Save allergy" }));
    expect(await screen.findByText("Enter what the patient is allergic to.")).toBeTruthy();
    expect(actions.addAllergyAction).not.toHaveBeenCalled();
  });

  it("marks an allergy resolved instead of deleting it", async () => {
    actions.updateAllergyAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<PatientClinicalPanel patientId={7} medicalHistory={null} allergies={[allergy()]} canEdit />);
    await user.click(screen.getByRole("button", { name: "Mark Penicillin resolved" }));
    await waitFor(() => expect(actions.updateAllergyAction).toHaveBeenCalledWith(7, 3, { allergen: "Penicillin", reaction: "Rash", severity: "SEVERE", isActive: false }));
  });

  it("saves the medical history", async () => {
    actions.updateMedicalHistoryAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<PatientClinicalPanel patientId={7} medicalHistory="Asthma" allergies={[]} canEdit />);
    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.type(screen.getByLabelText("Medical history"), " since 2010");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(actions.updateMedicalHistoryAction).toHaveBeenCalledWith(7, { medicalHistory: "Asthma since 2010" }));
  });
});

describe("PatientClinicalPanel — resolved allergies", () => {
  it("lists them under Resolved and brings one back", async () => {
    actions.updateAllergyAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<PatientClinicalPanel patientId={7} medicalHistory={null} allergies={[]} resolved={[allergy({ id: 5, allergen: "Dust", severity: "MILD" })]} canEdit />);
    expect(screen.getByText("Resolved")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Reactivate Dust" }));
    await waitFor(() => expect(actions.updateAllergyAction).toHaveBeenCalledWith(7, 5, { allergen: "Dust", reaction: "Rash", severity: "MILD", isActive: true }));
  });

  it("shows the resolved list without the button when the user cannot edit", () => {
    render(<PatientClinicalPanel patientId={7} medicalHistory={null} allergies={[]} resolved={[allergy({ id: 5, allergen: "Dust" })]} canEdit={false} />);
    expect(screen.getByText(/Dust/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Reactivate/ })).toBeNull();
  });
});

describe("PatientRecordHeader — photo", () => {
  it("shows the stored photo and offers change and remove only with the photo right", () => {
    const { rerender } = render(<PatientRecordHeader patient={patient({ photoFileName: "7-0123456789abcdef.jpg" })} allergies={[]} canDeactivate={false} today={today} />);
    expect(screen.getByAltText("Patient photo").getAttribute("src")).toBe("/api/patients/7/photo?v=7-0123456789abcdef.jpg");
    expect(screen.queryByRole("button", { name: "Change photo" })).toBeNull();
    rerender(<PatientRecordHeader patient={patient({ photoFileName: "7-0123456789abcdef.jpg" })} allergies={[]} canDeactivate={false} canPhoto today={today} />);
    expect(screen.getByRole("button", { name: "Change photo" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove photo" })).toBeTruthy();
  });

  it("shows the placeholder and an Add photo button when there is no photo", () => {
    render(<PatientRecordHeader patient={patient({ photoFileName: null })} allergies={[]} canDeactivate={false} canPhoto today={today} />);
    expect(screen.queryByAltText("Patient photo")).toBeNull();
    expect(screen.getByRole("button", { name: "Add photo" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove photo" })).toBeNull();
  });

  it("removes the photo", async () => {
    actions.removePatientPhotoAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<PatientRecordHeader patient={patient({ photoFileName: "7-0123456789abcdef.jpg" })} allergies={[]} canDeactivate={false} canPhoto today={today} />);
    await user.click(screen.getByRole("button", { name: "Remove photo" }));
    await waitFor(() => expect(actions.removePatientPhotoAction).toHaveBeenCalledWith(7));
  });
});
