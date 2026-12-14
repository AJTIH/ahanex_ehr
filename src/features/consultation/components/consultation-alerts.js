// The alerts of a consultation, shown in the summary beside the form: the known allergies, what the nursing assessment flagged and an admission advised.
//   knownAllergies: assessmentService.knownAllergies() or null    assessment: summary or null    consultation: the saved record or null
export function buildAlerts({ consultation, assessment, knownAllergies }) {
  const alerts = [];
  if (knownAllergies) alerts.push(...knownAllergies.lines.map((l) => `Allergy — ${l}`));
  if (assessment?.needsAttention) alerts.push(`Immediate attention required${assessment.escalationRemarks ? `: ${assessment.escalationRemarks}` : ""}`);
  if (assessment?.fallRisk === "HIGH") alerts.push("High fall risk");
  if (assessment?.pregHighRisk === "YES") alerts.push("High-risk pregnancy");
  if (consultation?.admission) alerts.push(`Admission advised (${consultation.admission.priority === "URGENT" ? "urgent" : "routine"}): waiting for the IP admission desk`);
  return alerts;
}
