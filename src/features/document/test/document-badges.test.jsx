// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { slotOf } from "../../../../test-support/dom.js";
import { CategoryCode, StatusBadge, ValidityBadge, categoryPath, validityOf } from "@/features/document/components/document-badges";

// days_left comes from the database: valid_to minus today at the campus.
const until = (days_left, valid_to = "2026-12-31") => ({ valid_to, days_left });

describe("validityOf", () => {
  it("a document without a valid-to date has no expiry, whatever days_left says", () => {
    expect(validityOf({ valid_to: null, days_left: null })).toEqual({ tone: "quiet", label: "No expiry" });
    expect(validityOf({ valid_to: undefined, days_left: -5 })).toEqual({ tone: "quiet", label: "No expiry" });
    expect(validityOf({})).toEqual({ tone: "quiet", label: "No expiry" });
  });

  it("says how many days ago it expired", () => {
    expect(validityOf(until(-1))).toEqual({ tone: "expired", label: "Expired 1 day ago" });
    expect(validityOf(until(-2))).toEqual({ tone: "expired", label: "Expired 2 days ago" });
    expect(validityOf(until(-400))).toEqual({ tone: "expired", label: "Expired 400 days ago" });
  });

  it("expires today on the last valid day (it is not expired yet)", () => {
    expect(validityOf(until(0))).toEqual({ tone: "soon", label: "Expires today" });
  });

  it("is due soon for the next 30 days", () => {
    expect(validityOf(until(1))).toEqual({ tone: "soon", label: "Expires in 1 day" });
    expect(validityOf(until(7))).toEqual({ tone: "soon", label: "Expires in 7 days" });
    expect(validityOf(until(30))).toEqual({ tone: "soon", label: "Expires in 30 days" });
  });

  it("is simply valid from 31 days on", () => {
    expect(validityOf(until(31))).toEqual({ tone: "ok", label: "Valid for 31 days" });
    expect(validityOf(until(365))).toEqual({ tone: "ok", label: "Valid for 365 days" });
  });

  it("reads days_left when the database sends it as text", () => {
    expect(validityOf(until("-3"))).toEqual({ tone: "expired", label: "Expired 3 days ago" });
    expect(validityOf(until("0"))).toEqual({ tone: "soon", label: "Expires today" });
    expect(validityOf(until("12"))).toEqual({ tone: "soon", label: "Expires in 12 days" });
    expect(validityOf(until("45"))).toEqual({ tone: "ok", label: "Valid for 45 days" });
  });
});

describe("ValidityBadge", () => {
  it("shows no expiry as plain quiet text, not a badge", () => {
    render(<ValidityBadge document={{ valid_to: null }} />);
    const text = screen.getByText("No expiry");
    expect(slotOf(text)).not.toBe("badge");
    expect(text.className).toContain("text-muted-foreground");
  });

  it.each([
    [-3, "Expired 3 days ago", "text-chart-5"],
    [0, "Expires today", "text-chart-3"],
    [12, "Expires in 12 days", "text-chart-3"],
    [90, "Valid for 90 days", "text-chart-2"],
  ])("%i days left reads '%s' in its own tone", (daysLeft, label, tone) => {
    render(<ValidityBadge document={until(daysLeft)} />);
    const badge = screen.getByText(label);
    expect(slotOf(badge)).toBe("badge");
    expect(badge.className).toContain(tone);
  });
});

describe("StatusBadge", () => {
  it.each([
    ["DRAFT", "Draft"],
    ["IN_REVIEW", "In review"],
    ["APPROVED", "Approved"],
  ])("%s reads '%s'", (status, label) => {
    render(<StatusBadge document={{ status, is_archived: 0 }} />);
    expect(screen.getByText(label)).toBeTruthy();
  });

  it("an archived document reads Archived whatever its status, and keeps that status underneath", () => {
    for (const is_archived of [1, "1", true]) {
      const { unmount } = render(<StatusBadge document={{ status: "APPROVED", is_archived }} />);
      expect(screen.getByText("Archived")).toBeTruthy();
      expect(screen.queryByText("Approved")).toBeNull();
      unmount();
    }
  });

  it("a status it does not know is shown as it is", () => {
    render(<StatusBadge document={{ status: "ON_HOLD", is_archived: "0" }} />);
    expect(screen.getByText("ON_HOLD")).toBeTruthy();
  });

  it("only Approved is green", () => {
    const { unmount } = render(<StatusBadge document={{ status: "APPROVED", is_archived: 0 }} />);
    expect(screen.getByText("Approved").className).toContain("text-chart-2");
    unmount();
    render(<StatusBadge document={{ status: "DRAFT", is_archived: 0 }} />);
    expect(screen.getByText("Draft").className).not.toContain("text-chart-2");
  });
});

describe("CategoryCode", () => {
  it("joins the owner's code and the two-digit master category number", () => {
    const { unmount } = render(<CategoryCode document={{ entity_code: "QMT", master_no: 3 }} />);
    expect(screen.getByText("QMT-03")).toBeTruthy();
    unmount();
    render(<CategoryCode document={{ entity_code: "QSSH", master_no: 15 }} />);
    expect(screen.getByText("QSSH-15")).toBeTruthy();
  });

  it("a number above 99 is not cut", () => {
    render(<CategoryCode document={{ entity_code: "RMT", master_no: "120" }} />);
    expect(screen.getByText("RMT-120")).toBeTruthy();
  });

  it("shows the owner's code alone when the category has no number", () => {
    render(<CategoryCode document={{ entity_code: "QMT", master_no: null }} />);
    expect(screen.getByText("QMT")).toBeTruthy();
  });
});

describe("categoryPath", () => {
  it("is master › sub, plus the nested category when there is one", () => {
    expect(categoryPath({ master_name: "Land & Property", sub_name: "Title deeds", nested_name: null })).toBe("Land & Property › Title deeds");
    expect(categoryPath({ master_name: "Vehicles", sub_name: "Insurance", nested_name: "Vehicle insurance policies" })).toBe("Vehicles › Insurance › Vehicle insurance policies");
  });
});
