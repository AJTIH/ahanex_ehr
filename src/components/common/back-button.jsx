import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";

// Generic "go up one level" affordance — a master's view page uses this to point at that
// master's own list route; BackToSettingsButton is a fixed-destination wrapper around the same
// control for list pages pointing at /settings. Colored with --primary (the app's one navigation
// accent, used everywhere else a link signals "you can go here") rather than the categorical
// chart palette, since this is a single repeated control, not a list of distinct items.
export function BackButton({ href, label }) {
  return (
    <Button asChild variant="ghost" size="icon" className="size-7 shrink-0" aria-label={label}>
      <Link href={href}>
        <ArrowLeft className="text-primary/70 group-hover/button:text-primary" />
      </Link>
    </Button>
  );
}
