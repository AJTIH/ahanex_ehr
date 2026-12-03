import Link from "next/link";
import { forbidden } from "next/navigation";
import { BedDouble, CalendarRange, FileBarChart, HeartPulse, IndianRupee, Users } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SummaryTiles } from "@/components/common/summary-tiles";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { IP_REPORTS, ipReportsPath } from "@/features/ip-report/constants/ip-report-constants";
import { ipReportService } from "@/features/ip-report/services/ipReportService";

export const metadata = { title: "IP reports — Ahanex" };

const ICONS = { occupancy: BedDouble, census: CalendarRange, revenue: IndianRupee, statistics: HeartPulse };

// The IP reports: the beds and the patients now, and the list of reports.
export default async function IpReportsPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.REPORT.ACCESS"); // this page
  let s;
  try {
    s = await ipReportService.snapshot(actor); // View right checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const tiles = [
    { label: "Patients admitted", value: String(s.standing), icon: Users, tone: "text-chart-1 bg-chart-1/10" },
    { label: "Beds in service", value: String(s.beds), icon: BedDouble, tone: "text-chart-4 bg-chart-4/10" },
    { label: "Occupied", value: String(s.occupied), icon: BedDouble, tone: "text-chart-3 bg-chart-3/10", note: s.percent },
    { label: "Available", value: String(s.available), icon: BedDouble, tone: "text-chart-2 bg-chart-2/10" },
  ];
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">IP reports</h1>
        <p className="text-sm text-muted-foreground">Occupancy, revenue and patient statistics of the inpatient stay. The clinic&apos;s day runs on Indian Standard Time.</p>
      </header>
      <SummaryTiles tiles={tiles} />
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Reports</CardTitle>
          <CardDescription>Each report can be set to a date range and downloaded as a CSV file.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          {Object.values(IP_REPORTS).map((r) => {
            const Icon = ICONS[r.key] ?? FileBarChart;
            return (
              <Link key={r.key} href={`${ipReportsPath}/${r.key}`} className="flex gap-3 rounded-lg border p-3 hover:bg-muted/50">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Icon className="size-4" /></span>
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium">{r.title}</span>
                  <span className="text-xs text-muted-foreground">{r.description}</span>
                </span>
              </Link>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}
