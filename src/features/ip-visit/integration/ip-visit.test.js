import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { ipBillService } from "@/features/ip-bill/services/ipBillService";
import * as ipDischargeRepository from "@/features/ip-discharge/repositories/ipDischargeRepository";
import { ipPartBillService } from "@/features/ip-part-bill/services/ipPartBillService";
import { ipServiceService } from "@/features/ip-service/services/ipServiceService";
import { ipVisitService } from "@/features/ip-visit/services/ipVisitService";
import { closePool, one } from "../../../../test-support/integration-db.js";
import { createDoctor, createProcedure, ipActor, standingAdmission } from "../../../../test-support/ip-fixtures.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

afterAll(closePool);

const count = async (sql, params) => Number((await one(sql, params)).n);
const day = (n) => new Date(Date.now() + 5.5 * 3600 * 1000 - n * 86400000).toISOString().slice(0, 10);
const fee = (doctorId, extra = {}) => ({ requestId: randomUUID(), directFee: "CHARGE", doctorId, rate: "350", ...extra });
const typed = (doctorId, procedureId, extra = {}) => ({ requestId: randomUUID(), procedureId, doctorId, rate: "500", ...extra });
const standing = (admissionId) => count("SELECT COUNT(*) AS n FROM ip_service_entries WHERE admission_id = ? AND status = 'ACTIVE'", [admissionId]);

// An admission admitted six days ago, so visits can be dated on earlier days.
async function stay() {
  const actor = await ipActor();
  const admissionId = await standingAdmission(actor);
  await db.execute("UPDATE ip_admissions SET admitted_at = ? WHERE id = ?", [new Date(`${day(6)}T10:00:00+05:30`), admissionId]);
  const { ip_no: ipNo } = await one("SELECT ip_no FROM ip_admissions WHERE id = ?", [admissionId]);
  return { actor, admissionId, ipNo, doctorId: await createDoctor() };
}

// A procedure whose category is marked as a visit category.
async function visitProcedure(actor) {
  const procedure = await createProcedure();
  const { category_id: categoryId } = await one("SELECT category_id FROM procedures WHERE id = ?", [procedure.id]);
  await ipVisitService.setCategory(actor, { categoryId: Number(categoryId), isActive: true });
  return { id: procedure.id, categoryId: Number(categoryId) };
}

describe("IP visit entry on MySQL", () => {
  it("a direct fee and a visit type are charged: part bill, IP bill, discharge list and slip (review focus 4)", async () => {
    const { actor, admissionId, ipNo, doctorId } = await stay();
    const type = await visitProcedure(actor);
    const direct = await ipServiceService.enterVisit(actor, admissionId, fee(doctorId));
    await ipServiceService.enterVisit(actor, admissionId, typed(doctorId, type.id));

    const row = await one("SELECT procedure_id, procedure_code, group_name, category_name, net_amount FROM ip_service_entries WHERE id = ?", [direct.lineId]);
    expect([row.procedure_id, row.procedure_code, row.group_name, row.category_name, row.net_amount]).toEqual([null, "CONS", "Consulting fees", "Consulting fees", "350.00"]);
    expect((await ipBillService.accountSummary(admissionId)).netPayable).toBe("850.00");
    const partBill = (await ipPartBillService.forPatient(actor, ipNo)).partBill;
    expect(partBill.categories.find((c) => c.category === "Consulting fees")?.net).toBe("350.00");
    expect(partBill.totals.net).toBe("850.00");
    expect((await ipDischargeRepository.servicesGiven(admissionId)).length).toBe(2);
    expect((await ipServiceService.slip(actor, direct.id)).totals.net).toBe("350.00");

    const screen = await ipVisitService.byNumber(actor, ipNo);
    expect(screen.visitTypes.map((t) => t.id)).toContain(type.id);
    expect(screen.days.flatMap((d) => d.lines)).toHaveLength(2);
    expect(screen.summary.map((s) => s.count)).toEqual([1, 1]);
  });

  it("one visit per doctor, per type, per day: a second is refused, another type or doctor is not", async () => {
    const { actor, admissionId, doctorId } = await stay();
    const type = await visitProcedure(actor);
    await ipServiceService.enterVisit(actor, admissionId, fee(doctorId));
    await expect(ipServiceService.enterVisit(actor, admissionId, fee(doctorId, { directFee: "CHARGE" }))).rejects.toMatchObject({ code: "IP_VISIT_ALREADY_ENTERED" });
    await ipServiceService.enterVisit(actor, admissionId, typed(doctorId, type.id));
    await expect(ipServiceService.enterVisit(actor, admissionId, typed(doctorId, type.id))).rejects.toMatchObject({ status: 409 });
    await ipServiceService.enterVisit(actor, admissionId, fee(await createDoctor()));
    expect(await standing(admissionId)).toBe(3);
  });

  it("two saves at once keep only one (review focus 1)", async () => {
    const { actor, admissionId, doctorId } = await stay();
    const results = await Promise.allSettled([ipServiceService.enterVisit(actor, admissionId, fee(doctorId)), ipServiceService.enterVisit(actor, admissionId, fee(doctorId))]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(results.find((r) => r.status === "rejected").reason).toMatchObject({ code: "IP_VISIT_ALREADY_ENTERED" });
    expect(await standing(admissionId)).toBe(1);
  });

  it("the day is the clinic's: 23:59 and 00:01 are two days (review focus 2)", async () => {
    const { actor, admissionId, doctorId } = await stay();
    await ipServiceService.enterVisit(actor, admissionId, fee(doctorId, { performedDate: day(3), performedTime: "23:59" }));
    await ipServiceService.enterVisit(actor, admissionId, fee(doctorId, { performedDate: day(2), performedTime: "00:01" }));
    await expect(ipServiceService.enterVisit(actor, admissionId, fee(doctorId, { performedDate: day(2), performedTime: "18:00" }))).rejects.toMatchObject({ status: 409 });
    expect(await standing(admissionId)).toBe(2);
  });

  it("a cancelled visit can be entered again (review focus 3)", async () => {
    const { actor, admissionId, doctorId } = await stay();
    const first = await ipServiceService.enterVisit(actor, admissionId, fee(doctorId));
    await ipServiceService.cancelVisit(actor, first.lineId, { reason: "Wrong amount" });
    await ipServiceService.enterVisit(actor, admissionId, fee(doctorId, { rate: "400" }));
    expect((await ipBillService.accountSummary(admissionId)).netPayable).toBe("400.00");
  });

  it("unmarking a category keeps the charge but drops it from the visit list; an ordinary service cannot be cancelled as a visit", async () => {
    const { actor, admissionId, ipNo, doctorId } = await stay();
    const type = await visitProcedure(actor);
    const visit = await ipServiceService.enterVisit(actor, admissionId, typed(doctorId, type.id));
    await ipVisitService.setCategory(actor, { categoryId: type.categoryId, isActive: false });
    expect((await ipBillService.accountSummary(admissionId)).netPayable).toBe("500.00");
    expect((await ipVisitService.byNumber(actor, ipNo)).days).toEqual([]);
    await expect(ipServiceService.cancelVisit(actor, visit.lineId, { reason: "Not a visit" })).rejects.toThrow("This line is not a doctor visit.");
  });
});
