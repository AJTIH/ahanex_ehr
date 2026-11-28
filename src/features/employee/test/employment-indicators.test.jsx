import { describe, expect, it } from "vitest";
import { employmentIndicators, shortDate } from "@/features/employee/components/employment-indicators";
import { TONE, toneOf } from "@/features/employee/components/status-tone";

const TODAY = "2026-11-24";
const contract = { stage: "CONTRACT", categoryName: "Contract", termEnd: "2027-08-23", status: "ACTIVE" };
const probation = (patch = {}) => ({ status: "IN_PROGRESS", startedOn: "2026-08-24", endsOn: "2026-11-24", ...patch });

describe("employmentIndicators", () => {
  it("lists the probation first, then the contract, each with its own countdown", () => {
    const items = employmentIndicators({ term: contract, probation: probation(), today: TODAY });
    expect(items.map((i) => i.key)).toEqual(["probation", "contract"]);
    expect(items[0]).toMatchObject({ label: "On probation", date: "2026-11-24", countdown: { tone: "danger", text: "Ends today" } });
    expect(items[1]).toMatchObject({ label: "In contract", date: "2027-08-23", countdown: { tone: "success", text: "272 days to go" } });
  });

  it("says the probation is over when it is past its end and not confirmed", () => {
    const [item] = employmentIndicators({ term: null, probation: probation({ status: "OVERDUE", endsOn: "2026-11-20" }), today: TODAY });
    expect(item).toMatchObject({ label: "Probation over", countdown: { tone: "danger", text: "4 days overdue" } });
  });

  it("flags nothing for a confirmed probation, a permanent term, a term that ended, or a term with no end", () => {
    expect(employmentIndicators({ term: null, probation: probation({ status: "CONFIRMED" }), today: TODAY })).toEqual([]);
    expect(employmentIndicators({ term: { ...contract, stage: "PERMANENT", termEnd: null }, probation: null, today: TODAY })).toEqual([]);
    expect(employmentIndicators({ term: { ...contract, status: "LEFT" }, probation: null, today: TODAY })).toEqual([]);
    expect(employmentIndicators({ term: { ...contract, termEnd: null }, probation: null, today: TODAY })).toEqual([]);
  });

  it("names a fixed term that is not a contract by its category", () => {
    const [item] = employmentIndicators({ term: { stage: "POST_RETIREMENT", categoryName: "Post-retirement contract", termEnd: "2027-01-10", status: "ACTIVE" }, probation: null, today: TODAY });
    expect(item.label).toBe("Post-retirement contract");
  });

  it("turns red at 7 days or less for a probation, and at 30 or less for a term", () => {
    expect(employmentIndicators({ term: null, probation: probation({ endsOn: "2026-12-01" }), today: TODAY })[0].countdown.tone).toBe("danger");
    expect(employmentIndicators({ term: null, probation: probation({ endsOn: "2026-12-02" }), today: TODAY })[0].countdown.tone).toBe("warning");
    expect(employmentIndicators({ term: { ...contract, termEnd: "2026-12-24" }, probation: null, today: TODAY })[0].countdown.tone).toBe("danger");
    expect(employmentIndicators({ term: { ...contract, termEnd: "2027-02-01" }, probation: null, today: TODAY })[0].countdown.tone).toBe("warning");
  });
});

describe("shortDate", () => {
  it("writes the day the way the chips show it, and nothing for no date", () => {
    expect(shortDate("2027-08-23")).toBe("23 Aug 2027");
    expect(shortDate(null)).toBe("");
  });
});

describe("status tones", () => {
  it("has red, amber and green built from the theme tokens, and falls back to green", () => {
    expect(Object.keys(TONE)).toEqual(["danger", "warning", "success"]);
    expect(toneOf("danger").solid).toContain("bg-destructive");
    expect(toneOf("warning").accent).toContain("border-l-warning");
    expect(toneOf(undefined)).toBe(TONE.success);
    for (const tone of Object.values(TONE)) for (const classes of Object.values(tone)) expect(classes).not.toMatch(/#[0-9a-f]{3,8}/i); // no hard-coded hex
  });
});
