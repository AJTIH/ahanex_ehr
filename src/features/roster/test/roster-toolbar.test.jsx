// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/hr/roster",
}));
const toastError = vi.fn();
vi.mock("sonner", () => ({ toast: { error: (...args) => toastError(...args), success: vi.fn() } }));

const { RosterToolbar } = await import("@/features/roster/components/roster-toolbar");

const DEPARTMENTS = [
  { id: 30, name: "Billing", organizationId: 3, organizationName: "Hospital" },
  { id: 31, name: "Pharmacy", organizationId: 3, organizationName: "Hospital" },
];
const selected = (over = {}) => ({ departmentId: 30, mode: "month", month: "2027-03", from: "", to: "", q: "", ...over });

beforeEach(() => vi.clearAllMocks());

describe("RosterToolbar", () => {
  it("in month mode shows a month input and the previous / next buttons", () => {
    render(<RosterToolbar departments={DEPARTMENTS} selected={selected()} />);
    expect(screen.getByLabelText("Month").value).toBe("2027-03");
    expect(screen.getByRole("button", { name: "Previous month" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Next month" })).toBeTruthy();
    expect(screen.queryByLabelText("From")).toBeNull();
  });

  it("previous month navigates to the month before, keeping the department", async () => {
    const user = userEvent.setup();
    render(<RosterToolbar departments={DEPARTMENTS} selected={selected({ month: "2027-01" })} />);
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    expect(push).toHaveBeenCalledWith("/hr/roster?department=30&mode=month&month=2026-12");
  });

  it("switching to Date range shows From and To, and Show is disabled until both are given", async () => {
    const user = userEvent.setup();
    render(<RosterToolbar departments={DEPARTMENTS} selected={selected()} />);
    await user.click(screen.getByRole("tab", { name: "Date range" }));
    expect(screen.getByLabelText("From")).toBeTruthy();
    expect(screen.getByLabelText("To")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show" }).disabled).toBe(true);
  });

  it("a valid range navigates with from and to", async () => {
    const user = userEvent.setup();
    render(<RosterToolbar departments={DEPARTMENTS} selected={selected({ mode: "range", from: "2027-12-20", to: "2028-01-10" })} />);
    await user.click(screen.getByRole("button", { name: "Show" }));
    expect(push).toHaveBeenCalledWith("/hr/roster?department=30&mode=range&from=2027-12-20&to=2028-01-10");
  });

  it("a range of 32 days shows an error and Show stays disabled", () => {
    render(<RosterToolbar departments={DEPARTMENTS} selected={selected({ mode: "range", from: "2027-03-01", to: "2027-04-01" })} />);
    expect(screen.getByText("Choose at most 31 days.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show" }).disabled).toBe(true);
  });

  it("a backwards range shows an error", () => {
    render(<RosterToolbar departments={DEPARTMENTS} selected={selected({ mode: "range", from: "2027-03-10", to: "2027-03-05" })} />);
    expect(screen.getByText("The last day must not be before the first day.")).toBeTruthy();
  });

  it("searching keeps the department and the dates and adds q", async () => {
    const user = userEvent.setup();
    render(<RosterToolbar departments={DEPARTMENTS} selected={selected()} />);
    await user.type(screen.getAllByLabelText("Search")[0], "anu");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(push).toHaveBeenCalledWith("/hr/roster?department=30&mode=month&month=2027-03&q=anu");
  });

  it("refuses to navigate while there are unsaved edits, and says why", async () => {
    const user = userEvent.setup();
    render(<RosterToolbar departments={DEPARTMENTS} selected={selected()} dirty />);
    await user.click(screen.getByRole("button", { name: "Next month" }));
    expect(push).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith("Save or discard your changes first.");
  });

  it("offers the departments it was given", () => {
    render(<RosterToolbar departments={DEPARTMENTS} selected={selected({ departmentId: null })} />);
    expect(screen.getByLabelText("Department")).toBeTruthy();
  });
});
