import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { seniorityLevelService } from "@/features/seniority-level/services/seniorityLevelService";
import { SeniorityLevelInfoDialog } from "../components/seniority-level-info-dialog";
import { SeniorityLevelsTable } from "../components/seniority-levels-table";

export const metadata = { title: "Seniority levels — Ahanex" };

export default async function SeniorityLevelPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.SENIORITY.ACCESS"); // the menu itself
  let items;
  try {
    items = await seniorityLevelService.list(actor);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, "HR.SENIORITY.ADD");
  const canEdit = holdsAnywhere(actor, "HR.SENIORITY.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackButton href="/settings/hrm" label="Back to HRM settings" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Seniority levels</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "level" : "levels"} · how senior a designation is; a higher rank is more senior.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <SeniorityLevelInfoDialog />
          {canAdd && (
            <Button asChild>
              <Link href="/settings/hrm/seniority/new">
                <Plus />
                <span className="max-sm:sr-only">Add level</span>
              </Link>
            </Button>
          )}
        </div>
      </header>
      <SeniorityLevelsTable items={items} canManage={canEdit} />
    </div>
  );
}
