"use client";

import { useState, useTransition } from "react";
import { FileSignature, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { EXTENSION_REASONS, EXTENSION_REASON_LABELS } from "@/features/employee/validations/probation-validation";
import { STAGE_LABELS } from "@/features/employment-category/constants/stages";
import { campusToday, nextStageOptions, probationCountdown, termCountdown } from "@/features/employee/rules/termRules";
import { confirmProbationAction, extendProbationAction, recordProbationReviewAction } from "../actions/probation-actions";
import { ProbationSendDialog } from "./probation-send-dialog";
import { IssueTermDialog } from "./issue-term-dialog";
import { toneOf } from "./status-tone";

const STATUS = {
  IN_PROGRESS: { label: "In progress", className: "bg-chart-2/15 text-chart-2" },
  OVERDUE: { label: "Past its end date, not confirmed", className: "bg-destructive/15 text-destructive" },
  CONFIRMED: { label: "Confirmed", className: "bg-muted text-foreground" },
};

const Row = ({ label, children }) => (
  <div className="flex flex-col gap-0.5">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="text-sm">{children}</dd>
  </div>
);

// One of the two cards inside the panel: a colored edge and tint by how close the due date is, an icon, a title and the days-left chip.
function InnerCard({ icon: Icon, title, tone, chip = null, children }) {
  const t = toneOf(tone);
  return (
    <section aria-label={title} className={`flex min-w-0 flex-col gap-3 rounded-xl border border-l-4 p-4 ${t.box} ${t.accent}`}>
      <header className="flex flex-wrap items-center gap-2">
        <span className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${t.soft}`}>
          <Icon className="size-4" aria-hidden="true" />
        </span>
        <h3 className="font-heading text-sm font-semibold">{title}</h3>
        {chip && <span className={`ml-auto rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${t.solid}`}>{chip}</span>}
      </header>
      {children}
    </section>
  );
}

// The contract: which category, from when to when, and how long until it is due for renewal.
// `action`: what can be done with it - "Send for approval - contract renewal" (or a waiting request), only for someone who may renew (see ProbationPanel).
function ContractCard({ term, today, action = null }) {
  const count = termCountdown(term.termEnd, today);
  return (
    <InnerCard icon={FileSignature} title="Contract" tone={count?.tone} chip={count?.text}>
      <dl className="grid grid-cols-2 gap-3">
        <Row label="Category">{term.categoryName ?? STAGE_LABELS[term.stage] ?? "—"}</Row>
        <Row label="Term started on">{term.termStart}</Row>
        <Row label="Due for renewal on"><span className="font-semibold">{term.termEnd}</span></Row>
      </dl>
      <p className="text-xs text-muted-foreground">Renew for another term, convert to permanent or close the contract. The same choices are on Renewal / Confirmation.</p>
      {action && <div className="flex flex-wrap items-center gap-2">{action}</div>}
    </InnerCard>
  );
}

// The probation: its dates, reviews and where it stands.
function ProbationCard({ probation, today }) {
  const status = STATUS[probation.status];
  const confirmed = probation.status === "CONFIRMED";
  const count = confirmed ? null : probationCountdown(probation.endsOn, today);
  return (
    <InnerCard icon={ShieldCheck} title="Probation" tone={confirmed ? "success" : count?.tone} chip={count?.text}>
      <div>
        <Badge variant="outline" className={`border-transparent ${status.className}`}>{status.label}</Badge>
      </div>
      <dl className="grid grid-cols-2 gap-3">
        <Row label="Started on">{probation.startedOn}</Row>
        <Row label="Ends on">
          <span className="font-semibold">{probation.endsOn}</span>
          {probation.extensionDays ? ` (extended by ${probation.extensionDays} days)` : ""}
        </Row>
        {probation.extensionReason && <Row label="Latest extension">{EXTENSION_REASON_LABELS[probation.extensionReason]}{probation.extensionNote ? ` · ${probation.extensionNote}` : ""}</Row>}
        <Row label="Mid review (days 85-95)">{probation.midReview.doneOn ? `Done on ${probation.midReview.doneOn}` : `Due ${probation.midReview.from} to ${probation.midReview.to}`}</Row>
        <Row label="Final review (days 145-155)">{probation.finalReview.doneOn ? `Done on ${probation.finalReview.doneOn}` : `Due ${probation.finalReview.from} to ${probation.finalReview.to}`}</Row>
        {probation.confirmedOn && <Row label="Confirmed on">{probation.confirmedOn}</Row>}
        {probation.confirmedOn && probation.autoConfirmed && <Row label="Confirmation">Auto-confirmed on {probation.confirmedOn} (no review recorded)</Row>}
      </dl>
    </InnerCard>
  );
}

// probation: probationService.get() (never null here); canEdit: the user holds HR.PROBATION.EDIT.
// approvalRequired: the "Approval required" switch of Probation confirmation. Required = Record a review / Extend / Confirm are locked and only
// "Send for approval - probation" works (the approval authority confirms or extends on the request); not required = HR acts directly.
// openRequest: { requestNo } when a confirmation request is already waiting. employee: { name, empNo } for the send dialog.
// renewal: for the Contract card - { categories, approvalRequired, openRequest } when the viewer may renew this term (HR.RENEWAL.EDIT), else null. With
// approvalRequired the button is "Send for approval - contract renewal" (renew, convert or close: the approval authority decides); without it HR does it at once.
export function ProbationPanel({ employeeId, employee = { name: "", empNo: "" }, probation = null, term = null, canEdit, approvalRequired = false, openRequest = null, renewal = null, today = campusToday() }) {
  const [mode, setMode] = useState(null); // "review" | "extend" | "confirm" | "send"
  const [kind, setKind] = useState("MID");
  const [doneOn, setDoneOn] = useState("");
  const [days, setDays] = useState("");
  const [reasonCode, setReasonCode] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();
  const locked = probation?.status === "CONFIRMED";
  // The contract card is for a term that ends (a permanent employee has none); the probation card for a term that has a probation.
  const contract = term && term.status === "ACTIVE" && term.termEnd && term.stage !== "PERMANENT" ? term : null;

  function close() {
    setMode(null);
    setError(null);
  }

  function submit(event) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        if (mode === "review") await unwrapAction(recordProbationReviewAction(employeeId, { kind, doneOn }));
        if (mode === "extend") await unwrapAction(extendProbationAction(employeeId, { days: days === "" ? undefined : Number(days), reasonCode: reasonCode || undefined, note }));
        if (mode === "confirm") await unwrapAction(confirmProbationAction(employeeId, { confirmedOn: doneOn }));
        notifySaved({ entity: "probation", isEdit: true });
        close();
      } catch (caught) {
        const message = caught?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't save the probation", message);
      }
    });
  }

  return (
    <Card id="probation" className="scroll-mt-24">
      <CardHeader>
        <CardTitle>{probation && contract ? "Contract and probation" : probation ? "Probation" : "Contract"}</CardTitle>
        <CardDescription>
          {probation
            ? `${probation.baseDays} days for this joiner; extensions of up to 60 days at most, 240 days in all. The Emp No does not change when probation ends.`
            : "The term this employee is on, and when it is due for renewal."}
          {probation && approvalRequired && !locked ? " Approval is required: send it for approval; the approval authority confirms the date or extends the probation." : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className={`grid gap-3 ${contract && probation ? "md:grid-cols-2" : ""}`}>
          {contract && (
            <ContractCard
              term={contract}
              today={today}
              action={
                renewal &&
                (renewal.openRequest ? (
                  <Badge variant="outline" className="border-transparent bg-chart-4/15 text-chart-4">Waiting for approval · request {renewal.openRequest.requestNo}</Badge>
                ) : (
                  <IssueTermDialog
                    employee={{ id: employeeId, full_name: employee.name, employee_no: employee.empNo, stage: contract.stage, term_end: contract.termEnd, nextOptions: nextStageOptions(contract.stage) }}
                    categories={renewal.categories}
                    approvalRequired={renewal.approvalRequired}
                    triggerLabel={renewal.approvalRequired ? "Send for approval - contract renewal" : "Renew, convert or close"}
                  />
                ))
              }
            />
          )}
          {probation && <ProbationCard probation={probation} today={today} />}
        </div>
        {probation && canEdit && !locked && (
          <div className="flex flex-wrap items-center gap-2">
            {/* Locked while approval is required: only the approval authority decides, on the request. */}
            <Button type="button" size="sm" variant="outline" disabled={approvalRequired} title={approvalRequired ? "Approval is required - use Send for approval" : undefined} onClick={() => setMode("review")}>Record a review</Button>
            <Button type="button" size="sm" variant="outline" disabled={approvalRequired} title={approvalRequired ? "Approval is required - the approval authority extends it" : undefined} onClick={() => setMode("extend")}>Extend probation</Button>
            <Button type="button" size="sm" disabled={approvalRequired} title={approvalRequired ? "Approval is required - the approval authority confirms it" : undefined} onClick={() => setMode("confirm")}>Confirm employee</Button>
            {approvalRequired &&
              (openRequest ? (
                <Badge variant="outline" className="border-transparent bg-chart-4/15 text-chart-4">Waiting for approval · request {openRequest.requestNo}</Badge>
              ) : (
                <Button type="button" size="sm" onClick={() => setMode("send")}>Send for approval - probation</Button>
              ))}
          </div>
        )}
      </CardContent>

      {mode === "send" && <ProbationSendDialog employeeId={employeeId} employee={employee} facts={{ startedOn: probation.startedOn, endsOn: probation.endsOn, extensionDays: probation.extensionDays }} onClose={close} />}

      <Dialog open={mode !== null && mode !== "send"} onOpenChange={(open) => !open && close()}>
        <DialogContent>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>{mode === "review" ? "Record a probation review" : mode === "extend" ? "Extend probation" : "Confirm employee"}</DialogTitle>
              <DialogDescription>
                {mode === "extend" ? "Choose the reason. The reason is recorded in the audit trail; your note stays with the probation." : mode === "confirm" ? "After confirmation the probation can no longer change." : "Enter the day the review was held."}
              </DialogDescription>
            </DialogHeader>
            {mode === "review" && (
              <Field className="gap-1">
                <FieldLabel htmlFor="probation-kind" className="text-xs">Which review</FieldLabel>
                <Select value={kind} onValueChange={setKind}>
                  <SelectTrigger id="probation-kind" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="MID">Mid review</SelectItem>
                    <SelectItem value="FINAL">Final review</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            )}
            {(mode === "review" || mode === "confirm") && (
              <Field className="gap-1">
                <FieldLabel htmlFor="probation-date" className="text-xs">{mode === "confirm" ? "Confirmed on" : "Held on"}</FieldLabel>
                <Input id="probation-date" type="date" value={doneOn} onChange={(event) => setDoneOn(event.target.value)} />
              </Field>
            )}
            {mode === "extend" && (
              <>
                <Field className="gap-1">
                  <FieldLabel htmlFor="probation-days" className="text-xs">Days to extend</FieldLabel>
                  <Input id="probation-days" type="number" inputMode="numeric" value={days} onChange={(event) => setDays(event.target.value)} />
                  <FieldDescription className="text-xs">At most 60 days in all.</FieldDescription>
                </Field>
                <Field className="gap-1">
                  <FieldLabel htmlFor="probation-reason" className="text-xs">Reason</FieldLabel>
                  <Select value={reasonCode || undefined} onValueChange={setReasonCode}>
                    <SelectTrigger id="probation-reason" className="w-full">
                      <SelectValue placeholder="Choose a reason" />
                    </SelectTrigger>
                    <SelectContent>
                      {EXTENSION_REASONS.map((code) => (
                        <SelectItem key={code} value={code}>{EXTENSION_REASON_LABELS[code]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field className="gap-1">
                  <FieldLabel htmlFor="probation-note" className="text-xs">Note (optional)</FieldLabel>
                  <Textarea id="probation-note" value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} />
                </Field>
              </>
            )}
            {error && <FieldError className="text-xs" errors={[{ message: error }]} />}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={close}>Cancel</Button>
              <Button type="submit" disabled={pending}>{pending ? "Saving..." : "Save"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
