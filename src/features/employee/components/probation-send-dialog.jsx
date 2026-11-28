"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Send } from "lucide-react";
import { toast } from "sonner";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { campusToday, probationCountdown } from "@/features/employee/rules/termRules";
import { sendProbationForApprovalAction } from "../actions/probation-actions";

const TONE_TEXT = { danger: "text-destructive", warning: "text-warning", success: "text-success" };

const Fact = ({ label, children }) => (
  <div className="flex flex-col gap-0.5">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="text-sm font-medium">{children}</dd>
  </div>
);

// "Send for approval - probation". The sender only sends the request; the approval authority decides the confirmation date, or extends the
// probation. So there is no date to type here: it shows the facts the request will carry.
//   employee  { name, empNo }      facts  { startedOn, endsOn, extensionDays }
export function ProbationSendDialog({ employeeId, employee, facts, onClose }) {
  const router = useRouter();
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();
  const count = probationCountdown(facts.endsOn, campusToday());

  function send() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await unwrapAction(sendProbationForApprovalAction(employeeId));
        toast.success(`Sent for approval (request ${result.requestNo}). The approval authority confirms the date or extends the probation.`);
        onClose();
        router.refresh();
      } catch (caught) {
        const message = caught?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't send for approval", message);
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Send for approval - probation</DialogTitle>
          <DialogDescription>
            {employee.name} (Emp No {employee.empNo}). The approval authority confirms the employee on a date they choose, or extends the probation.
          </DialogDescription>
        </DialogHeader>
        <dl className="grid gap-3 rounded-lg border bg-muted/30 p-3 sm:grid-cols-2">
          <Fact label="Probation start date">{facts.startedOn}</Fact>
          <Fact label="Probation end date">{facts.endsOn}</Fact>
          <Fact label="Extended by">{Number(facts.extensionDays) ? `${facts.extensionDays} days` : "Not extended"}</Fact>
          <Fact label="Days left">{count ? <span className={TONE_TEXT[count.tone]}>{count.text}</span> : "—"}</Fact>
        </dl>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="button" disabled={pending} onClick={send}>
            <Send />
            Send for approval
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
