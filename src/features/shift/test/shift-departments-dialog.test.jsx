// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked } from "../../../../test-support/dom.js";

vi.mock("@/features/shift/actions/shift-actions", () => ({ getShiftDepartmentsAction: vi.fn(), saveShiftDepartmentsAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { getShiftDepartmentsAction, saveShiftDepartmentsAction } = await import("@/features/shift/actions/shift-actions");
const { notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { ShiftDepartmentsDialog } = await import("@/features/shift/components/shift-departments-dialog");

const data = {
  shift: { id: 7, code: "M", name: "Morning" },
  updatedAt: "2026-11-22T10:00:00.000Z",
  departmentIds: [1, 4],
  departments: [
    { id: 1, name: "Pharmacy", code: "PH", organizationName: "Hospital", isActive: true },
    { id: 2, name: "Laundry", code: "LA", organizationName: "Hospital", isActive: true },
    { id: 3, name: "Radiology", code: "RD", organizationName: "Diagnostics", isActive: true },
    { id: 4, name: "Old Store", code: "OS", organizationName: "Hospital", isActive: false },
  ],
};
const shift = { id: 7, name: "Morning" };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
  getShiftDepartmentsAction.mockResolvedValue(data);
});

async function openDialog(user, props = { canManage: true }) {
  render(<ShiftDepartmentsDialog shift={shift} {...props} />);
  await user.click(screen.getByRole("button", { name: "Departments of Morning" }));
  await screen.findByText("Pharmacy");
}

describe("ShiftDepartmentsDialog", () => {
  it("loads when opened and ticks the mapped departments, including a deactivated one", async () => {
    const user = userEvent.setup();
    await openDialog(user);
    expect(getShiftDepartmentsAction).toHaveBeenCalledWith(7);
    expect(isChecked(screen.getByRole("checkbox", { name: /Pharmacy/ }))).toBe(true);
    expect(isChecked(screen.getByRole("checkbox", { name: /Laundry/ }))).toBe(false);
    expect(isChecked(screen.getByRole("checkbox", { name: /Old Store/ }))).toBe(true);
    expect(screen.getByText("Inactive")).toBeTruthy();
    expect(screen.getByText(/2 of 4 selected/)).toBeTruthy();
  });

  it("filters the list by the search text", async () => {
    const user = userEvent.setup();
    await openDialog(user);
    await user.type(screen.getByLabelText("Search departments"), "radio");
    expect(screen.getByText("Radiology")).toBeTruthy();
    expect(screen.queryByText("Pharmacy")).toBeNull();
    await user.clear(screen.getByLabelText("Search departments"));
    await user.type(screen.getByLabelText("Search departments"), "zzz");
    expect(screen.getByText("No matches")).toBeTruthy();
  });

  it("posts the chosen ids with the token it loaded, and closes", async () => {
    saveShiftDepartmentsAction.mockResolvedValue({ updatedAt: "2026-11-22T10:05:00.000Z", changed: 2 });
    const user = userEvent.setup();
    await openDialog(user);
    await user.click(screen.getByRole("checkbox", { name: /Laundry/ }));
    await user.click(screen.getByRole("checkbox", { name: /Pharmacy/ }));
    await user.click(screen.getByRole("button", { name: "Save departments" }));
    await waitFor(() => expect(saveShiftDepartmentsAction).toHaveBeenCalledTimes(1));
    const [id, payload] = saveShiftDepartmentsAction.mock.calls[0];
    expect(id).toBe(7);
    expect(payload.expectedUpdatedAt).toBe("2026-11-22T10:00:00.000Z");
    expect([...payload.departmentIds].sort()).toEqual([2, 4]);
    expect(notifySaved).toHaveBeenCalled();
  });

  it("shows a stale-save refusal with a Reload button that loads again", async () => {
    saveShiftDepartmentsAction.mockResolvedValue(actionError(errors.conflict("The departments were changed by someone else. Reload and try again.")));
    const user = userEvent.setup();
    await openDialog(user);
    await user.click(screen.getByRole("button", { name: "Save departments" }));
    expect((await screen.findByRole("alert")).textContent).toContain("changed by someone else");
    await user.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(getShiftDepartmentsAction).toHaveBeenCalledTimes(2));
  });

  it("has no Save button and disabled boxes without the Edit right", async () => {
    const user = userEvent.setup();
    await openDialog(user, { canManage: false });
    expect(screen.queryByRole("button", { name: "Save departments" })).toBeNull();
    expect(screen.getByRole("checkbox", { name: /Pharmacy/ }).disabled).toBe(true);
  });
});
