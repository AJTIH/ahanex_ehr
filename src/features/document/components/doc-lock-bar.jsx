"use client";

import { useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import { LockKeyhole } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { Button } from "@/components/ui/button";
import { lockDocAction } from "../actions/doc-step-up-actions";

export function DocLockBar({ unlockedUntil }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const until = unlockedUntil ? new Date(unlockedUntil).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;

  // When the unlock window ends, reload so the full-page lock screen appears without the user having to click.
  useEffect(() => {
    if (!unlockedUntil) return undefined;
    const ms = new Date(unlockedUntil).getTime() - Date.now();
    const timer = setTimeout(() => router.refresh(), Math.max(ms, 0) + 500);
    return () => clearTimeout(timer);
  }, [unlockedUntil, router]);

  function lock() {
    startTransition(async () => {
      await unwrapAction(lockDocAction());
      router.refresh();
    });
  }

  return (
    <div className="mb-3 flex items-center justify-end gap-2 text-xs text-muted-foreground">
      {until && <span>Documents unlocked until {until}</span>}
      <Button type="button" variant="outline" size="sm" onClick={lock} disabled={pending}>
        <LockKeyhole aria-hidden /> Lock now
      </Button>
    </div>
  );
}
