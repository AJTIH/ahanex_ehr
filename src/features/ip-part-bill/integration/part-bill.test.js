import { afterAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { ipBillService } from "@/features/ip-bill/services/ipBillService";
import { ipDischargeService } from "@/features/ip-discharge/services/ipDischargeService";
import { ipPartBillService } from "@/features/ip-part-bill/services/ipPartBillService";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { createProcedure, createStockedItem, ipActor, mainDepartmentId, standingAdmission } from "../../../../test-support/ip-fixtures.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

afterAll(closePool);

const count = async (sql, params) => Number((await one(sql, params)).n);
// A clinic date n days ago, and an instant on that clinic day (IST) as a Date.
const day = (n) => new Date(Date.now() + 5.5 * 3600 * 1000 - n * 86400000).toISOString().slice(0, 10);
const at = (date, time) => new Date(`${date}T${time}+05:30`);
const insert = async (sql, params) => Number((await db.execute(sql, params))[0].insertId);

async function createHead(name) {
  const campus = await campusId();
  const group = await insert("INSERT INTO procedure_groups (campus_id, code, name) VALUES (?, ?, ?)", [campus, unique("G").slice(-10), unique("Group")]);
  return insert("INSERT INTO procedure_categories (campus_id, group_id, code, name) VALUES (?, ?, ?, ?)", [campus, group, unique("C").slice(-10), name]);
}

// An admission that was admitted 6 days ago, with charges and money on known days:
//   room rent head   day(4) 1000, day(3) 1000, day(2) 1000   (+ a cancelled 999 on day(3))
//   nursing head     day(3) 200, day(2) 200
//   a service        day(3) 23:59:59 500, day(2) 00:00:01 300   (+ a cancelled 777 on day(3))
//   an investigation collected day(3) 150 (and one only ordered)
//   a medicine       10 x 5 issued day(3), 4 returned on day(2)
//   advances         1000 on day(3) 18:00, 500 on day(2) 09:00
async function stay(actor) {
  const campus = actor.activeCampusId;
  const admissionId = await standingAdmission(actor);
  await db.execute("UPDATE ip_admissions SET admitted_at = ? WHERE id = ?", [at(day(6), "10:00:00"), admissionId]);

  const roomHead = Number((await one("SELECT room_rent_category_id AS id FROM room_rent_settings WHERE campus_id = ?", [campus])).id);
  const nursingHead = await createHead("Nursing service");
  const roomType = Number((await one("SELECT id FROM room_types WHERE campus_id = ? AND code = 'GENERAL'", [campus])).id);
  const tariff = await insert("INSERT INTO room_tariffs (campus_id, item_code, payer, rate, effective_from, created_by) VALUES (?, 'EXTRA_BED', 'ALL', 1, '2020-01-01', ?) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)", [campus, actor.id]);
  const room = (date, key, head, amount, status = "ACTIVE") =>
    db.execute(
      "INSERT INTO ip_room_charges (campus_id, admission_id, period_key, charge_date, kind, item_code, room_type_id, procedure_category_id, description, fraction, rate, amount, net_amount, status, tariff_id, created_by) VALUES (?, ?, ?, ?, 'ROOM', 'GENERAL', ?, ?, 'General ward', 1, ?, ?, ?, ?, ?, ?)",
      [campus, admissionId, key, date, roomType, head, amount, amount, amount, status, tariff, actor.id],
    );
  for (const n of [4, 3, 2]) await room(day(n), `D${day(n)}`, roomHead, "1000.00");
  await room(day(3), `D${day(3)}X`, roomHead, "999.00", "CANCELLED");
  for (const n of [3, 2]) await room(day(n), `D${day(n)}#${nursingHead}`, nursingHead, "200.00");

  const svc = await createProcedure();
  const svcRow = await one("SELECT code, name FROM procedures WHERE id = ?", [svc.id]);
  const svcCategory = (await one("SELECT pc.name FROM procedures p JOIN procedure_categories pc ON pc.id = p.category_id WHERE p.id = ?", [svc.id])).name;
  const service = (when, amount, status = "ACTIVE") =>
    db.execute(
      "INSERT INTO ip_service_entries (campus_id, admission_id, performed_at, procedure_id, procedure_code, procedure_name, group_name, category_name, quantity, rate, amount, net_amount, status, created_by) VALUES (?, ?, ?, ?, ?, ?, 'Group', ?, 1, ?, ?, ?, ?, ?)",
      [campus, admissionId, when, svc.id, svcRow.code, svcRow.name, svcCategory, amount, amount, amount, status, actor.id],
    );
  await service(at(day(3), "23:59:59"), "500.00");
  await service(at(day(2), "00:00:01"), "300.00");
  await service(at(day(3), "10:00:00"), "777.00", "CANCELLED");

  const inv = await createProcedure({ investigation: true });
  const invRow = await one("SELECT code, name FROM procedures WHERE id = ?", [inv.id]);
  const invCategory = (await one("SELECT pc.name FROM procedures p JOIN procedure_categories pc ON pc.id = p.category_id WHERE p.id = ?", [inv.id])).name;
  const test = (status, collected, rate) =>
    db.execute("INSERT INTO ip_investigation_orders (campus_id, admission_id, procedure_id, procedure_code, procedure_name, group_name, status, ordered_by, collected_at, rate) VALUES (?, ?, ?, ?, ?, 'Laboratory', ?, ?, ?, ?)", [campus, admissionId, inv.id, invRow.code, invRow.name, status, actor.id, collected, rate]);
  await test("COLLECTED", at(day(3), "10:00:00"), "150.00");
  await test("ORDERED", null, null);

  const { itemId, batchId } = await createStockedItem({ quantity: 100 });
  const issueId = await insert(
    "INSERT INTO ip_medicine_issues (campus_id, department_id, admission_id, order_id, kind, item_id, batch_id, item_code, item_name, batch_no, quantity, returned_qty, rate, issued_at, issued_by) VALUES (?, ?, ?, NULL, 'EMERGENCY', ?, ?, 'M1', 'Paracetamol', 'B1', 10, 4, 5, ?, ?)",
    [campus, await mainDepartmentId(campus), admissionId, itemId, batchId, at(day(3), "12:00:00"), actor.id],
  );
  await db.execute("INSERT INTO ip_medicine_returns (campus_id, issue_id, quantity, reason, returned_at, returned_by) VALUES (?, ?, 4, 'Not needed', ?, ?)", [campus, issueId, at(day(2), "12:00:00"), actor.id]);

  const advance = (when, amount) => db.execute("INSERT INTO ip_account_entries (campus_id, admission_id, entry_type, amount, mode, document_no, created_at, created_by) VALUES (?, ?, 'ADVANCE', ?, 'CASH', ?, ?, ?)", [campus, admissionId, amount, unique("AD").slice(0, 20), when, actor.id]);
  await advance(at(day(3), "18:00:00"), "1000.00");
  await advance(at(day(2), "09:00:00"), "500.00");

  const ipNo = (await one("SELECT ip_no FROM ip_admissions WHERE id = ?", [admissionId])).ip_no;
  return { admissionId, ipNo, svcCategory, invCategory };
}

const net = (bill, name) => bill.categories.find((c) => c.category === name)?.net;

describe("IP part bill on MySQL", () => {
  it("counts everything through the end of a past day, and nothing dated after it (review focus 1)", async () => {
    const actor = await ipActor();
    const { ipNo, svcCategory, invCategory } = await stay(actor);
    const r = await ipPartBillService.forPatient(actor, ipNo, day(3));

    expect(r.upTo).toBe(day(3));
    const bill = r.partBill;
    expect(net(bill, "Room rent")).toBe("2000.00");
    expect(net(bill, "Nursing service")).toBe("200.00");
    expect(net(bill, svcCategory)).toBe("500.00"); // 23:59:59 is in, 00:00:01 the next day is out
    expect(net(bill, invCategory)).toBe("150.00");
    expect(net(bill, "Pharmacy")).toBe("50.00"); // the return was made the next day
    expect(bill.totals.net).toBe("2900.00");
    expect(bill.account).toMatchObject({ advance: "1000.00", received: "1000.00", payable: "1900.00", credit: "0.00" });
  });

  it("the next day adds that day's lines, the return, and the second advance", async () => {
    const actor = await ipActor();
    const { ipNo, svcCategory } = await stay(actor);
    const bill = (await ipPartBillService.forPatient(actor, ipNo, day(2))).partBill;
    expect(net(bill, "Room rent")).toBe("3000.00");
    expect(net(bill, svcCategory)).toBe("800.00");
    expect(net(bill, "Pharmacy")).toBe("30.00");
    expect(bill.totals.net).toBe("4380.00");
    expect(bill.account).toMatchObject({ received: "1500.00", payable: "2880.00" });
  });

  it("does not count a cancelled line, an order that was not collected or a returned quantity (review focus 2)", async () => {
    const actor = await ipActor();
    const { ipNo, svcCategory, invCategory } = await stay(actor);
    const bill = (await ipPartBillService.forPatient(actor, ipNo, day(2))).partBill;
    expect(bill.categories.find((c) => c.category === "Room rent").lines.map((l) => l.amount)).toEqual(["1000.00", "1000.00", "1000.00"]);
    expect(bill.categories.find((c) => c.category === svcCategory).lines).toHaveLength(2);
    expect(bill.categories.find((c) => c.category === invCategory).lines).toHaveLength(1);
  });

  it("with today's date the figures equal the IP account of the same admission (review focus 3)", async () => {
    const actor = await ipActor();
    const { admissionId, ipNo } = await stay(actor);
    const part = (await ipPartBillService.forPatient(actor, ipNo, undefined)).partBill.account;
    const { account } = await ipBillService.withLockedAccount(actor, admissionId, async (state) => state);
    expect(part.netPayable).toBe(account.netPayable);
    expect(part.received).toBe(account.received);
    expect(part.balance).toBe(account.balance);
    expect(part.advance).toBe(account.advance);
  });

  it("is refused while a discharge entry exists and allowed again once it is cancelled (review focus 4)", async () => {
    const actor = await ipActor();
    const { admissionId, ipNo } = await stay(actor);
    await ipDischargeService.initiate(actor, { admissionId, type: "NORMAL" });
    expect(await ipPartBillService.forPatient(actor, ipNo, undefined)).toMatchObject({ found: true, partBill: null, blockedBy: expect.stringMatching(/discharge entry/) });
    await expect(ipPartBillService.forPrint(actor, admissionId, undefined)).rejects.toMatchObject({ status: 409 });
    await ipDischargeService.cancel(actor, admissionId, { reason: "Patient will stay" });
    expect((await ipPartBillService.forPatient(actor, ipNo, undefined)).partBill).not.toBeNull();
  });

  it("a future date or a date before the admission falls back to today (review focus 5)", async () => {
    const actor = await ipActor();
    const { ipNo } = await stay(actor);
    expect((await ipPartBillService.forPatient(actor, ipNo, day(-3))).upTo).toBe(day(0));
    expect((await ipPartBillService.forPatient(actor, ipNo, day(9))).upTo).toBe(day(0));
    expect((await ipPartBillService.forPatient(actor, ipNo, "not-a-date")).upTo).toBe(day(0));
  });

  it("reading and printing write only audit rows", async () => {
    const actor = await ipActor();
    const { admissionId, ipNo } = await stay(actor);
    const tables = ["ip_room_charges", "ip_service_entries", "ip_investigation_orders", "ip_medicine_issues", "ip_medicine_returns", "ip_account_entries", "ip_advances"];
    const sizes = async () => Promise.all(tables.map((t) => count(t === "ip_medicine_returns" ? "SELECT COUNT(*) AS n FROM ip_medicine_returns WHERE issue_id IN (SELECT id FROM ip_medicine_issues WHERE admission_id = ?)" : `SELECT COUNT(*) AS n FROM ${t} WHERE admission_id = ?`, [admissionId])));
    const before = await sizes();
    await ipPartBillService.forPatient(actor, ipNo, day(3));
    await ipPartBillService.forPrint(actor, admissionId, day(3));
    expect(await sizes()).toEqual(before);
    expect(await count("SELECT COUNT(*) AS n FROM audit_events WHERE event_type IN ('IP_PART_BILL_VIEWED', 'IP_PART_BILL_PRINTED') AND entity_id = ?", [String(admissionId)])).toBe(2);
  });
});
