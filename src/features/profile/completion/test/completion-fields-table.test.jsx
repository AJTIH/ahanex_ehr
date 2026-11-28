// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled } from "../../../../../test-support/dom.js";

vi.mock("@/features/profile/completion/actions/completion-actions", () => ({ setCompletionFieldAction: vi.fn(), setDueDaysAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const actions = await import("@/features/profile/completion/actions/completion-actions");
const { notifySaved, notifyError } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { CompletionFieldsTable } = await import("@/features/profile/completion/components/completion-fields-table");

const FIELDS = [
  { id: 1, fieldCode: "DOB", label: "Date of birth", section: "PERSONAL", doctorOnly: false, counts: true, level: 1 },
  { id: 2, fieldCode: "PRESENT_ADDRESS", label: "Present address", section: "CONTACT", doctorOnly: false, counts: false, level: 0 },
  { id: 3, fieldCode: "COUNCIL_REGISTRATION", label: "Council registration", section: "REGISTRATIONS", doctorOnly: true, counts: true, level: 2 },
];

const selectOf = (label) => screen.getByRole("combobox", { name: `${label} required for` });

beforeEach(() => {
  vi.clearAllMocks();
  actions.setCompletionFieldAction.mockResolvedValue({ success: true, data: { changed: true } });
  actions.setDueDaysAction.mockResolvedValue({ success: true, data: { changed: true } });
});

describe("CompletionFieldsTable", () => {
  it("lists every field with its section, its level and a Doctors only badge", () => {
    render(<CompletionFieldsTable fields={FIELDS} />);
    expect(screen.getByText("Contact and address")).toBeTruthy();
    expect(screen.getAllByText("Doctors only")).toHaveLength(1);
    expect(selectOf("Date of birth").textContent).toContain("Level 1");
    expect(selectOf("Present address").textContent).toContain("Not required");
    expect(selectOf("Council registration").textContent).toContain("Level 2");
  });

  it("choosing a level sends the field code and the level, then shows it", async () => {
    render(<CompletionFieldsTable fields={FIELDS} />);
    await userEvent.click(selectOf("Present address"));
    await userEvent.click(await screen.findByRole("option", { name: "Level 2 (full profile)" }, { timeout: 4000 }));
    await waitFor(() => expect(actions.setCompletionFieldAction).toHaveBeenCalledWith({ fieldCode: "PRESENT_ADDRESS", level: 2 }));
    await waitFor(() => expect(selectOf("Present address").textContent).toContain("Level 2"));
    expect(notifySaved).toHaveBeenCalledTimes(1);
  });

  it("keeps the old level and reports the error when the save is refused", async () => {
    actions.setCompletionFieldAction.mockResolvedValue(actionError(errors.forbidden()));
    render(<CompletionFieldsTable fields={FIELDS} />);
    await userEvent.click(selectOf("Date of birth"));
    await userEvent.click(await screen.findByRole("option", { name: "Not required" }, { timeout: 4000 }));
    await waitFor(() => expect(notifyError).toHaveBeenCalledTimes(1));
    expect(selectOf("Date of birth").textContent).toContain("Level 1");
    expect(notifySaved).not.toHaveBeenCalled();
  });

  it("saves the due days of both levels", async () => {
    render(<CompletionFieldsTable fields={FIELDS} dueDays={{ level1: 7, level2: 30, fromDate: "2026-11-24" }} />);
    const level1 = screen.getByLabelText("Level 1 due (days after joining)");
    await userEvent.clear(level1);
    await userEvent.type(level1, "10");
    await userEvent.click(screen.getByRole("button", { name: "Save due days" }));
    await waitFor(() => expect(actions.setDueDaysAction).toHaveBeenCalledWith({ level1: "10", level2: "30", fromDate: "2026-11-24" }));
    expect(notifySaved).toHaveBeenCalledTimes(1);
  });

  it("is read only without the Edit right: nothing can be changed or saved", () => {
    render(<CompletionFieldsTable fields={FIELDS} readOnly />);
    for (const field of FIELDS) expect(isDisabled(selectOf(field.label))).toBe(true);
    expect(isDisabled(screen.getByLabelText("Level 1 due (days after joining)"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Save due days" })).toBeNull();
  });
});
