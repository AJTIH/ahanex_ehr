import { describe, expect, it } from "vitest";
import { afterStays, rentChange, shiftTimeProblem } from "../rules/room-shift-rules.js";

const at = new Date("2026-12-10T08:30:00.000Z");
const to = { id: 2, roomTypeId: 2, roomTypeName: "ICU", category: "ICU", roomName: "ICU", bedNo: "I1" };

describe("afterStays", () => {
  it("ends the open stay at the shift time and starts the new bed's stay then, leaving closed stays alone", () => {
    const before = [{ bedId: 9, allocatedAt: "2026-12-08T04:00:00.000Z", releasedAt: "2026-12-09T04:00:00.000Z" }, { bedId: 1, allocatedAt: "2026-12-09T04:00:00.000Z", releasedAt: null }];
    const after = afterStays(before, to, at);
    expect(after.map((s) => [s.bedId, s.allocatedAt, s.releasedAt])).toEqual([[9, "2026-12-08T04:00:00.000Z", "2026-12-09T04:00:00.000Z"], [1, "2026-12-09T04:00:00.000Z", at.toISOString()], [2, at.toISOString(), null]]);
    expect(before[1].releasedAt).toBeNull(); // the stays on record are not changed
  });
});

describe("rentChange", () => {
  it("adds up what the replaced lines were and what they become", () => {
    expect(rentChange([{ oldAmount: "1000.00", newAmount: "2500.00" }, { oldAmount: "200.50", newAmount: null }])).toEqual({ was: "1200.50", now: "2500.00", diff: "1299.50" });
    expect(rentChange([{ oldAmount: "2500.00", newAmount: "1000.00" }]).diff).toBe("-1500.00");
    expect(rentChange([])).toEqual({ was: "0.00", now: "0.00", diff: "0.00" });
  });
});

describe("shiftTimeProblem", () => {
  const now = new Date("2026-12-10T10:00:00.000Z");
  it("refuses the future and a time before the current stay began, and accepts the rest", () => {
    expect(shiftTimeProblem(new Date("2026-12-10T11:00:00.000Z"), "2026-12-09T04:00:00.000Z", now)).toMatch(/future/);
    expect(shiftTimeProblem(new Date("2026-12-08T04:00:00.000Z"), "2026-12-09T04:00:00.000Z", now)).toMatch(/not yet reached/);
    expect(shiftTimeProblem(new Date("2026-12-09T20:00:00.000Z"), "2026-12-09T04:00:00.000Z", now)).toBeNull();
  });
});
