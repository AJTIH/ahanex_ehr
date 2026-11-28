"use client";

import { useLinkStatus } from "next/link";
import { Loader2 } from "lucide-react";

/** Drop into a `<Link>` in place of its icon — swaps to a spinner for exactly that link while its
 * navigation is pending, via React's Suspense-backed link status (no manual transition wiring).
 * `pendingClassName` sizes the spinner to match the icon it replaces. Pass the icon as `children` (`<PendingLinkIcon><ArrowRight /></PendingLinkIcon>`), not as a
 * component-reference prop — a bare component reference can't cross a Server → Client Component
 * boundary, only an already-rendered element can. */
export function PendingLinkIcon({ icon: Icon, children, pendingClassName = "" }) {
  const { pending } = useLinkStatus();
  if (pending) return <Loader2 className={`animate-spin ${pendingClassName}`} />;
  return Icon ? <Icon /> : children;
}
