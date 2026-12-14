"use client";

import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

// The batches on the transfer, one row each. Only the quantity is typed (capped at what the source store holds); the rest is read-only.
//   rows: [{ batch: { batchId, itemName, itemCode, unit, batchNo, expiryDate, qtyOnHand }, quantity (text) }]
export function TransferLinesTable({ rows, hasStore, onChange, onRemove }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-8">#</TableHead>
          <TableHead className="min-w-40">Item</TableHead>
          <TableHead className="w-24">Batch</TableHead>
          <TableHead className="w-24 max-sm:hidden">Expiry</TableHead>
          <TableHead className="w-20 text-right">On hand</TableHead>
          <TableHead className="w-28 text-right">Quantity</TableHead>
          <TableHead className="w-10" />
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 && (
          <TableRow>
            <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
              {hasStore ? "Use \"Add stock\" above to add the item, batch and quantity to move." : "Choose the store to send from first."}
            </TableCell>
          </TableRow>
        )}
        {rows.map(({ batch, quantity }, index) => (
          <TableRow key={batch.batchId}>
            <TableCell className="tabular-nums text-muted-foreground">{index + 1}</TableCell>
            <TableCell>
              <div className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{batch.itemName}</span>
                <span className="truncate font-mono text-xs text-muted-foreground">{batch.itemCode}</span>
              </div>
            </TableCell>
            <TableCell className="font-mono text-xs">{batch.batchNo}</TableCell>
            <TableCell className="tabular-nums max-sm:hidden">{batch.expiryDate ?? "—"}</TableCell>
            <TableCell className="text-right tabular-nums">
              {batch.qtyOnHand} {batch.unit}
            </TableCell>
            <TableCell>
              <Input
                aria-label={`Quantity, line ${index + 1}`}
                inputMode="numeric"
                className="h-8 w-24 text-right"
                maxLength={7}
                autoComplete="off"
                value={quantity}
                onChange={(e) => onChange(batch.batchId, e.target.value.replace(/\D/g, ""))}
              />
            </TableCell>
            <TableCell>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove line ${index + 1}`} title="Remove" onClick={() => onRemove(batch.batchId)}>
                <Trash2 />
              </Button>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
