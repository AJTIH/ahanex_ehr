// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/features/employee/actions/employee-actions", () => ({ changeDesignationAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));
vi.mock("@/hooks/use-online-status", () => ({ useOnlineStatus: vi.fn(() => true) }));

const { changeDesignationAction } = await import("@/features/employee/actions/employee-actions");
const { useOnlineStatus } = await import("@/hooks/use-online-status");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { ChangeDesignationDialog } = await import("@/features/employee/components/change-designation-dialog");

const employee = { id: 41, full_name: "Asha Nair", employee_no: 7007, organization_id: 3, department_name: "Human Resources", designation_id: 50, designation_name: "Manager", effective_from: "2026-01-05" };
const designations = [
  { id: 50, name: "Manager", organizationId: 3 },
  { id: 51, name: "Senior Manager", organizationId: 3 },
  { id: 60, name: "Professor", organizationId: 4 }, // another organization: never offered
];

beforeEach(() => {
  vi.clearAllMocks();
  useOnlineStatus.mockReturnValue(true);
});

const open = async () => {
  const user = userEvent.setup();
  render(<ChangeDesignationDialog employee={employee} designations={designations} />);
  await user.click(screen.getByRole("button", { name: "Change designation" }));
  return user;
};
const submit = (user) => user.click(screen.getAllByRole("button", { name: "Change designation" }).at(-1));

describe("ChangeDesignationDialog", () => {
  it("says what the employee is now and that the department and numbers stay", async () => {
    await open();
    expect(screen.getByText(/Emp No 7007 is now Manager in Human Resources, since 2026-01-05/)).toBeTruthy();
  });

  it("offers only the other designations of the employee's own organization", async () => {
    const user = await open();
    await user.click(screen.getByLabelText("New designation"));
    expect(await screen.findByRole("option", { name: "Senior Manager" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Manager" })).toBeNull(); // the current one
    expect(screen.queryByRole("option", { name: "Professor" })).toBeNull(); // another organization
  });

  it("will not submit without a designation", async () => {
    const user = await open();
    await submit(user);
    expect(await screen.findByText("Choose the new designation.")).toBeTruthy();
    expect(changeDesignationAction).not.toHaveBeenCalled();
  });

  it("sends the chosen designation and the day it takes effect", async () => {
    changeDesignationAction.mockResolvedValue({ ok: true, data: { ok: true } });
    const user = await open();
    await user.click(screen.getByLabelText("New designation"));
    await user.click(await screen.findByRole("option", { name: "Senior Manager" }));
    const day = screen.getByLabelText("Takes effect on");
    await user.clear(day);
    await user.type(day, "2026-03-01");
    await submit(user);
    await waitFor(() => expect(changeDesignationAction).toHaveBeenCalledWith(41, { designationId: 51, effectiveFrom: "2026-03-01" }));
  });

  it("shows the server's message when the change is refused", async () => {
    changeDesignationAction.mockResolvedValue(actionError(errors.validation("The change must take effect after 2026-01-05, when the current assignment started.")));
    const user = await open();
    await user.click(screen.getByLabelText("New designation"));
    await user.click(await screen.findByRole("option", { name: "Senior Manager" }));
    await submit(user);
    expect(await screen.findByText(/must take effect after 2026-01-05/, { selector: "[role=alert], p, div" })).toBeTruthy();
  });

  it("cannot be submitted while offline", async () => {
    useOnlineStatus.mockReturnValue(false);
    await open();
    expect(screen.getByText(/needs a connection/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Change designation" }).at(-1).disabled).toBe(true);
  });
});
