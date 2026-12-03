import { afterAll, describe, expect, it, vi } from "vitest";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { ipBillService } from "@/features/ip-bill/services/ipBillService";
import { ipDischargeService } from "@/features/ip-discharge/services/ipDischargeService";
import { closePool, one } from "../../../../test-support/integration-db.js";
import { admissionInput, createBed, createTariff, ipActor } from "../../../../test-support/ip-fixtures.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

afterAll(closePool);

const SUMMARY = { finalDiagnosis: "Viral fever", hospitalCourse: "Settled with fluids.", conditionAtDischarge: "Stable", followUp: "Review in 5 days" };
const count = async (sql, params) => Number((await one(sql, params)).n);

async function admitInBed(actor) {
  const bedId = await createBed("GENERAL");
  const { id } = await ipAdmissionService.admit(actor, await admissionInput(actor, { bedId }));
  return { id, bedId };
}

describe("IP billing and discharge on MySQL", () => {
  it("takes the patient from admission to discharge: final bill, clearances, bed released, one transaction", async () => {
    const actor = await ipActor();
    await createTariff(actor, "GENERAL", "1000.00");
    const { id, bedId } = await admitInBed(actor);
    await ipBillService.receive(actor, id, { type: "ADVANCE", amount: "5000", mode: "CASH" });

    await ipDischargeService.initiate(actor, { admissionId: id, type: "NORMAL" });
    await expect(ipDischargeService.approve(actor, id)).rejects.toThrow(/Write the discharge summary/);
    await ipDischargeService.saveSummary(actor, id, SUMMARY);
    await ipDischargeService.approve(actor, id);

    await expect(ipDischargeService.complete(actor, id, {})).rejects.toThrow(); // clearances and final bill still missing
    expect((await one("SELECT status FROM ip_admissions WHERE id = ?", [id])).status).toBe("ADMITTED");

    await ipDischargeService.makeFinalBill(actor, id);
    for (const kind of ["NURSING", "PHARMACY"]) await ipDischargeService.clear(actor, id, { kind });
    await expect(ipDischargeService.clear(actor, id, { kind: "BILLING" })).rejects.toThrow(/Billing cannot be cleared/); // advance not yet settled
    await ipBillService.refund(actor, id, { source: "ADVANCE", amount: "4000", mode: "CASH", reason: "Excess advance returned" });
    await ipDischargeService.makeFinalBill(actor, id);
    await ipDischargeService.clear(actor, id, { kind: "BILLING" });
    await ipDischargeService.complete(actor, id, {});

    expect((await one("SELECT status FROM ip_admissions WHERE id = ?", [id])).status).toBe("DISCHARGED");
    expect((await one("SELECT status FROM ip_discharges WHERE admission_id = ?", [id])).status).toBe("COMPLETED");
    expect(await count("SELECT COUNT(*) AS n FROM bed_allocations WHERE admission_id = ? AND released_at IS NULL", [id])).toBe(0);
    expect((await one("SELECT status FROM beds WHERE id = ?", [bedId])).status).not.toBe("OCCUPIED");
    expect(await count("SELECT COUNT(*) AS n FROM ip_interim_bills WHERE admission_id = ? AND bill_type = 'FINAL'", [id])).toBeGreaterThan(0);
    expect(await count("SELECT COUNT(*) AS n FROM audit_events WHERE event_type = 'ADMISSION_DISCHARGED' AND entity_id = ?", [String(id)])).toBe(1);
    await expect(ipDischargeService.complete(actor, id, {})).rejects.toThrow();
  });

  it("allows one live discharge per admission and lets a cancelled one be started again", async () => {
    const actor = await ipActor();
    const { id } = await admitInBed(actor);
    await ipDischargeService.initiate(actor, { admissionId: id, type: "NORMAL" });
    await expect(ipDischargeService.initiate(actor, { admissionId: id, type: "NORMAL" })).rejects.toThrow(/already under way/);

    await ipDischargeService.cancel(actor, id, { reason: "Patient stays another day" });
    await ipDischargeService.initiate(actor, { admissionId: id, type: "DOR" });
    expect(await count("SELECT COUNT(*) AS n FROM ip_discharges WHERE admission_id = ?", [id])).toBe(2);
    expect(await count("SELECT COUNT(*) AS n FROM ip_discharges WHERE admission_id = ? AND status <> 'CANCELLED'", [id])).toBe(1);
  });

  it("a locked summary cannot be changed after approval", async () => {
    const actor = await ipActor();
    const { id } = await admitInBed(actor);
    await ipDischargeService.initiate(actor, { admissionId: id, type: "NORMAL" });
    await ipDischargeService.saveSummary(actor, id, SUMMARY);
    await ipDischargeService.approve(actor, id);
    await expect(ipDischargeService.saveSummary(actor, id, { ...SUMMARY, finalDiagnosis: "Changed" })).rejects.toThrow(/cannot be changed/);
  });

  it("an override completes a discharge with open clearances only with the right and a reason", async () => {
    const admin = await ipActor();
    const { id } = await admitInBed(admin);
    await ipDischargeService.initiate(admin, { admissionId: id, type: "LAMA" });
    await ipDischargeService.saveSummary(admin, id, SUMMARY);
    await ipDischargeService.approve(admin, id);
    const clerk = await ipActor("RECEPTIONIST");
    await expect(ipDischargeService.complete(clerk, id, { overrideReason: "Patient left" })).rejects.toThrow();
  });
});
