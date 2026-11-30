"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { toPaise } from "../rules/bill-rules";
import { BillRowActions } from "./bill-row-actions";
import { billOps } from "./bill-ops";

const timeOf = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

const STATUS_BADGE = {
  PAID: <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">Paid</Badge>,
  PART: <Badge variant="outline" className="border-transparent bg-chart-3/15 text-chart-3">Part paid</Badge>,
  UNPAID: <Badge variant="outline" className="border-transparent bg-chart-5/15 text-chart-5">Unpaid</Badge>,
  NO_CHARGE: <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">No charge</Badge>,
  CANCELLED: <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">Cancelled</Badge>,
};

// Today's bills of the campus (billService.listToday), newest first, with the money and the buttons the user may use.
//   rights: { canPay, canCancel, canRefund }
//   ops: the wording and number of the document (billOps by default; the pharmacy passes its own)
export function TodaysBills({ bills, rights, ops = billOps }) {
  const showActions = rights.canPay || rights.canCancel || rights.canRefund;
  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>{ops.title}</CardTitle>
        <span className="ml-auto text-sm text-muted-foreground">
          {bills.length} {bills.length === 1 ? ops.noun : `${ops.noun}s`}
        </span>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{ops.noun[0].toUpperCase() + ops.noun.slice(1)}</TableHead>
              <TableHead>Patient</TableHead>
              <TableHead className="max-sm:hidden">Time</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead className="text-right max-md:hidden">Paid</TableHead>
              <TableHead className="text-right max-md:hidden">Balance</TableHead>
              <TableHead>Status</TableHead>
              {showActions && <TableHead />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {bills.length === 0 && (
              <TableRow>
                <TableCell colSpan={showActions ? 8 : 7} className="py-8 text-center text-muted-foreground">
                  No {ops.noun}s yet today.
                </TableCell>
              </TableRow>
            )}
            {bills.map((b) => {
              const cancelled = b.status === "CANCELLED";
              return (
                <TableRow key={b.id} className={cancelled ? "text-muted-foreground" : undefined}>
                  <TableCell>
                    <div className="flex flex-col">
                      {ops.hrefOf ? (
                        <Link href={ops.hrefOf(b)} className="font-mono text-xs underline-offset-2 hover:underline" aria-label={`Open ${ops.noun} ${ops.numberOf(b)}`}>
                          {ops.numberOf(b)}
                        </Link>
                      ) : (
                        <span className="font-mono text-xs">{ops.numberOf(b)}</span>
                      )}
                      {b.creditNoteNo && <span className="font-mono text-xs text-muted-foreground">CN {b.creditNoteNo}</span>}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-x-2">
                      <span className="font-medium">{b.partyName}</span>
                      {b.uhid ? <span className="font-mono text-xs text-muted-foreground">{b.uhid}</span> : <Badge variant="outline">Direct</Badge>}
                    </div>
                  </TableCell>
                  <TableCell className="max-sm:hidden">{timeOf(b.createdAt)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    <span className={cancelled ? "line-through" : "font-medium"}>{formatRupees(b.totalAmount)}</span>
                    {toPaise(b.discountAmount) > 0 && <div className="text-xs text-chart-3">−{formatRupees(b.discountAmount)} discount</div>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums max-md:hidden">
                    {formatRupees(b.paidAmount)}
                    {toPaise(b.refundedAmount) > 0 && <div className="text-xs">refunded {formatRupees(b.refundedAmount)}</div>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums max-md:hidden">
                    {cancelled ? (toPaise(b.refundDue) > 0 ? <span className="text-chart-5">refund due {formatRupees(b.refundDue)}</span> : "—") : formatRupees(b.balance)}
                  </TableCell>
                  <TableCell>{STATUS_BADGE[b.paymentStatus]}</TableCell>
                  {showActions && (
                    <TableCell>
                      <BillRowActions bill={b} rights={rights} ops={ops} />
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
