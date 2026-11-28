import { forbidden } from "next/navigation";
import { completionService } from "@/features/profile/completion/services/completionService";
import { ProfilesToCompleteTable } from "@/features/profile/components/profiles-to-complete-table";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";

export const metadata = { title: "Profiles to complete — Ahanex" };

// Employee profiles that are not 100% complete (inside the viewer's data scope), lowest first; the table sorts and pages them.
export default async function ProfilesToCompletePage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.PROFILE.ACCESS"); // the menu itself
  if (!holdsAnywhere(actor, "HR.PROFILE.VIEW")) forbidden();
  const rows = await completionService.listAllIncomplete(actor);
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Profiles to complete</h1>
        <p className="text-sm text-muted-foreground">Employees whose profile is not yet 100% complete. Click a column heading to sort.</p>
      </header>
      <ProfilesToCompleteTable rows={rows} />
    </div>
  );
}
