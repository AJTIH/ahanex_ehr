// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { slotOf } from "../../../../test-support/dom.js";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh }) }));
vi.mock("@/features/profile/actions/profile-actions", () => ({ savePersonalAction: vi.fn(), saveContactAction: vi.fn(), saveLanguagesAction: vi.fn(), saveVerificationAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { savePersonalAction } = await import("@/features/profile/actions/profile-actions");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { SectionPersonal } = await import("@/features/profile/components/section-personal");

const CONFLICT = "This section was changed by someone else. Reload and try again.";
const FIRST = "2026-05-01T10:00:00.000Z";
const SECOND = "2026-05-01T10:05:00.000Z";
const EMPTY = { dateOfBirth: null, gender: null, maritalStatus: null, spouseOrGuardian: null, bloodGroupId: null, religionId: null, nationalityId: null, noticePeriodDays: null, remarks: null, updatedAt: null };
const MASTERS = {
  bloodGroups: [{ id: 1, name: "A+", parentId: null }, { id: 2, name: "O-", parentId: null }],
  religions: [{ id: 3, name: "Hindu", parentId: null }],
  nationalities: [{ id: 4, name: "Indian", parentId: null }],
};

const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
// The card only shows the saved values; the fields live in a dialog behind the pencil. A save closes it, so reopen to edit again.
const openEditor = () => {
  const pencil = screen.queryByRole("button", { name: "Edit personal details" });
  if (pencil) fireEvent.click(pencil);
};
const renderSection = (data = EMPTY, props = {}) => {
  const view = render(<SectionPersonal personId={7} data={data} masters={MASTERS} {...props} />);
  openEditor();
  return view;
};
// The button reads "Saving..." until the save has settled, so wait for it to come back before clicking again.
const save = async (user) => user.click(await screen.findByRole("button", { name: "Save" }));

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("SectionPersonal", () => {
  it("a blank form submits only what was entered: everything else is null", async () => {
    savePersonalAction.mockResolvedValue({ updatedAt: FIRST });
    const user = setup();
    renderSection();
    await user.type(screen.getByLabelText("Remarks"), "Prefers mornings");
    await save(user);
    await waitFor(() => expect(savePersonalAction).toHaveBeenCalledTimes(1));
    expect(savePersonalAction).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        remarks: "Prefers mornings",
        dateOfBirth: null,
        gender: null,
        maritalStatus: null,
        spouseOrGuardian: null,
        bloodGroupId: null,
        religionId: null,
        nationalityId: null,
        noticePeriodDays: null,
        expectedUpdatedAt: null,
      }),
    );
  });

  it("sends a chosen blood group as a number", async () => {
    savePersonalAction.mockResolvedValue({ updatedAt: FIRST });
    const user = setup();
    renderSection();
    await user.click(screen.getByRole("combobox", { name: "Blood group" }));
    await user.click(await screen.findByRole("option", { name: "O-" }));
    await save(user);
    await waitFor(() => expect(savePersonalAction).toHaveBeenCalledWith(7, expect.objectContaining({ bloodGroupId: 2 })));
  });

  it("shows FieldError messages and does not submit invalid input", async () => {
    const user = setup();
    renderSection();
    await user.type(screen.getByLabelText("Notice period (days)"), "400");
    fireEvent.change(screen.getByLabelText("Date of birth"), { target: { value: "2999-01-01" } });
    await save(user);
    expect(slotOf(await screen.findByText("The notice period cannot be more than 365 days."))).toBe("field-error");
    expect(slotOf(screen.getByText("The date of birth cannot be in the future."))).toBe("field-error");
    expect(savePersonalAction).not.toHaveBeenCalled();
  });

  it("sends the token it loaded with and replaces it with the one the save returns", async () => {
    savePersonalAction.mockResolvedValueOnce({ updatedAt: SECOND }).mockResolvedValueOnce({ updatedAt: "2026-05-01T10:09:00.000Z" });
    const user = setup();
    renderSection({ ...EMPTY, updatedAt: FIRST });
    await user.type(screen.getByLabelText("Remarks"), "a");
    await save(user);
    await waitFor(() => expect(savePersonalAction).toHaveBeenNthCalledWith(1, 7, expect.objectContaining({ remarks: "a", expectedUpdatedAt: FIRST })));
    expect(await screen.findByText("Saved ✓")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    openEditor();
    await user.type(screen.getByLabelText("Remarks"), "b");
    await save(user);
    await waitFor(() => expect(savePersonalAction).toHaveBeenNthCalledWith(2, 7, expect.objectContaining({ remarks: "ab", expectedUpdatedAt: SECOND })));
  });

  it("shows the conflict message inline with a Reload button that refreshes the page", async () => {
    savePersonalAction.mockResolvedValue(actionError(errors.conflict(CONFLICT)));
    const user = setup();
    renderSection({ ...EMPTY, updatedAt: FIRST });
    await user.type(screen.getByLabelText("Remarks"), "x");
    await save(user);
    expect(await screen.findByText(CONFLICT)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Reload" }));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Saved ✓")).toBeNull();
  });

  it("a failed save keeps the old token: the next save sends it again", async () => {
    savePersonalAction.mockResolvedValueOnce(actionError(errors.validation("Choose an active blood group."))).mockResolvedValueOnce({ updatedAt: SECOND });
    const user = setup();
    renderSection({ ...EMPTY, updatedAt: FIRST });
    await user.type(screen.getByLabelText("Remarks"), "x");
    await save(user);
    expect(await screen.findByText("Choose an active blood group.")).toBeTruthy();
    expect(screen.queryByText("Saved ✓")).toBeNull();
    await save(user);
    await waitFor(() => expect(savePersonalAction).toHaveBeenCalledTimes(2));
    expect(savePersonalAction).toHaveBeenNthCalledWith(1, 7, expect.objectContaining({ expectedUpdatedAt: FIRST }));
    expect(savePersonalAction).toHaveBeenNthCalledWith(2, 7, expect.objectContaining({ expectedUpdatedAt: FIRST }));
  });

  it("Reload: newer data from the server resets the form, clears the conflict and uses the new token", async () => {
    savePersonalAction.mockResolvedValueOnce(actionError(errors.conflict(CONFLICT))).mockResolvedValueOnce({ updatedAt: "2026-05-01T10:09:00.000Z" });
    const user = setup();
    const { rerender } = renderSection({ ...EMPTY, remarks: "old", updatedAt: FIRST });
    await user.clear(screen.getByLabelText("Remarks"));
    await user.type(screen.getByLabelText("Remarks"), "mine");
    await save(user);
    expect(await screen.findByText(CONFLICT)).toBeTruthy();

    // What router.refresh() does: the page comes back with the newest data and token.
    rerender(<SectionPersonal personId={7} data={{ ...EMPTY, remarks: "theirs", gender: "FEMALE", updatedAt: SECOND }} masters={MASTERS} />);
    await waitFor(() => expect(screen.getByLabelText("Remarks").value).toBe("theirs"));
    expect(screen.queryByText(CONFLICT)).toBeNull();
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Gender" }).textContent).toContain("Female");

    await user.type(screen.getByLabelText("Remarks"), "!");
    await save(user);
    await waitFor(() => expect(savePersonalAction).toHaveBeenNthCalledWith(2, 7, expect.objectContaining({ remarks: "theirs!", expectedUpdatedAt: SECOND })));
  });

  it("a page re-render that carries the token of our own save does not wipe what was typed", async () => {
    savePersonalAction.mockResolvedValue({ updatedAt: SECOND });
    const user = setup();
    const { rerender } = renderSection({ ...EMPTY, updatedAt: FIRST });
    await user.type(screen.getByLabelText("Remarks"), "kept");
    await save(user);
    expect(await screen.findByText("Saved ✓")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    openEditor();
    await user.type(screen.getByLabelText("Remarks"), " more");
    rerender(<SectionPersonal personId={7} data={{ ...EMPTY, remarks: "kept", updatedAt: SECOND }} masters={MASTERS} />);
    expect(screen.getByLabelText("Remarks").value).toBe("kept more");
  });

  it("a stored value that was deactivated since is still shown, marked inactive", async () => {
    const masters = { ...MASTERS, religions: [{ id: 3, name: "Hindu", parentId: null, inactive: false }, { id: 5, name: "Jain", parentId: null, inactive: true }] };
    const user = setup();
    render(<SectionPersonal personId={7} data={{ ...EMPTY, religionId: 5 }} masters={masters} />);
    expect(screen.getByText("Jain (inactive)")).toBeTruthy(); // the card says so too
    openEditor();
    expect(screen.getByRole("combobox", { name: "Religion" }).textContent).toContain("Jain (inactive)");
    await user.click(screen.getByRole("combobox", { name: "Religion" }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(expect.arrayContaining(["Hindu", "Jain (inactive)"]));
  });

  it("shows any other refusal from the server and stays on the form", async () => {
    savePersonalAction.mockResolvedValue(actionError(errors.validation("Choose an active blood group.")));
    const user = setup();
    renderSection();
    await user.type(screen.getByLabelText("Remarks"), "x");
    await save(user);
    expect(await screen.findByText("Choose an active blood group.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
  });

  it("starts from the stored values", () => {
    renderSection({ ...EMPTY, dateOfBirth: "1990-04-12", spouseOrGuardian: "Ravi", noticePeriodDays: 30, remarks: "Note", gender: "FEMALE" });
    expect(screen.getByLabelText("Date of birth").value).toBe("1990-04-12");
    expect(screen.getByLabelText("Spouse or guardian name").value).toBe("Ravi");
    expect(screen.getByLabelText("Notice period (days)").value).toBe("30");
    expect(screen.getByLabelText("Remarks").value).toBe("Note");
    expect(screen.getByRole("combobox", { name: "Gender" }).textContent).toContain("Female");
  });

  it("shows the saved values in the card while nobody is editing, and no fields", () => {
    render(<SectionPersonal personId={7} data={{ ...EMPTY, spouseOrGuardian: "Ravi", noticePeriodDays: 30, remarks: "Note", gender: "FEMALE" }} masters={MASTERS} />);
    // written as lines of words, not as label and value boxes
    expect(screen.getByText("Spouse or guardian: Ravi")).toBeTruthy();
    expect(screen.getByText("30 days notice period")).toBeTruthy();
    expect(screen.getByText("Note")).toBeTruthy();
    expect(screen.getByText("Female")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Edit personal details" })).toBeTruthy();
  });

  it("is fully read only without the Edit right: the values only, no Edit button, no field and no Save", () => {
    renderSection({ ...EMPTY, spouseOrGuardian: "Ravi", noticePeriodDays: 30, remarks: "Note", gender: "FEMALE" }, { readOnly: true });
    expect(screen.queryByRole("button", { name: "Edit personal details" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryAllByRole("combobox")).toHaveLength(0);
    // written as lines of words, not as label and value boxes
    expect(screen.getByText("Spouse or guardian: Ravi")).toBeTruthy();
    expect(screen.getByText("30 days notice period")).toBeTruthy();
    expect(screen.getByText("Note")).toBeTruthy();
    expect(screen.getByText("Female")).toBeTruthy();
  });

  it("Cancel closes the dialog and puts the form back to the saved values", async () => {
    const user = setup();
    renderSection({ ...EMPTY, remarks: "Note" });
    await user.clear(screen.getByLabelText("Remarks"));
    await user.type(screen.getByLabelText("Remarks"), "scribble");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(savePersonalAction).not.toHaveBeenCalled();
    openEditor();
    expect(screen.getByLabelText("Remarks").value).toBe("Note");
  });
});
