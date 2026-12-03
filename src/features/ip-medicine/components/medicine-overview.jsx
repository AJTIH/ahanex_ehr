import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { LABELS, paths } from "../constants/medicine-constants";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

// The medicine desk: the doses due now or overdue (for the nurses), the orders that still need medicine from the pharmacy, and the admissions with what is
// charged so far.   data: ipMedicineService.overview()
export function MedicineOverview({ due, toIssue, admissions, canGive, canIssue }) {
  return (
    <div className="flex flex-col gap-3">
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Doses due now</CardTitle>
          {due.length > 0 && <Badge variant="secondary">{due.length}</Badge>}
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Due</TableHead>
                <TableHead>Patient</TableHead>
                <TableHead>Medicine</TableHead>
                <TableHead className="w-28" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {due.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">
                    No dose is due in the next hour.
                  </TableCell>
                </TableRow>
              )}
              {due.map((d) => (
                <TableRow key={d.id}>
                  <TableCell className="text-xs whitespace-nowrap">
                    {when(d.scheduledAt)}
                    {d.overdue && <Badge variant="outline" className="ml-1 border-transparent bg-destructive/15 text-destructive dark:text-stone-100">Overdue</Badge>}
                  </TableCell>
                  <TableCell>
                    {d.patientName}
                    <span className="block font-mono text-xs text-muted-foreground">{d.ipNo}</span>
                  </TableCell>
                  <TableCell>
                    {d.itemName} <span className="text-xs text-muted-foreground">{d.dose} · {LABELS.route[d.route] ?? d.route}</span>
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end">
                      <Button asChild size="sm" variant={canGive ? "default" : "outline"}>
                        <Link href={paths.admission(d.admissionId)}>{canGive ? "Record" : "Open"}</Link>
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Orders waiting for the pharmacy</CardTitle>
          {toIssue.length > 0 && <Badge variant="secondary">{toIssue.length}</Badge>}
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Patient</TableHead>
                <TableHead>Medicine</TableHead>
                <TableHead className="text-right">Issued / needed</TableHead>
                <TableHead className="w-28" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {toIssue.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">
                    Every active order has its medicine.
                  </TableCell>
                </TableRow>
              )}
              {toIssue.map((o) => (
                <TableRow key={o.id}>
                  <TableCell>
                    {o.patientName}
                    <span className="block font-mono text-xs text-muted-foreground">{o.ipNo}</span>
                  </TableCell>
                  <TableCell>
                    {o.itemName} <span className="text-xs text-muted-foreground">{o.dose} · {o.frequency}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {o.issuedNet} / {o.estimatedQty ?? "as needed"} <span className="text-xs text-muted-foreground">{o.unit}</span>
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end">
                      <Button asChild size="sm" variant={canIssue ? "default" : "outline"}>
                        <Link href={paths.admission(o.admissionId)}>{canIssue ? "Issue" : "Open"}</Link>
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Admissions</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>IP no</TableHead>
                <TableHead>Patient</TableHead>
                <TableHead className="text-right">Active orders</TableHead>
                <TableHead className="text-right">Medicine charged</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {admissions.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">
                    No admission stands.
                  </TableCell>
                </TableRow>
              )}
              {admissions.map((a) => (
                <TableRow key={a.id}>
                  <TableCell>
                    <Link href={paths.admission(a.id)} className="font-mono font-medium underline-offset-2 hover:underline">
                      {a.ipNo}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {a.patientName}
                    <span className="block font-mono text-xs text-muted-foreground">{a.uhid}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{a.activeOrders || <span className="text-muted-foreground">—</span>}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupees(a.charged)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
