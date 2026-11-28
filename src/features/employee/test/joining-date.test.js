import { describe, expect, it } from "vitest";
import { checkJoiningDate } from "@/features/employee/rules/joiningDate";

const base = { today: "2026-11-23", backdateMaxDays: 30, futureMaxDays: 30 };

describe("checkJoiningDate", () => {
  it("accepts a blank joining date", () => {
    expect(checkJoiningDate({ ...base, joinedOn: null })).toEqual({ ok: true });
  });

  it("allows the oldest day inside the back-date limit and refuses the day before", () => {
    expect(checkJoiningDate({ ...base, joinedOn: "2026-10-24" })).toEqual({ ok: true });
    expect(checkJoiningDate({ ...base, joinedOn: "2026-10-23" })).toEqual({ ok: false, message: "Joining date cannot be back-dated more than 30 days." });
  });

  it("allows today and the last day of the future limit, refuses the day after", () => {
    expect(checkJoiningDate({ ...base, joinedOn: "2026-11-23" })).toEqual({ ok: true });
    expect(checkJoiningDate({ ...base, joinedOn: "2026-12-23" })).toEqual({ ok: true });
    expect(checkJoiningDate({ ...base, joinedOn: "2026-12-24" })).toEqual({ ok: false, message: "Joining date cannot be more than 30 days ahead." });
  });

  it("counts across a year boundary", () => {
    const year = { today: "2026-01-10", backdateMaxDays: 30, futureMaxDays: 30 };
    expect(checkJoiningDate({ ...year, joinedOn: "2025-12-11" }).ok).toBe(true);
    expect(checkJoiningDate({ ...year, joinedOn: "2025-12-10" }).ok).toBe(false);
  });

  it("with a zero back-date limit only today and later are allowed", () => {
    expect(checkJoiningDate({ ...base, backdateMaxDays: 0, joinedOn: "2026-11-22" }).ok).toBe(false);
    expect(checkJoiningDate({ ...base, backdateMaxDays: 0, joinedOn: "2026-11-23" }).ok).toBe(true);
  });
});
