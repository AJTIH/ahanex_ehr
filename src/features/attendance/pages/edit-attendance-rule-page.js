import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { attendanceRuleService } from "@/features/attendance/services/attendanceRuleService";
import { AttendanceRuleForm } from "../components/attendance-rule-form";

export const metadata = { title: "Edit attendance rule — Ahanex" };

export default async function EditAttendanceRulePage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.ATTENDRULE.ACCESS");

  let rule;
  let organizations;
  try {
    [rule, organizations] = await Promise.all([attendanceRuleService.get(actor, id), attendanceRuleService.listOrganizations(actor)]);
  } catch (error) {
    if (error?.code === "ATTENDANCE_RULE_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canManage = holdsAnywhere(actor, "HR.ATTENDRULE.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to attendance rules">
          <Link href="/settings/hrm/attendance-rules">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canManage ? "Edit" : "View"} attendance rule</h1>
          <p className="text-sm text-muted-foreground">{rule.name}</p>
        </div>
      </header>
      <AttendanceRuleForm rule={rule} organizations={organizations} readOnly={!canManage} />
    </div>
  );
}
