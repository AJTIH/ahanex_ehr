import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { leaveTypeService } from "@/features/leave-type/services/leaveTypeService";
import { LeaveTypeForm } from "../components/leave-type-form";

export const metadata = { title: "Edit leave type — Ahanex" };

export default async function EditLeaveTypePage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.LEAVETYPE.ACCESS");

  let record;
  try {
    record = await leaveTypeService.get(actor, id);
  } catch (error) {
    if (error?.code === "LEAVE_TYPE_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canManage = holdsAnywhere(actor, "HR.LEAVETYPE.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to leave types">
          <Link href="/settings/hrm/leave-types">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canManage ? "Edit" : "View"} leave type</h1>
          <p className="text-sm text-muted-foreground">{record.name}</p>
        </div>
      </header>
      <LeaveTypeForm record={record} readOnly={!canManage} />
    </div>
  );
}
