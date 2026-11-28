// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked } from "../../../../test-support/dom.js";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh }) }));
vi.mock("@/features/profile/actions/profile-actions", () => ({ savePersonalAction: vi.fn(), saveContactAction: vi.fn(), saveLanguagesAction: vi.fn(), saveVerificationAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { saveVerificationAction } = await import("@/features/profile/actions/profile-actions");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { SectionVerification } = await import("@/features/profile/components/section-verification");

const CONFLICT = "This section was changed by someone else. Reload and try again.";
const FIRST = "2026-05-01T10:00:00.000Z";
const SECOND = "2026-05-01T10:05:00.000Z";
const DATA = { required: true, status: "PENDING", remarks: "Waiting for the police report", secondLevelRequired: false, secondLevelStatus: null, secondLevelRemarks: null, updatedAt: FIRST };

const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
// The card only shows the saved values; the fields live in a dialog behind the pencil.
const openEditor = () => {
  const pencil = screen.queryByRole("button", { name: "Edit verification" });
  if (pencil) fireEvent.click(pencil);
};
const renderSection = (data = DATA, props = {}) => {
  const view = render(<SectionVerification personId={7} data={data} {...props} />);
  openEditor();
  return view;
};
const save = (user) => user.click(screen.getByRole("button", { name: "Save" }));

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("SectionVerification", () => {
  it("the card shows the stored values, with no fields until Edit", () => {
    render(<SectionVerification personId={7} data={DATA} />);
    expect(screen.getByText("Waiting for the police report")).toBeTruthy();
    expect(screen.getByText("Pending")).toBeTruthy();
    expect(screen.getByText("Yes")).toBeTruthy(); // verification required
    expect(screen.getByText("No")).toBeTruthy(); // second level not required
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("the form starts from the stored values", () => {
    renderSection();
    expect(isChecked(screen.getByRole("checkbox", { name: "Verification required" }))).toBe(true);
    expect(isChecked(screen.getByRole("checkbox", { name: "Second-level verification required" }))).toBe(false);
    expect(screen.getByRole("combobox", { name: "Verification status" }).textContent).toContain("Pending");
    expect(screen.getByLabelText("Verification remarks").value).toBe("Waiting for the police report");
    expect(screen.getByLabelText("Second-level remarks").value).toBe("");
  });

  it("Save sends the token it loaded with, then the token the save returned", async () => {
    saveVerificationAction.mockResolvedValueOnce({ updatedAt: SECOND }).mockResolvedValueOnce({ updatedAt: "2026-05-01T10:09:00.000Z" });
    const user = setup();
    renderSection();
    await save(user);
    await waitFor(() =>
      expect(saveVerificationAction).toHaveBeenNthCalledWith(1, 7, {
        required: true,
        status: "PENDING",
        remarks: "Waiting for the police report",
        secondLevelRequired: false,
        secondLevelStatus: null,
        secondLevelRemarks: null,
        expectedUpdatedAt: FIRST,
      }),
    );
    expect(await screen.findByText("Saved ✓")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    openEditor();
    await user.click(screen.getByRole("checkbox", { name: "Second-level verification required" }));
    await save(user);
    await waitFor(() => expect(saveVerificationAction).toHaveBeenNthCalledWith(2, 7, expect.objectContaining({ secondLevelRequired: true, expectedUpdatedAt: SECOND })));
  });

  it("shows the conflict message with a Reload button", async () => {
    saveVerificationAction.mockResolvedValue(actionError(errors.conflict(CONFLICT)));
    const user = setup();
    renderSection();
    await save(user);
    expect(await screen.findByText(CONFLICT)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Reload" }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("is read only without the Edit right: the values only, no Edit button, no field, no Save", () => {
    renderSection(DATA, { readOnly: true });
    expect(screen.queryByRole("button", { name: "Edit verification" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.queryAllByRole("combobox")).toHaveLength(0);
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByText("Waiting for the police report")).toBeTruthy();
  });
});
