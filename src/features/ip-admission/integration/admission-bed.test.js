import { afterAll, describe, expect, it, vi } from "vitest";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { ipBedService } from "@/features/ip-bed/services/ipBedService";
import { closePool, one } from "../../../../test-support/integration-db.js";
import { admissionInput, createBed, ipActor } from "../../../../test-support/ip-fixtures.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

afterAll(closePool);

const bedStatus = async (id) => (await one("SELECT status FROM beds WHERE id = ?", [id])).status;
const auditCount = async (type, entityId) => Number((await one("SELECT COUNT(*) AS n FROM audit_events WHERE event_type = ? AND entity_id = ?", [type, String(entityId)])).n);

describe("IP admission and bed on MySQL", () => {
  it("admits a patient into a bed: IP number issued, bed occupied, one open allocation, audited", async () => {
    const actor = await ipActor();
    const bedId = await createBed();
    const { id } = await ipAdmissionService.admit(actor, await admissionInput(actor, { bedId }));

    const row = await one("SELECT ip_no, status FROM ip_admissions WHERE id = ?", [id]);
    expect(row.status).toBe("ADMITTED");
    expect(row.ip_no).toMatch(/\d{6}$/);
    expect(await bedStatus(bedId)).toBe("OCCUPIED");
    expect(Number((await one("SELECT COUNT(*) AS n FROM bed_allocations WHERE admission_id = ? AND released_at IS NULL", [id])).n)).toBe(1);
    expect(await auditCount("BED_ALLOCATED", bedId)).toBeGreaterThan(0);
  });

  it("refuses a second standing admission for the same patient and a bed that is taken", async () => {
    const actor = await ipActor();
    const bedId = await createBed();
    const input = await admissionInput(actor, { bedId });
    await ipAdmissionService.admit(actor, input);
    await expect(ipAdmissionService.admit(actor, { ...input, bedId: await createBed() })).rejects.toThrow(/already admitted/);

    // Another patient cannot be admitted into the bed that is taken.
    const second = await admissionInput(actor, { bedId });
    await expect(ipAdmissionService.admit(actor, second)).rejects.toThrow(/not available|occupied/i);
  });

  it("issues distinct IP numbers to concurrent admissions", async () => {
    const actor = await ipActor();
    const inputs = await Promise.all([admissionInput(actor), admissionInput(actor), admissionInput(actor)]);
    const made = await Promise.all(inputs.map((i) => ipAdmissionService.admit(actor, i)));
    const numbers = await Promise.all(made.map(async (m) => (await one("SELECT ip_no FROM ip_admissions WHERE id = ?", [m.id])).ip_no));
    expect(new Set(numbers).size).toBe(3);
  });

  it("transfers a patient: the old bed goes to cleaning, the new one is occupied, history is kept", async () => {
    const actor = await ipActor();
    const [from, to] = [await createBed(), await createBed()];
    const { id } = await ipAdmissionService.admit(actor, await admissionInput(actor, { bedId: from }));
    await ipBedService.transfer(actor, { admissionId: id, bedId: to, reason: "Needs a private room" });

    expect(await bedStatus(from)).toBe("CLEANING");
    expect(await bedStatus(to)).toBe("OCCUPIED");
    const rows = (await one("SELECT COUNT(*) AS n, SUM(released_at IS NULL) AS open FROM bed_allocations WHERE admission_id = ?", [id]));
    expect([Number(rows.n), Number(rows.open)]).toEqual([2, 1]);
  });

  it("cancelling an admission frees its bed and keeps the row", async () => {
    const actor = await ipActor();
    const bedId = await createBed();
    const { id } = await ipAdmissionService.admit(actor, await admissionInput(actor, { bedId }));
    await ipAdmissionService.cancel(actor, id, { reason: "Entered by mistake" });

    expect((await one("SELECT status, cancel_reason FROM ip_admissions WHERE id = ?", [id]))).toEqual({ status: "CANCELLED", cancel_reason: "Entered by mistake" });
    expect(await bedStatus(bedId)).toBe("AVAILABLE");
    expect(Number((await one("SELECT COUNT(*) AS n FROM bed_allocations WHERE admission_id = ? AND released_at IS NULL", [id])).n)).toBe(0);
    await expect(ipAdmissionService.cancel(actor, id, { reason: "Again" })).rejects.toThrow(/already cancelled/);
  });

  it("a user without the admission right cannot admit", async () => {
    const actor = await ipActor("RECEPTIONIST");
    await expect(ipAdmissionService.admit(actor, {})).rejects.toThrow();
  });
});
