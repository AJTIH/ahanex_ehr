import { afterAll, describe, expect, it, vi } from "vitest";
import { ipMedicineService } from "@/features/ip-medicine/services/ipMedicineService";
import { closePool, one } from "../../../../test-support/integration-db.js";
import { createStockedItem, ipActor, standingAdmission, tomorrowInClinic } from "../../../../test-support/ip-fixtures.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

afterAll(closePool);

// The batch's quantity across every store (the fixture stocks it in the Main store, which the IP medicines module draws from).
const onHand = async (batchId) => Number((await one("SELECT COALESCE(SUM(qty_on_hand), 0) AS q FROM department_stock WHERE batch_id = ?", [batchId])).q);
const orderInput = (admissionId, itemId, extra = {}) => ({ admissionId, itemId, dose: "500 mg", route: "ORAL", frequency: "1-0-1", timesPerDay: "2", unitsPerDose: "1", durationDays: "2", startDate: tomorrowInClinic(), timing: "AFTER", ...extra });

describe("IP medicine on MySQL", () => {
  it("orders a medicine: the doses of the course are scheduled, and stopping cancels the ones not given", async () => {
    const actor = await ipActor();
    const admissionId = await standingAdmission(actor);
    const { itemId } = await createStockedItem();
    const { id, doses } = await ipMedicineService.order(actor, orderInput(admissionId, itemId));
    expect(doses).toBe(4);
    expect(Number((await one("SELECT COUNT(*) AS n FROM ip_medicine_doses WHERE order_id = ? AND status = 'PENDING'", [id])).n)).toBe(4);

    const first = await one("SELECT id FROM ip_medicine_doses WHERE order_id = ? ORDER BY scheduled_at LIMIT 1", [id]);
    await ipMedicineService.administer(actor, first.id, { status: "GIVEN", givenDose: "500 mg" });
    await expect(ipMedicineService.administer(actor, first.id, { status: "GIVEN" })).rejects.toThrow();

    await ipMedicineService.stop(actor, id, { reason: "Allergy" });
    expect((await one("SELECT status FROM ip_medicine_orders WHERE id = ?", [id])).status).toBe("STOPPED");
    expect(Number((await one("SELECT COUNT(*) AS n FROM ip_medicine_doses WHERE order_id = ? AND status = 'CANCELLED'", [id])).n)).toBe(3);
    expect(Number((await one("SELECT COUNT(*) AS n FROM ip_medicine_doses WHERE order_id = ? AND status = 'GIVEN'", [id])).n)).toBe(1);
    await expect(ipMedicineService.stop(actor, id, { reason: "Again" })).rejects.toThrow(/already stopped/);
  });

  it("issues first-expiry-first from the batches, takes stock down with a ledger row, and charges what was kept", async () => {
    const actor = await ipActor();
    const admissionId = await standingAdmission(actor);
    const { itemId, batchId } = await createStockedItem({ quantity: 10, mrp: "5.00" });
    const { id: orderId } = await ipMedicineService.order(actor, orderInput(admissionId, itemId)); // 2 a day x 2 days = 4 units

    await expect(ipMedicineService.issue(actor, { admissionId, orderId, quantity: "5" })).rejects.toThrow(/4 in all/);
    const issued = await ipMedicineService.issue(actor, { admissionId, orderId, quantity: "4" });
    expect(issued.issueIds).toHaveLength(1);
    expect(await onHand(batchId)).toBe(6);
    expect(Number((await one("SELECT COUNT(*) AS n FROM stock_ledger WHERE batch_id = ? AND movement_type = 'IP_ISSUE' AND quantity = -4", [batchId])).n)).toBe(1);

    await expect(ipMedicineService.returnIssue(actor, issued.issueIds[0], { quantity: "9", reason: "Too many" })).rejects.toThrow(/Only 4/);
    await ipMedicineService.returnIssue(actor, issued.issueIds[0], { quantity: "1", reason: "Not needed" });
    expect(await onHand(batchId)).toBe(7);
    const view = await ipMedicineService.forAdmission(actor, admissionId);
    expect(view.charge).toBe("15.00"); // (4 - 1) x 5.00
  });

  it("a medicine billed directly cannot take more than the stock holds", async () => {
    const actor = await ipActor();
    const admissionId = await standingAdmission(actor);
    const { itemId, batchId } = await createStockedItem({ quantity: 3 });
    await expect(ipMedicineService.issue(actor, { admissionId, itemId, quantity: "4", remarks: "Seizure" })).rejects.toThrow(/only 3/);
    expect(await onHand(batchId)).toBe(3);
    await ipMedicineService.issue(actor, { admissionId, itemId, quantity: "3", remarks: "Seizure" });
    expect(await onHand(batchId)).toBe(0);
    expect((await one("SELECT kind FROM ip_medicine_issues WHERE admission_id = ?", [admissionId])).kind).toBe("EMERGENCY");
  });

  it("two issues at the same moment never take the stock below zero", async () => {
    const actor = await ipActor();
    const admissionId = await standingAdmission(actor);
    const { itemId, batchId } = await createStockedItem({ quantity: 5 });
    const results = await Promise.allSettled([
      ipMedicineService.issue(actor, { admissionId, itemId, quantity: "4", remarks: "Emergency A" }),
      ipMedicineService.issue(actor, { admissionId, itemId, quantity: "4", remarks: "Emergency B" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await onHand(batchId)).toBe(1);
  });

  it("gives an as-needed dose, and a user without the order right cannot order", async () => {
    const actor = await ipActor();
    const admissionId = await standingAdmission(actor);
    const { itemId } = await createStockedItem();
    const { id } = await ipMedicineService.order(actor, orderInput(admissionId, itemId, { timesPerDay: "" }));
    await ipMedicineService.giveAsNeeded(actor, id, { givenDose: "500 mg" });
    expect(Number((await one("SELECT COUNT(*) AS n FROM ip_medicine_doses WHERE order_id = ? AND status = 'GIVEN'", [id])).n)).toBe(1);
    await expect(ipMedicineService.order(await ipActor("RECEPTIONIST"), orderInput(admissionId, itemId))).rejects.toThrow();
  });
});
