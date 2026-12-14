import { requirePagePermission, requireUser } from "@/lib/auth";
import { CreditCustomerForm } from "../components/credit-customer-form";
import { CreditCustomerPageHeader } from "../components/credit-customer-page-header";

export const metadata = { title: "Add credit customer — Ahanex" };

export default async function CreateCreditCustomerPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.CREDITCUST.ACCESS");
  await requirePagePermission(actor, "IP.CREDITCUST.ADD");
  return (
    <div className="flex flex-col gap-3">
      <CreditCustomerPageHeader title="Add credit customer" description="Discharge billing lets the user put a bill on credit to this customer." />
      <CreditCustomerForm />
    </div>
  );
}
