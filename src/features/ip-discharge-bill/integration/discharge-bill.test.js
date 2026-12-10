import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { ipBillService } from "@/features/ip-bill/services/ipBillService";
import { ipDischargeService } from "@/features/ip-discharge/services/ipDischargeService";
import { ipDischargeBillService } from "@/features/ip-discharge-bill/services/ipDischargeBillService";
import { ipServiceService } from "@/features/ip-service/services/ipServiceService";
import { closePool, one } from "../../../../test-support/integration-db.js";
import { admissionInput, createBed, createDoctor, createProcedure, createStockedItem, createTariff, ipActor } from "../../../../test-support/ip-fixtures.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

afterAll(closePool);

const SUMMARY = { finalDiagnosis: "Viral fever", hospitalCourse: "Settled with fluids.", conditionAtDischarge: "Stable", followUp: "Review in 5 days" };
const count = async (sql, params) => Number((await one(sql, params)).n);
const insert = async (sql, params) => Number((await db.execute(sql, params))[0].insertId);
const paise = (text) => Math.round(Number(text) * 100);
const money = (p) => `${Math.floor(p / 100)}.${String(p % 100).padStart(2, "0")}`;

// An admitted patient in a bed with a rent tariff, a service, a collected test and a medicine with a return, today. Room rent is not yet worked out.
async function stay() {
  const actor = await ipActor();
  await createTariff(actor, "GENERAL", "1000.00");
  const bedId = await createBed("GENERAL");
  const { id } = await ipAdmissionService.admit(actor, await admissionInput(actor, { bedId }));
  const { ip_no: ipNo } = await one("SELECT ip_no FROM ip_admissions WHERE id = ?", [id]);
  const campus = actor.activeCampusId;
  const now = new Date();

  const svc = await createProcedure();
  const svcRow = await one("SELECT pc.name AS category, p.code, p.name FROM procedures p JOIN procedure_categories pc ON pc.id = p.category_id WHERE p.id = ?", [svc.id]);
  await db.execute("INSERT INTO ip_service_entries (campus_id, admission_id, performed_at, procedure_id, procedure_code, procedure_name, group_name, category_name, quantity, rate, amount, discount_amount, net_amount, status, created_by) VALUES (?, ?, ?, ?, ?, ?, 'Group', ?, 1, 500, 500, 50, 450, 'ACTIVE', ?)", [campus, id, now, svc.id, svcRow.code, svcRow.name, svcRow.category, actor.id]);

  const inv = await createProcedure({ investigation: true });
  const invRow = await one("SELECT code, name FROM procedures WHERE id = ?", [inv.id]);
  await db.execute("INSERT INTO ip_investigation_orders (campus_id, admission_id, procedure_id, procedure_code, procedure_name, group_name, status, ordered_by, collected_at, rate) VALUES (?, ?, ?, ?, ?, 'Laboratory', 'COLLECTED', ?, ?, 150)", [campus, id, inv.id, invRow.code, invRow.name, actor.id, now]);

  const { itemId, batchId } = await createStockedItem({ quantity: 100 });
  const issueId = await insert("INSERT INTO ip_medicine_issues (campus_id, admission_id, order_id, kind, item_id, batch_id, item_code, item_name, batch_no, quantity, returned_qty, rate, issued_at, issued_by) VALUES (?, ?, NULL, 'EMERGENCY', ?, ?, 'M1', 'Paracetamol', 'B1', 10, 4, 5, ?, ?)", [campus, id, itemId, batchId, now, actor.id]);
  await db.execute("INSERT INTO ip_medicine_returns (campus_id, issue_id, quantity, reason, returned_at, returned_by) VALUES (?, ?, 4, 'Not needed', ?, ?)", [campus, issueId, now, actor.id]);
  return { actor, id, ipNo, bedId };
}

// The discharge entry made and the screen read, after the room rent has been recorded (a first save with a stale figure records it and is refused).
async function ready() {
  const s = await stay();
  await ipDischargeService.initiate(s.actor, { admissionId: s.id, type: "NORMAL" });
  const before = await ipDischargeBillService.byNumber(s.actor, s.ipNo);
  await expect(ipDischargeBillService.save(s.actor, s.id, { requestId: randomUUID(), expectedNet: before.account.charges })).rejects.toMatchObject({ code: "IP_CHARGES_CHANGED" });
  return { ...s, screen: await ipDischargeBillService.byNumber(s.actor, s.ipNo) };
}
const save = (s, extra = {}, requestId = randomUUID()) => ipDischargeBillService.save(s.actor, s.id, { requestId, expectedNet: s.screen.account.charges, ...extra });
const finalBills = (id) => count("SELECT COUNT(*) AS n FROM ip_interim_bills WHERE admission_id = ? AND bill_type = 'FINAL'", [id]);
const ledger = (id, type) => count("SELECT COUNT(*) AS n FROM ip_account_entries WHERE admission_id = ? AND entry_type = ? AND status = 'ACTIVE'", [id, type]);

describe("Discharge billing on MySQL", () => {
  it("shows the stay by category equal to the account, then settles it and lets the discharge complete (review focus 1)", async () => {
    const s = await ready();
    const { categories, totals, account } = s.screen;
    expect(s.screen.state).toBe("OPEN");
    expect(categories.length).toBeGreaterThanOrEqual(4); // room rent, a service, a test, a medicine
    expect(paise(totals.net)).toBe(paise(account.charges));
    expect(paise(totals.gross)).toBe(paise(account.gross));

    await ipBillService.receive(s.actor, s.id, { type: "DEPOSIT", amount: "200", mode: "CASH" });
    const payable = paise(account.charges) - 10000 - 20000;
    const done = await save(s, { discount: { amount: "100", reason: "Staff" }, useDeposit: "200", payment: { amount: money(payable), mode: "CASH" } });
    expect(done).toMatchObject({ balance: "0.00" });
    expect(done.receiptEntryId).toBeTruthy();
    expect([await ledger(s.id, "DISCOUNT"), await ledger(s.id, "DEPOSIT_ADJUST"), await ledger(s.id, "PAYMENT"), await finalBills(s.id)]).toEqual([1, 1, 1, 1]);

    const lines = (await db.execute("SELECT amount, gross_amount, discount_amount FROM ip_interim_bill_lines WHERE bill_id = ?", [done.billId]))[0];
    expect(lines.length).toBe(categories.length);
    expect(lines.every((l) => l.gross_amount !== null && l.discount_amount !== null)).toBe(true);
    expect(lines.reduce((t, l) => t + paise(l.amount), 0)).toBe(paise(account.charges));

    await ipDischargeService.saveSummary(s.actor, s.id, SUMMARY);
    await ipDischargeService.approve(s.actor, s.id);
    for (const kind of ["NURSING", "PHARMACY", "BILLING"]) await ipDischargeService.clear(s.actor, s.id, { kind });
    await ipDischargeService.complete(s.actor, s.id, {});
    const closed = await ipDischargeBillService.byNumber(s.actor, s.ipNo);
    expect(closed.state).toBe("CLOSED");
    expect(closed.rights.save).toBe(false);
    expect(closed.bills.length).toBe(1);
    await expect(save(s)).rejects.toThrow(/already been discharged/);
  });

  it("a refused payment leaves no discount, no deposit adjustment and no bill (review focus 2)", async () => {
    const s = await ready();
    await ipBillService.receive(s.actor, s.id, { type: "DEPOSIT", amount: "200", mode: "CASH" });
    const tooMuch = money(paise(s.screen.account.charges) + 100);
    await expect(save(s, { discount: { amount: "10", reason: "Staff" }, useDeposit: "200", payment: { amount: tooMuch, mode: "CASH" } })).rejects.toMatchObject({ code: "IP_PAYMENT_TOO_MUCH" });
    expect([await ledger(s.id, "DISCOUNT"), await ledger(s.id, "DEPOSIT_ADJUST"), await ledger(s.id, "PAYMENT"), await finalBills(s.id)]).toEqual([0, 0, 0, 0]);
  });

  it("a charge added after the screen was loaded refuses the save (review focus 3)", async () => {
    const s = await ready();
    await ipServiceService.enterVisit(s.actor, s.id, { requestId: randomUUID(), directFee: "REVISIT", doctorId: await createDoctor(), rate: "350" });
    await expect(save(s, { payment: { amount: "10", mode: "CASH" } })).rejects.toMatchObject({ code: "IP_CHARGES_CHANGED", status: 409 });
    expect([await ledger(s.id, "PAYMENT"), await finalBills(s.id)]).toEqual([0, 0]);
    const fresh = await ipDischargeBillService.byNumber(s.actor, s.ipNo);
    expect(paise(fresh.account.charges)).toBe(paise(s.screen.account.charges) + 35000);
    await save({ ...s, screen: fresh }); // with the new figure it saves
    expect(await finalBills(s.id)).toBe(1);
  });

  it("a double click makes one bill and one payment (review focus 4)", async () => {
    const s = await ready();
    const requestId = randomUUID();
    const payment = { amount: "100", mode: "CASH" };
    await save(s, { payment }, requestId);
    await expect(save(s, { payment }, requestId)).rejects.toMatchObject({ code: "IP_BILL_ALREADY_SAVED" });
    expect([await ledger(s.id, "PAYMENT"), await finalBills(s.id)]).toEqual([1, 1]);
  });

  it("a cancelled discharge entry closes the screen; an advance above the charges shows a credit and takes no payment (review focus 5)", async () => {
    const s = await ready();
    await ipBillService.receive(s.actor, s.id, { type: "ADVANCE", amount: "100000", mode: "CASH" });
    const credit = await ipDischargeBillService.byNumber(s.actor, s.ipNo);
    expect(paise(credit.account.refundable)).toBeGreaterThan(0);
    await expect(save({ ...s, screen: credit }, { payment: { amount: "10", mode: "CASH" } })).rejects.toMatchObject({ code: "IP_PAYMENT_TOO_MUCH" });
    const done = await save({ ...s, screen: credit });
    expect(Number(done.balance)).toBeLessThan(0);

    await ipDischargeService.cancel(s.actor, s.id, { reason: "Patient stays another day" });
    expect((await ipDischargeBillService.byNumber(s.actor, s.ipNo)).state).toBe("NO_ENTRY");
    await expect(save({ ...s, screen: credit })).rejects.toThrow(/discharge entry first/);
  });

  it("a final bill made from Discharge entry has the same category lines", async () => {
    const s = await ready();
    const made = await ipDischargeService.makeFinalBill(s.actor, s.id);
    const lines = (await db.execute("SELECT category, gross_amount FROM ip_interim_bill_lines WHERE bill_id = ?", [made.id]))[0];
    expect(lines.map((l) => l.category).sort()).toEqual(s.screen.categories.map((c) => c.category).sort());
    expect(lines.every((l) => l.gross_amount !== null)).toBe(true);
  });
});
