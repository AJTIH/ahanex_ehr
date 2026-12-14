"use client";

import { useState } from "react";
import { Check, Pencil, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { normalizeAmount } from "@/features/consultation-fee/rules/fee-rules";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { gstRateLabel, normalizeGstRate } from "@/features/gst-rate/rules/gst-rate-rules";

// The lines of the order, one row each: the pencil edits quantity, rate, discount and GST in the row; the red bin removes it.
//   lines: [{ itemId, quantity, unitCost, discountPercent, gstRate }]    figures: lineFigures() of every line (the same rule the server uses)
//   itemsById: Map(id -> { name, code, unit, hsnCode })    supply: "INTRA" | "INTER" | null    gstRates: the rates in force ("12.00")
export function PoLinesTable({ lines, figures, itemsById, supply, gstRates, onChange, onRemove }) {
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState({ quantity: "", unitCost: "", discountPercent: "", gstRate: "" });
  const [error, setError] = useState(null);
  const inter = supply === "INTER";
  const columns = inter ? 10 : 11;

  function startEdit(index) {
    const line = lines[index];
    setEditing(index);
    setDraft({ quantity: String(line.quantity), unitCost: line.unitCost, discountPercent: line.discountPercent, gstRate: line.gstRate });
    setError(null);
  }

  function commit(index) {
    const quantity = Number(draft.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000000) return setError("The quantity must be a whole number, at least 1.");
    const unitCost = normalizeAmount(draft.unitCost);
    if (unitCost === null) return setError("Enter the cost per unit, for example 12.50.");
    const discountPercent = normalizeGstRate(draft.discountPercent === "" ? "0" : draft.discountPercent);
    if (discountPercent === null) return setError("Enter the discount as a percent from 0 to 100.");
    if (!draft.gstRate) return setError("Choose the GST rate.");
    onChange(index, { ...lines[index], quantity, unitCost, discountPercent, gstRate: draft.gstRate });
    setEditing(null);
    setError(null);
  }

  const rates = (current) => (current && !gstRates.includes(current) ? [current, ...gstRates] : gstRates);

  return (
    <div className="flex flex-col gap-2">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-8">#</TableHead>
            <TableHead>Item</TableHead>
            <TableHead className="w-20 text-right">Qty</TableHead>
            <TableHead className="w-24 text-right">Rate</TableHead>
            <TableHead className="w-20 text-right">Disc %</TableHead>
            <TableHead className="w-24">GST %</TableHead>
            <TableHead className="w-24 text-right max-md:hidden">Taxable</TableHead>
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
          {lines.length === 0 && (
            <TableRow>
              <TableCell colSpan={columns} className="py-8 text-center text-muted-foreground">
                No items added yet.
              </TableCell>
            </TableRow>
          )}
          {lines.map((line, index) => {
            const item = itemsById.get(line.itemId);
            const isEditing = editing === index;
            const f = figures[index];
            return (
              <TableRow key={line.itemId}>
                <TableCell className="tabular-nums text-muted-foreground">{index + 1}</TableCell>
                <TableCell>
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate font-medium">{item?.name}</span>
                    <span className="truncate font-mono text-xs text-muted-foreground">
                      {item?.code}
                      {item?.hsnCode ? ` · HSN ${item.hsnCode}` : ""}
                    </span>
                  </div>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {isEditing ? <Input aria-label="Quantity" inputMode="numeric" className="h-8 w-20 text-right" value={draft.quantity} maxLength={7} onChange={(e) => setDraft((d) => ({ ...d, quantity: e.target.value.replace(/\D/g, "") }))} /> : line.quantity}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {isEditing ? <Input aria-label="Rate" inputMode="decimal" className="h-8 w-24 text-right" value={draft.unitCost} onChange={(e) => setDraft((d) => ({ ...d, unitCost: e.target.value }))} /> : formatRupees(line.unitCost)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {isEditing ? <Input aria-label="Discount percent" inputMode="decimal" className="h-8 w-20 text-right" value={draft.discountPercent} onChange={(e) => setDraft((d) => ({ ...d, discountPercent: e.target.value }))} /> : Number(line.discountPercent)}
                </TableCell>
                <TableCell>
                  {isEditing ? (
                    <Select value={draft.gstRate} onValueChange={(value) => setDraft((d) => ({ ...d, gstRate: value }))}>
                      <SelectTrigger aria-label="GST rate" className="h-8 w-24">
                        <SelectValue placeholder="Choose" />
                      </SelectTrigger>
                      <SelectContent>
                        {rates(draft.gstRate).map((r) => (
                          <SelectItem key={r} value={r}>
                            {gstRateLabel(r)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    gstRateLabel(line.gstRate)
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums max-md:hidden">{formatRupees(f?.taxable ?? "0")}</TableCell>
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
                    {isEditing ? (
                      <>
                        <Button type="button" variant="ghost" size="icon-sm" aria-label="Save row" onClick={() => commit(index)}>
                          <Check className="text-chart-2" />
                        </Button>
                        <Button type="button" variant="ghost" size="icon-sm" aria-label="Cancel edit" onClick={() => setEditing(null)}>
                          <X />
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Edit ${item?.name}`} onClick={() => startEdit(index)}>
                          <Pencil />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove ${item?.name}`}
                          className="text-destructive hover:text-destructive"
                          onClick={() => {
                            setEditing(null);
                            onRemove(index);
                          }}
                        >
                          <Trash2 />
                        </Button>
                      </>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
