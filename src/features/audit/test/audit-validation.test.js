import { describe, expect, it } from "vitest";
import { DEFAULT_RANGE_DAYS, MAX_RANGE_DAYS, auditQuerySchema, resolveWindow, todayInCampus } from "@/features/audit/validations/audit-validation";

// 2026-10-27 10:00 in India (04:30 UTC)
const NOW = new Date("2026-10-27T04:30:00Z");

describe("todayInCampus", () => {
  it("is the calendar date in India, whatever the server's timezone", () => {
    expect(todayInCampus(NOW)).toBe("2026-10-27");
    expect(todayInCampus(new Date("2026-10-26T20:00:00Z"))).toBe("2026-10-27"); // 01:30 the next morning in India
    expect(todayInCampus(new Date("2026-10-26T18:00:00Z"))).toBe("2026-10-26"); // 23:30 in India
  });
});

describe("resolveWindow", () => {
  it("defaults to the last 7 days ending today", () => {
    const w = resolveWindow({}, NOW);
    expect(w).toMatchObject({ from: "2026-10-21", to: "2026-10-27", clamped: false });
    expect(DEFAULT_RANGE_DAYS).toBe(7);
  });

  it("runs from midnight India time at the start to midnight at the end of the last day (end exclusive, UTC)", () => {
    const w = resolveWindow({ from: "2026-10-01", to: "2026-10-02" }, NOW);
    expect(w.start.toISOString()).toBe("2026-09-30T18:30:00.000Z");
    expect(w.end.toISOString()).toBe("2026-10-02T18:30:00.000Z");
  });

  it("swaps a from that is after the to", () => {
    expect(resolveWindow({ from: "2026-10-20", to: "2026-10-10" }, NOW)).toMatchObject({ from: "2026-10-10", to: "2026-10-20" });
  });

  it("pulls a future 'to' back to today", () => {
    expect(resolveWindow({ from: "2026-10-25", to: "2027-01-01" }, NOW)).toMatchObject({ from: "2026-10-25", to: "2026-10-27" });
  });

  it("caps the window at 90 days by moving the start, and says it did", () => {
    const w = resolveWindow({ from: "2025-01-01", to: "2026-10-27" }, NOW);
    expect(MAX_RANGE_DAYS).toBe(90);
    expect(w).toMatchObject({ from: "2026-07-30", to: "2026-10-27", clamped: true });
  });

  it("a window of exactly 90 days is allowed as it is", () => {
    expect(resolveWindow({ from: "2026-07-30", to: "2026-10-27" }, NOW).clamped).toBe(false);
  });
});

describe("auditQuerySchema", () => {
  it("accepts good filters and tidies the text", () => {
    expect(auditQuerySchema.parse({ from: "2026-10-01", actor: "  anu  ", eventType: "LOGIN_FAILED", entityType: "users", q: " role ", page: "2" })).toMatchObject({
      from: "2026-10-01",
      actor: "anu",
      eventType: "LOGIN_FAILED",
      entityType: "users",
      q: "role",
      page: 2,
    });
  });

  it("drops an invalid date, event type or record type instead of failing the page", () => {
    const parsed = auditQuerySchema.parse({ from: "yesterday", to: "2026-13-45", eventType: "login failed; DROP", entityType: "a b" });
    expect(parsed.from).toBeUndefined();
    expect(parsed.to).toBeUndefined();
    expect(parsed.eventType).toBeUndefined();
    expect(parsed.entityType).toBeUndefined();
  });

  it("limits free text and defaults the rest", () => {
    expect(auditQuerySchema.safeParse({ q: "x".repeat(101) }).success).toBe(false);
    expect(auditQuerySchema.safeParse({ actor: "x".repeat(61) }).success).toBe(false);
    expect(auditQuerySchema.parse({})).toMatchObject({ actor: "", q: "", page: 1 });
  });
});
