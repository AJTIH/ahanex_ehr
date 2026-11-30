import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";

const PAYMENT_BADGE = {
  PAID: <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">Paid</Badge>,
  PART: <Badge variant="outline" className="border-transparent bg-chart-3/15 text-chart-3">Part paid</Badge>,
  UNPAID: <Badge variant="outline" className="border-transparent bg-chart-5/15 text-chart-5">Unpaid</Badge>,
  NO_CHARGE: <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">No charge</Badge>,
  CANCELLED: <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">Cancelled</Badge>,
};

// Today's visited patients of the campus (visitService.listToday), newest first. `canOpenRecord` links the UHID to the patient file.
export function TodayVisitsList({ visits, canOpenRecord = false }) {
  return (
    <Card>
      <CardHeader className="border-b">
        <CardTitle>Today&apos;s visits</CardTitle>
        <span className="ml-auto text-sm text-muted-foreground">{visits.length} {visits.length === 1 ? "patient" : "patients"}</span>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Visit</TableHead>
              <TableHead>UHID</TableHead>
              <TableHead>Patient</TableHead>
              <TableHead>Doctor</TableHead>
              <TableHead>Token / time</TableHead>
              <TableHead className="text-right">Bill</TableHead>
              <TableHead>Payment</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visits.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="h-20 text-center text-muted-foreground">
                  No patients have visited today yet.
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
                      <span className="text-xs text-muted-foreground">{v.visitType === "NEW" ? "New registration" : "Revisit"}</span>
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {canOpenRecord ? (
                      <Link href={`/clinic/patients/${v.patientId}`} className="underline-offset-2 hover:underline">
                        {v.patientUhid}
                      </Link>
                    ) : (
                      v.patientUhid
                    )}
                  </TableCell>
                  <TableCell>
                    {v.patientName}
                    <span className="block text-xs text-muted-foreground">{v.patientMobile}</span>
                  </TableCell>
                  <TableCell>
                    {v.doctorName}
                    <span className="block text-xs text-muted-foreground">{v.sessionName}</span>
                  </TableCell>
                  <TableCell className="font-mono text-xs">{v.tokenNo ? `Token ${v.tokenNo}` : `${v.slotStart}–${v.slotEnd}`}</TableCell>
                  <TableCell className="text-right font-mono">{formatRupees(v.totalAmount)}</TableCell>
                  <TableCell>{PAYMENT_BADGE[v.paymentStatus]}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
