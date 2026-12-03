import { afterAll, describe, expect, it, vi } from "vitest";
import { ipServiceService } from "@/features/ip-service/services/ipServiceService";
import { closePool, one } from "../../../../test-support/integration-db.js";
import { createProcedure, ipActor, standingAdmission } from "../../../../test-support/ip-fixtures.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

afterAll(closePool);

const entry = async (id) => one("SELECT status, amount, discount_amount, net_amount FROM ip_service_entries WHERE id = ?", [id]);
const order = async (id) => (await one("SELECT status FROM ip_service_orders WHERE id = ?", [id])).status;

describe("IP service entry on MySQL", () => {
  it("orders a service, performs it from the order, and reopens the order when the line is cancelled", async () => {
    const actor = await ipActor();
    const admissionId = await standingAdmission(actor);
    const proc = await createProcedure();
    const { id: orderId } = await ipServiceService.order(actor, { admissionId, procedureId: proc.id, quantity: "2" });
    expect(await order(orderId)).toBe("ORDERED");

    const done = await ipServiceService.perform(actor, { admissionId, orderId, procedureId: proc.id, quantity: "2", rate: "500" });
    expect(done.amount).toBe("1000.00");
    expect(await order(orderId)).toBe("PERFORMED");
    await expect(ipServiceService.perform(actor, { admissionId, orderId, procedureId: proc.id, quantity: "1", rate: "500" })).rejects.toThrow(/just handled/);

    await ipServiceService.cancelEntry(actor, done.id, { reason: "Entered twice" });
    expect((await entry(done.id)).status).toBe("CANCELLED");
    expect(await order(orderId)).toBe("ORDERED");
    await expect(ipServiceService.cancelEntry(actor, done.id, { reason: "Again" })).rejects.toThrow(/already cancelled/);
  });

  it("keeps the rate inside the procedure's limits", async () => {
    const actor = await ipActor();
    const admissionId = await standingAdmission(actor);
    const proc = await createProcedure({ rate: "500.00", min: "400.00", max: "600.00" });
    await expect(ipServiceService.perform(actor, { admissionId, procedureId: proc.id, quantity: "1", rate: "700" })).rejects.toThrow(/rate must be between/);
    await expect(ipServiceService.perform(actor, { admissionId, procedureId: proc.id, quantity: "1", rate: "300" })).rejects.toThrow(/rate must be between/);
    expect(Number((await one("SELECT COUNT(*) AS n FROM ip_service_entries WHERE admission_id = ?", [admissionId])).n)).toBe(0);
  });

  it("discounts a line: the net is the amount less the discount, and a discount above the amount is refused", async () => {
    const actor = await ipActor();
    const admissionId = await standingAdmission(actor);
    const proc = await createProcedure();
    const { id } = await ipServiceService.perform(actor, { admissionId, procedureId: proc.id, quantity: "1", rate: "500" });
    await ipServiceService.discount(actor, id, { type: "PERCENT", value: "10", reason: "Staff patient" });
    const row = await entry(id);
    expect([row.amount, row.discount_amount, row.net_amount]).toEqual(["500.00", "50.00", "450.00"]);
    await expect(ipServiceService.discount(actor, id, { type: "AMOUNT", value: "900", reason: "Too much" })).rejects.toThrow(/more than the amount/);
  });

  it("direct entry follows the campus policy", async () => {
    const actor = await ipActor();
    const admissionId = await standingAdmission(actor);
    const proc = await createProcedure();
    await ipServiceService.updateSettings(actor, { allowDirect: false });
    try {
      await expect(ipServiceService.perform(actor, { admissionId, procedureId: proc.id, quantity: "1", rate: "500" })).rejects.toThrow(/doctor's order/);
    } finally {
      await ipServiceService.updateSettings(actor, { allowDirect: true });
    }
    await expect(ipServiceService.perform(actor, { admissionId, procedureId: proc.id, quantity: "1", rate: "500" })).resolves.toBeTruthy();
  });

  it("refuses a service for an admission that is cancelled, and a user without the right", async () => {
    const actor = await ipActor();
    const proc = await createProcedure();
    const receptionist = await ipActor("RECEPTIONIST");
    const admissionId = await standingAdmission(actor);
    await expect(ipServiceService.order(receptionist, { admissionId, procedureId: proc.id, quantity: "1" })).rejects.toThrow();
    const { ipAdmissionService } = await import("@/features/ip-admission/services/ipAdmissionService");
    await ipAdmissionService.cancel(actor, admissionId, { reason: "Entered by mistake" });
    await expect(ipServiceService.perform(actor, { admissionId, procedureId: proc.id, quantity: "1", rate: "500" })).rejects.toThrow(/stands/);
  });
});
