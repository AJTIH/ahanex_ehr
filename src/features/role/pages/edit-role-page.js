import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { hasPermission, requirePagePermission, requireUser } from "@/lib/auth";
import { roleService } from "@/features/role/services/roleService";
import { RoleForm } from "../components/role-form";

export const metadata = { title: "Edit Role — Ahanex" };

export default async function EditRolePage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "ROLE.ACCESS"); // the menu itself
  await requirePagePermission(actor, "ROLE.VIEW");

  let role;
  try {
    role = await roleService.get(actor, id);
  } catch (error) {
    if (error?.code === "ROLE_NOT_FOUND") notFound();
    throw error;
  }
  const canManage = hasPermission(actor, "ROLE.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to roles">
          <Link href="/roles">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canManage ? "Edit role" : "View role"}</h1>
          <p className="text-sm text-muted-foreground">{role.name}</p>
        </div>
      </header>

      <RoleForm role={role} permissions={role.allPermissions} readOnly={!canManage} />
    </div>
  );
}
