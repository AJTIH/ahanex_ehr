import { describe, expect, it } from "vitest";
import { WEEKDAYS, cellProblem, hhmm, minutesOf, sessionCodeFor, sessionLengthMinutes, slotsFor, timeOf, weekdayOf } from "../rules/schedule-rules";
import { scheduleSchema, sessionSchema, settingsSchema } from "../validations/setting-validation";

const morning = { id: 1, name: "Morning", startTime: "09:00:00", endTime: "13:00:00" };

describe("times", () => {
  it("converts between HH:MM and minutes", () => {
    expect(hhmm("09:00:00")).toBe("09:00");
    expect(minutesOf("09:30")).toBe(570);
    expect(timeOf(570)).toBe("09:30");
    expect(sessionLengthMinutes(morning)).toBe(240);
  });
});

describe("weekdayOf", () => {
  it("numbers Monday 1 to Sunday 7, whatever the server's time zone", () => {
    expect(weekdayOf("2026-11-30")).toBe(1); // Monday
    expect(weekdayOf("2026-12-02")).toBe(3);
    expect(weekdayOf("2026-12-05")).toBe(6);
    expect(weekdayOf("2026-11-29")).toBe(7); // Sunday
    expect(WEEKDAYS.map((d) => d.value)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});

describe("slotsFor", () => {
  it("steps from the session start and stops before a slot would end late", () => {
    const slots = slotsFor(morning, 30);
    expect(slots).toHaveLength(8);
    expect(slots[0]).toEqual({ start: "09:00", end: "09:30" });
    expect(slots.at(-1)).toEqual({ start: "12:30", end: "13:00" });
    expect(slotsFor(morning, 50).at(-1)).toEqual({ start: "11:30", end: "12:20" }); // the next one, 12:20 to 13:10, would pass 13:00
    expect(slotsFor(morning, 241)).toEqual([]);
  });
});

describe("cellProblem", () => {
  it("accepts Off, a token limit and a slot that fits", () => {
    expect(cellProblem({ mode: "OFF", value: null }, morning)).toBeNull();
    expect(cellProblem({ mode: "TOKEN", value: "30" }, morning)).toBeNull();
    expect(cellProblem({ mode: "SLOT", value: 10 }, morning)).toBeNull();
  });

  it("refuses a missing, zero or too large token limit", () => {
    for (const value of ["", "abc", "0", "501", "2.5"]) expect(cellProblem({ mode: "TOKEN", value }, morning), value).toBeTruthy();
  });

  it("refuses a slot that is too short, too long or longer than the session", () => {
    expect(cellProblem({ mode: "SLOT", value: 4 }, morning)).toContain("between");
    expect(cellProblem({ mode: "SLOT", value: 300 }, morning)).toContain("between");
    expect(cellProblem({ mode: "SLOT", value: 200 }, { ...morning, endTime: "11:00:00" })).toContain("does not fit");
  });
});

describe("sessionCodeFor", () => {
  it("makes a short capital code from the name and keeps it unique", () => {
    expect(sessionCodeFor("Morning")).toBe("MORNING");
    expect(sessionCodeFor("Late evening clinic")).toBe("LATEEVENIN");
    expect(sessionCodeFor("Morning", ["MORNING"])).toBe("MORNING2");
    expect(sessionCodeFor("Late evening clinic", ["LATEEVENIN", "LATEEVENI2"])).toBe("LATEEVENI3");
    expect(sessionCodeFor("!!!")).toBe("SESSION");
  });
});

describe("validation", () => {
  it("takes a session with its times and refuses one that ends before it starts", () => {
    expect(sessionSchema.parse({ name: " Morning ", startTime: "09:00", endTime: "13:00" })).toEqual({ name: "Morning", startTime: "09:00", endTime: "13:00", isActive: true });
    const result = sessionSchema.safeParse({ name: "Odd", startTime: "13:00", endTime: "09:00" });
    expect(result.success).toBe(false);
    expect(result.error.issues[0].message).toBe("The session must end after it starts.");
    expect(sessionSchema.safeParse({ name: "X", startTime: "9:00", endTime: "13:00" }).success).toBe(false);
  });

  it("takes a doctor's week of cells", () => {
    const parsed = scheduleSchema.parse({ doctorId: "4", cells: [{ weekday: "1", sessionId: "2", mode: "TOKEN", value: "30" }, { weekday: 2, sessionId: 2, mode: "OFF", value: null }] });
    expect(parsed.doctorId).toBe(4);
    expect(parsed.cells[0]).toEqual({ weekday: 1, sessionId: 2, mode: "TOKEN", value: 30 });
    expect(scheduleSchema.safeParse({ doctorId: 4, cells: [{ weekday: 8, sessionId: 2, mode: "OFF" }] }).success).toBe(false);
    expect(scheduleSchema.safeParse({ doctorId: 4, cells: [{ weekday: 1, sessionId: 2, mode: "WEIRD" }] }).success).toBe(false);
  });

  it("takes the booking rules as whole numbers within range", () => {
    expect(settingsSchema.parse({ freeRevisitDays: "7", bookAheadDays: "0", allowOverLimit: true })).toEqual({ freeRevisitDays: 7, bookAheadDays: 0, allowOverLimit: true });
    for (const bad of [{ freeRevisitDays: "-1" }, { freeRevisitDays: "366" }, { bookAheadDays: "61" }, { bookAheadDays: "1.5" }, { bookAheadDays: "" }]) {
      expect(settingsSchema.safeParse({ freeRevisitDays: "0", bookAheadDays: "0", allowOverLimit: false, ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
  });
});
