import { describe, expect, it } from "vitest";
import { buildSegments, cycleOn, cyclesOfSegment } from "@/features/leave-balance/rules/cycles";

const TWO_CATEGORIES = [
  { startOn: "2027-03-20", categoryId: 1 },
  { startOn: "2027-09-01", categoryId: 2 },
];

const open = (start) => ({ start, end: null, categoryId: 1, anchor: start, endedBy: null });
const COMMON = { basis: "COMMON_DATE", commonYearEnd: "12-31" };
const SERVICE = { basis: "SERVICE_YEAR", commonYearEnd: "12-31" };

describe("buildSegments", () => {
  it("keeps one segment when a renewal stays in the same category", () => {
    const segments = buildSegments({
      startedOn: "2027-03-20",
      endedOn: null,
      terms: [
        { startOn: "2027-03-20", categoryId: 1 },
        { startOn: "2028-03-20", categoryId: 1 },
      ],
      categoryChangeYear: "RESTART",
    });
    expect(segments).toEqual([
      { start: "2027-03-20", end: null, categoryId: 1, anchor: "2027-03-20", endedBy: null },
    ]);
  });

  it("splits at a category change with RESTART", () => {
    const segments = buildSegments({
      startedOn: "2027-03-20",
      endedOn: null,
      terms: TWO_CATEGORIES,
      categoryChangeYear: "RESTART",
    });
    expect(segments).toEqual([
      { start: "2027-03-20", end: "2027-08-31", categoryId: 1, anchor: "2027-03-20", endedBy: "CATEGORY_CHANGE" },
      { start: "2027-09-01", end: null, categoryId: 2, anchor: "2027-09-01", endedBy: null },
    ]);
  });

  it("keeps one segment anchored on the joining date with CONTINUE", () => {
    const segments = buildSegments({
      startedOn: "2027-03-20",
      endedOn: null,
      terms: TWO_CATEGORIES,
      categoryChangeYear: "CONTINUE",
    });
    expect(segments).toEqual([
      { start: "2027-03-20", end: null, categoryId: 1, anchor: "2027-03-20", endedBy: null },
    ]);
  });

  it("ends the last segment on the employment end date", () => {
    const segments = buildSegments({
      startedOn: "2027-03-20",
      endedOn: "2028-01-31",
      terms: TWO_CATEGORIES,
      categoryChangeYear: "RESTART",
    });
    expect(segments).toHaveLength(2);
    expect(segments[0]).toMatchObject({ end: "2027-08-31", endedBy: "CATEGORY_CHANGE" });
    expect(segments[1]).toMatchObject({ start: "2027-09-01", end: "2028-01-31", endedBy: "EMPLOYMENT_END" });
  });

  it("splits again when the category changes back (it differs from the previous term)", () => {
    const segments = buildSegments({
      startedOn: "2027-01-01",
      endedOn: null,
      terms: [
        { startOn: "2027-01-01", categoryId: 1 },
        { startOn: "2027-06-01", categoryId: 2 },
        { startOn: "2028-01-01", categoryId: 1 },
      ],
      categoryChangeYear: "RESTART",
    });
    expect(segments.map((s) => [s.start, s.end, s.categoryId])).toEqual([
      ["2027-01-01", "2027-05-31", 1],
      ["2027-06-01", "2027-12-31", 2],
      ["2028-01-01", null, 1],
    ]);
  });

  it("returns one open segment without a category when there are no terms", () => {
    expect(buildSegments({ startedOn: "2027-03-20", endedOn: null, terms: [], categoryChangeYear: "RESTART" })).toEqual([
      { start: "2027-03-20", end: null, categoryId: null, anchor: "2027-03-20", endedBy: null },
    ]);
  });
});

describe("cyclesOfSegment - SERVICE_YEAR", () => {
  it("starts each cycle on the service anniversary", () => {
    const cycles = cyclesOfSegment(open("2027-03-20"), { ...SERVICE, upTo: "2029-03-19" });
    expect(cycles).toEqual([
      { start: "2027-03-20", end: "2028-03-19", closedBy: "YEAR_END" },
      { start: "2028-03-20", end: "2029-03-19", closedBy: "YEAR_END" },
    ]);
  });

  it("reports the natural end and YEAR_END for the cycle still running at upTo", () => {
    const cycles = cyclesOfSegment(open("2027-03-20"), { ...SERVICE, upTo: "2028-06-01" });
    expect(cycles).toEqual([
      { start: "2027-03-20", end: "2028-03-19", closedBy: "YEAR_END" },
      { start: "2028-03-20", end: "2029-03-19", closedBy: "YEAR_END" },
    ]);
  });

  it("returns no cycle when upTo is before the segment starts", () => {
    expect(cyclesOfSegment(open("2027-03-20"), { ...SERVICE, upTo: "2027-03-19" })).toEqual([]);
  });

  it("computes every start from the anchor so a 29 February joiner does not drift", () => {
    const cycles = cyclesOfSegment(open("2028-02-29"), { ...SERVICE, upTo: "2032-03-01" });
    expect(cycles.map((c) => [c.start, c.end])).toEqual([
      ["2028-02-29", "2029-02-27"],
      ["2029-02-28", "2030-02-27"],
      ["2030-02-28", "2031-02-27"],
      ["2031-02-28", "2032-02-28"],
      ["2032-02-29", "2033-02-27"],
    ]);
    expect(cycles[4].closedBy).toBe("YEAR_END");
  });

  it("cuts the last cycle at a category change", () => {
    const segment = { start: "2027-03-20", end: "2027-08-31", categoryId: 1, anchor: "2027-03-20", endedBy: "CATEGORY_CHANGE" };
    expect(cyclesOfSegment(segment, { ...SERVICE, upTo: "2030-01-01" })).toEqual([
      { start: "2027-03-20", end: "2027-08-31", closedBy: "CATEGORY_CHANGE" },
    ]);
  });

  it("cuts a later cycle at the employment end", () => {
    const segment = { start: "2027-03-20", end: "2028-06-30", categoryId: 1, anchor: "2027-03-20", endedBy: "EMPLOYMENT_END" };
    expect(cyclesOfSegment(segment, { ...SERVICE, upTo: "2035-01-01" })).toEqual([
      { start: "2027-03-20", end: "2028-03-19", closedBy: "YEAR_END" },
      { start: "2028-03-20", end: "2028-06-30", closedBy: "EMPLOYMENT_END" },
    ]);
  });

  it("starts the new category's first cycle on the term start", () => {
    const segment = { start: "2027-09-01", end: null, categoryId: 2, anchor: "2027-09-01", endedBy: null };
    expect(cyclesOfSegment(segment, { ...SERVICE, upTo: "2027-09-01" })).toEqual([
      { start: "2027-09-01", end: "2028-08-31", closedBy: "YEAR_END" },
    ]);
  });
});

describe("cyclesOfSegment - COMMON_DATE", () => {
  it("ends on each common year-end and starts the next day", () => {
    const cycles = cyclesOfSegment(open("2027-03-20"), { ...COMMON, upTo: "2028-12-31" });
    expect(cycles).toEqual([
      { start: "2027-03-20", end: "2027-12-31", closedBy: "YEAR_END" },
      { start: "2028-01-01", end: "2028-12-31", closedBy: "YEAR_END" },
    ]);
  });

  it("reports the natural end and YEAR_END for the running cycle", () => {
    const cycles = cyclesOfSegment(open("2027-03-20"), { ...COMMON, upTo: "2028-06-30" });
    expect(cycles).toEqual([
      { start: "2027-03-20", end: "2027-12-31", closedBy: "YEAR_END" },
      { start: "2028-01-01", end: "2028-12-31", closedBy: "YEAR_END" },
    ]);
  });

  it("opens the next cycle the day after a year-end that upTo has passed", () => {
    const cycles = cyclesOfSegment(open("2027-03-20"), { ...COMMON, upTo: "2029-01-01" });
    expect(cycles).toHaveLength(3);
    expect(cycles[2]).toEqual({ start: "2029-01-01", end: "2029-12-31", closedBy: "YEAR_END" });
  });

  it("uses the configured common year-end", () => {
    const cycles = cyclesOfSegment(open("2027-09-01"), { basis: "COMMON_DATE", commonYearEnd: "03-31", upTo: "2028-04-01" });
    expect(cycles).toEqual([
      { start: "2027-09-01", end: "2028-03-31", closedBy: "YEAR_END" },
      { start: "2028-04-01", end: "2029-03-31", closedBy: "YEAR_END" },
    ]);
  });

  it("cuts the part-year cycle at a category change", () => {
    const segment = { start: "2027-03-20", end: "2027-08-31", categoryId: 1, anchor: "2027-03-20", endedBy: "CATEGORY_CHANGE" };
    expect(cyclesOfSegment(segment, { ...COMMON, upTo: "2030-01-01" })).toEqual([
      { start: "2027-03-20", end: "2027-08-31", closedBy: "CATEGORY_CHANGE" },
    ]);
  });

  it("reports the segment cut when it falls exactly on a year-end", () => {
    const segment = { start: "2027-03-20", end: "2027-12-31", categoryId: 1, anchor: "2027-03-20", endedBy: "CATEGORY_CHANGE" };
    expect(cyclesOfSegment(segment, { ...COMMON, upTo: "2030-01-01" })).toEqual([
      { start: "2027-03-20", end: "2027-12-31", closedBy: "CATEGORY_CHANGE" },
    ]);
  });

  it("cuts the last cycle at the employment end", () => {
    const segment = { start: "2027-03-20", end: "2028-06-30", categoryId: 1, anchor: "2027-03-20", endedBy: "EMPLOYMENT_END" };
    expect(cyclesOfSegment(segment, { ...COMMON, upTo: "2035-01-01" })).toEqual([
      { start: "2027-03-20", end: "2027-12-31", closedBy: "YEAR_END" },
      { start: "2028-01-01", end: "2028-06-30", closedBy: "EMPLOYMENT_END" },
    ]);
  });
});

describe("closedBy does not depend on upTo", () => {
  it("reports YEAR_END and the natural end for a cycle whose natural end is upTo", () => {
    expect(cyclesOfSegment(open("2027-03-20"), { ...SERVICE, upTo: "2028-03-19" })).toEqual([
      { start: "2027-03-20", end: "2028-03-19", closedBy: "YEAR_END" },
    ]);
    expect(cyclesOfSegment(open("2027-03-20"), { ...COMMON, upTo: "2027-12-31" })).toEqual([
      { start: "2027-03-20", end: "2027-12-31", closedBy: "YEAR_END" },
    ]);
  });

  it("returns the same cycle whether upTo is early or late in it", () => {
    const early = cyclesOfSegment(open("2027-03-20"), { ...SERVICE, upTo: "2027-04-01" });
    const late = cyclesOfSegment(open("2027-03-20"), { ...SERVICE, upTo: "2028-03-18" });
    expect(early).toEqual([{ start: "2027-03-20", end: "2028-03-19", closedBy: "YEAR_END" }]);
    expect(late).toEqual(early);
  });

  it("reports the cut reason for a cut that lies after upTo (a future category change)", () => {
    const segment = { start: "2027-03-20", end: "2027-08-31", categoryId: 1, anchor: "2027-03-20", endedBy: "CATEGORY_CHANGE" };
    expect(cyclesOfSegment(segment, { ...SERVICE, upTo: "2027-05-01" })).toEqual([
      { start: "2027-03-20", end: "2027-08-31", closedBy: "CATEGORY_CHANGE" },
    ]);
    expect(cyclesOfSegment(segment, { ...COMMON, upTo: "2027-05-01" })).toEqual([
      { start: "2027-03-20", end: "2027-08-31", closedBy: "CATEGORY_CHANGE" },
    ]);
  });

  it("cycleOn on a mid-cycle date returns YEAR_END with the natural end", () => {
    const segments = [open("2027-03-20")];
    expect(cycleOn(segments, "2027-06-01", SERVICE)).toEqual({ start: "2027-03-20", end: "2028-03-19", closedBy: "YEAR_END" });
    expect(cycleOn(segments, "2027-06-01", COMMON)).toEqual({ start: "2027-03-20", end: "2027-12-31", closedBy: "YEAR_END" });
  });
});

describe("cyclesOfSegment - guards", () => {
  it("rejects an unknown year basis", () => {
    expect(() => cyclesOfSegment(open("2027-03-20"), { basis: "WEEKLY", commonYearEnd: "12-31", upTo: "2028-01-01" })).toThrow();
  });

  it("rejects an open segment without upTo", () => {
    expect(() => cyclesOfSegment(open("2027-03-20"), { ...COMMON })).toThrow();
  });
});

describe("cycleOn", () => {
  const segments = buildSegments({
    startedOn: "2027-03-20",
    endedOn: null,
    terms: TWO_CATEGORIES,
    categoryChangeYear: "RESTART",
  });

  it("finds the cycle in the segment that contains the date (service year)", () => {
    expect(cycleOn(segments, "2027-05-01", SERVICE)).toEqual({
      start: "2027-03-20",
      end: "2027-08-31",
      closedBy: "CATEGORY_CHANGE",
    });
    expect(cycleOn(segments, "2027-09-01", SERVICE)).toEqual({ start: "2027-09-01", end: "2028-08-31", closedBy: "YEAR_END" });
  });

  it("finds the cycle for a common-date type", () => {
    expect(cycleOn(segments, "2028-02-01", COMMON)).toEqual({ start: "2028-01-01", end: "2028-12-31", closedBy: "YEAR_END" });
    expect(cycleOn(segments, "2027-12-31", COMMON)).toEqual({ start: "2027-09-01", end: "2027-12-31", closedBy: "YEAR_END" });
  });

  it("returns null before the employment starts", () => {
    expect(cycleOn(segments, "2027-03-19", COMMON)).toBeNull();
  });

  it("returns null after the employment ended", () => {
    const ended = buildSegments({
      startedOn: "2027-03-20",
      endedOn: "2028-01-31",
      terms: TWO_CATEGORIES,
      categoryChangeYear: "RESTART",
    });
    expect(cycleOn(ended, "2028-01-31", SERVICE)).toEqual({ start: "2027-09-01", end: "2028-01-31", closedBy: "EMPLOYMENT_END" });
    expect(cycleOn(ended, "2028-02-01", SERVICE)).toBeNull();
  });
});
