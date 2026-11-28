// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/hooks/use-online-status", () => ({ useOnlineStatus: () => true }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));
vi.mock("@/features/auth/actions/security-actions", () => ({
  saveDocUnlockMinutesAction: vi.fn(async () => ({ changed: true })),
}));

const { SecuritySettingsForm } = await import("@/features/auth/components/security-settings-form");

describe("SecuritySettingsForm", () => {
  it("shows the unlock minutes, with nothing to save yet", () => {
    render(<SecuritySettingsForm docUnlockMinutes={15} canManage />);
    expect(screen.getByLabelText(/document unlock time/i).value).toBe("15");
    expect(screen.getByRole("button", { name: /save settings/i }).disabled).toBe(true);
  });

  it("no longer offers a sign-in two-factor mode", () => {
    render(<SecuritySettingsForm docUnlockMinutes={15} canManage />);
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByText(/two-factor at sign-in/i)).toBeNull();
  });

  it("enables Save once the minutes change", async () => {
    render(<SecuritySettingsForm docUnlockMinutes={15} canManage />);
    const input = screen.getByLabelText(/document unlock time/i);
    await userEvent.clear(input);
    await userEvent.type(input, "30");
    expect(screen.getByRole("button", { name: /save settings/i }).disabled).toBe(false);
  });

  it("cannot be changed without the manage right", () => {
    render(<SecuritySettingsForm docUnlockMinutes={15} canManage={false} />);
    expect(screen.getByLabelText(/document unlock time/i).disabled).toBe(true);
    expect(screen.getByText(/view these settings but not change/i)).toBeTruthy();
  });
});
