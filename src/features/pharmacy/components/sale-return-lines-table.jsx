"use client";

import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { gstRateLabel } from "@/features/gst-rate/rules/gst-rate-rules";

// The lines of the sale being returned, one row each (a row is one batch). Only the quantity to return is typed; everything else is read-only
// and comes from the sale (sold, already returned, what can still be returned) or from the credit rules (taxable, CGST, SGST, total). A
// quantity of 0 or blank leaves the line off the return. A sale carries CGST and SGST only: there is no IGST column.
//   rows: [{ line, quantity (text), figures, error }]   line = pharmacySaleReturnService.saleForReturn().lines[i]
export function SaleReturnLinesTable({ rows, onChange }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-8">#</TableHead>
          <TableHead className="min-w-40">Item</TableHead>
          <TableHead className="w-24">Batch</TableHead>
          <TableHead className="w-16 text-right">Sold</TableHead>
          <TableHead className="w-20 text-right">Returned</TableHead>
          <TableHead className="w-20 text-right">Returnable</TableHead>
          <TableHead className="w-24 text-right">Return qty</TableHead>
          <TableHead className="w-24 text-right">Taxable</TableHead>
          <TableHead className="w-24 text-right max-md:hidden">CGST</TableHead>
          <TableHead className="w-24 text-right max-md:hidden">SGST</TableHead>
          <TableHead className="w-28 text-right">Credit</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 && (
          <TableRow>
            <TableCell colSpan={11} className="py-8 text-center text-muted-foreground">
              Choose a sale to return medicine against.
            </TableCell>
          </TableRow>
        )}
        {rows.map(({ line, quantity, figures, error }, index) => (
          <TableRow key={line.saleLineId} className={error ? "border-b-0" : undefined}>
            <TableCell className="tabular-nums text-muted-foreground">{index + 1}</TableCell>
            <TableCell>
              <div className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{line.itemName}</span>
                <span className="truncate font-mono text-xs text-muted-foreground">
                  {line.itemCode} · {gstRateLabel(line.gstRate)} · {formatRupees(line.rate)}
                </span>
                {line.returnable === 0 && <span className="text-xs text-muted-foreground">Already returned in full.</span>}
                {error && (
                  <span role="alert" className="text-xs text-destructive">
                    Line {index + 1}: {error}
                  </span>
                )}
              </div>
            </TableCell>
            <TableCell className="font-mono text-xs">{line.batchNo}</TableCell>
            <TableCell className="text-right tabular-nums">{line.sold}</TableCell>
            <TableCell className="text-right tabular-nums">{line.returned}</TableCell>
            <TableCell className="text-right font-medium tabular-nums">{line.returnable}</TableCell>
            <TableCell>
              <Input
                aria-label={`Return quantity, line ${index + 1}`}
                aria-invalid={Boolean(error) || undefined}
                inputMode="numeric"
                className="h-8 w-20 text-right"
                maxLength={7}
                autoComplete="off"
                disabled={line.returnable === 0}
                value={quantity}
                onChange={(e) => onChange(line.saleLineId, e.target.value.replace(/\D/g, ""))}
              />
            </TableCell>
            <TableCell className="text-right tabular-nums">{formatRupees(figures.taxableAmount)}</TableCell>
            <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(figures.cgstAmount)}</TableCell>
            <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(figures.sgstAmount)}</TableCell>
            <TableCell className="text-right font-medium tabular-nums">{formatRupees(figures.lineTotal)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
