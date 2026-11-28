// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/hr/probation-confirmation" }));

const { DueListFilters } = await import("@/features/employee/components/due-list-filters");

const none = { q: "", organizationId: null, departmentId: null, stage: null, due: "ALL" };
const organizations = [{ id: 1, name: "Hospital" }, { id: 2, name: "Dental College" }];
const departments = [{ id: 10, name: "HR", organizationId: 1 }, { id: 20, name: "Accounts", organizationId: 2 }];

beforeEach(() => vi.clearAllMocks());

describe("DueListFilters", () => {
  it("searches by putting the text in the URL, keeping the row size", async () => {
    render(<DueListFilters filters={none} organizations={organizations} departments={departments} size={12} />);
    await userEvent.type(screen.getByRole("searchbox", { name: "Search" }), "  310 {Enter}");
    expect(push).toHaveBeenCalledWith("/hr/probation-confirmation?q=310&size=12");
  });

  it("has no Stage filter unless asked, and no Reset while nothing is filtered", () => {
    render(<DueListFilters filters={none} organizations={organizations} departments={departments} />);
    expect(screen.queryByRole("combobox", { name: "Stage" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
  });

  it("shows the Due filter by default and hides it when the list has nothing to be due (Change designation)", () => {
    const { rerender } = render(<DueListFilters filters={none} organizations={organizations} departments={departments} />);
    expect(screen.getByRole("combobox", { name: "Due" })).toBeTruthy();
    rerender(<DueListFilters filters={none} organizations={organizations} departments={departments} showDue={false} />);
    expect(screen.queryByRole("combobox", { name: "Due" })).toBeNull();
  });

  it("shows the Stage filter for renewals", () => {
    render(<DueListFilters filters={none} organizations={organizations} departments={departments} showStage />);
    expect(screen.getByRole("combobox", { name: "Stage" })).toBeTruthy();
  });

  it("starts from what the server resolved and Reset clears it all", async () => {
    render(<DueListFilters filters={{ ...none, q: "asha", due: "OVERDUE" }} organizations={organizations} departments={departments} />);
    expect(screen.getByRole("searchbox", { name: "Search" }).value).toBe("asha");
    await userEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(push).toHaveBeenCalledWith("/hr/probation-confirmation");
  });
});
