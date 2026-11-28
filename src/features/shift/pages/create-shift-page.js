import Link from "next/link";
import { forbidden } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { ShiftForm } from "../components/shift-form";

export const metadata = { title: "Add shift — Ahanex" };

export default async function CreateShiftPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.SHIFT.ACCESS");
  if (!holdsAnywhere(actor, "HR.SHIFT.ADD")) forbidden();

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to shifts">
          <Link href="/settings/hrm/shifts">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add shift</h1>
          <p className="text-sm text-muted-foreground">Give the shift a code, a name and its times. The departments that may use it are set afterwards.</p>
        </div>
      </header>
      <ShiftForm />
    </div>
  );
}
