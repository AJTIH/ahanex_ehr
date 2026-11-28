import Link from "next/link";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { hasPermission, requirePagePermission, requireUser } from "@/lib/auth";
import { roleService } from "@/features/role/services/roleService";
import { RoleInfoDialog } from "../components/role-info-dialog";
import { RolesTable } from "../components/roles-table";

export const metadata = { title: "Roles — Ahanex" };

export default async function RolePage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "ROLE.ACCESS"); // the menu itself
  await requirePagePermission(actor, "ROLE.VIEW");
  const items = await roleService.list(actor);
  const canEdit = hasPermission(actor, "ROLE.EDIT");
  const canAdd = hasPermission(actor, "ROLE.ADD");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackToSettingsButton />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Roles</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "role" : "roles"} · choose what each role can open and do.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <RoleInfoDialog />
          {canAdd && (
            <Button asChild>
              <Link href="/roles/new">
                <Plus />
                <span className="max-sm:sr-only">Add role</span>
              </Link>
            </Button>
          )}
        </div>
      </header>

      <RolesTable items={items} canManage={canEdit} />
    </div>
  );
}
