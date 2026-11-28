// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

const { SensitiveField, REVEAL_FAILED, REVEAL_MS } = await import("@/features/profile/components/sensitive-field");

const SECRET = "ABCDE1234F";

const renderField = (props = {}) => {
  const onReveal = vi.fn().mockResolvedValue(SECRET);
  const onChange = vi.fn();
  const view = render(<SensitiveField id="pan" label="PAN" present last4="234F" canEdit revealField="pan" onReveal={onReveal} onChange={onChange} {...props} />);
  return { ...view, onReveal, onChange };
};
const reveal = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Reveal PAN" }));
  });
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("SensitiveField", () => {
  it("is masked by default and the value is nowhere in the page", () => {
    renderField();
    expect(screen.getByText("••••234F")).toBeTruthy();
    expect(document.body.innerHTML).not.toContain(SECRET);
  });

  it("says Not recorded, with no Reveal button, when nothing is stored", () => {
    renderField({ present: false, last4: null, canEdit: false });
    expect(screen.getByText("Not recorded")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reveal PAN" })).toBeNull();
  });

  it("Reveal asks for the field and shows the value", async () => {
    const { onReveal } = renderField();
    await reveal();
    expect(onReveal).toHaveBeenCalledWith("pan");
    expect(screen.getByText(SECRET)).toBeTruthy();
    expect(screen.queryByText("••••234F")).toBeNull();
    // never in an attribute
    expect(document.body.innerHTML.split(SECRET).length - 1).toBe(1);
  });

  it("re-masks after 60 seconds", async () => {
    renderField();
    await reveal();
    expect(screen.getByText(SECRET)).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(REVEAL_MS - 1);
    });
    expect(screen.getByText(SECRET)).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText(SECRET)).toBeNull();
    expect(screen.getByText("••••234F")).toBeTruthy();
  });

  it("Hide masks it again at once", async () => {
    renderField();
    await reveal();
    fireEvent.click(screen.getByRole("button", { name: "Hide PAN" }));
    expect(screen.queryByText(SECRET)).toBeNull();
  });

  it("leaves nothing behind when it is removed: no value in the page and the 60-second re-mask timer is cleared", async () => {
    const { unmount } = renderField();
    await reveal();
    expect(vi.getTimerCount()).toBeGreaterThanOrEqual(1); // the re-mask timer is pending while the value shows
    unmount();
    expect(document.body.innerHTML).not.toContain(SECRET);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a reveal result that arrives after the field was removed is dropped: no state, no timer, nothing rendered", async () => {
    let resolve;
    const late = new Promise((done) => {
      resolve = done;
    });
    const onReveal = vi.fn(() => late);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { unmount } = renderField({ onReveal });
    await reveal(); // the request is in flight
    expect(onReveal).toHaveBeenCalledTimes(1);
    unmount();
    await act(async () => {
      resolve(SECRET);
      await late;
    });
    expect(document.body.innerHTML).not.toContain(SECRET);
    expect(vi.getTimerCount()).toBe(0); // setRevealed never ran, so no re-mask timer was started
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("re-masks when the page is left", async () => {
    renderField();
    await reveal();
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(screen.queryByText(SECRET)).toBeNull();
  });

  it("a failed reveal shows a short generic message and no value", async () => {
    const { onReveal } = renderField();
    onReveal.mockRejectedValue(new Error("Profile encryption is not available."));
    await reveal();
    expect(screen.getByText(REVEAL_FAILED)).toBeTruthy();
    expect(screen.queryByText(/encryption/)).toBeNull();
    expect(screen.getByText("••••234F")).toBeTruthy();
  });

  it("an untouched field reports nothing (keep)", () => {
    const { onChange } = renderField();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("Replace shows an input and reports the typed value; blank goes back to keep", () => {
    const { onChange } = renderField();
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    const input = screen.getByLabelText("PAN");
    fireEvent.change(input, { target: { value: "ZZZZZ9999Z" } });
    expect(onChange).toHaveBeenLastCalledWith("ZZZZZ9999Z");
    fireEvent.change(input, { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it("Cancel after Replace goes back to keep", () => {
    const { onChange } = renderField();
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    fireEvent.change(screen.getByLabelText("PAN"), { target: { value: "ZZZZZ9999Z" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    expect(screen.getByText("••••234F")).toBeTruthy();
  });

  it("Clear reports an empty string, and Undo takes it back", () => {
    const { onChange } = renderField();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(onChange).toHaveBeenLastCalledWith("");
    expect(screen.getByText("Will be cleared when you save.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it("with nothing stored the input is there at once", () => {
    const { onChange } = renderField({ present: false, last4: null });
    fireEvent.change(screen.getByLabelText("PAN"), { target: { value: "ABCDE1234F" } });
    expect(onChange).toHaveBeenLastCalledWith("ABCDE1234F");
  });

  it("without Edit there is no Replace, Clear or input, but Reveal stays", () => {
    renderField({ canEdit: false });
    expect(screen.queryByRole("button", { name: "Replace" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Reveal PAN" })).toBeTruthy();
  });
});
