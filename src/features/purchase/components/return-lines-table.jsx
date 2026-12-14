"use client";

import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { gstRateLabel } from "@/features/gst-rate/rules/gst-rate-rules";

// The lines of the goods receipt being returned, one row each (a row is one batch). Only the quantity to return is typed; everything else is
// read-only and comes from the receipt (received, already returned, what the store holds, what can still be returned) or from the credit rules
// (credit units, taxable, GST, total). A quantity of 0 or blank leaves the line off the return.
//   rows: [{ line, quantity (text), units, figures, error }]   line = receiptForReturn().lines[i]
//   supply: "INTRA" | "INTER"
export function ReturnLinesTable({ rows, supply, onChange }) {
  const inter = supply === "INTER";
  const columns = inter ? 12 : 13;

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-8">#</TableHead>
          <TableHead className="min-w-40">Item</TableHead>
          <TableHead className="w-24">Batch</TableHead>
          <TableHead className="w-16 text-right">Received</TableHead>
          <TableHead className="w-16 text-right">Returned</TableHead>
          <TableHead className="w-16 text-right">On hand</TableHead>
          <TableHead className="w-20 text-right">Returnable</TableHead>
          <TableHead className="w-24 text-right">Return qty</TableHead>
          <TableHead className="w-16 text-right">Credit units</TableHead>
          <TableHead className="w-24 text-right">Taxable</TableHead>
          {inter ? (
            <TableHead className="w-24 text-right max-md:hidden">IGST</TableHead>
          ) : (
            <>
              <TableHead className="w-24 text-right max-md:hidden">CGST</TableHead>
              <TableHead className="w-24 text-right max-md:hidden">SGST</TableHead>
            </>
          )}
          <TableHead className="w-28 text-right">Total</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 && (
          <TableRow>
            <TableCell colSpan={columns} className="py-8 text-center text-muted-foreground">
              Choose a goods receipt to return stock against.
            </TableCell>
          </TableRow>
        )}
        {rows.map(({ line, quantity, units, figures, error }, index) => (
          <TableRow key={line.receiptLineId} className={error ? "border-b-0" : undefined}>
            <TableCell className="tabular-nums text-muted-foreground">{index + 1}</TableCell>
            <TableCell>
              <div className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{line.itemName}</span>
                <span className="truncate font-mono text-xs text-muted-foreground">
                  {line.itemCode}
                  {line.hsnCode ? ` · HSN ${line.hsnCode}` : ""} · {gstRateLabel(line.gstRate)} · {formatRupees(line.unitCost)}
                </span>
                {line.freeQuantity > 0 && <span className="text-xs text-muted-foreground">Free {line.freeQuantity}: units up to the free quantity come back at no credit.</span>}
                {error && (
                  <span role="alert" className="text-xs text-destructive">
                    Line {index + 1}: {error}
                  </span>
                )}
              </div>
            </TableCell>
            <TableCell className="font-mono text-xs">{line.batchNo}</TableCell>
            <TableCell className="text-right tabular-nums">{line.received}</TableCell>
            <TableCell className="text-right tabular-nums">{line.returned}</TableCell>
            <TableCell className="text-right tabular-nums">{line.onHand}</TableCell>
            <TableCell className="text-right font-medium tabular-nums">{line.returnable}</TableCell>
            <TableCell>
              <Input
                aria-label={`Return quantity, line ${index + 1}`}
                inputMode="numeric"
                className="h-8 w-20 text-right"
                maxLength={7}
                autoComplete="off"
                disabled={line.returnable === 0}
                value={quantity}
                onChange={(e) => onChange(line.receiptLineId, e.target.value.replace(/\D/g, ""))}
              />
            </TableCell>
            <TableCell className="text-right tabular-nums">{units}</TableCell>
            <TableCell className="text-right tabular-nums">{formatRupees(figures.taxableAmount)}</TableCell>
            {inter ? (
              <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(figures.igstAmount)}</TableCell>
            ) : (
              <>
                <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(figures.cgstAmount)}</TableCell>
                <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(figures.sgstAmount)}</TableCell>
              </>
            )}
            <TableCell className="text-right font-medium tabular-nums">{formatRupees(figures.lineTotal)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
