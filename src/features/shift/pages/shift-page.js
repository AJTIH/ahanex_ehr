import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { shiftService } from "@/features/shift/services/shiftService";
import { ShiftInfoDialog } from "../components/shift-info-dialog";
import { ShiftsTable } from "../components/shifts-table";

export const metadata = { title: "Shifts — Ahanex" };

export default async function ShiftPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.SHIFT.ACCESS"); // the menu itself
  let items;
  try {
    ({ items } = await shiftService.list(actor, { page: 1, pageSize: 200 }));
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, "HR.SHIFT.ADD");
  const canEdit = holdsAnywhere(actor, "HR.SHIFT.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackButton href="/settings/hrm" label="Back to HRM settings" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Shifts</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "shift" : "shifts"} · the duty patterns and the departments approved to use each one.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <ShiftInfoDialog />
          {canAdd && (
            <Button asChild>
              <Link href="/settings/hrm/shifts/new">
                <Plus />
                <span className="max-sm:sr-only">Add shift</span>
              </Link>
            </Button>
          )}
        </div>
      </header>
      <ShiftsTable items={items} canManage={canEdit} />
    </div>
  );
}
