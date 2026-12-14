import { FALL_FACTORS, VITALS } from "../constants/assessment-constants";
import { abnormalVitals, allergyBrief, allergySummary, bmi } from "./assessment-rules";

// What the assessment screen shows beside the form (the section menu ticks, the live card and the header chips). Pure: built from the saved record
// for the first paint and from the form values while the nurse types.

const filled = (v) => v !== null && v !== undefined && String(v).trim() !== "";
const any = (v, names) => names.some((n) => (typeof v[n] === "boolean" ? v[n] : filled(v[n])));
const HX = ["hxDiabetes", "hxHypertension", "hxCardiac", "hxAsthma", "hxThyroid", "hxOtherConditions", "hxSurgeries", "hxMedications", "hxFamily", "hxHospitalization"];
const GC = ["gcAppearance", "gcConsciousness", "gcOrientation", "gcMobility", "gcNutrition"];
const VITAL_KEYS = VITALS.map(([k]) => k).filter((k) => k !== "painScore");

export function liveFromAssessment(a, { band = "adult", showPregnancy = false } = {}) {
  const v = a ?? {};
  const flags = abnormalVitals(v, band).map(({ key, flag }) => ({ key, flag, label: key === "bmi" ? "BMI" : VITALS.find(([k]) => k === key)?.[1] ?? key }));
  const allergyState = allergySummary({ allergyDrug: v.allergyDrug, allergyFood: v.allergyFood, allergyOther: v.allergyOther });
  const fallCount = FALL_FACTORS.filter(([name]) => v[name]).length;
  const vitalsCount = VITAL_KEYS.filter((k) => filled(v[k])).length;
  const done = {
    "assess-complaints": filled(v.complaints?.[0]?.complaint),
    "assess-vitals": vitalsCount > 0,
    "assess-history": any(v, HX),
    "assess-allergy": allergyState !== "NOT_VERIFIED",
    "assess-general": any(v, GC),
    "assess-pain": filled(v.painPresent),
    "assess-fall": fallCount > 0 || filled(v.fallPrecautions),
    "assess-notes": filled(v.nursingObservations) || filled(v.patientCondition),
  };
  if (showPregnancy) done["assess-pregnancy"] = filled(v.pregStatus);
  const total = Object.keys(done).length;
  return {
    flags,
    bmi: bmi(v.weightKg, v.heightCm),
    fallRisk: v.fallRisk || null,
    fallCount,
    painScore: filled(v.painScore) ? String(v.painScore) : null,
    allergyState,
    allergyLines: allergyState === "PRESENT" ? allergyBrief(v).lines : [],
    vitalsCount,
    needsAttention: Boolean(v.needsAttention),
    done,
    doneCount: Object.values(done).filter(Boolean).length,
    total,
  };
}
