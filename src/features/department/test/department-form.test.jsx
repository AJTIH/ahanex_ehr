// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled, slotOf } from "../../../../test-support/dom.js";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/features/department/actions/department-actions", () => ({ createDepartmentAction: vi.fn(), updateDepartmentAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { createDepartmentAction, updateDepartmentAction } = await import("@/features/department/actions/department-actions");
const { notifyError, notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { DepartmentForm } = await import("@/features/department/components/department-form");

const OPTIONS = {
  organizations: [{ id: 1, name: "Hospital" }],
  departments: [
    { id: 30, name: "Human Resources", code: "HR", organizationId: 1, parentId: null },
    { id: 31, name: "Recruitment", code: "REC", organizationId: 1, parentId: 30 },
  ],
  headCandidates: [{ id: 7, name: "Asha", username: "asha" }],
};
const existing = {
  id: 30, organization_id: 1, organization_name: "Hospital", code: "HR", name: "Human Resources", description: "People",
  cost_centre: "CC-1", parent_department_id: null, head_user_id: null, is_active: 1,
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("DepartmentForm — create", () => {
  it("shows shadcn FieldError messages and does not submit invalid input", async () => {
    const user = userEvent.setup();
    render(<DepartmentForm options={{ ...OPTIONS, organizations: [{ id: 1, name: "A" }, { id: 2, name: "B" }] }} />);
    await user.click(screen.getByRole("button", { name: "Create department" }));
    expect(slotOf(await screen.findByText("Enter a department name."))).toBe("field-error");
    expect(screen.getByText("Choose an organization.")).toBeTruthy();
    expect(createDepartmentAction).not.toHaveBeenCalled();
  });

  it("selects the only organization, submits, toasts and returns to the list", async () => {
    createDepartmentAction.mockResolvedValue({ id: 9 });
    const user = userEvent.setup();
    render(<DepartmentForm options={OPTIONS} />);
    await user.type(screen.getByLabelText("Name"), "Finance");
    await user.click(screen.getByRole("button", { name: "Create department" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/departments"));
    expect(createDepartmentAction).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 1, name: "Finance", parentDepartmentId: null, headUserId: null }),
    );
    expect(notifySaved).toHaveBeenCalledWith({ entity: "department", name: "Finance", isEdit: false });
  });

  it("shows the server's message inline and in a toast when the action refuses", async () => {
    const message = "A department with this code already exists in this organization.";
    createDepartmentAction.mockResolvedValue(actionError(errors.conflict(message)));
    const user = userEvent.setup();
    render(<DepartmentForm options={OPTIONS} />);
    await user.type(screen.getByLabelText("Name"), "Human Resources");
    await user.click(screen.getByRole("button", { name: "Create department" }));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(notifyError).toHaveBeenCalledWith("Couldn't save department", message);
    expect(push).not.toHaveBeenCalled();
  });

  it("disables saving while offline", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    render(<DepartmentForm options={OPTIONS} />);
    expect(isDisabled(screen.getByRole("button", { name: "Create department" }))).toBe(true);
  });
});

describe("DepartmentForm — edit", () => {
  it("shows the generated code read-only, shows the organization, and saves with isActive", async () => {
    updateDepartmentAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<DepartmentForm department={existing} options={OPTIONS} />);
    expect(isDisabled(screen.getByLabelText("Code"))).toBe(true);
    expect(screen.getByLabelText("Organization").value).toBe("Hospital");
    await user.clear(screen.getByLabelText("Cost centre"));
    await user.type(screen.getByLabelText("Cost centre"), "CC-9");
    await user.click(screen.getByRole("checkbox", { name: "Active" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateDepartmentAction).toHaveBeenCalled());
    expect(updateDepartmentAction).toHaveBeenCalledWith(
      30,
      expect.objectContaining({ costCentre: "CC-9", isActive: false, name: "Human Resources" }),
    );
    expect(notifySaved).toHaveBeenCalledWith({ entity: "department", name: "Human Resources", isEdit: true });
  });

  it("read-only: fields disabled and no save button", () => {
    render(<DepartmentForm department={existing} options={OPTIONS} readOnly />);
    expect(isDisabled(screen.getByLabelText("Name"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
  });

  it("without any head candidates the head field says why it is unavailable", () => {
    render(<DepartmentForm department={existing} options={{ ...OPTIONS, headCandidates: [] }} />);
    expect(screen.getByText("Choosing a head needs the right to view users.")).toBeTruthy();
  });
});
