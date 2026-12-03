import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { paths } from "../constants/ip-bill-constants";

// The admissions that stand with what each owes or holds.   data: ipBillService.overview()
export function BillOverview({ accounts, totals }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-2 sm:grid-cols-3">
        <div className="rounded-lg border bg-card p-3"><p className="text-xs text-muted-foreground">Admitted patients</p><p className="text-lg font-semibold tabular-nums">{totals.count}</p></div>
        <div className="rounded-lg border bg-card p-3"><p className="text-xs text-muted-foreground">Outstanding in all</p><p className="text-lg font-semibold tabular-nums text-destructive">{formatRupees(totals.owed)}</p></div>
        <div className="rounded-lg border bg-card p-3"><p className="text-xs text-muted-foreground">Deposits held</p><p className="text-lg font-semibold tabular-nums">{formatRupees(totals.depositsHeld)}</p></div>
      </div>
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Running accounts</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>IP no. · patient</TableHead>
                <TableHead className="text-right">Payable</TableHead>
                <TableHead className="text-right">Received</TableHead>
                <TableHead className="text-right">Outstanding</TableHead>
                <TableHead className="text-right max-md:hidden">Deposit</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {accounts.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="py-6 text-center text-muted-foreground">No patient is admitted.</TableCell>
                </TableRow>
              )}
              {accounts.map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="font-medium">
                    <span className="font-mono">{a.ipNo}</span> {a.patientName}
                    <span className="block text-xs font-normal text-muted-foreground">{a.uhid}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupees(a.netPayable)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupees(a.received)}</TableCell>
                  <TableCell className={`text-right font-medium tabular-nums ${Number(a.balance) > 0 ? "text-destructive" : ""}`}>{Number(a.balance) < 0 ? `${formatRupees(-Number(a.balance))} credit` : formatRupees(a.balance)}</TableCell>
                  <TableCell className="text-right tabular-nums max-md:hidden">{Number(a.depositHeld) > 0 ? formatRupees(a.depositHeld) : "—"}</TableCell>
                  <TableCell>
                    <Button asChild size="sm" variant="outline"><Link href={paths.admission(a.id)}>Account</Link></Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
