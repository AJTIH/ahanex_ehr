import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { shiftService } from "@/features/shift/services/shiftService";
import { ShiftForm } from "../components/shift-form";

export const metadata = { title: "Edit shift — Ahanex" };

export default async function EditShiftPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.SHIFT.ACCESS");

  let record;
  try {
    record = await shiftService.get(actor, id);
  } catch (error) {
    if (error?.code === "SHIFT_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canManage = holdsAnywhere(actor, "HR.SHIFT.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to shifts">
          <Link href="/settings/hrm/shifts">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canManage ? "Edit" : "View"} shift</h1>
          <p className="text-sm text-muted-foreground">{record.name}</p>
        </div>
      </header>
      <ShiftForm record={record} readOnly={!canManage} />
    </div>
  );
}
