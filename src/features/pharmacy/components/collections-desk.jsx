"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PayBalance, RefundBill } from "@/features/billing/components/bill-row-actions";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { toPaise } from "@/features/billing/rules/bill-rules";
import { searchPharmacyCollectionsAction } from "../actions/pharmacy-actions";
import { paths } from "../constants/pharmacy-constants";
import { pharmacyOps } from "./pharmacy-ops";

const OPS = { ...pharmacyOps, title: "Collections" };
const dash = <span className="text-muted-foreground">—</span>;
const dmy = (iso) => (iso ? iso.split("-").reverse().join("/") : "");

// The pharmacy's money still to move: sales that owe the pharmacy (COLLECT: a sale saved with a balance, or "pay later") and sales that owe the
// patient (PAY OUT: the credit notes of returns and cancelled sales that were not refunded at the time). From here the cashier collects the balance
// and pays the money out; both are the same actions as on the sale list, with their own rights (the server checks again).
//   from / to: the default sale-date range (yyyy-mm-dd)    rights: { canPay, canRefund }
export function CollectionsDesk({ from, to, rights }) {
  const [filters, setFilters] = useState({ from, to, q: "", kind: "ALL" });
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();
  const first = useRef(true);

  const load = useCallback((f, p) => {
    setError(null);
    startTransition(async () => {
      try {
        setResult(await unwrapAction(searchPharmacyCollectionsAction({ from: f.from, to: f.to, q: f.q, kind: f.kind, page: p })));
      } catch (e) {
        setError(e?.message ?? "The search failed. Try again.");
      }
    });
  }, []);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      load({ from, to, q: "", kind: "ALL" }, 1);
    }
  }, [from, to, load]);

  const set = (key) => (value) => setFilters((f) => ({ ...f, [key]: value }));
  function search(next = filters) {
    setPage(1);
    load(next, 1);
  }
  function goTo(p) {
    setPage(p);
    load(filters, p);
  }
  const pages = result ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1;

  return (
    <div className="flex flex-col gap-3 text-xs md:[&_input]:text-xs [&_td]:text-xs [&_th]:text-xs">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Collections and pay-outs</h1>
      </header>

      <div className="grid gap-3 sm:grid-cols-2">
        <Card size="sm">
          <CardHeader>
            <CardTitle className="text-sm text-muted-foreground">To collect</CardTitle>
          </CardHeader>
          <CardContent className="text-xl font-semibold tabular-nums text-chart-3">{result ? formatRupees(result.toCollect) : dash}</CardContent>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardTitle className="text-sm text-muted-foreground">To pay out</CardTitle>
          </CardHeader>
          <CardContent className="text-xl font-semibold tabular-nums text-chart-5">{result ? formatRupees(result.toPayOut) : dash}</CardContent>
        </Card>
      </div>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Sales with money to move</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <form
            role="search"
            className="flex flex-wrap items-end gap-x-3 gap-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              search();
            }}
          >
            <Tabs
              value={filters.kind}
              onValueChange={(kind) => {
                const next = { ...filters, kind };
                setFilters(next);
                search(next);
              }}
            >
              <TabsList className="h-8">
                <TabsTrigger value="ALL">All</TabsTrigger>
                <TabsTrigger value="COLLECT">To collect</TabsTrigger>
                <TabsTrigger value="PAYOUT">To pay out</TabsTrigger>
              </TabsList>
            </Tabs>
            <Field className="w-36 gap-1">
              <FieldLabel htmlFor="colFrom" className="text-[11px]">From date</FieldLabel>
              <Input id="colFrom" type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => set("from")(e.target.value)} />
            </Field>
            <Field className="w-36 gap-1">
              <FieldLabel htmlFor="colTo" className="text-[11px]">To date</FieldLabel>
              <Input id="colTo" type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => set("to")(e.target.value)} />
            </Field>
            <Field className="w-64 gap-1">
              <FieldLabel htmlFor="colQ" className="text-[11px]">Search</FieldLabel>
              <Input id="colQ" value={filters.q} placeholder="Sale no., UHID, name or mobile" maxLength={60} autoComplete="off" onChange={(e) => set("q")(e.target.value)} />
            </Field>
            <Button type="submit" disabled={pending || !filters.from || !filters.to}>
              <Search /> {pending ? "Searching..." : "Search"}
            </Button>
          </form>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8">#</TableHead>
                <TableHead className="w-28">Sale no.</TableHead>
                <TableHead className="w-24">Sale date</TableHead>
                <TableHead className="w-28">UHID</TableHead>
                <TableHead>Patient</TableHead>
                <TableHead className="w-24 text-right">Total</TableHead>
                <TableHead className="w-24 text-right">Paid</TableHead>
                <TableHead className="w-24 text-right max-md:hidden">Returned</TableHead>
                <TableHead className="w-24 text-right">To collect</TableHead>
                <TableHead className="w-24 text-right">To pay out</TableHead>
                <TableHead className="w-28 max-lg:hidden">Credit note</TableHead>
                <TableHead className="w-40" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {!result && (
                <TableRow>
                  <TableCell colSpan={12} className="py-8 text-center text-muted-foreground">
                    Loading...
                  </TableCell>
                </TableRow>
              )}
              {result && result.rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={12} className="py-8 text-center text-muted-foreground">
                    Nothing to collect or pay out for these filters.
                  </TableCell>
                </TableRow>
              )}
              {result?.rows.map((bill, index) => {
                const collect = toPaise(bill.balance) > 0;
                const payout = toPaise(bill.refundDue) > 0;
                return (
                  <TableRow key={bill.id}>
                    <TableCell className="tabular-nums text-muted-foreground">{(page - 1) * result.pageSize + index + 1}</TableCell>
                    <TableCell className="font-mono">
                      <Link href={paths.saleView(bill.id)} className="underline-offset-2 hover:underline">
                        {bill.saleNo}
                      </Link>
                      {bill.status === "CANCELLED" && <span className="ml-1 text-[11px] text-destructive">cancelled</span>}
                    </TableCell>
                    <TableCell className="tabular-nums">{dmy(bill.billDate)}</TableCell>
                    <TableCell className="font-mono text-xs">{bill.uhid ?? dash}</TableCell>
                    <TableCell className="font-medium">{bill.partyName}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatRupees(bill.totalAmount)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatRupees(bill.paidAmount)}</TableCell>
                    <TableCell className="text-right tabular-nums max-md:hidden">{toPaise(bill.returnsCredited) > 0 ? formatRupees(bill.returnsCredited) : dash}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums text-chart-3">{collect ? formatRupees(bill.balance) : dash}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums text-chart-5">{payout ? formatRupees(bill.refundDue) : dash}</TableCell>
                    <TableCell className="font-mono text-xs max-lg:hidden">{bill.creditNoteNo ?? dash}</TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        {collect && rights.canPay && <PayBalance bill={bill} ops={OPS} label="Collect" onChanged={() => load(filters, page)} />}
                        {payout && rights.canRefund && <RefundBill bill={bill} ops={OPS} label="Pay out" onChanged={() => load(filters, page)} />}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>

          {result && (
            <div className="flex items-center justify-between text-sm text-muted-foreground">
              <span>
                {result.total} {result.total === 1 ? "sale" : "sales"} found · page {page} of {pages}
              </span>
              <span className="flex gap-2">
                <Button type="button" variant="outline" size="sm" disabled={pending || page <= 1} onClick={() => goTo(page - 1)}>Previous</Button>
                <Button type="button" variant="outline" size="sm" disabled={pending || page >= pages} onClick={() => goTo(page + 1)}>Next</Button>
              </span>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
