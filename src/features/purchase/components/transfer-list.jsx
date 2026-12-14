"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, Eye, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Pager } from "@/components/common/pager";
import { SearchableSelect } from "@/components/common/searchable-select";
import { paths } from "../constants/purchase-constants";

// The stock transfer list: a filter bar (transfer number, store on either side, dates), the page of transfers and the pager. The filters set
// the query string; the page reads it (the dates default to the last 30 days, shown in the boxes: the list is always bounded).
//   data: { rows, total, page, pageSize, from, to }   current: { q, departmentId, from, to }
//   stores: the choices (null when the user may not see them: the filter is left out)    rights: { canAdd, canPrint }
export function TransferList({ data, current, stores, rights }) {
  const router = useRouter();
  const [q, setQ] = useState(current.q ?? "");
  const [departmentId, setDepartmentId] = useState(current.departmentId ? String(current.departmentId) : "none");
  const [from, setFrom] = useState(current.from ?? data.from ?? "");
  const [to, setTo] = useState(current.to ?? data.to ?? "");

  function apply(event) {
    event.preventDefault();
    const params = { q: q.trim(), departmentId: departmentId === "none" ? "" : departmentId, from, to };
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
    router.push(`${paths.transfers}${query.size ? `?${query}` : ""}`);
  }

  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Stock transfers</h1>
        </div>
        {rights.canAdd && (
          <Button asChild>
            <Link href={paths.newTransfer}>
              <ArrowRightLeft /> New transfer
            </Link>
          </Button>
        )}
      </header>

      <Card size="sm">
        <CardContent>
          <form onSubmit={apply} className="grid gap-x-3 gap-y-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
            <Field className="gap-1">
              <FieldLabel htmlFor="trFilterNo" className="text-xs">Transfer number</FieldLabel>
              <Input id="trFilterNo" value={q} maxLength={40} autoComplete="off" onChange={(e) => setQ(e.target.value)} />
            </Field>
            {stores && (
              <Field className="gap-1">
                <FieldLabel htmlFor="trFilterStore" className="text-xs">Store (from or to)</FieldLabel>
                <SearchableSelect id="trFilterStore" value={departmentId} onValueChange={setDepartmentId} noneLabel="All stores" options={stores.map((s) => ({ value: String(s.id), label: `${s.name} (${s.code})` }))} placeholder="All stores" />
              </Field>
            )}
            <Field className="gap-1">
              <FieldLabel htmlFor="trFilterFrom" className="text-xs">From</FieldLabel>
              <Input id="trFilterFrom" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field className="gap-1">
              <FieldLabel htmlFor="trFilterTo" className="text-xs">To</FieldLabel>
              <Input id="trFilterTo" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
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
                <TableHead>Transfer</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>From</TableHead>
                <TableHead>To</TableHead>
                <TableHead className="text-right max-sm:hidden">Lines</TableHead>
                <TableHead className="max-md:hidden">Created by</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                    No stock transfers for these filters. Widen the dates or clear a filter.
                  </TableCell>
                </TableRow>
              )}
              {data.rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <Link href={paths.transferView(r.id)} className="font-mono text-xs font-medium hover:underline">
                      {r.transferNo}
                    </Link>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{r.transferDate}</TableCell>
                  <TableCell className="font-medium">{r.fromDepartmentName}</TableCell>
                  <TableCell className="font-medium">{r.toDepartmentName}</TableCell>
                  <TableCell className="text-right tabular-nums max-sm:hidden">{r.lineCount}</TableCell>
                  <TableCell className="text-muted-foreground max-md:hidden">{r.createdByName ?? "—"}</TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      <Button asChild variant="ghost" size="icon-sm">
                        <Link href={paths.transferView(r.id)} aria-label={`View ${r.transferNo}`} title="View">
                          <Eye />
                        </Link>
                      </Button>
                      {rights.canPrint && (
                        <Button asChild variant="ghost" size="icon-sm">
                          <Link href={paths.transferPrint(r.id)} aria-label={`Print ${r.transferNo}`} title="Print">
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
          <Pager basePath={paths.transfers} params={current} page={data.page} pageSize={data.pageSize} total={data.total} noun="stock transfers" />
        </CardContent>
      </Card>
    </div>
  );
}
