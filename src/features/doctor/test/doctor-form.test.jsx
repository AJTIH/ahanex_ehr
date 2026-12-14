// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled } from "../../../../test-support/dom.js";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/features/doctor/actions/doctor-actions", () => ({
  createDoctorAction: vi.fn(),
  updateDoctorAction: vi.fn(),
  uploadDoctorPhotoAction: vi.fn(),
  removeDoctorPhotoAction: vi.fn(),
}));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn(), notifyDeleted: vi.fn() }));

const actions = await import("@/features/doctor/actions/doctor-actions");
const { notifySaved } = await import("@/lib/notify");
const { DoctorForm } = await import("@/features/doctor/components/doctor-form");

const users = [{ id: 12, username: "akumar", displayName: "A Kumar" }];
const doctor = (patch = {}) => ({
  id: 4, fullName: "Dr. A. Kumar", qualification: "MBBS", speciality: "General Medicine", specialityId: 3, specializationId: null, registrationNo: "KMC1", mobileNo: "9847012345", userId: null, photoFileName: null, isActive: true, ...patch,
});

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("DoctorForm — create", () => {
  it("shows the field errors and does not submit an empty form", async () => {
    const user = userEvent.setup();
    render(<DoctorForm users={users} />);
    await user.click(screen.getByRole("button", { name: "Create doctor" }));
    expect(await screen.findByText("Enter the doctor's name.")).toBeTruthy();
    expect(actions.createDoctorAction).not.toHaveBeenCalled();
  });

  it("creates the doctor with no login by default and returns to the list", async () => {
    actions.createDoctorAction.mockResolvedValue({ id: 9 });
    const user = userEvent.setup();
    render(<DoctorForm users={users} />);
    await user.type(screen.getByLabelText(/Doctor name/), "Dr. B. Rao");
    await user.type(screen.getByLabelText("Qualification"), "MBBS");
    await user.click(screen.getByRole("button", { name: "Create doctor" }));
    await waitFor(() => expect(actions.createDoctorAction).toHaveBeenCalledWith(expect.objectContaining({ fullName: "Dr. B. Rao", qualification: "MBBS", userId: null })));
    expect(push).toHaveBeenCalledWith("/settings/clinic/doctors");
    expect(notifySaved).toHaveBeenCalledWith({ entity: "doctor", name: "Dr. B. Rao", isEdit: false });
  });

  it("has no Active box and no photo button until the doctor exists", () => {
    render(<DoctorForm users={users} />);
    expect(screen.queryByRole("checkbox", { name: "Active" })).toBeNull();
    expect(screen.queryByRole("button", { name: /photo/i })).toBeNull();
  });

  it("shows a server message such as a duplicate registration number", async () => {
    actions.createDoctorAction.mockResolvedValue({ __actionError: "A doctor with this registration number already exists." });
    const user = userEvent.setup();
    render(<DoctorForm users={users} />);
    await user.type(screen.getByLabelText(/Doctor name/), "Dr. B. Rao");
    await user.click(screen.getByRole("button", { name: "Create doctor" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "A doctor with this registration number already exists.");
    expect(push).not.toHaveBeenCalled();
  });

  it("disables saving while offline", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    render(<DoctorForm users={users} />);
    expect(isDisabled(screen.getByRole("button", { name: "Create doctor" }))).toBe(true);
  });
});

describe("DoctorForm — edit", () => {
  it("starts with the doctor's values and saves through the update action", async () => {
    actions.updateDoctorAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    const options = { specialities: [{ id: 3, name: "General Medicine", isActive: true }], specializations: [] };
    render(<DoctorForm doctor={doctor()} users={users} options={options} canEditPhoto />);
    expect(screen.getByLabelText(/Doctor name/).value).toBe("Dr. A. Kumar");
    expect(screen.getByLabelText("Speciality").textContent).toContain("General Medicine");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(actions.updateDoctorAction).toHaveBeenCalledWith(4, expect.objectContaining({ specialityId: 3, specializationId: null, isActive: true, userId: null })));
    expect(push).toHaveBeenCalledWith("/settings/clinic/doctors");
  });

  it("offers the photo buttons only to someone who may edit", () => {
    const { unmount } = render(<DoctorForm doctor={doctor({ photoFileName: "4-0123456789abcdef.jpg" })} users={users} canEditPhoto />);
    expect(screen.getByRole("button", { name: "Change doctor photo" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove doctor photo" })).toBeTruthy();
    expect(screen.getByAltText("Doctor photo").getAttribute("src")).toBe("/api/doctors/4/photo?v=4-0123456789abcdef.jpg");
    unmount();
    render(<DoctorForm doctor={doctor()} users={users} readOnly />);
    expect(screen.queryByRole("button", { name: /photo/i })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });
});
