import { setFeeSchema } from "../validations/fee-validation.js";

// The fee form keeps what was typed / chosen as text; this turns it into the payload the service takes and runs the same zod schema
// the server runs, so the form shows the server's own messages.

export const ALL = "all"; // the choice "every doctor" / "every category"

export const EMPTY_VALUES = { feeType: "CONSULTATION_NEW", doctorId: ALL, categoryId: ALL, amount: "", effectiveFrom: "" };

export function toFeePayload(values) {
  const pick = (v) => (!v || v === ALL ? null : v);
  return {
    feeType: values.feeType,
    // The registration fee names no doctor, whatever the doctor box still holds.
    doctorId: values.feeType === "REGISTRATION" ? null : pick(values.doctorId),
    categoryId: pick(values.categoryId),
    amount: values.amount,
    effectiveFrom: values.effectiveFrom,
  };
}

// React Hook Form resolver: validates the payload and maps each issue to its field.
export async function feeFormResolver(values) {
  const result = setFeeSchema.safeParse(toFeePayload(values));
  if (result.success) return { values, errors: {} };
  const errors = {};
  for (const issue of result.error.issues) {
    const key = issue.path[0];
    if (key && !errors[key]) errors[key] = { type: "validation", message: issue.message };
  }
  return { values: {}, errors };
}
