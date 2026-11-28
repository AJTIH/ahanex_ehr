"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { confirmMfaEnrolmentAction } from "@/features/auth/actions/auth-actions";
import { FieldError, FormMessage } from "@/features/auth/components/password-field";

const groups = (secret) => secret.match(/.{1,4}/g)?.join(" ") ?? secret;

export function MfaEnrolForm({ secret, uri, qr, next }) {
  const [state, formAction, pending] = useActionState(confirmMfaEnrolmentAction, null);
  const online = useOnlineStatus();

  if (state?.success && state.recoveryCodes) {
    return (
      <div className="flex w-full flex-col gap-4">
        <p role="status" className="rounded-md border border-border bg-muted px-3 py-2 text-sm">
          Two-factor authentication is on. Save these recovery codes now — each works once, and they are not shown again.
        </p>
        <ul className="grid grid-cols-2 gap-2 rounded-md border p-3 font-mono text-sm" aria-label="Recovery codes">
          {state.recoveryCodes.map((code) => (
            <li key={code}>{code}</li>
          ))}
        </ul>
        <Button asChild className="font-bold">
          <Link href={next || "/modules"}>I have saved them — continue</Link>
        </Button>
      </div>
    );
  }

  return (
    <form action={formAction} className="flex w-full flex-col gap-4">
      <FormMessage>{state?.error}</FormMessage>
      <div className="flex flex-col gap-2 rounded-md border p-3 text-sm">
        <span className="text-muted-foreground">
          Open your authenticator app, choose “Scan a QR code” and point the camera here:
        </span>
        {/* White tile with a quiet margin so the code scans in dark mode too. */}
        {/* eslint-disable-next-line @next/next/no-img-element -- inline data URL, nothing to optimise */}
        <img
          src={qr}
          alt="QR code for your authenticator app"
          width={192}
          height={192}
          data-testid="mfa-qr"
          className="mx-auto size-48 rounded-md bg-white p-1"
        />
        <span className="text-muted-foreground">Cannot scan? Choose “Enter a setup key” (time-based) and type:</span>
        <code className="font-mono text-base tracking-wider break-all" data-testid="mfa-secret">
          {groups(secret)}
        </code>
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">Setup link (for password managers)</summary>
          <code className="mt-1 block font-mono break-all">{uri}</code>
        </details>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="code">6-digit code from the app</Label>
        <Input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" required maxLength={12} />
        <FieldError messages={state?.fieldErrors?.code} />
      </div>
      <Button type="submit" className="font-bold" disabled={pending || !online}>
        {pending && <Loader2 className="animate-spin" />}
        {pending ? "Checking…" : "Turn on two-factor"}
      </Button>
    </form>
  );
}
