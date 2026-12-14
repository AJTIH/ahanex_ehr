import { DISCHARGE_TYPES } from "@/features/ip-discharge/constants/discharge-constants";

export { DISCHARGE_TYPES };

// What can still be pending against a patient when the discharge is entered, and how each is cancelled (by the part that owns it).
export const PENDING_KINDS = {
  SERVICE: { label: "Service order", help: "Ordered, not yet performed" },
  INVESTIGATION: { label: "Investigation order", help: "Ordered, not yet billed" },
  MEDICINE: { label: "Medicine order", help: "Active order on the medication chart" },
};

// The steps that stay open after the entry.
export const STEP_LABELS = { summary: "Summary", billing: "Billing", receipt: "Receipt", credit: "Credit" };
export const TYPE_LABELS = Object.fromEntries(DISCHARGE_TYPES.map((t) => [t.value, t.label]));

export const PAGE_SIZE = 25;
export const paths = { home: "/ip/discharges", summary: (admissionId) => `/ip/admissions/${admissionId}/discharge`, billing: (ipNo) => `/ip/discharge-billing?patient=${encodeURIComponent(ipNo)}` };
