// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DEFAULT_RULE_VALUES } from "@/features/attendance/constants/attendance-rule-constants";
import { AttendanceRulesTable } from "@/features/attendance/components/attendance-rules-table";

const rule = (over = {}) => ({ id: 1, code: "DEFAULT", name: "Default (all organizations)", organizationId: null, organizationName: null, ...DEFAULT_RULE_VALUES, isActive: true, updatedToken: "t", ...over });
const ITEMS = [rule(), rule({ id: 9, code: "WARD", name: "Ward staff", organizationId: 3, organizationName: "Hospital", lateGraceDayMinutes: 20, lateGraceMonthMinutes: 60, latePenalty: "NONE", earlyToleranceMinutes: 10, missedPunchTreatment: "FLAG_ONLY", isActive: false })];

describe("AttendanceRulesTable", () => {
  it("lists each rule with its scope, grace, what a late and an early going cost, and the status", () => {
    render(<AttendanceRulesTable items={ITEMS} canManage />);
    const dflt = screen.getByRole("row", { name: /DEFAULT/ });
    expect(within(dflt).getByText("All organizations")).toBeTruthy();
    expect(within(dflt).getByText("30 / 90 min")).toBeTruthy();
    expect(within(dflt).getAllByText("Half a day")).toHaveLength(2);
    expect(within(dflt).getByText("Unauthorised absence unless regularised")).toBeTruthy();
    expect(within(dflt).getByText("Active")).toBeTruthy();
    const ward = screen.getByRole("row", { name: /WARD/ });
    expect(within(ward).getByText("Hospital")).toBeTruthy();
    expect(within(ward).getByText("20 / 60 min")).toBeTruthy();
    expect(within(ward).getByText("Nothing")).toBeTruthy();
    expect(within(ward).getByText("Half a day (after 10 min)")).toBeTruthy();
    expect(within(ward).getByText("Only flagged")).toBeTruthy();
    expect(within(ward).getByText("Inactive")).toBeTruthy();
  });

  it("each row links to its edit page; without the Edit right the link says View", () => {
    const { unmount } = render(<AttendanceRulesTable items={ITEMS} canManage />);
    expect(screen.getByRole("link", { name: "Edit Ward staff" }).getAttribute("href")).toBe("/settings/hrm/attendance-rules/9/edit");
    unmount();
    render(<AttendanceRulesTable items={ITEMS} canManage={false} />);
    expect(screen.getByRole("link", { name: "View Ward staff" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Edit/ })).toBeNull();
  });

  it("the eye opens that row's worked examples, worked out with its own numbers", async () => {
    const user = userEvent.setup();
    render(<AttendanceRulesTable items={ITEMS} canManage />);
    await user.click(screen.getByRole("button", { name: "Examples of Ward staff" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/25 min is over the 20-minute daily limit/)).toBeTruthy();
  });

  it("says when there are no rules", () => {
    render(<AttendanceRulesTable items={[]} canManage />);
    expect(screen.getByText("No attendance rules yet.")).toBeTruthy();
  });
});
