import Link from "next/link";
import { forbidden } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { LeaveTypeForm } from "../components/leave-type-form";

export const metadata = { title: "Add leave type — Ahanex" };

export default async function CreateLeaveTypePage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.LEAVETYPE.ACCESS");
  if (!holdsAnywhere(actor, "HR.LEAVETYPE.ADD")) forbidden();

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to leave types">
          <Link href="/settings/hrm/leave-types">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add leave type</h1>
          <p className="text-sm text-muted-foreground">Give the leave type a code and a name, and say how it is treated. Entitlements are set afterwards.</p>
        </div>
      </header>
      <LeaveTypeForm />
    </div>
  );
}
