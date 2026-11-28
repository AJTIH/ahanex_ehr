import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { earnTypeService } from "@/features/earn-type/services/earnTypeService";
import { EarnTypeInfoDialog } from "../components/earn-type-info-dialog";
import { EarnTypesTable } from "../components/earn-types-table";

export const metadata = { title: "Earn types — Ahanex" };

export default async function EarnTypePage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.EARNTYPE.ACCESS"); // the menu itself
  let items;
  try {
    items = await earnTypeService.list(actor);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, "HR.EARNTYPE.ADD");
  const canEdit = holdsAnywhere(actor, "HR.EARNTYPE.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackButton href="/settings/hrm" label="Back to HRM settings" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Earn types</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "earn type" : "earn types"} · the groups of pay, each earned or deducted.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <EarnTypeInfoDialog />
          {canAdd && (
            <Button asChild>
              <Link href="/settings/hrm/earn-types/new">
                <Plus />
                <span className="max-sm:sr-only">Add earn type</span>
              </Link>
            </Button>
          )}
        </div>
      </header>
      <EarnTypesTable items={items} canManage={canEdit} />
    </div>
  );
}
