import Link from "next/link";
import { CalendarPlus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { CancelVisitDialog } from "./cancel-visit-dialog";

const dmy = (iso) => iso.split("-").reverse().join("/");

const PAYMENT_BADGE = {
  PAID: <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">Paid</Badge>,
  PART: <Badge variant="outline" className="border-transparent bg-chart-3/15 text-chart-3">Part paid</Badge>,
  UNPAID: <Badge variant="outline" className="border-transparent bg-chart-5/15 text-chart-5">Unpaid</Badge>,
  NO_CHARGE: <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">No charge</Badge>,
  CANCELLED: <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">Cancelled</Badge>,
};

// The visits of one patient, newest first: when, with whom, the token or time, what it cost and how much of it is paid. A booked visit can be
// cancelled (its place is freed). `visits` come from visitService.listForPatient.
export function PatientVisitsPanel({ patientId, visits, canBook, canCancel, canRefund, canSummary = false }) {
  return (
    <Card>
      <CardHeader className="border-b">
        <CardTitle>Visits</CardTitle>
        {canBook && (
          <Button asChild size="sm" className="ml-auto">
            <Link href={`/clinic/patients/${patientId}/visits/new`}>
              <CalendarPlus /> New visit
            </Link>
          </Button>
        )}
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Visit</TableHead>
              <TableHead>Date</TableHead>
              <TableHead>Doctor</TableHead>
              <TableHead>Token / time</TableHead>
              <TableHead className="text-right">Bill</TableHead>
              <TableHead>Payment</TableHead>
              <TableHead className="w-24" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {visits.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="h-20 text-center text-muted-foreground">
                  No visits yet.
                </TableCell>
              </TableRow>
            ) : (
              visits.map((v) => (
                <TableRow key={v.id} className={v.status === "CANCELLED" ? "text-muted-foreground" : undefined}>
                  <TableCell>
                    <div className="flex flex-col">
                      <Link href={`/clinic/visits/${v.id}/slip`} className="font-mono text-xs underline-offset-2 hover:underline" aria-label={`Open the slip of visit ${v.visitNo}`}>
                        {v.visitNo}
                      </Link>
                      <span className="text-xs text-muted-foreground">{v.visitType === "NEW" ? "First visit" : "Revisit"}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    {dmy(v.visitDate)}
                    <span className="block text-xs text-muted-foreground">{v.sessionName}</span>
                  </TableCell>
                  <TableCell>{v.doctorName}</TableCell>
                  <TableCell className="font-mono text-xs">{v.tokenNo ? `Token ${v.tokenNo}` : `${v.slotStart}–${v.slotEnd}`}</TableCell>
                  <TableCell className="text-right font-mono">{formatRupees(v.totalAmount)}</TableCell>
                  <TableCell>{PAYMENT_BADGE[v.paymentStatus]}</TableCell>
                  <TableCell>
                    {canSummary && v.status === "COMPLETED" && (
                      <Link href={`/clinic/consultations/${v.id}/summary?from=patient`} className="mr-2 text-xs text-primary underline-offset-2 hover:underline">
                        Summary
                      </Link>
                    )}
                    {canCancel && v.status === "BOOKED" && <CancelVisitDialog visit={{ id: v.id, visitNo: v.visitNo, refundable: v.refundable, registrationFee: v.registrationFee }} canRefund={canRefund} />}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
