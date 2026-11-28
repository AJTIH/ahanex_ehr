import { AuthShell } from "@/features/auth/components/auth-shell";
import { ChangePasswordForm } from "@/features/auth/components/change-password-form";
import { LogoutButton } from "@/features/auth/components/logout-button";
import { requireUser } from "@/lib/auth";

export const metadata = { title: "Change password — Ahanex" };

export default async function ChangePasswordPage() {
  const user = await requireUser({ allowMustChange: true });

  return (
    <AuthShell
      title="Change password"
      description={
        user.mustChangePassword
          ? "You must set a new password before continuing"
          : "Update the password for your account"
      }
    >
      <ChangePasswordForm />
      <div className="mt-4">
        <LogoutButton />
      </div>
    </AuthShell>
  );
}
