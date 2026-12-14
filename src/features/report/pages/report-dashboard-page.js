import Link from "next/link";
import { forbidden } from "next/navigation";
import { AlertTriangle, CalendarClock, ClipboardCheck, FileBarChart, HandCoins, IndianRupee, Pill, Receipt, Stethoscope, UserRound, Wallet } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SummaryTiles } from "@/components/common/summary-tiles";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { REPORTS, reportsPath } from "@/features/report/constants/report-constants";
import { reportService } from "@/features/report/services/reportService";
import { formatDate, formatMoney } from "../components/report-format";
import { CollectionTrendChart } from "../components/trend-chart";

export const metadata = { title: "Clinic dashboard — Ahanex" };

const TONE = {
  blue: "text-chart-1 bg-chart-1/10",
  green: "text-chart-2 bg-chart-2/10",
  amber: "text-chart-3 bg-chart-3/10",
  sky: "text-chart-4 bg-chart-4/10",
  red: "text-chart-5 bg-chart-5/10",
};

// The Clinic dashboard: today at a glance, the last seven days of collection, and the reports.
export default async function ReportDashboardPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "RPT.ACCESS"); // this page
  let d;
  try {
    d = await reportService.dashboard(actor); // View right checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  const today = [
    { label: "Patients today", value: String(d.visits.total), icon: UserRound, tone: TONE.blue, note: `${d.visits.completed} seen · ${d.visits.inProgress} in consultation · ${d.visits.waiting} waiting` },
    { label: "Collected today (net)", value: formatMoney(d.collection.net), icon: IndianRupee, tone: TONE.green, note: `Cash ${formatMoney(d.collection.cash)} · UPI ${formatMoney(d.collection.upi)} · Card ${formatMoney(d.collection.card)}` },
    { label: "Procedure bills today", value: String(d.procedures.count), icon: Receipt, tone: TONE.sky, note: formatMoney(d.procedures.total) },
    { label: "Pharmacy sales today", value: String(d.pharmacy.count), icon: Pill, tone: TONE.sky, note: `${formatMoney(d.pharmacy.total)} net of returns` },
  ];
  const watch = [
    { label: "To collect", value: formatMoney(d.outstanding.balance), icon: HandCoins, tone: d.outstanding.count ? TONE.amber : TONE.green, note: `${d.outstanding.count} unpaid documents, last ${d.outstanding.days} days` },
    { label: "Low stock items", value: String(d.stock.lowItems), icon: AlertTriangle, tone: d.stock.lowItems ? TONE.amber : TONE.green, note: "At or below the reorder level" },
    { label: "Batches near expiry", value: String(d.stock.nearExpiry), icon: CalendarClock, tone: d.stock.nearExpiry ? TONE.amber : TONE.green, note: d.stock.expired ? `${d.stock.expired} already expired, still in stock` : "Within 60 days" },
    { label: "Stock value (cost)", value: formatMoney(d.stock.costValue), icon: Wallet, tone: TONE.blue, note: "All batches on hand" },
  ];

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Clinic dashboard</h1>
        <p className="text-sm text-muted-foreground">{formatDate(d.today)} · today at a glance. The clinic&apos;s day runs on Indian Standard Time.</p>
      </header>

      <SummaryTiles tiles={today} />
      <SummaryTiles tiles={watch} />

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Collection, last 7 days</CardTitle>
          <CardDescription>Money received less money refunded, from consultations, procedure bills and the pharmacy.</CardDescription>
        </CardHeader>
        <CardContent>
          <CollectionTrendChart data={d.trend} />
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Reports</CardTitle>
          <CardDescription>Each report can be set to a date range and downloaded as a CSV file.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Object.values(REPORTS).map((r) => (
            <Link key={r.key} href={`${reportsPath}/${r.key}`} className="flex gap-3 rounded-lg border p-3 hover:bg-muted/50">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                {r.key === "doctors" ? <Stethoscope className="size-4" /> : r.key === "outstanding" ? <ClipboardCheck className="size-4" /> : <FileBarChart className="size-4" />}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="font-medium">{r.title}</span>
                <span className="text-xs text-muted-foreground">{r.description}</span>
              </span>
            </Link>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
