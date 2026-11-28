// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/attendance-request/repositories/attendanceRequestWriteRepository", () => ({ getRequest: vi.fn() }));

const repo = await import("@/features/attendance-request/repositories/attendanceRequestWriteRepository");
const { requestFactsService } = await import("@/features/attendance-request/services/requestFactsService");
const { AttendanceRequestFacts } = await import("@/features/attendance-request/components/attendance-request-facts");

// approvalService.get()'s result, as far as the facts service reads it.
const approval = (subjectType, over = {}) => ({ id: 40, subjectId: 9, kind: { subjectType }, ...over });
const regRow = (over = {}) => ({ id: 9, approvalRequestId: 40, date: "2027-03-19", missing: "BOTH", claimedIn: "09:40", claimedOut: "17:00", reason: "Machine was off, my in-time was 9:40", nthInYear: 2, nthInMonth: 1, status: "PENDING", ...over });
const ohRow = (over = {}) => ({ id: 9, approvalRequestId: 40, date: "2027-03-22", shiftEnd: "17:00", permittedFrom: "16:00", permittedTo: "17:00", reason: "Family matter", nthInYear: 1, nthInMonth: 1, status: "PENDING", ...over });

beforeEach(() => vi.clearAllMocks());

describe("requestFactsService.forApprover", () => {
  it("gives the approver the day, what was missed, the time the employee gives, the number of the request and the full reason", async () => {
    repo.getRequest.mockResolvedValue(regRow());
    const facts = await requestFactsService.forApprover(approval("attendance_regularization"));
    expect(repo.getRequest).toHaveBeenCalledWith("regularization", 9);
    expect(facts).toMatchObject({ type: "regularization", date: "2027-03-19", missing: "BOTH", missingLabel: "Both punches", claimedIn: "09:40", claimedOut: "17:00", nthInYear: 2, nthInMonth: 1, reason: "Machine was off, my in-time was 9:40" });
  });

  it("gives a one-hour request's permitted hour and shift end", async () => {
    repo.getRequest.mockResolvedValue(ohRow());
    const facts = await requestFactsService.forApprover(approval("one_hour_permission"));
    expect(repo.getRequest).toHaveBeenCalledWith("oneHour", 9);
    expect(facts).toMatchObject({ type: "oneHour", date: "2027-03-22", permittedFrom: "16:00", permittedTo: "17:00", shiftEnd: "17:00", reason: "Family matter" });
  });

  it("is null for any other kind of request, reading nothing", async () => {
    expect(await requestFactsService.forApprover(approval("leave_application"))).toBeNull();
    expect(await requestFactsService.forApprover(approval("employee"))).toBeNull();
    expect(await requestFactsService.forApprover(null)).toBeNull();
    expect(repo.getRequest).not.toHaveBeenCalled();
  });

  it("is null when the row is missing or belongs to a different approval request than the one being looked at", async () => {
    repo.getRequest.mockResolvedValueOnce(null).mockResolvedValueOnce(regRow({ approvalRequestId: 77 }));
    expect(await requestFactsService.forApprover(approval("attendance_regularization"))).toBeNull();
    expect(await requestFactsService.forApprover(approval("attendance_regularization"))).toBeNull();
  });

  it("never carries the internal Emp ID or an employment id to the screen", async () => {
    repo.getRequest.mockResolvedValue({ ...regRow(), employmentId: 500, employeeId: 12, appliedBy: 10 });
    const facts = await requestFactsService.forApprover(approval("attendance_regularization"));
    expect(Object.keys(facts)).not.toEqual(expect.arrayContaining(["employmentId", "employeeId", "appliedBy", "empId"]));
  });
});

describe("AttendanceRequestFacts", () => {
  it("shows a missed-punch request: the day, the punch, both times, the numbers and the reason, and says what approval does", () => {
    render(<AttendanceRequestFacts facts={{ type: "regularization", date: "2027-03-19", missing: "BOTH", missingLabel: "Both punches", claimedIn: "09:40", claimedOut: "17:00", nthInYear: 2, nthInMonth: 1, reason: "Machine was off" }} />);
    expect(screen.getByText("Missed-punch request")).toBeTruthy();
    expect(screen.getByText("19-03-2027")).toBeTruthy();
    expect(screen.getByText("Both punches")).toBeTruthy();
    expect(screen.getByText("09:40")).toBeTruthy();
    expect(screen.getByText("17:00")).toBeTruthy();
    expect(screen.getByText("Machine was off")).toBeTruthy();
    expect(screen.getByText(/full present day \(MPP\)/)).toBeTruthy();
  });

  it("shows only the time that was given", () => {
    render(<AttendanceRequestFacts facts={{ type: "regularization", date: "2027-03-19", missing: "OUT", missingLabel: "The out punch (when I left)", claimedIn: null, claimedOut: "17:00", nthInYear: 1, nthInMonth: 1, reason: "Forgot" }} />);
    expect(screen.queryByText("Time came")).toBeNull();
    expect(screen.getByText("Time left")).toBeTruthy();
  });

  it("shows a one-hour request: the working day, the permitted hour and the reason", () => {
    render(<AttendanceRequestFacts facts={{ type: "oneHour", date: "2027-03-22", shiftEnd: "17:00", permittedFrom: "16:00", permittedTo: "17:00", nthInYear: 1, nthInMonth: 1, reason: "Family matter" }} />);
    expect(screen.getByText("One-hour request")).toBeTruthy();
    expect(screen.getByText("22-03-2027")).toBeTruthy();
    expect(screen.getByText(/16:00 to 17:00 \(shift ends 17:00\)/)).toBeTruthy();
    expect(screen.getByText("Family matter")).toBeTruthy();
  });

  it("shows nothing for no facts", () => {
    const { container } = render(<AttendanceRequestFacts facts={null} />);
    expect(container.textContent).toBe("");
  });
});
