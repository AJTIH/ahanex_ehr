import { describe, expect, it } from "vitest";
import { addonDays, amountOf, chargePeriods, discountOf, resolveRate } from "../rules/rent-rules.js";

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
