"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, HandCoins, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { paths as advancePaths } from "@/features/ip-advance/constants/ip-advance-constants";
import { paths } from "../constants/part-bill-constants";

const dmy = (iso) => iso.split("-").reverse().join("/");

// The money block under the category table: what is charged, what has been received up to the date and what is still payable (or the credit).
export function MoneyBlock({ account }) {
  const row = (label, value, strong = false) => (
    <div className={`flex items-baseline justify-between gap-6 ${strong ? "border-t pt-2 text-base font-semibold" : "text-sm"}`}>
      <span className={strong ? "" : "text-muted-foreground"}>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
  return (
    <div className="ml-auto flex w-full max-w-sm flex-col gap-1.5">
      {row("Net charges", formatRupees(account.netCharges))}
      {Number(account.accountDiscount) > 0 && row("Account discount", `- ${formatRupees(account.accountDiscount)}`)}
      {row("Advance received", formatRupees(account.advance))}
      {Number(account.payments) > 0 && row("Payments received", formatRupees(account.payments))}
      {Number(account.depositAdjusted) > 0 && row("Deposit adjusted", formatRupees(account.depositAdjusted))}
      {Number(account.advanceRefunded) > 0 && row("Advance refunded", `- ${formatRupees(account.advanceRefunded)}`)}
      {Number(account.credit) > 0 ? row("Credit with the patient", formatRupees(account.credit), true) : row("Patient payable", formatRupees(account.payable), true)}
    </div>
  );
}

// The part bill of one admission up to a date: the categories (each opens to its lines), the money block, Print and Take advance.
//   data: ipPartBillService.forPatient() with found and no refusal
export function PartBillView({ data }) {
  const { patient, upTo, partBill, rights } = data;
  const [open, setOpen] = useState(() => new Set());
  const toggle = (name) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>Part bill up to {dmy(upTo)}</CardTitle>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {rights.print && (
            <Button asChild variant="outline" size="sm">
              <Link href={paths.print(patient.admissionId, upTo)}>
                <Printer /> Print part bill
              </Link>
            </Button>
          )}
          {rights.advance && (
            <Button asChild size="sm">
              <Link href={advancePaths.patient(patient.ipNo)}>
                <HandCoins /> Take advance
              </Link>
            </Button>
          )}
        </div>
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
            {partBill.categories.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="py-8 text-center text-muted-foreground">Nothing is charged up to this date.</TableCell>
              </TableRow>
            )}
            {partBill.categories.map((c) => {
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
              <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(partBill.totals.gross)}</TableCell>
              <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(partBill.totals.discount)}</TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{formatRupees(partBill.totals.net)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
        <MoneyBlock account={partBill.account} />
      </CardContent>
    </Card>
  );
}
