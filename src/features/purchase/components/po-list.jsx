"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Pager } from "@/components/common/pager";
import { SearchableSelect } from "@/components/common/searchable-select";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { PO_STATUSES, PO_STATUS_VALUES, PO_TYPES, paths } from "../constants/purchase-constants";
import { PoRowActions } from "./po-row-actions";
import { PoStatusBadge } from "./po-status-badge";

const ALL = "all";

// The purchase order list: a filter bar (status, supplier, store, dates, PO number), the page of orders and the pager. The filters set the
// query string; the page reads it (the dates default to the last 30 days: the list is always bounded).
//   data: { rows, total, page, pageSize }   current: { status, supplierId, departmentId, q, from, to }
//   suppliers / stores: the choices (null when the user may not see them: the filter is left out)    rights: for the row actions + canAdd
export function PoList({ data, current, suppliers, stores, rights }) {
  const router = useRouter();
  const [status, setStatus] = useState(current.status ?? ALL);
  const [supplierId, setSupplierId] = useState(current.supplierId ? String(current.supplierId) : "none");
  const [storeId, setStoreId] = useState(current.departmentId ? String(current.departmentId) : ALL);
  const [q, setQ] = useState(current.q ?? "");
  const [from, setFrom] = useState(current.from ?? "");
  const [to, setTo] = useState(current.to ?? "");

  const params = () => ({
    status: status === ALL ? "" : status,
    supplierId: supplierId === "none" ? "" : supplierId,
    departmentId: storeId === ALL ? "" : storeId,
    q: q.trim(),
    from,
    to,
  });

  function apply(event) {
    event.preventDefault();
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params())) if (value) query.set(key, value);
    router.push(`${paths.orders}${query.size ? `?${query}` : ""}`);
  }

  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Purchase orders</h1>
        </div>
        {rights.canAdd && (
          <div className="flex flex-wrap justify-end gap-2">
            <Button asChild>
              <Link href={paths.newOrder}>
                <Plus /> Add purchase order
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={paths.directOrder}>Direct order</Link>
            </Button>
          </div>
        )}
      </header>

      <Card size="sm">
        <CardContent>
          <form onSubmit={apply} className="grid gap-x-3 gap-y-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
            <Field className="gap-1">
              <FieldLabel htmlFor="poFilterNo" className="text-xs">PO number</FieldLabel>
              <Input id="poFilterNo" value={q} maxLength={30} autoComplete="off" onChange={(e) => setQ(e.target.value)} />
            </Field>
            <Field className="gap-1">
              <FieldLabel htmlFor="poFilterStatus" className="text-xs">Status</FieldLabel>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger id="poFilterStatus" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All statuses</SelectItem>
                  {PO_STATUS_VALUES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {PO_STATUSES[s].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {suppliers && (
              <Field className="gap-1">
                <FieldLabel htmlFor="poFilterSupplier" className="text-xs">Supplier</FieldLabel>
                <SearchableSelect
                  id="poFilterSupplier"
                  value={supplierId}
                  onValueChange={setSupplierId}
                  noneLabel="All suppliers"
                  options={suppliers.map((s) => ({ value: String(s.id), label: `${s.name} (${s.code})` }))}
                  placeholder="All suppliers"
                />
              </Field>
            )}
            {stores && (
              <Field className="gap-1">
                <FieldLabel htmlFor="poFilterStore" className="text-xs">Store</FieldLabel>
                <Select value={storeId} onValueChange={setStoreId}>
                  <SelectTrigger id="poFilterStore" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All stores</SelectItem>
                    {stores.map((s) => (
                      <SelectItem key={s.id} value={String(s.id)}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
            <Field className="gap-1">
              <FieldLabel htmlFor="poFilterFrom" className="text-xs">From</FieldLabel>
              <Input id="poFilterFrom" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field className="gap-1">
              <FieldLabel htmlFor="poFilterTo" className="text-xs">To</FieldLabel>
              <Input id="poFilterTo" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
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
                <TableHead>PO number</TableHead>
                <TableHead>Supplier</TableHead>
                <TableHead className="max-md:hidden">Date</TableHead>
                <TableHead className="max-lg:hidden">Store</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="w-44" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                    No purchase orders for these filters. Widen the dates or clear a filter.
                  </TableCell>
                </TableRow>
              )}
              {data.rows.map((po) => (
                <TableRow key={po.id}>
                  <TableCell>
                    <div className="flex flex-col">
                      <Link href={`/purchase/orders/${po.id}`} className="font-mono text-xs font-medium hover:underline">
                        {po.poNo}
                      </Link>
                      {po.poType !== "REGULAR" && <span className="text-xs text-muted-foreground">{PO_TYPES[po.poType]?.label}</span>}
                    </div>
                  </TableCell>
                  <TableCell className="font-medium">{po.supplierName}</TableCell>
                  <TableCell className="text-muted-foreground max-md:hidden">{po.poDate}</TableCell>
                  <TableCell className="text-muted-foreground max-lg:hidden">{po.departmentName}</TableCell>
                  <TableCell>
                    <PoStatusBadge status={po.status} />
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{formatRupees(po.totalAmount)}</TableCell>
                  <TableCell>
                    <PoRowActions po={po} rights={rights} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pager basePath={paths.orders} params={current} page={data.page} pageSize={data.pageSize} total={data.total} noun="purchase orders" />
        </CardContent>
      </Card>
    </div>
  );
}
