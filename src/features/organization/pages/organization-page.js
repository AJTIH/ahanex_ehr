import { forbidden } from "next/navigation";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { organizationService } from "@/features/organization/services/organizationService";
import { OrganizationInfoDialog } from "../components/organization-info-dialog";
import { OrganizationsTable } from "../components/organizations-table";

export const metadata = { title: "Organizations — Ahanex" };

export default async function OrganizationPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "ORGANIZATION.ACCESS"); // the menu itself
  let items;
  try {
    items = await organizationService.list(actor); // View right + data scope, checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canEdit = holdsAnywhere(actor, "ORGANIZATION.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackToSettingsButton />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Organizations</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "organization" : "organizations"} · the bodies that make up the campus.
            </p>
          </div>
        </div>
        <OrganizationInfoDialog />
      </header>

      <OrganizationsTable items={items} canManage={canEdit} />
    </div>
  );
}
