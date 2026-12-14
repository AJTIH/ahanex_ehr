"use client";

import { Fragment, useState } from "react";
import { ChevronDown, ChevronRight, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { useSectionEdit } from "./edit-sections";
import { fromPaise, toPaise } from "@/features/ip-bill/rules/bill-account-rules";

const dmy = (iso) => iso.split("-").reverse().join("/");

// The stay by procedure category (each opens to its lines), and the money block.
//   data: ipDischargeBillService.byNumber() with state OPEN or CLOSED
export function DischargeBillView({ data }) {
  const { categories, totals, account, state } = data;
  const [open, setOpen] = useState(() => new Set());
  const edit = useSectionEdit();
  const editable = state === "OPEN";
  // One Edit button for each kind of line a category holds that the user may change.
  const kindsOf = (lines) => [...new Set(lines.map((l) => l.kind))].map((k) => [k, edit.sectionFor(k)]).filter(([, key]) => key);
  const EditButton = ({ sectionKey, label }) => (
    <Button type="button" variant="ghost" size="icon-xs" className="text-primary" aria-label={label} title={label} onClick={() => edit.open(sectionKey)}>
      <Pencil />
    </Button>
  );
  const toggle = (name) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  const gross = toPaise(totals.gross);
  const discount = toPaise(totals.discount) + toPaise(account.accountDiscount);
  const summary = [
    ["Gross amount", fromPaise(gross)],
    ["Tax amount", "0.00"],
    ["Return amount", "0.00"],
    ["Discount amount", fromPaise(discount)],
    ["Net amount", account.netPayable],
    ["Advance collected", account.advance],
    ["Net payable", account.maxPayment],
  ];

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
                {editable && <TableHead className="w-28" />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {categories.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">Nothing is charged.</TableCell>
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
                      {editable && (
                        <TableCell className="text-right">
                          {kindsOf(c.lines).map(([k, key]) => (
                            <EditButton key={k} sectionKey={key} label={kindsOf(c.lines).length > 1 ? `Edit ${k}` : `Edit ${c.category}`} />
                          ))}
                        </TableCell>
                      )}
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
                          {editable && (
                            <TableCell className="text-right">{edit.sectionFor(l.kind) && <EditButton sectionKey={edit.sectionFor(l.kind)} label="Edit or cancel this line" />}</TableCell>
                          )}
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
                {editable && <TableCell />}
              </TableRow>
            </TableFooter>
          </Table>
          <section aria-label="Bill summary" className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">Bill summary</h3>
            <dl className="ml-auto flex w-full max-w-sm flex-col text-sm">
              {summary.map(([label, value], i) => {
                const last = i === summary.length - 1;
                return (
                  <div key={label} className={`flex items-center justify-between gap-6 py-1 ${last ? "mt-1 border-t pt-2 text-base font-bold" : i === 4 ? "border-t font-semibold" : ""}`}>
                    <dt className={last || i === 4 ? "" : "text-muted-foreground"}>{label}</dt>
                    <dd className="tabular-nums">{formatRupees(value)}</dd>
                  </div>
                );
              })}
            </dl>
          </section>
          {Number(account.depositHeld) > 0 && <p className="ml-auto text-sm text-muted-foreground">Security deposit held: {formatRupees(account.depositHeld)}</p>}
          {state === "OPEN" && <p className="text-xs text-muted-foreground">Room rent is finished when the bill is saved, so the rent of today may be added then.</p>}
        </CardContent>
      </Card>
    </>
  );
}
