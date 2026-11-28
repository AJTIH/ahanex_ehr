"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { STAGE_TYPES } from "@/features/approval/constants/stage-types";
import { decideAction } from "@/features/approval/actions/request-actions";

// The buttons a person sees on their own stage: only the decisions that kind of stage allows.
const BUTTONS = {
  APPROVED: { label: "Approve", variant: "default" },
  REVIEWED: { label: "Mark as reviewed", variant: "default" },
  ACKNOWLEDGED: { label: "Acknowledge", variant: "default" },
  RETURNED: { label: "Return for correction", variant: "outline" },
  REJECTED: { label: "Reject", variant: "destructive" },
};
const NEEDS_COMMENT = new Set(["REJECTED", "RETURNED"]);
const DONE_TEXT = { APPROVED: "Approved", REVIEWED: "Marked as reviewed", ACKNOWLEDGED: "Acknowledged", RETURNED: "Returned to the requester", REJECTED: "Rejected" };

//   assignmentId   the person's own pending assignment    stage   { stageNo, name, stageType }
//   dateField      optional { name, label, hint, min, defaultValue }: a day the approver sets together with an APPROVAL (the probation confirmation
//                  date). It is sent as `fields` and kept on the request; the "on approved" action reads it.
export function DecisionPanel({ assignmentId, stage, dateField = null }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [comment, setComment] = useState("");
  const [error, setError] = useState(null);
  const [dateValue, setDateValue] = useState(dateField?.defaultValue ?? "");
  const outcomes = STAGE_TYPES[stage.stageType].outcomes;

  function decide(outcome) {
    if (NEEDS_COMMENT.has(outcome) && !comment.trim()) {
      setError("Write a comment so the requester knows why.");
      return;
    }
    if (dateField && outcome === "APPROVED" && !dateValue) {
      setError(`Choose the ${dateField.label.toLowerCase()}.`);
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        const fields = dateField && outcome === "APPROVED" ? { [dateField.name]: dateValue } : undefined;
        await unwrapAction(decideAction(assignmentId, { outcome, comment, ...(fields ? { fields } : {}) }));
        toast.success(DONE_TEXT[outcome]);
        router.refresh();
      } catch (failure) {
        const message = failure?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't record your decision", message);
      }
    });
  }

  return (
    <Card>
      <SavingOverlay show={pending} />
      <CardHeader>
        <CardTitle>Your decision — {stage.name}</CardTitle>
        <CardDescription>{STAGE_TYPES[stage.stageType].label} stage. {STAGE_TYPES[stage.stageType].description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {dateField && outcomes.includes("APPROVED") && (
          <Field className="gap-1">
            <FieldLabel htmlFor="decision-date" className="text-xs">{dateField.label}</FieldLabel>
            <Input id="decision-date" type="date" value={dateValue} min={dateField.min} onChange={(e) => setDateValue(e.target.value)} className="max-w-48" />
            {dateField.hint && <p className="text-xs text-muted-foreground">{dateField.hint}</p>}
          </Field>
        )}
        <Field className="gap-1" data-invalid={Boolean(error)}>
          <FieldLabel htmlFor="decision-comment" className="text-xs">Comment {outcomes.some((o) => NEEDS_COMMENT.has(o)) ? "(needed to reject or return)" : "(optional)"}</FieldLabel>
          <Textarea id="decision-comment" rows={3} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} aria-invalid={Boolean(error)} />
          <FieldError className="text-xs" errors={error ? [{ message: error }] : []} />
        </Field>
        <div className="flex flex-wrap gap-2">
          {outcomes.map((outcome) => (
            <Button key={outcome} type="button" variant={BUTTONS[outcome].variant} disabled={pending || !online} onClick={() => decide(outcome)}>
              {BUTTONS[outcome].label}
            </Button>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
