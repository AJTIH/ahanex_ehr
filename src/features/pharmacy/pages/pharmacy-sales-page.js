import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { pharmacyService } from "@/features/pharmacy/services/pharmacyService";
import { PharmacyScreen } from "../components/pharmacy-screen";
import { TodaysSales } from "../components/todays-sales";

export const metadata = { title: "Pharmacy sales — Ahanex" };

// The pharmacy counter: a prescription sale or a counter sale, then today's sales.
export default async function PharmacySalesPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "PHARM.ACCESS"); // this page
  if (!holdsAnywhere(actor, "PHARM.ADD")) forbidden();
  const canView = holdsAnywhere(actor, "PHARM.VIEW");
  const [options, sales] = await Promise.all([pharmacyService.formOptions(actor), canView ? pharmacyService.listToday(actor) : Promise.resolve(null)]);

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Pharmacy sales</h1>
        <p className="text-sm text-muted-foreground">
          Dispense a prescription or sell over the counter. Stock is taken from the batches (earliest expiry first) when the sale is saved; a cancelled sale puts it back.
        </p>
      </header>
      <PharmacyScreen options={options} />
      {sales && (
        <TodaysSales
          sales={sales}
          rights={{ canPay: holdsAnywhere(actor, "PHARM.PAYMENT.ADD"), canCancel: holdsAnywhere(actor, "PHARM.CANCEL.ADD"), canRefund: holdsAnywhere(actor, "PHARM.REFUND.ADD") }}
        />
      )}
    </div>
  );
}
