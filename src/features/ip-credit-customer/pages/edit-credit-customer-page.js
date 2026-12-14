import { notFound } from "next/navigation";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { creditCustomerService } from "@/features/ip-credit-customer/services/creditCustomerService";
import { CreditCustomerForm } from "../components/credit-customer-form";
import { CreditCustomerPageHeader } from "../components/credit-customer-page-header";

export const metadata = { title: "Edit credit customer — Ahanex" };

export default async function EditCreditCustomerPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.CREDITCUST.ACCESS");
  await requirePagePermission(actor, "IP.CREDITCUST.EDIT");
  let customer;
  try {
    customer = await creditCustomerService.get(actor, id);
  } catch (error) {
    if (error?.status === 404) notFound();
    throw error;
  }
  return (
    <div className="flex flex-col gap-3">
      <CreditCustomerPageHeader title="Edit credit customer" description={customer.name} />
      <CreditCustomerForm customer={customer} />
    </div>
  );
}
