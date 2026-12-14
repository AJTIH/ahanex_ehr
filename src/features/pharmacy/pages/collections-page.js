import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { addDays } from "@/features/inventory/rules/stock-rules";
import { CollectionsDesk } from "../components/collections-desk";

export const metadata = { title: "Collections and pay-outs — Ahanex" };

// The sales with money still to collect from the patient or to pay out to the patient (credit notes not refunded at the time). Viewing needs
// PHARM.VIEW; collecting needs PHARM.PAYMENT.ADD and paying out PHARM.REFUND.ADD (each button shows only with its right; the server checks again).
export default async function CollectionsPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "PHARM.ACCESS"); // this page
  if (!holdsAnywhere(actor, "PHARM.VIEW")) forbidden();
  const today = todayInClinic();
  return (
    <div className="flex flex-col gap-3">
      <CollectionsDesk from={addDays(today, -30)} to={today} rights={{ canPay: holdsAnywhere(actor, "PHARM.PAYMENT.ADD"), canRefund: holdsAnywhere(actor, "PHARM.REFUND.ADD") }} />
    </div>
  );
}
