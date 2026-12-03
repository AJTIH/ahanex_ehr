"use client";

import { useState } from "react";
import { FlaskConical } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { LABELS } from "../constants/investigation-constants";
import { OrderDialog } from "./investigation-dialogs";
import { OrderActions } from "./order-row-actions";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const FLAG_TONE = { NORMAL: "bg-chart-2/15 text-chart-2", ABNORMAL: "bg-chart-4/15 text-chart-4", CRITICAL: "bg-destructive/15 text-destructive dark:text-stone-100" };
const STATUS_TONE = { ORDERED: "bg-chart-3/20 text-chart-3", COLLECTED: "bg-chart-1/15 text-chart-1", RESULTED: "bg-chart-4/15 text-chart-4", APPROVED: "bg-chart-2/15 text-chart-2", CANCELLED: "bg-muted text-muted-foreground" };

// The tests of one admission with their stage, result and the next step.   data: ipInvestigationService.forAdmission()
export function AdmissionInvestigations({ data }) {
  const { admission, orders, rights, tests } = data;
  const [dialog, setDialog] = useState(false);
  const charged = orders.filter((o) => ["COLLECTED", "RESULTED", "APPROVED"].includes(o.status)).reduce((t, o) => t + Math.round(Number(o.rate) * 100), 0) / 100;

  return (
    <div className="flex flex-col gap-3">
      {rights.order && tests && (
        <div>
          <Button type="button" onClick={() => setDialog(true)}><FlaskConical /> Order investigations</Button>
        </div>
      )}
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Investigations</CardTitle>
          {charged > 0 && <span className="text-xs text-muted-foreground">Charged so far {formatRupees(charged)}</span>}
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Test</TableHead>
                <TableHead>Stage</TableHead>
                <TableHead>Result</TableHead>
                <TableHead className="w-56" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="py-8 text-center text-muted-foreground">No investigation ordered yet.</TableCell>
                </TableRow>
              )}
              {orders.map((o) => (
                <TableRow key={o.id} className={o.status === "CANCELLED" ? "text-muted-foreground" : undefined}>
                  <TableCell className="font-medium">
                    {o.procedureName}
                    {o.priority !== "ROUTINE" && <Badge variant="outline" className="ml-1">{LABELS.priority[o.priority]}</Badge>}
                    <span className="block text-xs font-normal text-muted-foreground">
                      {o.groupName} · ordered {when(o.orderedAt)}{o.doctorName ? ` · ${o.doctorName}` : ""}
                      {o.clinicalNotes ? ` · ${o.clinicalNotes}` : ""}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className={`border-transparent ${STATUS_TONE[o.status]}`}>{LABELS.status[o.status]}</Badge>
                    {o.reviewedAt && <Badge variant="outline" className="ml-1">Reviewed</Badge>}
                    <span className="block text-xs text-muted-foreground">
                      {[o.collectedAt && `done ${when(o.collectedAt)}${o.sampleNote ? ` (${o.sampleNote})` : ""}`, o.approvedAt && `approved ${when(o.approvedAt)} by ${o.approvedByName}`, o.status === "CANCELLED" && o.cancelReason].filter(Boolean).join(" · ")}
                    </span>
                  </TableCell>
                  <TableCell className="max-w-xs text-sm">
                    {o.resultText ? (
                      <>
                        <Badge variant="outline" className={`border-transparent ${FLAG_TONE[o.resultFlag]}`}>{LABELS.flag[o.resultFlag]}</Badge>
                        <span className="mt-0.5 block whitespace-pre-wrap">{o.resultText}</span>
                        <span className="block text-xs text-muted-foreground">{o.resultedByName} · {when(o.resultedAt)}{o.reviewNote ? ` · review: ${o.reviewNote}` : ""}</span>
                      </>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell>
                    <OrderActions order={{ ...o, patientName: null }} rights={rights} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {dialog && <OrderDialog admission={admission} tests={tests} onClose={() => setDialog(false)} />}
    </div>
  );
}
