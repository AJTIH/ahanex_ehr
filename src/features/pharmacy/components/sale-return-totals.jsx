import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";

// A signed amount for display: the round-off can be negative ("-0.40"), which formatRupees alone would show as "₹-0.40".
export function money(value) {
  const text = String(value ?? "0");
  return text.startsWith("-") ? `−${formatRupees(text.slice(1))}` : formatRupees(text);
}

// The summary of a sale return (credit note): the same shape as returnTotals() of sale-return-rules (the screen and the server use one
// formula). A sale carries CGST and SGST only, so there is no IGST row. A return has no discount of its own (the sale's discount is already
// inside each line's taxable value), so there is no subtotal row.
//   totals: { taxableTotal, cgstTotal, sgstTotal, roundOff, totalAmount }
export function SaleReturnTotals({ totals, sticky = true }) {
  return (
    <Card size="sm" className={sticky ? "lg:sticky lg:top-3" : undefined}>
      <CardHeader className="border-b">
        <CardTitle className="text-sm">Credit note value</CardTitle>
        <span className="ml-auto text-[11px] text-muted-foreground">CGST + SGST</span>
      </CardHeader>
      <CardContent>
        <dl className="flex flex-col gap-1 text-xs" aria-label="Return totals">
          <Row label="Taxable value" value={money(totals.taxableTotal)} />
          <Row label="CGST" value={money(totals.cgstTotal)} />
          <Row label="SGST" value={money(totals.sgstTotal)} />
          <Row label="Round-off" value={money(totals.roundOff)} />
          <Row label="Total" value={money(totals.totalAmount)} strong />
        </dl>
      </CardContent>
    </Card>
  );
}

function Row({ label, value, strong = false }) {
  return (
    <div className={`flex justify-between gap-3 ${strong ? "border-t pt-1 text-base font-semibold" : ""}`}>
      <dt className={strong ? "" : "text-muted-foreground"}>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
