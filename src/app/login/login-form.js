"use client";

import { useActionState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { loginAction } from "@/features/auth/actions/auth-actions";
import { FieldError, FormMessage, PasswordField } from "@/features/auth/components/password-field";

export function LoginForm({ next }) {
  const [state, formAction, pending] = useActionState(loginAction, null);
  const online = useOnlineStatus();

  return (
    <form action={formAction} className="mt-8 space-y-5">
      <input type="hidden" name="next" value={next ?? ""} />
      <FormMessage>{state?.error}</FormMessage>

      <div className="space-y-1.5">
        <Label htmlFor="user-code">User code</Label>
        <Input
          id="user-code"
          name="username"
          type="text"
          placeholder="Enter your user code"
          autoComplete="username"
          defaultValue={state?.username ?? ""}
          required
          autoFocus
        />
        <FieldError messages={state?.fieldErrors?.username} />
      </div>

      <PasswordField
        id="password"
        name="password"
        label="Password"
        autoComplete="current-password"
        showIcon={false}
        errors={state?.fieldErrors?.password}
      />

      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Checkbox id="keep-signed-in" name="remember" defaultChecked />
          <Label htmlFor="keep-signed-in" className="font-normal text-muted-foreground">
            Keep me signed in
          </Label>
        </div>
        <Link href="/forgot-password" className="text-sm font-medium text-primary hover:underline">
          Forgot password?
        </Link>
      </div>

      <Button
        type="submit"
        disabled={pending || !online}
        className="h-10 w-full text-sm shadow-sm transition-shadow hover:shadow-md"
      >
        {pending && <Loader2 className="animate-spin" />}
        {pending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}
