import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatRupees } from "./format-rupees";

// Gross (the current earnings), the total recoveries (the current deductions), the net salary (gross minus recoveries) and the Code on Wages advisory.
// `wagesShare` is null when there is no gross. Net is gross minus the recoveries that are entered as pay lines; the statutory deductions count only when HR
// entered them (PF, ESI, NPS, LWF heads); Profession Tax and TDS are not calculated yet, so the card says so instead of passing it off as take-home pay. The advisory never stops a save (design 3.4).
export function WageSummary({ grossAmount, recoveriesAmount, netAmount, wagesShare }) {
  const negative = netAmount.startsWith("-"); // recoveries above the gross: shown in the warning colour
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Card size="sm">
          <CardHeader>
            <CardDescription>Gross (per month)</CardDescription>
            <CardTitle className="text-2xl tabular-nums text-chart-2">{formatRupees(grossAmount)}</CardTitle>
          </CardHeader>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardDescription>Total recoveries (per month)</CardDescription>
            <CardTitle className="text-2xl tabular-nums text-chart-5">{formatRupees(recoveriesAmount)}</CardTitle>
          </CardHeader>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardDescription>Net salary (per month)</CardDescription>
            <CardTitle className={`text-2xl tabular-nums ${negative ? "text-chart-5" : "text-chart-1"}`}>{formatRupees(netAmount)}</CardTitle>
            <p className="text-xs text-muted-foreground">Gross minus the recoveries entered below. PF, ESI, NPS and LWF count when entered as pay lines; Profession Tax and TDS are not calculated.</p>
          </CardHeader>
        </Card>
      </div>
      {wagesShare && (
        <Card size="sm">
          <CardContent>
            <p role="status" className={wagesShare.belowHalf ? "text-sm text-chart-3" : "text-sm text-muted-foreground"}>
              Wages are {wagesShare.percent}% of gross; the Code on Wages expects at least 50%.
              {wagesShare.belowHalf ? " Basic pay, dearness allowance and retaining allowance are below half of the gross." : ""}
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
