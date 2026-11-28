// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LeaveCalendarGrid } from "@/features/leave-application/components/leave-calendar-grid";

const days = [1, 2, 3, 4, 5].map((n) => ({ date: `2027-03-0${n}`, weekday: n })); // Monday 1 March to Friday 5 March
const data = (patch = {}) => ({
  today: "2027-03-03",
  days,
  onLeavePerDay: { "2027-03-02": "2.5", "2027-03-04": "1.0" },
  people: [
    { employmentId: 11, empNo: 4516, fullName: "Anil K", departmentName: "Nursing", cells: {
      "2027-03-01": { kind: "OUTSIDE" },
      "2027-03-02": { kind: "LEAVE" },
      "2027-03-03": { kind: "LEAVE", half: true },
      "2027-03-04": { kind: "WAITING" },
      "2027-03-05": { kind: "HOLIDAY", name: "Holi" },
    } },
    { employmentId: 12, empNo: 4517, fullName: "Meera R", departmentName: "Nursing", cells: { "2027-03-02": { kind: "WEEK_OFF" }, "2027-03-03": { kind: "OFF" } } },
  ],
  ...patch,
});
const row = (empNo) => document.querySelector(`tr[data-emp="${empNo}"]`);

describe("LeaveCalendarGrid", () => {
  it("shows people by Emp No and name, one column per day with its weekday letter and number, and no Emp ID", () => {
    render(<LeaveCalendarGrid data={data()} />);
    expect(within(row(4516)).getByText("4516")).toBeTruthy();
    expect(within(row(4516)).getByText("Anil K")).toBeTruthy();
    const headers = screen.getAllByRole("columnheader");
    expect(headers).toHaveLength(6); // Employee + 5 days
    expect(headers[1].textContent).toBe("M1");
    expect(headers[5].textContent).toBe("F5");
    expect(screen.queryByText(/Emp ID/i)).toBeNull();
  });

  it("marks leave as 'On leave', waiting leave as outlined 'Leave waiting for approval', half days as half, and never says which kind of leave", () => {
    render(<LeaveCalendarGrid data={data()} />);
    const cells = within(row(4516));
    expect(cells.getAllByRole("img", { name: "On leave" })).toHaveLength(1);
    expect(cells.getByRole("img", { name: "On leave, half day" }).textContent).toBe("L½");
    const waiting = cells.getByRole("img", { name: "Leave waiting for approval" });
    expect(waiting.className).toContain("border");
    expect(waiting.className).not.toContain("bg-primary/15");
    expect(document.body.textContent).not.toMatch(/Sick|Casual|Maternity|\bSL\b|\bCL\b/);
  });

  it("marks a holiday with its name, a weekly off and another off day, and outside the employment", () => {
    render(<LeaveCalendarGrid data={data()} />);
    expect(within(row(4516)).getByRole("img", { name: "Holiday: Holi" }).textContent).toBe("H");
    expect(within(row(4517)).getByRole("img", { name: "Weekly off" }).textContent).toBe("WO");
    expect(within(row(4517)).getByRole("img", { name: "Day off" }).textContent).toBe("O");
    expect(within(row(4516)).getByRole("img", { name: "Not employed on this day" })).toBeTruthy();
  });

  it("a working day with nothing is an empty cell", () => {
    render(<LeaveCalendarGrid data={data()} />);
    expect(row(4517).querySelector('td[data-date="2027-03-05"]').textContent).toBe("");
  });

  it("the last row counts the days of approved leave per day, empty where there is none, and says it covers the whole selection", () => {
    render(<LeaveCalendarGrid data={data()} />);
    const total = (date) => document.querySelector(`td[data-total="${date}"]`).textContent;
    expect(total("2027-03-02")).toBe("2.5");
    expect(total("2027-03-04")).toBe("1.0");
    expect(total("2027-03-01")).toBe("");
    expect(screen.getByText("On leave (days, everyone in the selection)")).toBeTruthy();
  });

  it("highlights today's column", () => {
    render(<LeaveCalendarGrid data={data()} />);
    expect(screen.getAllByRole("columnheader")[3].className).toContain("bg-primary/10");
    expect(screen.getAllByRole("columnheader")[2].className).not.toContain("bg-primary/10");
  });

  it("explains only the marks that appear, and half days", () => {
    render(<LeaveCalendarGrid data={data()} />);
    const legend = screen.getByRole("list", { name: "Marks on this calendar" });
    for (const words of ["On leave", "Leave waiting for approval", "Holiday", "Weekly off", "Day off", "Half day"]) expect(within(legend).getByText(words)).toBeTruthy();
    render(<LeaveCalendarGrid data={data({ people: [{ employmentId: 13, empNo: 4518, fullName: "Ravi S", departmentName: "Nursing", cells: { "2027-03-02": { kind: "LEAVE" } } }] })} />);
    const second = screen.getAllByRole("list", { name: "Marks on this calendar" })[1];
    expect(within(second).getByText("On leave")).toBeTruthy();
    expect(within(second).queryByText("Weekly off")).toBeNull();
    expect(within(second).queryByText("Half day")).toBeNull();
  });

  it("says so when there is no one in the selection", () => {
    render(<LeaveCalendarGrid data={data({ people: [] })} />);
    expect(screen.getByText("No employees found for this selection.")).toBeTruthy();
    expect(screen.queryByTestId("leave-calendar")).toBeNull();
  });

  it("keeps the employee column in view while the days scroll", () => {
    render(<LeaveCalendarGrid data={data()} />);
    expect(screen.getAllByRole("columnheader")[0].className).toContain("sticky");
    expect(row(4516).querySelector("td").className).toContain("sticky");
  });
});
