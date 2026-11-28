import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { payHeadService } from "@/features/pay-head/services/payHeadService";
import { PayHeadInfoDialog } from "../components/pay-head-info-dialog";
import { PayHeadsTable } from "../components/pay-heads-table";

export const metadata = { title: "Pay heads — Ahanex" };

export default async function PayHeadPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.PAYHEAD.ACCESS"); // the menu itself
  let items;
  try {
    items = await payHeadService.list(actor);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, "HR.PAYHEAD.ADD");
  const canEdit = holdsAnywhere(actor, "HR.PAYHEAD.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackButton href="/settings/hrm" label="Back to HRM settings" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Pay heads</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "pay head" : "pay heads"} · the earnings and deductions an employee is paid, each under an earn type.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <PayHeadInfoDialog />
          {canAdd && (
            <Button asChild>
              <Link href="/settings/hrm/pay-heads/new">
                <Plus />
                <span className="max-sm:sr-only">Add pay head</span>
              </Link>
            </Button>
          )}
        </div>
      </header>
      <PayHeadsTable items={items} canManage={canEdit} />
    </div>
  );
}
