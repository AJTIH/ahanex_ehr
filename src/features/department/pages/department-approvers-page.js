import { forbidden } from "next/navigation";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { departmentApproverOverviewService } from "@/features/department/services/departmentApproverOverviewService";
import { DepartmentApproversBoard } from "../components/department-approvers-board";

export const metadata = { title: "Heads and incharges — Ahanex" };

export default async function DepartmentApproversPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "DEPARTMENT_APPROVER.ACCESS"); // the menu itself
  let items;
  try {
    items = await departmentApproverOverviewService.overview(actor); // View right + data scope, checked in the departments service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canManage = holdsAnywhere(actor, "DEPARTMENT.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackToSettingsButton />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Heads and incharges</h1>
          <p className="text-sm text-muted-foreground">
            Who answers for each department: its head, incharges and acting incharges. Approval workflows pick their approvers from here, so a head who sits in another department is marked as “Head of &lt;department&gt;”.
          </p>
        </div>
      </header>
      <DepartmentApproversBoard items={items} canManage={canManage} />
    </div>
  );
}
