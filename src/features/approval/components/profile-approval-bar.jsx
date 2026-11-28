"use client";

import Link from "next/link";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { ClipboardCheck } from "lucide-react";
import { toast } from "sonner";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { submitProfileApprovalAction } from "@/features/approval/actions/request-actions";

const STATUS = {
  PENDING: { label: "Waiting for approval", className: "border-transparent bg-primary/15 text-primary" },
  APPROVED: { label: "Approved", className: "border-transparent bg-chart-2/15 text-chart-2" },
  REJECTED: { label: "Rejected", className: "border-transparent bg-destructive/15 text-destructive" },
  RETURNED: { label: "Returned for correction", className: "border-transparent bg-chart-4/15 text-chart-4" },
  CANCELLED: { label: "Withdrawn", className: "border-transparent bg-muted text-muted-foreground" },
};

// The line under the profile header: where the profile's approval stands, and the button that sends it for approval.
//   latest   approvalService.latestFor() (or null)    canSend   the viewer holds HR.EMPLOYEE.EDIT
export function ProfileApprovalBar({ employeeId, latest, canSend, canOpenRequest }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const open = latest?.status === "PENDING";
  if (!latest && !canSend) return null;

  function send() {
    startTransition(async () => {
      try {
        const result = await unwrapAction(submitProfileApprovalAction(employeeId));
        if (result?.direct) toast.info("No approval workflow is set up for the employee profile yet. Ask an administrator to create one.");
        else toast.success(`Profile sent for approval (request ${result.requestNo})`);
        router.refresh();
      } catch (error) {
        notifyError("Couldn't send the profile for approval", error?.message ?? "Try again.");
      }
    });
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-4 py-2.5" data-testid="profile-approval-bar">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <ClipboardCheck className="size-4 text-muted-foreground" aria-hidden="true" />
        <span className="font-medium">Profile approval</span>
        {latest ? (
          <>
            <Badge variant="outline" className={STATUS[latest.status].className}>{STATUS[latest.status].label}</Badge>
            {canOpenRequest && (
              <Link href={`/approvals/${latest.id}`} className="text-xs text-muted-foreground underline-offset-4 hover:underline">
                Request {latest.requestNo}
              </Link>
            )}
          </>
        ) : (
          <span className="text-muted-foreground">Not sent for approval yet.</span>
        )}
      </div>
      {canSend && !open && (
        <Button type="button" size="sm" variant="outline" disabled={pending || !online} onClick={send}>
          {latest ? "Send again for approval" : "Send profile for approval"}
        </Button>
      )}
    </div>
  );
}
