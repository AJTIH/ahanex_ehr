// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }), usePathname: () => "/hr/team-attendance" }));

const { TeamAttendanceToolbar } = await import("@/features/attendance/components/team-attendance-toolbar");

const DEPARTMENTS = [
  { id: 1, name: "Medicine", organizationId: 3, organizationName: "Hospital", depth: 0, headed: true },
  { id: 2, name: "Ward A", organizationId: 3, organizationName: "Hospital", depth: 1, headed: false },
  { id: 3, name: "Billing", organizationId: 3, organizationName: "Hospital", depth: 0, headed: true },
  { id: 4, name: "Billing", organizationId: 5, organizationName: "College", depth: 0, headed: true },
];
const base = { departments: DEPARTMENTS, selected: { departmentId: null, includeChildren: true, q: "" }, month: "2027-03", current: "2027-04", previousMonth: "2027-02", nextMonth: "2027-04", canGoBack: true, canGoForward: true };

beforeEach(() => vi.clearAllMocks());

describe("TeamAttendanceToolbar", () => {
  it("starts on all my departments with child departments included and the chosen month", () => {
    render(<TeamAttendanceToolbar {...base} />);
    expect(screen.getByRole("combobox", { name: "Department" }).textContent).toContain("All my departments");
    expect(screen.getByRole("switch", { name: "Include child departments" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByLabelText("Month").value).toBe("2027-03");
    expect(screen.getByText("March 2027")).toBeTruthy();
  });

  it("lists the departments with the children indented, and a name shared by two organizations carries its organization", async () => {
    const user = userEvent.setup();
    render(<TeamAttendanceToolbar {...base} />);
    await user.click(screen.getByRole("combobox", { name: "Department" }));
    // A child is indented with an em space, which the accessible name trims: read the indent from the option text.
    expect((await screen.findByRole("option", { name: "Ward A" })).textContent).toBe(" Ward A");
    expect(screen.getByRole("option", { name: "Medicine" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Billing (Hospital)" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Billing (College)" })).toBeTruthy();
  });

  it("choosing a department puts it in the URL (and drops the page)", async () => {
    const user = userEvent.setup();
    render(<TeamAttendanceToolbar {...base} />);
    await user.click(screen.getByRole("combobox", { name: "Department" }));
    await user.click(await screen.findByRole("option", { name: /Ward A/ }));
    expect(push).toHaveBeenCalledWith("/hr/team-attendance?department=2&month=2027-03");
  });

  it("choosing all my departments removes the department from the URL", async () => {
    const user = userEvent.setup();
    render(<TeamAttendanceToolbar {...base} selected={{ departmentId: 2, includeChildren: true, q: "" }} />);
    await user.click(screen.getByRole("combobox", { name: "Department" }));
    await user.click(await screen.findByRole("option", { name: "All my departments" }));
    expect(push).toHaveBeenCalledWith("/hr/team-attendance?month=2027-03");
  });

  it("switching child departments off adds children=0; switching them on again removes it", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<TeamAttendanceToolbar {...base} />);
    await user.click(screen.getByRole("switch", { name: "Include child departments" }));
    expect(push).toHaveBeenLastCalledWith("/hr/team-attendance?children=0&month=2027-03");
    unmount();
    render(<TeamAttendanceToolbar {...base} selected={{ departmentId: null, includeChildren: false, q: "" }} />);
    await user.click(screen.getByRole("switch", { name: "Include child departments" }));
    expect(push).toHaveBeenLastCalledWith("/hr/team-attendance?month=2027-03");
  });

  it("the month buttons keep the department and the search, and going to the current month drops the month", async () => {
    const user = userEvent.setup();
    render(<TeamAttendanceToolbar {...base} selected={{ departmentId: 2, includeChildren: false, q: "nu" }} />);
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    expect(push).toHaveBeenLastCalledWith("/hr/team-attendance?department=2&children=0&month=2027-02&q=nu");
    await user.click(screen.getByRole("button", { name: "Next month" }));
    expect(push).toHaveBeenLastCalledWith("/hr/team-attendance?department=2&children=0&q=nu");
  });

  it("the month buttons are off at the ends", () => {
    render(<TeamAttendanceToolbar {...base} month="2027-04" canGoForward={false} canGoBack={false} />);
    expect(screen.getByRole("button", { name: "Next month" }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Previous month" }).disabled).toBe(true);
  });

  it("a month typed outside the allowed range does not navigate; a valid one does", () => {
    render(<TeamAttendanceToolbar {...base} />);
    fireEvent.change(screen.getByLabelText("Month"), { target: { value: "2027-09" } });
    fireEvent.change(screen.getByLabelText("Month"), { target: { value: "2019-12" } });
    expect(push).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Month"), { target: { value: "2027-01" } });
    expect(push).toHaveBeenLastCalledWith("/hr/team-attendance?month=2027-01");
  });

  it("searching by Emp No or name goes to the URL, trimmed; an empty search leaves it out", async () => {
    const user = userEvent.setup();
    render(<TeamAttendanceToolbar {...base} />);
    const search = () => screen.getByRole("textbox", { name: "Search" }); // the label "Search" is also the aria-label of the submit button
    await user.type(search(), "  4516 ");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(push).toHaveBeenLastCalledWith("/hr/team-attendance?month=2027-03&q=4516");
    await user.clear(search());
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(push).toHaveBeenLastCalledWith("/hr/team-attendance?month=2027-03");
  });
});

describe("TeamAttendanceToolbar - organization (Attendance report)", () => {
  const ORGS = [{ id: 3, name: "Hospital" }, { id: 5, name: "College" }];
  const hr = { ...base, organizations: ORGS, selected: { organizationId: null, departmentId: null, includeChildren: true, q: "" } };

  it("shows the organization picker only when organizations are given, and calls the department choice 'All departments'", () => {
    const { unmount } = render(<TeamAttendanceToolbar {...base} />);
    expect(screen.queryByRole("combobox", { name: "Organization" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Department" }).textContent).toContain("All my departments");
    unmount();
    render(<TeamAttendanceToolbar {...hr} />);
    expect(screen.getByRole("combobox", { name: "Organization" }).textContent).toContain("All organizations");
    expect(screen.getByRole("combobox", { name: "Department" }).textContent).toContain("All departments");
  });

  it("choosing an organization puts it in the URL and clears the department", async () => {
    const user = userEvent.setup();
    render(<TeamAttendanceToolbar {...hr} selected={{ organizationId: null, departmentId: 2, includeChildren: true, q: "" }} />);
    await user.click(screen.getByRole("combobox", { name: "Organization" }));
    await user.click(await screen.findByRole("option", { name: "College" }));
    expect(push).toHaveBeenLastCalledWith("/hr/team-attendance?organization=5&month=2027-03");
  });

  it("with an organization chosen only its departments are offered, and the name no longer carries the organization", async () => {
    const user = userEvent.setup();
    render(<TeamAttendanceToolbar {...hr} selected={{ organizationId: 5, departmentId: null, includeChildren: true, q: "" }} />);
    await user.click(screen.getByRole("combobox", { name: "Department" }));
    expect(await screen.findByRole("option", { name: "Billing" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Medicine" })).toBeNull();
    expect(screen.queryByRole("option", { name: /Ward A/ })).toBeNull();
  });

  it("choosing all organizations removes the organization from the URL", async () => {
    const user = userEvent.setup();
    render(<TeamAttendanceToolbar {...hr} selected={{ organizationId: 5, departmentId: null, includeChildren: true, q: "" }} />);
    await user.click(screen.getByRole("combobox", { name: "Organization" }));
    await user.click(await screen.findByRole("option", { name: "All organizations" }));
    expect(push).toHaveBeenLastCalledWith("/hr/team-attendance?month=2027-03");
  });

  it("the other controls keep the organization: a month change and a department choice", async () => {
    const user = userEvent.setup();
    render(<TeamAttendanceToolbar {...hr} selected={{ organizationId: 3, departmentId: null, includeChildren: true, q: "" }} />);
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    expect(push).toHaveBeenLastCalledWith("/hr/team-attendance?organization=3&month=2027-02");
    await user.click(screen.getByRole("combobox", { name: "Department" }));
    await user.click(await screen.findByRole("option", { name: /Ward A/ }));
    expect(push).toHaveBeenLastCalledWith("/hr/team-attendance?organization=3&department=2&month=2027-03");
  });
});
