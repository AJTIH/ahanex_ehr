import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { completionFieldService } from "@/features/profile/completion/services/completionFieldService";
import { CompletionFieldsTable } from "../components/completion-fields-table";

export const metadata = { title: "Profile completion — Ahanex" };

export default async function CompletionSettingsPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.COMPLETION.ACCESS");
  const [fields, dueDays] = await Promise.all([completionFieldService.list(actor), completionFieldService.getDueDays(actor)]);
  const canEdit = holdsAnywhere(actor, "HR.COMPLETION.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackButton href="/settings/hrm" label="Back to HRM settings" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Profile completion</h1>
          <p className="text-sm text-muted-foreground">Choose which profile fields are required for Level 1 (mandatory, verified by HR staff) and Level 2 (full profile, verified by the HR Manager), and the due days for each level.</p>
        </div>
      </header>
      <CompletionFieldsTable fields={fields} dueDays={dueDays} readOnly={!canEdit} />
    </div>
  );
}
