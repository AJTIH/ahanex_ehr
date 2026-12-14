import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { billService } from "@/features/billing/services/billService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { BillingScreen } from "../components/billing-screen";

export const metadata = { title: "Procedure billing — Ahanex" };

// The procedure billing desk: a bill for a registered patient (by UHID) or a direct bill.
export default async function BillingPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "BILL.ACCESS"); // this page
  if (!holdsAnywhere(actor, "BILL.ADD")) forbidden();
  const options = await billService.formOptions(actor);

  return (
    <div className="flex flex-col gap-3">
      <BillingScreen
        options={options}
        viewer={
          holdsAnywhere(actor, "BILL.VIEW")
            ? {
                today: todayInClinic(),
                rights: { canPay: holdsAnywhere(actor, "BILL.PAYMENT.ADD"), canCancel: holdsAnywhere(actor, "BILL.CANCEL.ADD"), canRefund: holdsAnywhere(actor, "BILL.REFUND.ADD") },
              }
            : null
        }
      />
    </div>
  );
}
