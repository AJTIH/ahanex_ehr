import { describe, expect, it } from "vitest";
import { lastEmployedDay, payingAssignment } from "../rules/paying-department";

const OCT = { first: "2026-10-01", last: "2026-10-31" };
const NURSING = 11;
const ICU = 12;
const ORG = 1;
const active = (patch = {}) => ({ leftOn: null, termEnd: null, status: "ACTIVE", endedOn: null, ...patch });
const assignment = (assignmentId, departmentId, from, to = null) => ({ assignmentId, departmentId, organizationId: ORG, from, to });
const payingDepartment = (term, assignments, bounds = OCT) => payingAssignment(assignments, bounds, lastEmployedDay(term, bounds))?.departmentId ?? null;

describe("lastEmployedDay", () => {
  it("lastEmployedDay uses leftOn before termEnd and never goes past the month's last day", () => {
    expect(lastEmployedDay(active(), OCT)).toBe("2026-10-31");
    expect(lastEmployedDay(active({ leftOn: "2026-11-04" }), OCT)).toBe("2026-10-31");
    expect(lastEmployedDay({ leftOn: "2026-10-10", termEnd: "2026-10-20", status: "LEFT", endedOn: null }, OCT)).toBe("2026-10-10");
    expect(lastEmployedDay({ leftOn: null, termEnd: "2026-12-31", status: "CLOSED", endedOn: null }, OCT)).toBe("2026-10-31");
  });

  it("an employment that ended on 18 Oct counts to 18 Oct", () => {
    expect(lastEmployedDay(active({ endedOn: "2026-10-18" }), OCT)).toBe("2026-10-18");
    // Moved to ICU on 19 Oct, after the employment ended: still paid by Nursing.
    expect(payingDepartment(active({ endedOn: "2026-10-18" }), [assignment(1, NURSING, "2026-01-05", "2026-10-18"), assignment(2, ICU, "2026-10-19")])).toBe(NURSING);
    // Moved on 18 Oct itself: the 18th counts, so ICU pays.
    expect(payingDepartment(active({ endedOn: "2026-10-18" }), [assignment(1, NURSING, "2026-01-05", "2026-10-17"), assignment(2, ICU, "2026-10-18")])).toBe(ICU);
  });

  it("termEnd counts only when the term is not ACTIVE", () => {
    expect(lastEmployedDay(active({ termEnd: "2026-10-15" }), OCT)).toBe("2026-10-31");
    expect(lastEmployedDay({ leftOn: null, termEnd: "2026-10-15", status: "CLOSED", endedOn: null }, OCT)).toBe("2026-10-15");
    const moves = [assignment(1, NURSING, "2026-01-05", "2026-10-15"), assignment(2, ICU, "2026-10-16")];
    expect(payingDepartment(active({ termEnd: "2026-10-15" }), moves)).toBe(ICU);
    expect(payingDepartment({ leftOn: null, termEnd: "2026-10-15", status: "CLOSED", endedOn: null }, moves)).toBe(NURSING);
  });
});

describe("payingAssignment", () => {
  it("Rani moves from Nursing to ICU on 12 Oct: paying department is ICU", () => {
    const rani = [assignment(1, NURSING, "2026-01-05", "2026-10-11"), assignment(2, ICU, "2026-10-12")];
    expect(payingDepartment(active(), rani)).toBe(ICU);
    expect(payingAssignment(rani, OCT, lastEmployedDay(active(), OCT))).toEqual(rani[1]);
  });

  it("a person who leaves on 20 Oct is paid by the department of their assignment on 20 Oct", () => {
    const term = { leftOn: "2026-10-20", termEnd: null, status: "LEFT", endedOn: "2026-10-20" };
    expect(payingDepartment(term, [assignment(1, NURSING, "2026-01-05", "2026-10-19"), assignment(2, ICU, "2026-10-20")])).toBe(ICU);
    expect(payingDepartment(term, [assignment(1, NURSING, "2026-01-05", "2026-10-20"), assignment(2, ICU, "2026-10-21")])).toBe(NURSING);
  });

  it("a person who moves on 20 Oct and leaves on 15 Oct is paid by the department they left from", () => {
    const term = { leftOn: "2026-10-15", termEnd: null, status: "LEFT", endedOn: "2026-10-15" };
    expect(payingDepartment(term, [assignment(1, NURSING, "2026-01-05", "2026-10-19"), assignment(2, ICU, "2026-10-20")])).toBe(NURSING);
  });

  it("a person who joins on 25 Oct with one assignment is paid by it", () => {
    expect(payingDepartment(active(), [assignment(7, ICU, "2026-10-25")])).toBe(ICU);
  });

  it("no assignment overlapping the month gives null", () => {
    expect(payingAssignment([], OCT, "2026-10-31")).toBeNull();
    expect(payingDepartment(active(), [assignment(1, NURSING, "2026-01-05", "2026-09-30")])).toBeNull();
    expect(payingDepartment(active(), [assignment(1, NURSING, "2026-11-01")])).toBeNull();
    // Not employed on any day of the month (left in September): no window, so null even with an open assignment.
    expect(payingDepartment({ leftOn: "2026-09-15", termEnd: null, status: "LEFT", endedOn: "2026-09-15" }, [assignment(1, NURSING, "2026-01-05")])).toBeNull();
  });

  it("ties on from are broken by the highest assignmentId, whatever the input order", () => {
    const tied = [assignment(9, ICU, "2026-10-05"), assignment(4, NURSING, "2026-10-05")];
    expect(payingDepartment(active(), tied)).toBe(ICU);
    expect(payingDepartment(active(), [...tied].reverse())).toBe(ICU);
  });

  it("the latest from wins over a higher assignmentId", () => {
    expect(payingDepartment(active(), [assignment(9, NURSING, "2026-01-05"), assignment(4, ICU, "2026-10-12")])).toBe(ICU);
  });
});
