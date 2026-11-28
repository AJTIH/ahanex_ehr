import Link from "next/link";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { hasPermission, requirePagePermission, requireUser } from "@/lib/auth";
import { userService } from "@/features/user/services/userService";
import { UserInfoDialog } from "../components/user-info-dialog";
import { UsersTable } from "../components/users-table";

export const metadata = { title: "Users — Ahanex" };

export default async function UserPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "USER.ACCESS"); // the menu itself
  await requirePagePermission(actor, "USER.VIEW");
  const items = await userService.list(actor);
  const canManage = hasPermission(actor, "USER.EDIT");
  const canAdd = hasPermission(actor, "USER.ADD");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackToSettingsButton />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Users</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "account" : "accounts"} · manage sign-in access, roles and sessions.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <UserInfoDialog />
          {canAdd && (
            <Button asChild>
              <Link href="/users/new">
                <Plus />
                <span className="max-sm:sr-only">Add user</span>
              </Link>
            </Button>
          )}
        </div>
      </header>

      <UsersTable
        items={items}
        canManage={canManage}
        canRevoke={hasPermission(actor, "SESSION.REVOKE")}
        currentUserId={actor.id}
      />
    </div>
  );
}
