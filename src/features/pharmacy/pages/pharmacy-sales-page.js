import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { pharmacyService } from "@/features/pharmacy/services/pharmacyService";
import { PharmacyScreen } from "../components/pharmacy-screen";

export const metadata = { title: "Pharmacy sales — Ahanex" };

// The pharmacy counter: a prescription sale or a counter sale; the saved sales are in the View sales window.
export default async function PharmacySalesPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "PHARM.ACCESS"); // this page
  if (!holdsAnywhere(actor, "PHARM.ADD")) forbidden();
  const options = await pharmacyService.formOptions(actor);

  return (
    <div className="flex flex-col gap-3">
      <PharmacyScreen
        options={options}
        viewer={
          holdsAnywhere(actor, "PHARM.VIEW")
            ? {
                today: todayInClinic(),
                rights: { canPay: holdsAnywhere(actor, "PHARM.PAYMENT.ADD"), canCancel: holdsAnywhere(actor, "PHARM.CANCEL.ADD"), canRefund: holdsAnywhere(actor, "PHARM.REFUND.ADD"), canReturn: holdsAnywhere(actor, "PHARM.RETURN.ADD") },
              }
            : null
        }
      />
    </div>
  );
}
