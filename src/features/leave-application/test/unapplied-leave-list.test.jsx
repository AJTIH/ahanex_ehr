// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// The apply sheet and its search are tested on their own; here the button only has to be given the right employee and date.
vi.mock("@/features/leave-application/components/apply-for-employee", () => ({
  ApplyForEmployee: ({ employee, defaultFrom, label }) => <button type="button" data-employment={employee.employmentId} data-from={defaultFrom}>{label}</button>,
}));

const { UnappliedLeaveList } = await import("@/features/leave-application/components/unapplied-leave-list");

const data = (patch = {}) => ({
  month: "2027-03",
  page: { page: 1, pageSize: 20, total: 2 },
  people: [
    { employmentId: 11, empNo: 4516, fullName: "Anil K", departmentName: "Nursing", days: [
      { date: "2027-03-08", statusCode: "UA", statusLabel: "Unauthorised absence", punchText: "No punch" },
      { date: "2027-03-19", statusCode: "A", statusLabel: "Absent", punchText: "One punch at 09:00" },
    ] },
    { employmentId: 12, empNo: 4517, fullName: "Meera R", departmentName: "Billing", days: [{ date: "2027-03-10", statusCode: "UA", statusLabel: "Unauthorised absence", punchText: "No punch" }] },
  ],
  waiting: { items: [], total: 0 },
  ...patch,
});
const waitingItem = (patch = {}) => ({ id: 9, applicationNo: "LV-2027-000004", requestId: 90, empNo: 4518, fullName: "Ravi S", departmentName: "Nursing", from: "2027-03-22", to: "2027-03-23", leaveDays: "2.0", overdue: false, waiting: { stageNo: 1, stageName: "Head", held: false, openedOn: "2027-03-17", dueOn: "2027-03-20", approverNames: ["Dr Mathew"] }, ...patch });
const show = (props = {}) => render(<UnappliedLeaveList data={data()} openBase="/hr/team-attendance" today="2027-03-20" {...props} />);
const rows = () => [...document.querySelectorAll("tr[data-date]")];

describe("UnappliedLeaveList: the absent days", () => {
  it("shows one row per day with the Emp No, name, department, the date with its weekday, the code and what was recorded", () => {
    show();
    expect(rows().map((r) => r.dataset.date)).toEqual(["2027-03-08", "2027-03-19", "2027-03-10"]);
    const first = within(rows()[0]);
    expect(first.getByText("4516")).toBeTruthy();
    expect(first.getByText("Anil K")).toBeTruthy();
    expect(first.getByText("Nursing")).toBeTruthy();
    expect(first.getByText("Mon 08-03-2027")).toBeTruthy();
    expect(first.getByText("No punch")).toBeTruthy();
    expect(within(rows()[1]).getByText("One punch at 09:00")).toBeTruthy();
  });

  it("marks UA in red and A plainly, each with its words as the accessible name", () => {
    show();
    const ua = within(rows()[0]).getByLabelText("Unauthorised absence");
    const a = within(rows()[1]).getByLabelText("Absent");
    expect(ua.textContent).toBe("UA");
    expect(ua.className).toContain("text-destructive");
    expect(a.textContent).toBe("A");
    expect(a.className).not.toContain("text-destructive");
  });

  it("the Emp No opens the person's month on the page the viewer is allowed to see, for that month", () => {
    show();
    expect(screen.getAllByRole("link", { name: "Open attendance of Emp No 4516" })[0].getAttribute("href")).toBe("/hr/team-attendance/11?month=2027-03");
    show({ openBase: "/hr/attendance-report" });
    expect(screen.getAllByRole("link", { name: "Open attendance of Emp No 4517" }).pop().getAttribute("href")).toBe("/hr/attendance-report/12?month=2027-03");
  });

  it("offers 'Apply for them' on each day only to HR, with that employee and that date", () => {
    const { unmount } = show();
    expect(screen.queryByRole("button", { name: "Apply for them" })).toBeNull();
    expect(screen.queryByText("Action")).toBeNull();
    unmount();
    show({ canApply: true });
    const buttons = screen.getAllByRole("button", { name: "Apply for them" });
    expect(buttons.map((b) => [b.dataset.employment, b.dataset.from])).toEqual([["11", "2027-03-08"], ["11", "2027-03-19"], ["12", "2027-03-10"]]);
  });

  it("says so when nobody on the page was absent without leave, and states the page size", () => {
    show({ data: data({ people: [] }) });
    expect(screen.getByText(/Nobody on this page was absent without leave in March 2027/)).toBeTruthy();
    expect(screen.getByText(/Showing 20 people a page/)).toBeTruthy();
  });

  it("never shows an Emp ID", () => {
    show();
    expect(screen.queryByText(/Emp ID/i)).toBeNull();
  });
});

describe("UnappliedLeaveList: the applications waiting for approval", () => {
  it("says nothing is waiting when nothing is", () => {
    show();
    expect(screen.getByText("Nothing is waiting in these departments.")).toBeTruthy();
  });

  it("lists each application as a link to its request, with the dates, the days, where it waits for how long and the people it waits for", () => {
    show({ data: data({ waiting: { items: [waitingItem()], total: 1 } }) });
    expect(screen.getByRole("link", { name: "LV-2027-000004" }).getAttribute("href")).toBe("/approvals/90");
    const row = within(screen.getByText("LV-2027-000004").closest("tr"));
    expect(row.getByText("4518")).toBeTruthy();
    expect(row.getByText("22-03-2027 to 23-03-2027")).toBeTruthy();
    expect(row.getByText("2.0")).toBeTruthy();
    expect(row.getByText("At Head, 3 days")).toBeTruthy();
    expect(row.getByText("Dr Mathew")).toBeTruthy();
    expect(row.queryByText("Overdue")).toBeNull();
    expect(screen.getByText(/1 waiting\. Decide them in the Approvals inbox\./)).toBeTruthy();
  });

  it("shows Overdue for one that waited too long, 'Stuck' for a step nobody was found for, and says when only the first are shown", () => {
    const items = [waitingItem({ overdue: true }), waitingItem({ id: 10, applicationNo: "LV-2027-000005", waiting: { stageNo: 1, stageName: "Head", held: true, openedOn: "2027-03-01", dueOn: "2027-03-04", approverNames: [] } })];
    show({ data: data({ waiting: { items, total: 80 } }) });
    expect(within(screen.getByText("LV-2027-000004").closest("tr")).getByText("Overdue")).toBeTruthy();
    expect(within(screen.getByText("LV-2027-000005").closest("tr")).getByText("Stuck at Head, 19 days")).toBeTruthy();
    expect(screen.getByText(/80 waiting; showing the first 2/)).toBeTruthy();
  });

  it("shows no leave type and no reason", () => {
    show({ data: data({ waiting: { items: [waitingItem()], total: 1 } }) });
    expect(document.body.textContent).not.toMatch(/Sick|Casual|reason/i);
  });
});

describe("UnappliedLeaveList: HR without the Attendance report right", () => {
  it("shows the Emp No as plain text when there is nowhere the viewer may open the person's month", () => {
    render(<UnappliedLeaveList data={data()} openBase={null} today="2027-03-20" />);
    expect(screen.queryByRole("link", { name: /Open attendance of Emp No/ })).toBeNull();
    expect(within(rows()[0]).getByText("4516")).toBeTruthy();
  });
});
