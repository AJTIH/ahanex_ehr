"use client";

import { useTransition } from "react";
import { LogOut } from "lucide-react";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { logoutAction } from "@/features/auth/actions/auth-actions";

export function LogoutMenuItem() {
  const [pending, startTransition] = useTransition();
  return (
    <DropdownMenuItem
      disabled={pending}
      onSelect={(event) => {
        event.preventDefault();
        startTransition(() => logoutAction());
      }}
      className="gap-3 rounded-lg px-3 py-2 text-sm"
    >
      <LogOut className="size-4 text-destructive" />
      {pending ? "Signing out…" : "Log out"}
    </DropdownMenuItem>
  );
}
