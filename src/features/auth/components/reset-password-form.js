"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { resetPasswordAction } from "@/features/auth/actions/auth-actions";
import { FormMessage, PasswordField } from "@/features/auth/components/password-field";

export function ResetPasswordForm({ token }) {
  const [state, formAction, pending] = useActionState(resetPasswordAction, null);
  const online = useOnlineStatus();

  return (
    <form action={formAction} className="flex w-full flex-col gap-4">
      <input type="hidden" name="token" value={token} />
      <FormMessage>{state?.error}</FormMessage>
      <PasswordField
        id="password"
        name="password"
        label="New password"
        autoComplete="new-password"
        errors={state?.fieldErrors?.password}
        autoFocus
      />
      <PasswordField
        id="confirmPassword"
        name="confirmPassword"
        label="Confirm new password"
        autoComplete="new-password"
        errors={state?.fieldErrors?.confirmPassword}
      />
      <p className="text-xs text-muted-foreground">
        At least 10 characters, with an uppercase letter, a lowercase letter and a number.
      </p>
      <Button type="submit" className="font-bold" disabled={pending || !online}>
        {pending && <Loader2 className="animate-spin" />}
        {pending ? "Saving…" : "Reset password"}
      </Button>
      <Link href="/forgot-password" className="text-center text-sm text-muted-foreground hover:text-foreground hover:underline">
        Request a new link
      </Link>
    </form>
  );
}
