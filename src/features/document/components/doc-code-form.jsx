"use client";

import { useEffect, useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { sendDocOtpAction } from "../actions/doc-step-up-actions";

// Send a one-time code, then type it. Used for the module unlock and, with a fileId, for opening one secure file.
// Nothing is sent when it renders: the user presses "Send code". `onSubmit(code)` does the verification and may throw.
export function DocCodeForm({ canSend, maskedMobile, hasAuthenticator, resendInSeconds = 0, purpose = "DOC_UNLOCK", fileId = null, submitLabel = "Verify", onSubmit }) {
  const online = useOnlineStatus();
  const [sendPending, startSend] = useTransition();
  const [verifyPending, startVerify] = useTransition();
  const [sent, setSent] = useState(resendInSeconds > 0);
  const [mobile, setMobile] = useState(maskedMobile);
  const [wait, setWait] = useState(resendInSeconds);
  const [code, setCode] = useState("");
  const [error, setError] = useState(null);

  useEffect(() => {
    if (wait <= 0) return undefined;
    const timer = setTimeout(() => setWait((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  function sendCode() {
    setError(null);
    startSend(async () => {
      try {
        const result = await unwrapAction(sendDocOtpAction({ purpose, fileId }));
        setSent(true);
        setMobile(result.maskedMobile);
        setWait(result.resendInSeconds);
      } catch (err) {
        setError(err.message);
      }
    });
  }

  function verify(event) {
    event.preventDefault();
    setError(null);
    startVerify(async () => {
      try {
        await onSubmit(code);
        setCode("");
      } catch (err) {
        setError(err.message);
      }
    });
  }

  if (!canSend && !hasAuthenticator) {
    return (
      <p role="alert" className="text-sm text-destructive">
        No mobile number or authenticator app is set up for your account, so a code cannot be sent. Ask an administrator to add your mobile number.
      </p>
    );
  }

  return (
    <div className="flex w-full max-w-sm flex-col gap-4">
      {canSend && (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">{sent ? `We sent a 6-digit code to ${mobile}.` : `We will text a 6-digit code to ${mobile}.`}</p>
          <Button type="button" variant={sent ? "outline" : "default"} onClick={sendCode} disabled={sendPending || wait > 0 || !online}>
            {sendPending && <Loader2 className="animate-spin" />}
            {sendPending ? "Sending…" : wait > 0 ? `Resend in ${wait}s` : sent ? "Resend code" : "Send code"}
          </Button>
        </div>
      )}
      {(sent || hasAuthenticator) && (
        <form onSubmit={verify} className="flex flex-col gap-3">
          <Field data-invalid={Boolean(error)}>
            <FieldLabel htmlFor={`doc-code-${purpose}`}>{sent ? "Code" : "Authenticator code"}</FieldLabel>
            <Input
              id={`doc-code-${purpose}`}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              required
              autoFocus
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
            />
            {hasAuthenticator && <FieldDescription className="text-xs">You can also enter the current code from your authenticator app.</FieldDescription>}
            {error && <FieldError>{error}</FieldError>}
          </Field>
          <Button type="submit" disabled={verifyPending || code.length !== 6 || !online}>
            {verifyPending && <Loader2 className="animate-spin" />}
            {verifyPending ? "Checking…" : submitLabel}
          </Button>
        </form>
      )}
    </div>
  );
}
