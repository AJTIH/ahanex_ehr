import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";

function Row({ label, value, strong = false }) {
  return (
    <div className={strong ? "flex justify-between gap-2 text-base font-bold" : "flex justify-between gap-2"}>
      <dt className={strong ? undefined : "text-muted-foreground"}>{label}</dt>
      <dd className="tabular-nums">{formatRupees(value)}</dd>
    </div>
  );
}

// The patient's money so far.   summary: ipBillService.summary()
export function AccountSummary({ summary }) {
  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>Bill summary</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 text-sm">
        <dl className="flex flex-col gap-1.5">
          <Row label="Gross amount" value={summary.gross} />
          <Row label="Tax amount" value={summary.tax} />
          <Row label="Return amount" value={summary.returned} />
          <Row label="Discount amount" value={summary.discount} />
        </dl>
        <Separator />
        <dl>
          <Row label="Net amount" value={summary.net} strong />
        </dl>
        <Separator />
        <dl className="flex flex-col gap-1.5">
          <Row label="Advance collected" value={summary.advance} />
          <Row label="Net payable" value={summary.payable} strong />
        </dl>
      </CardContent>
    </Card>
  );
}
