// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { RunsTable } from "@/features/attendance/components/runs-table";

const run = (over = {}) => ({ id: 1, startedAt: "2026-11-25T08:20:00.000Z", finishedAt: "2026-11-25T08:20:03.000Z", status: "OK", trigger: "SCHEDULE", rowsRead: 12, rowsInserted: 12, rowsMatched: 10, rowsUnmatched: 2, rowsBadTime: 0, errorMessage: null, ...over });

describe("RunsTable", () => {
  it("shows when each poll started (India time), how, its result and its counts", () => {
    render(<RunsTable items={[run()]} page={1} pageSize={10} total={1} />);
    expect(screen.getByText("25 Nov, 13:50")).toBeTruthy();
    expect(screen.getByText("Scheduled")).toBeTruthy();
    expect(screen.getByText("OK")).toBeTruthy();
    expect(screen.getAllByText("12")).toHaveLength(2); // read and new
    expect(screen.getByText("10")).toBeTruthy();
  });

  it("shows a failed poll with its short message and a run started by hand as Run now", () => {
    render(<RunsTable items={[run({ id: 2, status: "FAILED", trigger: "MANUAL", errorMessage: "The ZK database could not be read." })]} page={1} pageSize={10} total={1} />);
    expect(screen.getByText("Failed")).toBeTruthy();
    expect(screen.getByText("Run now")).toBeTruthy();
    expect(screen.getByText("The ZK database could not be read.")).toBeTruthy();
  });

  it("says no poll has run yet", () => {
    render(<RunsTable items={[]} page={1} pageSize={10} total={0} />);
    expect(screen.getByText("No poll has run yet.")).toBeTruthy();
  });

  it("pages the polls: the pager says which rows are shown, and Next links to page 2", () => {
    render(<RunsTable items={Array.from({ length: 10 }, (_, i) => run({ id: i + 1 }))} page={1} pageSize={10} total={35} />);
    expect(screen.getByText(/Showing 1–10 of 35 polls/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Next/ }).getAttribute("href")).toBe("/settings/hrm/punch-sync?page=2");
  });
});
