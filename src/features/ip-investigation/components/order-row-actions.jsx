"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ban, CheckCheck, ClipboardCheck, FlaskConical, Pencil } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { ReasonDialog } from "@/features/ip-medicine/components/medicine-dialogs";
import { approveInvestigationAction, cancelInvestigationAction } from "../actions/ip-investigation-actions";
import { CollectDialog, ResultDialog, ReviewDialog } from "./investigation-dialogs";

// The next step(s) of one test for the user, by status and rights. Used on the admission page and on the desk.
export function OrderActions({ order, rights }) {
  const router = useRouter();
  const [dialog, setDialog] = useState(null);
  const [busy, startTransition] = useTransition();
  const close = () => setDialog(null);

  function approve() {
    startTransition(async () => {
      try {
        await unwrapAction(approveInvestigationAction(order.id));
        notifySaved({ entity: "report approval", name: order.procedureName, isEdit: false });
        router.refresh();
      } catch (e) {
        notifyError("Couldn't approve", e?.message ?? "Try again.");
      }
    });
  }

  return (
    <div className="flex flex-wrap justify-end gap-1">
      {order.status === "ORDERED" && rights.collect && (
        <Button type="button" size="sm" onClick={() => setDialog("collect")}><FlaskConical /> Collected / done</Button>
      )}
      {order.status === "COLLECTED" && rights.result && (
        <Button type="button" size="sm" onClick={() => setDialog("result")}><Pencil /> Enter result</Button>
      )}
      {order.status === "RESULTED" && rights.result && (
        <Button type="button" size="sm" variant="outline" onClick={() => setDialog("result")}>Edit result</Button>
      )}
      {order.status === "RESULTED" && rights.approve && (
        <Button type="button" size="sm" disabled={busy} onClick={approve}><CheckCheck /> Approve</Button>
      )}
      {order.status === "APPROVED" && !order.reviewedAt && rights.review && (
        <Button type="button" size="sm" variant="outline" onClick={() => setDialog("review")}><ClipboardCheck /> Review</Button>
      )}
      {["ORDERED", "COLLECTED"].includes(order.status) && rights.cancel && (
        <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" aria-label="Cancel the test" title="Cancel the test" onClick={() => setDialog("cancel")}>
          <Ban />
        </Button>
      )}
      {dialog === "collect" && <CollectDialog order={order} onClose={close} />}
      {dialog === "result" && <ResultDialog order={order} onClose={close} />}
      {dialog === "review" && <ReviewDialog order={order} onClose={close} />}
      {dialog === "cancel" && (
        <ReasonDialog
          title="Cancel this test?"
          description={`${order.procedureName}. It stays on the record as cancelled and is not charged.`}
          submitLabel="Cancel test"
          destructive
          onSubmit={(reason) => unwrapAction(cancelInvestigationAction(order.id, { reason }))}
          onClose={close}
        />
      )}
    </div>
  );
}
