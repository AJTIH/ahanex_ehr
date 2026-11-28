import { forbidden } from "next/navigation";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { organizationService } from "@/features/organization/services/organizationService";
import { CampusForm } from "../components/campus-form";

export const metadata = { title: "Campus — Ahanex" };

export default async function CampusPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "CAMPUS_PROFILE.ACCESS"); // the menu itself
  let campus;
  try {
    campus = await organizationService.getCampus(actor); // View right, campus-wide, checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canEdit = holdsAnywhere(actor, "CAMPUS_PROFILE.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackToSettingsButton />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Campus</h1>
          <p className="text-sm text-muted-foreground">The single campus that holds all the organizations.</p>
        </div>
      </header>

      <CampusForm campus={campus} readOnly={!canEdit} />
    </div>
  );
}
