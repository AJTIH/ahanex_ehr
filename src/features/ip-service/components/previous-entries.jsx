"use client";

import Link from "next/link";
import { Fragment, useState } from "react";
import { ChevronDown, ChevronRight, Percent, Printer, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { paths } from "../constants/service-constants";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

// The lines of one numbered entry (or the earlier lines), with the discount and cancel actions the user may use.
function LineRows({ lines, rights, onDiscount, onCancelLine }) {
  return lines.map((e) => (
    <TableRow key={e.id} className={e.status === "CANCELLED" ? "text-muted-foreground line-through" : undefined}>
      <TableCell className="text-xs whitespace-nowrap">{when(e.performedAt)}</TableCell>
      <TableCell>
        {e.procedureName} <span className="font-mono text-xs text-muted-foreground">{e.groupName}</span>
        {e.status === "CANCELLED" && <Badge variant="outline" className="ml-1 no-underline">Cancelled</Badge>}
        <span className="block text-xs text-muted-foreground">
          {[e.departmentName, e.doctorName, e.performedBy && `by ${e.performedBy}`, e.remarks].filter(Boolean).join(" · ")}
          {e.discountReason && e.status === "ACTIVE" ? ` · Discount: ${e.discountReason}` : ""}
        </span>
      </TableCell>
      <TableCell className="text-right tabular-nums">{e.quantity}</TableCell>
      <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(e.rate)}</TableCell>
      <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(e.amount)}</TableCell>
      <TableCell className="text-right tabular-nums max-md:hidden">{Number(e.discountAmount) > 0 ? formatRupees(e.discountAmount) : "—"}</TableCell>
      <TableCell className="text-right font-medium tabular-nums">{formatRupees(e.netAmount)}</TableCell>
      <TableCell>
        {e.status === "ACTIVE" && (
          <div className="flex justify-end">
            {rights.discount && (
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Give a discount" title="Give a discount" onClick={() => onDiscount(e)}>
                <Percent />
              </Button>
            )}
            {rights.cancel && !e.surgeryId && (
              <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" aria-label="Cancel this line" title="Cancel this line" onClick={() => onCancelLine(e)}>
                <X />
              </Button>
            )}
          </div>
        )}
      </TableCell>
    </TableRow>
  ));
}

const HEAD = (
  <TableHeader>
    <TableRow>
      <TableHead>When</TableHead>
      <TableHead>Service</TableHead>
      <TableHead className="text-right">Qty</TableHead>
      <TableHead className="text-right max-md:hidden">Rate</TableHead>
      <TableHead className="text-right max-md:hidden">Amount</TableHead>
      <TableHead className="text-right max-md:hidden">Discount</TableHead>
      <TableHead className="text-right">Net</TableHead>
      <TableHead className="w-20" />
    </TableRow>
  </TableHeader>
);

// The services given to the admission: the numbered service entries (newest first, each opening to its lines, with the slip) and the lines saved before numbering.
//   batches, earlierLines, totals: forAdmission()   rights: { discount, cancel, print }
// totalOnTop shows the total in the card header instead of under the list; `action` sits beside it.
export function PreviousEntries({ batches, earlierLines, totals, rights, onDiscount, onCancelLine, totalOnTop = false, action = null }) {
  const [open, setOpen] = useState(() => new Set(batches.slice(0, 1).map((b) => b.id)));
  const toggle = (id) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const empty = batches.length === 0 && earlierLines.length === 0;

  return (
    <Card size="sm">
      <CardHeader className="flex flex-wrap items-center gap-3 border-b">
        <CardTitle>Services given</CardTitle>
        {(totalOnTop || action) && (
          <div className="ml-auto flex flex-wrap items-center gap-3">
            {totalOnTop && (
              <p className="flex items-baseline gap-2">
                <span className="text-xs text-muted-foreground">Total amount{Number(totals.discount) > 0 ? ` (after ${formatRupees(totals.discount)} discount)` : ""}</span>
                <span className="text-lg font-semibold text-primary tabular-nums">{formatRupees(totals.net)}</span>
              </p>
            )}
            {action}
          </div>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {empty && <p className="py-6 text-center text-sm text-muted-foreground">No service entered yet.</p>}
        {batches.map((b) => {
          const isOpen = open.has(b.id);
          const allCancelled = b.lines.length > 0 && b.lines.every((l) => l.status === "CANCELLED");
          return (
            <Fragment key={b.id}>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border bg-muted/30 px-3 py-2 text-sm">
                <Button type="button" variant="ghost" size="sm" className="-ml-2 h-auto gap-1 px-2 py-1" aria-expanded={isOpen} onClick={() => toggle(b.id)}>
                  {isOpen ? <ChevronDown /> : <ChevronRight />}
                  <span className="font-mono font-semibold">{b.serviceNo}</span>
                </Button>
                <span className="text-xs text-muted-foreground">{when(b.entryAt)} · {b.createdByName}</span>
                {allCancelled && <Badge variant="outline">Cancelled</Badge>}
                <span className="ml-auto flex items-center gap-2">
                  <span className="font-medium tabular-nums">{formatRupees(b.totals.net)}</span>
                  {rights.print && (
                    <Button asChild variant="ghost" size="icon-sm" aria-label={`Print slip ${b.serviceNo}`} title="Print slip">
                      <Link href={paths.slip(b.id)}>
                        <Printer />
                      </Link>
                    </Button>
                  )}
                </span>
              </div>
              {isOpen && (
                <Table>
                  {HEAD}
                  <TableBody>
                    <LineRows lines={b.lines} rights={rights} onDiscount={onDiscount} onCancelLine={onCancelLine} />
                  </TableBody>
                </Table>
              )}
            </Fragment>
          );
        })}
        {earlierLines.length > 0 && (
          <>
            <p className="px-1 text-xs font-medium text-muted-foreground">Earlier lines (saved before service entries were numbered)</p>
            <Table>
              {HEAD}
              <TableBody>
                <LineRows lines={earlierLines} rights={rights} onDiscount={onDiscount} onCancelLine={onCancelLine} />
              </TableBody>
            </Table>
          </>
        )}
        {!empty && !totalOnTop && (
          <Table>
            <TableFooter>
              <TableRow>
                <TableCell className="font-medium">Total (lines that stand)</TableCell>
                <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(totals.gross)}</TableCell>
                <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(totals.discount)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{formatRupees(totals.net)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
