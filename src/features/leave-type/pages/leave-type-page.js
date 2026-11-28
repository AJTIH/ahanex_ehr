import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { leaveTypeService } from "@/features/leave-type/services/leaveTypeService";
import { LeaveTypeInfoDialog } from "../components/leave-type-info-dialog";
import { LeaveTypesTable } from "../components/leave-types-table";

export const metadata = { title: "Leave types — Ahanex" };

export default async function LeaveTypePage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.LEAVETYPE.ACCESS"); // the menu itself
  let items;
  try {
    ({ items } = await leaveTypeService.list(actor, { page: 1, pageSize: 200 }));
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, "HR.LEAVETYPE.ADD");
  const canEdit = holdsAnywhere(actor, "HR.LEAVETYPE.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackButton href="/settings/hrm" label="Back to HRM settings" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Leave types</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "leave type" : "leave types"} · how each kind of leave is treated and how many days each kind of employee gets.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <LeaveTypeInfoDialog />
          {canAdd && (
            <Button asChild>
              <Link href="/settings/hrm/leave-types/new">
                <Plus />
                <span className="max-sm:sr-only">Add leave type</span>
              </Link>
            </Button>
          )}
        </div>
      </header>
      <LeaveTypesTable items={items} canManage={canEdit} />
    </div>
  );
}
