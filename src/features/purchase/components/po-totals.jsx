import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";

// A signed amount for display: the round-off can be negative ("-0.40"), which formatRupees alone would show as "₹-0.40".
export function money(value) {
  const text = String(value ?? "0");
  return text.startsWith("-") ? `−${formatRupees(text.slice(1))}` : formatRupees(text);
}

const has = (value) => Number(value) !== 0;

// The summary of a purchase order: the same shape as documentTotals() of purchase-rules (the screen and the server use one formula).
//   totals: { subtotal, discountTotal, taxableTotal, cgstTotal, sgstTotal, igstTotal, roundOff, totalAmount }
//   supply: "INTRA" (CGST + SGST), "INTER" (IGST) or null (not known yet: the CGST / SGST rows are shown)
export function PoTotals({ totals, supply, sticky = true }) {
  return (
    <Card size="sm" className={sticky ? "lg:sticky lg:top-3" : undefined}>
      <CardHeader className="border-b">
        <CardTitle className="text-sm">Summary</CardTitle>
        {supply && <span className="ml-auto text-[11px] text-muted-foreground">{supply === "INTER" ? "Other state (IGST)" : "Same state (CGST + SGST)"}</span>}
      </CardHeader>
      <CardContent>
        <dl className="flex flex-col gap-1 text-xs" aria-label="Order totals">
          <Row label="Subtotal" value={money(totals.subtotal)} />
          <Row label="Discount" value={has(totals.discountTotal) ? `−${formatRupees(totals.discountTotal)}` : money("0")} />
          <Row label="Taxable value" value={money(totals.taxableTotal)} />
          {supply === "INTER" ? (
            <Row label="IGST" value={money(totals.igstTotal)} />
          ) : (
            <>
              <Row label="CGST" value={money(totals.cgstTotal)} />
              <Row label="SGST" value={money(totals.sgstTotal)} />
            </>
          )}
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
