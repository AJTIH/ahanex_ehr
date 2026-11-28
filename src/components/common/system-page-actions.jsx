"use client";

import { useRouter, usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";

/** The URL that 404'd or errored, read client-side so it's accurate regardless of how the
 * boundary was reached (an unmatched route, or an explicit notFound()/throw deep in a page). */
export function AttemptedPathChip({ label = "Path" }) {
  const pathname = usePathname();
  if (!pathname) return null;
  return (
    <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span>{label}</span>
      <code className="rounded-md border border-border bg-muted px-2 py-1 font-mono text-foreground">{pathname}</code>
    </p>
  );
}

export function BackButton({ children = "Go back" }) {
  const router = useRouter();
  return (
    <Button type="button" variant="outline" onClick={() => router.back()}>
      {children}
    </Button>
  );
}
