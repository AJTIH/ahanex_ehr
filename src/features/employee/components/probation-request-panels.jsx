"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { campusToday, probationCountdown } from "@/features/employee/rules/termRules";
import { EXTENSION_REASONS, EXTENSION_REASON_LABELS } from "@/features/employee/validations/probation-validation";
import { extendProbationOnRequestAction } from "../actions/probation-actions";

const TONE = {
  danger: { box: "border-destructive/50 bg-destructive/10", text: "text-destructive" },
  warning: { box: "border-warning/60 bg-warning/10", text: "text-warning" },
  success: { box: "border-success/50 bg-success/10", text: "text-success" },
};

const Fact = ({ label, children }) => (
  <div className="flex flex-col gap-0.5">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="text-sm font-medium">{children}</dd>
  </div>
);

// What the approval authority needs to decide: the probation's dates and how close the end is, in a color. `probation` is probationService.forApprover().
export function ProbationRequestFacts({ probation }) {
  const count = probation.confirmedOn ? null : probationCountdown(probation.endsOn, campusToday());
  const tone = TONE[count?.tone ?? "success"];
  return (
    <Card className={`border ${tone.box}`}>
      <CardHeader>
        <CardTitle>Probation</CardTitle>
        <CardDescription>The employee is confirmed on the date you choose when you approve, or you can extend the probation instead.</CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Fact label="Start date">{probation.startedOn}</Fact>
          <Fact label="End date">{probation.endsOn}{probation.extensionDays ? ` (extended by ${probation.extensionDays} days)` : ""}</Fact>
          <Fact label="Days left">{probation.confirmedOn ? `Confirmed on ${probation.confirmedOn}` : count ? <span className={tone.text}>{count.text}</span> : "—"}</Fact>
          <Fact label="Reviews">
            {[probation.midReview.doneOn ? `Mid ${probation.midReview.doneOn}` : "Mid not recorded", probation.finalReview.doneOn ? `Final ${probation.finalReview.doneOn}` : "Final not recorded"].join(" · ")}
          </Fact>
        </dl>
      </CardContent>
    </Card>
  );
}

// "Extend probation instead": only the approver of an open request gets it. The probation is extended and the request is returned to the sender
// in one step (the server does both together), so nothing stays waiting for a confirmation that no longer applies.
export function ProbationExtendCard({ assignmentId, maxDays = 60 }) {
  const router = useRouter();
  const [days, setDays] = useState("");
  const [reasonCode, setReasonCode] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function extend() {
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(extendProbationOnRequestAction(assignmentId, { days: days === "" ? undefined : Number(days), reasonCode: reasonCode || undefined, note }));
        toast.success("Probation extended. The request was returned to the sender.");
        router.refresh();
      } catch (caught) {
        const message = caught?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't extend the probation", message);
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Extend the probation instead</CardTitle>
        <CardDescription>Not ready to confirm? Extend the probation (at most {maxDays} days in all). This returns the request to the sender.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-2">
        <Field className="gap-1">
          <FieldLabel htmlFor="extend-days" className="text-xs">Days to extend</FieldLabel>
          <Input id="extend-days" type="number" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
        </Field>
        <Field className="gap-1">
          <FieldLabel htmlFor="extend-reason" className="text-xs">Reason</FieldLabel>
          <Select value={reasonCode || undefined} onValueChange={setReasonCode}>
            <SelectTrigger id="extend-reason" className="w-full">
              <SelectValue placeholder="Choose a reason" />
            </SelectTrigger>
            <SelectContent>
              {EXTENSION_REASONS.map((code) => (
                <SelectItem key={code} value={code}>{EXTENSION_REASON_LABELS[code]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field className="gap-1 sm:col-span-2">
          <FieldLabel htmlFor="extend-note" className="text-xs">Note (optional)</FieldLabel>
          <Textarea id="extend-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} rows={2} />
          <FieldDescription className="text-xs">The note stays with the probation; the reason is recorded in the audit trail.</FieldDescription>
        </Field>
        {error && <p role="alert" className="text-sm text-destructive sm:col-span-2">{error}</p>}
        <div className="sm:col-span-2">
          <Button type="button" variant="outline" disabled={pending} onClick={extend}>{pending ? "Extending..." : "Extend probation and return the request"}</Button>
        </div>
      </CardContent>
    </Card>
  );
}
