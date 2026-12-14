"use client";

import { CopyPlus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { gstRateLabel } from "@/features/gst-rate/rules/gst-rate-rules";

// The lines of a goods receipt, one row each (a row is one batch). Every field is typed in the row; a row of a purchase order line shows what
// was ordered, received and is still to receive, and its quantity cannot pass that. "Split batch" adds another row for the same order line
// (a second batch); the bin removes a row. Errors are shown under a row once the user has tried to receive.
//   rows: [{ uid, itemId, poLineId, batchNo, expiryDate, mrp, quantity, freeQuantity, unitCost, discountPercent, gstRate }]
//   figures: rowFigures() of every row    itemsById: Map(id -> { name, code, unit, hsnCode, trackExpiry })    supply: "INTRA" | "INTER" | null
//   poLines: Map(poLineId -> { orderedQuantity, receivedQuantity, outstanding }) (empty for a direct receipt)    issues: Map(uid -> { field: message }) or null
export function GrnLinesTable({ rows, figures, itemsById, supply, gstRates, poLines, issues, today, onChange, onRemove, onSplit }) {
  const inter = supply === "INTER";
  const columns = inter ? 12 : 13;
  const rates = (current) => (current && !gstRates.includes(current) ? [current, ...gstRates] : gstRates);
  const bad = (uid, field) => Boolean(issues?.get(uid)?.[field]);

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-8">#</TableHead>
          <TableHead className="min-w-40">Item</TableHead>
          <TableHead className="w-28">Batch no.</TableHead>
          <TableHead className="w-36">Expiry</TableHead>
          <TableHead className="w-24 text-right">MRP</TableHead>
          <TableHead className="w-20 text-right">Qty</TableHead>
          <TableHead className="w-20 text-right">Free qty</TableHead>
          <TableHead className="w-24 text-right">Rate</TableHead>
          <TableHead className="w-20 text-right">Disc %</TableHead>
          <TableHead className="w-24">GST %</TableHead>
          {inter ? (
            <TableHead className="w-24 text-right max-md:hidden">IGST</TableHead>
          ) : (
            <>
              <TableHead className="w-24 text-right max-md:hidden">CGST</TableHead>
              <TableHead className="w-24 text-right max-md:hidden">SGST</TableHead>
            </>
          )}
          <TableHead className="w-28 text-right">Total</TableHead>
          <TableHead className="w-20" />
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 && (
          <TableRow>
            <TableCell colSpan={columns + 1} className="py-8 text-center text-muted-foreground">
              No items added yet.
            </TableCell>
          </TableRow>
        )}
        {rows.map((row, index) => {
          const item = itemsById.get(row.itemId);
          const f = figures[index];
          const poLine = row.poLineId == null ? null : poLines.get(row.poLineId);
          const rowIssues = issues?.get(row.uid);
          const messages = rowIssues ? Object.values(rowIssues) : [];
          const set = (patch) => onChange(row.uid, patch);
          const splittable = poLine && rows.filter((r) => r.poLineId === row.poLineId).length < 10;
          return [
            <TableRow key={row.uid} className={messages.length > 0 ? "border-b-0" : undefined}>
              <TableCell className="tabular-nums text-muted-foreground">{index + 1}</TableCell>
              <TableCell>
                <div className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">{item?.name}</span>
                  <span className="truncate font-mono text-xs text-muted-foreground">
                    {item?.code}
                    {item?.hsnCode ? ` · HSN ${item.hsnCode}` : ""}
                  </span>
                  {poLine && (
                    <span className="text-xs text-muted-foreground">
                      Ordered {poLine.orderedQuantity} · received {poLine.receivedQuantity} · still to receive {poLine.outstanding}
                    </span>
                  )}
                </div>
              </TableCell>
              <TableCell>
                <Input aria-label={`Batch number, line ${index + 1}`} aria-invalid={bad(row.uid, "batchNo") || undefined} className="h-8 w-28 uppercase" maxLength={40} autoComplete="off" value={row.batchNo} onChange={(e) => set({ batchNo: e.target.value })} />
              </TableCell>
              <TableCell>
                <Input aria-label={`Expiry date, line ${index + 1}`} aria-invalid={bad(row.uid, "expiryDate") || undefined} type="date" className="h-8 w-36" min={today} value={row.expiryDate} onChange={(e) => set({ expiryDate: e.target.value })} />
                {item?.trackExpiry && <span className="sr-only">Expiry is required for this item</span>}
              </TableCell>
              <TableCell>
                <Input aria-label={`MRP, line ${index + 1}`} aria-invalid={bad(row.uid, "mrp") || undefined} inputMode="decimal" className="h-8 w-24 text-right" autoComplete="off" value={row.mrp} onChange={(e) => set({ mrp: e.target.value })} />
              </TableCell>
              <TableCell>
                <Input aria-label={`Quantity, line ${index + 1}`} aria-invalid={bad(row.uid, "quantity") || undefined} inputMode="numeric" className="h-8 w-20 text-right" maxLength={7} value={row.quantity} onChange={(e) => set({ quantity: e.target.value.replace(/\D/g, "") })} />
              </TableCell>
              <TableCell>
                <Input aria-label={`Free quantity, line ${index + 1}`} aria-invalid={bad(row.uid, "freeQuantity") || undefined} inputMode="numeric" className="h-8 w-20 text-right" maxLength={7} value={row.freeQuantity} onChange={(e) => set({ freeQuantity: e.target.value.replace(/\D/g, "") })} />
              </TableCell>
              <TableCell>
                <Input aria-label={`Rate, line ${index + 1}`} aria-invalid={bad(row.uid, "unitCost") || undefined} inputMode="decimal" className="h-8 w-24 text-right" autoComplete="off" value={row.unitCost} onChange={(e) => set({ unitCost: e.target.value })} />
              </TableCell>
              <TableCell>
                <Input aria-label={`Discount percent, line ${index + 1}`} aria-invalid={bad(row.uid, "discountPercent") || undefined} inputMode="decimal" className="h-8 w-20 text-right" autoComplete="off" value={row.discountPercent} onChange={(e) => set({ discountPercent: e.target.value })} />
              </TableCell>
              <TableCell>
                <Select value={row.gstRate} onValueChange={(value) => set({ gstRate: value })}>
                  <SelectTrigger aria-label={`GST rate, line ${index + 1}`} aria-invalid={bad(row.uid, "gstRate") || undefined} className="h-8 w-24">
                    <SelectValue placeholder="Choose" />
                  </SelectTrigger>
                  <SelectContent>
                    {rates(row.gstRate).map((r) => (
                      <SelectItem key={r} value={r}>
                        {gstRateLabel(r)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </TableCell>
              {inter ? (
                <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(f?.igst ?? "0")}</TableCell>
              ) : (
                <>
                  <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(f?.cgst ?? "0")}</TableCell>
                  <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(f?.sgst ?? "0")}</TableCell>
                </>
              )}
              <TableCell className="text-right font-medium tabular-nums">{formatRupees(f?.lineTotal ?? "0")}</TableCell>
              <TableCell>
                <div className="flex justify-end gap-1">
                  {splittable && (
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Add another batch of ${item?.name}`} title="Another batch of this order line" onClick={() => onSplit(row.uid)}>
                      <CopyPlus />
                    </Button>
                  )}
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${item?.name}, line ${index + 1}`} className="text-destructive hover:text-destructive" onClick={() => onRemove(row.uid)}>
                    <Trash2 />
                  </Button>
                </div>
              </TableCell>
            </TableRow>,
            messages.length > 0 && (
              <TableRow key={`${row.uid}-issues`}>
                <TableCell />
                <TableCell colSpan={columns} className="pt-0">
                  <ul role="alert" className="flex flex-col gap-0.5 text-xs text-destructive">
                    {messages.map((m) => (
                      <li key={m}>
                        Line {index + 1}: {m}
                      </li>
                    ))}
                  </ul>
                </TableCell>
              </TableRow>
            ),
          ];
        })}
      </TableBody>
    </Table>
  );
}
