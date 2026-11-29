"use client";

import { useEffect, useState } from "react";
import { unwrapAction } from "@/lib/action-result";
import { visitAvailabilityAction, visitQuoteAction } from "../actions/visit-actions";

const DELAY_MS = 250;

// What the Consultation card needs from the server for the doctor and date chosen: the sessions with their free tokens or slots, and the fees.
// Each answer is kept with the values it was asked about, so an old answer is never shown for different values and a late reply is ignored.
//   doctorId, visitDate: the choices      categoryId: the patient's category (a patient being registered)      patientId: a registered patient
//   withRegistration: add the registration fee (the patient is being registered now)
export function useConsultationData({ doctorId, visitDate, categoryId = null, patientId = null, withRegistration = false }) {
  const ready = Boolean(doctorId) && Boolean(visitDate);
  const availabilityKey = ready ? `${doctorId}|${visitDate}` : null;
  const quoteReady = ready && (Boolean(patientId) || Boolean(categoryId));
  const quoteKey = quoteReady ? `${doctorId}|${visitDate}|${patientId ?? ""}|${categoryId ?? ""}|${withRegistration}` : null;

  const [availability, setAvailability] = useState({ key: null, data: null, error: null });
  const [quote, setQuote] = useState({ key: null, data: null, error: null });

  useEffect(() => {
    if (!availabilityKey) return undefined;
    const timer = setTimeout(async () => {
      try {
        const data = await unwrapAction(visitAvailabilityAction({ doctorId, visitDate }));
        setAvailability({ key: availabilityKey, data, error: null });
      } catch (error) {
        setAvailability({ key: availabilityKey, data: null, error: error?.message ?? "Could not load the sessions." });
      }
    }, DELAY_MS);
    return () => clearTimeout(timer);
  }, [availabilityKey, doctorId, visitDate]);

  useEffect(() => {
    if (!quoteKey) return undefined;
    const timer = setTimeout(async () => {
      try {
        const data = await unwrapAction(visitQuoteAction({ doctorId, visitDate, patientId, categoryId: patientId ? null : categoryId, withRegistration }));
        setQuote({ key: quoteKey, data, error: null });
      } catch (error) {
        setQuote({ key: quoteKey, data: null, error: error?.message ?? "Could not work out the fees." });
      }
    }, DELAY_MS);
    return () => clearTimeout(timer);
  }, [quoteKey, doctorId, visitDate, patientId, categoryId, withRegistration]);

  const currentAvailability = availabilityKey && availability.key === availabilityKey ? availability : null;
  const currentQuote = quoteKey && quote.key === quoteKey ? quote : null;
  return {
    availability: currentAvailability?.data ?? null,
    availabilityError: currentAvailability?.error ?? null,
    loadingAvailability: Boolean(availabilityKey) && !currentAvailability,
    quote: currentQuote?.data ?? null,
    quoteError: currentQuote?.error ?? null,
    loadingQuote: Boolean(quoteKey) && !currentQuote,
  };
}
