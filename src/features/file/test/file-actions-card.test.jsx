// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled } from "../../../../test-support/dom.js";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock("@/features/file/actions/file-actions", () => ({ saveFileActionsAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));
const { saveFileActionsAction } = await import("@/features/file/actions/file-actions");
const { notifyError, notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { FileActionsCard } = await import("@/features/file/components/file-actions-card");

const ALL_ON = { view: true, download: true, delete: true };
beforeEach(() => Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true }));
const sw = (name) => screen.getByRole("switch", { name });
const save = () => screen.getByRole("button", { name: "Save options" });

describe("FileActionsCard", () => {
  it("shows the three switches from the saved values", () => {
    render(<FileActionsCard actions={{ view: true, download: false, delete: true }} />);
    expect(isChecked(sw("Allow viewing"))).toBe(true);
    expect(isChecked(sw("Allow downloading"))).toBe(false);
    expect(isChecked(sw("Allow deleting"))).toBe(true);
  });

  it("Save stays disabled until something changes", async () => {
    const user = userEvent.setup();
    render(<FileActionsCard actions={ALL_ON} />);
    expect(isDisabled(save())).toBe(true);
    await user.click(sw("Allow downloading"));
    expect(isDisabled(save())).toBe(false);
    await user.click(sw("Allow downloading")); // back to the saved value
    expect(isDisabled(save())).toBe(true);
  });

  it("saves all three values through unwrapAction, toasts and refreshes", async () => {
    saveFileActionsAction.mockResolvedValue({ changed: ["download"] });
    const user = userEvent.setup();
    render(<FileActionsCard actions={ALL_ON} />);
    await user.click(sw("Allow downloading"));
    await user.click(save());
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(saveFileActionsAction).toHaveBeenCalledWith({ view: true, download: false, delete: true });
    expect(notifySaved).toHaveBeenCalled();
  });

  it("shows the server's refusal inline and as a toast", async () => {
    saveFileActionsAction.mockResolvedValue(actionError(errors.forbidden("You do not have permission to do this.")));
    const user = userEvent.setup();
    render(<FileActionsCard actions={ALL_ON} />);
    await user.click(sw("Allow deleting"));
    await user.click(save());
    expect(await screen.findByText("You do not have permission to do this.")).toBeTruthy();
    expect(notifyError).toHaveBeenCalledWith("Couldn't save the file options", "You do not have permission to do this.");
  });

  it("explains that it applies to every module, and lists a module's own override", () => {
    render(<FileActionsCard actions={ALL_ON} overrides={[{ purpose: "DOCUMENT", key: "download.enabled", value: false }]} />);
    expect(screen.getByText(/Applies to every module unless a module sets its own/)).toBeTruthy();
    expect(screen.getByText(/DOCUMENT \(download off\)/)).toBeTruthy();
  });

  it("is disabled and says so when offline", async () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    render(<FileActionsCard actions={ALL_ON} />);
    expect(screen.getByText(/offline/)).toBeTruthy();
    expect(isDisabled(save())).toBe(true);
    await act(async () => {});
  });
});
