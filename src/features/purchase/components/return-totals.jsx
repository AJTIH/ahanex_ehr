import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { money } from "./po-totals";

// The summary of a purchase return (debit note): the same shape as returnTotals() of return-rules (the screen and the server use one formula).
// A return has no discount, so there is no subtotal row.
//   totals: { taxableTotal, cgstTotal, sgstTotal, igstTotal, roundOff, totalAmount }
//   supply: "INTRA" (CGST + SGST), "INTER" (IGST) or null (not known yet: the CGST / SGST rows are shown)
export function ReturnTotals({ totals, supply, sticky = true }) {
  return (
    <Card size="sm" className={sticky ? "lg:sticky lg:top-3" : undefined}>
      <CardHeader className="border-b">
        <CardTitle className="text-sm">Debit note value</CardTitle>
        {supply && <span className="ml-auto text-[11px] text-muted-foreground">{supply === "INTER" ? "Other state (IGST)" : "Same state (CGST + SGST)"}</span>}
      </CardHeader>
      <CardContent>
        <dl className="flex flex-col gap-1 text-xs" aria-label="Return totals">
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
