// The numbers the consultation screen shows beside the form (the live summary and the section menu). Pure: the same shape is built from the saved
// consultation (first paint, read-only view) and from the form values while the doctor types.

const filled = (v) => v !== null && v !== undefined && String(v).trim() !== "";

function shape({ bpSystolic, bpDiastolic, pulse, temperatureC, spo2, weightKg, heightCm, diagnoses, rxCount, rxNames, requestCount, hasAdmission, followUpDate, hasAdvice, hasNotes }) {
  const vitals = [
    ["BP", filled(bpSystolic) && filled(bpDiastolic) ? `${bpSystolic}/${bpDiastolic}` : null],
    ["Pulse", filled(pulse) ? String(pulse) : null],
    ["Temp", filled(temperatureC) ? `${temperatureC} °C` : null],
    ["SpO₂", filled(spo2) ? `${spo2} %` : null],
    ["Weight", filled(weightKg) ? `${weightKg} kg` : null],
    ["Height", filled(heightCm) ? `${heightCm} cm` : null],
  ];
  const measured = [bpSystolic, bpDiastolic, pulse, temperatureC, spo2, weightKg, heightCm].filter(filled).length;
  return {
    vitals,
    vitalsCount: measured,
    diagnoses: diagnoses.map((d) => String(d ?? "").trim()).filter(Boolean),
    rxCount,
    rxNames,
    requestCount,
    hasAdmission,
    followUpDate: filled(followUpDate) ? String(followUpDate) : null,
    hasAdvice,
    hasNotes,
  };
}

// From the saved consultation (consultationService.get().consultation) or null before it starts.
export function liveFromConsultation(c) {
  return shape({
    bpSystolic: c?.bpSystolic, bpDiastolic: c?.bpDiastolic, pulse: c?.pulse, temperatureC: c?.temperatureC, spo2: c?.spo2, weightKg: c?.weightKg, heightCm: c?.heightCm,
    diagnoses: c?.diagnoses ?? [],
    rxCount: c?.prescriptions?.length ?? 0,
    rxNames: (c?.prescriptions ?? []).map((p) => p.medicineName).filter(Boolean),
    requestCount: (c?.investigations?.length ?? 0) + (c?.procedures?.length ?? 0),
    hasAdmission: Boolean(c?.admission),
    followUpDate: c?.followUpDate,
    hasAdvice: filled(c?.advice),
    hasNotes: filled(c?.chiefComplaint) || filled(c?.clinicalNotes),
  });
}

// From the values of the form (text everywhere). `nameOf(itemId)` gives the stock name of a prescribed medicine.
export function liveFromForm(v, nameOf = () => "") {
  const rx = v.prescriptions ?? [];
  return shape({
    ...v,
    diagnoses: (v.diagnoses ?? []).map((d) => d?.text),
    rxCount: rx.length,
    rxNames: rx.map((p) => p.medicineName || nameOf(p.itemId)).filter(Boolean),
    requestCount: (v.investigations?.length ?? 0) + (v.procedures?.length ?? 0),
    hasAdmission: Boolean(v.admission),
    hasAdvice: filled(v.advice),
    hasNotes: filled(v.chiefComplaint) || filled(v.clinicalNotes),
  });
}

// Words of the medicine allergy ("Penicillin, sulfa drugs" -> ["penicillin", "sulfa", "drugs"]) of 4 letters or more, to match against a medicine's name.
export function allergenWords(details) {
  return [...new Set(String(details ?? "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !["drug", "drugs", "medicine", "medicines", "allergy", "allergic", "tablet", "tablets"].includes(w)))];
}

// The prescribed medicines whose name contains a word of the patient's medicine allergy: [{ medicine, word }]. A hint for the doctor, never a block.
export function allergyMatches(names, words) {
  const out = [];
  for (const name of names) {
    const lower = String(name).toLowerCase();
    const word = words.find((w) => lower.includes(w));
    if (word) out.push({ medicine: name, word });
  }
  return out;
}
