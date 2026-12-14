"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { unwrapAction } from "@/lib/action-result";
import { notifySaved } from "@/lib/notify";
import { ReasonDialog } from "@/features/ip-medicine/components/medicine-dialogs";
import { reverseDischargeAction } from "../actions/ip-discharge-entry-actions";
import { TYPE_LABELS, paths } from "../constants/discharge-entry-constants";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

const TONE = { DONE: "bg-chart-2/15 text-chart-2", APPROVED: "bg-chart-2/15 text-chart-2", PENDING: "bg-chart-3/20 text-chart-3", NOT_REQUIRED: "bg-muted text-muted-foreground" };
const Step = ({ label, status }) => (
  <Badge variant="outline" className={`border-transparent ${TONE[status] ?? ""}`}>{label}: {status === "NOT_REQUIRED" ? "not needed" : status.toLowerCase()}</Badge>
);

// The discharged patients with the steps still open: summary, billing, receipt (and credit).   rows: ipDischargeEntryService.entries().rows
export function PendingEntries({ rows, canReverse }) {
  const router = useRouter();
  const [reversing, setReversing] = useState(null);
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Patient</TableHead>
            <TableHead>IP no</TableHead>
            <TableHead>Discharged</TableHead>
            <TableHead>Steps</TableHead>
            <TableHead className="w-56" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 && (
            <TableRow>
              <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">Nothing is pending after discharge.</TableCell>
            </TableRow>
          )}
          {rows.map((r) => (
            <TableRow key={r.id}>
              <TableCell className="font-medium">{r.patientName}<span className="block font-mono text-xs font-normal text-muted-foreground">{r.uhid}</span></TableCell>
              <TableCell className="font-mono">{r.ipNo}</TableCell>
              <TableCell>{when(r.dischargedAt)}<span className="block text-xs text-muted-foreground">{TYPE_LABELS[r.type]}</span></TableCell>
              <TableCell>
                <div className="flex flex-wrap gap-1">
                  <Step label="Summary" status={r.summaryStatus} />
                  <Step label="Billing" status={r.billingStatus} />
                  <Step label="Receipt" status={r.receiptStatus} />
                  {r.creditStatus !== "NONE" && <Step label="Credit" status={r.creditStatus === "COLLECTED" ? "DONE" : "PENDING"} />}
                </div>
              </TableCell>
              <TableCell className="text-right">
                <div className="flex flex-wrap justify-end gap-1">
                  {r.summaryStatus === "PENDING" && <Button asChild size="sm" variant="outline"><Link href={paths.summary(r.admissionId)}>Summary</Link></Button>}
                  {r.billingStatus === "PENDING" && <Button asChild size="sm" variant="outline"><Link href={paths.billing(r.ipNo)}>Billing</Link></Button>}
                  {r.billingStatus === "DONE" && r.receiptStatus === "PENDING" && <Button asChild size="sm" variant="outline"><Link href={paths.billing(r.ipNo)}>Receipt</Link></Button>}
                  {canReverse && r.billingStatus === "PENDING" && <Button type="button" size="sm" variant="ghost" onClick={() => setReversing(r)}>Reverse</Button>}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {reversing && (
        <ReasonDialog
          title="Reverse the discharge entry"
          description={`${reversing.patientName} (${reversing.ipNo}) is admitted again. The bed is not taken back: give one from the bed board.`}
          submitLabel="Reverse entry"
          destructive
          onClose={() => setReversing(null)}
          onSubmit={async (reason) => {
            await unwrapAction(reverseDischargeAction(reversing.admissionId, { reason }));
            notifySaved({ entity: "reversal", name: reversing.ipNo, isEdit: false });
            router.refresh();
          }}
        />
      )}
    </>
  );
}
