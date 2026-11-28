import { forbidden } from "next/navigation";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { parsePage } from "@/lib/pagination";
import { punchSyncService } from "@/features/attendance/services/punchSyncService";
import { PunchSyncSettingsForm } from "../components/punch-sync-settings-form";
import { PunchSyncStatus } from "../components/punch-sync-status";
import { RunsTable } from "../components/runs-table";
import { TerminalsTable } from "../components/terminals-table";

export const metadata = { title: "Punch sync — Ahanex" };

// Settings -> HRM settings -> Punch sync: whether the worker is copying punches from the ZK software, the settings, the devices and the latest polls.
// The menu opens with HR.PUNCHSYNC.ACCESS; the service needs HR.PUNCHSYNC.VIEW; the form and the device switches need EDIT. No credential is ever shown.
export default async function PunchSyncPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.PUNCHSYNC.ACCESS");
  const query = (await searchParams) ?? {};
  let status;
  let runs;
  try {
    [status, runs] = await Promise.all([punchSyncService.getStatus(actor), punchSyncService.listRuns(actor, { page: parsePage(query.page), pageSize: 10 })]);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canEdit = holdsAnywhere(actor, "HR.PUNCHSYNC.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackButton href="/settings/hrm" label="Back to HRM settings" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Punch sync</h1>
          <p className="text-sm text-muted-foreground">
            Copies the punches of the ZK software (face and card devices) into Ahanex, read-only, every few minutes. Employees stay registered in the ZK software with their Emp No.
          </p>
        </div>
      </header>
      <PunchSyncStatus status={status} />
      <PunchSyncSettingsForm state={status.state} configured={status.configured} readOnly={!canEdit} />
      <TerminalsTable terminals={status.terminals} readOnly={!canEdit} />
      <RunsTable items={runs.items} page={runs.page} pageSize={runs.pageSize} total={runs.total} />
    </div>
  );
}
