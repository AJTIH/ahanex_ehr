// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { ProtectedSurface } from "@/features/file/components/protected-surface";

const key = (init) => new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });

describe("ProtectedSurface", () => {
  it("blocks right-click on the content and anywhere on the page while the viewer is open", () => {
    const { getByText } = render(<ProtectedSurface><p>secret page</p></ProtectedSurface>);
    expect(fireEvent.contextMenu(getByText("secret page"))).toBe(false); // false = default was prevented
    expect(fireEvent.contextMenu(document.body)).toBe(false);
  });

  it.each([
    ["Ctrl+S (save)", { key: "s", ctrlKey: true }],
    ["Ctrl+P (print)", { key: "p", ctrlKey: true }],
    ["Ctrl+C (copy)", { key: "c", ctrlKey: true }],
    ["Ctrl+X", { key: "x", ctrlKey: true }],
    ["Ctrl+A (select all)", { key: "a", ctrlKey: true }],
    ["Ctrl+U (view source)", { key: "u", ctrlKey: true }],
    ["Cmd+S on a Mac", { key: "S", metaKey: true }],
    ["PrintScreen", { key: "PrintScreen" }],
  ])("blocks %s", (_label, init) => {
    render(<ProtectedSurface>x</ProtectedSurface>);
    const event = key(init);
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves ordinary typing and unrelated shortcuts alone", () => {
    render(<ProtectedSurface>x</ProtectedSurface>);
    for (const init of [{ key: "s" }, { key: "Escape" }, { key: "Tab" }, { key: "z", ctrlKey: true }]) {
      const event = key(init);
      window.dispatchEvent(event);
      expect(event.defaultPrevented, JSON.stringify(init)).toBe(false);
    }
  });

  it("blocks copy, cut, drag and text selection on the content", () => {
    const { getByText } = render(<ProtectedSurface><p>secret page</p></ProtectedSurface>);
    const content = getByText("secret page");
    expect(fireEvent.copy(content)).toBe(false);
    expect(fireEvent.cut(content)).toBe(false);
    expect(fireEvent.dragStart(content)).toBe(false);
  });

  it("is not selectable and carries a print rule that blanks the page", () => {
    const { container } = render(<ProtectedSurface>x</ProtectedSurface>);
    expect(container.querySelector("[data-protected-surface]").className).toMatch(/select-none/);
    expect(container.querySelector("style").textContent).toMatch(/@media print[\s\S]*visibility: hidden/);
    expect(container.querySelector("style").textContent).toMatch(/Printing is disabled/);
  });

  it("reports each blocked attempt to the caller", () => {
    const onBlocked = vi.fn();
    const { getByText } = render(<ProtectedSurface onBlockedAttempt={onBlocked}><p>x</p></ProtectedSurface>);
    window.dispatchEvent(key({ key: "s", ctrlKey: true }));
    fireEvent.contextMenu(getByText("x"));
    expect(onBlocked).toHaveBeenCalledWith("key:s");
    expect(onBlocked).toHaveBeenCalledWith("contextmenu");
  });

  it("stops blocking once the viewer is closed (listeners are removed)", () => {
    const { unmount } = render(<ProtectedSurface>x</ProtectedSurface>);
    unmount();
    const event = key({ key: "s", ctrlKey: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(fireEvent.contextMenu(document.body)).toBe(true);
  });
});
