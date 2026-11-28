import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { organizationService } from "@/features/organization/services/organizationService";
import { OrganizationForm } from "../components/organization-form";

export const metadata = { title: "Edit Organization — Ahanex" };

export default async function EditOrganizationPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "ORGANIZATION.ACCESS"); // the menu itself

  let organization;
  try {
    organization = await organizationService.get(actor, id); // View right + data scope
  } catch (error) {
    if (error?.code === "ORGANIZATION_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canManage = holdsAnywhere(actor, "ORGANIZATION.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to organizations">
          <Link href="/organizations">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canManage ? "Edit organization" : "View organization"}</h1>
          <p className="text-sm text-muted-foreground">{organization.name}</p>
        </div>
      </header>

      <OrganizationForm organization={organization} readOnly={!canManage} />
    </div>
  );
}
