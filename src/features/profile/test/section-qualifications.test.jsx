// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn(), notifyDeleted: vi.fn() }));
vi.mock("@/features/profile/actions/list-actions", () => ({
  addQualificationAction: vi.fn(),
  updateQualificationAction: vi.fn(),
  removeQualificationAction: vi.fn(),
  restoreQualificationAction: vi.fn(),
  addRegistrationAction: vi.fn(),
  updateRegistrationAction: vi.fn(),
  removeRegistrationAction: vi.fn(),
  restoreRegistrationAction: vi.fn(),
}));

const { addQualificationAction } = await import("@/features/profile/actions/list-actions");
const { SectionQualifications } = await import("@/features/profile/components/section-qualifications");
const { SectionRegistrations } = await import("@/features/profile/components/section-registrations");

const T1 = "2026-05-01T10:00:00.000Z";
const MASTERS = {
  educationLevels: [{ id: 1, name: "Graduation", parentId: null }, { id: 2, name: "Masters", parentId: null }],
  courses: [{ id: 10, name: "BSc Nursing", parentId: 1 }, { id: 20, name: "MD", parentId: 2 }],
  specializations: [{ id: 30, name: "Cardiology", parentId: null }],
  boards: [],
  universities: [{ id: 50, name: "KUHS", parentId: null }],
};
const COUNCILS = [{ id: 60, name: "Kerala Nursing Council", parentId: null }];

const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("SectionQualifications", () => {
  it("lists a qualification with the course, level and result", () => {
    const rows = [{ id: 1, isActive: true, updatedAt: T1, educationLevelId: 1, courseId: 10, specializationId: null, boardId: null, universityId: 50, year: 2015, markOrGrade: "78%", passFail: "PASS" }];
    render(<SectionQualifications personId={7} rows={rows} masters={MASTERS} />);
    expect(screen.getByText("BSc Nursing")).toBeTruthy();
    expect(screen.getByText("Graduation")).toBeTruthy();
    expect(screen.getByText("KUHS")).toBeTruthy();
    expect(screen.getByText(/78% - Pass/)).toBeTruthy();
  });

  it("the course list stays empty until a level is chosen, and then shows only the courses of that level", async () => {
    const user = setup();
    render(<SectionQualifications personId={7} rows={[]} masters={MASTERS} />);
    await user.click(screen.getByRole("button", { name: "Add qualification" }));
    const course = await screen.findByRole("combobox", { name: "Course" });
    expect(course.disabled || course.getAttribute("data-disabled") !== null || course.getAttribute("aria-disabled") === "true").toBe(true);

    await user.click(screen.getByRole("combobox", { name: "Education level" }));
    await user.click(await screen.findByRole("option", { name: "Graduation" }));
    await user.click(screen.getByRole("combobox", { name: "Course" }));
    const names = (await screen.findAllByRole("option")).map((option) => option.textContent);
    expect(names).toEqual(expect.arrayContaining(["BSc Nursing"]));
    expect(names).not.toContain("MD");
  });

  it("level and course are required", async () => {
    const user = setup();
    render(<SectionQualifications personId={7} rows={[]} masters={MASTERS} />);
    await user.click(screen.getByRole("button", { name: "Add qualification" }));
    await user.click(await screen.findByRole("button", { name: "Save" }));
    expect(await screen.findByText("Choose an education level.")).toBeTruthy();
    expect(addQualificationAction).not.toHaveBeenCalled();
  });

  it("sends the chosen ids as numbers for this person", async () => {
    addQualificationAction.mockResolvedValue({ id: 2, updatedAt: T1 });
    const user = setup();
    render(<SectionQualifications personId={7} rows={[]} masters={MASTERS} />);
    await user.click(screen.getByRole("button", { name: "Add qualification" }));
    await user.click(await screen.findByRole("combobox", { name: "Education level" }));
    await user.click(await screen.findByRole("option", { name: "Graduation" }));
    await user.click(screen.getByRole("combobox", { name: "Course" }));
    await user.click(await screen.findByRole("option", { name: "BSc Nursing" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(addQualificationAction).toHaveBeenCalledWith(7, expect.objectContaining({ educationLevelId: 1, courseId: 10, specializationId: null, year: null })));
  });

  it("read only: no Add / Edit / Remove", () => {
    render(<SectionQualifications personId={7} rows={[]} masters={MASTERS} readOnly />);
    expect(screen.queryByRole("button", { name: /^Add/ })).toBeNull();
  });
});

describe("SectionRegistrations", () => {
  const registration = (patch = {}) => ({ id: 4, isActive: true, updatedAt: T1, registrationCouncilId: 60, registrationNo: "KNC-123", validUntil: "2030-01-01", renewalChallanNo: null, renewalValidUntil: null, ...patch });

  it("shows an Expired badge for a validity that ended before today, and none for a future one or none at all", () => {
    render(<SectionRegistrations personId={7} rows={[registration({ id: 1, registrationNo: "OLD-1", validUntil: "2001-02-03" }), registration({ id: 2, registrationNo: "NEW-1" }), registration({ id: 3, registrationNo: "NONE-1", validUntil: null })]} councils={COUNCILS} />);
    expect(screen.getAllByText("Expired")).toHaveLength(1);
    const expiredRow = screen.getByText(/OLD-1/).closest("li");
    expect(expiredRow.textContent).toContain("Expired");
    expect(screen.getByText(/NEW-1/).closest("li").textContent).not.toContain("Expired");
    expect(screen.getByText(/NONE-1/).closest("li").textContent).not.toContain("Expired");
  });

  it("names the council and has no Add when read only", () => {
    render(<SectionRegistrations personId={7} rows={[registration()]} councils={COUNCILS} readOnly />);
    expect(screen.getByText("Kerala Nursing Council")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Add/ })).toBeNull();
  });
});
