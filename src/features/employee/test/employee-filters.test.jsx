// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh: vi.fn() }), usePathname: () => "/hr/employees" }));

const { EmployeeFilters } = await import("@/features/employee/components/employee-filters");

// Short lists on purpose: a list of six or more becomes a type-to-filter field (components/ui/select.jsx).
const ORGANIZATIONS = [{ id: 1, name: "Hospital" }, { id: 2, name: "Dental College" }];
const DEPARTMENTS = [
  { id: 30, name: "Human Resources", organizationId: 1 },
  { id: 31, name: "Finance", organizationId: 1 },
  { id: 40, name: "Dental Lab", organizationId: 2 },
];
// What the server resolves for a URL without filters (employeeFilterSchema).
const DEFAULT = { q: "", organizationId: null, departmentId: null, status: "ACTIVE", stage: null };

// The filters are a header row of the employee table, so they are rendered inside a table head.
const show = (filters = DEFAULT, size) =>
  render(
    <table>
      <thead>
        <EmployeeFilters filters={filters} organizations={ORGANIZATIONS} departments={DEPARTMENTS} size={size} />
      </thead>
    </table>,
  );
const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
const select = (label) => screen.getByRole("combobox", { name: label });
async function pick(user, label, option) {
  await user.click(select(label));
  await user.click(await screen.findByRole("option", { name: option }, { timeout: 4000 }));
}

beforeEach(() => vi.clearAllMocks());

describe("EmployeeFilters", () => {
  it("is a labelled form showing what the server resolved, and has no Apply button", () => {
    show({ q: "asha", organizationId: 1, departmentId: 30, status: "LEFT", stage: "CONTRACT" });
    expect(screen.getByRole("form", { name: "Filter the employees" })).toBeTruthy();
    expect(screen.getByLabelText("Search").value).toBe("asha");
    expect(screen.getByLabelText("Search").maxLength).toBe(60);
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
  });

  it("typing alone does not search; Enter puts the trimmed search in the URL", async () => {
    const user = setup();
    show();
    await user.type(screen.getByLabelText("Search"), "  asha nair ");
    expect(push).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("Search"), "{Enter}");
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenLastCalledWith("/hr/employees?q=asha+nair");
  });

  it("Enter on a search of spaces only goes to the bare list", async () => {
    const user = setup();
    show();
    await user.type(screen.getByLabelText("Search"), "   {Enter}");
    expect(push).toHaveBeenCalledWith("/hr/employees");
  });

  it("choosing a status applies at once; Active (the default) is not put in the URL", async () => {
    const user = setup();
    show();
    await pick(user, "Status", "Left");
    expect(push).toHaveBeenLastCalledWith("/hr/employees?status=LEFT");
    await pick(user, "Status", "All");
    expect(push).toHaveBeenLastCalledWith("/hr/employees?status=ALL");
    await pick(user, "Status", "Active");
    expect(push).toHaveBeenLastCalledWith("/hr/employees");
  });

  it("a select applies together with what was typed in the search, and never carries a page number over", async () => {
    const user = setup();
    show();
    await user.type(screen.getByLabelText("Search"), "EMP00");
    await pick(user, "Organization", "Hospital");
    expect(push).toHaveBeenLastCalledWith("/hr/employees?q=EMP00&organizationId=1");
    await pick(user, "Department", "Finance");
    expect(push).toHaveBeenLastCalledWith("/hr/employees?q=EMP00&organizationId=1&departmentId=31");
    expect(push.mock.calls.every(([url]) => !/page=/.test(url))).toBe(true);
  });

  // The Stage list has six rows, so the Select becomes a type-to-filter field (components/ui/select.jsx), which jsdom cannot drive
  // like a short list. The stage therefore starts selected, as it does when the URL already has ?stage=.
  it("keeps the stage already chosen when another filter is applied", async () => {
    const user = setup();
    show({ ...DEFAULT, stage: "CONTRACT" });
    await pick(user, "Status", "All");
    expect(push).toHaveBeenLastCalledWith("/hr/employees?status=ALL&stage=CONTRACT");
  });

  it("carries the screen-fitted page size over when applying or resetting (and never when there is none)", async () => {
    const user = setup();
    show(DEFAULT, 14);
    await user.type(screen.getByLabelText("Search"), "asha{Enter}");
    expect(push).toHaveBeenLastCalledWith("/hr/employees?q=asha&size=14");
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(push).toHaveBeenLastCalledWith("/hr/employees?size=14");
  });

  it("the search box says it finds an Emp No or a name", () => {
    show();
    expect(screen.getByLabelText("Search").placeholder).toBe("Emp No or name");
  });

  it("the department list follows the chosen organization", async () => {
    const user = setup();
    show();
    await user.click(select("Department"));
    expect(await screen.findByRole("option", { name: "All departments" })).toBeTruthy();
    for (const name of ["Human Resources", "Finance", "Dental Lab"]) expect(screen.getByRole("option", { name })).toBeTruthy();
    await user.click(screen.getByRole("option", { name: "All departments" }));

    await pick(user, "Organization", "Dental College");
    await user.click(select("Department"));
    expect(await screen.findByRole("option", { name: "Dental Lab" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "All departments" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Human Resources" })).toBeNull();
    expect(screen.queryByRole("option", { name: "Finance" })).toBeNull();
  });

  it("choosing another organization drops the department filter (a department belongs to one organization)", async () => {
    const user = setup();
    show({ q: "", organizationId: 1, departmentId: 30, status: "ACTIVE", stage: null });
    await pick(user, "Organization", "Dental College");
    expect(push).toHaveBeenCalledWith("/hr/employees?organizationId=2");
  });

  it('"All organizations" removes the organization from the URL', async () => {
    const user = setup();
    show({ q: "", organizationId: 1, departmentId: null, status: "ACTIVE", stage: null });
    await pick(user, "Organization", "All organizations");
    expect(push).toHaveBeenCalledWith("/hr/employees");
  });

  it("Reset goes to the bare list whatever was chosen or typed", async () => {
    const user = setup();
    show({ q: "asha", organizationId: 1, departmentId: 30, status: "ALL", stage: null });
    await user.type(screen.getByLabelText("Search"), " more");
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/hr/employees");
  });
});
