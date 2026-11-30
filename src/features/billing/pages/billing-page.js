import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { billService } from "@/features/billing/services/billService";
import { BillingScreen } from "../components/billing-screen";
import { TodaysBills } from "../components/todays-bills";

export const metadata = { title: "Procedure billing — Ahanex" };

// The procedure billing desk: a bill for a registered patient (by UHID) or a direct bill, then today's bills.
export default async function BillingPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "BILL.ACCESS"); // this page
  if (!holdsAnywhere(actor, "BILL.ADD")) forbidden();
  const canView = holdsAnywhere(actor, "BILL.VIEW");
  const [options, bills] = await Promise.all([billService.formOptions(actor), canView ? billService.listToday(actor) : Promise.resolve(null)]);

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Procedure billing</h1>
        <p className="text-sm text-muted-foreground">Add the procedures, change a rate, quantity or discount in the row if needed, then save the bill and take the payment.</p>
      </header>
      <BillingScreen options={options} />
      {bills && (
        <TodaysBills
          bills={bills}
          rights={{ canPay: holdsAnywhere(actor, "BILL.PAYMENT.ADD"), canCancel: holdsAnywhere(actor, "BILL.CANCEL.ADD"), canRefund: holdsAnywhere(actor, "BILL.REFUND.ADD") }}
        />
      )}
    </div>
  );
}
