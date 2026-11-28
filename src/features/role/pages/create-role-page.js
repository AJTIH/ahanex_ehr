import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { roleService } from "@/features/role/services/roleService";
import { RoleForm } from "../components/role-form";

export const metadata = { title: "Add Role — Ahanex" };

export default async function CreateRolePage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "ROLE.ACCESS"); // the menu itself
  await requirePagePermission(actor, "ROLE.ADD");
  const permissions = await roleService.permissionCatalogue(actor);

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to roles">
          <Link href="/roles">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add role</h1>
          <p className="text-sm text-muted-foreground">Define a role and choose what it can open and do in each module.</p>
        </div>
      </header>

      <RoleForm permissions={permissions} />
    </div>
  );
}
