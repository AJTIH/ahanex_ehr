"use client";

import { useTransition } from "react";
import { logoutAction } from "@/features/auth/actions/auth-actions";

// Plain text button (used outside the app shell, e.g. on the forced password-change page).
export function LogoutButton() {
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => startTransition(() => logoutAction())}
      className="text-sm text-muted-foreground hover:text-foreground hover:underline disabled:opacity-50"
    >
      {pending ? "Signing out…" : "Sign out"}
    </button>
  );
}
