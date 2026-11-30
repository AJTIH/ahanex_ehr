// Sample data for the Clinic module, for a development or demo database: more master rows, four doctors with weekly schedules,
// fees (default, per doctor, Staff free, Senior half) and eight registered patients who each book a first consultation.
// It goes through the app's own services as the first administrator, so numbering, rules and audit rows are the real ones.
// Run: npm run db:seed:sample   (after db:migrate and db:seed). Safe to run again: rows that exist are skipped, and patients are
// recognised by their mobile number. It writes to the database in .env (DB_NAME), so do not run it against a live clinic.
import { describe, it, expect, vi } from "vitest";
// There is no web request here: the audit rows record a local address.
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "127.0.0.1" }), cookies: async () => ({ get: () => undefined }) }));

import { actorFor } from "../../test-support/integration-actor.js";
import { db } from "@/lib/db/mysql";
import { clinicMasterService } from "@/features/clinic-master/services/clinicMasterService";
import { doctorService } from "@/features/doctor/services/doctorService";
import { feeService } from "@/features/consultation-fee/services/feeService";
import { settingService } from "@/features/consultation-setting/services/settingService";
import { patientService } from "@/features/patient/services/patientService";
import { visitService } from "@/features/visit/services/visitService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";

const log = (...a) => console.log("[sample]", ...a);
const isDuplicate = (e) => /already|exists|duplicate/i.test(String(e?.message ?? ""));
async function once(label, fn) {
  try {
    return await fn();
  } catch (e) {
    if (isDuplicate(e)) return null;
    throw new Error(`${label}: ${e.message}`);
  }
}

const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const weekdayOf = (iso) => ((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7) + 1; // Monday = 1 ... Sunday = 7

const CATEGORIES = [["CHILD", "Child (under 12)"], ["CORPORATE", "Corporate"]];
const RELATIONSHIPS = [["NEIGHBOUR", "Neighbour"], ["GUARDIAN", "Guardian"]];

// morning / evening: [mode, value] on Monday to Saturday; Sunday is off.
const DOCTORS = [
  { fullName: "Dr. Anitha Menon", qualification: "MBBS, MD", speciality: "General Medicine", registrationNo: "KMC10021", mobileNo: "9847011001", new: "300", revisit: "150", morning: ["TOKEN", 30], evening: ["TOKEN", 20] },
  { fullName: "Dr. Rajesh Nair", qualification: "MBBS, DCH", speciality: "Paediatrics", registrationNo: "KMC10234", mobileNo: "9847011002", new: "350", revisit: "175", morning: ["TOKEN", 25], evening: ["SLOT", 15] },
  { fullName: "Dr. Sheela Thomas", qualification: "MBBS, MS", speciality: "Obstetrics and Gynaecology", registrationNo: "KMC10456", mobileNo: "9847011003", new: "500", revisit: "250", morning: ["SLOT", 20], evening: ["OFF", null] },
  { fullName: "Dr. Faisal Rahman", qualification: "MBBS, MS Ortho", speciality: "Orthopaedics", registrationNo: "KMC10789", mobileNo: "9847011004", new: "600", revisit: "300", morning: ["OFF", null], evening: ["TOKEN", 15] },
];

// [name, gender, dateOfBirth, mobile, category code, doctor index, session code, payment mode, address line, city, allergy]
const PATIENTS = [
  ["Arun Kumar", "MALE", "1985-03-14", "9846100001", "GENERAL", 0, "MORNING", "CASH", "12 Temple Road", "Thiruvananthapuram", ["Penicillin", "Rash", "MODERATE"]],
  ["Lakshmi Devi", "FEMALE", "1952-11-02", "9846100002", "SENIOR", 0, "MORNING", "UPI", "7 Beach Road", "Kovalam", null],
  ["Baby Aadhya S", "FEMALE", "2021-06-20", "9846100003", "CHILD", 1, "MORNING", "CASH", "45 Lake View", "Thiruvananthapuram", null],
  ["Mohammed Shafi", "MALE", "1978-08-09", "9846100004", "GENERAL", 3, "EVENING", "CARD", "3 Market Junction", "Attingal", ["Sulfa drugs", "Breathing difficulty", "SEVERE"]],
  ["Reshma Pillai", "FEMALE", "1992-01-25", "9846100005", "STAFF", 2, "MORNING", "CASH", "21 Garden Lane", "Nedumangad", null],
  ["Thomas George", "MALE", "1965-05-30", "9846100006", "INSURED", 3, "EVENING", "UPI", "9 Church Street", "Varkala", null],
  ["Nisha Raj", "FEMALE", "1989-12-12", "9846100007", "CORPORATE", 1, "EVENING", null, "58 Tech Park Road", "Thiruvananthapuram", null],
  ["Gopalan Nair", "MALE", "1948-09-03", "9846100008", "SENIOR", 0, "EVENING", "CASH", "2 Mill Road", "Neyyattinkara", ["Aspirin", "Stomach upset", "MILD"]],
];

describe("clinic sample data", () => {
  it("loads the masters, doctors, schedules, fees and patients", { timeout: 300_000 }, async () => {
    const [[admin]] = await db.execute("SELECT id FROM users WHERE username = 'admin' LIMIT 1");
    const [[campus]] = await db.execute("SELECT id FROM campuses ORDER BY id LIMIT 1");
    const actor = await actorFor(admin.id, campus.id);

    // --- the short masters
    for (const [code, name] of CATEGORIES) await once("category", () => clinicMasterService.create(actor, "patient-categories", { code, name, flag: false }));
    for (const [code, name] of RELATIONSHIPS) await once("relationship", () => clinicMasterService.create(actor, "relationships", { code, name, flag: false }));
    const categories = new Map((await clinicMasterService.list(actor, "patient-categories")).map((c) => [c.code, c.id]));
    const relationships = new Map((await clinicMasterService.list(actor, "relationships")).map((r) => [r.code, r.id]));
    log("categories", [...categories.keys()].join(", "));

    // --- settings, sessions
    await settingService.updateSettings(actor, { freeRevisitDays: 7, bookAheadDays: 14, allowOverLimit: false });
    const sessions = new Map((await settingService.listSessions(actor)).map((s) => [s.code, s.id]));

    // --- doctors and their weeks
    const existing = await doctorService.list(actor);
    const doctorIds = [];
    for (const d of DOCTORS) {
      let row = existing.find((x) => x.fullName === d.fullName);
      if (!row) {
        const { new: _n, revisit: _r, morning: _m, evening: _e, ...profile } = d;
        row = await doctorService.create(actor, profile);
      }
      doctorIds.push(row.id);
      const cells = [];
      for (let weekday = 1; weekday <= 7; weekday += 1) {
        for (const [code, cfg] of [["MORNING", d.morning], ["EVENING", d.evening]]) {
          const [mode, value] = weekday === 7 ? ["OFF", null] : cfg;
          cells.push({ weekday, sessionId: sessions.get(code), mode, value });
        }
      }
      await settingService.saveSchedule(actor, { doctorId: row.id, cells });
    }
    log("doctors", doctorIds.join(", "));

    // --- fees: a default for the clinic, one per doctor, Staff free and Senior half at every doctor
    const from = todayInClinic();
    const setFee = (feeType, doctorId, categoryId, amount) => once("fee", () => feeService.set(actor, { feeType, doctorId, categoryId, amount, effectiveFrom: from }));
    await setFee("REGISTRATION", null, null, "100");
    await setFee("REGISTRATION", null, categories.get("STAFF"), "0");
    await setFee("REGISTRATION", null, categories.get("SENIOR"), "50");
    await setFee("CONSULTATION_NEW", null, null, "300");
    await setFee("CONSULTATION_REVISIT", null, null, "150");
    for (const [i, d] of DOCTORS.entries()) {
      const id = doctorIds[i];
      await setFee("CONSULTATION_NEW", id, null, d.new);
      await setFee("CONSULTATION_REVISIT", id, null, d.revisit);
      await setFee("CONSULTATION_NEW", id, categories.get("STAFF"), "0");
      await setFee("CONSULTATION_REVISIT", id, categories.get("STAFF"), "0");
      await setFee("CONSULTATION_NEW", id, categories.get("SENIOR"), String(Number(d.new) / 2));
      await setFee("CONSULTATION_REVISIT", id, categories.get("SENIOR"), String(Number(d.revisit) / 2));
    }

    // --- patients: each books the next working day the doctor sits in the chosen session
    let registered = 0;
    for (const [name, gender, dob, mobile, categoryCode, doctorIndex, sessionCode, payMode, line1, city, allergy] of PATIENTS) {
      const [[found]] = await db.execute("SELECT id FROM patients WHERE campus_id = ? AND mobile_no = ? AND full_name = ? LIMIT 1", [campus.id, mobile, name]);
      if (found) continue;
      const doctor = DOCTORS[doctorIndex];
      const doctorId = doctorIds[doctorIndex];
      const sessionId = sessions.get(sessionCode);
      const cfg = sessionCode === "MORNING" ? doctor.morning : doctor.evening;
      expect(cfg[0], `${doctor.fullName} must sit in ${sessionCode}`).not.toBe("OFF");

      let visitDate = addDays(todayInClinic(), 1);
      while (weekdayOf(visitDate) === 7) visitDate = addDays(visitDate, 1);

      let slotStart = null;
      if (cfg[0] === "SLOT") {
        const day = await visitService.availability(actor, { doctorId, visitDate });
        const sitting = day.sessions.find((s) => s.id === sessionId || s.sessionId === sessionId);
        slotStart = sitting?.slots?.find((s) => !s.taken && !s.past)?.start ?? null;
        expect(slotStart, "a free slot").not.toBeNull();
      }

      const categoryId = categories.get(categoryCode);
      const fees = await visitService.quote(actor, { doctorId, visitDate, categoryId, withRegistration: true });
      const payments = payMode && Number(fees.totalAmount) > 0 ? [{ mode: payMode, amount: String(fees.totalAmount), reference: payMode === "CASH" ? null : `SAMPLE${mobile.slice(-4)}` }] : [];

      await patientService.register(actor, {
        fullName: name,
        gender,
        dateOfBirth: dob,
        mobileNo: mobile,
        email: null,
        categoryId,
        address: { line1, city, district: "Thiruvananthapuram", state: "Kerala", pincode: "695001" },
        emergencyContact: { contactName: `${name.split(" ")[0]}'s family`, relationshipId: relationships.get("SPOUSE"), mobileNo: `98470${mobile.slice(-5)}` },
        allergies: allergy ? [{ allergen: allergy[0], reaction: allergy[1], severity: allergy[2] }] : [],
        consultation: { doctorId, visitDate, sessionId, slotStart, payments },
      });
      registered += 1;
    }
    log("patients registered now:", registered);
  });
});
