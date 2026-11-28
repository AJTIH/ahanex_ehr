"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Loader2, Mail } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { forgotPasswordAction } from "@/features/auth/actions/auth-actions";
import { FieldError, FormMessage } from "@/features/auth/components/password-field";

export function ForgotPasswordForm() {
  const [state, formAction, pending] = useActionState(forgotPasswordAction, null);
  const online = useOnlineStatus();

  if (state?.success) {
    return (
      <div className="flex w-full flex-col gap-4 text-center">
        <p className="rounded-md border border-border bg-muted px-3 py-3 text-sm text-foreground">
          If an account exists for that email address, we have sent a link to reset the password. The link works
          once and expires shortly.
        </p>
        <Link href="/login" className="text-sm text-muted-foreground hover:text-foreground hover:underline">
          Back to sign in
        </Link>
      </div>
    );
  }

  return (
    <form action={formAction} className="flex w-full flex-col gap-4">
      <FormMessage>{state?.error}</FormMessage>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="email">Email address</Label>
        <div className="relative">
          <Mail
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input id="email" name="email" type="email" autoComplete="email" className="pl-8" required autoFocus />
        </div>
        <FieldError messages={state?.fieldErrors?.email} />
      </div>
      <Button type="submit" className="mt-1 font-bold" disabled={pending || !online}>
        {pending && <Loader2 className="animate-spin" />}
        {pending ? "Sending…" : "Send reset link"}
      </Button>
      <Link href="/login" className="text-center text-sm text-muted-foreground hover:text-foreground hover:underline">
        Back to sign in
      </Link>
    </form>
  );
}
