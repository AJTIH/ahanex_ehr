import { afterAll, describe, expect, it, vi } from "vitest";
import { ipInvestigationService } from "@/features/ip-investigation/services/ipInvestigationService";
import { closePool, one } from "../../../../test-support/integration-db.js";
import { createProcedure, ipActor, standingAdmission } from "../../../../test-support/ip-fixtures.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

afterAll(closePool);

const row = async (id) => one("SELECT status, rate, result_flag FROM ip_investigation_orders WHERE id = ?", [id]);

describe("IP investigation on MySQL", () => {
  it("takes a test from order to reviewed report; it is charged at collection and the audit never holds the result", async () => {
    const actor = await ipActor();
    const admissionId = await standingAdmission(actor);
    const test = await createProcedure({ investigation: true, rate: "300.00", min: "300.00", max: "300.00" });
    const { ids } = await ipInvestigationService.order(actor, { admissionId, procedureIds: [test.id], priority: "ROUTINE" });
    const id = ids[0];
    expect(await row(id)).toMatchObject({ status: "ORDERED", rate: null });

    await expect(ipInvestigationService.enterResult(actor, id, { resultText: "x", flag: "NORMAL" })).rejects.toThrow(/sample is collected/);
    await ipInvestigationService.collect(actor, id, { sampleNote: "Blood" });
    expect(await row(id)).toMatchObject({ status: "COLLECTED", rate: "300.00" });

    await ipInvestigationService.enterResult(actor, id, { resultText: "SECRET-RESULT-TEXT Hb 11", flag: "ABNORMAL" });
    await ipInvestigationService.approve(actor, id);
    await ipInvestigationService.review(actor, id, { note: "Seen" });
    expect((await row(id)).status).toBe("APPROVED");
    await expect(ipInvestigationService.review(actor, id, {})).rejects.toThrow(/not reviewed yet/);
    await expect(ipInvestigationService.cancel(actor, id, { reason: "Too late" })).rejects.toThrow(/before its result/);

    const leaks = await one("SELECT COUNT(*) AS n FROM audit_events WHERE entity_id = ? AND event_type LIKE 'IP_INVESTIGATION%' AND (new_values LIKE '%SECRET-RESULT-TEXT%' OR old_values LIKE '%SECRET-RESULT-TEXT%')", [id]);
    expect(Number(leaks.n)).toBe(0);
    expect(Number((await one("SELECT COUNT(*) AS n FROM audit_events WHERE entity_id = ? AND event_type LIKE 'IP_INVESTIGATION%'", [id])).n)).toBeGreaterThanOrEqual(5);
  });

  it("refuses a procedure that is not in an investigation group, and cancels an ordered test with its reason", async () => {
    const actor = await ipActor();
    const admissionId = await standingAdmission(actor);
    const plain = await createProcedure();
    await expect(ipInvestigationService.order(actor, { admissionId, procedureIds: [plain.id], priority: "ROUTINE" })).rejects.toThrow(/not an investigation/);

    const test = await createProcedure({ investigation: true });
    const { ids } = await ipInvestigationService.order(actor, { admissionId, procedureIds: [test.id], priority: "URGENT" });
    await ipInvestigationService.cancel(actor, ids[0], { reason: "Not needed" });
    expect((await row(ids[0])).status).toBe("CANCELLED");
    await expect(ipInvestigationService.collect(actor, ids[0], {})).rejects.toThrow(/waiting/);
  });

  it("collects a test once even when two people click together", async () => {
    const actor = await ipActor();
    const admissionId = await standingAdmission(actor);
    const test = await createProcedure({ investigation: true });
    const { ids } = await ipInvestigationService.order(actor, { admissionId, procedureIds: [test.id], priority: "ROUTINE" });
    const results = await Promise.allSettled([ipInvestigationService.collect(actor, ids[0], {}), ipInvestigationService.collect(actor, ids[0], {})]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(Number((await one("SELECT COUNT(*) AS n FROM audit_events WHERE entity_id = ? AND event_type = 'IP_INVESTIGATION_COLLECTED'", [ids[0]])).n)).toBe(1);
  });

  it("a user without the order right cannot order", async () => {
    const actor = await ipActor();
    const admissionId = await standingAdmission(actor);
    const test = await createProcedure({ investigation: true });
    await expect(ipInvestigationService.order(await ipActor("RECEPTIONIST"), { admissionId, procedureIds: [test.id], priority: "ROUTINE" })).rejects.toThrow();
  });
});
