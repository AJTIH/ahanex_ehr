// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, slotOf } from "../../../../test-support/dom.js";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/features/profile/actions/profile-actions", () => ({ savePersonalAction: vi.fn(), saveContactAction: vi.fn(), saveLanguagesAction: vi.fn(), saveVerificationAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { saveLanguagesAction } = await import("@/features/profile/actions/profile-actions");
const { SectionLanguages } = await import("@/features/profile/components/section-languages");

const MALAYALAM = { code: "MALAYALAM", otherName: null, canRead: true, canWrite: false, canSpeak: true };
const DATA = { languages: [MALAYALAM], updatedAt: "2026-05-01T10:00:00.000Z" };

const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
const box = (language, ability) => screen.getByRole("checkbox", { name: `${language}: ${ability}` });
// The card only shows the saved languages as pills; the boxes live in a dialog behind the pencil.
const openEditor = () => {
  const pencil = screen.queryByRole("button", { name: "Edit languages" });
  if (pencil) fireEvent.click(pencil);
};
const renderSection = (data = DATA, props = {}) => {
  const view = render(<SectionLanguages personId={7} data={data} {...props} />);
  openEditor();
  return view;
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("SectionLanguages", () => {
  it("lists the five fixed languages and Other, with what the person knows ticked", () => {
    renderSection();
    for (const name of ["Malayalam", "Hindi", "English", "Tamil", "Arabic", "Other"]) expect(box(name, "read")).toBeTruthy();
    expect(isChecked(box("Malayalam", "read"))).toBe(true);
    expect(isChecked(box("Malayalam", "write"))).toBe(false);
    expect(isChecked(box("Malayalam", "speak"))).toBe(true);
    expect(isChecked(box("Hindi", "read"))).toBe(false);
  });

  it("toggles a box and sends only the languages with something ticked, with the token", async () => {
    saveLanguagesAction.mockResolvedValue({ updatedAt: "2026-05-01T10:05:00.000Z" });
    const user = setup();
    renderSection();
    await user.click(box("Malayalam", "write"));
    expect(isChecked(box("Malayalam", "write"))).toBe(true);
    await user.click(box("Hindi", "speak"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(saveLanguagesAction).toHaveBeenCalledWith(7, {
        languages: [
          { code: "MALAYALAM", otherName: null, canRead: true, canWrite: true, canSpeak: true },
          { code: "HINDI", otherName: null, canRead: false, canWrite: false, canSpeak: true },
        ],
        expectedUpdatedAt: "2026-05-01T10:00:00.000Z",
      }),
    );
  });

  it("a row with everything unticked is not sent", async () => {
    saveLanguagesAction.mockResolvedValue({ updatedAt: "2026-05-01T10:05:00.000Z" });
    const user = setup();
    renderSection();
    await user.click(box("Malayalam", "read"));
    await user.click(box("Malayalam", "speak"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveLanguagesAction).toHaveBeenCalledWith(7, expect.objectContaining({ languages: [] })));
  });

  it("the name field of Other appears only once a box of Other is ticked, and the name is required", async () => {
    const user = setup();
    renderSection();
    expect(screen.queryByLabelText("Name of the other language")).toBeNull();
    await user.click(box("Other", "speak"));
    expect(screen.getByLabelText("Name of the other language")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(slotOf(await screen.findByText("Enter the name of the language."))).toBe("field-error");
    expect(saveLanguagesAction).not.toHaveBeenCalled();
  });

  it("sends the name of Other once it is typed", async () => {
    saveLanguagesAction.mockResolvedValue({ updatedAt: "2026-05-01T10:05:00.000Z" });
    const user = setup();
    renderSection({ languages: [], updatedAt: null });
    await user.click(box("Other", "read"));
    await user.type(screen.getByLabelText("Name of the other language"), "French");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(saveLanguagesAction).toHaveBeenCalledWith(7, {
        languages: [{ code: "OTHER", otherName: "French", canRead: true, canWrite: false, canSpeak: false }],
        expectedUpdatedAt: null,
      }),
    );
  });

  it("the card lists what the person knows as pills, with no boxes until Edit", () => {
    render(<SectionLanguages personId={7} data={DATA} />);
    expect(screen.getByText("Malayalam")).toBeTruthy();
    expect(screen.getByText("Read · Speak")).toBeTruthy();
    expect(screen.queryByText("Hindi")).toBeNull();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says so when no language is recorded", () => {
    render(<SectionLanguages personId={7} data={{ languages: [], updatedAt: null }} />);
    expect(screen.getByText("No languages recorded.")).toBeTruthy();
  });

  it("is fully read only without the Edit right: the pills only, no Edit button, no box, no Save", () => {
    renderSection({ languages: [{ code: "OTHER", otherName: "French", canRead: true, canWrite: false, canSpeak: false }], updatedAt: null }, { readOnly: true });
    expect(screen.queryByRole("button", { name: "Edit languages" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.queryByLabelText("Name of the other language")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByText("French")).toBeTruthy();
  });
});
