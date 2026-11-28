// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled, slotOf } from "../../../../test-support/dom.js";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/features/user/actions/user-actions", () => ({ createUserAction: vi.fn(), updateUserAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn(), notifyWarning: vi.fn() }));

const { createUserAction, updateUserAction } = await import("@/features/user/actions/user-actions");
const { UserForm } = await import("@/features/user/components/user-form");

const OPTIONS = {
  canManageRoles: true,
  roles: [
    { id: 3, code: "VIEWER", name: "Viewer", description: "Looks at things" },
    { id: 4, code: "ADMIN", name: "Administrator", description: null },
  ],
  mfaRoleCodes: ["ADMIN"],
  campuses: [{ id: 1, code: "TMC", name: "Travancore Medicity Campus" }],
};

beforeEach(() => Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true }));

describe("UserForm", () => {
  it("validates with shadcn FieldError, including the password policy", async () => {
    const user = userEvent.setup();
    render(<UserForm options={OPTIONS} />);
    await user.type(screen.getByLabelText("Username"), "ab");
    await user.type(screen.getByLabelText("Temporary password"), "short");
    await user.click(screen.getByRole("button", { name: "Create user" }));

    expect(slotOf(await screen.findByText("Username must be at least 3 characters."))).toBe("field-error");
    expect(screen.getByText("Enter the full name.")).toBeTruthy();
    expect(screen.getByText("Password must be at least 10 characters.")).toBeTruthy();
    expect(createUserAction).not.toHaveBeenCalled();
  });

  it("offers each role as a checkbox per campus, flagging roles that need two-factor", () => {
    render(<UserForm options={OPTIONS} />);
    expect(screen.getByLabelText(/Viewer/).getAttribute("role")).toBe("checkbox");
    expect(screen.getByText("Looks at things")).toBeTruthy();
    expect(screen.getByText("Two-factor")).toBeTruthy();
  });

  it("generates a password that satisfies the rules and shows it", async () => {
    const user = userEvent.setup();
    render(<UserForm options={OPTIONS} />);
    await user.click(screen.getByRole("button", { name: "Generate" }));
    const input = screen.getByLabelText("Temporary password");
    expect(input.getAttribute("type")).toBe("text");
    expect(input.value).toMatch(/^(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{14}$/);
  });

  it("sends the ticked roles and locks the MFA switch when a role requires it", async () => {
    createUserAction.mockResolvedValue({ id: 22 });
    const user = userEvent.setup();
    render(<UserForm options={OPTIONS} />);
    await user.type(screen.getByLabelText("Username"), "ward.lead");
    await user.type(screen.getByLabelText("Full name"), "Ward Lead");
    await user.type(screen.getByLabelText("Temporary password"), "Welcome2026");
    await user.click(screen.getByLabelText(/Viewer/));
    await user.click(screen.getByLabelText(/Administrator/));
    expect(isDisabled(screen.getByRole("switch", { name: /Require two-factor/ }))).toBe(true);
    await user.click(screen.getByRole("button", { name: "Create user" }));
    await waitFor(() => expect(createUserAction).toHaveBeenCalled());
    expect(createUserAction.mock.calls.at(-1)[0].assignments).toEqual([
      { roleId: 3, campusId: 1 },
      { roleId: 4, campusId: 1 },
    ]);
  });

  it("creates without a role when none is chosen", async () => {
    createUserAction.mockResolvedValue({ id: 21 });
    const user = userEvent.setup();
    render(<UserForm options={OPTIONS} />);
    await user.type(screen.getByLabelText("Username"), "nurse.anu");
    await user.type(screen.getByLabelText("Full name"), "Anu Thomas");
    await user.type(screen.getByLabelText("Temporary password"), "Welcome2026");
    await user.click(screen.getByRole("button", { name: "Create user" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/users"));
    expect(createUserAction).toHaveBeenCalledWith({
      username: "nurse.anu",
      displayName: "Anu Thomas",
      email: "",
      mobile: "",
      gender: "",
      temporaryPassword: "Welcome2026",
      assignments: [],
      allowSignIn: true,
      forcePasswordChange: true,
      requireMfa: false,
      allowOtp: false,
      sendSetPasswordLink: false,
    });
  });

  it("edit mode locks the username, hides the password and sends only the profile", async () => {
    updateUserAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<UserForm user={{ id: 21, username: "nurse.anu", display_name: "Anu", email: null }} />);
    expect(isDisabled(screen.getByLabelText("Username"))).toBe(true);
    expect(screen.queryByLabelText("Temporary password")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateUserAction).toHaveBeenCalledWith(21, { displayName: "Anu", email: "", mobile: "", gender: "", allowOtp: false }));
  });
});

describe("UserForm — OTP sign-in", () => {
  const allowSwitch = () => screen.getByRole("switch", { name: "Allow OTP sign-in" });

  it("keeps the Allow OTP switch off and disabled until a mobile number is typed", async () => {
    const user = userEvent.setup();
    render(<UserForm options={OPTIONS} />);
    expect(isDisabled(allowSwitch())).toBe(true);
    expect(screen.getByText("Enter a mobile number to use this.")).toBeTruthy();
    await user.type(screen.getByLabelText("Mobile number"), "9876543210");
    expect(isDisabled(allowSwitch())).toBe(false);
  });

  it("rejects a mobile number that is not a 10-digit Indian mobile and does not submit", async () => {
    const user = userEvent.setup();
    render(<UserForm options={OPTIONS} />);
    await user.type(screen.getByLabelText("Username"), "ward.lead");
    await user.type(screen.getByLabelText("Full name"), "Ward Lead");
    await user.type(screen.getByLabelText("Temporary password"), "Welcome2026");
    await user.type(screen.getByLabelText("Mobile number"), "12345");
    await user.click(screen.getByRole("button", { name: "Create user" }));
    expect(slotOf(await screen.findByText("Enter a valid 10-digit mobile number."))).toBe("field-error");
    expect(createUserAction).not.toHaveBeenCalled();
  });

  it("sends the tidied mobile number and allowOtp when creating", async () => {
    createUserAction.mockResolvedValue({ id: 30 });
    const user = userEvent.setup();
    render(<UserForm options={OPTIONS} />);
    await user.type(screen.getByLabelText("Username"), "ward.lead");
    await user.type(screen.getByLabelText("Full name"), "Ward Lead");
    await user.type(screen.getByLabelText("Temporary password"), "Welcome2026");
    await user.type(screen.getByLabelText("Mobile number"), "+91 98765-43210");
    await user.click(allowSwitch());
    await user.click(screen.getByRole("button", { name: "Create user" }));
    await waitFor(() => expect(createUserAction).toHaveBeenCalledWith(expect.objectContaining({ mobile: "9876543210", allowOtp: true })));
  });

  it("edit mode shows the stored number and the current switch state", async () => {
    updateUserAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<UserForm user={{ id: 21, username: "nurse.anu", display_name: "Anu", email: null, mobile: "9876543210", otp_enabled: 1 }} />);
    expect(screen.getByLabelText("Mobile number").value).toBe("9876543210");
    expect(allowSwitch().getAttribute("aria-checked")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateUserAction).toHaveBeenCalledWith(21, expect.objectContaining({ mobile: "9876543210", allowOtp: true })));
  });

  it("clearing the number in edit mode switches OTP off", async () => {
    updateUserAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<UserForm user={{ id: 21, username: "nurse.anu", display_name: "Anu", email: null, mobile: "9876543210", otp_enabled: 1 }} />);
    await user.clear(screen.getByLabelText("Mobile number"));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateUserAction).toHaveBeenCalledWith(21, expect.objectContaining({ mobile: "", allowOtp: false })));
  });
});

describe("UserForm — sensitive-data access", () => {
  const sensitiveSwitch = () => screen.queryByRole("switch", { name: "Allow sensitive-data access" });

  it("is not offered to someone who may not grant it, and is not sent", async () => {
    updateUserAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<UserForm user={{ id: 21, username: "nurse.anu", display_name: "Anu", email: null, sensitive_access: 1 }} options={{ canGrantSensitive: false }} />);
    expect(sensitiveSwitch()).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateUserAction).toHaveBeenCalled());
    expect(updateUserAction.mock.calls[0][1]).not.toHaveProperty("allowSensitive");
  });

  it("is offered to an administrator, off for a new user", () => {
    render(<UserForm options={{ ...OPTIONS, canGrantSensitive: true }} />);
    expect(sensitiveSwitch().getAttribute("aria-checked")).toBe("false");
  });

  it("an administrator creating a user sends the switch", async () => {
    createUserAction.mockResolvedValue({ id: 31 });
    const user = userEvent.setup();
    render(<UserForm options={{ ...OPTIONS, canGrantSensitive: true }} />);
    await user.type(screen.getByLabelText("Username"), "hr.lead");
    await user.type(screen.getByLabelText("Full name"), "HR Lead");
    await user.type(screen.getByLabelText("Temporary password"), "Welcome2026");
    await user.click(sensitiveSwitch());
    await user.click(screen.getByRole("button", { name: "Create user" }));
    await waitFor(() => expect(createUserAction).toHaveBeenCalledWith(expect.objectContaining({ allowSensitive: true })));
  });

  it("editing shows the stored state and sends a change", async () => {
    updateUserAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<UserForm user={{ id: 21, username: "nurse.anu", display_name: "Anu", email: null, sensitive_access: 1 }} options={{ canGrantSensitive: true }} />);
    expect(sensitiveSwitch().getAttribute("aria-checked")).toBe("true");
    await user.click(sensitiveSwitch());
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateUserAction).toHaveBeenCalledWith(21, expect.objectContaining({ allowSensitive: false })));
  });
});

describe("UserForm — disable two-factor authentication", () => {
  const mfaSwitch = () => screen.queryByRole("switch", { name: "Disable two-factor authentication" });
  const stored = { id: 21, username: "nurse.anu", display_name: "Anu", email: null, mfa_disabled: 1 };

  it("is not offered to someone who may not manage it, and is not sent", async () => {
    updateUserAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<UserForm user={stored} options={{ canManageMfaSwitch: false }} />);
    expect(mfaSwitch()).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateUserAction).toHaveBeenCalled());
    expect(updateUserAction.mock.calls[0][1]).not.toHaveProperty("disableMfa");
  });

  it("is offered to an administrator on the Add user form, off for a new user", () => {
    render(<UserForm options={{ ...OPTIONS, canManageMfaSwitch: true }} />);
    expect(mfaSwitch().getAttribute("aria-checked")).toBe("false");
  });

  it("an administrator creating a user sends the switch, and Require two-factor is switched off and locked while it is on", async () => {
    createUserAction.mockResolvedValue({ id: 32 });
    const user = userEvent.setup();
    render(<UserForm options={{ ...OPTIONS, canManageMfaSwitch: true }} />);
    await user.type(screen.getByLabelText("Username"), "lab.tech");
    await user.type(screen.getByLabelText("Full name"), "Lab Tech");
    await user.type(screen.getByLabelText("Temporary password"), "Welcome2026");
    await user.click(screen.getByRole("switch", { name: "Require two-factor (MFA)" }));
    await user.click(mfaSwitch());
    const require = screen.getByRole("switch", { name: "Require two-factor (MFA)" });
    expect(require.getAttribute("aria-checked")).toBe("false");
    expect(isDisabled(require)).toBe(true);
    await user.click(screen.getByRole("button", { name: "Create user" }));
    await waitFor(() => expect(createUserAction).toHaveBeenCalledWith(expect.objectContaining({ disableMfa: true, requireMfa: false })));
  });

  it("editing shows the stored state and sends a change", async () => {
    updateUserAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<UserForm user={stored} options={{ canManageMfaSwitch: true }} />);
    expect(mfaSwitch().getAttribute("aria-checked")).toBe("true");
    await user.click(mfaSwitch());
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateUserAction).toHaveBeenCalledWith(21, expect.objectContaining({ disableMfa: false })));
  });
});
