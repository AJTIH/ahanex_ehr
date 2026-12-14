import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { ipDischargeEntryService } from "@/features/ip-discharge-entry/services/ipDischargeEntryService";
import { ipDischargeSummaryService } from "@/features/ip-discharge-summary/services/ipDischargeSummaryService";
import { ipCreditCollectionService } from "@/features/ip-credit-collection/services/ipCreditCollectionService";
import { ipDischargeBillService } from "@/features/ip-discharge-bill/services/ipDischargeBillService";
import { ipServiceService } from "@/features/ip-service/services/ipServiceService";
import { closePool, one } from "../../../../test-support/integration-db.js";
import { admissionInput, createBed, createDoctor, createProcedure, createStockedItem, createTariff, ipActor, ledgerEntry, mainDepartmentId } from "../../../../test-support/ip-fixtures.js";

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
  // The stay in the bed began when the patient was admitted, so there is rent to charge by the time of the discharge entry.
  await db.execute("UPDATE bed_allocations SET allocated_at = (SELECT admitted_at FROM ip_admissions WHERE id = ?) WHERE admission_id = ?", [id, id]);
  const campus = actor.activeCampusId;
  const now = new Date();

  const svc = await createProcedure();
  const svcRow = await one("SELECT pc.name AS category, p.code, p.name FROM procedures p JOIN procedure_categories pc ON pc.id = p.category_id WHERE p.id = ?", [svc.id]);
  await db.execute("INSERT INTO ip_service_entries (campus_id, admission_id, performed_at, procedure_id, procedure_code, procedure_name, group_name, category_name, quantity, rate, amount, discount_amount, net_amount, status, created_by) VALUES (?, ?, ?, ?, ?, ?, 'Group', ?, 1, 500, 500, 50, 450, 'ACTIVE', ?)", [campus, id, now, svc.id, svcRow.code, svcRow.name, svcRow.category, actor.id]);

  const inv = await createProcedure({ investigation: true });
  const invRow = await one("SELECT code, name FROM procedures WHERE id = ?", [inv.id]);
  await db.execute("INSERT INTO ip_investigation_orders (campus_id, admission_id, procedure_id, procedure_code, procedure_name, group_name, status, ordered_by, collected_at, rate) VALUES (?, ?, ?, ?, ?, 'Laboratory', 'COLLECTED', ?, ?, 150)", [campus, id, inv.id, invRow.code, invRow.name, actor.id, now]);

  const { itemId, batchId } = await createStockedItem({ quantity: 100 });
  const issueId = await insert("INSERT INTO ip_medicine_issues (campus_id, department_id, admission_id, order_id, kind, item_id, batch_id, item_code, item_name, batch_no, quantity, returned_qty, rate, issued_at, issued_by) VALUES (?, ?, ?, NULL, 'EMERGENCY', ?, ?, 'M1', 'Paracetamol', 'B1', 10, 4, 5, ?, ?)", [campus, await mainDepartmentId(campus), id, itemId, batchId, now, actor.id]);
  await db.execute("INSERT INTO ip_medicine_returns (campus_id, issue_id, quantity, reason, returned_at, returned_by) VALUES (?, ?, 4, 'Not needed', ?, ?)", [campus, issueId, now, actor.id]);
  return { actor, id, ipNo, bedId };
}

// Now on the clinic's clock (UTC+05:30), as the discharge entry takes it.
const nowInClinic = () => new Date(Date.now() + 330 * 60_000 - 60_000).toISOString().slice(0, 16);

// The discharge entry made (the patient is discharged, the room rent worked out, the bed released) and the screen read.
async function ready({ credit = false } = {}) {
  const s = await stay();
  let customerId = null;
  if (credit) {
    await db.execute("UPDATE ip_admissions SET insurance_type = 'INSURANCE' WHERE id = ?", [s.id]);
    const code = `T${randomUUID().slice(0, 8).toUpperCase()}`;
    customerId = await insert("INSERT INTO ip_credit_customers (campus_id, code, name, customer_type, created_by) VALUES (?, ?, ?, 'INSURANCE', ?)", [s.actor.activeCampusId, code, `Test insurer ${code}`, s.actor.id]);
  }
  await ipDischargeEntryService.enter(s.actor, s.id, { type: "NORMAL", dischargedAt: nowInClinic() });
  return { ...s, customerId, screen: await ipDischargeBillService.byNumber(s.actor, s.ipNo) };
}
const save = (s, extra = {}, requestId = randomUUID()) => ipDischargeBillService.save(s.actor, s.id, { requestId, expectedNet: s.screen.account.charges, payType: s.customerId ? "CREDIT" : "CASH", creditCustomerId: s.customerId, ...extra });
const finalBills = (id) => count("SELECT COUNT(*) AS n FROM ip_interim_bills WHERE admission_id = ? AND bill_type = 'FINAL'", [id]);
const ledger = (id, type) => count("SELECT COUNT(*) AS n FROM ip_account_entries WHERE admission_id = ? AND entry_type = ? AND status = 'ACTIVE'", [id, type]);
const entry = (id) => one("SELECT * FROM ip_discharge_entries WHERE admission_id = ? AND status = 'ACTIVE'", [id]);

describe("Discharge entry and billing on MySQL", () => {
  it("the entry discharges the patient and releases the bed at once, with billing, receipt and summary pending", async () => {
    const s = await ready();
    expect((await one("SELECT status FROM ip_admissions WHERE id = ?", [s.id])).status).toBe("DISCHARGED");
    expect((await one("SELECT status FROM beds WHERE id = ?", [s.bedId])).status).toBe("CLEANING");
    expect(await entry(s.id)).toMatchObject({ billing_status: "PENDING", receipt_status: "PENDING", summary_status: "PENDING", credit_status: "NONE" });
    expect(s.screen.state).toBe("OPEN");
  });

  it("shows the stay by category equal to the account, then settles it; the summary is approved after the entry (review focus 1)", async () => {
    const s = await ready();
    const { categories, totals, account } = s.screen;
    expect(categories.length).toBeGreaterThanOrEqual(4); // room rent, a service, a test, a medicine
    expect(paise(totals.net)).toBe(paise(account.charges));
    expect(paise(totals.gross)).toBe(paise(account.gross));

    await ledgerEntry(s.actor, s.id, "DEPOSIT", "200.00");
    const payable = paise(account.charges) - 10000 - 20000;
    const done = await save(s, { discount: { amount: "100", reason: "Staff" }, useDeposit: "200", payment: { amount: money(payable), mode: "CASH" } });
    expect(done).toMatchObject({ balance: "0.00" });
    expect([await ledger(s.id, "DISCOUNT"), await ledger(s.id, "DEPOSIT_ADJUST"), await ledger(s.id, "PAYMENT"), await finalBills(s.id)]).toEqual([1, 1, 1, 1]);
    expect(await entry(s.id)).toMatchObject({ billing_status: "DONE", receipt_status: "DONE" });

    const lines = (await db.execute("SELECT amount, gross_amount, discount_amount FROM ip_interim_bill_lines WHERE bill_id = ?", [done.billId]))[0];
    expect(lines.length).toBe(categories.length);
    expect(lines.reduce((t, l) => t + paise(l.amount), 0)).toBe(paise(account.charges));

    await ipDischargeSummaryService.save(s.actor, s.id, SUMMARY);
    await ipDischargeSummaryService.approve(s.actor, s.id);
    expect((await entry(s.id)).summary_status).toBe("APPROVED");
    const closed = await ipDischargeBillService.byNumber(s.actor, s.ipNo);
    expect(closed.state).toBe("CLOSED");
    expect(closed.rights.save).toBe(false);
    await expect(save(s)).rejects.toThrow(/already made/);
  });

  it("a summary written before the discharge cannot be approved until the entry exists", async () => {
    const s = await stay();
    await ipDischargeSummaryService.save(s.actor, s.id, SUMMARY);
    await expect(ipDischargeSummaryService.approve(s.actor, s.id)).rejects.toThrow(/only after the discharge entry/);
    await ipDischargeEntryService.enter(s.actor, s.id, { type: "NORMAL", dischargedAt: nowInClinic() });
    await ipDischargeSummaryService.approve(s.actor, s.id);
    expect((await entry(s.id)).summary_status).toBe("APPROVED");
  });

  it("is refused while a request is pending, and works once it is cancelled", async () => {
    const s = await stay();
    const proc = await createProcedure({ investigation: true });
    const row = await one("SELECT code, name FROM procedures WHERE id = ?", [proc.id]);
    await db.execute("INSERT INTO ip_investigation_orders (campus_id, admission_id, procedure_id, procedure_code, procedure_name, group_name, status, ordered_by, rate) VALUES (?, ?, ?, ?, ?, 'Laboratory', 'ORDERED', ?, 150)", [s.actor.activeCampusId, s.id, proc.id, row.code, row.name, s.actor.id]);
    await expect(ipDischargeEntryService.enter(s.actor, s.id, { type: "NORMAL", dischargedAt: nowInClinic() })).rejects.toThrow(/still pending/);
    const { items } = await ipDischargeEntryService.pending(s.actor, s.id);
    expect(items).toHaveLength(1);
    await ipDischargeEntryService.cancelAllPending(s.actor, s.id, { reason: "Discharging" });
    await ipDischargeEntryService.enter(s.actor, s.id, { type: "NORMAL", dischargedAt: nowInClinic() });
    expect((await one("SELECT status FROM ip_admissions WHERE id = ?", [s.id])).status).toBe("DISCHARGED");
  });

  it("a refused payment leaves no discount, no deposit adjustment and no bill (review focus 2)", async () => {
    const s = await ready();
    await ledgerEntry(s.actor, s.id, "DEPOSIT", "200.00");
    const tooMuch = money(paise(s.screen.account.charges) + 100);
    await expect(save(s, { discount: { amount: "10", reason: "Staff" }, useDeposit: "200", payment: { amount: tooMuch, mode: "CASH" } })).rejects.toMatchObject({ code: "IP_PAYMENT_TOO_MUCH" });
    expect([await ledger(s.id, "DISCOUNT"), await ledger(s.id, "DEPOSIT_ADJUST"), await ledger(s.id, "PAYMENT"), await finalBills(s.id)]).toEqual([0, 0, 0, 0]);
  });

  it("charges can be added after the discharge entry until the bill is made, then they lock (review focus 3)", async () => {
    const s = await ready();
    const visit = () => ipServiceService.enterVisit(s.actor, s.id, { requestId: randomUUID(), directFee: "CHARGE", doctorId: doctorId, rate: "350" });
    const doctorId = await createDoctor();
    await expect(visit()).resolves.toBeDefined();
    await save({ ...s, screen: await ipDischargeBillService.byNumber(s.actor, s.ipNo) });
    await expect(visit()).rejects.toThrow(/stands/);
  });

  it("a double click makes one bill and one payment (review focus 4)", async () => {
    const s = await ready();
    const requestId = randomUUID();
    const payment = { amount: "100", mode: "CASH" };
    await save(s, { payment }, requestId);
    await expect(save(s, { payment }, requestId)).rejects.toMatchObject({ code: "IP_BILL_ALREADY_SAVED" });
    expect([await ledger(s.id, "PAYMENT"), await finalBills(s.id)]).toEqual([1, 1]);
  });

  it("a cash patient with an amount left has the receipt pending; collecting the rest finishes it", async () => {
    const s = await ready();
    await save(s, { payment: { amount: "100", mode: "CASH" } });
    expect(await entry(s.id)).toMatchObject({ billing_status: "DONE", receipt_status: "PENDING" });
    expect((await ipDischargeBillService.byNumber(s.actor, s.ipNo)).state).toBe("BILLED");
    const owed = (await ipDischargeBillService.byNumber(s.actor, s.ipNo)).account.balance;
    await ipCreditCollectionService.collect(s.actor, s.id, { payment: { amount: owed, mode: "CASH" } });
    expect((await entry(s.id)).receipt_status).toBe("DONE");
  });

  it("a credit patient needs no receipt: the amount waits for the credit collection and is collected later", async () => {
    const s = await ready({ credit: true });
    await save(s);
    const e = await entry(s.id);
    expect(e).toMatchObject({ billing_status: "DONE", receipt_status: "NOT_REQUIRED", credit_status: "PENDING", pay_type: "CREDIT", credit_customer_id: s.customerId });
    expect(paise(e.credit_amount)).toBe(paise(s.screen.account.charges));
    const list = await ipCreditCollectionService.list(s.actor, { q: s.ipNo });
    expect(list.rows.map((r) => r.ipNo)).toContain(s.ipNo);
    const paid = await ipCreditCollectionService.collect(s.actor, s.id, { payment: { amount: e.credit_amount, mode: "CASH" } });
    expect(paid.cleared).toBe(true);
    expect((await entry(s.id)).credit_status).toBe("COLLECTED");
  });

  it("a mistaken entry is reversed while no bill is made: the patient is admitted again", async () => {
    const s = await ready();
    await ipDischargeEntryService.reverse(s.actor, s.id, { reason: "Wrong patient" });
    expect((await one("SELECT status FROM ip_admissions WHERE id = ?", [s.id])).status).toBe("ADMITTED");
    expect((await ipDischargeBillService.byNumber(s.actor, s.ipNo)).state).toBe("NO_ENTRY");
    await expect(save(s)).rejects.toThrow(/discharge entry first/);
  });

  it("a reversal is refused once the bill is made", async () => {
    const s = await ready();
    await save(s);
    await expect(ipDischargeEntryService.reverse(s.actor, s.id, { reason: "Wrong patient" })).rejects.toThrow(/already made/);
  });
});
