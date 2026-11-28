// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked } from "../../../../test-support/dom.js";

vi.mock("@/features/holiday/actions/holiday-actions", () => ({ getHolidayOrganizationsAction: vi.fn(), saveHolidayOrganizationsAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { getHolidayOrganizationsAction, saveHolidayOrganizationsAction } = await import("@/features/holiday/actions/holiday-actions");
const { notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { HolidayOrganizationsDialog } = await import("@/features/holiday/components/holiday-organizations-dialog");

const data = {
  holiday: { id: 7, holidayDate: "2026-08-26", name: "Onam" },
  updatedAt: "2026-11-22T10:00:00.000Z",
  organizationIds: [1, 4],
  organizations: [
    { id: 1, name: "Hospital", code: "HOS", isActive: true },
    { id: 2, name: "Pharmacy", code: "PHA", isActive: true },
    { id: 3, name: "Diagnostics", code: "DIA", isActive: true },
    { id: 4, name: "Old Clinic", code: "OLD", isActive: false },
  ],
};
const holiday = { id: 7, name: "Onam" };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
  getHolidayOrganizationsAction.mockResolvedValue(data);
});

async function openDialog(user, props = { canManage: true }) {
  render(<HolidayOrganizationsDialog holiday={holiday} {...props} />);
  await user.click(screen.getByRole("button", { name: "Institutions of Onam" }));
  await screen.findByText("Hospital");
}

describe("HolidayOrganizationsDialog", () => {
  it("loads when opened and ticks the limited institutions, including a deactivated one", async () => {
    const user = userEvent.setup();
    await openDialog(user);
    expect(getHolidayOrganizationsAction).toHaveBeenCalledWith(7);
    expect(isChecked(screen.getByRole("checkbox", { name: /Hospital/ }))).toBe(true);
    expect(isChecked(screen.getByRole("checkbox", { name: /Pharmacy/ }))).toBe(false);
    expect(isChecked(screen.getByRole("checkbox", { name: /Old Clinic/ }))).toBe(true);
    expect(screen.getByText("Inactive")).toBeTruthy();
    expect(screen.getByText(/2 of 4 ticked/)).toBeTruthy();
  });

  it("says that leaving every box unticked means every institution", async () => {
    getHolidayOrganizationsAction.mockResolvedValue({ ...data, organizationIds: [] });
    const user = userEvent.setup();
    await openDialog(user);
    expect(screen.getByText(/Leave all unticked = every institution/)).toBeTruthy();
    expect(screen.getByText(/None ticked: applies to every institution/)).toBeTruthy();
  });

  it("posts the chosen ids with the token it loaded, and closes", async () => {
    saveHolidayOrganizationsAction.mockResolvedValue({ updatedAt: "2026-11-22T10:05:00.000Z", changed: 2 });
    const user = userEvent.setup();
    await openDialog(user);
    await user.click(screen.getByRole("checkbox", { name: /Pharmacy/ }));
    await user.click(screen.getByRole("checkbox", { name: /Hospital/ }));
    await user.click(screen.getByRole("button", { name: "Save institutions" }));
    await waitFor(() => expect(saveHolidayOrganizationsAction).toHaveBeenCalledTimes(1));
    const [id, payload] = saveHolidayOrganizationsAction.mock.calls[0];
    expect(id).toBe(7);
    expect(payload.expectedUpdatedAt).toBe("2026-11-22T10:00:00.000Z");
    expect([...payload.organizationIds].sort()).toEqual([2, 4]);
    expect(notifySaved).toHaveBeenCalled();
  });

  it("can save an empty set (every institution)", async () => {
    saveHolidayOrganizationsAction.mockResolvedValue({ updatedAt: "2026-11-22T10:05:00.000Z", changed: 2 });
    const user = userEvent.setup();
    await openDialog(user);
    await user.click(screen.getByRole("checkbox", { name: /Hospital/ }));
    await user.click(screen.getByRole("checkbox", { name: /Old Clinic/ }));
    await user.click(screen.getByRole("button", { name: "Save institutions" }));
    await waitFor(() => expect(saveHolidayOrganizationsAction).toHaveBeenCalledTimes(1));
    expect(saveHolidayOrganizationsAction.mock.calls[0][1].organizationIds).toEqual([]);
  });

  it("shows a stale-save refusal with a Reload button that loads again", async () => {
    saveHolidayOrganizationsAction.mockResolvedValue(actionError(errors.conflict("The institutions were changed by someone else. Reload and try again.")));
    const user = userEvent.setup();
    await openDialog(user);
    await user.click(screen.getByRole("button", { name: "Save institutions" }));
    expect((await screen.findByRole("alert")).textContent).toContain("changed by someone else");
    await user.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(getHolidayOrganizationsAction).toHaveBeenCalledTimes(2));
  });

  it("has no Save button and disabled boxes without the Edit right", async () => {
    const user = userEvent.setup();
    await openDialog(user, { canManage: false });
    expect(screen.queryByRole("button", { name: "Save institutions" })).toBeNull();
    expect(screen.getByRole("checkbox", { name: /Hospital/ }).disabled).toBe(true);
  });
});
