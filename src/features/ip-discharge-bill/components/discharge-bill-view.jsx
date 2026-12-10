"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { paths as billPaths } from "@/features/ip-bill/constants/ip-bill-constants";
import { MoneyBlock } from "@/features/ip-part-bill/components/part-bill-view";

const dmy = (iso) => iso.split("-").reverse().join("/");
const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

// The stay by procedure category (each opens to its lines), the money block and the final bills saved so far.
//   data: ipDischargeBillService.byNumber() with state OPEN or CLOSED
export function DischargeBillView({ data }) {
  const { patient, categories, totals, account, bills, rights, state } = data;
  const [open, setOpen] = useState(() => new Set());
  const toggle = (name) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  const money = { netCharges: account.charges, accountDiscount: account.accountDiscount, advance: account.advance, payments: account.payments, depositAdjusted: account.depositAdjusted, advanceRefunded: account.advanceRefunded, credit: account.refundable, payable: account.maxPayment };

  return (
    <>
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>{state === "CLOSED" ? "Discharge bill" : "Charges by category"}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Category</TableHead>
                <TableHead className="text-right max-md:hidden">Gross</TableHead>
                <TableHead className="text-right max-md:hidden">Discount</TableHead>
                <TableHead className="text-right">Net</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {categories.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="py-8 text-center text-muted-foreground">Nothing is charged.</TableCell>
                </TableRow>
              )}
              {categories.map((c) => {
                const isOpen = open.has(c.category);
                return (
                  <Fragment key={c.category}>
                    <TableRow>
                      <TableCell>
                        <Button type="button" variant="ghost" size="sm" className="-ml-2 h-auto gap-1 px-2 py-1 font-medium" aria-expanded={isOpen} onClick={() => toggle(c.category)}>
                          {isOpen ? <ChevronDown /> : <ChevronRight />}
                          {c.category}
                          <span className="text-xs font-normal text-muted-foreground">({c.lines.length}{c.lines.length >= 1000 ? "+" : ""})</span>
                        </Button>
                      </TableCell>
                      <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(c.gross)}</TableCell>
                      <TableCell className="text-right tabular-nums max-md:hidden">{Number(c.discount) > 0 ? formatRupees(c.discount) : "—"}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">{formatRupees(c.net)}</TableCell>
                    </TableRow>
                    {isOpen &&
                      c.lines.map((l, i) => (
                        <TableRow key={`${c.category}-${i}`} className="bg-muted/30 text-xs">
                          <TableCell className="pl-9">
                            <span className="mr-2 text-muted-foreground">{dmy(l.date)}</span>
                            {l.description}
                          </TableCell>
                          <TableCell className="max-md:hidden" />
                          <TableCell className="max-md:hidden" />
                          <TableCell className="text-right tabular-nums">{formatRupees(l.amount)}</TableCell>
                        </TableRow>
                      ))}
                  </Fragment>
                );
              })}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell className="font-medium">Total</TableCell>
                <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(totals.gross)}</TableCell>
                <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(totals.discount)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{formatRupees(totals.net)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
          <MoneyBlock account={money} />
          {Number(account.depositHeld) > 0 && <p className="ml-auto text-sm text-muted-foreground">Security deposit held: {formatRupees(account.depositHeld)}</p>}
          {state === "OPEN" && <p className="text-xs text-muted-foreground">Room rent is finished when the bill is saved, so the rent of today may be added then.</p>}
        </CardContent>
      </Card>
      {bills.length > 0 && (
        <Card size="sm">
          <CardHeader className="border-b">
            <CardTitle>Final bills saved</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Bill no.</TableHead>
                  <TableHead>Made on</TableHead>
                  <TableHead className="text-right">Payable</TableHead>
                  <TableHead className="text-right max-md:hidden">Balance</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {bills.map((b, i) => (
                  <TableRow key={b.id}>
                    <TableCell className="font-mono">{b.billNo}{i === 0 && bills.length > 1 && <span className="ml-2 font-sans text-xs text-muted-foreground">(newest)</span>}</TableCell>
                    <TableCell>{when(b.generatedAt)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatRupees(b.netPayable)}</TableCell>
                    <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(b.balance)}</TableCell>
                    <TableCell className="text-right">
                      {rights.print && (
                        <Button asChild variant="outline" size="sm">
                          <Link href={billPaths.statement(patient.admissionId, b.id)}><Printer /> Print</Link>
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </>
  );
}
