import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LABELS, paths } from "../constants/investigation-constants";
import { OrderActions } from "./order-row-actions";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

function Worklist({ title, rows, rights, empty }) {
  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>{title}</CardTitle>
        {rows.length > 0 && <Badge variant="secondary">{rows.length}</Badge>}
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Patient</TableHead>
              <TableHead>Test</TableHead>
              <TableHead className="max-md:hidden">Ordered</TableHead>
              <TableHead className="w-56" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">{empty}</TableCell>
              </TableRow>
            )}
            {rows.map((o) => (
              <TableRow key={o.id}>
                <TableCell className="font-medium">
                  <Link href={paths.admission(o.admissionId)} className="hover:underline"><span className="font-mono">{o.ipNo}</span> {o.patientName}</Link>
                </TableCell>
                <TableCell>
                  {o.procedureName}
                  {o.priority !== "ROUTINE" && <Badge variant="outline" className="ml-1">{LABELS.priority[o.priority]}</Badge>}
                  {o.resultFlag === "CRITICAL" && <Badge variant="destructive" className="ml-1">Critical</Badge>}
                  <span className="block text-xs font-normal text-muted-foreground">{o.groupName}</span>
                </TableCell>
                <TableCell className="text-xs max-md:hidden">{when(o.orderedAt)}</TableCell>
                <TableCell>
                  <OrderActions order={o} rights={{ ...rights, cancel: false }} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

// The investigation desk: the tests waiting at each stage, and the admissions.   data: ipInvestigationService.overview()
export function InvestigationOverview({ toCollect, toResult, toApprove, toReview, admissions, rights }) {
  return (
    <div className="flex flex-col gap-3">
      <Worklist title="To collect / do" rows={toCollect} rights={rights} empty="Nothing is waiting for a sample." />
      <Worklist title="To enter the result" rows={toResult} rights={rights} empty="No result is waiting." />
      <Worklist title="To approve" rows={toApprove} rights={rights} empty="No report is waiting for approval." />
      <Worklist title="Approved, to be reviewed by the doctor" rows={toReview} rights={rights} empty="No report is waiting for review." />
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Admitted patients</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>IP no. · patient</TableHead>
                <TableHead className="text-right">Open tests</TableHead>
                <TableHead className="text-right">Approved</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {admissions.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">No patient is admitted.</TableCell>
                </TableRow>
              )}
              {admissions.map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="font-medium"><span className="font-mono">{a.ipNo}</span> {a.patientName}<span className="block text-xs font-normal text-muted-foreground">{a.uhid}</span></TableCell>
                  <TableCell className="text-right tabular-nums">{a.open || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{a.done || "—"}</TableCell>
                  <TableCell><Button asChild size="sm" variant="outline"><Link href={paths.admission(a.id)}>Open</Link></Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
