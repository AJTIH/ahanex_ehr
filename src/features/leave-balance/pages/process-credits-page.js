import { forbidden } from "next/navigation";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requireUser } from "@/lib/auth";
import { employeeService } from "@/features/employee/services/employeeService";
import { employmentCategoryService } from "@/features/employment-category/services/employmentCategoryService";
import { STAGES } from "@/features/employment-category/constants/stages";
import { leaveCreditPolicyService } from "@/features/leave-balance/services/leaveCreditPolicyService";
import { ProcessCreditsPanel } from "../components/process-credits-panel";

export const metadata = { title: "Process leave credits — Ahanex" };

const campusToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

// HRM -> Leave -> Process credits. The menu is opened by HR.LEAVE.ACCESS; this page needs HR.LEAVE.PROCESS (for the whole campus or for a
// part of it: the service limits every run to the caller's data scope, so a scoped user is allowed in and only ever sees their part).
export default async function ProcessCreditsPage() {
  const actor = await requireUser();
  if (!holdsAnywhere(actor, "HR.LEAVE.PROCESS")) forbidden();

  let options;
  let categories;
  let policy;
  try {
    options = await employeeService.dueFilterOptions(actor, "HR.LEAVE.PROCESS"); // organization and department names only
    categories = (await employmentCategoryService.listActiveByStages(actor, STAGES)).map((entry) => ({ id: Number(entry.id), name: entry.name }));
    policy = await leaveCreditPolicyService.getPolicy();
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackButton href="/hr" label="Back to HRM" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Process leave credits</h1>
          <p className="text-sm text-muted-foreground">
            Choose who to process and an as-of date, check the preview, then post. Credits are written to the leave ledger; running it again never credits the same month twice.
          </p>
        </div>
      </header>
      <ProcessCreditsPanel organizations={options.organizations} departments={options.departments} categories={categories} accrualStartDate={policy.accrualStartDate} today={campusToday()} />
    </div>
  );
}
