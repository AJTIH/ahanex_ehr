// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";

vi.mock("@/features/attendance-request/actions/attendance-request-actions", () => ({ previewRegularizationAction: vi.fn(), submitRegularizationAction: vi.fn(), previewOneHourAction: vi.fn(), submitOneHourAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/hr/attendance" }));
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn(async () => ({ id: 10, personId: 77 })), requirePagePermission: vi.fn(async () => {}) }));
vi.mock("@/features/attendance/services/myAttendanceService", () => ({ myAttendanceService: { getMonth: vi.fn() } }));

const { requirePagePermission } = await import("@/lib/auth");
const { myAttendanceService } = await import("@/features/attendance/services/myAttendanceService");
const { default: MyAttendancePage } = await import("@/features/attendance/pages/my-attendance-page");

const summary = { present: 1, lateWithinGrace: 1, lateWithoutReason: 0, earlyGoing: 0, missedPunch: 0, absent: 0, workedOnOff: 0, graceUsed: 12, graceMonthLimit: 90, deductionDays: 0 };
const row = { date: "2027-03-03", weekday: 3, tone: null, weekOffLabel: null, holiday: null, planKind: "WORK", planText: "D1 — Day shift 09:00–17:00", inText: "09:12", outText: "17:02", workedText: "7h 50m", status: "PRESENT_LATE_GRACE", statusLabel: "Present, late within grace", sentence: "Present. Late 12 min.", lateMinutes: 12, earlyMinutes: 0, deductionDays: 0, punches: [] };
const ok = (over = {}) => ({
  state: "OK", month: "2027-03", current: "2027-03", employee: { empNo: "E1001", fullName: "A Nurse" }, canGoBack: true, canGoForward: false, previousMonth: "2027-02", nextMonth: "2027-04",
  outsideEmployment: false, rule: { code: "DEFAULT", graceDay: 30, graceMonth: 90 }, rows: [row], summary, hasPunches: true, ...over,
});
const show = async (query = {}) => render(<TooltipProvider>{await MyAttendancePage({ searchParams: Promise.resolve(query) })}</TooltipProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  myAttendanceService.getMonth.mockResolvedValue(ok());
});

describe("My attendance page", () => {
  it("needs the My attendance right", async () => {
    await show();
    expect(requirePagePermission).toHaveBeenCalledWith(expect.anything(), "HR.MYATTEND.ACCESS");
  });

  it("shows the person by Emp No, the grace rule, the summary and the days", async () => {
    await show({ month: "2027-03" });
    expect(screen.getByRole("heading", { name: "My attendance" })).toBeTruthy();
    expect(screen.getByText("Emp No E1001 · A Nurse · Grace: 30 min a day, 90 min a month")).toBeTruthy();
    expect(screen.getByText("Grace used 12 of 90 min")).toBeTruthy();
    expect(screen.getAllByLabelText("Present, late within grace").length).toBeGreaterThan(0); // the status chip names its words as its accessible name
    expect(myAttendanceService.getMonth).toHaveBeenCalledWith(expect.anything(), "2027-03");
  });

  it("passes only the month from the URL; any other parameter is ignored", async () => {
    await show({ month: "2027-03", employment: "999", empNo: "E9" });
    expect(myAttendanceService.getMonth).toHaveBeenCalledTimes(1);
    expect(myAttendanceService.getMonth.mock.calls[0]).toHaveLength(2);
  });

  it("a month the service refuses shows its message and the current month instead", async () => {
    myAttendanceService.getMonth.mockRejectedValueOnce(Object.assign(new Error("Choose a month from January 2020 up to the current month."), { code: "VALIDATION_ERROR" }));
    await show({ month: "2031-01" });
    expect(screen.getByRole("alert").textContent).toBe("Choose a month from January 2020 up to the current month.");
    expect(myAttendanceService.getMonth).toHaveBeenLastCalledWith(expect.anything(), "");
    expect(screen.getByText("Grace used 12 of 90 min")).toBeTruthy();
  });

  it("any other error is not swallowed", async () => {
    myAttendanceService.getMonth.mockRejectedValue(new Error("database down"));
    await expect(show()).rejects.toThrow("database down");
  });

  it("a login that is not linked to an employee is told so, with no month tools", async () => {
    myAttendanceService.getMonth.mockResolvedValue({ state: "NOT_LINKED", month: "2027-03" });
    await show();
    expect(screen.getByText("Your login is not linked to an employee record yet. Ask HR to link it.")).toBeTruthy();
    expect(screen.queryByRole("search")).toBeNull();
  });

  it("a person with no employment is told so", async () => {
    myAttendanceService.getMonth.mockResolvedValue({ state: "NO_EMPLOYMENT", month: "2027-03" });
    await show();
    expect(screen.getByText("There is no active employment on your record, so there is no attendance to show.")).toBeTruthy();
  });

  it("a month before joining says so and shows no summary", async () => {
    myAttendanceService.getMonth.mockResolvedValue(ok({ outsideEmployment: true, rows: [], summary: null, rule: null, canGoBack: false }));
    await show();
    expect(screen.getByText("You were not employed during this month.")).toBeTruthy();
    expect(screen.queryByLabelText("This month in numbers")).toBeNull();
  });

  it("a month with no punches yet says so, and still lists the duty days", async () => {
    myAttendanceService.getMonth.mockResolvedValue(ok({ hasPunches: false }));
    await show();
    expect(screen.getByText("No punches have been received for this month yet.")).toBeTruthy();
    expect(screen.getAllByText("09:12").length).toBeGreaterThan(0);
  });
});
