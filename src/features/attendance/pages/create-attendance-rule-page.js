import Link from "next/link";
import { forbidden } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { attendanceRuleService } from "@/features/attendance/services/attendanceRuleService";
import { AttendanceRuleForm } from "../components/attendance-rule-form";

export const metadata = { title: "Add attendance rule — Ahanex" };

export default async function CreateAttendanceRulePage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.ATTENDRULE.ACCESS");
  if (!holdsAnywhere(actor, "HR.ATTENDRULE.ADD")) forbidden();
  let organizations;
  try {
    organizations = await attendanceRuleService.listOrganizations(actor);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to attendance rules">
          <Link href="/settings/hrm/attendance-rules">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add attendance rule</h1>
          <p className="text-sm text-muted-foreground">A rule set for one organization. The default rule applies to every organization that has none of its own.</p>
        </div>
      </header>
      <AttendanceRuleForm organizations={organizations} />
    </div>
  );
}
