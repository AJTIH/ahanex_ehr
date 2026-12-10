import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { ipBillService } from "@/features/ip-bill/services/ipBillService";
import { ipServiceService } from "@/features/ip-service/services/ipServiceService";
import { closePool, one } from "../../../../test-support/integration-db.js";
import { createProcedure, ipActor, standingAdmission } from "../../../../test-support/ip-fixtures.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

afterAll(closePool);

const count = async (sql, params) => Number((await one(sql, params)).n);
const save = (admissionId, rows, extra = {}) => ({ requestId: randomUUID(), rows, ...extra });
const orderStatus = async (id) => (await one("SELECT status FROM ip_service_orders WHERE id = ?", [id])).status;
const linesOf = (batchId) => count("SELECT COUNT(*) AS n FROM ip_service_entries WHERE batch_id = ?", [batchId]);

describe("IP service entry grid on MySQL", () => {
  it("saves three rows under one numbered entry, one of them from an order that is then performed", async () => {
    const actor = await ipActor();
    const admissionId = await standingAdmission(actor);
    const [a, b, c] = [await createProcedure(), await createProcedure(), await createProcedure()];
    const { id: orderId } = await ipServiceService.order(actor, { admissionId, procedureId: a.id, quantity: "2" });

    const result = await ipServiceService.enterBatch(actor, admissionId, save(admissionId, [
      { orderId, procedureId: a.id, quantity: "2", rate: "500" },
      { procedureId: b.id, quantity: "1", rate: "450" },
      { procedureId: c.id, quantity: "3", rate: "600" },
    ]));

    expect(result.serviceNo).toMatch(/\d{6}$/);
    expect(result.totals).toEqual({ gross: "3250.00", discount: "0.00", net: "3250.00" });
    expect(await linesOf(result.id)).toBe(3);
    expect((await one("SELECT order_id FROM ip_service_entries WHERE batch_id = ? AND procedure_id = ?", [result.id, a.id])).order_id).toBe(orderId);
    expect(await orderStatus(orderId)).toBe("PERFORMED");
    expect(await count("SELECT COUNT(*) AS n FROM audit_events WHERE event_type = 'IP_SERVICE_BATCH_ENTERED' AND entity_id = ?", [String(result.id)])).toBe(1);
  });

  it("a refused row saves nothing at all: no entry, no line, the order still waiting (review focus 1)", async () => {
    const actor = await ipActor();
    const admissionId = await standingAdmission(actor);
    const [a, b] = [await createProcedure(), await createProcedure()];
    const { id: orderId } = await ipServiceService.order(actor, { admissionId, procedureId: a.id, quantity: "1" });

    await expect(ipServiceService.enterBatch(actor, admissionId, save(admissionId, [
      { orderId, procedureId: a.id, quantity: "1", rate: "500" },
      { procedureId: b.id, quantity: "1", rate: "5000" }, // above the procedure's highest rate
    ]))).rejects.toThrow(/^Row 2: .*the rate must be between/);

    expect(await count("SELECT COUNT(*) AS n FROM ip_service_batches WHERE admission_id = ?", [admissionId])).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM ip_service_entries WHERE admission_id = ?", [admissionId])).toBe(0);
    expect(await orderStatus(orderId)).toBe("ORDERED");
  });

  it("an order is fulfilled once: twice in one save is refused, and one performed elsewhere rolls the save back (review focus 2)", async () => {
    const actor = await ipActor();
    const admissionId = await standingAdmission(actor);
    const [a, b] = [await createProcedure(), await createProcedure()];
    const { id: orderId } = await ipServiceService.order(actor, { admissionId, procedureId: a.id, quantity: "1" });

    await expect(ipServiceService.enterBatch(actor, admissionId, save(admissionId, [
      { orderId, procedureId: a.id, quantity: "1", rate: "500" },
      { orderId, procedureId: a.id, quantity: "1", rate: "500" },
    ]))).rejects.toThrow(/Row 2: That order is already in this entry/);

    await ipServiceService.perform(actor, { admissionId, orderId, procedureId: a.id, quantity: "1", rate: "500" }); // someone else got there first
    await expect(ipServiceService.enterBatch(actor, admissionId, save(admissionId, [
      { procedureId: b.id, quantity: "1", rate: "500" },
      { orderId, procedureId: a.id, quantity: "1", rate: "500" },
    ]))).rejects.toThrow(/^Row 2: /);
    expect(await count("SELECT COUNT(*) AS n FROM ip_service_batches WHERE admission_id = ?", [admissionId])).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM ip_service_entries WHERE admission_id = ?", [admissionId])).toBe(1); // only the single entry
  });

  it("stores a discount with the server's amount, net and reason, and billing sees the net (review focus 3)", async () => {
    const actor = await ipActor();
    const admissionId = await standingAdmission(actor);
    const proc = await createProcedure();
    const result = await ipServiceService.enterBatch(actor, admissionId, save(admissionId, [
      { procedureId: proc.id, quantity: "2", rate: "500", discountPercent: "10", discountReason: "Staff patient" },
    ]));
    const row = await one("SELECT amount, discount_amount, discount_reason, net_amount FROM ip_service_entries WHERE batch_id = ?", [result.id]);
    expect([row.amount, row.discount_amount, row.discount_reason, row.net_amount]).toEqual(["1000.00", "100.00", "Staff patient", "900.00"]);
    expect(result.totals).toEqual({ gross: "1000.00", discount: "100.00", net: "900.00" });
    expect((await ipBillService.accountSummary(admissionId)).netPayable).toBe("900.00");
  });

  it("the same request id saves one entry only (review focus 4)", async () => {
    const actor = await ipActor();
    const admissionId = await standingAdmission(actor);
    const proc = await createProcedure();
    const input = save(admissionId, [{ procedureId: proc.id, quantity: "1", rate: "500" }]);
    await ipServiceService.enterBatch(actor, admissionId, input);
    await expect(ipServiceService.enterBatch(actor, admissionId, input)).rejects.toMatchObject({ status: 409 });
    expect(await count("SELECT COUNT(*) AS n FROM ip_service_batches WHERE admission_id = ?", [admissionId])).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM ip_service_entries WHERE admission_id = ?", [admissionId])).toBe(1);
  });

  it("cancelling a line of an entry reopens its order and takes it out of the totals", async () => {
    const actor = await ipActor();
    const admissionId = await standingAdmission(actor);
    const [a, b] = [await createProcedure(), await createProcedure()];
    const { id: orderId } = await ipServiceService.order(actor, { admissionId, procedureId: a.id, quantity: "1" });
    const result = await ipServiceService.enterBatch(actor, admissionId, save(admissionId, [
      { orderId, procedureId: a.id, quantity: "1", rate: "500" },
      { procedureId: b.id, quantity: "1", rate: "400" },
    ]));
    const lineOfOrder = (await one("SELECT id FROM ip_service_entries WHERE batch_id = ? AND order_id = ?", [result.id, orderId])).id;

    await ipServiceService.cancelEntry(actor, lineOfOrder, { reason: "Entered on the wrong patient" });
    expect(await orderStatus(orderId)).toBe("ORDERED");
    const data = await ipServiceService.forAdmission(actor, admissionId);
    expect(data.batches).toHaveLength(1);
    expect(data.batches[0]).toMatchObject({ serviceNo: result.serviceNo, totals: { net: "400.00" } });
    expect(data.earlierLines).toEqual([]);
    expect((await ipBillService.accountSummary(admissionId)).netPayable).toBe("400.00");
  });

  it("the slip returns the entry with its lines and the patient, and the lines of a single entry have no number", async () => {
    const actor = await ipActor();
    const admissionId = await standingAdmission(actor);
    const [a, b] = [await createProcedure(), await createProcedure()];
    const single = await ipServiceService.perform(actor, { admissionId, procedureId: b.id, quantity: "1", rate: "500" });
    const result = await ipServiceService.enterBatch(actor, admissionId, save(admissionId, [{ procedureId: a.id, quantity: "1", rate: "500" }]));

    const slip = await ipServiceService.slip(actor, result.id);
    expect(slip.lines).toHaveLength(1);
    expect(slip.totals.net).toBe("500.00");
    expect(slip.patient.ipNo).toMatch(/^IP/);
    expect((await one("SELECT batch_id FROM ip_service_entries WHERE id = ?", [single.id])).batch_id).toBeNull();
    expect((await ipServiceService.forAdmission(actor, admissionId)).earlierLines.map((l) => l.id)).toEqual([single.id]);
  });
});
