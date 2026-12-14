"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Printer } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { SUMMARY_FIELDS } from "@/features/ip-discharge/constants/discharge-constants";
import { approveSummaryAction, saveSummaryAction } from "../actions/ip-discharge-summary-actions";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

// The discharge summary of one admission. It can be written and saved at any time; the doctor approves it after the discharge entry, and it is then locked.
//   data: ipDischargeSummaryService.forAdmission()
export function SummaryEditor({ data }) {
  const { admission, entry, summary, missing, rights } = data;
  const router = useRouter();
  const [values, setValues] = useState(() => Object.fromEntries(SUMMARY_FIELDS.map((f) => [f.name, summary[f.name] ?? ""])));
  const [error, setError] = useState(null);
  const [busy, startTransition] = useTransition();
  const approved = summary.status === "APPROVED";

  function run(task, label, failTitle) {
    setError(null);
    startTransition(async () => {
      try {
        await task();
        notifySaved({ entity: label, name: admission.ipNo, isEdit: false });
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError(failTitle, message);
      }
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <Card size="sm">
        <CardContent className="flex flex-wrap items-center gap-3 text-sm">
          <Badge variant="outline" className={approved ? "border-transparent bg-chart-2/15 text-chart-2" : "border-transparent bg-chart-3/20 text-chart-3"}>
            {approved ? "Approved" : summary.saved ? "Draft saved" : "Not written yet"}
          </Badge>
          {entry ? <span>Discharged {when(entry.dischargedAt)}.</span> : <span className="text-muted-foreground">The patient is still admitted: the summary can be written now and approved after the discharge entry.</span>}
          {approved && <span>Approved by {summary.approvedByName} on {when(summary.approvedAt)}.</span>}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Discharge summary</CardTitle>
          {missing.length > 0 && !approved && <CardAction><Badge variant="outline">Needed to approve: {missing.join(", ")}</Badge></CardAction>}
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-xs text-muted-foreground">The patient, the admission, the investigation results and the services given are added from the record when the summary is printed.</p>
          <div className="grid gap-3 md:grid-cols-2">
            {SUMMARY_FIELDS.map((f) => (
              <Field key={f.name} className={`gap-1 ${f.rows >= 3 ? "md:col-span-2" : ""}`}>
                <FieldLabel htmlFor={`sum-${f.name}`} className="text-xs">{f.label}{f.required && <span className="text-destructive"> *</span>}</FieldLabel>
                <Textarea id={`sum-${f.name}`} rows={f.rows} maxLength={f.max} disabled={!rights.write} value={values[f.name]} onChange={(e) => setValues((s) => ({ ...s, [f.name]: e.target.value }))} />
              </Field>
            ))}
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex flex-wrap items-center gap-2">
            {rights.write && <Button type="button" disabled={busy} onClick={() => run(() => unwrapAction(saveSummaryAction(admission.id, values)), "discharge summary", "Couldn't save the summary")}>{busy ? "Saving..." : "Save summary"}</Button>}
            {!approved && rights.approve && (
              <Button type="button" variant="outline" disabled={busy || missing.length > 0} onClick={() => run(() => unwrapAction(approveSummaryAction(admission.id)), "summary approval", "Couldn't approve the summary")}><CheckCircle2 /> Approve summary</Button>
            )}
            {!approved && !entry && <span className="text-xs text-muted-foreground">Approval opens after the discharge entry.</span>}
            {!approved && entry && summary.saved && missing.length > 0 && <span className="text-xs text-muted-foreground">Save the required sections, then approve.</span>}
            {summary.saved && rights.print && (
              <Button asChild variant="ghost"><Link href={`/ip/admissions/${admission.id}/discharge/print`} target="_blank"><Printer /> Print</Link></Button>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
