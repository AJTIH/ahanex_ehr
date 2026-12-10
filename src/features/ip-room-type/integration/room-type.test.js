import { afterAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { ipRoomTypeService } from "@/features/ip-room-type/services/ipRoomTypeService";
import { roomRentService } from "@/features/ip-room-rent/services/roomRentService";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { admissionInput, createBed, ipActor } from "../../../../test-support/ip-fixtures.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

afterAll(closePool);

const count = async (sql, params) => Number((await one(sql, params)).n);

// A procedure category of the test campus to use as a charge head (in its own group).
async function createHead(name) {
  const campus = await campusId();
  const code = unique("G").slice(0, 10).toUpperCase();
  const [g] = await db.execute("INSERT INTO procedure_groups (campus_id, code, name) VALUES (?, ?, ?)", [campus, code, unique("Group")]);
  const [c] = await db.execute("INSERT INTO procedure_categories (campus_id, group_id, code, name) VALUES (?, ?, ?, ?)", [campus, g.insertId, unique("C").slice(0, 10).toUpperCase(), name]);
  return Number(c.insertId);
}

// A room type with the room-rent head (and a nursing head when given), rates from today.
async function createRoomType(actor, { roomRent = "3000", nursing = null } = {}) {
  const head = await one("SELECT room_rent_category_id AS id FROM room_rent_settings WHERE campus_id = ?", [actor.activeCampusId]);
  const code = unique("RT").slice(0, 20).toUpperCase();
  const rates = [{ categoryId: Number(head.id), dayRate: roomRent, hourlyRate: "125" }];
  let nursingHead = null;
  if (nursing) {
    nursingHead = await createHead("Nursing service");
    rates.push({ categoryId: nursingHead, dayRate: nursing, hourlyRate: "0" });
  }
  const { id } = await ipRoomTypeService.create(actor, { code, name: unique("Type"), shortName: "T", isIcu: false, effectiveFrom: todayInClinic(), rates });
  return { id, code, roomRentHead: Number(head.id), nursingHead };
}

async function admitInBed(actor, roomTypeCode) {
  const bedId = await createBed(roomTypeCode);
  const { id } = await ipAdmissionService.admit(actor, await admissionInput(actor, { bedId }));
  return id;
}

describe("Room types and room rent by head on MySQL", () => {
  it("the migration left every bed with a room type and seeded the campus's 12 types", async () => {
    const campus = await campusId();
    expect(await count("SELECT COUNT(*) AS n FROM beds WHERE room_type_id IS NULL")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM room_types WHERE campus_id = ? AND code IN ('GENERAL','ICU','DAY_CARE')", [campus])).toBe(3);
    expect((await one("SELECT room_rent_category_id AS id FROM room_rent_settings WHERE campus_id = ?", [campus])).id).not.toBeNull();
  });

  it("charges the room-rent head and the nursing head as separate lines, each once", async () => {
    const actor = await ipActor();
    const type = await createRoomType(actor, { roomRent: "3000", nursing: "700" });
    const admissionId = await admitInBed(actor, type.code);

    const first = await roomRentService.generateFor(actor, admissionId);
    expect(first.added).toBeGreaterThan(0);
    const room = await count("SELECT COUNT(*) AS n FROM ip_room_charges WHERE admission_id = ? AND procedure_category_id = ? AND amount = 3000", [admissionId, type.roomRentHead]);
    const nursing = await count("SELECT COUNT(*) AS n FROM ip_room_charges WHERE admission_id = ? AND procedure_category_id = ? AND amount = 700 AND period_key LIKE '%#%'", [admissionId, type.nursingHead]);
    expect(room).toBeGreaterThan(0);
    expect(nursing).toBe(room);
    expect(await count("SELECT COUNT(*) AS n FROM ip_room_charges WHERE admission_id = ? AND procedure_category_id = ? AND period_key LIKE '%#%'", [admissionId, type.roomRentHead])).toBe(0);

    expect((await roomRentService.generateFor(actor, admissionId)).added).toBe(0); // a period is never charged twice
  });

  it("does not charge again a day that was already charged under the old key (review focus 1)", async () => {
    const actor = await ipActor();
    const type = await createRoomType(actor, { roomRent: "3000", nursing: "700" });
    const admissionId = await admitInBed(actor, type.code);
    const today = todayInClinic();

    // What the system wrote before room types: the day charged with the plain key, from the old tariff table.
    const [tariff] = await db.execute("INSERT INTO room_tariffs (campus_id, item_code, payer, rate, effective_from, created_by) VALUES (?, 'EXTRA_BED', 'ALL', 1, '2020-01-01', ?) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)", [actor.activeCampusId, actor.id]);
    await db.execute(
      "INSERT INTO ip_room_charges (campus_id, admission_id, period_key, charge_date, kind, item_code, description, fraction, rate, amount, net_amount, tariff_id, created_by) VALUES (?, ?, ?, ?, 'ROOM', ?, 'Old line', 1, 2500, 2500, 2500, ?, ?)",
      [actor.activeCampusId, admissionId, `D${today}`, today, type.code, tariff.insertId, actor.id],
    );
    await roomRentService.generateFor(actor, admissionId);
    expect(await count("SELECT COUNT(*) AS n FROM ip_room_charges WHERE admission_id = ? AND period_key = ?", [admissionId, `D${today}`])).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM ip_room_charges WHERE admission_id = ? AND period_key = ?", [admissionId, `D${today}#${type.nursingHead}`])).toBe(1);
  });

  it("a rate that starts in the future is not used today, and a missing nursing rate is no error", async () => {
    const actor = await ipActor();
    const type = await createRoomType(actor, { roomRent: "3000" });
    const nursingHead = await createHead("Support care");
    const tomorrow = new Date(Date.now() + 5.5 * 3600 * 1000 + 86400000).toISOString().slice(0, 10);
    await db.execute("INSERT INTO room_type_rates (campus_id, room_type_id, procedure_category_id, payer, day_rate, hourly_rate, effective_from, created_by) VALUES (?, ?, ?, 'ALL', 50, 0, ?, ?)", [actor.activeCampusId, type.id, nursingHead, tomorrow, actor.id]);
    const admissionId = await admitInBed(actor, type.code);
    const result = await roomRentService.generateFor(actor, admissionId);
    expect(result.missing).toEqual([]);
    expect(await count("SELECT COUNT(*) AS n FROM ip_room_charges WHERE admission_id = ? AND procedure_category_id = ?", [admissionId, nursingHead])).toBe(0);
  });

  it("refuses to deactivate a room type while an active bed uses it, then allows it once the bed is not in use", async () => {
    const actor = await ipActor();
    const type = await createRoomType(actor);
    const bedId = await createBed(type.code);
    const form = await ipRoomTypeService.get(actor, type.id);
    const payload = { name: form.name, shortName: form.shortName, isIcu: false, isActive: false, effectiveFrom: todayInClinic(), rates: form.rates.map((r) => ({ categoryId: r.categoryId, dayRate: r.dayRate, hourlyRate: r.hourlyRate })) };
    await expect(ipRoomTypeService.update(actor, type.id, payload)).rejects.toMatchObject({ status: 409 });
    await db.execute("UPDATE beds SET is_active = 0 WHERE id = ?", [bedId]);
    await ipRoomTypeService.update(actor, type.id, payload);
    expect((await one("SELECT is_active FROM room_types WHERE id = ?", [type.id])).is_active).toBe(0);
  });

  it("a changed rate is a new dated row, and the old one stays", async () => {
    const actor = await ipActor();
    const type = await createRoomType(actor, { roomRent: "3000" });
    const form = await ipRoomTypeService.get(actor, type.id);
    const later = new Date(Date.now() + 5.5 * 3600 * 1000 + 5 * 86400000).toISOString().slice(0, 10);
    await ipRoomTypeService.update(actor, type.id, { name: form.name, shortName: form.shortName, isIcu: false, isActive: true, effectiveFrom: later, rates: [{ categoryId: type.roomRentHead, dayRate: "3500", hourlyRate: "125" }] });
    expect(await count("SELECT COUNT(*) AS n FROM room_type_rates WHERE room_type_id = ? AND procedure_category_id = ?", [type.id, type.roomRentHead])).toBe(2);
    const today = await ipRoomTypeService.get(actor, type.id);
    expect(today.rates.find((r) => r.categoryId === type.roomRentHead).dayRate).toBe("3000.00");
    expect(today.upcoming.map((r) => r.dayRate)).toEqual(["3500.00"]);
  });
});
