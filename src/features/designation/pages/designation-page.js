import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { designationService } from "@/features/designation/services/designationService";
import { DesignationInfoDialog } from "../components/designation-info-dialog";
import { DesignationsTable } from "../components/designations-table";

export const metadata = { title: "Designations — Ahanex" };

export default async function DesignationPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "DESIGNATION.ACCESS"); // the menu itself
  let items;
  try {
    items = await designationService.list(actor); // View right + data scope, checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, "DESIGNATION.ADD");
  const canEdit = holdsAnywhere(actor, "DESIGNATION.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackToSettingsButton />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Designations</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "designation" : "designations"} · the job titles people can hold.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <DesignationInfoDialog />
          {canAdd && (
            <Button asChild>
              <Link href="/designations/new">
                <Plus />
                <span className="max-sm:sr-only">Add designation</span>
              </Link>
            </Button>
          )}
        </div>
      </header>

      <DesignationsTable items={items} canManage={canEdit} />
    </div>
  );
}
