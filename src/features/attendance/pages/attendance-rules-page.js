import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { attendanceRuleService } from "@/features/attendance/services/attendanceRuleService";
import { AttendanceRuleInfoDialog } from "../components/attendance-rule-info-dialog";
import { AttendanceRulesTable } from "../components/attendance-rules-table";

export const metadata = { title: "Attendance rules — Ahanex" };

// Settings -> HRM settings -> Attendance rules: the late-coming and early-going policy as data. The menu opens with HR.ATTENDRULE.ACCESS; the service needs
// HR.ATTENDRULE.VIEW; Add and Edit have their own rights.
export default async function AttendanceRulesPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.ATTENDRULE.ACCESS");
  let items;
  try {
    ({ items } = await attendanceRuleService.list(actor, { page: 1, pageSize: 200 }));
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, "HR.ATTENDRULE.ADD");
  const canEdit = holdsAnywhere(actor, "HR.ATTENDRULE.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackButton href="/settings/hrm" label="Back to HRM settings" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Attendance rules</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "rule set" : "rule sets"} · grace for late coming, early going, missed punches and how punches are read. Open the eye on a row for worked examples.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <AttendanceRuleInfoDialog />
          {canAdd && (
            <Button asChild>
              <Link href="/settings/hrm/attendance-rules/new">
                <Plus />
                <span className="max-sm:sr-only">Add rule</span>
              </Link>
            </Button>
          )}
        </div>
      </header>
      <AttendanceRulesTable items={items} canManage={canEdit} />
    </div>
  );
}
