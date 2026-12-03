import { afterAll, describe, expect, it, vi } from "vitest";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { ipReportService } from "@/features/ip-report/services/ipReportService";
import { closePool, one } from "../../../../test-support/integration-db.js";
import { admissionInput, createBed, ipActor } from "../../../../test-support/ip-fixtures.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

afterAll(closePool);

describe("IP reports on MySQL", () => {
  it("runs every report against real SQL, including the recursive census", async () => {
    const actor = await ipActor();
    const bedId = await createBed("ICU");
    await ipAdmissionService.admit(actor, await admissionInput(actor, { bedId }));

    const occupancy = await ipReportService.run(actor, "occupancy");
    const icu = occupancy.rows.find((r) => r.category === "ICU");
    expect(Number(icu.occupied)).toBeGreaterThanOrEqual(1);

    for (const key of ["census", "revenue", "statistics"]) {
      const result = await ipReportService.run(actor, key, {});
      expect(Array.isArray(result.rows)).toBe(true);
    }
    const stats = await ipReportService.run(actor, "statistics", {});
    expect(Number(stats.totals.admissions)).toBeGreaterThanOrEqual(1);
    expect((await ipReportService.snapshot(actor))).toBeTruthy();
  });

  it("refuses a range of more than a year and audits a CSV export", async () => {
    const actor = await ipActor();
    await expect(ipReportService.run(actor, "census", { from: "2020-01-01", to: "2026-01-01" })).rejects.toThrow();
    const file = await ipReportService.exportCsv(actor, "occupancy", {});
    expect(file.filename).toMatch(/\.csv$/);
    expect(Number((await one("SELECT COUNT(*) AS n FROM audit_events WHERE event_type = 'IP_REPORT_EXPORTED' AND actor_user_id = ?", [actor.id])).n)).toBe(1);
  });

  it("a user without the report right cannot read or export", async () => {
    const actor = await ipActor("RECEPTIONIST");
    await expect(ipReportService.run(actor, "occupancy")).rejects.toThrow();
    await expect(ipReportService.exportCsv(actor, "occupancy")).rejects.toThrow();
  });
});
