// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled } from "../../../../test-support/dom.js";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh }) }));
vi.mock("@/features/organization/actions/organization-actions", () => ({ updateOrganizationAction: vi.fn(), updateCampusAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));
vi.mock("@/components/common/gst-state-select", () => ({
  GstStateSelect: ({ id = "stateCode", value, onValueChange }) => (
    <select id={id} value={value ?? ""} onChange={(e) => onValueChange(e.target.value)}>
      <option value="">-</option>
      <option value="32">Kerala</option>
    </select>
  ),
}));

const { updateOrganizationAction, updateCampusAction } = await import("@/features/organization/actions/organization-actions");
const { notifyError, notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { OrganizationForm } = await import("@/features/organization/components/organization-form");
const { CampusForm } = await import("@/features/organization/components/campus-form");

const organization = { id: 3, code: "TDC", name: "Dental College", is_active: 1 };
const campus = { id: 1, code: "TMC", name: "Travancore Medicity Campus", timezone: "Asia/Kolkata", is_active: 1 };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("OrganizationForm", () => {
  it("shows the code read-only and saves name and active flag", async () => {
    updateOrganizationAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<OrganizationForm organization={organization} />);
    expect(screen.getByLabelText("Code").value).toBe("TDC");
    expect(isDisabled(screen.getByLabelText("Code"))).toBe(true);
    await user.click(screen.getByRole("checkbox", { name: "Active" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateOrganizationAction).toHaveBeenCalledWith(3, { name: "Dental College", isActive: false }));
    expect(notifySaved).toHaveBeenCalledWith({ entity: "organization", name: "Dental College", isEdit: true });
    expect(push).toHaveBeenCalledWith("/organizations");
  });

  it("blocks a blank name with the shadcn field error", async () => {
    const user = userEvent.setup();
    render(<OrganizationForm organization={organization} />);
    await user.clear(screen.getByLabelText("Name"));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Enter the organization name.")).toBeTruthy();
    expect(updateOrganizationAction).not.toHaveBeenCalled();
  });

  it("shows the server's refusal inline and in a toast", async () => {
    const message = "Deactivate its 2 active department(s), 0 active designation(s) and 0 active building(s) first.";
    updateOrganizationAction.mockResolvedValue(actionError(errors.conflict(message)));
    const user = userEvent.setup();
    render(<OrganizationForm organization={organization} />);
    await user.click(screen.getByRole("checkbox", { name: "Active" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(notifyError).toHaveBeenCalledWith("Couldn't save organization", message);
    expect(push).not.toHaveBeenCalled();
  });

  it("read-only: fields disabled and no save button", () => {
    render(<OrganizationForm organization={organization} readOnly />);
    expect(isDisabled(screen.getByLabelText("Name"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });
});

describe("CampusForm", () => {
  it("saves name and time zone and stays on the page", async () => {
    updateCampusAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<CampusForm campus={campus} />);
    expect(isDisabled(screen.getByLabelText("Code"))).toBe(true);
    await user.clear(screen.getByLabelText("Time zone"));
    await user.type(screen.getByLabelText("Time zone"), "Asia/Dubai");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateCampusAction).toHaveBeenCalledWith({ name: "Travancore Medicity Campus", timezone: "Asia/Dubai", gstin: null, stateCode: null }));
    expect(notifySaved).toHaveBeenCalledWith({ entity: "campus", name: "Travancore Medicity Campus", isEdit: true });
    expect(refresh).toHaveBeenCalled();
  });

  it("saves the clinic's GSTIN and state", async () => {
    updateCampusAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<CampusForm campus={campus} />);
    await user.type(screen.getByLabelText("GSTIN"), "32aabcu9603r1zm");
    await user.selectOptions(screen.getByLabelText("State"), "32");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(updateCampusAction).toHaveBeenCalledWith({ name: "Travancore Medicity Campus", timezone: "Asia/Kolkata", gstin: "32AABCU9603R1ZM", stateCode: "32" }),
    );
  });

  it("shows the GSTIN error from the shadcn Field and does not submit", async () => {
    const user = userEvent.setup();
    render(<CampusForm campus={campus} />);
    await user.type(screen.getByLabelText("GSTIN"), "32AABCU9603R1Z");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Enter a valid 15-character GSTIN, for example 32AABCU9603R1ZM.")).toBeTruthy();
    expect(updateCampusAction).not.toHaveBeenCalled();
  });

  it("rejects an unknown time zone before submitting", async () => {
    const user = userEvent.setup();
    render(<CampusForm campus={campus} />);
    await user.clear(screen.getByLabelText("Time zone"));
    await user.type(screen.getByLabelText("Time zone"), "Mars/Olympus");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Choose a valid time zone.")).toBeTruthy();
    expect(updateCampusAction).not.toHaveBeenCalled();
  });

  it("read-only: no save button", () => {
    render(<CampusForm campus={campus} readOnly />);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });
});
