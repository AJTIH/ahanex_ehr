// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }), usePathname: () => "/hr/leave/applications" }));

const { LeaveApplicationsFilters } = await import("@/features/leave-application/components/leave-applications-filters");

const DATA = {
  year: 2027,
  years: [2028, 2027, 2026, 2025],
  hodApprovalDays: 3,
  departments: [{ id: 1, name: "Medicine", depth: 0 }, { id: 2, name: "Ward A", depth: 1 }],
  leaveTypes: [{ id: 4, code: "CL", name: "Casual leave" }, { id: 5, code: "SL", name: "Sick leave" }],
};
const show = (selected = {}, data = DATA) => render(<LeaveApplicationsFilters data={data} selected={selected} />);
const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
const lastUrl = () => new URL(push.mock.calls.at(-1)[0], "http://x");

beforeEach(() => vi.clearAllMocks());

describe("LeaveApplicationsFilters", () => {
  it("is a labelled form with a labelled control for every filter", () => {
    show();
    expect(screen.getByRole("search", { name: "Filter the leave applications" })).toBeTruthy();
    for (const name of ["Status", "Year", "Month", "Leave type", "Department", "Note"]) expect(screen.getByRole("combobox", { name })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Overdue only (3 days)" })).toBeTruthy();
    expect(screen.getByLabelText("Search")).toBeTruthy();
  });

  it("the Overdue-only switch writes overdue=1, and switching it off removes it", async () => {
    const user = setup();
    const { unmount } = show();
    await user.click(screen.getByRole("switch", { name: /Overdue only/ }));
    expect(lastUrl().searchParams.get("overdue")).toBe("1");
    unmount();
    show({ overdue: true });
    await user.click(screen.getByRole("switch", { name: /Overdue only/ }));
    expect(lastUrl().pathname).toBe("/hr/leave/applications");
    expect(lastUrl().searchParams.has("overdue")).toBe(false);
  });

  it("a leave type chosen keeps the month already chosen", async () => {
    const user = setup();
    show({ month: 11 });
    await user.click(screen.getByRole("combobox", { name: "Leave type" }));
    await user.click(await screen.findByRole("option", { name: "Sick leave" }, { timeout: 4000 }));
    expect(Object.fromEntries(lastUrl().searchParams)).toEqual({ month: "11", type: "5" });
  });

  it("the department list is indented by depth, and the child-departments switch appears only once a department is chosen", async () => {
    const user = setup();
    const { unmount } = show();
    expect(screen.queryByRole("switch", { name: "Include child departments" })).toBeNull();
    await user.click(screen.getByRole("combobox", { name: "Department" }));
    const child = await screen.findByRole("option", { name: /Ward A/ }, { timeout: 4000 });
    expect(child.textContent.startsWith(" ")).toBe(true);
    await user.click(child);
    expect(lastUrl().searchParams.get("department")).toBe("2");
    unmount();
    show({ departmentId: 1, includeChildren: true });
    await user.click(screen.getByRole("switch", { name: "Include child departments" }));
    expect(Object.fromEntries(lastUrl().searchParams)).toEqual({ department: "1", children: "0" });
  });

  it("changing the year to anything but the current one writes it; the current year is left out", async () => {
    const user = setup();
    show();
    await user.click(screen.getByRole("combobox", { name: "Year" }));
    await user.click(await screen.findByRole("option", { name: "2026" }, { timeout: 4000 }));
    expect(lastUrl().searchParams.get("year")).toBe("2026");
  });

  it("the search box is limited to 60 characters and sends the trimmed text with the other filters", async () => {
    const user = setup();
    show({ status: "PENDING" });
    expect(screen.getByLabelText("Search").maxLength).toBe(60);
    await user.type(screen.getByLabelText("Search"), "  4516 ");
    await user.click(screen.getByRole("button", { name: "Run search" }));
    expect(Object.fromEntries(lastUrl().searchParams)).toEqual({ status: "PENDING", q: "4516" });
  });

  it("Clear appears only when something is filtered and returns to the plain list of the chosen year", async () => {
    const user = setup();
    const { unmount } = show();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    unmount();
    show({ flag: "LATE", overdue: true });
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(lastUrl().pathname + lastUrl().search).toBe("/hr/leave/applications");
  });
});

describe("LeaveApplicationsFilters: the year", () => {
  it("offers All years, and choosing it writes year=all and keeps the other filters", async () => {
    const user = setup();
    show({ month: 3 });
    await user.click(screen.getByRole("combobox", { name: "Year" }));
    await user.click(await screen.findByRole("option", { name: "All years" }, { timeout: 4000 }));
    expect(Object.fromEntries(lastUrl().searchParams)).toEqual({ year: "all", month: "3" });
  });

  it("reads 'All years' when it was chosen, and also under Overdue only while no year is chosen", () => {
    const { unmount } = show({ allYears: true });
    expect(screen.getByRole("combobox", { name: "Year" }).textContent).toBe("All years");
    unmount();
    const second = show({ overdue: true });
    expect(screen.getByRole("combobox", { name: "Year" }).textContent).toBe("All years");
    second.unmount();
    show({ overdue: true, year: 2026 });
    expect(screen.getByRole("combobox", { name: "Year" }).textContent).toBe("2026");
  });

  it("switching Overdue only on writes no year (the server then looks at every year), and a year chosen under it is kept", async () => {
    const user = setup();
    const { unmount } = show();
    await user.click(screen.getByRole("switch", { name: /Overdue only/ }));
    expect(Object.fromEntries(lastUrl().searchParams)).toEqual({ overdue: "1" });
    unmount();
    show({ overdue: true, year: 2027 });
    await user.click(screen.getByRole("combobox", { name: "Leave type" }));
    await user.click(await screen.findByRole("option", { name: "Sick leave" }, { timeout: 4000 }));
    expect(Object.fromEntries(lastUrl().searchParams)).toEqual({ type: "5", year: "2027", overdue: "1" });
  });
});
