"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { verifyMfaAction } from "@/features/auth/actions/auth-actions";
import { FieldError, FormMessage } from "@/features/auth/components/password-field";

// smsHref: shown when an administrator also allowed SMS codes for this user.
export function MfaVerifyForm({ next, smsHref }) {
  const [state, formAction, pending] = useActionState(verifyMfaAction, null);
  const online = useOnlineStatus();

  return (
    <form action={formAction} className="flex w-full flex-col gap-4">
      <input type="hidden" name="next" value={next ?? ""} />
      <FormMessage>{state?.error}</FormMessage>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="code">Authentication code</Label>
        <Input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" required maxLength={12} autoFocus />
        <FieldError messages={state?.fieldErrors?.code} />
      </div>
      <Button type="submit" className="font-bold" disabled={pending || !online}>
        {pending && <Loader2 className="animate-spin" />}
        {pending ? "Checking…" : "Verify"}
      </Button>
      {smsHref && (
        <Link href={smsHref} className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          Send me an SMS code instead
        </Link>
      )}
    </form>
  );
}
