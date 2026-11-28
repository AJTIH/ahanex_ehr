import { describe, expect, it } from "vitest";
import { formatDateTime } from "../format-date-time";

describe("formatDateTime", () => {
  it("formats in campus time (Asia/Kolkata) with fixed wording", () => {
    expect(formatDateTime("2026-10-27T03:30:00Z")).toBe("27 Oct 2026, 9:00 AM");
  });

  it("handles noon, midnight and the date rolling over in IST", () => {
    expect(formatDateTime("2026-10-27T06:30:00Z")).toBe("27 Oct 2026, 12:00 PM");
    expect(formatDateTime("2026-10-27T18:30:00Z")).toBe("28 Oct 2026, 12:00 AM");
    expect(formatDateTime("2026-12-31T20:05:00Z")).toBe("1 Jan 2027, 1:35 AM");
  });

  it("accepts Date objects and returns empty text for invalid input", () => {
    expect(formatDateTime(new Date("2026-10-27T03:30:00Z"))).toBe("27 Oct 2026, 9:00 AM");
    expect(formatDateTime("not a date")).toBe("");
  });
});
