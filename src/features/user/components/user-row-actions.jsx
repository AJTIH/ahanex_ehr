"use client";

import Link from "next/link";
import { Pencil } from "lucide-react";
import { PendingLinkIcon } from "@/components/common/pending-link-icon";
import { Button } from "@/components/ui/button";

// Row action: a direct Edit/View button into the user screen. Sign-out, set-password link, two-factor reset and
// disable/activate live on that screen (UserAccountActions).
export function UserRowActions({ user, canManage, canRevoke }) {
  if (!canManage && !canRevoke) return null;

  return (
    <Button asChild variant="ghost" size="icon-sm" aria-label={`${canManage ? "Edit" : "View"} ${user.username}`}>
      <Link href={`/users/${user.id}/edit`}>
        <PendingLinkIcon icon={Pencil} />
      </Link>
    </Button>
  );
}
