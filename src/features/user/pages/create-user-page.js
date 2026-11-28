import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { userService } from "@/features/user/services/userService";
import { UserForm } from "../components/user-form";

export const metadata = { title: "Add User — Ahanex" };

export default async function CreateUserPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "USER.ACCESS"); // the menu itself
  await requirePagePermission(actor, "USER.ADD");
  const options = await userService.assignmentOptions(actor);

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to users">
          <Link href="/users">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add user</h1>
          <p className="text-sm text-muted-foreground">Create an account with a temporary password.</p>
        </div>
      </header>

      <UserForm options={options} />
    </div>
  );
}
