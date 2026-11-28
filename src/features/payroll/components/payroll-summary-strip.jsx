import { Ban, CircleAlert, CircleMinus, IndianRupee, Users, Wallet } from "lucide-react";
import { SummaryTiles } from "@/components/common/summary-tiles";
import { formatRupees } from "@/features/wage/components/format-rupees";

// The run's totals as the server added them up (integer cents in SQL, DECIMAL strings here; excluded lines are left out of the money).
// `summary` is listLines().summary; nothing is shown when it is missing (restricted or no run).
export function PayrollSummaryStrip({ summary }) {
  if (!summary) return null;
  return (
    <SummaryTiles
      tiles={[
        { label: "Employees in the run", value: summary.lines, icon: Users, tone: "text-chart-1 bg-chart-1/10" },
        { label: "Exceptions", value: summary.exceptions, icon: CircleAlert, tone: "text-chart-5 bg-chart-5/10" },
        { label: "Excluded", value: summary.excluded, icon: Ban, tone: "text-muted-foreground bg-muted" },
        { label: "Gross", value: formatRupees(summary.gross), icon: IndianRupee, tone: "text-chart-2 bg-chart-2/10" },
        { label: "Deductions", value: formatRupees(summary.deductions), icon: CircleMinus, tone: "text-chart-3 bg-chart-3/10" },
        { label: "Net pay", value: formatRupees(summary.net), icon: Wallet, tone: "text-chart-1 bg-chart-1/10", note: "Statutory deductions are not calculated yet" },
      ]}
    />
  );
}
