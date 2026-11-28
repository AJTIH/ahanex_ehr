import { describe, expect, it } from "vitest";
import { nextStatus } from "@/features/payroll/rules/period-state";

describe("payroll period state machine", () => {
  it("moves open -> locked -> open or finalised", () => {
    expect(nextStatus(null, "START")).toBe("LOCKED");
    expect(nextStatus("LOCKED", "CANCEL")).toBeNull();
    expect(nextStatus("LOCKED", "FINALISE")).toBe("FINALISED");
  });

  it("refuses an illegal move", () => {
    expect(() => nextStatus("FINALISED", "CANCEL")).toThrow();
    expect(() => nextStatus("LOCKED", "START")).toThrow();
    expect(() => nextStatus(null, "CANCEL")).toThrow();
    expect(() => nextStatus(null, "FINALISE")).toThrow();
  });
});
