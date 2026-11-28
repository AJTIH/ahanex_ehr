import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { hasPermission, requirePagePermission, requireUser } from "@/lib/auth";
import { userService } from "@/features/user/services/userService";
import { UserAccountActions } from "../components/user-account-actions";
import { UserAssignments } from "../components/user-assignments";
import { UserForm } from "../components/user-form";
import { UserProfileHeader } from "../components/user-profile-header";

export const metadata = { title: "Edit User — Ahanex" };

export default async function EditUserPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "USER.ACCESS"); // the menu itself
  await requirePagePermission(actor, "USER.EDIT");

  let user;
  try {
    user = await userService.get(actor, id);
  } catch (error) {
    if (error?.code === "USER_NOT_FOUND") notFound();
    throw error;
  }
  const options = await userService.assignmentOptions(actor);
  const persons = await userService.linkablePersons(actor, user.id);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <Button asChild variant="ghost" size="sm">
          <Link href="/users">
            <ArrowLeft />
            Users
          </Link>
        </Button>
        <span className="text-sm text-muted-foreground">/ Edit user</span>
      </div>

      <UserProfileHeader user={user} />

      <UserForm
        user={user}
        options={options}
        persons={persons}
        below={
          <UserAssignments
            userId={user.id}
            assignments={user.assignments}
            options={options}
            canManageRoles={hasPermission(actor, "ROLE.EDIT")}
          />
        }
        aside={
          <UserAccountActions
            user={user}
            canManage={hasPermission(actor, "USER.EDIT")}
            canRevoke={hasPermission(actor, "SESSION.REVOKE")}
            isSelf={Number(user.id) === actor.id}
          />
        }
      />
    </div>
  );
}
