// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const push = vi.fn();
let search = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, back: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/hr/employees",
  useSearchParams: () => new URLSearchParams(search),
}));
vi.mock("@/features/profile/actions/document-actions", () => ({ openPhotoAction: vi.fn() }));

const { openPhotoAction } = await import("@/features/profile/actions/document-actions");
const { EmployeesTable } = await import("@/features/employee/components/employees-table");

const ORGANIZATIONS = [{ id: 1, name: "Hospital" }];
const DEPARTMENTS = [{ id: 30, name: "Human Resources", organizationId: 1 }];
const FILTERS = { q: "", organizationId: null, departmentId: null, status: "ACTIVE", stage: null };
const TODAY = "2026-11-24";
const person = (patch = {}) => ({
  id: 40,
  person_id: 7,
  employee_no: 8000001,
  full_name: "Asha Menon",
  stage: "PERMANENT",
  term_end: null,
  status: "ACTIVE",
  organization_name: "Hospital",
  department_name: "Human Resources",
  designation_name: "Executive",
  photo_document_id: null,
  ...patch,
});
const show = (items, patch = {}) =>
  render(
    <EmployeesTable
      items={items}
      sort={null}
      filters={FILTERS}
      organizations={ORGANIZATIONS}
      departments={DEPARTMENTS}
      size={25}
      filterKey="k"
      today={TODAY}
      canOpenProfile={false}
      canEdit
      emptyMessage="No employees match."
      {...patch}
    />,
  );
const setup = () => userEvent.setup({ pointerEventsCheck: 0 });

beforeEach(() => {
  vi.clearAllMocks();
  search = "";
});

describe("EmployeesTable", () => {
  it("shows a row with number, name, stage, organization, department, designation and status", () => {
    show([person()]);
    const row = screen.getByText("Asha Menon").closest("tr");
    expect(row.textContent).toContain("8000001");
    expect(row.textContent).toContain("Permanent");
    expect(row.textContent).toContain("Hospital");
    expect(row.textContent).toContain("Human Resources");
    expect(row.textContent).toContain("Executive");
    expect(row.textContent).toContain("Active");
  });

  it("shows a dash for a missing department or designation", () => {
    show([person({ department_name: null, designation_name: null })]);
    const cells = screen.getByText("Asha Menon").closest("tr").querySelectorAll("td");
    expect(cells[4].textContent).toBe("—");
    expect(cells[5].textContent).toBe("—");
  });

  it("shows the empty message when there are no rows", () => {
    show([]);
    expect(screen.getByText("No employees match.")).toBeTruthy();
  });

  it("counts down a fixed term for someone who works here now", () => {
    show([person({ stage: "CONTRACT", term_end: "2026-12-04" })]);
    expect(screen.getByText("(10 days to go)")).toBeTruthy();
  });

  it("shows no countdown for a person who left, or for a term without an end", () => {
    show([person({ stage: "CONTRACT", term_end: "2026-12-04", status: "LEFT" }), person({ id: 41, full_name: "Binu Nair", term_end: null })]);
    expect(screen.queryByText(/to go|overdue|Ends today/)).toBeNull();
  });

  it("labels left and closed terms", () => {
    show([person({ status: "LEFT" }), person({ id: 41, full_name: "Binu Nair", status: "CLOSED" })]);
    expect(screen.getByText("Left")).toBeTruthy();
    expect(screen.getByText("Closed")).toBeTruthy();
  });

  it("says Edit when the viewer may edit and View when read-only", () => {
    const { unmount } = show([person()], { canEdit: true });
    expect(screen.getByRole("link", { name: "Edit Asha Menon" }).getAttribute("href")).toBe("/hr/employees/40/edit");
    unmount();
    show([person()], { canEdit: false });
    expect(screen.getByRole("link", { name: "View Asha Menon" }).getAttribute("href")).toBe("/hr/employees/40/edit");
    expect(screen.queryByRole("link", { name: /^Edit/ })).toBeNull();
  });

  it("offers the profile link only with the profile right, and asks for the photo only then", () => {
    const { unmount } = show([person({ photo_document_id: 9 })], { canOpenProfile: false });
    expect(screen.queryByRole("link", { name: "Profile of Asha Menon" })).toBeNull();
    expect(openPhotoAction).not.toHaveBeenCalled();
    unmount();
    openPhotoAction.mockReturnValue(new Promise(() => {}));
    show([person({ photo_document_id: 9 })], { canOpenProfile: true });
    expect(screen.getByRole("link", { name: "Profile of Asha Menon" }).getAttribute("href")).toBe("/hr/employees/40/profile");
    expect(openPhotoAction).toHaveBeenCalledWith(7);
  });

  it("sorts on the server: a heading click puts sort and dir in the URL and drops the page", async () => {
    search = "page=3&q=asha";
    const user = setup();
    show([person()]);
    await user.click(screen.getByRole("button", { name: "Name" }));
    const url = push.mock.calls[0][0];
    expect(url.startsWith("/hr/employees?")).toBe(true);
    const query = new URLSearchParams(url.split("?")[1]);
    expect(query.get("sort")).toBe("name");
    expect(query.get("dir")).toBe("asc");
    expect(query.get("q")).toBe("asha");
    expect(query.has("page")).toBe(false);
  });

  it("marks the sorted column and a second click sorts descending", async () => {
    search = "sort=name&dir=asc";
    const user = setup();
    show([person()], { sort: { key: "name", dir: "asc" } });
    expect(screen.getByRole("columnheader", { name: /Name/ }).getAttribute("aria-sort")).toBe("ascending");
    await user.click(screen.getByRole("button", { name: "Name" }));
    expect(new URLSearchParams(push.mock.calls[0][0].split("?")[1]).get("dir")).toBe("desc");
  });

  it("a third click clears the sort", async () => {
    search = "sort=name&dir=desc";
    const user = setup();
    show([person()], { sort: { key: "name", dir: "desc" } });
    await user.click(screen.getByRole("button", { name: "Name" }));
    expect(push).toHaveBeenCalledWith("/hr/employees");
  });
});
