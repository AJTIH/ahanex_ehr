// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { slotOf } from "../../../../test-support/dom.js";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn(), notifyDeleted: vi.fn() }));
vi.mock("@/features/profile/actions/list-actions", () => ({
  addRelativeAction: vi.fn(),
  updateRelativeAction: vi.fn(),
  removeRelativeAction: vi.fn(),
  restoreRelativeAction: vi.fn(),
}));

const { addRelativeAction } = await import("@/features/profile/actions/list-actions");
const { SectionRelatives, relativeAge } = await import("@/features/profile/components/section-relatives");

const T1 = "2026-05-01T10:00:00.000Z";
const row = (patch = {}) => ({
  id: 1, personId: 7, isActive: true, updatedAt: T1, relation: "Mother", name: "Lakshmi Nair", sex: "FEMALE", dateOfBirth: "1960-03-04", approxAge: null,
  mobile: "9847012345", address: null, mrdNumber: "MRD-1234", mrdVerified: false, ...patch,
});

const setup = () => userEvent.setup({ pointerEventsCheck: 0 });

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("relativeAge", () => {
  it("is derived from the date of birth", () => {
    expect(relativeAge(row({ dateOfBirth: "1990-05-17" }), "2026-05-16")).toBe("35 yrs");
    expect(relativeAge(row({ dateOfBirth: "1990-05-17" }), "2026-05-17")).toBe("36 yrs");
  });
  it("falls back to the approximate age, then to a dash", () => {
    expect(relativeAge(row({ dateOfBirth: null, approxAge: 70 }), "2026-05-17")).toBe("about 70 yrs");
    expect(relativeAge(row({ dateOfBirth: null, approxAge: null }), "2026-05-17")).toBe("-");
  });
});

describe("SectionRelatives", () => {
  it("lists a relative with the MRD number and a 'Not verified' badge", () => {
    render(<SectionRelatives personId={7} rows={[row()]} />);
    expect(screen.getByText("Lakshmi Nair")).toBeTruthy();
    expect(screen.getByText(/MRD-1234/)).toBeTruthy();
    expect(screen.getByText("Not verified")).toBeTruthy();
  });

  it("requires the MRD number, name and relation: FieldError messages, nothing sent", async () => {
    const user = setup();
    render(<SectionRelatives personId={7} rows={[]} />);
    await user.click(screen.getByRole("button", { name: "Add relative" }));
    await user.click(await screen.findByRole("button", { name: "Save" }));
    const mrd = await screen.findByText("Enter the MRD number.");
    expect(slotOf(mrd)).toBe("field-error");
    expect(screen.getByText("Enter the name.")).toBeTruthy();
    expect(screen.getByText("Enter the relation.")).toBeTruthy();
    expect(addRelativeAction).not.toHaveBeenCalled();
  });

  it("refuses both a date of birth and an approximate age", async () => {
    const user = setup();
    render(<SectionRelatives personId={7} rows={[]} />);
    await user.click(screen.getByRole("button", { name: "Add relative" }));
    await user.type(await screen.findByLabelText("Relation"), "Son");
    await user.type(screen.getByLabelText("Name"), "Arun");
    await user.type(screen.getByLabelText(/MRD number/), "mrd-55");
    fireEvent.change(screen.getByLabelText("Date of birth"), { target: { value: "2015-01-01" } });
    await user.type(screen.getByLabelText("Approximate age"), "11");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Enter the date of birth or an approximate age, not both.")).toBeTruthy();
    expect(addRelativeAction).not.toHaveBeenCalled();
  });

  it("sends a valid entry for this person", async () => {
    addRelativeAction.mockResolvedValue({ id: 3, updatedAt: T1 });
    const user = setup();
    render(<SectionRelatives personId={7} rows={[]} />);
    await user.click(screen.getByRole("button", { name: "Add relative" }));
    await user.type(await screen.findByLabelText("Relation"), "Son");
    await user.type(screen.getByLabelText("Name"), "Arun");
    await user.type(screen.getByLabelText(/MRD number/), "mrd-55");
    await user.type(screen.getByLabelText("Approximate age"), "11");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(addRelativeAction).toHaveBeenCalledTimes(1));
    expect(addRelativeAction).toHaveBeenCalledWith(7, expect.objectContaining({ relation: "Son", name: "Arun", mrdNumber: "MRD-55", approxAge: 11, dateOfBirth: null }));
  });

  it("read only: the list shows, no Add / Edit / Remove", () => {
    render(<SectionRelatives personId={7} rows={[row()]} readOnly />);
    expect(screen.getByText("Lakshmi Nair")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Add/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Edit/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  });
});
