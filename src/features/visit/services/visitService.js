import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as doctorRepository from "@/features/doctor/repositories/doctorRepository";
import * as patientRepository from "@/features/patient/repositories/patientRepository";
import { feeService } from "@/features/consultation-fee/services/feeService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { numberingService } from "@/features/numbering-series/services/numberingService";
import * as settingRepository from "@/features/consultation-setting/repositories/settingRepository";
import { hhmm, minutesOf, slotsFor, weekdayOf } from "@/features/consultation-setting/rules/schedule-rules";
import { PAGE_SIZE, pageWindow, parsePage, parsePageSize } from "@/lib/pagination";
import { VISIT_SERIES } from "@/features/visit/constants/visit-constants";
import * as visitRepository from "@/features/visit/repositories/visitRepository";
import { addDays, fromPaise, isFreeRevisit, lowestFreeToken, nowMinutesInClinic, overLimitToken, paymentStatus, sumAmounts, toPaise } from "@/features/visit/rules/visit-rules";
import { moveBookingSchema, appointmentListSchema, appointmentSchema, availabilitySchema, boardSchema, bulkCancelAppointmentsSchema, cancelAppointmentSchema, transferAppointmentsSchema, bookVisitSchema, cancelVisitSchema, paymentSchema, quoteSchema } from "@/features/visit/validations/visit-validation";

// The one owner of op_visits, the token counters and visit_payments. Booking is ONE transaction: the visit number, the token or slot,
// the fees as charged that day and every payment are written together with their audit rows, or nothing is. Visits and payments are
// never edited or deleted here. Audit rows name ids and numbers, never patient names.

const visitNotFound = () => new AppError("Visit not found.", { code: "VISIT_NOT_FOUND", status: 404 });
const sessionFull = (limit) => new AppError(`All ${limit} tokens of this session are given. Choose another session or day.`, { code: "SESSION_FULL", status: 409 });
const tokenTaken = () => new AppError("That token was just given to another patient. Try again.", { code: "TOKEN_TAKEN", status: 409 });
const slotTaken = () => new AppError("That time was just taken by another patient. Choose another time.", { code: "SLOT_TAKEN", status: 409 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

async function loadDoctor(actor, id) {
  const doctor = await doctorRepository.getDoctor(id);
  if (!doctor || doctor.campusId !== Number(actor.activeCampusId)) throw errors.validation("Choose a doctor.");
  if (!doctor.isActive) throw errors.validation("This doctor is not in use.");
  return doctor;
}

// Today up to `bookAheadDays` days ahead, never the past.
function assertDateInWindow(visitDate, settings) {
  const today = todayInClinic();
  if (visitDate < today) throw errors.validation("A visit cannot be booked for a day that has passed.");
  if (visitDate > addDays(today, settings.bookAheadDays)) {
    throw errors.validation(settings.bookAheadDays === 0 ? "Visits can be booked for today only." : `Visits can be booked up to ${settings.bookAheadDays} days ahead.`);
  }
}

// The session the doctor sits in on that day (and how: token or slot), or a plain refusal.
async function findSitting(actor, doctorId, visitDate, sessionId) {
  const session = await settingRepository.getSession(sessionId);
  if (!session || session.campusId !== Number(actor.activeCampusId) || !session.isActive) throw errors.validation("Choose a session.");
  const schedules = await settingRepository.listSchedules(doctorId);
  const row = schedules.find((s) => s.isActive && s.sessionId === session.id && s.weekday === weekdayOf(visitDate));
  if (!row) throw errors.validation(`The doctor does not sit in the ${session.name} session on that day.`);
  return { session, row };
}

// The fees of a booking. A patient registered earlier has a history (a first visit is NEW, later ones REVISIT, and a revisit to the same
// doctor inside the free window costs nothing); a patient being registered right now has none.
async function computeFees(conn, { campusId, doctorId, categoryId, patientId = null, visitDate, withRegistration, settings }) {
  const prior = patientId ? await visitRepository.priorVisits({ patientId, doctorId, beforeOrOn: visitDate }, conn) : { any: false, lastWithDoctor: null };
  const visitType = prior.any ? "REVISIT" : "NEW";
  const registrationFee = withRegistration ? (await feeService.quote(conn, { campusId, feeType: "REGISTRATION", categoryId, onDate: visitDate })).amount : "0.00";
  const freeRevisit = isFreeRevisit({ visitType, freeDays: settings.freeRevisitDays, lastVisitDate: prior.lastWithDoctor, visitDate });
  const consultationFee = freeRevisit
    ? "0.00"
    : (await feeService.quote(conn, { campusId, feeType: visitType === "NEW" ? "CONSULTATION_NEW" : "CONSULTATION_REVISIT", doctorId, categoryId, onDate: visitDate })).amount;
  return { visitType, registrationFee, consultationFee, totalAmount: sumAmounts([registrationFee, consultationFee]), freeRevisit };
}

// What is still held for the visit: payments taken minus refunds given back.
const heldAmount = (visit) => fromPaise(Math.max(toPaise(visit.paidAmount) - toPaise(visit.refundedAmount ?? "0"), 0));

// What a cancellation gives back (owner decision 2026-11-29: only the consultation receipt is refunded). The registration fee belongs to the
// registration of the patient, which a cancelled visit does not undo, so it is kept: the money is counted as paying the registration fee
// first, and only what was paid beyond it goes back. A revisit has no registration fee, so all of it goes back.
const refundableAmount = (visit) => fromPaise(Math.max(toPaise(heldAmount(visit)) - toPaise(visit.registrationFee ?? "0"), 0));

function summary(visit, payments, refunds = []) {
  const cancelled = visit.status === "CANCELLED";
  const held = heldAmount(visit);
  return {
    ...visit,
    payments,
    refunds,
    heldAmount: held,
    refundable: visit.status === "BOOKED" ? refundableAmount(visit) : "0.00",
    paymentStatus: cancelled ? "CANCELLED" : paymentStatus(visit.totalAmount, held),
    balance: cancelled ? "0.00" : fromPaise(Math.max(toPaise(visit.totalAmount) - toPaise(held), 0)),
  };
}

async function takePayments(conn, actor, visit, payments) {
  const taken = [];
  for (const payment of payments) {
    const { formatted: receiptNo } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: VISIT_SERIES.RECEIPT });
    const id = await visitRepository.insertPayment({ campusId: actor.activeCampusId, visitId: visit.id, receiptNo, amount: payment.amount, mode: payment.mode, reference: payment.reference, receivedBy: actor.id }, conn);
    await audit(actor, conn, {
      eventType: "VISIT_PAYMENT_TAKEN",
      entityType: "visit_payments",
      entityId: id,
      summary: `Payment ${receiptNo} taken for visit ${visit.visitNo}`,
      newValues: { visitId: visit.id, receiptNo, mode: payment.mode, amount: payment.amount },
    });
    taken.push({ id, receiptNo, amount: payment.amount, mode: payment.mode, reference: payment.reference });
  }
  return taken;
}

// The free token or time a booking is being moved to, checked inside the caller's transaction (which locks the session day first):
// it must fit the booking's mode, differ from the current one, be inside the session, not be in the past today, and be free (visits and held
// appointments both count). Returns { tokenNo, slotStart: "HH:MM:SS" | null, slotEnd }.
async function pickFree(conn, { doctorId, visitDate, session, row, mode, current }, data) {
  await visitRepository.lockSessionDay({ doctorId, visitDate, sessionId: session.id }, conn);
  if (mode === "TOKEN") {
    if (data.tokenNo === null) throw errors.validation("Choose a free token.");
    if (data.tokenNo === current.tokenNo) throw errors.validation("Choose a different token number.");
    if (data.tokenNo > row.maxTokens) throw errors.validation(`Token numbers go up to ${row.maxTokens} in this session.`);
    const live = await visitRepository.liveTokens({ doctorId, visitDate, sessionId: session.id }, conn);
    if (live.includes(data.tokenNo)) throw errors.validation(`Token ${data.tokenNo} is already booked. Choose a free token.`);
    return { tokenNo: data.tokenNo, slotStart: null, slotEnd: null };
  }
  if (data.slotStart === null) throw errors.validation("Choose a free time.");
  if (data.slotStart === String(current.slotStart ?? "").slice(0, 5)) throw errors.validation("Choose a different time.");
  const slot = slotsFor(session, row.slotMinutes).find((x) => x.start === data.slotStart);
  if (!slot) throw errors.validation("Choose a time slot of this session.");
  if (visitDate === todayInClinic() && minutesOf(slot.start) <= nowMinutesInClinic()) throw errors.validation("That time has already passed. Choose a later time.");
  const taken = await visitRepository.takenSlots({ doctorId, visitDate }, conn);
  if (taken.includes(slot.start)) throw errors.validation(`${slot.start} is already booked. Choose a free time.`);
  return { tokenNo: null, slotStart: `${slot.start}:00`, slotEnd: `${slot.end}:00` };
}

// Locks the selected appointments and checks they are all this campus's and still BOOKED (inside the caller's transaction).
async function lockSelection(conn, actor, ids) {
  const rows = await visitRepository.lockAppointments(ids, conn);
  if (rows.length !== ids.length || rows.some((r) => r.campusId !== Number(actor.activeCampusId))) throw new AppError("Appointment not found.", { code: "APPOINTMENT_NOT_FOUND", status: 404 });
  const gone = rows.filter((r) => r.status !== "BOOKED").length;
  if (gone > 0) throw errors.validation(`${gone} of the selected appointments ${gone === 1 ? "is" : "are"} no longer booked. Reload the screen.`);
  return rows;
}

// The sessions a doctor sits in on a day with the free tokens or time slots (a cancelled visit's token or slot counts as free). Read only.
// `freeTokens` and `bookedTokens` list the free and the taken token numbers so the Appointment screen can show every token and mark the booked ones.
async function offeredSessions(actor, doctor, visitDate, { withHolders = false, withPatients = false } = {}) {
  const weekday = weekdayOf(visitDate);
  const isToday = visitDate === todayInClinic();
  const nowMinutes = nowMinutesInClinic();
  const [sessions, schedules, tokens, taken, holders] = await Promise.all([
    settingRepository.listSessions(actor.activeCampusId),
    settingRepository.listSchedules(doctor.id),
    visitRepository.liveTokensByDay({ doctorId: doctor.id, visitDate }),
    visitRepository.takenSlots({ doctorId: doctor.id, visitDate }),
    withHolders ? visitRepository.holdersByDay({ doctorId: doctor.id, visitDate }) : Promise.resolve({ tokens: {}, slots: {} }),
  ]);
  const takenSet = new Set(taken);
  // Who holds a token or slot: a held appointment ("APPOINTMENT") or a real visit ("VISIT"). Everyone who books sees which; the person's name, UHID and
  // mobile number only go to someone who may view patients (`hidden` marks the others).
  const shape = (h) => (!h ? null : withPatients ? { ...h, hidden: false } : { kind: h.kind, visitId: h.visitId, appointmentId: h.appointmentId, uhid: null, name: null, mobileNo: null, hidden: true });

  return sessions
    .filter((s) => s.isActive)
    .map((session) => {
      const row = schedules.find((r) => r.isActive && r.weekday === weekday && r.sessionId === session.id);
      if (!row) return null;
      const base = { sessionId: session.id, name: session.name, startTime: hhmm(session.startTime), endTime: hhmm(session.endTime), mode: row.mode, closed: isToday && nowMinutes >= minutesOf(session.endTime) };
      if (row.mode === "TOKEN") {
        const live = tokens[session.id] ?? [];
        const next = lowestFreeToken(live, row.maxTokens);
        const liveSet = new Set(live);
        const freeTokens = Array.from({ length: row.maxTokens }, (_, i) => i + 1).filter((n) => !liveSet.has(n));
        return { ...base, maxTokens: row.maxTokens, nextToken: next, tokensLeft: row.maxTokens - live.filter((t) => t <= row.maxTokens).length, full: next === null, freeTokens, bookedTokens: [...liveSet].filter((n) => n <= row.maxTokens).sort((a, b) => a - b), holders: Object.fromEntries(Object.entries(holders.tokens[session.id] ?? {}).map(([n, h]) => [n, shape(h)])) };
      }
      const slots = slotsFor(session, row.slotMinutes).map((slot) => ({ ...slot, taken: takenSet.has(slot.start), holder: shape(holders.slots[slot.start]), past: isToday && minutesOf(slot.start) <= nowMinutes }));
      return { ...base, slotMinutes: row.slotMinutes, slots, slotsLeft: slots.filter((s) => !s.taken && !s.past).length };
    })
    .filter(Boolean);
}

export const visitService = {
  // For the consultation service, inside its own transaction: the doctor finished the visit. Returns false when it was no longer booked.
  async markCompleted(conn, visitId) {
    return visitRepository.markCompleted(visitId, conn);
  },

  // The choices and limits for the booking forms: the active doctors, the latest day a visit can be booked, and whether this user can take money.
  async formOptions(actor) {
    await requirePermission(actor, "VISIT.ADD");
    const [doctors, settings] = await Promise.all([doctorRepository.listDoctors(actor.activeCampusId, { activeOnly: true }), settingRepository.getSettings(actor.activeCampusId)]);
    const today = todayInClinic();
    return {
      doctors: doctors.map((d) => ({ id: d.id, name: d.fullName, speciality: d.speciality })),
      today,
      lastDate: addDays(today, settings.bookAheadDays),
      canTakePayments: hasPermission(actor, "VISIT.PAYMENT.ADD"),
    };
  },

  // What the form shows for a doctor and a date: the sessions the doctor sits in, the next token and tokens left, or the free time slots,
  // and the doctor's details for the info card. Read only.
  async availability(actor, input) {
    await requirePermission(actor, "VISIT.ADD");
    const data = availabilitySchema.parse(input);
    const doctor = await loadDoctor(actor, data.doctorId);
    const settings = await settingRepository.getSettings(actor.activeCampusId);
    assertDateInWindow(data.visitDate, settings);

    const offered = await offeredSessions(actor, doctor, data.visitDate);

    return {
      doctor: { id: doctor.id, fullName: doctor.fullName, qualification: doctor.qualification, speciality: doctor.speciality, registrationNo: doctor.registrationNo, photoVersion: doctor.photoFileName },
      visitDate: data.visitDate,
      sessions: offered,
      canGoOverLimit: settings.allowOverLimit && hasPermission(actor, "VISIT.OVERLIMIT.ADD"),
    };
  },

  // Holds a token or time slot for a person (a new one by name and mobile number, or a returning patient). It creates NO patient and NO visit
  // and takes no fee: registration and the visit happen later at the desk. The token or slot counts as taken at once (see the repository).
  async bookAppointment(actor, input) {
    await requirePermission(actor, "VISIT.ADD");
    const data = appointmentSchema.parse(input);
    const doctor = await loadDoctor(actor, data.doctorId);
    const settings = await settingRepository.getSettings(actor.activeCampusId);
    assertDateInWindow(data.visitDate, settings);
    const { session, row } = await findSitting(actor, doctor.id, data.visitDate, data.sessionId);

    const isToday = data.visitDate === todayInClinic();
    const nowMinutes = nowMinutesInClinic();
    if (isToday && nowMinutes >= minutesOf(session.endTime)) throw errors.validation(`The ${session.name} session has ended for today.`);

    let personName = data.fullName;
    let mobileNo = data.mobileNo;
    if (data.patientId) {
      const patient = await patientRepository.getPatientById(data.patientId);
      if (!patient || patient.campusId !== Number(actor.activeCampusId)) throw errors.validation("Patient not found.");
      if (!patient.isActive) throw errors.validation("This patient is inactive. Reactivate the patient first.");
      personName = patient.fullName;
      mobileNo = patient.mobileNo;
    }

    return withTransaction(async (conn) => {
      let tokenNo = null;
      let slot = null;
      if (row.mode === "TOKEN") {
        const day = { doctorId: doctor.id, visitDate: data.visitDate, sessionId: session.id };
        await visitRepository.lockSessionDay(day, conn); // bookings of this doctor, day and session queue up here until the transaction ends
        const live = await visitRepository.liveTokens(day, conn);
        if (data.tokenNo) {
          if (data.tokenNo > row.maxTokens || live.includes(data.tokenNo)) throw tokenTaken();
          tokenNo = data.tokenNo;
        } else {
          tokenNo = lowestFreeToken(live, row.maxTokens);
          if (tokenNo === null) throw sessionFull(row.maxTokens);
        }
      } else {
        slot = slotsFor(session, row.slotMinutes).find((s) => s.start === data.slotStart);
        if (!slot) throw errors.validation("Choose a time slot of this session.");
        if (isToday && minutesOf(slot.start) <= nowMinutes) throw errors.validation("That time has already passed. Choose a later time.");
        await visitRepository.lockSessionDay({ doctorId: doctor.id, visitDate: data.visitDate, sessionId: session.id }, conn);
        const taken = await visitRepository.takenSlots({ doctorId: doctor.id, visitDate: data.visitDate }, conn);
        if (taken.includes(slot.start)) throw slotTaken();
      }

      let id;
      try {
        id = await visitRepository.insertAppointment(
          { campusId: actor.activeCampusId, doctorId: doctor.id, appointmentDate: data.visitDate, sessionId: session.id, bookingMode: row.mode, tokenNo, slotStart: slot ? `${slot.start}:00` : null, slotEnd: slot ? `${slot.end}:00` : null, patientId: data.patientId, personName, mobileNo, createdBy: actor.id },
          conn,
        );
      } catch (error) {
        if (isDuplicateEntryError(error)) throw row.mode === "TOKEN" ? tokenTaken() : slotTaken();
        throw error;
      }
      await audit(actor, conn, {
        eventType: "APPOINTMENT_BOOKED",
        entityType: "op_appointments",
        entityId: id,
        summary: `Appointment ${id} booked`,
        newValues: { doctorId: doctor.id, appointmentDate: data.visitDate, sessionId: session.id, tokenNo, patientId: data.patientId },
      });
      return { appointmentId: id, doctorId: doctor.id, visitDate: data.visitDate, sessionName: session.name, bookingMode: row.mode, tokenNo, slotStart: slot?.start ?? null, slotEnd: slot?.end ?? null };
    });
  },

  // Cancels a BOOKED appointment: its token or slot is free again at once. Names and numbers stay out of the audit row.
  async cancelAppointment(actor, appointmentId, input) {
    await requirePermission(actor, "VISIT.CANCEL.ADD");
    const data = cancelAppointmentSchema.parse(input);
    return withTransaction(async (conn) => {
      await visitRepository.lockAppointment(appointmentId, conn);
      const appointment = await visitRepository.getAppointment(appointmentId, conn);
      if (!appointment || appointment.campusId !== Number(actor.activeCampusId)) throw new AppError("Appointment not found.", { code: "APPOINTMENT_NOT_FOUND", status: 404 });
      if (appointment.status !== "BOOKED") throw errors.validation(appointment.status === "CANCELLED" ? "This appointment is already cancelled." : "Only a booked appointment can be cancelled.");
      const done = await visitRepository.cancelAppointment({ id: appointment.id, userId: actor.id, reason: data.reason }, conn);
      if (!done) throw errors.conflict("This appointment was just cancelled by someone else.");
      await audit(actor, conn, {
        eventType: "APPOINTMENT_CANCELLED",
        entityType: "op_appointments",
        entityId: appointment.id,
        summary: `Appointment ${appointment.id} cancelled`,
        newValues: { reason: data.reason },
      });
      return { appointmentId: appointment.id };
    });
  },

  // Cancels several held appointments at once ("delete" from the Appointment screen): all or none. Real visits are never touched here.
  async cancelAppointments(actor, input) {
    await requirePermission(actor, "VISIT.CANCEL.ADD");
    const data = bulkCancelAppointmentsSchema.parse(input);
    return withTransaction(async (conn) => {
      const rows = await lockSelection(conn, actor, data.ids);
      for (const appointment of rows) {
        const done = await visitRepository.cancelAppointment({ id: appointment.id, userId: actor.id, reason: data.reason }, conn);
        if (!done) throw errors.conflict("An appointment was just cancelled by someone else. Reload the screen.");
        await audit(actor, conn, { eventType: "APPOINTMENT_CANCELLED", entityType: "op_appointments", entityId: appointment.id, summary: `Appointment ${appointment.id} cancelled`, newValues: { reason: data.reason, bulk: true } });
      }
      return { count: rows.length };
    });
  },

  // Moves several held appointments to another doctor (of the same or another department) and session on the same day. Each takes the next free
  // token (or time) of the target session, in the order of its old number. All or none: if the target has too few free, nothing moves.
  async transferAppointments(actor, input) {
    await requirePermission(actor, "VISIT.ADD");
    const data = transferAppointmentsSchema.parse(input);
    const doctor = await loadDoctor(actor, data.doctorId);
    const settings = await settingRepository.getSettings(actor.activeCampusId);
    return withTransaction(async (conn) => {
      const rows = await lockSelection(conn, actor, data.ids);
      const dates = new Set(rows.map((r) => r.appointmentDate));
      if (dates.size !== 1) throw errors.validation("Select appointments of one day to transfer them together.");
      const visitDate = rows[0].appointmentDate;
      assertDateInWindow(visitDate, settings);
      const { session, row } = await findSitting(actor, doctor.id, visitDate, data.sessionId);
      if (rows.every((r) => r.doctorId === doctor.id && r.sessionId === session.id)) throw errors.validation("Choose another doctor or session: these appointments are already there.");
      const isToday = visitDate === todayInClinic();
      const nowMinutes = nowMinutesInClinic();
      if (isToday && nowMinutes >= minutesOf(session.endTime)) throw errors.validation(`The ${session.name} session has ended for today.`);

      await visitRepository.lockSessionDay({ doctorId: doctor.id, visitDate, sessionId: session.id }, conn);
      // The oldest numbers go first, so the order of the queue is kept.
      const ordered = [...rows].sort((a, b) => (a.tokenNo ?? 0) - (b.tokenNo ?? 0) || String(a.slotStart ?? "").localeCompare(String(b.slotStart ?? "")) || a.id - b.id);
      let free;
      if (row.mode === "TOKEN") {
        const live = new Set(await visitRepository.liveTokens({ doctorId: doctor.id, visitDate, sessionId: session.id }, conn));
        free = Array.from({ length: row.maxTokens }, (_, i) => i + 1).filter((n) => !live.has(n));
      } else {
        const taken = new Set(await visitRepository.takenSlots({ doctorId: doctor.id, visitDate }, conn));
        free = slotsFor(session, row.slotMinutes).filter((s) => !taken.has(s.start) && !(isToday && minutesOf(s.start) <= nowMinutes));
      }
      if (free.length < ordered.length) {
        throw errors.validation(`${doctor.fullName} has only ${free.length} free ${row.mode === "TOKEN" ? "token" : "time"}${free.length === 1 ? "" : "s"} in the ${session.name} session, but ${ordered.length} are selected. Nothing was moved.`);
      }

      for (const [index, appointment] of ordered.entries()) {
        const target = free[index];
        const next = row.mode === "TOKEN" ? { tokenNo: target, slotStart: null, slotEnd: null } : { tokenNo: null, slotStart: `${target.start}:00`, slotEnd: `${target.end}:00` };
        let done;
        try {
          done = await visitRepository.moveAppointment({ id: appointment.id, doctorId: doctor.id, sessionId: session.id, bookingMode: row.mode, ...next }, conn);
        } catch (error) {
          if (isDuplicateEntryError(error)) throw row.mode === "TOKEN" ? tokenTaken() : slotTaken();
          throw error;
        }
        if (!done) throw errors.conflict("An appointment changed while moving. Reload the screen.");
        await audit(actor, conn, {
          eventType: "APPOINTMENT_TRANSFERRED",
          entityType: "op_appointments",
          entityId: appointment.id,
          summary: `Appointment ${appointment.id} transferred`,
          oldValues: { doctorId: appointment.doctorId, sessionId: appointment.sessionId, tokenNo: appointment.tokenNo, slotStart: appointment.slotStart },
          newValues: { doctorId: doctor.id, sessionId: session.id, tokenNo: row.mode === "TOKEN" ? target : null, slotStart: row.mode === "TOKEN" ? null : target.start },
        });
      }
      return { count: ordered.length, doctorId: doctor.id, sessionId: session.id };
    });
  },

  // Moves one held appointment to another free token (for example token 1 to token 5) or another free time, inside the same doctor and session.
  async moveAppointmentToken(actor, appointmentId, input) {
    await requirePermission(actor, "VISIT.ADD");
    const data = moveBookingSchema.parse(input);
    return withTransaction(async (conn) => {
      const [appointment] = await lockSelection(conn, actor, [Number(appointmentId)]);
      const { session, row } = await findSitting(actor, appointment.doctorId, appointment.appointmentDate, appointment.sessionId);
      const target = await pickFree(conn, { doctorId: appointment.doctorId, visitDate: appointment.appointmentDate, session, row, mode: appointment.bookingMode, current: { tokenNo: appointment.tokenNo, slotStart: appointment.slotStart } }, data);
      try {
        await visitRepository.moveAppointment({ id: appointment.id, doctorId: appointment.doctorId, sessionId: session.id, bookingMode: appointment.bookingMode, tokenNo: target.tokenNo, slotStart: target.slotStart, slotEnd: target.slotEnd }, conn);
      } catch (error) {
        if (isDuplicateEntryError(error)) throw row.mode === "TOKEN" ? tokenTaken() : slotTaken();
        throw error;
      }
      await audit(actor, conn, {
        eventType: "APPOINTMENT_TOKEN_CHANGED",
        entityType: "op_appointments",
        entityId: appointment.id,
        summary: `Appointment ${appointment.id} moved to another ${row.mode === "TOKEN" ? "token" : "time"}`,
        oldValues: { tokenNo: appointment.tokenNo, slotStart: appointment.slotStart },
        newValues: { tokenNo: target.tokenNo, slotStart: target.slotStart ? target.slotStart.slice(0, 5) : null },
      });
      return { appointmentId: appointment.id, tokenNo: target.tokenNo, slotStart: target.slotStart ? target.slotStart.slice(0, 5) : null };
    });
  },

  // Moves a BOOKED visit (a registration or revisit) to another free token or time inside the same doctor and session, for the Appointment screen's drag
  // and drop. Only the queue number or time changes: the visit number, fees and payments stay. Visits and held appointments both count as taken.
  async moveVisitToken(actor, visitId, input) {
    await requirePermission(actor, "VISIT.ADD");
    const data = moveBookingSchema.parse(input);
    return withTransaction(async (conn) => {
      await visitRepository.lockVisit(visitId, conn);
      const visit = await visitRepository.getVisit(visitId, conn);
      if (!visit || visit.campusId !== Number(actor.activeCampusId)) throw visitNotFound();
      if (visit.status !== "BOOKED") throw errors.validation("Only a booked visit can change its token or time.");
      const { session, row } = await findSitting(actor, visit.doctorId, visit.visitDate, visit.sessionId);
      const target = await pickFree(conn, { doctorId: visit.doctorId, visitDate: visit.visitDate, session, row, mode: visit.bookingMode, current: { tokenNo: visit.tokenNo, slotStart: visit.slotStart } }, data);
      try {
        const done =
          visit.bookingMode === "TOKEN"
            ? await visitRepository.setVisitToken({ id: visit.id, tokenNo: target.tokenNo }, conn)
            : await visitRepository.setVisitSlot({ id: visit.id, slotStart: target.slotStart, slotEnd: target.slotEnd }, conn);
        if (!done) throw errors.conflict("This visit changed while moving. Reload the screen.");
      } catch (error) {
        if (isDuplicateEntryError(error)) throw visit.bookingMode === "TOKEN" ? tokenTaken() : slotTaken();
        throw error;
      }
      await audit(actor, conn, {
        eventType: "VISIT_TOKEN_CHANGED",
        entityType: "op_visits",
        entityId: visit.id,
        summary: `Visit ${visit.visitNo} moved to another ${visit.bookingMode === "TOKEN" ? "token" : "time"}`,
        oldValues: { tokenNo: visit.tokenNo, slotStart: visit.slotStart ? String(visit.slotStart).slice(0, 5) : null },
        newValues: { tokenNo: target.tokenNo, slotStart: target.slotStart ? target.slotStart.slice(0, 5) : null },
      });
      return { visitId: visit.id, tokenNo: target.tokenNo, slotStart: target.slotStart ? target.slotStart.slice(0, 5) : null };
    });
  },

  // The held appointments of today, for the check-in list on the registration and Visit registration screens. Besides the booking right, the user needs
  // a patient right: someone who may only register new patients (PATIENT.ADD) sees just the appointments of people not registered yet; the appointments of
  // registered patients (their UHID and name) need the patient View right, like the board.
  async listAppointmentsForCheckIn(actor) {
    await requirePermission(actor, "VISIT.ADD");
    const canView = hasPermission(actor, "PATIENT.VIEW");
    if (!canView) await requirePermission(actor, "PATIENT.ADD");
    const rows = await visitRepository.listHeldAppointments({ campusId: actor.activeCampusId, date: todayInClinic() });
    return canView ? rows : rows.filter((r) => r.patientId === null);
  },

  // The held appointments of one returning patient from today on (the "already has an appointment" prompt after a UHID is entered). Needs the patient View right.
  async appointmentsForPatient(actor, patientId) {
    await requirePermission(actor, "VISIT.ADD");
    await requirePermission(actor, "PATIENT.VIEW");
    const patient = await patientRepository.getPatientById(Number(patientId));
    if (!patient || patient.campusId !== Number(actor.activeCampusId)) throw errors.validation("Patient not found.");
    return visitRepository.listHeldAppointments({ campusId: actor.activeCampusId, from: todayInClinic(), patientId: patient.id });
  },

  // One held appointment to check in (the screens open with it from the check-in list), or null when it is gone, not this campus's, or the user may not
  // see it (an appointment of a registered patient needs the patient View right).
  async getAppointmentForCheckIn(actor, appointmentId) {
    await requirePermission(actor, "VISIT.ADD");
    const canView = hasPermission(actor, "PATIENT.VIEW");
    if (!canView) await requirePermission(actor, "PATIENT.ADD");
    const found = await visitRepository.getHeldAppointment(actor.activeCampusId, Number(appointmentId));
    return found && (canView || found.patientId === null) ? found : null;
  },

  // The token list of one day as rows for a PDF or Excel file, narrowed like the screen's filters. Needs the booking right; names, UHIDs and
  // mobile numbers are included only for someone who may view patients. Every export is audited (counts only).
  async appointmentList(actor, input) {
    await requirePermission(actor, "VISIT.ADD");
    const data = appointmentListSchema.parse(input);
    const board = await visitService.board(actor, { visitDate: data.visitDate });
    const showPatients = hasPermission(actor, "PATIENT.VIEW");
    const rows = [];
    for (const spec of board.specialities) {
      if (data.speciality && spec.name !== data.speciality) continue;
      for (const doctor of spec.doctors) {
        if (data.doctorId && doctor.id !== data.doctorId) continue;
        for (const session of doctor.sessions) {
          if (data.sessionId && session.sessionId !== data.sessionId) continue;
          const entries = session.mode === "TOKEN"
            ? Array.from({ length: session.maxTokens }, (_, i) => ({ label: `Token ${i + 1}`, booked: session.bookedTokens.includes(i + 1), holder: session.holders?.[i + 1] ?? null }))
            : session.slots.filter((s) => !s.past || s.taken).map((s) => ({ label: `${s.start} - ${s.end}`, booked: s.taken, holder: s.holder ?? null }));
          for (const entry of entries) {
            if ((data.status === "booked" && !entry.booked) || (data.status === "vacant" && entry.booked)) continue;
            const holder = entry.holder;
            rows.push({
              speciality: spec.name,
              doctor: doctor.name,
              session: `${session.name} ${session.startTime}-${session.endTime}`,
              entry: entry.label,
              status: !entry.booked ? "Vacant" : holder?.kind === "VISIT" ? "Visit" : "Booked",
              kind: holder && !holder.hidden ? (holder.uhid ? "Revisit" : "New") : "",
              uhid: holder?.uhid ?? "",
              name: holder?.name ?? "",
              mobileNo: holder?.mobileNo ?? "",
            });
          }
        }
      }
    }
    await audit(actor, undefined, { eventType: "APPOINTMENT_LIST_EXPORTED", entityType: "op_appointments", summary: "Token list exported", newValues: { visitDate: data.visitDate, format: data.format, rows: rows.length } });
    return { visitDate: data.visitDate, format: data.format, rows, showPatients };
  },

  // The Appointment screen: every active doctor with the sessions, free tokens or free time slots of one day, grouped by speciality.
  // Needs the same right as booking. Read only.
  async board(actor, input) {
    await requirePermission(actor, "VISIT.ADD");
    const data = boardSchema.parse(input);
    const settings = await settingRepository.getSettings(actor.activeCampusId);
    assertDateInWindow(data.visitDate, settings);
    const doctors = await doctorRepository.listDoctors(actor.activeCampusId, { activeOnly: true });
    const withPatients = hasPermission(actor, "PATIENT.VIEW"); // who holds a booked token is shown only to someone who may view patients
    const cards = await Promise.all(
      doctors.map(async (d) => ({
        id: d.id,
        name: d.fullName,
        qualification: d.qualification,
        speciality: d.speciality?.trim() || "General",
        sessions: await offeredSessions(actor, d, data.visitDate, { withHolders: true, withPatients }),
      })),
    );
    const bySpeciality = new Map();
    for (const card of cards) {
      if (!bySpeciality.has(card.speciality)) bySpeciality.set(card.speciality, []);
      bySpeciality.get(card.speciality).push(card);
    }
    return {
      visitDate: data.visitDate,
      today: todayInClinic(),
      lastDate: addDays(todayInClinic(), settings.bookAheadDays),
      specialities: [...bySpeciality.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, list]) => ({ name, doctors: list })),
    };
  },

  // The fees the booking will charge, for the form. A registered patient is named by patientId (their category and history count);
  // a patient being registered is described by their category, and the registration fee is added when `withRegistration` is on.
  async quote(actor, input) {
    await requirePermission(actor, "VISIT.ADD");
    const data = quoteSchema.parse(input);
    const doctor = await loadDoctor(actor, data.doctorId);
    const settings = await settingRepository.getSettings(actor.activeCampusId);
    assertDateInWindow(data.visitDate, settings);

    let categoryId = data.categoryId;
    if (data.patientId) {
      const patient = await patientRepository.getPatientById(data.patientId);
      if (!patient || patient.campusId !== Number(actor.activeCampusId)) throw errors.validation("Patient not found.");
      categoryId = patient.categoryId;
    }
    const fees = await computeFees(undefined, { campusId: actor.activeCampusId, doctorId: doctor.id, categoryId, patientId: data.patientId ?? null, visitDate: data.visitDate, withRegistration: data.withRegistration && !data.patientId, settings });
    return fees;
  },

  // The booking itself, inside the CALLER's transaction (the register form books together with the patient, so a refused token or a missing
  // fee also undoes the registration). `patient`: { id, categoryId, campusId }. `input`: a consultationSchema payload. Not for use by a route:
  // use book() for a patient who already exists.
  async createVisit(conn, actor, { patient, input: givenInput, withRegistration = false }) {
    await requirePermission(actor, "VISIT.ADD");
    if (givenInput.payments.length > 0) await requirePermission(actor, "VISIT.PAYMENT.ADD");
    if (patient.campusId !== Number(actor.activeCampusId)) throw errors.validation("Patient not found.");

    // A check-in: the visit takes the held appointment's doctor, day, session and token or time (whatever the form sent for them is ignored). The
    // appointment is released first (so its own token is free for this visit) and linked to the visit once it exists, all in this transaction.
    let input = givenInput;
    let appointment = null;
    if (givenInput.appointmentId) {
      const [held] = await visitRepository.lockAppointments([givenInput.appointmentId], conn);
      if (!held || held.campusId !== Number(actor.activeCampusId)) throw errors.validation("Appointment not found.");
      if (held.status !== "BOOKED") throw errors.validation("This appointment was already used or cancelled.");
      if (withRegistration && held.patientId !== null) throw errors.validation("This appointment is for a registered patient. Use Revisit.");
      if (!withRegistration && held.patientId !== null && held.patientId !== patient.id) throw errors.validation("This appointment is for another patient.");
      if (!(await visitRepository.markAppointmentCheckedIn(held.id, conn))) throw errors.conflict("This appointment was just used by someone else.");
      appointment = held;
      input = { ...givenInput, doctorId: held.doctorId, visitDate: held.appointmentDate, sessionId: held.sessionId, tokenNo: held.tokenNo, slotStart: held.slotStart, overLimit: false };
    }

    const doctor = await loadDoctor(actor, input.doctorId);
    const settings = await settingRepository.getSettings(actor.activeCampusId);
    assertDateInWindow(input.visitDate, settings);
    const { session, row } = await findSitting(actor, doctor.id, input.visitDate, input.sessionId);

    const isToday = input.visitDate === todayInClinic();
    const nowMinutes = nowMinutesInClinic();
    if (isToday && nowMinutes >= minutesOf(session.endTime)) throw errors.validation(`The ${session.name} session has ended for today.`);

    // The token or the slot.
    let tokenNo = null;
    let slot = null;
    if (row.mode === "TOKEN") {
      const day = { doctorId: doctor.id, visitDate: input.visitDate, sessionId: session.id };
      await visitRepository.lockSessionDay(day, conn); // bookings of this doctor, day and session queue up here until the transaction ends
      const live = await visitRepository.liveTokens(day, conn);
      if (input.tokenNo) {
        // The desk picked a token on the Appointment screen: it must be inside the limit and not held by a live visit.
        if (input.tokenNo > row.maxTokens || live.includes(input.tokenNo)) throw tokenTaken();
        tokenNo = input.tokenNo;
      } else {
        tokenNo = lowestFreeToken(live, row.maxTokens); // a cancelled visit's token is free again
      }
      if (tokenNo === null) {
        const mayExceed = input.overLimit && settings.allowOverLimit && hasPermission(actor, "VISIT.OVERLIMIT.ADD");
        if (!mayExceed) throw sessionFull(row.maxTokens);
        tokenNo = overLimitToken(live, row.maxTokens);
      }
    } else {
      slot = slotsFor(session, row.slotMinutes).find((s) => s.start === input.slotStart);
      if (!slot) throw errors.validation("Choose a time slot of this session.");
      if (isToday && minutesOf(slot.start) <= nowMinutes) throw errors.validation("That time has already passed. Choose a later time.");
    }

    const fees = await computeFees(conn, { campusId: actor.activeCampusId, doctorId: doctor.id, categoryId: patient.categoryId, patientId: withRegistration ? null : patient.id, visitDate: input.visitDate, withRegistration, settings });

    const paying = sumAmounts(input.payments.map((p) => p.amount));
    if (toPaise(paying) > toPaise(fees.totalAmount)) throw errors.validation(`The amount received (₹${paying}) is more than the bill (₹${fees.totalAmount}).`);

    const { formatted: visitNo } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: VISIT_SERIES.VISIT });
    let visitId;
    try {
      visitId = await visitRepository.insertVisit(
        {
          campusId: actor.activeCampusId, visitNo, patientId: patient.id, doctorId: doctor.id, visitDate: input.visitDate, sessionId: session.id, bookingMode: row.mode,
          tokenNo, slotStart: slot ? `${slot.start}:00` : null, slotEnd: slot ? `${slot.end}:00` : null, visitType: fees.visitType, categoryId: patient.categoryId,
          registrationFee: fees.registrationFee, consultationFee: fees.consultationFee, totalAmount: fees.totalAmount, createdBy: actor.id,
        },
        conn,
      );
    } catch (error) {
      if (isDuplicateEntryError(error)) throw row.mode === "TOKEN" ? tokenTaken() : slotTaken();
      throw error;
    }

    if (appointment) await visitRepository.setAppointmentVisit({ id: appointment.id, visitId }, conn);
    const visit = { id: visitId, visitNo };
    await audit(actor, conn, {
      eventType: "VISIT_BOOKED",
      entityType: "op_visits",
      entityId: visitId,
      summary: `Visit ${visitNo} booked`,
      newValues: { patientId: patient.id, doctorId: doctor.id, visitDate: input.visitDate, sessionId: session.id, visitType: fees.visitType, tokenNo, totalAmount: fees.totalAmount, freeRevisit: fees.freeRevisit, appointmentId: appointment?.id ?? null },
    });
    const payments = await takePayments(conn, actor, visit, input.payments);

    return {
      visitId,
      visitNo,
      visitType: fees.visitType,
      doctorId: doctor.id,
      visitDate: input.visitDate,
      sessionName: session.name,
      bookingMode: row.mode,
      tokenNo,
      slotStart: slot?.start ?? null,
      slotEnd: slot?.end ?? null,
      registrationFee: fees.registrationFee,
      consultationFee: fees.consultationFee,
      totalAmount: fees.totalAmount,
      freeRevisit: fees.freeRevisit,
      paidAmount: paying,
      paymentStatus: paymentStatus(fees.totalAmount, paying),
      payments,
    };
  },

  // A visit for a patient who is already registered (a revisit, or a first visit of a patient registered without one).
  async book(actor, input) {
    await requirePermission(actor, "VISIT.ADD");
    const data = bookVisitSchema.parse(input);
    const patient = await patientRepository.getPatientById(data.patientId);
    if (!patient || patient.campusId !== Number(actor.activeCampusId)) throw errors.validation("Patient not found.");
    if (!patient.isActive) throw errors.validation("This patient is inactive. Reactivate the patient first.");
    return withTransaction((conn) => visitService.createVisit(conn, actor, { patient: { id: patient.id, categoryId: patient.categoryId, campusId: patient.campusId }, input: data }));
  },

  // More money for a visit that is not fully paid (the balance after a part payment). The amount may not pass the balance.
  async addPayment(actor, visitId, input) {
    await requirePermission(actor, "VISIT.PAYMENT.ADD");
    const payment = paymentSchema.parse(input);
    return withTransaction(async (conn) => {
      await visitRepository.lockVisit(visitId, conn); // payments and a cancellation of one visit queue up here
      const visit = await visitRepository.getVisit(visitId, conn);
      if (!visit || visit.campusId !== Number(actor.activeCampusId)) throw visitNotFound();
      if (visit.status !== "BOOKED") throw errors.validation("Payments can only be taken for a booked visit.");
      const balance = toPaise(visit.totalAmount) - toPaise(heldAmount(visit));
      if (balance <= 0) throw errors.validation("This visit is already paid.");
      if (toPaise(payment.amount) > balance) throw errors.validation(`The balance is only ₹${fromPaise(balance)}.`);
      const [taken] = await takePayments(conn, actor, visit, [payment]);
      return { visitId: visit.id, receipt: taken, balance: fromPaise(balance - toPaise(payment.amount)) };
    });
  },

  // Cancels a booked visit. Its token or time slot is free again at once (the registration and revisit forms read the live visits).
  // When consultation money was taken, it must go back: the refund is recorded in the same transaction, needs its own right, and is the
  // consultation amount only (the registration fee and the patient number stay; see refundableAmount). A visit that is already completed or cancelled cannot be cancelled.
  async cancel(actor, visitId, input) {
    await requirePermission(actor, "VISIT.CANCEL.ADD");
    const data = cancelVisitSchema.parse(input);
    return withTransaction(async (conn) => {
      await visitRepository.lockVisit(visitId, conn); // payments and a cancellation of one visit queue up here
      const visit = await visitRepository.getVisit(visitId, conn);
      if (!visit || visit.campusId !== Number(actor.activeCampusId)) throw visitNotFound();
      if (visit.status !== "BOOKED") throw errors.validation(visit.status === "CANCELLED" ? "This visit is already cancelled." : "Only a booked visit can be cancelled.");

      const refundPaise = toPaise(refundableAmount(visit));
      let refund = null;
      if (refundPaise > 0) {
        await requirePermission(actor, "VISIT.REFUND.ADD");
        if (!data.refund) throw errors.validation("Choose how the money is returned.");
        const { formatted: refundNo } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: VISIT_SERIES.REFUND });
        const amount = fromPaise(refundPaise);
        const id = await visitRepository.insertRefund({ campusId: actor.activeCampusId, visitId: visit.id, refundNo, amount, mode: data.refund.mode, reference: data.refund.reference, reason: data.reason, refundedBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "VISIT_REFUND_GIVEN",
          entityType: "visit_refunds",
          entityId: id,
          summary: `Refund ${refundNo} given for visit ${visit.visitNo}`,
          newValues: { visitId: visit.id, refundNo, mode: data.refund.mode, amount },
        });
        refund = { id, refundNo, amount, mode: data.refund.mode };
      }

      const done = await visitRepository.markCancelled({ id: visit.id, userId: actor.id, reason: data.reason }, conn);
      if (!done) throw errors.conflict("This visit was just cancelled by someone else.");
      await audit(actor, conn, {
        eventType: "VISIT_CANCELLED",
        entityType: "op_visits",
        entityId: visit.id,
        summary: `Visit ${visit.visitNo} cancelled`,
        newValues: { visitId: visit.id, reason: data.reason, refunded: refund?.amount ?? "0.00", registrationFeeKept: visit.registrationFee },
      });
      return { visitId: visit.id, visitNo: visit.visitNo, refund };
    });
  },

  async get(actor, id) {
    await requirePermission(actor, "VISIT.VIEW");
    const visit = await visitRepository.getVisit(id);
    if (!visit || visit.campusId !== Number(actor.activeCampusId)) throw visitNotFound();
    const [payments, refunds] = await Promise.all([visitRepository.listPayments(visit.id), visitRepository.listRefunds(visit.id)]);
    return summary(visit, payments, refunds);
  },

  // Today's visits of the campus (the lists on the registration and visit registration pages), newest first.
  async listToday(actor) {
    await requirePermission(actor, "VISIT.VIEW");
    const visits = await visitRepository.listVisitsOn(actor.activeCampusId, todayInClinic());
    return visits.map((v) => ({ ...summary(v, []), patientUhid: v.patientUhid, patientName: v.patientName, patientMobile: v.patientMobile, billedByName: v.billedByName }));
  },

  // The visits list of the registration pages: a date range (default today), a search and a "billed by" choice, one page at a time.
  // A bad or reversed date falls back to today; the range is at most 92 days so the query stays bounded.
  async searchVisits(actor, input = {}) {
    await requirePermission(actor, "VISIT.VIEW");
    const today = todayInClinic();
    const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
    let from = isDate(input.from) ? input.from : today;
    let to = isDate(input.to) ? input.to : from > today ? from : today;
    if (to < from) [from, to] = [to, from];
    if (to > addDays(from, 92)) to = addDays(from, 92);
    const q = String(input.q ?? "").trim().slice(0, 60);
    const billedBy = Number.isInteger(Number(input.billedBy)) && Number(input.billedBy) > 0 ? Number(input.billedBy) : null;
    // The rows per page fit the window height (?size=, 5..100); without it the default page size.
    const pageSize = input.size ? parsePageSize(input.size) : PAGE_SIZE;
    const { limit, offset } = pageWindow(input.page, pageSize);
    const [result, billers] = await Promise.all([
      visitRepository.searchVisits(actor.activeCampusId, { from, to, q, billedBy, limit, offset }),
      visitRepository.listBillers(actor.activeCampusId),
    ]);
    return {
      items: result.rows.map((v) => ({ ...summary(v, []), patientUhid: v.patientUhid, patientName: v.patientName, patientMobile: v.patientMobile, billedByName: v.billedByName })),
      total: result.total,
      page: parsePage(input.page),
      pageSize,
      sized: Boolean(input.size),
      filters: { from, to, q, billedBy },
      billers,
    };
  },

  // The visits of one patient, newest first, with how much of each bill is paid.
  async listForPatient(actor, patientId) {
    await requirePermission(actor, "VISIT.VIEW");
    const patient = await patientRepository.getPatientById(patientId);
    if (!patient || patient.campusId !== Number(actor.activeCampusId)) throw errors.validation("Patient not found.");
    const visits = await visitRepository.listPatientVisits(patient.id);
    return visits.map((v) => summary(v, []));
  },
};

