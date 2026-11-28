import { describe, expect, it } from "vitest";
import { termCountdown } from "@/features/employee/rules/termRules";

const TODAY = "2026-06-01";

describe("termCountdown", () => {
  it("has nothing to say without a term end (permanent staff)", () => {
    expect(termCountdown(null, TODAY)).toBeNull();
  });

  it("is green with more than 90 days left", () => {
    expect(termCountdown("2026-10-04", TODAY)).toEqual({ days: 125, tone: "success", text: "125 days to go" });
  });

  it("is amber from 31 to 90 days and red at 30 or fewer", () => {
    expect(termCountdown("2026-08-30", TODAY)).toMatchObject({ days: 90, tone: "warning" });
    expect(termCountdown("2026-07-02", TODAY)).toMatchObject({ days: 31, tone: "warning" });
    expect(termCountdown("2026-07-01", TODAY)).toMatchObject({ days: 30, tone: "danger" });
  });

  it("says so on the last day, and counts overdue days in red", () => {
    expect(termCountdown("2026-06-01", TODAY)).toMatchObject({ tone: "danger", text: "Ends today" });
    expect(termCountdown("2026-06-02", TODAY).text).toBe("1 day to go");
    expect(termCountdown("2026-05-31", TODAY)).toMatchObject({ tone: "danger", text: "1 day overdue" });
    expect(termCountdown("2026-05-22", TODAY).text).toBe("10 days overdue");
  });
});
