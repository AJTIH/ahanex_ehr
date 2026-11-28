// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }), usePathname: () => "/hr/attendance" }));

const { MyAttendanceToolbar } = await import("@/features/attendance/components/my-attendance-toolbar");

const props = { month: "2027-03", current: "2027-04", previousMonth: "2027-02", nextMonth: "2027-04", canGoBack: true, canGoForward: true };

beforeEach(() => vi.clearAllMocks());

describe("MyAttendanceToolbar", () => {
  it("shows the chosen month in the field and in words", () => {
    render(<MyAttendanceToolbar {...props} />);
    expect(screen.getByLabelText("Month").value).toBe("2027-03");
    expect(screen.getByText("March 2027")).toBeTruthy();
  });

  it("the previous and next buttons put the month in the URL", async () => {
    const user = userEvent.setup();
    render(<MyAttendanceToolbar {...props} month="2027-03" nextMonth="2027-04" current="2027-05" />);
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    expect(push).toHaveBeenLastCalledWith("/hr/attendance?month=2027-02");
    await user.click(screen.getByRole("button", { name: "Next month" }));
    expect(push).toHaveBeenLastCalledWith("/hr/attendance?month=2027-04");
  });

  it("going forward to the current month drops the parameter (the page's default)", async () => {
    const user = userEvent.setup();
    render(<MyAttendanceToolbar {...props} />);
    await user.click(screen.getByRole("button", { name: "Next month" }));
    expect(push).toHaveBeenCalledWith("/hr/attendance");
  });

  it("next is off in the current month and previous is off at the first month", () => {
    render(<MyAttendanceToolbar {...props} month="2027-04" canGoForward={false} canGoBack={false} />);
    expect(screen.getByRole("button", { name: "Next month" }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Previous month" }).disabled).toBe(true);
  });

  it("'This month' shows only away from the current month and goes back to it", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<MyAttendanceToolbar {...props} />);
    await user.click(screen.getByRole("button", { name: "This month" }));
    expect(push).toHaveBeenCalledWith("/hr/attendance");
    rerender(<MyAttendanceToolbar {...props} month="2027-04" />);
    expect(screen.queryByRole("button", { name: "This month" })).toBeNull();
  });

  it("choosing a month in the field navigates, and a month outside the allowed range does not", () => {
    render(<MyAttendanceToolbar {...props} />);
    fireEvent.change(screen.getByLabelText("Month"), { target: { value: "2027-01" } });
    expect(push).toHaveBeenLastCalledWith("/hr/attendance?month=2027-01");
    push.mockClear();
    fireEvent.change(screen.getByLabelText("Month"), { target: { value: "2027-09" } });
    fireEvent.change(screen.getByLabelText("Month"), { target: { value: "2019-12" } });
    expect(push).not.toHaveBeenCalled();
  });

  it("the field limits the choice to January 2020 up to the current month", () => {
    render(<MyAttendanceToolbar {...props} />);
    expect(screen.getByLabelText("Month").getAttribute("min")).toBe("2020-01");
    expect(screen.getByLabelText("Month").getAttribute("max")).toBe("2027-04");
  });
});

describe("MyAttendanceToolbar - extra filters (Team attendance)", () => {
  it("keeps the page's other filters in the URL when it moves between months, and drops empty ones", async () => {
    const user = userEvent.setup();
    render(<MyAttendanceToolbar {...props} month="2027-03" current="2027-05" nextMonth="2027-04" extraParams={{ department: "2", children: "0", q: "", page: undefined }} />);
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    expect(push).toHaveBeenLastCalledWith("/hr/attendance?department=2&children=0&month=2027-02");
  });

  it("going to the current month keeps the filters but drops the month", async () => {
    const user = userEvent.setup();
    render(<MyAttendanceToolbar {...props} extraParams={{ department: "2" }} />);
    await user.click(screen.getByRole("button", { name: "Next month" }));
    expect(push).toHaveBeenLastCalledWith("/hr/attendance?department=2");
  });
});
