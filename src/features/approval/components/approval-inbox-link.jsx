import Link from "next/link";
import { ClipboardCheck } from "lucide-react";
import { Button } from "@/components/ui/button";

// The topbar shortcut to the approvals inbox, with the number of requests waiting for the user (nothing when there are none).
export function ApprovalInboxLink({ count = 0, href = "/approvals" }) {
  return (
    <Button asChild variant="ghost" size="icon" className="relative" aria-label={count > 0 ? `Approvals, ${count} waiting` : "Approvals"} title="Approvals">
      <Link href={href}>
        <ClipboardCheck />
        {count > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-4 font-semibold text-primary-foreground">
            {count > 99 ? "99+" : count}
          </span>
        )}
      </Link>
    </Button>
  );
}
