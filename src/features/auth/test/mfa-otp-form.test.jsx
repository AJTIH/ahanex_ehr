// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled } from "../../../../test-support/dom.js";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/features/auth/actions/auth-actions", () => ({ sendOtpAction: vi.fn(), verifyOtpAction: vi.fn() }));

const { sendOtpAction, verifyOtpAction } = await import("@/features/auth/actions/auth-actions");
const { MfaOtpForm } = await import("@/features/auth/components/mfa-otp-form");

const PROPS = { next: "/modules", canSend: true, maskedMobile: "••••••3210", resendInSeconds: 0 };

beforeEach(() => Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true }));

describe("MfaOtpForm", () => {
  it("sends nothing when it opens and asks the user to press Send code", () => {
    render(<MfaOtpForm {...PROPS} />);
    expect(sendOtpAction).not.toHaveBeenCalled();
    expect(screen.getByText("We will text a 6-digit code to ••••••3210.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send code" })).toBeTruthy();
    expect(screen.queryByLabelText("SMS code")).toBeNull();
  });

  it("sends the code on request, then shows the code box and a resend countdown", async () => {
    sendOtpAction.mockResolvedValue({ success: true, maskedMobile: "••••••3210", resendInSeconds: 60 });
    const user = userEvent.setup();
    render(<MfaOtpForm {...PROPS} />);
    await user.click(screen.getByRole("button", { name: "Send code" }));

    expect(await screen.findByLabelText("SMS code")).toBeTruthy();
    expect(screen.getByText("We sent a 6-digit code to ••••••3210.")).toBeTruthy();
    const resend = await screen.findByRole("button", { name: /Resend in \d+s/ });
    expect(isDisabled(resend)).toBe(true);
  });

  it("shows the server's message when the code could not be sent and keeps the box hidden", async () => {
    sendOtpAction.mockResolvedValue({ error: "We could not send the SMS code right now. Try again in a minute." });
    const user = userEvent.setup();
    render(<MfaOtpForm {...PROPS} />);
    await user.click(screen.getByRole("button", { name: "Send code" }));
    expect(await screen.findByText("We could not send the SMS code right now. Try again in a minute.")).toBeTruthy();
    expect(screen.queryByLabelText("SMS code")).toBeNull();
  });

  it("resumes the countdown and the code box when a code was sent moments ago", () => {
    render(<MfaOtpForm {...PROPS} resendInSeconds={42} />);
    expect(screen.getByLabelText("SMS code")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Resend in 42s" })).toBeTruthy();
  });

  it("submits the typed code with the page to return to", async () => {
    verifyOtpAction.mockResolvedValue(null);
    const user = userEvent.setup();
    render(<MfaOtpForm {...PROPS} resendInSeconds={30} />);
    await user.type(screen.getByLabelText("SMS code"), "482913");
    await user.click(screen.getByRole("button", { name: "Verify" }));
    await waitFor(() => expect(verifyOtpAction).toHaveBeenCalled());
    const formData = verifyOtpAction.mock.calls[0][1];
    expect(formData.get("code")).toBe("482913");
    expect(formData.get("next")).toBe("/modules");
  });

  it("shows a wrong-code message from the server", async () => {
    verifyOtpAction.mockResolvedValue({ error: "That code is not valid or has expired. Request a new one and try again." });
    const user = userEvent.setup();
    render(<MfaOtpForm {...PROPS} resendInSeconds={30} />);
    await user.type(screen.getByLabelText("SMS code"), "000000");
    await user.click(screen.getByRole("button", { name: "Verify" }));
    expect(await screen.findByText(/not valid or has expired/)).toBeTruthy();
  });

  it("tells a user with no mobile number to ask an administrator, with no send button", () => {
    render(<MfaOtpForm {...PROPS} canSend={false} maskedMobile={null} />);
    expect(screen.getByRole("alert").textContent).toMatch(/No mobile number is registered/);
    expect(screen.queryByRole("button", { name: "Send code" })).toBeNull();
  });

  it("offers the authenticator app only when a link is given", () => {
    const { unmount } = render(<MfaOtpForm {...PROPS} />);
    expect(screen.queryByRole("link", { name: /authenticator app/ })).toBeNull();
    unmount();
    render(<MfaOtpForm {...PROPS} backHref="/mfa?next=%2Fmodules" />);
    expect(screen.getByRole("link", { name: /authenticator app/ }).getAttribute("href")).toBe("/mfa?next=%2Fmodules");
  });

  it("disables sending while offline", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    render(<MfaOtpForm {...PROPS} />);
    expect(isDisabled(screen.getByRole("button", { name: "Send code" }))).toBe(true);
  });
});
