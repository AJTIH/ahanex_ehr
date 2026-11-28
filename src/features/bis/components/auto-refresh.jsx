"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// Re-reads the page every few seconds while a fetch is waiting or running, so its status and row counts
// update without a manual reload. Renders nothing; stops as soon as nothing is active.
export function AutoRefresh({ active, everyMs = 5000 }) {
  const router = useRouter();

  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => router.refresh(), everyMs);
    return () => clearInterval(timer);
  }, [active, everyMs, router]);

  return null;
}
