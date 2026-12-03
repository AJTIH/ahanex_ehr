"use client";

import { useState } from "react";
import { ClipboardPlus, PackageMinus, PackagePlus, Square } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { stopMedicineOrderAction } from "../actions/ip-medicine-actions";
import { LABELS } from "../constants/medicine-constants";
import { AdministerDialog, AsNeededDialog, IssueDialog, OrderDialog, ReasonDialog, ReturnDialog } from "./medicine-dialogs";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const dmy = (iso) => iso.split("-").reverse().join("/");
const DOSE_TONE = { PENDING: "bg-chart-3/20 text-chart-3", GIVEN: "bg-chart-2/15 text-chart-2", NOT_GIVEN: "bg-destructive/15 text-destructive dark:text-stone-100", HELD: "bg-chart-4/15 text-chart-4", REFUSED: "bg-destructive/15 text-destructive dark:text-stone-100", CANCELLED: "bg-muted text-muted-foreground" };

// The medicines of one admission: the doctor's orders, the medication chart (record each dose) and what the pharmacy issued, with the charge.
//   data: ipMedicineService.forAdmission()
export function AdmissionMedicines({ data }) {
  const { admission, orders, doses, issues, charge, rights, pickers, today } = data;
  const [dialog, setDialog] = useState(null);
  const pending = doses.filter((d) => d.status === "PENDING");
  const done = doses.filter((d) => d.status !== "PENDING");

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {rights.order && pickers && (
          <Button type="button" onClick={() => setDialog({ kind: "order" })}>
            <ClipboardPlus /> Order a medicine
          </Button>
        )}
        {rights.issue && pickers && (
          <Button type="button" variant="outline" onClick={() => setDialog({ kind: "issue", order: null })}>
            <PackagePlus /> Emergency issue
          </Button>
        )}
      </div>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Medicine orders</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Medicine</TableHead>
                <TableHead>Dose · route</TableHead>
                <TableHead>Frequency</TableHead>
                <TableHead>Course</TableHead>
                <TableHead className="text-right">Issued</TableHead>
                <TableHead className="w-48" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="py-6 text-center text-muted-foreground">
                    No medicine ordered yet.
                  </TableCell>
                </TableRow>
              )}
              {orders.map((o) => (
                <TableRow key={o.id} className={o.status === "STOPPED" ? "text-muted-foreground" : undefined}>
                  <TableCell className="font-medium">
                    {o.itemName}
                    {o.status === "STOPPED" && <Badge variant="outline" className="ml-1">Stopped</Badge>}
                    <span className="block text-xs font-normal text-muted-foreground">
                      {o.doctorName ?? o.orderedByName}
                      {o.instructions ? ` · ${o.instructions}` : ""}
                      {o.status === "STOPPED" && o.stopReason ? ` · ${o.stopReason}` : ""}
                    </span>
                  </TableCell>
                  <TableCell>
                    {o.dose} · {LABELS.route[o.route] ?? o.route}
                    {o.timing !== "ANY" && <span className="block text-xs text-muted-foreground">{LABELS.timing[o.timing]}</span>}
                  </TableCell>
                  <TableCell>
                    {o.frequency}
                    <span className="block text-xs text-muted-foreground">{o.timesPerDay ? `${o.timesPerDay} a day` : "as needed"}</span>
                  </TableCell>
                  <TableCell className="text-xs">
                    {dmy(o.startDate)} to {dmy(o.endDate)}
                    <span className="block text-muted-foreground">{o.durationDays} days</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {o.issuedNet}
                    {o.estimatedQty != null && <span className="text-muted-foreground"> / {o.estimatedQty}</span>} <span className="text-xs text-muted-foreground">{o.unit}</span>
                  </TableCell>
                  <TableCell>
                    {o.status === "ACTIVE" && (
                      <div className="flex flex-wrap justify-end gap-1">
                        {rights.give && o.timesPerDay === null && (
                          <Button type="button" size="sm" variant="outline" onClick={() => setDialog({ kind: "asNeeded", order: o })}>
                            Give a dose
                          </Button>
                        )}
                        {rights.issue && pickers && (
                          <Button type="button" size="sm" variant="outline" onClick={() => setDialog({ kind: "issue", order: o })}>
                            Issue
                          </Button>
                        )}
                        {rights.order && (
                          <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" aria-label="Stop the order" title="Stop the order" onClick={() => setDialog({ kind: "stop", order: o })}>
                            <Square />
                          </Button>
                        )}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Medication chart</CardTitle>
          {pending.length > 0 && <Badge variant="secondary">{pending.length} due</Badge>}
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Due</TableHead>
                <TableHead>Medicine</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="max-md:hidden">Given</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {doses.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="py-6 text-center text-muted-foreground">
                    No dose scheduled. Doses appear here when a medicine is ordered.
                  </TableCell>
                </TableRow>
              )}
              {[...pending.slice(0, 40), ...done.slice(0, 60)].map((d) => (
                <TableRow key={d.id}>
                  <TableCell className="text-xs whitespace-nowrap">{d.asNeeded ? "As needed" : when(d.scheduledAt)}</TableCell>
                  <TableCell>
                    {d.itemName} <span className="text-xs text-muted-foreground">{d.dose}</span>
                    {d.remarks && <span className="block text-xs text-muted-foreground">{d.remarks}</span>}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className={`border-transparent ${DOSE_TONE[d.status]}`}>{LABELS.dose[d.status]}</Badge>
                  </TableCell>
                  <TableCell className="text-xs max-md:hidden">{d.actualAt ? `${when(d.actualAt)}${d.givenDose ? ` · ${d.givenDose}` : ""}${d.administeredByName ? ` · ${d.administeredByName}` : ""}` : "—"}</TableCell>
                  <TableCell>
                    {d.status === "PENDING" && rights.give && (
                      <Button type="button" size="sm" onClick={() => setDialog({ kind: "administer", dose: d })}>
                        Record
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Issued by the pharmacy</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Medicine · batch</TableHead>
                <TableHead className="text-right">Issued</TableHead>
                <TableHead className="text-right">Returned</TableHead>
                <TableHead className="text-right">Rate</TableHead>
                <TableHead className="text-right">Charge</TableHead>
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {issues.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-6 text-center text-muted-foreground">
                    Nothing issued yet.
                  </TableCell>
                </TableRow>
              )}
              {issues.map((i) => (
                <TableRow key={i.id}>
                  <TableCell className="text-xs whitespace-nowrap">{when(i.issuedAt)}</TableCell>
                  <TableCell>
                    {i.itemName}
                    {i.kind === "EMERGENCY" && <Badge variant="outline" className="ml-1">Emergency</Badge>}
                    <span className="block text-xs text-muted-foreground">
                      batch {i.batchNo}
                      {i.expiryDate ? ` · exp ${dmy(i.expiryDate)}` : ""} · {i.issuedByName}
                      {i.remarks ? ` · ${i.remarks}` : ""}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{i.quantity}</TableCell>
                  <TableCell className="text-right tabular-nums">{i.returnedQty || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupees(i.rate)}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{formatRupees(((i.quantity - i.returnedQty) * Math.round(Number(i.rate) * 100)) / 100)}</TableCell>
                  <TableCell>
                    {rights.returnIssue && i.quantity - i.returnedQty > 0 && (
                      <Button type="button" variant="ghost" size="icon-sm" aria-label="Take back" title="Take back unused medicine" onClick={() => setDialog({ kind: "return", issue: i })}>
                        <PackageMinus />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            {issues.length > 0 && (
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={5} className="font-medium">Medicine charge of the admission (issued less returned)</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{formatRupees(charge)}</TableCell>
                  <TableCell />
                </TableRow>
              </TableFooter>
            )}
          </Table>
        </CardContent>
      </Card>

      {dialog?.kind === "order" && <OrderDialog admission={admission} pickers={pickers} today={today} onClose={() => setDialog(null)} />}
      {dialog?.kind === "issue" && <IssueDialog key={dialog.order?.id ?? "emergency"} admission={admission} pickers={pickers} order={dialog.order} onClose={() => setDialog(null)} />}
      {dialog?.kind === "administer" && <AdministerDialog admission={admission} dose={dialog.dose} today={today} onClose={() => setDialog(null)} />}
      {dialog?.kind === "asNeeded" && <AsNeededDialog admission={admission} order={dialog.order} onClose={() => setDialog(null)} />}
      {dialog?.kind === "return" && <ReturnDialog admission={admission} issue={dialog.issue} onClose={() => setDialog(null)} />}
      {dialog?.kind === "stop" && (
        <ReasonDialog
          title="Stop this medicine?"
          description={`${dialog.order.itemName}. The doses that were not given are cancelled; the order stays on the record as stopped.`}
          submitLabel="Stop"
          destructive
          onSubmit={(reason) => unwrapAction(stopMedicineOrderAction(admission.id, dialog.order.id, { reason }))}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
