"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, PackagePlus, Printer } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Pager } from "@/components/common/pager";
import { SearchableSelect } from "@/components/common/searchable-select";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { RECEIPT_TYPES, RECEIPT_TYPE_VALUES, paths } from "../constants/purchase-constants";

const ALL = "all";

// The goods receipt list: a filter bar (receipt or invoice number, type, supplier, store, dates), the page of receipts and the pager. The filters
// set the query string; the page reads it (the dates default to the last 30 days: the list is always bounded).
//   data: { rows, total, page, pageSize }   current: { q, receiptType, supplierId, departmentId, from, to }
//   suppliers / stores: the choices (null when the user may not see them: the filter is left out)    rights: { canAdd, canPrint }
export function GrnList({ data, current, suppliers, stores, rights }) {
  const router = useRouter();
  const [q, setQ] = useState(current.q ?? "");
  const [receiptType, setReceiptType] = useState(current.receiptType ?? ALL);
  const [supplierId, setSupplierId] = useState(current.supplierId ? String(current.supplierId) : "none");
  const [storeId, setStoreId] = useState(current.departmentId ? String(current.departmentId) : ALL);
  const [from, setFrom] = useState(current.from ?? "");
  const [to, setTo] = useState(current.to ?? "");

  function apply(event) {
    event.preventDefault();
    const params = {
      q: q.trim(),
      receiptType: receiptType === ALL ? "" : receiptType,
      supplierId: supplierId === "none" ? "" : supplierId,
      departmentId: storeId === ALL ? "" : storeId,
      from,
      to,
    };
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
    router.push(`${paths.receipts}${query.size ? `?${query}` : ""}`);
  }

  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Goods receipts</h1>
        </div>
        {rights.canAdd && (
          <Button asChild>
            <Link href={paths.newReceipt}>
              <PackagePlus /> Receive goods
            </Link>
          </Button>
        )}
      </header>

      <Card size="sm">
        <CardContent>
          <form onSubmit={apply} className="grid gap-x-3 gap-y-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
            <Field className="gap-1">
              <FieldLabel htmlFor="grnFilterNo" className="text-xs">Receipt or invoice number</FieldLabel>
              <Input id="grnFilterNo" value={q} maxLength={40} autoComplete="off" onChange={(e) => setQ(e.target.value)} />
            </Field>
            <Field className="gap-1">
              <FieldLabel htmlFor="grnFilterType" className="text-xs">Type</FieldLabel>
              <Select value={receiptType} onValueChange={setReceiptType}>
                <SelectTrigger id="grnFilterType" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All types</SelectItem>
                  {RECEIPT_TYPE_VALUES.map((t) => (
                    <SelectItem key={t} value={t}>
                      {RECEIPT_TYPES[t].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {suppliers && (
              <Field className="gap-1">
                <FieldLabel htmlFor="grnFilterSupplier" className="text-xs">Supplier</FieldLabel>
                <SearchableSelect id="grnFilterSupplier" value={supplierId} onValueChange={setSupplierId} noneLabel="All suppliers" options={suppliers.map((s) => ({ value: String(s.id), label: `${s.name} (${s.code})` }))} placeholder="All suppliers" />
              </Field>
            )}
            {stores && (
              <Field className="gap-1">
                <FieldLabel htmlFor="grnFilterStore" className="text-xs">Store</FieldLabel>
                <Select value={storeId} onValueChange={setStoreId}>
                  <SelectTrigger id="grnFilterStore" className="w-full">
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
              <FieldLabel htmlFor="grnFilterFrom" className="text-xs">From</FieldLabel>
              <Input id="grnFilterFrom" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field className="gap-1">
              <FieldLabel htmlFor="grnFilterTo" className="text-xs">To</FieldLabel>
              <Input id="grnFilterTo" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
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
                <TableHead>Receipt</TableHead>
                <TableHead>Supplier</TableHead>
                <TableHead className="max-sm:hidden">Invoice</TableHead>
                <TableHead className="max-md:hidden">Received</TableHead>
                <TableHead className="max-lg:hidden">Store</TableHead>
                <TableHead>Order</TableHead>
                <TableHead className="text-right">Lines</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} className="py-8 text-center text-muted-foreground">
                    No goods receipts for these filters. Widen the dates or clear a filter.
                  </TableCell>
                </TableRow>
              )}
              {data.rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <Link href={`${paths.receipts}/${r.id}`} className="font-mono text-xs font-medium hover:underline">
                      {r.receiptNo}
                    </Link>
                  </TableCell>
                  <TableCell className="font-medium">{r.supplierName}</TableCell>
                  <TableCell className="max-sm:hidden">
                    <span className="font-mono text-xs">{r.supplierInvoiceNo}</span> <Badge variant="outline">{r.invoiceDate}</Badge>
                  </TableCell>
                  <TableCell className="text-muted-foreground max-md:hidden">{r.receiptDate}</TableCell>
                  <TableCell className="text-muted-foreground max-lg:hidden">{r.departmentName}</TableCell>
                  <TableCell>{r.poNo ? <Link href={`${paths.orders}/${r.poId}`} className="font-mono text-xs hover:underline">{r.poNo}</Link> : <span className="text-muted-foreground">Direct</span>}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.lineCount}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{formatRupees(r.totalAmount)}</TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      <Button asChild variant="ghost" size="icon-sm">
                        <Link href={`${paths.receipts}/${r.id}`} aria-label={`View ${r.receiptNo}`} title="View">
                          <Eye />
                        </Link>
                      </Button>
                      {rights.canPrint && (
                        <Button asChild variant="ghost" size="icon-sm">
                          <Link href={`${paths.receipts}/${r.id}/print`} aria-label={`Print ${r.receiptNo}`} title="Print">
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
          <Pager basePath={paths.receipts} params={current} page={data.page} pageSize={data.pageSize} total={data.total} noun="goods receipts" />
        </CardContent>
      </Card>
    </div>
  );
}
