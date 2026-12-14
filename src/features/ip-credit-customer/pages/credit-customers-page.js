import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { creditCustomerService } from "@/features/ip-credit-customer/services/creditCustomerService";
import { CreditCustomersTable } from "../components/credit-customers-table";
import { CreditCustomerInfoDialog } from "../components/credit-customer-info-dialog";

export const metadata = { title: "Credit customers — Ahanex" };

export default async function CreditCustomersPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.CREDITCUST.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.CREDITCUST.VIEW")) forbidden();
  const { customers, canAdd, canEdit } = await creditCustomerService.list(actor);
  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex items-center gap-2">
          <BackToSettingsButton />
          <CardTitle>Credit customers ({customers.length})</CardTitle>
        </div>
        <CardAction className="flex items-center gap-1">
          <CreditCustomerInfoDialog />
          {canAdd && (
            <Button asChild>
              <Link href="/settings/ip/credit-customers/new">
                <Plus />
                <span className="max-sm:sr-only">Add credit customer</span>
              </Link>
            </Button>
          )}
        </CardAction>
      </CardHeader>
      <CardContent>
        <CreditCustomersTable items={customers} canEdit={canEdit} />
      </CardContent>
    </Card>
  );
}
