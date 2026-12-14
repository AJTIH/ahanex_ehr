"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { fromPaise, isFullyReturned, toPaise } from "../rules/bill-rules";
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
const FULLY_RETURNED = <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">Fully returned</Badge>;

// Today's bills of the campus (billService.listToday), newest first, with the money and the buttons the user may use.
//   rights: { canPay, canCancel, canRefund }
//   ops: the wording and number of the document (billOps by default; the pharmacy passes its own)
export function TodaysBills({ bills, rights, ops = billOps, showDate = false, onChanged, onEdit }) {
  const showActions = rights.canPay || rights.canCancel || rights.canRefund;
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center">
        <h2 className="font-heading text-base font-semibold">{ops.title}</h2>
        <span className="ml-auto text-sm text-muted-foreground">
          {bills.length} {bills.length === 1 ? ops.noun : `${ops.noun}s`}
        </span>
      </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{ops.noun[0].toUpperCase() + ops.noun.slice(1)}</TableHead>
              <TableHead>Patient</TableHead>
              <TableHead className="max-sm:hidden">{showDate ? "Date" : "Time"}</TableHead>
              <TableHead className="text-right max-md:hidden">Gross</TableHead>
              <TableHead className="text-right max-md:hidden">Discount</TableHead>
              {ops.hasTax && <TableHead className="text-right max-md:hidden">GST</TableHead>}
              <TableHead className="text-right">Net</TableHead>
              <TableHead className="text-right max-md:hidden">Paid</TableHead>
              <TableHead className="text-right max-md:hidden">Balance</TableHead>
              <TableHead>Status</TableHead>
              {showActions && <TableHead />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {bills.length === 0 && (
              <TableRow>
                <TableCell colSpan={(showActions ? 10 : 9) + (ops.hasTax ? 1 : 0)} className="py-8 text-center text-muted-foreground">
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
                  <TableCell className="max-sm:hidden">{showDate ? `${b.billDate.split("-").reverse().join("/")} ${timeOf(b.createdAt)}` : timeOf(b.createdAt)}</TableCell>
                  <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(b.grossAmount ?? fromPaise(toPaise(b.totalAmount) + toPaise(b.discountAmount)))}</TableCell>
                  <TableCell className="text-right tabular-nums text-chart-3 max-md:hidden">{toPaise(b.discountAmount) > 0 ? `−${formatRupees(b.discountAmount)}` : "—"}</TableCell>
                  {ops.hasTax && <TableCell className="text-right tabular-nums max-md:hidden">{toPaise(b.taxAmount) > 0 ? `+${formatRupees(b.taxAmount)}` : "—"}</TableCell>}
                  <TableCell className="text-right tabular-nums">
                    <span className={cancelled ? "line-through" : "font-medium"}>{formatRupees(b.totalAmount)}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums max-md:hidden">
                    {formatRupees(b.paidAmount)}
                    {toPaise(b.refundedAmount) > 0 && <div className="text-xs">refunded {formatRupees(b.refundedAmount)}</div>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums max-md:hidden">
                    {cancelled ? (toPaise(b.refundDue) > 0 ? <span className="text-chart-5">refund due {formatRupees(b.refundDue)}</span> : "—") : formatRupees(b.balance)}
                    {!cancelled && toPaise(b.refundDue) > 0 && <div className="text-xs text-chart-5">refund due {formatRupees(b.refundDue)}</div>}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col items-start gap-1">
                      {isFullyReturned(b) ? FULLY_RETURNED : STATUS_BADGE[b.paymentStatus]}
                      {b.hasReturns && <Badge variant="outline" className="border-transparent bg-chart-4/15 text-chart-4">Returned {formatRupees(b.returnsCredited)}</Badge>}
                    </div>
                  </TableCell>
                  {showActions && (
                    <TableCell>
                      <BillRowActions bill={b} rights={rights} ops={ops} onChanged={onChanged} onEdit={onEdit} />
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
    </section>
  );
}
