import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { ipBillService } from "@/features/ip-bill/services/ipBillService";
import { BillOverview } from "../components/bill-overview";

export const metadata = { title: "IP billing — Ahanex" };

// The running accounts of the admitted patients.
export default async function BillsPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.BILL.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.BILL.VIEW")) forbidden();
  const data = await ipBillService.overview(actor);
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">IP billing</h1>
        <p className="text-sm text-muted-foreground">Every charge of an admission (room rent, services, medicines) gathers in one running account. Advances, deposits and payments are on the ledger; the final bill is made at discharge.</p>
      </header>
      <BillOverview {...data} />
    </div>
  );
}
