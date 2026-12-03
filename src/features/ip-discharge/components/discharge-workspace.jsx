"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Ban, CheckCircle2, ClipboardCheck, FileText, LogOut, Printer, Receipt, Stethoscope } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { paths as billPaths } from "@/features/ip-bill/constants/ip-bill-constants";
import { ReasonDialog } from "@/features/ip-medicine/components/medicine-dialogs";
import { approveDischargeAction, cancelDischargeAction, makeFinalBillAction, saveSummaryAction } from "../actions/ip-discharge-actions";
import { CLEARANCES, LABELS, SUMMARY_FIELDS, paths } from "../constants/discharge-constants";
import { ClearDialog, CompleteDialog, StartDialog } from "./discharge-dialogs";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const STATUS_TONE = { INITIATED: "bg-chart-3/20 text-chart-3", APPROVED: "bg-chart-2/15 text-chart-2", COMPLETED: "bg-muted text-muted-foreground" };

// One admission's discharge, step by step: summary, the doctor's approval, the final bill, the clearances and the discharge itself.
//   data: ipDischargeService.forAdmission()
export function DischargeWorkspace({ data }) {
  const { admission, discharge, rights, clearances = [], requiredClearances = [], missingClearances = [], missingSummary = [], openWork, finalBill, money } = data;
  const router = useRouter();
  const [dialog, setDialog] = useState(null);
  const [busy, startTransition] = useTransition();
  const [summary, setSummary] = useState(() => Object.fromEntries(SUMMARY_FIELDS.map((f) => [f.name, discharge?.[f.name] ?? ""])));
  const [error, setError] = useState(null);
  const standing = admission.status === "ADMITTED";
  const live = discharge && discharge.status !== "COMPLETED";
  const drafting = discharge?.status === "INITIATED";
  const given = new Map(clearances.map((c) => [c.kind, c]));

  function run(task, okLabel, failTitle) {
    setError(null);
    startTransition(async () => {
      try {
        await task();
        if (okLabel) notifySaved({ entity: okLabel, name: admission.ipNo, isEdit: false });
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError(failTitle, message);
      }
    });
  }

  if (!discharge) {
    return (
      <Card size="sm">
        <CardContent className="flex flex-col items-start gap-3 py-6">
          <p className="text-sm text-muted-foreground">No discharge has been started for this admission. The treating doctor starts it when the patient is ready to go.</p>
          {standing && rights.start && <Button type="button" onClick={() => setDialog("start")}><LogOut /> Start the discharge</Button>}
          {dialog === "start" && <StartDialog admission={admission} onClose={() => setDialog(null)} />}
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant="outline" className={`border-transparent ${STATUS_TONE[discharge.status]}`}>{LABELS.status[discharge.status]}</Badge>
        <span className="font-medium">{LABELS.type[discharge.type]}</span>
        {discharge.typeNote && <span className="text-muted-foreground">· {discharge.typeNote}</span>}
        <span className="text-muted-foreground">· started {when(discharge.initiatedAt)} by {discharge.initiatedByName}</span>
        {discharge.completedAt && <span className="text-muted-foreground">· discharged {when(discharge.completedAt)}</span>}
        {rights.print && (
          <Button asChild size="sm" variant="outline" className="ml-auto"><Link href={paths.print(admission.id)}><Printer /> Discharge summary</Link></Button>
        )}
      </div>
      {discharge.overrideReason && <p className="text-sm text-destructive">Discharged with clearances or money still open. Reason: {discharge.overrideReason}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle className="flex items-center gap-2"><Stethoscope className="size-4" /> 1 · Discharge summary</CardTitle>
          {missingSummary.length > 0 && drafting && <CardAction><Badge variant="outline">Needed: {missingSummary.join(", ")}</Badge></CardAction>}
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-xs text-muted-foreground">The patient, the admission, the investigation results and the services given are added from the record when the summary is printed.</p>
          <div className="grid gap-3 md:grid-cols-2">
            {SUMMARY_FIELDS.map((f) => (
              <Field key={f.name} className={`gap-1 ${f.rows >= 3 ? "md:col-span-2" : ""}`}>
                <FieldLabel htmlFor={`sum-${f.name}`} className="text-xs">{f.label}{f.required && <span className="text-destructive"> *</span>}</FieldLabel>
                <Textarea id={`sum-${f.name}`} rows={f.rows} maxLength={f.max} disabled={!drafting || !rights.write} value={summary[f.name]} onChange={(e) => setSummary((s) => ({ ...s, [f.name]: e.target.value }))} />
              </Field>
            ))}
          </div>
          {drafting && rights.write && (
            <div>
              <Button type="button" disabled={busy} onClick={() => run(() => unwrapAction(saveSummaryAction(admission.id, summary)), "discharge summary", "Couldn't save the summary")}>{busy ? "Saving..." : "Save summary"}</Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle className="flex items-center gap-2"><CheckCircle2 className="size-4" /> 2 · Doctor&apos;s clinical approval</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3 text-sm">
          {discharge.approvedAt ? (
            <span>Approved by {discharge.approvedByName} on {when(discharge.approvedAt)}.</span>
          ) : (
            <>
              <span className="text-muted-foreground">The doctor approves once the summary is written. This is a clinical decision: it does not depend on the clearances below.</span>
              {rights.approve && <Button type="button" disabled={busy} onClick={() => run(() => unwrapAction(approveDischargeAction(admission.id)), "approval", "Couldn't approve")}>Approve discharge</Button>}
            </>
          )}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle className="flex items-center gap-2"><Receipt className="size-4" /> 3 · Charges and final bill</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 text-sm">
          {money.figures && (
            <p>
              Payable {formatRupees(money.figures.netPayable)} · received {formatRupees(money.figures.received)} · {Number(money.figures.balance) < 0 ? `credit ${formatRupees(-Number(money.figures.balance))}` : `outstanding ${formatRupees(money.figures.balance)}`}
              {Number(money.figures.depositHeld) > 0 ? ` · deposit held ${formatRupees(money.figures.depositHeld)}` : ""}
            </p>
          )}
          {money.blockers.length > 0 && <p className="text-muted-foreground">Open on the account: {money.blockers.join("; ")}.</p>}
          {finalBill ? (
            <p>
              Final bill <span className="font-mono">{finalBill.billNo}</span> made {when(finalBill.generatedAt)}.{" "}
              {finalBill.current ? <span className="text-chart-2">It matches the account.</span> : <span className="text-destructive">Charges changed since: make it again.</span>}
              {rights.print && <> <Link className="underline" href={billPaths.statement(admission.id, finalBill.id)}>Open</Link></>}
            </p>
          ) : (
            <p className="text-muted-foreground">No final bill yet. Making it first finishes the room rent up to now.</p>
          )}
          <div className="flex flex-wrap gap-2">
            {live && rights.makeFinalBill && standing && (
              <Button type="button" variant="outline" disabled={busy} onClick={() => run(async () => { const r = await unwrapAction(makeFinalBillAction(admission.id)); notifySaved({ entity: "final bill", name: r.billNo, isEdit: false }); }, null, "Couldn't make the final bill")}><FileText /> {finalBill ? "Make the final bill again" : "Make the final bill"}</Button>
            )}
            {rights.seeMoney && <Button asChild variant="ghost"><Link href={billPaths.admission(admission.id)}>Open the account</Link></Button>}
          </div>
          {openWork && (openWork.investigations > 0 || openWork.serviceOrders > 0) && (
            <p className="text-destructive">
              Still open: {openWork.investigations > 0 ? `${openWork.investigations} investigation${openWork.investigations === 1 ? "" : "s"} not done` : ""}
              {openWork.investigations > 0 && openWork.serviceOrders > 0 ? ", " : ""}
              {openWork.serviceOrders > 0 ? `${openWork.serviceOrders} service order${openWork.serviceOrders === 1 ? "" : "s"} waiting` : ""}.
            </p>
          )}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle className="flex items-center gap-2"><ClipboardCheck className="size-4" /> 4 · Clearances</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col divide-y">
          {CLEARANCES.filter((c) => c.kind !== "INSURANCE" || admission.insuranceType !== "CASH").map((c) => {
            const done = given.get(c.kind);
            const needed = requiredClearances.includes(c.kind);
            return (
              <div key={c.kind} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{c.label} {!needed && <span className="text-xs font-normal text-muted-foreground">(if applicable)</span>}</p>
                  <p className="text-xs text-muted-foreground">{done ? `Given ${when(done.clearedAt)} by ${done.clearedByName}${done.note ? ` · ${done.note}` : ""}${done.overrideReason ? ` · with money open: ${done.overrideReason}` : ""}` : c.help}</p>
                </div>
                {done ? <Badge variant="secondary">Cleared</Badge> : live && rights.clear[c.kind] && <Button type="button" size="sm" variant="outline" onClick={() => setDialog({ kind: "clear", clearance: c.kind })}>Clear</Button>}
              </div>
            );
          })}
        </CardContent>
      </Card>

      {live && (
        <Card size="sm">
          <CardHeader className="border-b">
            <CardTitle className="flex items-center gap-2"><LogOut className="size-4" /> 5 · Discharge</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-3 text-sm">
            <span className="text-muted-foreground">{discharge.status !== "APPROVED" ? "Waiting for the doctor's approval." : missingClearances.length > 0 ? `Waiting for: ${missingClearances.map((k) => CLEARANCES.find((c) => c.kind === k).label).join(", ")}.` : "Everything is in place."}</span>
            {rights.complete && discharge.status === "APPROVED" && <Button type="button" variant="destructive" onClick={() => setDialog({ kind: "complete" })}>Discharge the patient</Button>}
            {rights.write && <Button type="button" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setDialog({ kind: "cancel" })}><Ban /> The patient stays: cancel the discharge</Button>}
          </CardContent>
        </Card>
      )}

      {dialog?.kind === "clear" && <ClearDialog admission={admission} kind={dialog.clearance} onClose={() => setDialog(null)} />}
      {dialog?.kind === "complete" && <CompleteDialog admission={admission} missing={missingClearances} canOverride={rights.override} onClose={() => setDialog(null)} />}
      {dialog?.kind === "cancel" && (
        <ReasonDialog
          title="Cancel the discharge?"
          description="The patient stays. The summary and the clearances stay on the record as cancelled; a new discharge can be started."
          submitLabel="Cancel discharge"
          destructive
          onSubmit={(reason) => unwrapAction(cancelDischargeAction(admission.id, { reason }))}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
