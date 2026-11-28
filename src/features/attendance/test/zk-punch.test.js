import { describe, expect, it } from "vitest";
import { isBadPunchTime, normalizeZkRow, planBatch, zkLocalToUtc } from "../rules/zk-punch";

const NOW = Date.UTC(2026, 10, 25, 8, 30, 0); // 2026-11-25 14:00 local
const row = (over = {}) => ({ id: 100, emp_code: "1001", punch_time: "2026-11-25 13:50:27.000000", punch_state: "1", verify_type: 18, terminal_sn: "CKUH204561099", terminal_alias: "DENTAL OP", area_alias: "OLD OPD ENTRANCE", ...over });

describe("zkLocalToUtc", () => {
  it("turns India local time into UTC, 5 hours 30 minutes earlier", () => {
    expect(zkLocalToUtc("2026-11-25 13:50:27.000000")).toBe("2026-11-25 08:20:27.000");
  });

  it("crosses midnight backwards, and across a year end", () => {
    expect(zkLocalToUtc("2026-11-25 00:10:00")).toBe("2026-11-24 18:40:00.000");
    expect(zkLocalToUtc("2027-01-01 03:00:00.000000")).toBe("2026-12-31 21:30:00.000");
  });

  it("keeps milliseconds and cuts microseconds", () => {
    expect(zkLocalToUtc("2026-11-25 13:50:27.123456")).toBe("2026-11-25 08:20:27.123");
    expect(zkLocalToUtc("2026-11-25 13:50:27.5")).toBe("2026-11-25 08:20:27.500");
  });

  it("refuses text that is not a date and time", () => {
    expect(() => zkLocalToUtc("25/11/2026 13:50")).toThrow();
    expect(() => zkLocalToUtc("")).toThrow();
  });
});

describe("isBadPunchTime", () => {
  it("a device clock reset to the year 2000 is bad", () => {
    expect(isBadPunchTime(zkLocalToUtc("2000-02-01 01:01:20"), NOW)).toBe(true);
  });

  it("the first second of 2020 local is fine, one second before it is bad", () => {
    expect(isBadPunchTime(zkLocalToUtc("2020-01-01 00:00:00"), NOW)).toBe(false);
    expect(isBadPunchTime(zkLocalToUtc("2019-12-31 23:59:59"), NOW)).toBe(true);
  });

  it("a punch up to one day ahead of now is fine, one second more is bad", () => {
    expect(isBadPunchTime("2026-11-26 08:30:00.000", NOW)).toBe(false);
    expect(isBadPunchTime("2026-11-26 08:30:01.000", NOW)).toBe(true);
  });

  it("an ordinary punch of today is fine", () => {
    expect(isBadPunchTime(zkLocalToUtc("2026-11-25 13:50:27"), NOW)).toBe(false);
  });
});

describe("normalizeZkRow", () => {
  it("keeps the fields Ahanex stores, with the time in UTC", () => {
    expect(normalizeZkRow(row(), NOW)).toEqual({
      sourceId: 100,
      sourceCode: "1001",
      punchedAt: "2026-11-25 08:20:27.000",
      punchState: "1",
      verifyType: 18,
      terminalSn: "CKUH204561099",
      alias: "DENTAL OP",
      area: "OLD OPD ENTRANCE",
      badTime: false,
    });
  });

  it("trims the code and cuts a too-long one to 20 characters", () => {
    expect(normalizeZkRow(row({ emp_code: "  1234  " }), NOW).sourceCode).toBe("1234");
    expect(normalizeZkRow(row({ emp_code: "12345678901234567890123456" }), NOW).sourceCode).toHaveLength(20);
  });

  it("turns blank text into null and a non-numeric verify type into null", () => {
    const n = normalizeZkRow(row({ terminal_sn: "  ", terminal_alias: "", area_alias: null, verify_type: "abc", punch_state: "" }), NOW);
    expect(n).toMatchObject({ terminalSn: null, alias: null, area: null, verifyType: null, punchState: null });
  });

  it("accepts a verify type that arrives as text", () => {
    expect(normalizeZkRow(row({ verify_type: "15" }), NOW).verifyType).toBe(15);
  });

  it("flags a bad clock", () => {
    expect(normalizeZkRow(row({ punch_time: "2000-02-01 01:01:20.000000" }), NOW).badTime).toBe(true);
  });
});

describe("planBatch", () => {
  const matches = new Map([["1001", 11], ["1002", 12]]);

  it("matches a known code and leaves an unknown one unmatched", () => {
    const { punches, counts } = planBatch([row({ id: 1 }), row({ id: 2, emp_code: "9999" })], matches, NOW);
    expect(punches.map((p) => [p.sourceId, p.matchStatus, p.employmentId])).toEqual([[1, "MATCHED", 11], [2, "UNMATCHED", null]]);
    expect(counts).toEqual({ read: 2, matched: 1, unmatched: 1, badTime: 0 });
  });

  it("a bad clock is BAD_TIME even when the code is known, and is never matched", () => {
    const { punches, counts } = planBatch([row({ id: 1, punch_time: "2000-02-01 01:01:20.000000" })], matches, NOW);
    expect(punches[0]).toMatchObject({ matchStatus: "BAD_TIME", employmentId: null });
    expect(counts).toEqual({ read: 1, matched: 0, unmatched: 0, badTime: 1 });
  });

  it("the three counts always add up to the rows read", () => {
    const { counts } = planBatch([row({ id: 1 }), row({ id: 2, emp_code: "x" }), row({ id: 3, punch_time: "2000-01-01 00:00:00" }), row({ id: 4, emp_code: "1002" })], matches, NOW);
    expect(counts.matched + counts.unmatched + counts.badTime).toBe(counts.read);
    expect(counts.read).toBe(4);
  });

  it("collects the devices of usable rows only, with a count, and the alias of the latest punch", () => {
    const { terminals } = planBatch(
      [
        row({ id: 1, punch_time: "2026-11-25 09:00:00.000000", terminal_alias: "OLD NAME" }),
        row({ id: 2, punch_time: "2026-11-25 10:00:00.000000", terminal_alias: "NEW NAME" }),
        row({ id: 3, punch_time: "2000-01-01 00:00:00.000000", terminal_sn: "BADCLOCK" }),
        row({ id: 4, terminal_sn: null }),
      ],
      matches,
      NOW,
    );
    expect([...terminals.keys()]).toEqual(["CKUH204561099"]);
    expect(terminals.get("CKUH204561099")).toEqual({ alias: "NEW NAME", area: "OLD OPD ENTRANCE", count: 2, lastPunchAt: "2026-11-25 04:30:00.000" });
  });

  it("an earlier punch arriving later does not move the device's last punch back", () => {
    const { terminals } = planBatch([row({ id: 1, punch_time: "2026-11-25 10:00:00.000000" }), row({ id: 2, punch_time: "2026-11-25 09:00:00.000000", terminal_alias: "STALE" })], matches, NOW);
    expect(terminals.get("CKUH204561099")).toMatchObject({ alias: "DENTAL OP", lastPunchAt: "2026-11-25 04:30:00.000", count: 2 });
  });

  it("returns the highest id of the batch, and null for an empty batch", () => {
    expect(planBatch([row({ id: 7 }), row({ id: 9 }), row({ id: 8 })], matches, NOW).toSourceId).toBe(9);
    expect(planBatch([], matches, NOW)).toEqual({ punches: [], terminals: new Map(), counts: { read: 0, matched: 0, unmatched: 0, badTime: 0 }, toSourceId: null });
  });
});
