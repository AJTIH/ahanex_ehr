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
import { SearchableSelect } from "@/components/common/searchable-select";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { paths } from "../constants/purchase-constants";

// The purchase return (debit note) list: a filter bar (return or credit note number, supplier, dates), the page of returns and the pager. The
// filters set the query string; the page reads it (the dates default to the last 30 days: the list is always bounded).
//   data: { rows, total, page, pageSize }   current: { q, supplierId, from, to }
//   suppliers: the choices (null when the user may not see them: the filter is left out)    rights: { canAdd, canPrint }
//   error: why the dates asked for were not used (shown above the list, which then shows the default range), or null
export function ReturnList({ data, current, suppliers, rights, error = null }) {
  const router = useRouter();
  const [q, setQ] = useState(current.q ?? "");
  const [supplierId, setSupplierId] = useState(current.supplierId ? String(current.supplierId) : "none");
  const [from, setFrom] = useState(current.from ?? "");
  const [to, setTo] = useState(current.to ?? "");

  function apply(event) {
    event.preventDefault();
    const params = { q: q.trim(), supplierId: supplierId === "none" ? "" : supplierId, from, to };
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
    router.push(`${paths.returns}${query.size ? `?${query}` : ""}`);
  }

  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Purchase returns</h1>
        </div>
        {rights.canAdd && (
          <Button asChild>
            <Link href={paths.newReturn}>
              <PackageMinus /> Return goods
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
              <FieldLabel htmlFor="retFilterNo" className="text-xs">Debit note or credit note number</FieldLabel>
              <Input id="retFilterNo" value={q} maxLength={40} autoComplete="off" onChange={(e) => setQ(e.target.value)} />
            </Field>
            {suppliers && (
              <Field className="gap-1">
                <FieldLabel htmlFor="retFilterSupplier" className="text-xs">Supplier</FieldLabel>
                <SearchableSelect id="retFilterSupplier" value={supplierId} onValueChange={setSupplierId} noneLabel="All suppliers" options={suppliers.map((s) => ({ value: String(s.id), label: `${s.name} (${s.code})` }))} placeholder="All suppliers" />
              </Field>
            )}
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
                <TableHead>Debit note</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Supplier</TableHead>
                <TableHead className="max-sm:hidden">Receipt</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="max-md:hidden">Created by</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                    No purchase returns for these filters. Widen the dates or clear a filter.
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
                  <TableCell className="font-medium">{r.supplierName}</TableCell>
                  <TableCell className="max-sm:hidden">
                    <Link href={`${paths.receipts}/${r.receiptId}`} className="font-mono text-xs hover:underline">
                      {r.receiptNo}
                    </Link>
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{formatRupees(r.totalAmount)}</TableCell>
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
          <Pager basePath={paths.returns} params={current} page={data.page} pageSize={data.pageSize} total={data.total} noun="purchase returns" />
        </CardContent>
      </Card>
    </div>
  );
}
