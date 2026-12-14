import { forbidden, notFound } from "next/navigation";
import { PrintFacts, PrintSheet } from "@/components/common/print-sheet";
import { holdsAnywhere, requireUser } from "@/lib/auth";
import { campusNameOf } from "@/lib/print/campus-name";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { ipBillService } from "@/features/ip-bill/services/ipBillService";
import { ENTRY_TYPES, LEDGER_MODES } from "../constants/ip-bill-constants";

export const metadata = { title: "Receipt — Ahanex" };

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

// A receipt (money in) or a refund slip (money out) of an admission.
export default async function BillReceiptPage({ params }) {
  const { id, entryId } = await params;
  const actor = await requireUser();
  if (!holdsAnywhere(actor, "IP.BILL.PRINT")) forbidden();
  let r;
  try {
    r = await ipBillService.receipt(actor, id, entryId);
  } catch (error) {
    if (error?.code === "ADMISSION_NOT_FOUND" || error?.code === "IP_ENTRY_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { admission: a, entry: e } = r;
  const out = ENTRY_TYPES[e.entryType].kind === "out";
  return (
    <PrintSheet campusName={campusNameOf(actor)} title={out ? "Refund slip" : "Receipt"} number={e.documentNo} dateText={when(e.createdAt)} backHref={`/ip/discharge-billing?patient=${encodeURIComponent(a.ipNo)}`} backLabel="Back to discharge billing" status={e.status === "CANCELLED" ? "Cancelled" : null}>
      <PrintFacts
        facts={[
          ["Patient", a.patientName],
          ["UHID", a.uhid],
          ["IP no.", a.ipNo],
          [out ? "Refund of" : "Received as", ENTRY_TYPES[e.entryType].label],
          ["Mode", e.mode ? LEDGER_MODES[e.mode]?.label : null],
          ["Transaction no.", e.reference],
          ["Bank", e.bank],
          ["Card", e.cardLast4 ? `····${e.cardLast4}` : null],
          ["Machine", e.machine],
          ["Reason", e.reason],
          ["Taken by", e.createdByName],
        ]}
      />
      <p className="text-center text-2xl font-bold tabular-nums">{formatRupees(e.amount)}</p>
    </PrintSheet>
  );
}
