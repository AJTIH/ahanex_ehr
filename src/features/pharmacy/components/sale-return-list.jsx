"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, PackageMinus, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Pager } from "@/components/common/pager";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { paths } from "../constants/pharmacy-constants";

// The sale return (credit note) list: a filter bar (credit note or sale number, patient, dates), the page of returns and the pager. The filters
// set the query string; the page reads it. The dates shown are the ones in force (the service's last-30-days default when none was asked for):
// the list is always bounded and the inputs always say which days it covers.
//   data: { rows, total, page, pageSize, from, to }   current: { q }   rights: { canAdd, canPrint }
//   error: why the dates asked for were not used (shown above the list, which then shows the default range), or null
export function SaleReturnList({ data, current, rights, error = null }) {
  const router = useRouter();
  const [q, setQ] = useState(current.q ?? "");
  const [from, setFrom] = useState(data.from);
  const [to, setTo] = useState(data.to);

  function apply(event) {
    event.preventDefault();
    const params = { q: q.trim(), from, to };
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
    router.push(`${paths.returns}${query.size ? `?${query}` : ""}`);
  }

  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Sale returns</h1>
          <p className="text-sm text-muted-foreground">Medicine brought back against a sale, each with a credit note. A return cannot be edited or deleted.</p>
        </div>
        {rights.canAdd && (
          <Button asChild>
            <Link href={paths.newReturn}>
              <PackageMinus /> Return medicine
            </Link>
          </Button>
        )}
      </header>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error} Showing the last 30 days instead.
        </p>
      )}

      <Card size="sm">
        <CardContent>
          <form onSubmit={apply} className="grid gap-x-3 gap-y-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
            <Field className="gap-1">
              <FieldLabel htmlFor="retFilterNo" className="text-xs">Credit note, sale number or patient</FieldLabel>
              <Input id="retFilterNo" value={q} maxLength={40} autoComplete="off" onChange={(e) => setQ(e.target.value)} />
            </Field>
            <Field className="gap-1">
              <FieldLabel htmlFor="retFilterFrom" className="text-xs">From</FieldLabel>
              <Input id="retFilterFrom" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field className="gap-1">
              <FieldLabel htmlFor="retFilterTo" className="text-xs">To</FieldLabel>
              <Input id="retFilterTo" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
            </Field>
            <Button type="submit">Show</Button>
          </form>
        </CardContent>
      </Card>

      <Card size="sm">
        <CardContent className="flex flex-col gap-3">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Credit note</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Patient</TableHead>
                <TableHead className="max-sm:hidden">Sale</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="text-right max-md:hidden">Refunded now</TableHead>
                <TableHead className="max-md:hidden">Created by</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                    No sale returns for these filters. Widen the dates or clear the search.
                  </TableCell>
                </TableRow>
              )}
              {data.rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <Link href={paths.returnView(r.id)} className="font-mono text-xs font-medium hover:underline">
                      {r.returnNo}
                    </Link>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{r.returnDate}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-x-2">
                      <span className="font-medium">{r.partyName}</span>
                      {r.uhid && <span className="font-mono text-xs text-muted-foreground">{r.uhid}</span>}
                    </div>
                  </TableCell>
                  <TableCell className="max-sm:hidden">
                    <Link href={paths.saleView(r.saleId)} className="font-mono text-xs hover:underline">
                      {r.saleNo}
                    </Link>
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{formatRupees(r.totalAmount)}</TableCell>
                  <TableCell className="text-right tabular-nums max-md:hidden">{Number(r.refundedAmount) > 0 ? formatRupees(r.refundedAmount) : "—"}</TableCell>
                  <TableCell className="text-muted-foreground max-md:hidden">{r.createdByName ?? "—"}</TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      <Button asChild variant="ghost" size="icon-sm">
                        <Link href={paths.returnView(r.id)} aria-label={`View ${r.returnNo}`} title="View">
                          <Eye />
                        </Link>
                      </Button>
                      {rights.canPrint && (
                        <Button asChild variant="ghost" size="icon-sm">
                          <Link href={paths.returnPrint(r.id)} aria-label={`Print ${r.returnNo}`} title="Print">
                            <Printer />
                          </Link>
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pager basePath={paths.returns} params={{ q: current.q, from: data.from, to: data.to }} page={data.page} pageSize={data.pageSize} total={data.total} noun="sale returns" />
        </CardContent>
      </Card>
    </div>
  );
}
