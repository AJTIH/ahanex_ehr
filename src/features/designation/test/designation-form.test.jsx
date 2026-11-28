// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled, slotOf } from "../../../../test-support/dom.js";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/features/designation/actions/designation-actions", () => ({ createDesignationAction: vi.fn(), updateDesignationAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { createDesignationAction, updateDesignationAction } = await import("@/features/designation/actions/designation-actions");
const { notifyError, notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { DesignationForm } = await import("@/features/designation/components/designation-form");

const OPTIONS = { organizations: [{ id: 1, name: "Hospital" }], seniorityLevels: [{ id: 4, name: "Assistant Manager", levelRank: 40 }, { id: 5, name: "Manager", levelRank: 50 }] };
const existing = { id: 40, organization_id: 1, organization_name: "Hospital", code: "DSG0001", name: "Staff Nurse", is_active: 1 };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("DesignationForm — create", () => {
  it("shows shadcn FieldError messages and does not submit invalid input", async () => {
    const user = userEvent.setup();
    render(<DesignationForm options={{ organizations: [{ id: 1, name: "A" }, { id: 2, name: "B" }] }} />);
    await user.click(screen.getByRole("button", { name: "Create designation" }));
    expect(slotOf(await screen.findByText("Enter a designation name."))).toBe("field-error");
    expect(screen.getByText("Choose an organization.")).toBeTruthy();
    expect(createDesignationAction).not.toHaveBeenCalled();
  });

  it("has a read-only generated code, selects the only organization, submits, toasts and returns to the list", async () => {
    createDesignationAction.mockResolvedValue({ id: 9, code: "DSG0009" });
    const user = userEvent.setup();
    render(<DesignationForm options={OPTIONS} />);
    expect(isDisabled(screen.getByLabelText("Code"))).toBe(true);
    await user.type(screen.getByLabelText("Name"), "Technician");
    await user.click(screen.getByRole("button", { name: "Create designation" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/designations"));
    expect(createDesignationAction).toHaveBeenCalledWith({ organizationId: 1, name: "Technician", seniorityLevelId: null }); // untouched = no level
    expect(notifySaved).toHaveBeenCalledWith({ entity: "designation", name: "Technician", isEdit: false });
  });

  it("shows the server's message inline and in a toast when the action refuses", async () => {
    const message = "A designation with this name already exists in this organization.";
    createDesignationAction.mockResolvedValue(actionError(errors.conflict(message)));
    const user = userEvent.setup();
    render(<DesignationForm options={OPTIONS} />);
    await user.type(screen.getByLabelText("Name"), "Staff Nurse");
    await user.click(screen.getByRole("button", { name: "Create designation" }));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(notifyError).toHaveBeenCalledWith("Couldn't save designation", message);
    expect(push).not.toHaveBeenCalled();
  });

  it("disables saving while offline", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    render(<DesignationForm options={OPTIONS} />);
    expect(isDisabled(screen.getByRole("button", { name: "Create designation" }))).toBe(true);
  });
});

describe("DesignationForm — seniority level", () => {
  it("offers an optional Seniority level with 'No level' first and the active levels after it", async () => {
    const user = userEvent.setup();
    render(<DesignationForm options={OPTIONS} />);
    expect(screen.getByLabelText("Seniority level").textContent).toContain("No level");
    await user.click(screen.getByLabelText("Seniority level"));
    const names = screen.getAllByRole("option").map((option) => option.textContent);
    expect(names).toEqual(["No level", "Assistant Manager", "Manager"]);
  });

  it("sends the chosen level as a number", async () => {
    createDesignationAction.mockResolvedValue({ id: 9, code: "DSG0009" });
    const user = userEvent.setup();
    render(<DesignationForm options={OPTIONS} />);
    await user.type(screen.getByLabelText("Name"), "Deputy Matron");
    await user.click(screen.getByLabelText("Seniority level"));
    await user.click(screen.getByRole("option", { name: "Assistant Manager" }));
    await user.click(screen.getByRole("button", { name: "Create designation" }));
    await waitFor(() => expect(createDesignationAction).toHaveBeenCalledWith({ organizationId: 1, name: "Deputy Matron", seniorityLevelId: 4 }));
  });

  it("shows the stored level on edit, and choosing 'No level' sends null", async () => {
    updateDesignationAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<DesignationForm designation={{ ...existing, seniority_level_id: 5, seniority_level_name: "Manager" }} options={OPTIONS} />);
    expect(screen.getByLabelText("Seniority level").textContent.trim()).toBe("Manager"); // exactly Manager, not Assistant Manager
    await user.click(screen.getByLabelText("Seniority level"));
    await user.click(screen.getByRole("option", { name: "No level" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateDesignationAction).toHaveBeenCalledWith(40, { name: "Staff Nurse", isActive: true, seniorityLevelId: null }));
  });

  it("is disabled without the Edit right", () => {
    render(<DesignationForm designation={existing} options={OPTIONS} readOnly />);
    expect(isDisabled(screen.getByLabelText("Seniority level"))).toBe(true);
  });
});

describe("DesignationForm — edit", () => {
  it("shows the generated code and organization read-only, and saves with isActive", async () => {
    updateDesignationAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<DesignationForm designation={existing} options={OPTIONS} />);
    expect(screen.getByLabelText("Code").value).toBe("DSG0001");
    expect(isDisabled(screen.getByLabelText("Code"))).toBe(true);
    expect(screen.getByLabelText("Organization").value).toBe("Hospital");
    await user.click(screen.getByRole("checkbox", { name: "Active" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateDesignationAction).toHaveBeenCalledWith(40, { name: "Staff Nurse", isActive: false, seniorityLevelId: null }));
    expect(notifySaved).toHaveBeenCalledWith({ entity: "designation", name: "Staff Nurse", isEdit: true });
  });

  it("read-only: fields disabled and no save button", () => {
    render(<DesignationForm designation={existing} options={OPTIONS} readOnly />);
    expect(isDisabled(screen.getByLabelText("Name"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });
});
