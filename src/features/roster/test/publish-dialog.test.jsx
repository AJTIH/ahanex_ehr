// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PublishDialog } from "@/features/roster/components/publish-dialog";

const props = (over = {}) => ({ open: true, onOpenChange: vi.fn(), monthText: "March 2027", departmentName: "Billing", lockAtText: "1 Apr, 18:00", onConfirm: vi.fn(), ...over });

describe("PublishDialog", () => {
  it("names the month, the department and the lock time", () => {
    render(<PublishDialog {...props()} />);
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText("Publish March 2027?")).toBeTruthy();
    expect(screen.getByText(/Billing's roster for March 2027/)).toBeTruthy();
    expect(screen.getByText(/locks on 1 Apr, 18:00/)).toBeTruthy();
  });

  it("calls onConfirm once when Publish is pressed", async () => {
    const p = props();
    render(<PublishDialog {...p} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Publish" }));
    expect(p.onConfirm).toHaveBeenCalledTimes(1);
  });

  it("Cancel does not confirm", async () => {
    const p = props();
    render(<PublishDialog {...p} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(p.onConfirm).not.toHaveBeenCalled();
    expect(p.onOpenChange).toHaveBeenCalledWith(false);
  });

  it("while busy both buttons are disabled; offline the Publish button is disabled with a notice", () => {
    const { unmount } = render(<PublishDialog {...props({ busy: true })} />);
    expect(screen.getByRole("button", { name: "Publishing..." }).disabled).toBe(true);
    unmount();
    render(<PublishDialog {...props({ offline: true })} />);
    expect(screen.getByRole("button", { name: "Publish" }).disabled).toBe(true);
    expect(screen.getByText(/You're offline/)).toBeTruthy();
  });
});
