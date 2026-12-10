import { forbidden, notFound } from "next/navigation";
import { PrintFacts, PrintSheet } from "@/components/common/print-sheet";
import { holdsAnywhere, requireUser } from "@/lib/auth";
import { campusNameOf } from "@/lib/print/campus-name";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { LEDGER_MODES } from "@/features/ip-bill/constants/ip-bill-constants";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { ipAdvanceService } from "@/features/ip-advance/services/ipAdvanceService";
import { paths } from "../constants/ip-advance-constants";

export const metadata = { title: "Advance receipt — Ahanex" };

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const dmy = (iso) => iso.split("-").reverse().join("/");

// How one line was paid, in words: "Cheque 123456 · SBI · 06/12/2026", "Card ····1234 · approval A1B2C3 · POS-1".
function payment(l) {
  const mode = LEDGER_MODES[l.mode]?.label ?? l.mode;
  if (l.mode === "CARD") return [mode, l.cardLast4 ? `····${l.cardLast4}` : null, l.reference ? `approval ${l.reference}` : null, l.machine].filter(Boolean).join(" · ");
  return [mode, l.reference, l.bank, l.instrumentDate ? dmy(l.instrumentDate) : null].filter(Boolean).join(" · ");
}

// The receipt of one advance: the patient, how it was paid in each mode, and the total.
export default async function AdvanceReceiptPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  if (!holdsAnywhere(actor, "IP.ADVANCE.PRINT")) forbidden();
  let r;
  try {
    r = await ipAdvanceService.receipt(actor, id);
  } catch (error) {
    if (error?.code === "ADVANCE_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { advance: a, patient: p } = r;
  const cancelled = a.status === "CANCELLED";
  return (
    <PrintSheet campusName={campusNameOf(actor)} title="Advance receipt" number={a.advanceNo} dateText={when(a.createdAt)} backHref={paths.patient(p.ipNo)} backLabel="Back to the advance desk" status={cancelled ? "Cancelled" : null}>
      <PrintFacts
        facts={[
          ["Patient", p.patientName],
          ["Age / gender", ageSexText(p)],
          ["UHID", p.uhid],
          ["IP no.", p.ipNo],
          ["Description", a.description],
          ["Taken by", a.createdByName],
          ["Cancelled", cancelled ? `${a.cancelReason}` : null],
        ]}
      />
      <ul className="flex flex-col divide-y rounded-md border text-sm">
        {a.lines.map((l) => (
          <li key={l.id} className="flex items-baseline justify-between gap-3 px-3 py-1.5">
            <span>{payment(l)}</span>
            <span className="tabular-nums">{formatRupees(l.amount)}</span>
          </li>
        ))}
      </ul>
      <p className="text-center text-2xl font-bold tabular-nums">{formatRupees(a.total)}</p>
    </PrintSheet>
  );
}
