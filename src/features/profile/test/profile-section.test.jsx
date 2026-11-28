// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";

const { ProfileSection } = await import("@/features/profile/components/profile-section");

const onSubmit = vi.fn((event) => event.preventDefault());
const onCancel = vi.fn();
const renderSection = (props = {}) =>
  render(
    <ProfileSection id="personal" title="Personal details" description="Birth and family." onSubmit={onSubmit} onCancel={onCancel} view={<p>the saved values</p>} {...props}>
      <p>the fields</p>
    </ProfileSection>,
  );
const openEditor = () => fireEvent.click(screen.getByRole("button", { name: "Edit personal details" }));

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("ProfileSection", () => {
  it("shows the title, the description and the saved values; the fields stay out of sight until Edit", () => {
    renderSection();
    expect(screen.getByText("Personal details")).toBeTruthy();
    expect(screen.getByText("Birth and family.")).toBeTruthy();
    expect(screen.getByText("the saved values")).toBeTruthy();
    expect(screen.queryByText("the fields")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("the pencil opens a dialog with the fields, Cancel and a Save button that submits the form", () => {
    renderSection();
    openEditor();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("the fields")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeTruthy();
    const save = within(dialog).getByRole("button", { name: "Save" });
    expect(save.getAttribute("type")).toBe("submit");
    expect(save.getAttribute("form")).toBe("personal-form");
    expect(dialog.querySelector("form#personal-form")).not.toBeNull();
    fireEvent.click(save);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("has no pencil, no dialog and no form when read only: the values only", () => {
    renderSection({ readOnly: true });
    expect(screen.queryByRole("button", { name: "Edit personal details" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("the fields")).toBeNull();
    expect(screen.getByText("the saved values")).toBeTruthy();
  });

  it("without a view it just shows its children, with no pencil (the Restricted notice of a sensitive section)", () => {
    render(
      <ProfileSection id="statutory" title="Statutory details" onSubmit={onSubmit}>
        <p>Restricted</p>
      </ProfileSection>,
    );
    expect(screen.getByText("Restricted")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit statutory details" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Cancel calls onCancel and closes the dialog", () => {
    renderSection();
    openEditor();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("closing the dialog with Escape counts as Cancel", () => {
    renderSection();
    openEditor();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a successful save (savedAt changes) closes the dialog and shows the Saved tick", () => {
    const { rerender } = renderSection();
    openEditor();
    expect(screen.getByRole("dialog")).toBeTruthy();
    rerender(
      <ProfileSection id="personal" title="Personal details" onSubmit={onSubmit} onCancel={onCancel} view={<p>the saved values</p>} savedAt={123}>
        <p>the fields</p>
      </ProfileSection>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Saved ✓")).toBeTruthy();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("shows a Saved tick in a polite live region after a save", () => {
    renderSection({ savedAt: Date.now() });
    const tick = screen.getByText("Saved ✓");
    expect(tick.getAttribute("aria-live")).toBe("polite");
    expect(tick.getAttribute("role")).toBe("status");
  });

  it("the tick disappears after about four seconds", () => {
    vi.useFakeTimers();
    try {
      renderSection({ savedAt: 1 });
      expect(screen.getByText("Saved ✓")).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(3500);
      });
      expect(screen.getByText("Saved ✓")).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(screen.queryByText("Saved ✓")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows no tick before any save", () => {
    renderSection();
    expect(screen.queryByText("Saved ✓")).toBeNull();
  });

  it("warns about unsaved changes while dirty, in the dialog and when the tab is closed", () => {
    const { rerender } = renderSection({ dirty: true });
    openEditor();
    expect(within(screen.getByRole("dialog")).getByText("You have unsaved changes in this section.")).toBeTruthy();
    const whileDirty = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(whileDirty);
    expect(whileDirty.defaultPrevented).toBe(true);

    rerender(
      <ProfileSection id="personal" title="Personal details" onSubmit={onSubmit} view={<p>the saved values</p>} dirty={false}>
        <p>the fields</p>
      </ProfileSection>,
    );
    expect(screen.queryByText("You have unsaved changes in this section.")).toBeNull();
    const whenClean = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(whenClean);
    expect(whenClean.defaultPrevented).toBe(false);
  });

  it("blocks the screen with the saving overlay and disables Save and Cancel while saving", () => {
    const { rerender } = renderSection();
    openEditor();
    rerender(
      <ProfileSection id="personal" title="Personal details" onSubmit={onSubmit} onCancel={onCancel} view={<p>the saved values</p>} saving>
        <p>the fields</p>
      </ProfileSection>,
    );
    expect(screen.getByText(/Saving\. Please wait/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving..." }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Cancel" }).disabled).toBe(true);
    // a save in flight is never closed over
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("the pencil is disabled while offline", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    renderSection();
    expect(screen.getByRole("button", { name: "Edit personal details" }).disabled).toBe(true);
  });
});
