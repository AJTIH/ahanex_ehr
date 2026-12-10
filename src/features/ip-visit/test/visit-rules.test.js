import { describe, expect, it } from "vitest";
import { visitSummary, visitsByDay } from "../rules/visit-rules.js";

const line = (extra) => ({ id: 1, performedAt: "2026-12-07T05:00:00.000Z", doctorId: 4, doctorName: "Dr A", procedureName: "Consultation fee (revisit)", netAmount: "300.00", status: "ACTIVE", ...extra });

describe("visitsByDay", () => {
  it("splits 23:59 and 00:01 of the clinic's clock into two days, newest first", () => {
    const days = visitsByDay([line({ id: 1, performedAt: "2026-12-07T18:29:00.000Z" }), line({ id: 2, performedAt: "2026-12-07T18:31:00.000Z" })]);
    expect(days.map((d) => [d.date, d.lines.map((l) => l.id)])).toEqual([["2026-12-08", [2]], ["2026-12-07", [1]]]);
  });
});

describe("visitSummary", () => {
  it("counts and totals the lines that stand, by doctor then type", () => {
    const summary = visitSummary([
      line({ id: 1, netAmount: "0.10" }),
      line({ id: 2, netAmount: "0.20" }),
      line({ id: 3, netAmount: "500.00", status: "CANCELLED" }),
      line({ id: 4, doctorId: 2, doctorName: "Dr B", netAmount: "250.00" }),
    ]);
    expect(summary).toEqual([
      { doctorId: 4, doctorName: "Dr A", type: "Consultation fee (revisit)", count: 2, total: "0.30" },
      { doctorId: 2, doctorName: "Dr B", type: "Consultation fee (revisit)", count: 1, total: "250.00" },
    ]);
  });
});
