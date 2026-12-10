import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { ipAdvanceService } from "@/features/ip-advance/services/ipAdvanceService";
import { ipBillService } from "@/features/ip-bill/services/ipBillService";
import { ipDischargeService } from "@/features/ip-discharge/services/ipDischargeService";
import { closePool, one } from "../../../../test-support/integration-db.js";
import { admissionInput, ipActor } from "../../../../test-support/ip-fixtures.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

afterAll(closePool);

const count = async (sql, params) => Number((await one(sql, params)).n);
const form = (extra = {}) => ({ requestId: randomUUID(), ...extra });

async function admit(actor) {
  const { id } = await ipAdmissionService.admit(actor, await admissionInput(actor));
  const row = await one("SELECT a.ip_no, p.uhid FROM ip_admissions a JOIN patients p ON p.id = a.patient_id WHERE a.id = ?", [id]);
  return { id, ipNo: row.ip_no, uhid: row.uhid };
}

describe("IP advance on MySQL", () => {
  it("a split advance is one header and one ledger entry per mode, and the account sees the total", async () => {
    const actor = await ipActor();
    const { id } = await admit(actor);
    const result = await ipAdvanceService.take(actor, id, form({
      cash: "1000",
      instrument: { type: "CHEQUE", amount: "2000", reference: "123456", bank: "SBI", date: "2026-12-06" },
      card: { amount: "500", approvalNo: "A1B2C3", last4: "4321", machine: "POS-1" },
    }));

    expect(result.advanceNo).toMatch(/\d{6}$/);
    expect(result.total).toBe("3500.00");
    const header = await one("SELECT total, status, description FROM ip_advances WHERE id = ?", [result.id]);
    expect(header).toMatchObject({ total: "3500.00", status: "ACTIVE", description: "Amount received towards advance" });
    expect(await count("SELECT COUNT(*) AS n FROM ip_account_entries WHERE advance_id = ? AND entry_type = 'ADVANCE' AND document_no = ?", [result.id, result.advanceNo])).toBe(3);
    expect(await one("SELECT mode, bank, instrument_type, instrument_date FROM ip_account_entries WHERE advance_id = ? AND mode = 'CHQ'", [result.id])).toMatchObject({ bank: "SBI", instrument_type: "CHEQUE" });
    expect(await one("SELECT card_last4, machine, reference FROM ip_account_entries WHERE advance_id = ? AND mode = 'CARD'", [result.id])).toMatchObject({ card_last4: "4321", machine: "POS-1", reference: "A1B2C3" });
    expect((await ipBillService.accountSummary(id)).advance).toBe("3500.00");
    expect(await count("SELECT COUNT(*) AS n FROM audit_events WHERE event_type = 'IP_ADVANCE_TAKEN' AND entity_id = ?", [String(result.id)])).toBe(1);
  });

  it("finds the admitted patient by IP number and by UHID, and nobody else", async () => {
    const actor = await ipActor();
    const { ipNo, uhid } = await admit(actor);
    expect((await ipAdvanceService.byNumber(actor, ipNo.toLowerCase())).found).toBe(true);
    expect((await ipAdvanceService.byNumber(actor, uhid)).found).toBe(true);
    expect((await ipAdvanceService.byNumber(actor, "NOPE999")).found).toBe(false);
  });

  it("a second save with the same request id takes one advance and writes the entries once (review focus 1)", async () => {
    const actor = await ipActor();
    const { id } = await admit(actor);
    const input = form({ cash: "700" });
    await ipAdvanceService.take(actor, id, input);
    await expect(ipAdvanceService.take(actor, id, input)).rejects.toMatchObject({ status: 409, code: "IP_ADVANCE_DUPLICATE" });
    expect(await count("SELECT COUNT(*) AS n FROM ip_advances WHERE admission_id = ?", [id])).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM ip_account_entries WHERE admission_id = ? AND entry_type = 'ADVANCE'", [id])).toBe(1);
  });

  it("is blocked as soon as a discharge entry exists, and open again once that entry is cancelled (review focus 2)", async () => {
    const actor = await ipActor();
    const { id, ipNo } = await admit(actor);
    await ipDischargeService.initiate(actor, { admissionId: id, type: "NORMAL" });

    await expect(ipAdvanceService.take(actor, id, form({ cash: "100" }))).rejects.toMatchObject({ status: 409, code: "IP_ADVANCE_DISCHARGING" });
    expect(await count("SELECT COUNT(*) AS n FROM ip_advances WHERE admission_id = ?", [id])).toBe(0);
    expect((await ipAdvanceService.byNumber(actor, ipNo)).canTake).toBe(false);

    await ipDischargeService.cancel(actor, id, { reason: "Patient will stay" });
    expect((await ipAdvanceService.byNumber(actor, ipNo)).canTake).toBe(true);
    await ipAdvanceService.take(actor, id, form({ cash: "100" }));
    expect(await count("SELECT COUNT(*) AS n FROM ip_advances WHERE admission_id = ?", [id])).toBe(1);
  });

  it("cancelling cancels the header and every entry, and the account goes back to what it was", async () => {
    const actor = await ipActor();
    const { id } = await admit(actor);
    const a = await ipAdvanceService.take(actor, id, form({ cash: "1000", card: { amount: "500", approvalNo: "A1" } }));
    await ipAdvanceService.cancel(actor, a.id, { reason: "Taken on the wrong patient" });

    expect(await one("SELECT status, cancel_reason FROM ip_advances WHERE id = ?", [a.id])).toMatchObject({ status: "CANCELLED", cancel_reason: "Taken on the wrong patient" });
    expect(await count("SELECT COUNT(*) AS n FROM ip_account_entries WHERE advance_id = ? AND status = 'CANCELLED'", [a.id])).toBe(2);
    expect(await count("SELECT COUNT(*) AS n FROM ip_account_entries WHERE advance_id = ? AND status = 'ACTIVE'", [a.id])).toBe(0);
    expect((await ipBillService.accountSummary(id)).advance).toBe("0.00");
    await expect(ipAdvanceService.cancel(actor, a.id, { reason: "Again" })).rejects.toMatchObject({ code: "IP_ADVANCE_CANCELLED" });
  });

  it("refuses to cancel an advance whose money was given back, and changes nothing (review focus 3)", async () => {
    const actor = await ipActor();
    const { id } = await admit(actor);
    const a = await ipAdvanceService.take(actor, id, form({ cash: "1000" }));
    await ipBillService.refund(actor, id, { source: "ADVANCE", amount: "400", mode: "CASH", reason: "Excess advance returned" });

    await expect(ipAdvanceService.cancel(actor, a.id, { reason: "Wrong patient" })).rejects.toMatchObject({ status: 409, code: "IP_ENTRY_IN_USE" });
    expect((await one("SELECT status FROM ip_advances WHERE id = ?", [a.id])).status).toBe("ACTIVE");
    expect(await count("SELECT COUNT(*) AS n FROM ip_account_entries WHERE advance_id = ? AND status = 'ACTIVE'", [a.id])).toBe(1);
  });

  it("the receipt shows the advance with its lines, and the advances of the patient list newest first", async () => {
    const actor = await ipActor();
    const { id, ipNo } = await admit(actor);
    await ipAdvanceService.take(actor, id, form({ cash: "100" }));
    const second = await ipAdvanceService.take(actor, id, form({ cash: "200", instrument: { type: "TRANSFER", amount: "300", reference: "TXN1", bank: "HDFC" } }));
    const receipt = await ipAdvanceService.receipt(actor, second.id);
    expect(receipt.advance.lines.map((l) => l.mode).sort()).toEqual(["CASH", "TRF"]);
    expect(receipt.patient.ipNo).toBe(ipNo);
    const list = (await ipAdvanceService.byNumber(actor, ipNo)).advances;
    expect(list.map((x) => x.id)[0]).toBe(second.id);
  });
});
