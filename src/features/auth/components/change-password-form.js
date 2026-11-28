"use client";

import { useActionState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { changePasswordAction } from "@/features/auth/actions/auth-actions";
import { FormMessage, PasswordField } from "@/features/auth/components/password-field";

export function ChangePasswordForm() {
  const [state, formAction, pending] = useActionState(changePasswordAction, null);
  const online = useOnlineStatus();

  return (
    <form action={formAction} className="flex w-full flex-col gap-4">
      <FormMessage>{state?.error}</FormMessage>
      <PasswordField
        id="currentPassword"
        name="currentPassword"
        label="Current password"
        autoComplete="current-password"
        errors={state?.fieldErrors?.currentPassword}
        autoFocus
      />
      <PasswordField
        id="newPassword"
        name="newPassword"
        label="New password"
        autoComplete="new-password"
        errors={state?.fieldErrors?.newPassword}
      />
      <PasswordField
        id="confirmPassword"
        name="confirmPassword"
        label="Confirm new password"
        autoComplete="new-password"
        errors={state?.fieldErrors?.confirmPassword}
      />
      <p className="text-xs text-muted-foreground">
        At least 10 characters, with an uppercase letter, a lowercase letter and a number. Other devices will be
        signed out.
      </p>
      <Button type="submit" className="font-bold" disabled={pending || !online}>
        {pending && <Loader2 className="animate-spin" />}
        {pending ? "Saving…" : "Change password"}
      </Button>
    </form>
  );
}
