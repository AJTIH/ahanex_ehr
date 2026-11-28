"use client";

import Link from "next/link";
import { useActionState, useEffect, useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { sendOtpAction, verifyOtpAction } from "@/features/auth/actions/auth-actions";
import { FieldError, FormMessage } from "@/features/auth/components/password-field";

// Second step for a user an administrator allowed SMS sign-in codes. Nothing is sent when the page opens (a page
// view must not text anyone): the user presses "Send code", then types the 6 digits.
// maskedMobile: where a code would go; resendInSeconds: cooldown left on an already-sent code; backHref: link to the
// authenticator form when the user has one.
export function MfaOtpForm({ next, canSend, maskedMobile, resendInSeconds = 0, backHref }) {
  const [state, formAction, verifying] = useActionState(verifyOtpAction, null);
  const [sendPending, startSend] = useTransition();
  const [sent, setSent] = useState(resendInSeconds > 0);
  const [mobile, setMobile] = useState(maskedMobile);
  const [wait, setWait] = useState(resendInSeconds);
  const [sendError, setSendError] = useState(null);
  const online = useOnlineStatus();

  useEffect(() => {
    if (wait <= 0) return undefined;
    const timer = setTimeout(() => setWait((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  function sendCode() {
    setSendError(null);
    startSend(async () => {
      const result = await sendOtpAction();
      if (result?.error) {
        setSendError(result.error);
        return;
      }
      setSent(true);
      setMobile(result.maskedMobile);
      setWait(result.resendInSeconds);
    });
  }

  if (!canSend) {
    return (
      <p role="alert" className="text-sm text-destructive">
        No mobile number is registered for your account, so an SMS code cannot be sent. Ask an administrator to add one.
      </p>
    );
  }

  return (
    <div className="flex w-full flex-col gap-4">
      <FormMessage>{sendError}</FormMessage>
      <div className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">
          {sent ? `We sent a 6-digit code to ${mobile}.` : `We will text a 6-digit code to ${mobile}.`}
        </p>
        <Button type="button" variant={sent ? "outline" : "default"} onClick={sendCode} disabled={sendPending || wait > 0 || !online}>
          {sendPending && <Loader2 className="animate-spin" />}
          {sendPending ? "Sending…" : wait > 0 ? `Resend in ${wait}s` : sent ? "Resend code" : "Send code"}
        </Button>
      </div>

      {sent && (
        <form action={formAction} className="flex flex-col gap-4">
          <input type="hidden" name="next" value={next ?? ""} />
          <FormMessage>{state?.error}</FormMessage>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="otp-code">SMS code</Label>
            <Input id="otp-code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" required maxLength={6} autoFocus />
            <FieldError messages={state?.fieldErrors?.code} />
          </div>
          <Button type="submit" className="font-bold" disabled={verifying || !online}>
            {verifying && <Loader2 className="animate-spin" />}
            {verifying ? "Checking…" : "Verify"}
          </Button>
        </form>
      )}

      {backHref && (
        <Link href={backHref} className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          Use my authenticator app instead
        </Link>
      )}
    </div>
  );
}
