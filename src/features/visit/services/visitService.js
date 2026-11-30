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
import { VISIT_SERIES } from "@/features/visit/constants/visit-constants";
import * as visitRepository from "@/features/visit/repositories/visitRepository";
import { addDays, fromPaise, isFreeRevisit, lowestFreeToken, nowMinutesInClinic, overLimitToken, paymentStatus, sumAmounts, toPaise } from "@/features/visit/rules/visit-rules";
import { availabilitySchema, bookVisitSchema, cancelVisitSchema, paymentSchema, quoteSchema } from "@/features/visit/validations/visit-validation";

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

    const weekday = weekdayOf(data.visitDate);
    const isToday = data.visitDate === todayInClinic();
    const nowMinutes = nowMinutesInClinic();
    const [sessions, schedules, tokens, taken] = await Promise.all([
      settingRepository.listSessions(actor.activeCampusId),
      settingRepository.listSchedules(doctor.id),
      visitRepository.liveTokensByDay({ doctorId: doctor.id, visitDate: data.visitDate }),
      visitRepository.takenSlots({ doctorId: doctor.id, visitDate: data.visitDate }),
    ]);
    const takenSet = new Set(taken);

    const offered = sessions
      .filter((s) => s.isActive)
      .map((session) => {
        const row = schedules.find((r) => r.isActive && r.weekday === weekday && r.sessionId === session.id);
        if (!row) return null;
        const base = { sessionId: session.id, name: session.name, startTime: hhmm(session.startTime), endTime: hhmm(session.endTime), mode: row.mode, closed: isToday && nowMinutes >= minutesOf(session.endTime) };
        if (row.mode === "TOKEN") {
          // A cancelled visit's token is free again: the next token is the lowest one nobody holds.
          const live = tokens[session.id] ?? [];
          const next = lowestFreeToken(live, row.maxTokens);
          return { ...base, maxTokens: row.maxTokens, nextToken: next, tokensLeft: row.maxTokens - live.filter((t) => t <= row.maxTokens).length, full: next === null };
        }
        const slots = slotsFor(session, row.slotMinutes).map((slot) => ({ ...slot, taken: takenSet.has(slot.start), past: isToday && minutesOf(slot.start) <= nowMinutes }));
        return { ...base, slotMinutes: row.slotMinutes, slots, slotsLeft: slots.filter((s) => !s.taken && !s.past).length };
      })
      .filter(Boolean);

    return {
      doctor: { id: doctor.id, fullName: doctor.fullName, qualification: doctor.qualification, speciality: doctor.speciality, registrationNo: doctor.registrationNo, photoVersion: doctor.photoFileName },
      visitDate: data.visitDate,
      sessions: offered,
      canGoOverLimit: settings.allowOverLimit && hasPermission(actor, "VISIT.OVERLIMIT.ADD"),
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
  async createVisit(conn, actor, { patient, input, withRegistration = false }) {
    await requirePermission(actor, "VISIT.ADD");
    if (input.payments.length > 0) await requirePermission(actor, "VISIT.PAYMENT.ADD");
    if (patient.campusId !== Number(actor.activeCampusId)) throw errors.validation("Patient not found.");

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
      tokenNo = lowestFreeToken(live, row.maxTokens); // a cancelled visit's token is free again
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

    const visit = { id: visitId, visitNo };
    await audit(actor, conn, {
      eventType: "VISIT_BOOKED",
      entityType: "op_visits",
      entityId: visitId,
      summary: `Visit ${visitNo} booked`,
      newValues: { patientId: patient.id, doctorId: doctor.id, visitDate: input.visitDate, sessionId: session.id, visitType: fees.visitType, tokenNo, totalAmount: fees.totalAmount, freeRevisit: fees.freeRevisit },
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
    return visits.map((v) => ({ ...summary(v, []), patientUhid: v.patientUhid, patientName: v.patientName, patientMobile: v.patientMobile }));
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

