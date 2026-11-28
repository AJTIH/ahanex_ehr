// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DEFAULT_RULE_VALUES } from "@/features/attendance/constants/attendance-rule-constants";
import { RuleExamples, RuleExamplesDialog, safeRules } from "@/features/attendance/components/rule-examples";

const VALUES = { ...DEFAULT_RULE_VALUES };
const rowOf = (key) => document.querySelector(`[data-example="${key}"]`);

describe("safeRules", () => {
  it("keeps valid whole numbers, as numbers", () => {
    expect(safeRules({ ...VALUES, lateGraceDayMinutes: "45", lateGraceMonthMinutes: " 120 ", doubleTapMinutes: 7 })).toMatchObject({ lateGraceDayMinutes: 45, lateGraceMonthMinutes: 120, doubleTapMinutes: 7 });
  });

  it("falls back to the policy value for a blank, a fraction, text or a number out of range, so the panel never breaks while typing", () => {
    const rules = safeRules({ ...VALUES, lateGraceDayMinutes: "", lateGraceMonthMinutes: "abc", earlyToleranceMinutes: "2.5", doubleTapMinutes: "99", windowBeforeMinutes: "-1" });
    expect(rules).toMatchObject({ lateGraceDayMinutes: 30, lateGraceMonthMinutes: 90, earlyToleranceMinutes: 0, doubleTapMinutes: 5, windowBeforeMinutes: 120 });
  });

  it("never gives an impossible pair: a daily grace above the monthly one is cut to it", () => {
    expect(safeRules({ ...VALUES, lateGraceDayMinutes: "100", lateGraceMonthMinutes: "60" })).toMatchObject({ lateGraceDayMinutes: 60, lateGraceMonthMinutes: 60 });
  });

  it("falls back for a missing penalty or treatment", () => {
    expect(safeRules({})).toMatchObject({ latePenalty: "HALF_DAY", earlyPenalty: "HALF_DAY", missedPunchTreatment: "UNAUTHORIZED_ABSENCE" });
  });
});

describe("RuleExamples", () => {
  it("shows the eight worked examples with a status badge and the sentence for each", () => {
    render(<RuleExamples values={VALUES} />);
    expect(document.querySelectorAll("[data-example]")).toHaveLength(8);
    expect(within(rowOf("within-grace")).getByText("Present, late within grace")).toBeTruthy();
    expect(within(rowOf("within-grace")).getByText("Present. Late 10 min, within grace (grace used 70 of 90 this month).")).toBeTruthy();
    expect(within(rowOf("over-day-limit")).getByText("Late without valid reason: 35 min is over the 30-minute daily limit. Half-day deduction.")).toBeTruthy();
    expect(within(rowOf("missed-punch")).getByText("Missed punch")).toBeTruthy();
    expect(within(rowOf("absent")).getByText("Absent: a duty day with no punch.")).toBeTruthy();
    expect(within(rowOf("week-off")).getByText("Week off.")).toBeTruthy();
  });

  it("shows the double tap with both taps in the In column and the one cluster's result", () => {
    render(<RuleExamples values={VALUES} />);
    const row = rowOf("double-tap");
    expect(within(row).getByText("08:58, 09:01")).toBeTruthy();
    expect(within(row).getByText("17:02")).toBeTruthy();
    expect(within(row).getByText("Present.")).toBeTruthy();
  });

  it("recomputes when the values change (a daily limit of 45)", () => {
    const { rerender } = render(<RuleExamples values={VALUES} />);
    expect(screen.getByText(/35 min is over the 30-minute daily limit/)).toBeTruthy();
    rerender(<RuleExamples values={{ ...VALUES, lateGraceDayMinutes: "45" }} />);
    expect(screen.getByText(/50 min is over the 45-minute daily limit/)).toBeTruthy();
    expect(screen.queryByText(/35 min is over the 30-minute daily limit/)).toBeNull();
  });

  it("keeps working with blank numbers (it falls back while someone is typing)", () => {
    render(<RuleExamples values={{ ...VALUES, lateGraceDayMinutes: "", doubleTapMinutes: "" }} />);
    expect(document.querySelectorAll("[data-example]").length).toBeGreaterThanOrEqual(6);
  });

  it("leaves out an example that cannot be shown with the numbers (grace 0)", () => {
    render(<RuleExamples values={{ ...VALUES, lateGraceDayMinutes: "0", lateGraceMonthMinutes: "0" }} />);
    expect(rowOf("within-grace")).toBeNull();
    expect(rowOf("over-month-limit")).toBeNull();
    expect(rowOf("over-day-limit")).toBeTruthy();
  });

  it("mentions the grace used earlier this month where an example needs it", () => {
    render(<RuleExamples values={VALUES} />);
    expect(within(rowOf("within-grace")).getByText("Grace used earlier this month: 60")).toBeTruthy();
    expect(within(rowOf("early-going")).queryByText(/Grace used earlier/)).toBeNull();
  });
});

describe("RuleExamples - Try your own", () => {
  const result = () => screen.getByRole("status");

  it("starts with an example already worked out", () => {
    render(<RuleExamples values={VALUES} />);
    expect(within(result()).getByText("Present. Late 10 min, within grace (grace used 70 of 90 this month).")).toBeTruthy();
  });

  it("shows the sentence for what is typed: an in punch 45 minutes late is late without valid reason", () => {
    render(<RuleExamples values={VALUES} />);
    fireEvent.change(screen.getByLabelText("In punch"), { target: { value: "09:45" } });
    expect(within(result()).getByText("Late without valid reason")).toBeTruthy();
    expect(within(result()).getByText(/45 min is over the 30-minute daily limit/)).toBeTruthy();
  });

  it("a blank out punch is a missed punch, a blank in and out is absent", () => {
    render(<RuleExamples values={VALUES} />);
    fireEvent.change(screen.getByLabelText("Out punch"), { target: { value: "" } });
    expect(within(result()).getByText("Missed punch")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("In punch"), { target: { value: "" } });
    expect(within(result()).getByText("Absent")).toBeTruthy();
  });

  it("the grace used earlier this month changes the answer (85 + 10 minutes is over the month)", () => {
    render(<RuleExamples values={VALUES} />);
    fireEvent.change(screen.getByLabelText("Grace used earlier this month (min)"), { target: { value: "85" } });
    expect(within(result()).getByText(/would take the month's grace to 95 of 90/)).toBeTruthy();
  });

  it("a shift that starts and ends at the same time shows a message, not a status", () => {
    render(<RuleExamples values={VALUES} />);
    fireEvent.change(screen.getByLabelText("Shift ends"), { target: { value: "09:00" } });
    expect(within(result()).getByText("The shift start and end are the same.")).toBeTruthy();
    expect(within(result()).queryByText("Present")).toBeNull();
  });

  it("a blank grace number shows a message", async () => {
    const user = userEvent.setup();
    render(<RuleExamples values={VALUES} />);
    await user.clear(screen.getByLabelText("Grace used earlier this month (min)"));
    expect(within(result()).getByText("Enter the grace used earlier this month as whole minutes.")).toBeTruthy();
  });

  it("a night shift: 18:00 to 08:00, in 18:05, out 07:55, is an early going", () => {
    render(<RuleExamples values={VALUES} />);
    fireEvent.change(screen.getByLabelText("Shift starts"), { target: { value: "18:00" } });
    fireEvent.change(screen.getByLabelText("Shift ends"), { target: { value: "08:00" } });
    fireEvent.change(screen.getByLabelText("In punch"), { target: { value: "18:05" } });
    fireEvent.change(screen.getByLabelText("Out punch"), { target: { value: "07:55" } });
    expect(within(result()).getByText("Early going")).toBeTruthy();
  });
});

describe("RuleExamplesDialog", () => {
  it("opens the worked examples of a saved rule from its own numbers", async () => {
    const user = userEvent.setup();
    render(<RuleExamplesDialog rule={{ ...VALUES, name: "Ward staff", lateGraceDayMinutes: 45 }} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Examples of Ward staff" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Ward staff")).toBeTruthy();
    expect(within(dialog).getByText(/50 min is over the 45-minute daily limit/)).toBeTruthy();
  });
});
