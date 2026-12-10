import { describe, expect, it } from "vitest";
import { addonDays, amountOf, baseKey, chargePeriods, discountOf, headAmount, headKey, rentDetails, repricePlan, resolveHeadRate, resolveRate } from "../rules/rent-rules.js";

const at = (iso) => new Date(`${iso}+05:30`); // the clinic's clock
const stay = (bedId, category, start, end = null) => ({ bedId, category, start: at(start), end: end ? at(end) : null });
const summary = (periods) => periods.map((p) => `${p.key}:${p.category}:${p.fraction}`);

describe("resolveRate", () => {
  const rows = [
    { id: 1, itemCode: "GENERAL", bedId: null, payer: "ALL", rate: "1000.00", effectiveFrom: "2026-01-01" },
    { id: 2, itemCode: "GENERAL", bedId: null, payer: "ALL", rate: "1200.00", effectiveFrom: "2026-12-10" },
    { id: 3, itemCode: "GENERAL", bedId: null, payer: "INSURANCE", rate: "900.00", effectiveFrom: "2026-01-01" },
    { id: 4, itemCode: "GENERAL", bedId: 7, payer: "ALL", rate: "1500.00", effectiveFrom: "2026-01-01" },
    { id: 5, itemCode: "ICU", bedId: null, payer: "ALL", rate: "6000.00", effectiveFrom: "2026-01-01" },
  ];
  const rate = (args) => resolveRate(rows, args)?.rate ?? null;

  it("takes the rate in force on the day: a change applies from its date, not before", () => {
    expect(rate({ itemCode: "GENERAL", payer: "CASH", onDate: "2026-12-09" })).toBe("1000.00");
    expect(rate({ itemCode: "GENERAL", payer: "CASH", onDate: "2026-12-10" })).toBe("1200.00");
  });
  it("prefers the payer's own rate, then a bed's own rate", () => {
    expect(rate({ itemCode: "GENERAL", payer: "INSURANCE", onDate: "2026-12-12" })).toBe("900.00");
    expect(rate({ itemCode: "GENERAL", bedId: 7, payer: "INSURANCE", onDate: "2026-12-12" })).toBe("1500.00");
    expect(rate({ itemCode: "GENERAL", bedId: 8, payer: "CASH", onDate: "2026-12-12" })).toBe("1200.00");
  });
  it("is null when no rate is set for the item or it starts later", () => {
    expect(rate({ itemCode: "NICU", payer: "CASH", onDate: "2026-12-12" })).toBeNull();
    expect(rate({ itemCode: "ICU", payer: "CASH", onDate: "2025-12-31" })).toBeNull();
  });
});

describe("calendar day (the example of the design: 1 Dec and 2 Dec General, 3 Dec and 4 Dec Private)", () => {
  const stays = [stay(1, "GENERAL", "2026-12-01T10:00", "2026-12-03T09:00"), stay(2, "PRIVATE", "2026-12-03T09:00")];
  it("charges every date at the bed the patient is in at the end of that day", () => {
    expect(summary(chargePeriods(stays, at("2026-12-04T15:00"), { policy: "CALENDAR_DAY" }))).toEqual(["D2026-12-01:GENERAL:1", "D2026-12-02:GENERAL:1", "D2026-12-03:PRIVATE:1", "D2026-12-04:PRIVATE:1"]);
  });
  it("counts the day of discharge and then stops", () => {
    const ended = [stay(1, "GENERAL", "2026-12-01T10:00", "2026-12-02T11:00")];
    expect(summary(chargePeriods(ended, at("2026-12-09T10:00"), { policy: "CALENDAR_DAY" }))).toEqual(["D2026-12-01:GENERAL:1", "D2026-12-02:GENERAL:1"]);
  });
  it("has nothing before the first bed and nothing without a stay", () => {
    expect(chargePeriods([], at("2026-12-04T15:00"), { policy: "CALENDAR_DAY" })).toEqual([]);
    expect(chargePeriods(stays, at("2026-11-30T10:00"), { policy: "CALENDAR_DAY" })).toEqual([]);
  });
  it("gives the same lines when worked out again later (a period keeps its key)", () => {
    const early = chargePeriods(stays, at("2026-12-03T20:00"), { policy: "CALENDAR_DAY" }).map((p) => p.key);
    const late = chargePeriods(stays, at("2026-12-05T20:00"), { policy: "CALENDAR_DAY" }).map((p) => p.key);
    expect(late.slice(0, early.length)).toEqual(early);
  });
});

describe("24-hour", () => {
  const stays = [stay(1, "GENERAL", "2026-12-01T10:00", "2026-12-03T09:00"), stay(2, "PRIVATE", "2026-12-03T09:00")];
  it("charges each 24-hour block when it starts, at the bed the patient is in then", () => {
    expect(summary(chargePeriods(stays, at("2026-12-03T11:00"), { policy: "HOURS_24" }))).toEqual(["B1:GENERAL:1", "B2:GENERAL:1", "B3:PRIVATE:1"]);
    expect(summary(chargePeriods(stays, at("2026-12-03T09:59"), { policy: "HOURS_24" }))).toEqual(["B1:GENERAL:1", "B2:GENERAL:1"]);
  });
});

describe("fixed cut-off time", () => {
  it("a stay admitted before the cut-off passes it into day 2 the same day", () => {
    const stays = [stay(1, "GENERAL", "2026-12-01T10:00")];
    expect(summary(chargePeriods(stays, at("2026-12-02T13:00"), { policy: "CUTOFF", cutoffTime: "12:00" }))).toEqual(["C1:GENERAL:1", "C2:GENERAL:1", "C3:GENERAL:1"]);
  });
  it("a stay admitted after the cut-off starts day 2 at the next cut-off", () => {
    const stays = [stay(1, "GENERAL", "2026-12-01T13:00")];
    expect(summary(chargePeriods(stays, at("2026-12-02T13:00"), { policy: "CUTOFF", cutoffTime: "12:00" }))).toEqual(["C1:GENERAL:1", "C2:GENERAL:1"]);
  });
});

describe("partial day", () => {
  const stays = [stay(1, "GENERAL", "2026-12-01T18:00", "2026-12-02T06:00"), stay(2, "ICU", "2026-12-02T06:00")];
  it("charges the hours spent in each bed, for completed days only", () => {
    expect(summary(chargePeriods(stays, at("2026-12-03T01:00"), { policy: "PARTIAL_DAY" }))).toEqual(["P2026-12-01:1:GENERAL:0.25", "P2026-12-02:1:GENERAL:0.25", "P2026-12-02:2:ICU:0.75"]);
  });
  it("does not charge today yet (so a line never changes)", () => {
    expect(chargePeriods(stays, at("2026-12-02T20:00"), { policy: "PARTIAL_DAY" }).map((p) => p.chargeDate)).toEqual(["2026-12-01"]);
  });
});

describe("add-ons, money and discounts", () => {
  it("charges an add-on for every date from its start to its end or today", () => {
    expect(addonDays({ code: "ISOLATION", fromDate: "2026-12-01", toDate: null }, "2026-12-03").map((d) => d.key)).toEqual(["AISOLATION:2026-12-01", "AISOLATION:2026-12-02", "AISOLATION:2026-12-03"]);
    expect(addonDays({ code: "EXTRA_BED", fromDate: "2026-12-01", toDate: "2026-12-02" }, "2026-12-09").map((d) => d.key)).toEqual(["AEXTRA_BED:2026-12-01", "AEXTRA_BED:2026-12-02"]);
  });
  it("works out rate x part in paise", () => {
    expect(amountOf("2500.00", 1)).toBe("2500.00");
    expect(amountOf("1000.00", 0.25)).toBe("250.00");
    expect(amountOf("3333.33", 0.75)).toBe("2500.00");
  });
  it("a discount is a percentage or an amount and never more than the charge", () => {
    expect(discountOf("2500.00", { type: "PERCENT", value: "10" })).toBe("250.00");
    expect(discountOf("2500.00", { type: "AMOUNT", value: "300" })).toBe("300.00");
    expect(discountOf("2500.00", { type: "AMOUNT", value: "2500.01" })).toBeNull();
  });
});

describe("resolveHeadRate", () => {
  const row = (id, extra) => ({ id, roomTypeId: 1, categoryId: 10, bedId: null, payer: "ALL", dayRate: "1000.00", hourlyRate: "0.00", effectiveFrom: "2026-01-01", ...extra });
  const rows = [row(1, {}), row(2, { dayRate: "1200.00", effectiveFrom: "2026-12-10" }), row(3, { payer: "INSURANCE", dayRate: "900.00" }), row(4, { bedId: 7, dayRate: "1500.00" }), row(5, { categoryId: 11, dayRate: "300.00" }), row(6, { roomTypeId: 2, dayRate: "9999.00" })];
  const day = (args) => resolveHeadRate(rows, { roomTypeId: 1, categoryId: 10, payer: "CASH", ...args })?.dayRate ?? null;

  it("takes the rate in force on the day for that room type and head only", () => {
    expect(day({ onDate: "2026-12-09" })).toBe("1000.00");
    expect(day({ onDate: "2026-12-10" })).toBe("1200.00");
    expect(day({ onDate: "2026-12-10", categoryId: 11 })).toBe("300.00");
    expect(day({ onDate: "2026-12-10", categoryId: 12 })).toBeNull();
  });
  it("prefers the payer's rate, then a bed's own rate", () => {
    expect(day({ onDate: "2026-12-12", payer: "INSURANCE" })).toBe("900.00");
    expect(day({ onDate: "2026-12-12", payer: "INSURANCE", bedId: 7 })).toBe("1500.00");
    expect(day({ onDate: "2026-12-12", bedId: 8 })).toBe("1200.00");
  });
  it("is null before the first rate starts", () => {
    expect(day({ onDate: "2025-12-31" })).toBeNull();
  });
});

describe("heads", () => {
  it("keeps the old key for the room-rent head and adds the head to every other key", () => {
    expect(headKey("D2026-12-03", 79, true)).toBe("D2026-12-03");
    expect(headKey("D2026-12-03", 80, false)).toBe("D2026-12-03#80");
    expect(headKey("P2026-12-03:12", 80, false)).toBe("P2026-12-03:12#80");
  });
  it("a full period is the day rate; a part of a day without an hourly rate is pro-rata", () => {
    expect(headAmount({ dayRate: "3000.00", hourlyRate: "0.00" }, 1)).toBe("3000.00");
    expect(headAmount({ dayRate: "3000.00", hourlyRate: "0.00" }, 0.25, { partDay: true })).toBe("750.00");
  });
  it("a part of a day with an hourly rate is hourly x hours, never more than the day rate", () => {
    expect(headAmount({ dayRate: "3000.00", hourlyRate: "125.00" }, 0.25, { partDay: true })).toBe("750.00");
    expect(headAmount({ dayRate: "3000.00", hourlyRate: "200.00" }, 0.75, { partDay: true })).toBe("3000.00");
    expect(headAmount({ dayRate: "3000.00", hourlyRate: "200.00" }, 1)).toBe("3000.00");
  });
});

describe("rentDetails", () => {
  const stays = [
    { bedId: 1, label: "Room 1 bed A", roomTypeName: "General ward", allocatedAt: "2026-12-01T06:00:00.000Z", releasedAt: "2026-12-02T05:00:00.000Z" },
    { bedId: 2, label: "Room 9 bed B", roomTypeName: "ICU", allocatedAt: "2026-12-02T05:00:00.000Z", releasedAt: null },
  ];
  const line = (id, extra) => ({ id, kind: "ROOM", bedId: 1, chargeDate: "2026-12-01", headName: "Room rent", itemCode: "GENERAL", description: "x", fraction: 1, rate: "1000.00", amount: "1000.00", discountAmount: "0.00", netAmount: "1000.00", status: "ACTIVE", ...extra });

  it("groups by bed stay and head, with the first and last day, the days and the money", () => {
    const { rows, total } = rentDetails(stays, [
      line(1, {}),
      line(2, { chargeDate: "2026-12-02", bedId: 1 }),
      line(3, { chargeDate: "2026-12-01", headName: "Nursing service", rate: "700.00", amount: "700.00", netAmount: "700.00" }),
      line(4, { chargeDate: "2026-12-03", bedId: 2, rate: "5000.00", amount: "5000.00", discountAmount: "500.00", netAmount: "4500.00" }),
    ]);
    expect(rows.map((r) => [r.bed, r.head, r.fromDate, r.toDate, r.units, r.gross, r.discount, r.net])).toEqual([
      ["Room 1 bed A", "Room rent", "2026-12-01", "2026-12-02", 2, "2000.00", "0.00", "2000.00"],
      ["Room 1 bed A", "Nursing service", "2026-12-01", "2026-12-01", 1, "700.00", "0.00", "700.00"],
      ["Room 9 bed B", "Room rent", "2026-12-03", "2026-12-03", 1, "5000.00", "500.00", "4500.00"],
    ]);
    expect(total).toBe("7200.00");
  });

  it("leaves out cancelled lines, shows add-ons on their own, and keeps a line that fits no stay under another bed", () => {
    const { rows, total } = rentDetails(stays, [
      line(1, {}),
      line(2, { chargeDate: "2026-12-02", status: "CANCELLED" }),
      line(3, { kind: "ADDON", bedId: null, itemCode: "EXTRA_BED", description: "Extra bed", rate: "300.00", amount: "300.00", netAmount: "300.00" }),
      line(4, { bedId: 77, chargeDate: "2026-12-01", netAmount: "1000.00" }),
    ]);
    expect(rows.map((r) => [r.bed, r.roomType, r.head, r.net])).toEqual([
      ["Room 1 bed A", "General ward", "Room rent", "1000.00"],
      ["—", "Add-on", "Extra bed", "300.00"],
      ["Other bed", "—", "Room rent", "1000.00"],
    ]);
    expect(total).toBe("2300.00");
  });

  it("shows a part of a day as hours and nothing for no lines", () => {
    const { rows } = rentDetails(stays, [line(1, { fraction: 0.25, amount: "250.00", netAmount: "250.00" })]);
    expect(rows[0]).toMatchObject({ units: 0.25, partial: true });
    expect(rentDetails(stays, [])).toEqual({ rows: [], total: "0.00" });
  });
});

describe("repricePlan", () => {
  const wanted = [{ key: "D2026-12-08", chargeDate: "2026-12-08", bedId: 2, roomTypeId: 2, fraction: 1 }, { key: "D2026-12-09", chargeDate: "2026-12-09", bedId: 2, roomTypeId: 2, fraction: 1 }];
  const line = (id, periodKey, bedId, roomTypeId, fraction = 1) => ({ id, periodKey, bedId, roomTypeId, fraction });

  it("finds the period of a replacement line through its suffix", () => {
    expect(baseKey("D2026-12-08~2")).toBe("D2026-12-08");
    expect(baseKey("D2026-12-08#80~1")).toBe("D2026-12-08#80");
    expect(baseKey("D2026-12-08")).toBe("D2026-12-08");
  });

  it("keeps a line still in the right bed and room type, and replaces one that is not", () => {
    const plan = repricePlan({ wanted, lines: [line(1, "D2026-12-08", 1, 1), line(2, "D2026-12-09~1", 2, 2)] });
    expect(plan.keep.map((l) => l.id)).toEqual([2]);
    expect(plan.replace.map((r) => [r.line.id, r.wanted.key])).toEqual([[1, "D2026-12-08"]]);
  });

  it("replaces a line whose part of the day changed, and one whose period no longer exists (wanted is null)", () => {
    const plan = repricePlan({ wanted: [{ ...wanted[0], fraction: 0.4 }], lines: [line(1, "D2026-12-08", 2, 2, 1), line(2, "D2026-12-08#80", 2, 2)] });
    expect(plan.replace.map((r) => [r.line.id, r.wanted?.fraction ?? null])).toEqual([[1, 0.4], [2, null]]);
  });
});
